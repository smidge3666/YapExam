import { canonicalMobilePath, fsError, MemoryMobileFsBackend, MOBILE_DATA_ROOT as root,
  type MobileFsBackend, type MobileFsMetadata } from "../mobile/fs-backend.js";
import { dirname } from "../mobile/shims/node-path.js";

type Entry = MobileFsMetadata & { data?: Blob };
const request = <T>(operation: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  operation.onsuccess = () => resolve(operation.result);
  operation.onerror = () => reject(operation.error);
});

function entry(mode: number, data?: Blob): Entry {
  const now = Date.now();
  return { mode, kind: data ? "file" : "directory", size: data?.size ?? 0, data, mtimeMs: now, ctimeMs: now };
}

async function get(store: IDBObjectStore, path: string, kind?: Entry["kind"]): Promise<Entry> {
  const row: Entry = await request(store.get(path));
  if (!row) throw fsError("ENOENT");
  if (kind && row.kind !== kind) throw fsError(kind === "file" ? "EISDIR" : "ENOTDIR");
  return row;
}

const children = (store: IDBObjectStore, path: string) =>
  request(store.getAllKeys(IDBKeyRange.bound(path + "/", path + "0", true, true))) as Promise<string[]>;

// Credential records, their temporary files and staged picker data never go to disk.
function transient(path: string) {
  if (canonicalMobilePath(path) !== path || !(path === root || path.startsWith(root + "/"))) throw fsError("EACCES");
  return /^(keys|pi-native-auth)(\/|$)|^providers\.json(\.|$)|^picker-/.test(path.slice(root.length + 1));
}

export async function openWorkspace(factory = indexedDB): Promise<MobileFsBackend> {
  const opening = factory.open("yapexam-workspace", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("files");
  const db = await request(opening);
  db.onversionchange = () => db.close();
  const memory = new MemoryMobileFsBackend();

  // Resolve only on commit, including for quota failures. Never await non-IDB work in a transaction.
  async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => Promise<T>) {
    const tx = db.transaction("files", mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? fsError("EIO"));
    });
    try {
      const result = await operation(tx.objectStore("files"));
      await done;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* already finished */ }
      await done.catch(() => {});
      throw error;
    }
  }
  const blob = (path: string) => transaction("readonly", async store => (await get(store, path, "file")).data!);
  const bytes = async (data: Blob) => new Uint8Array(await data.arrayBuffer());
  return {
    async stat(path) {
      if (transient(path)) return memory.stat(path);
      const { data: _, ...metadata } = await transaction("readonly", store => get(store, path));
      return metadata;
    },
    async readdir(path) {
      if (transient(path)) return memory.readdir(path);
      return transaction("readonly", async store => {
        await get(store, path, "directory");
        return (await children(store, path)).filter(key => dirname(key) === path).map(key => key.slice(path.length + 1));
      });
    },
    async mkdir(path, mode) {
      if (transient(path)) return memory.mkdir(path, mode);
      await transaction("readwrite", async store => {
        if (path !== root) await get(store, dirname(path), "directory");
        if (await request(store.count(path))) throw fsError("EEXIST");
        store.add(entry(mode), path);
      });
    },
    async readFile(path) {
      return transient(path) ? memory.readFile(path) : bytes(await blob(path));
    },
    async readRange(path, offset, length) {
      return transient(path) ? memory.readRange(path, offset, length) : bytes((await blob(path)).slice(offset, offset + length));
    },
    async writeFile(path, data, mode) {
      if (transient(path)) return memory.writeFile(path, data, mode);
      const value = new Blob([new Uint8Array(data)]);
      await transaction("readwrite", async store => {
        await get(store, dirname(path), "directory");
        const old: Entry | undefined = await request(store.get(path));
        if (old?.kind === "directory") throw fsError("EISDIR");
        store.put(entry(old?.mode ?? mode, value), path);
      });
    },
    renameSync(from, to) {
      if (!transient(from) || !transient(to)) throw fsError("EACCES");
      memory.renameSync(from, to);
    },
    async rename(from, to) {
      if (transient(from) !== transient(to)) throw fsError("EXDEV");
      if (transient(from)) return memory.rename(from, to);
      await transaction("readwrite", async store => {
        const source = await get(store, from);
        if (from === to) return;
        if (from === root || to === root || to.startsWith(from + "/")) throw fsError("EINVAL");
        await get(store, dirname(to), "directory");
        const target: Entry | undefined = await request(store.get(to));
        if (target && target.kind !== source.kind) throw fsError(target.kind === "directory" ? "EISDIR" : "ENOTDIR");
        if (target?.kind === "directory" && (await children(store, to)).length) throw fsError("ENOTEMPTY");
        const paths = source.kind === "directory" ? await children(store, from) : [];
        for (const key of [from, ...paths]) {
          const row = key === from ? source : await get(store, key);
          store.put({ ...row, ctimeMs: Date.now() }, to + key.slice(from.length));
          store.delete(key);
        }
      });
    },
    async rm(path, recursive) {
      if (transient(path)) return memory.rm(path, recursive);
      if (path === root) throw fsError("EBUSY");
      await transaction("readwrite", async store => {
        if ((await get(store, path)).kind === "directory") {
          if (!recursive) throw fsError("EISDIR");
          for (const key of await children(store, path)) store.delete(key);
        }
        store.delete(path);
      });
    },
    async utimes(path, atimeMs, mtimeMs) {
      if (transient(path)) return memory.utimes(path, atimeMs, mtimeMs);
      await transaction("readwrite", async store => {
        store.put({ ...await get(store, path), mtimeMs, ctimeMs: Date.now() }, path);
      });
    },
  };
}
