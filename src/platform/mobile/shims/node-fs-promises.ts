import { createHash } from "./node-crypto.js";
import { Buffer } from "buffer/";
import { mobileResources } from "../generated/mobile-resources.js";
import {
  canonicalMobilePath, fsError, MOBILE_DATA_ROOT, MOBILE_RESOURCES_ROOT, resourcePath,
  type MobileFsBackend, type MobileFsMetadata,
} from "../fs-backend.js";
import { basename, dirname } from "./node-path.js";

export const constants = {
  F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1,
  O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128,
  O_TRUNC: 512, O_APPEND: 1024, O_NONBLOCK: 2048, O_NOFOLLOW: 131072,
  COPYFILE_EXCL: 1,
} as const;

const { O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_EXCL, O_TRUNC, O_APPEND, O_NOFOLLOW, O_NONBLOCK } = constants;
let backend: MobileFsBackend | undefined;
let tail: Promise<unknown> = Promise.resolve();
let pending = 0;

/** Single WebView owns the synthetic filesystem; serialize compound read/modify/write operations. */
export function setMobileFsBackend(value: MobileFsBackend | undefined): void {
  if (pending) throw fsError("EBUSY");
  backend = value;
}
function driver(): MobileFsBackend {
  if (!backend) throw fsError("ENOSYS");
  return backend;
}
function queue<T>(fn: () => T | Promise<T>): Promise<T> {
  pending++;
  const next = tail.then(() => { driver(); return fn(); });
  tail = next.then(() => { pending--; }, () => { pending--; });
  return next;
}
function writable(path: string): string {
  const normalized = canonicalMobilePath(path);
  if (resourcePath(normalized)) throw fsError("EROFS");
  return normalized;
}

const virtualFiles = new Map(Object.entries(mobileResources).map(([key, value]) => [key, Buffer.from(value)]));
const virtualDirectories = new Set([MOBILE_RESOURCES_ROOT, MOBILE_RESOURCES_ROOT + "/agents", MOBILE_RESOURCES_ROOT + "/schemas"]);
for (const key of virtualFiles.keys()) {
  let dir = dirname(key);
  while (resourcePath(dir)) { virtualDirectories.add(dir); dir = dirname(dir); }
}

// Collision resolution ensures even colliding path hashes cannot be mistaken for
// the same selected PDF. IDs are stable for canonical paths within this runtime.
const byPath = new Map<string, number>(), byInode = new Map<number, string>();
function inode(path: string): number {
  const known = byPath.get(path);
  if (known !== undefined) return known;
  let hash = 0xcbf29ce484222325n;
  for (const char of path) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0)!)) * 0x100000001b3n);
  let value = Number(hash & 0x1fffffffffffffn) || 1;
  while (byInode.has(value)) value = value === Number.MAX_SAFE_INTEGER ? 1 : value + 1;
  byPath.set(path, value); byInode.set(value, path);
  return value;
}

export class MobileStats {
  readonly dev = 1;
  readonly ino: number;
  readonly size: number;
  readonly mode: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly mtime: Date;
  readonly ctime: Date;
  constructor(path: string, private readonly metadata: MobileFsMetadata) {
    this.ino = inode(path);
    this.size = metadata.size;
    this.mode = (metadata.kind === "file" ? 0o100000 : 0o040000) | (metadata.mode & 0o7777);
    this.mtimeMs = metadata.mtimeMs;
    this.ctimeMs = metadata.ctimeMs;
    this.mtime = new Date(this.mtimeMs);
    this.ctime = new Date(this.ctimeMs);
  }
  isFile(): boolean { return this.metadata.kind === "file"; }
  isDirectory(): boolean { return this.metadata.kind === "directory"; }
  isSymbolicLink(): boolean { return false; }
  isBlockDevice(): boolean { return false; }
  isCharacterDevice(): boolean { return false; }
  isFIFO(): boolean { return false; }
  isSocket(): boolean { return false; }
}
export class MobileDirent {
  constructor(readonly name: string, private readonly info: MobileStats) {}
  isFile(): boolean { return this.info.isFile(); }
  isDirectory(): boolean { return this.info.isDirectory(); }
  isSymbolicLink(): boolean { return false; }
  isBlockDevice(): boolean { return false; }
  isCharacterDevice(): boolean { return false; }
  isFIFO(): boolean { return false; }
  isSocket(): boolean { return false; }
}

