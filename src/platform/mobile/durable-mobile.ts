import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { registerDurableRuntimeFactory } from "../../app/main/durable.js";
import { canonicalMobilePath, type MobileFsBackend } from "./fs-backend.js";
import { lstat, readFile, writeFile } from "./shims/node-fs-promises.js";

const SESSION_DB = /^\/__yapexam_data__\/subjects\/([a-f0-9]{32})\/sessions\/([a-f0-9]{32})\/analysis-v5\.sqlite$/;
const SESSION_DIR = /^\/__yapexam_data__\/subjects\/[a-f0-9]{32}\/sessions\/[a-f0-9]{32}$/;
const SUBJECT_DIR = /^\/__yapexam_data__\/subjects\/[a-f0-9]{32}$/;
export const INDEXED_DB_MARKER = "yapexam-indexeddb-v1\n";

/** The path remains the core's stable storage identity even without SQLite. */
export function mobileDurableDatabaseName(storagePath: string): string {
  const match = SESSION_DB.exec(canonicalMobilePath(storagePath));
  if (!match) throw new Error("Invalid mobile session storage path.");
  return `yapexam-v3-${match[1]}-${match[2]}`;
}

/** Core deletion closes the session Harness before removing its directory.
 * The mobile driver must also delete the associated IndexedDB database. */
export function withMobileDurableCleanup(backend: MobileFsBackend, indexedDB?: IDBFactory): MobileFsBackend {
  async function markersFor(path: string, recursive: boolean): Promise<string[]> {
    if (SESSION_DB.test(path)) return [path];
    if (!recursive) return [];
    if (SESSION_DIR.test(path)) return [path + "/analysis-v5.sqlite"];
    if (!SUBJECT_DIR.test(path)) return [];
    const sessions = path + "/sessions";
    try {
      return (await backend.readdir(sessions)).filter(id => /^[a-f0-9]{32}$/.test(id))
        .map(id => sessions + "/" + id + "/analysis-v5.sqlite");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }
  return {
    stat: path => backend.stat(path),
    readdir: path => backend.readdir(path),
    mkdir: (path, mode) => backend.mkdir(path, mode),
    readFile: path => backend.readFile(path),
    ...(backend.copyFile ? { copyFile: (from: string, to: string, mode: number) => backend.copyFile!(from, to, mode) } : {}),
    ...(backend.sha256File ? { sha256File: (path: string) => backend.sha256File!(path) } : {}),
    ...(backend.readRange ? { readRange: (path, offset, length) => backend.readRange!(path, offset, length) } : {}),
    writeFile: (path, data, mode) => backend.writeFile(path, data, mode),
    rename: (from, to) => backend.rename(from, to),
    ...(backend.renameSync ? { renameSync: (from, to) => backend.renameSync!(from, to) } : {}),
    utimes: (path, atime, mtime) => backend.utimes(path, atime, mtime),
    async rm(path, recursive) {
      const names: string[] = [];
      for (const marker of await markersFor(path, recursive)) {
        try {
          if ((await backend.stat(marker)).kind === "file" &&
              new TextDecoder().decode(await backend.readFile(marker)) === INDEXED_DB_MARKER) {
            names.push(mobileDurableDatabaseName(marker));
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      // Do not erase analysis if the filesystem refuses the requested deletion.
      await backend.rm(path, recursive);
      if (names.length) {
        const { IndexedDbStorage } = await import("@earendil-works/pi-durable/storage/indexeddb");
        for (const name of names) await IndexedDbStorage.delete(name, { indexedDB });
      }
    },
  };
}

export function registerMobileDurableRuntime(indexedDB?: IDBFactory): void {
  registerDurableRuntimeFactory(async () => {
    const [core, { IndexedDbStorage }, { default: pkg }] = await Promise.all([
      import("@earendil-works/pi-durable"),
      import("@earendil-works/pi-durable/storage/indexeddb"),
      import("@earendil-works/pi-durable/package.json"),
    ]);
    return {
      version: pkg.version,
      Harness: core.Harness,
      defineDoc: core.defineDoc,
      defineDocFamily: core.defineDocFamily,
      defineTask: core.defineTask,
      createRegistry: core.createRegistry,
      async openStorage(storagePath: string) {
        const name = mobileDurableDatabaseName(storagePath);
        let markerExists = false;
        try {
          const metadata = await lstat(storagePath);
          if (!metadata.isFile() || await readFile(storagePath, "utf8") !== INDEXED_DB_MARKER) {
            throw new Error("Unsupported mobile session storage marker.");
          }
          markerExists = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        const storage = await IndexedDbStorage.open(name, { indexedDB });
        try {
          // SessionAnalysisService checks the storage path before opening an
          // idle/background Harness. Publish existence only after storage opens.
          if (!markerExists) await writeFile(storagePath, INDEXED_DB_MARKER, { flag: "wx", mode: 0o600 });
          return storage;
        } catch (error) {
          await storage.close(BACKGROUND_CONTEXT);
          throw error;
        }
      },
    };
  });
}
