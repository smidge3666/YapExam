import { dirname } from "./shims/node-path.js";

export const MOBILE_DATA_ROOT = "/__yapexam_data__";
export const MOBILE_RESOURCES_ROOT = "/__yapexam_resources__";

export type MobileFsMetadata = {
  kind: "file" | "directory";
  size: number;
  /** POSIX permission bits (file type bits are optional). */
  mode: number;
  mtimeMs: number;
  ctimeMs: number;
};
type Awaitable<T> = T | Promise<T>;

/** Canonical absolute data paths only. No symlinks or special files.
 * Each mutation must be atomic, with rename replacing the destination atomically.
 * The adapter serializes compound operations (including exclusive opens).
 */
export interface MobileFsBackend {
  stat(path: string): Awaitable<MobileFsMetadata>;
  readdir(path: string): Awaitable<string[]>;
  mkdir(path: string, mode: number): Awaitable<void>;
  copyFile?(from: string, to: string, mode: number): Awaitable<void>;
  sha256File?(path: string): Awaitable<string>;
  readFile(path: string): Awaitable<Uint8Array>;
  /** Optional bounded reads; whole-file fallback is permitted in Phase 2. */
  readRange?(path: string, offset: number, length: number): Awaitable<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array, mode: number): Awaitable<void>;
  rename(from: string, to: string): Awaitable<void>;
  rm(path: string, recursive: boolean): Awaitable<void>;
  utimes(path: string, atimeMs: number, mtimeMs: number): Awaitable<void>;
  /** Required for the native credential store's final synchronous commit.
   * Drivers without this capability must fail closed rather than defer the rename.
   */
  renameSync?(from: string, to: string): void;
}

export function fsError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

/** Validate before any backend dispatch; never allow traversal outside a mount,
 * including paths that would leave and re-enter it after normalization.
 */
export function canonicalMobilePath(path: string): string {
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\0") || path.includes("\\")) throw fsError("EACCES");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length <= 1) throw fsError("EACCES");
      parts.pop();
    } else {
      if (!parts.length && "/" + part !== MOBILE_DATA_ROOT && "/" + part !== MOBILE_RESOURCES_ROOT) throw fsError("EACCES");
      parts.push(part);
    }
  }
  if (!parts.length) throw fsError("EACCES");
  return "/" + parts.join("/");
}
export function resourcePath(path: string): boolean {
  return path === MOBILE_RESOURCES_ROOT || path.startsWith(MOBILE_RESOURCES_ROOT + "/");
}

type Entry = MobileFsMetadata & { bytes?: Uint8Array };

/** Headless fixture driver. Copies bytes at every boundary and preserves
 * mode and modification metadata. All operations are synchronous and atomic.
 */
export class MemoryMobileFsBackend implements MobileFsBackend {
  readonly #entries = new Map<string, Entry>();
  #lastTime = 0;
  constructor(createRoot = true) {
    if (createRoot) this.#entries.set(MOBILE_DATA_ROOT, this.#entry("directory", 0o700));
  }
  #path(path: string): string {
    const value = canonicalMobilePath(path);
    if (resourcePath(value)) throw fsError("EROFS");
    return value;
  }
  #now(): number { return this.#lastTime = Math.max(Date.now(), this.#lastTime + 1); }
  #entry(kind: Entry["kind"], mode: number, bytes?: Uint8Array): Entry {
    const now = this.#now();
    return { kind, size: bytes?.length ?? 0, mode: mode & 0o777, mtimeMs: now, ctimeMs: now, bytes: bytes && new Uint8Array(bytes) };
  }
  #get(path: string): Entry {
    const entry = this.#entries.get(path);
    if (!entry) throw fsError("ENOENT");
    return entry;
  }
  #directory(path: string): Entry {
    const entry = this.#get(path);
    if (entry.kind !== "directory") throw fsError("ENOTDIR");
    return entry;
  }
  stat(path: string): MobileFsMetadata {
    const { bytes: _bytes, ...metadata } = this.#get(this.#path(path));
    return metadata;
  }
  readdir(path: string): string[] {
    path = this.#path(path);
    this.#directory(path);
    return [...this.#entries.keys()].filter(key => key !== path && dirname(key) === path).map(key => key.slice(path.length + 1));
  }
  mkdir(path: string, mode: number): void {
    path = this.#path(path);
    if (this.#entries.has(path)) throw fsError("EEXIST");
    if (path !== MOBILE_DATA_ROOT) this.#directory(dirname(path));
    this.#entries.set(path, this.#entry("directory", mode));
  }
  readFile(path: string): Uint8Array {
    const entry = this.#get(this.#path(path));
    if (entry.kind !== "file") throw fsError("EISDIR");
    return entry.bytes!.slice();
  }
  readRange(path: string, offset: number, length: number): Uint8Array {
    const entry = this.#get(this.#path(path));
    if (entry.kind !== "file") throw fsError("EISDIR");
    return entry.bytes!.slice(offset, offset + length);
  }
  writeFile(path: string, bytes: Uint8Array, mode: number): void {
    path = this.#path(path);
    this.#directory(dirname(path));
    const entry = this.#entries.get(path);
    if (entry?.kind === "directory") throw fsError("EISDIR");
    this.#entries.set(path, this.#entry("file", entry?.mode ?? mode, bytes));
  }
  rename(from: string, to: string): void { this.renameSync(from, to); }
  renameSync(from: string, to: string): void {
    from = this.#path(from); to = this.#path(to);
    const entry = this.#get(from);
    if (from === to) return;
    if (from === MOBILE_DATA_ROOT || to === MOBILE_DATA_ROOT || to.startsWith(from + "/")) throw fsError("EINVAL");
    this.#directory(dirname(to));
    const target = this.#entries.get(to);
    if (target && target.kind !== entry.kind) throw fsError(target.kind === "directory" ? "EISDIR" : "ENOTDIR");
    if (target?.kind === "directory" && this.readdir(to).length) throw fsError("ENOTEMPTY");
    const moved = [...this.#entries].filter(([key]) => key === from || key.startsWith(from + "/"));
    if (target) this.#entries.delete(to);
    for (const [key] of moved) this.#entries.delete(key);
    for (const [key, value] of moved) this.#entries.set(to + key.slice(from.length), { ...value, ctimeMs: this.#now() });
  }
  rm(path: string, recursive: boolean): void {
    path = this.#path(path);
    const entry = this.#get(path);
    if (path === MOBILE_DATA_ROOT) throw fsError("EBUSY");
    if (entry.kind === "directory" && !recursive) throw fsError("EISDIR");
    for (const key of [...this.#entries.keys()]) if (key === path || key.startsWith(path + "/")) this.#entries.delete(key);
  }
  utimes(path: string, _atimeMs: number, mtimeMs: number): void {
    const entry = this.#get(this.#path(path));
    entry.mtimeMs = mtimeMs;
    entry.ctimeMs = this.#now();
  }
}
