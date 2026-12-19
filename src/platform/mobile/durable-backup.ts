import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import { encodeBase64 } from "@shared/base64.js";

export const DURABLE_IDB_STORES = ["meta", "record_ids", "conversations", "entries", "tasks",
  "submissions", "documents", "document_revisions"] as const;
type Store = typeof DURABLE_IDB_STORES[number];
export interface DurableIdbSnapshot {
  formatVersion: 1;
  dbVersion: 1;
  nextId: number;
  nextSeq: number;
  stores: Record<Store, unknown[]>;
}

function invalid(): never { throw new Error("Invalid analysis backup."); }
export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function transform(value: unknown, decode: boolean, depth = 0): unknown {
  if (depth > 128) return invalid();
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      typeof value === "number" && Number.isFinite(value)) return value;
  if (!decode) {
    if (value === undefined) return { __yapexamUndefined: true };
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
      return { __yapexamBytes: encodeBase64(new Uint8Array(value)), type: value instanceof ArrayBuffer ? "buffer" : "bytes" };
    }
  }
  if (Array.isArray(value)) return value.map(v => transform(v, decode, depth + 1));
  if (!object(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalid();
  const entries = Object.entries(value);
  if (entries.some(([key]) => key.startsWith("__yapexam"))) {
    if (decode && entries.length === 1 && value.__yapexamUndefined === true) return undefined;
    if (decode && entries.length === 2 && typeof value.__yapexamBytes === "string" &&
        (value.type === "bytes" || value.type === "buffer")) {
      const bytes = Uint8Array.from(atob(value.__yapexamBytes), ch => ch.charCodeAt(0));
      if (encodeBase64(bytes) !== value.__yapexamBytes) return invalid();
      return value.type === "bytes" ? bytes : bytes.buffer;
    }
    return invalid();
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, transform(v, decode, depth + 1)]));
}

export function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export function completed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Storage transaction aborted."));
  });
}
async function openExisting(name: string, factory: IDBFactory) {
  const request = factory.open(name, 1);
  request.onupgradeneeded = () => request.transaction!.abort();
  const db = await result(request);
  if (db.objectStoreNames.length !== DURABLE_IDB_STORES.length ||
      DURABLE_IDB_STORES.some(store => !db.objectStoreNames.contains(store))) {
    db.close();
    invalid();
  }
  return db;
}
function watermark(state: unknown) {
  if (!object(state) || state.key !== "state" || !positive(state.nextId) || !positive(state.nextSeq)) return invalid();
  return { nextId: state.nextId, nextSeq: state.nextSeq };
}
export async function readDurableIdbWatermark(name: string, factory: IDBFactory) {
  const db = await openExisting(name, factory);
  try { return watermark(await result(db.transaction("meta").objectStore("meta").get("state"))); }
  finally { db.close(); }
}
export async function exportDurableIdb(name: string, factory: IDBFactory): Promise<DurableIdbSnapshot> {
  const db = await openExisting(name, factory);
  try {
    const tx = db.transaction([...DURABLE_IDB_STORES]);
    const rows = await Promise.all(DURABLE_IDB_STORES.map(async store =>
      [store, (await result(tx.objectStore(store).getAll())).map(v => transform(v, false))] as const));
    const stores = Object.fromEntries(rows) as DurableIdbSnapshot["stores"];
    return { formatVersion: 1, dbVersion: 1, ...watermark(stores.meta[0]), stores };
  } finally { db.close(); }
}
export function validateDurableIdbSnapshot(raw: unknown): DurableIdbSnapshot {
  if (!object(raw) || raw.formatVersion !== 1 || raw.dbVersion !== 1 || !object(raw.stores) ||
      Object.keys(raw.stores).length !== DURABLE_IDB_STORES.length) return invalid();
  for (const store of DURABLE_IDB_STORES) {
    const rows = raw.stores[store];
    if (!Array.isArray(rows)) return invalid();
    const seen = new Set<string>();
    for (const row of rows) {
      if (!object(row)) return invalid();
      transform(row, true);
      if (store === "meta") continue;
      if (store === "document_revisions" ? !positive(row.documentId) || !positive(row.seq) : !positive(row.id)) return invalid();
      const key = store === "document_revisions" ? row.documentId + "/" + row.seq : String(row.id);
      if (seen.has(key)) return invalid();
      seen.add(key);
    }
  }
  const meta = raw.stores.meta as unknown[];
  const mark = watermark(meta[0]);
  if (meta.length !== 1 || raw.nextId !== mark.nextId || raw.nextSeq !== mark.nextSeq) return invalid();
  return raw as unknown as DurableIdbSnapshot;
}
export async function importDurableIdb(name: string, raw: unknown, factory: IDBFactory) {
  const snapshot = validateDurableIdbSnapshot(raw);
  await IndexedDbStorage.delete(name, { indexedDB: factory });
  await (await IndexedDbStorage.open(name, { indexedDB: factory })).close(BACKGROUND_CONTEXT);
  const db = await openExisting(name, factory);
  try {
    const tx = db.transaction([...DURABLE_IDB_STORES], "readwrite");
    const done = completed(tx);
    try {
      tx.objectStore("meta").clear();
      for (const store of DURABLE_IDB_STORES) {
        const target = tx.objectStore(store);
        for (const row of snapshot.stores[store]) target.add(transform(row, true));
      }
    } catch (error) { tx.abort(); await done.catch(() => {}); throw error; }
    await done;
  } finally { db.close(); }
}
