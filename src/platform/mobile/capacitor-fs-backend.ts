import { decodeBase64, encodeBase64, type CapacitorBridge } from "./capacitor-bridge.js";
import { canonicalMobilePath, resourcePath, fsError, type MobileFsBackend } from "./fs-backend.js";

export interface SyncFs {
  renameSync(from: string, to: string): string;
}

function dataPath(path: string): string {
  if (canonicalMobilePath(path) !== path) throw fsError("EACCES");
  if (resourcePath(path)) throw fsError("EROFS");
  return path;
}

function permissions(mode: number): number {
  if (!Number.isSafeInteger(mode) || mode < 0 || mode > 0o177777) throw fsError("EINVAL");
  return mode & 0o777;
}

function errno(error: unknown): NodeJS.ErrnoException {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return fsError(typeof code === "string" && /^E[A-Z0-9]+$/.test(code) ? code : "EIO");
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (error) { throw errno(error); }
}

export function createCapacitorFsBackend(
  bridge: CapacitorBridge,
  syncFs?: SyncFs,
): MobileFsBackend {
  return {
    stat: path => call(() => bridge.fsStat({ path: dataPath(path) })),
    readdir: path => call(async () => (await bridge.fsReaddir({ path: dataPath(path) })).entries),
    mkdir: (path, mode) => call(() => bridge.fsMkdir({ path: dataPath(path), mode: permissions(mode) })),
    copyFile: (from, to, mode) => call(() => bridge.fsCopyFile({
      from: dataPath(from), to: dataPath(to), mode: permissions(mode),
    })),
    sha256File: path => call(async () => {
      const { sha256 } = await bridge.fsSha256({ path: dataPath(path) });
      if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw fsError("EIO");
      return sha256;
    }),
    readFile: path => call(async () => decodeBase64((await bridge.fsReadFile({ path: dataPath(path) })).bytes)),
    readRange: (path, offset, length) => call(async () => {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0) throw fsError("EINVAL");
      return decodeBase64((await bridge.fsReadRange({ path: dataPath(path), offset, length })).bytes);
    }),
    writeFile: (path, bytes, mode) => call(() => bridge.fsWriteFile({ path: dataPath(path), mode: permissions(mode), bytes: encodeBase64(bytes) })),
    rename: (from, to) => call(() => bridge.fsRename({ from: dataPath(from), to: dataPath(to) })),
    rm: (path, recursive) => call(() => bridge.fsRm({ path: dataPath(path), recursive })),
    utimes: (path, atimeMs, mtimeMs) => call(() => bridge.fsUtimes({ path: dataPath(path), atimeMs, mtimeMs })),
    renameSync(from, to) {
      from = dataPath(from); to = dataPath(to);
      const native = syncFs ?? (globalThis.window as (Window & { __yapexamSyncFs?: SyncFs }) | undefined)?.__yapexamSyncFs;
      if (typeof native?.renameSync !== "function") throw fsError("ENOSYS");
      let result: unknown;
      try { result = native.renameSync(from, to); }
      catch { throw fsError("EACCES"); }
      if (result !== "") throw fsError(typeof result === "string" && /^E[A-Z0-9]+$/.test(result) ? result : "EACCES");
    },
  };
}