async function rawStat(path: string): Promise<MobileStats> {
  let metadata: MobileFsMetadata;
  if (resourcePath(path)) {
    const file = virtualFiles.get(path);
    if (file === undefined && !virtualDirectories.has(path)) throw fsError("ENOENT");
    metadata = { kind: file === undefined ? "directory" : "file", size: file?.length ?? 0,
      mode: file === undefined ? 0o555 : 0o444, mtimeMs: 0, ctimeMs: 0 };
  } else metadata = await driver().stat(path);
  return new MobileStats(path, metadata);
}
async function maybeStat(path: string): Promise<MobileStats | undefined> {
  try { return await rawStat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return undefined;
}
async function rawRead(path: string): Promise<Buffer> {
  const info = await rawStat(path);
  if (!info.isFile()) throw fsError("EISDIR");
  return Buffer.from(resourcePath(path) ? virtualFiles.get(path)! : await driver().readFile(path));
}
/** Keep native hashing ordered with rename and removal. Only the digest crosses the bridge. */
export function sha256File(path: string): Promise<string> {
  return queue(async () => {
    const normalized = canonicalMobilePath(path);
    const fs = driver();
    if (!resourcePath(normalized) && fs.sha256File) return fs.sha256File(normalized);
    return createHash("sha256").update(await rawRead(normalized)).digest("hex");
  });
}

export function stat(path: string): Promise<MobileStats> { return queue(() => rawStat(canonicalMobilePath(path))); }
export const lstat = stat;
export function access(path: string, mode = constants.F_OK): Promise<void> {
  return queue(async () => {
    const normalized = canonicalMobilePath(path);
    if ((mode & constants.W_OK) && resourcePath(normalized)) throw fsError("EROFS");
    const info = await rawStat(normalized);
    if ((mode & constants.R_OK) && !(info.mode & 0o444) ||
        (mode & constants.W_OK) && !(info.mode & 0o222) ||
        (mode & constants.X_OK) && !(info.mode & 0o111)) throw fsError("EACCES");
  });
}
export function realpath(path: string): Promise<string> {
  return queue(async () => { const normalized = canonicalMobilePath(path); await rawStat(normalized); return normalized; });
}

type EncodingOptions = BufferEncoding | { encoding?: BufferEncoding | null } | null;
function encoding(options?: EncodingOptions): BufferEncoding | null {
  return typeof options === "string" ? options : options?.encoding ?? null;
}
export function readFile(path: string, options: BufferEncoding | { encoding: BufferEncoding }): Promise<string>;
export function readFile(path: string, options?: { encoding?: null } | null): Promise<Buffer>;
export function readFile(path: string, options?: EncodingOptions): Promise<string | Buffer> {
  return queue(async () => {
    const bytes = await rawRead(canonicalMobilePath(path));
    const enc = encoding(options);
    return enc ? bytes.toString(enc) : bytes;
  });
}

type MkdirOptions = number | { recursive?: boolean; mode?: number } | null;
export function mkdir(path: string, options?: MkdirOptions): Promise<string | undefined> {
  return queue(async () => {
    const normalized = writable(path);
    const recursive = typeof options === "object" && options?.recursive;
    const mode = (typeof options === "number" ? options : options?.mode) ?? 0o755;
    if (!recursive) { await driver().mkdir(normalized, mode); return undefined; }
    let first: string | undefined;
    let current = MOBILE_DATA_ROOT;
    const root = await maybeStat(current);
    if (!root) {
      await driver().mkdir(current, mode);
      first = current;
    } else if (!root.isDirectory()) throw fsError("ENOTDIR");
    for (const part of normalized.slice(MOBILE_DATA_ROOT.length).split("/").filter(Boolean)) {
      current += "/" + part;
      const info = await maybeStat(current);
      if (info) {
        if (!info.isDirectory()) throw fsError("ENOTDIR");
      } else {
        await driver().mkdir(current, mode);
        first ??= current;
      }
    }
    return first;
  });
}

export function readdir(path: string, options: { withFileTypes: true }): Promise<MobileDirent[]>;
export function readdir(path: string, options?: { withFileTypes?: false } | null): Promise<string[]>;
export function readdir(path: string, options?: { withFileTypes?: boolean } | null): Promise<string[] | MobileDirent[]> {
  return queue(async () => {
    const normalized = canonicalMobilePath(path);
    const info = await rawStat(normalized);
    if (!info.isDirectory()) throw fsError("ENOTDIR");
    const names = resourcePath(normalized)
      ? [...new Set([...virtualDirectories, ...virtualFiles.keys()].filter(key => key !== normalized && dirname(key) === normalized).map(basenameOnly))]
      : await driver().readdir(normalized);
    // Reject a malformed backend listing before composing paths.
    if (names.some(name => !name || name === "." || name === ".." || /[/\\\0]/.test(name))) throw fsError("EIO");
    if (!options?.withFileTypes) return names;
    return Promise.all(names.map(async name => new MobileDirent(name, await rawStat(normalized + "/" + name))));
  });
}
function basenameOnly(path: string): string { return basename(path); }

type FileData = string | Uint8Array;
type WriteOptions = BufferEncoding | { encoding?: BufferEncoding | null; flag?: string | number; mode?: number } | null;
function dataBytes(value: FileData, enc?: BufferEncoding | null): Buffer {
  return typeof value === "string" ? Buffer.from(value, enc ?? "utf8") : Buffer.from(value);
}
const stringFlags: Record<string, number> = {
  r: O_RDONLY, "r+": O_RDWR, rs: O_RDONLY, "rs+": O_RDWR,
  w: O_WRONLY | O_CREAT | O_TRUNC, wx: O_WRONLY | O_CREAT | O_TRUNC | O_EXCL,
  "w+": O_RDWR | O_CREAT | O_TRUNC, "wx+": O_RDWR | O_CREAT | O_TRUNC | O_EXCL,
  a: O_WRONLY | O_CREAT | O_APPEND, ax: O_WRONLY | O_CREAT | O_APPEND | O_EXCL,
  "a+": O_RDWR | O_CREAT | O_APPEND, "ax+": O_RDWR | O_CREAT | O_APPEND | O_EXCL,
};
function flagsFor(flags: string | number): number {
  const value = typeof flags === "number" ? flags : stringFlags[flags];
  if (value === undefined || !Number.isSafeInteger(value) || value < 0 ||
      value & ~(3 | O_CREAT | O_EXCL | O_TRUNC | O_APPEND | O_NOFOLLOW | O_NONBLOCK) ||
      (value & 3) === 3) throw fsError("EINVAL");
  return value;
}
function canWrite(flags: number): boolean { return (flags & 3) !== O_RDONLY; }
async function rawOpen(path: string, flags: number, mode: number): Promise<MobileFileHandle> {
  const normalized = canWrite(flags) || (flags & (O_CREAT | O_TRUNC)) ? writable(path) : canonicalMobilePath(path);
  const info = await maybeStat(normalized);
  if (!info) {
    if (!(flags & O_CREAT)) throw fsError("ENOENT");
    await driver().writeFile(normalized, new Uint8Array(), mode);
  } else {
    if ((flags & O_CREAT) && (flags & O_EXCL)) throw fsError("EEXIST");
    if (!info.isFile()) throw fsError("EISDIR");
    if (flags & O_TRUNC) await driver().writeFile(normalized, new Uint8Array(), info.mode);
  }
  return new MobileFileHandle(normalized, flags);
}
export function open(path: string, flags: string | number = "r", mode = 0o666): Promise<MobileFileHandle> {
  return queue(() => rawOpen(path, flagsFor(flags), mode));
}

export class MobileFileHandle {
  #position = 0;
  #closed = false;
  constructor(private readonly path: string, private readonly flags: number) {}
  #check(): void { if (this.#closed) throw fsError("EBADF"); }
  async #read<T extends Uint8Array>(buffer: T, offset: number, length: number, position: number | null): Promise<{ bytesRead: number; buffer: T }> {
    this.#check();
    if ((this.flags & 3) === O_WRONLY) throw fsError("EBADF");
    const pos = position ?? this.#position;
    checkRange(offset, length, buffer.byteLength, pos);
    const instance = resourcePath(this.path) ? undefined : driver();
    const data = instance?.readRange
      ? await instance.readRange(this.path, pos, length)
      : (await rawRead(this.path)).subarray(pos, pos + length);
    const bytesRead = Math.min(length, data.length);
    if (bytesRead) buffer.set(data.subarray(0, bytesRead), offset);
    if (position === null) this.#position += bytesRead;
    return { bytesRead, buffer };
  }
  read<T extends Uint8Array>(buffer: T, offset = 0, length = buffer.length - offset, position: number | null = null): Promise<{ bytesRead: number; buffer: T }> {
    return queue(() => this.#read(buffer, offset, length, position));
  }
  async #write(bytes: Uint8Array, position: number | null): Promise<number> {
    this.#check();
    if (!canWrite(this.flags)) throw fsError("EBADF");
    const existing = await rawRead(this.path);
    const pos = this.flags & O_APPEND ? existing.length : position ?? this.#position;
    if (!Number.isSafeInteger(pos) || pos < 0) throw fsError("EINVAL");
    if (!bytes.length) return 0;
    const updated = new Uint8Array(Math.max(existing.length, pos + bytes.length));
    updated.set(existing); updated.set(bytes, pos);
    const info = await rawStat(this.path);
    await driver().writeFile(this.path, updated, info.mode);
    if (position === null) this.#position = pos + bytes.length;
    return bytes.length;
  }
  write(buffer: string, position?: number | null, enc?: BufferEncoding): Promise<{ bytesWritten: number; buffer: string }>;
  write<T extends Uint8Array>(buffer: T, offset?: number, length?: number, position?: number | null): Promise<{ bytesWritten: number; buffer: T }>;
  write(buffer: FileData, offsetOrPosition?: number | null, lengthOrEncoding?: number | BufferEncoding, position?: number | null): Promise<{ bytesWritten: number; buffer: FileData }> {
    return queue(async () => {
      if (typeof buffer === "string") {
        const bytes = dataBytes(buffer, typeof lengthOrEncoding === "string" ? lengthOrEncoding : undefined);
        return { bytesWritten: await this.#write(bytes, offsetOrPosition ?? null), buffer };
      }
      const offset = offsetOrPosition ?? 0, length = typeof lengthOrEncoding === "number" ? lengthOrEncoding : buffer.length - offset;
      checkRange(offset, length, buffer.length, position ?? 0);
      return { bytesWritten: await this.#write(buffer.subarray(offset, offset + length), position ?? null), buffer };
    });
  }
  writeFile(data: FileData, options?: EncodingOptions): Promise<void> {
    const bytes = dataBytes(data, encoding(options));
    return queue(async () => { await this.#write(bytes, null); });
  }
  stat(): Promise<MobileStats> { return queue(() => { this.#check(); return rawStat(this.path); }); }
  sync(): Promise<void> {
    // Backend writes are atomic and resolved only after commit.
    return queue(() => this.#check());
  }
  close(): Promise<void> { return queue(() => { this.#closed = true; }); }
}
export type FileHandle = MobileFileHandle;
function checkRange(offset: number, length: number, capacity: number, pos: number): void {
  if (![offset, length, pos].every(Number.isSafeInteger) || offset < 0 || length < 0 || pos < 0 || offset + length > capacity) throw fsError("EINVAL");
}

export function writeFile(path: string, data: FileData, options?: WriteOptions): Promise<void> {
  return queue(async () => {
    const normalized = writable(path);
    const bytes = dataBytes(data, encoding(options));
    const flags = flagsFor(typeof options === "object" && options?.flag !== undefined ? options.flag : "w");
    if (!canWrite(flags)) throw fsError("EBADF");
    const mode = (typeof options === "object" && options?.mode !== undefined ? options.mode : 0o666);
    const old = await maybeStat(normalized);
    if (!old && !(flags & O_CREAT)) throw fsError("ENOENT");
    if (old && (flags & O_CREAT) && (flags & O_EXCL)) throw fsError("EEXIST");
    if (old && !old.isFile()) throw fsError("EISDIR");
    let result = bytes;
    if (old && !(flags & O_TRUNC)) {
      const previous = await rawRead(normalized);
      result = flags & O_APPEND ? Buffer.concat([previous, bytes]) : Buffer.from(previous.length >= bytes.length ? previous : new Uint8Array(bytes.length));
      if (!(flags & O_APPEND)) result.set(bytes);
    }
    await driver().writeFile(normalized, result, old?.mode ?? mode);
  });
}
export function appendFile(path: string, data: FileData, options?: WriteOptions): Promise<void> {
  return writeFile(path, data, { encoding: encoding(options), ...(typeof options === "object" ? options : {}), flag: typeof options === "object" && options?.flag !== undefined ? options.flag : "a" });
}
export function copyFile(source: string, destination: string, mode = 0): Promise<void> {
  return queue(async () => {
    const from = canonicalMobilePath(source), to = writable(destination);
    if (from === to) throw fsError("EINVAL");
    const info = await rawStat(from);
    const old = await maybeStat(to);
    if (old && mode & constants.COPYFILE_EXCL) throw fsError("EEXIST");
    const fs = driver();
    const permissions = old?.mode ?? info.mode;
    if (fs.copyFile && !resourcePath(from)) return fs.copyFile(from, to, permissions);
    await fs.writeFile(to, await rawRead(from), permissions);
  });
}
export function rename(from: string, to: string): Promise<void> {
  return queue(() => driver().rename(writable(from), writable(to)));
}
/** Synchronous final credential commit; cannot be emulated with a Promise. */
export function renameSync(from: string, to: string): void {
  const source = writable(from), target = writable(to);
  const instance = driver();
  if (!instance.renameSync) throw fsError("ENOSYS");
  instance.renameSync(source, target);
}
export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void> {
  return queue(async () => {
    try { await driver().rm(writable(path), options?.recursive ?? false); }
    catch (error) { if (!(options?.force && (error as NodeJS.ErrnoException).code === "ENOENT")) throw error; }
  });
}
export function unlink(path: string): Promise<void> { return rm(path); }
export function utimes(path: string, atime: string | number | Date, mtime: string | number | Date): Promise<void> {
  return queue(() => driver().utimes(writable(path), timeMs(atime), timeMs(mtime)));
}
function timeMs(value: string | number | Date): number {
  const result = value instanceof Date ? value.getTime() : Number(value) * 1000;
  if (!Number.isFinite(result)) throw fsError("EINVAL");
  return result;
}

export default { constants, access, appendFile, copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, unlink, utimes, writeFile };
