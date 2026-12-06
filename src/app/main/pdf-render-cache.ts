import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  PDF_RENDER_CACHE_BASELINE_LONG_EDGE as BASELINE,
  PDF_RENDER_CACHE_DISK_LIMIT as DISK_LIMIT,
  PDF_RENDER_CACHE_MAX_ENTRY_BYTES as MAX_BYTES,
  PDF_RENDER_CACHE_MAX_PAGE as MAX_PAGE,
  PDF_RENDER_CACHE_MAX_PIXELS as MAX_PIXELS,
  PDF_RENDER_CACHE_SIGNATURE as SIGNATURE,
  type PdfRenderCachePage, type PdfRenderCacheKey, type PdfRenderCacheLookup,
  type PdfRenderCacheUsage, type PdfRenderCacheEntry,
} from "@shared/pdf-render-cache.js";
import type { PdfSlot, SessionSummary } from "@shared/types.js";
import { pdfRenderCacheChild, pdfRenderCacheFile, sessionFile, sessionPdfFile, type AppPaths } from "./paths.js";
import { readJson } from "./fs.js";

type Scope = { subjectId: string; sessionId?: string; slot?: PdfSlot };
type DiskEntry = PdfRenderCacheEntry & { path: string; touched: number };
type Fault = (operation: string, error: unknown) => void;
const MAX_ENTRIES = 8192; // Bound metadata even for tiny, nearly empty PNGs.
const MAX_PENDING = 8; // Bound queued IPC copies, separate from disk quota.
const ID = /^[a-f0-9]{32}$/;
const HASH = /^[a-f0-9]{64}$/;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_END = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
const MIN_PNG = 57;

const integer = (v: unknown, low: number, high: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= low && v <= high;
function record(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}
const PAGE_FIELDS = ["subjectId", "sessionId", "slot", "sha256", "signature", "pageNumber", "rotation"] as const;
const KEY_FIELDS = [...PAGE_FIELDS, "pixelWidth", "pixelHeight"] as const;
function pageFields(v: Record<string, unknown>): boolean {
  return typeof v.subjectId === "string" && ID.test(v.subjectId) &&
    typeof v.sessionId === "string" && ID.test(v.sessionId) &&
    (v.slot === "question" || v.slot === "scheme") &&
    typeof v.sha256 === "string" && HASH.test(v.sha256) && v.signature === SIGNATURE &&
    integer(v.pageNumber, 1, MAX_PAGE) && [0, 90, 180, 270].includes(v.rotation as number);
}
export function validCachePage(value: unknown): value is PdfRenderCachePage {
  return record(value, PAGE_FIELDS) && pageFields(value);
}
export function validCacheKey(value: unknown): value is PdfRenderCacheKey {
  return record(value, KEY_FIELDS) && pageFields(value) &&
    integer(value.pixelWidth, 1, MAX_PIXELS) && integer(value.pixelHeight, 1, MAX_PIXELS) &&
    value.pixelWidth * value.pixelHeight <= MAX_PIXELS;
}
function validEpoch(v: unknown): v is number { return integer(v, 1, Number.MAX_SAFE_INTEGER); }
function withinScope(key: PdfRenderCachePage, scope: Scope): boolean {
  return key.subjectId === scope.subjectId && (!scope.sessionId || key.sessionId === scope.sessionId) &&
    (!scope.slot || key.slot === scope.slot);
}
function samePhysicalPage(a: PdfRenderCachePage, b: PdfRenderCachePage): boolean {
  return withinScope(a, b) && a.sha256 === b.sha256 && a.signature === b.signature &&
    a.pageNumber === b.pageNumber;
}

function validPngEdges(header: Buffer, trailer: Buffer, key: PdfRenderCacheKey): boolean {
  return header.length >= 33 && header.subarray(0, 8).equals(PNG_SIGNATURE) &&
    header.readUInt32BE(8) === 13 && header.toString("ascii", 12, 16) === "IHDR" &&
    header.readUInt32BE(16) === key.pixelWidth && header.readUInt32BE(20) === key.pixelHeight &&
    header[26] === 0 && header[27] === 0 && (header[28] === 0 || header[28] === 1) &&
    trailer.equals(PNG_END);
}
function validPng(bytes: Buffer, key: PdfRenderCacheKey): boolean {
  return bytes.length >= MIN_PNG && bytes.length <= MAX_BYTES &&
    validPngEdges(bytes.subarray(0, 33), bytes.subarray(-12), key);
}

/**
 * One main-owned, disposable display cache. The directory is the index: identity is encoded
 * in the fixed path and access time in mtime, so a crash cannot leave a separate index
 * disagreeing with its images. Each operation and all quota changes are serialized.
 */
export class PdfRenderCache {
  readonly #entries = new Map<string, DiskEntry>();
  readonly #verified = new Map<string, string>();
  #tail: Promise<void> = Promise.resolve();
  #epoch = 1;
  #used = 0;
  #blocked = 0;
  #pending = 0;
  #writeBusy = false;
  #initialized = false;
  #disabled = false;
  constructor(private readonly paths: AppPaths, private readonly fault: Fault,
    private readonly limit = DISK_LIMIT) {}

  #queue<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(fn);
    this.#tail = result.then(() => undefined, () => undefined);
    return result;
  }
  #report(operation: string, error: unknown): void { this.fault(operation, error); }
  #usage(): PdfRenderCacheUsage { return { epoch: this.#epoch, usedBytes: this.#used, limitBytes: this.limit }; }
  #miss(epoch = this.#epoch): PdfRenderCacheLookup { return { epoch, entries: [] }; }
  #current(epoch: number): boolean { return !this.#blocked && epoch === this.#epoch; }
  async #admit<T>(epoch: number, fallback: () => T, operation: string, fn: () => Promise<T>): Promise<T> {
    if (!this.#current(epoch) || this.#pending >= MAX_PENDING) return fallback();
    this.#pending++;
    try {
      return await this.#queue(async () => {
        if (!this.#current(epoch)) return fallback();
        try {
          await this.#initialize();
          if (this.#disabled || !this.#current(epoch)) return fallback();
          const result = await fn();
          return this.#current(epoch) ? result : fallback();
        } catch (error) {
          this.#report(operation, error);
          return fallback();
        }
      });
    } finally { this.#pending--; }
  }

  async lookup(request: unknown): Promise<PdfRenderCacheLookup> {
    if (!record(request, ["page"]) || !validCachePage(request.page)) return this.#miss();
    const page = request.page;
    const epoch = this.#epoch;
    return this.#admit(epoch, () => this.#miss(epoch), "lookup", async () => {
      const entries = [...this.#entries.values()].filter(e =>
        samePhysicalPage(e.key, page) && e.key.rotation === page.rotation)
        .map(({ key, bytes }) => ({ key, bytes }));
      // Cold misses must not read or hash the entire source before the visible render.
      // A real hit, and every write, still require verified source identity.
      if (entries.length && !await this.#sourceMatches(page)) return this.#miss(epoch);
      return { epoch, entries };
    });
  }
  async read(request: unknown): Promise<ArrayBuffer | null> {
    if (!record(request, ["key", "epoch"]) || !validCacheKey(request.key) || !validEpoch(request.epoch)) return null;
    const { key, epoch } = request;
    return this.#admit(epoch, () => null, "read", async () => {
      const entry = this.#entries.get(pdfRenderCacheFile(this.paths, key));
      if (!entry || !await this.#sourceMatches(key)) return null;
      let bytes: Buffer;
      try {
        const info = await lstat(entry.path);
        if (!info.isFile() || info.size !== entry.bytes || info.size > MAX_BYTES) throw new Error("Invalid cached file size");
        const file = await open(entry.path, "r");
        try {
          // Allocate only the bounded, indexed size, even if a corrupt file grew.
          bytes = Buffer.alloc(entry.bytes);
          const read = await file.read(bytes, 0, bytes.length, 0);
          if (read.bytesRead !== bytes.length || !validPng(bytes, key)) throw new Error("Invalid cached PNG");
        } finally { await file.close(); }
      } catch (error) {
        await this.#remove(entry);
        this.#report("corrupt", error);
        return null;
      }
      entry.touched = Date.now();
      try { await utimes(entry.path, entry.touched / 1000, entry.touched / 1000); }
      catch (error) { this.#report("touch", error); }
      // Never return a pooled backing buffer.
      return new Uint8Array(bytes).buffer;
    });
  }
  async write(request: unknown): Promise<boolean> {
    if (!record(request, ["key", "epoch", "bytes"]) || !validCacheKey(request.key) ||
        !validEpoch(request.epoch) || !(request.bytes instanceof ArrayBuffer) ||
        request.bytes.byteLength < MIN_PNG || request.bytes.byteLength > MAX_BYTES || this.#writeBusy) return false;
    const { key, epoch } = request;
    const bytes = Buffer.from(request.bytes);
    if (!validPng(bytes, key) || bytes.length > this.limit) return false;
    this.#writeBusy = true;
    try {
      return await this.#admit(epoch, () => false, "write", async () => {
        if (!await this.#sourceMatches(key) || !this.#current(epoch)) return false;
        const path = pdfRenderCacheFile(this.paths, key);
        if (this.#entries.has(path)) return true;
        // Reserve space BEFORE writing the temporary image. A failed eviction leaves the
        // old accounting intact and refuses this write.
        while (this.#used + bytes.length > this.limit || this.#entries.size >= MAX_ENTRIES) {
          const oldest = this.#oldest();
          if (!oldest) return false;
          await this.#remove(oldest);
        }
        const temp = path + "." + randomBytes(8).toString("hex") + ".tmp";
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        try {
          await writeFile(temp, bytes, { mode: 0o600, flag: "wx" });
          if (!this.#current(epoch)) return false;
          await rename(temp, path);
          const entry = { key, path, bytes: bytes.length, touched: Date.now() };
          this.#entries.set(path, entry);
          this.#used += entry.bytes;
          await this.#trimVariants(entry);
          return this.#entries.has(path);
        } finally {
          try { await rm(temp, { force: true }); }
          catch (error) {
            // Unknown on-disk reservations make future writes unsafe until clear/restart.
            this.#disabled = true;
            this.#report("temp-cleanup", error);
          }
        }
      });
    } finally { this.#writeBusy = false; }
  }
  async discard(request: unknown): Promise<void> {
    if (!record(request, ["key", "epoch"]) || !validCacheKey(request.key) || !validEpoch(request.epoch)) return;
    const { key, epoch } = request;
    return this.#admit(epoch, () => undefined, "discard", async () => {
      const entry = this.#entries.get(pdfRenderCacheFile(this.paths, key));
      if (entry) { await this.#remove(entry); this.#report("corrupt", new Error("Renderer rejected cached PNG")); }
    });
  }
  async usage(request?: unknown): Promise<PdfRenderCacheUsage> {
    if (request !== undefined && request !== null) return this.#usage();
    return this.#admit(this.#epoch, () => this.#usage(), "usage", async () => this.#usage());
  }
  async clear(request?: unknown): Promise<PdfRenderCacheUsage> {
    if (request !== undefined && request !== null) return this.#usage();
    this.#blocked++; this.#epoch++;
    return this.#queue(async () => {
      try {
        await rm(this.paths.pdfRenderCacheDir, { recursive: true, force: true });
        this.#entries.clear(); this.#verified.clear(); this.#used = 0;
        this.#initialized = false; this.#disabled = false;
      } catch (error) {
        this.#disabled = true; this.#report("clear", error);
        throw new Error("PDF cache could not be cleared");
      } finally { this.#blocked--; this.#epoch++; }
      return this.#usage();
    });
  }

  /** Called inside the existing source/analysis lifecycle barrier, before the actual mutation. */
  async mutate<T>(scope: Scope, action: () => Promise<T>, keepHash?: (result: T) => string | undefined): Promise<T> {
    this.#blocked++; this.#epoch++;
    return this.#queue(async () => {
      try {
        const result = await action();
        try {
          await this.#initialize();
          const keep = keepHash?.(result);
          for (const entry of [...this.#entries.values()]) {
            if (withinScope(entry.key, scope) && entry.key.sha256 !== keep) await this.#remove(entry);
          }
        } catch (error) { this.#report("mutation-cleanup", error); }
        return result;
      } finally {
        // A failed source mutation may have replaced the file before writing its manifest.
        // Re-verify actual bytes on the next cache access, even when the manifest is unchanged.
        this.#verified.clear(); this.#blocked--; this.#epoch++;
      }
    });
  }
  #oldest(): DiskEntry | undefined {
    let oldest: DiskEntry | undefined;
    for (const entry of this.#entries.values()) if (!oldest || entry.touched < oldest.touched) oldest = entry;
    return oldest;
  }
  async #remove(entry: DiskEntry): Promise<void> {
    await rm(entry.path, { force: true });
    if (this.#entries.delete(entry.path)) this.#used -= entry.bytes;
  }
  async #trimVariants(entry: DiskEntry): Promise<void> {
    const variants = [...this.#entries.values()].filter(e => samePhysicalPage(e.key, entry.key));
    if (variants.length <= 2) return;
    const distance = (e: DiskEntry) => Math.abs(Math.max(e.key.pixelWidth, e.key.pixelHeight) - BASELINE);
    const baseline = variants.reduce((best, e) => distance(e) < distance(best) ? e : best);
    const newest = variants.filter(e => e !== baseline).reduce((best, e) => e.touched >= best.touched ? e : best);
    for (const variant of variants) if (variant !== baseline && variant !== newest) await this.#remove(variant);
  }

  async #manifestMatches(page: PdfRenderCachePage): Promise<boolean> {
    const manifest = await readJson<SessionSummary | null>(sessionFile(this.paths, page.subjectId, page.sessionId), null);
    if (!manifest || manifest.id !== page.sessionId || manifest.subjectId !== page.subjectId) return false;
    const ref = page.slot === "question" ? manifest.questionPdf : manifest.schemePdf;
    if (!ref || ref.sha256 !== page.sha256) return false;
    const info = await stat(sessionPdfFile(this.paths, page.subjectId, page.sessionId, page.slot)).catch(() => null);
    return !!info?.isFile() && info.size === ref.bytes;
  }
  async #sourceMatches(page: PdfRenderCachePage): Promise<boolean> {
    if (!await this.#manifestMatches(page)) return false;
    const path = sessionPdfFile(this.paths, page.subjectId, page.sessionId, page.slot);
    const fingerprint = async () => {
      const s = await stat(path);
      return [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, page.sha256].join(":");
    };
    const before = await fingerprint();
    if (this.#verified.get(path) === before) return true;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest("hex") !== page.sha256 || before !== await fingerprint()) return false;
    // Bound source metadata, too. No PDF parse is required for a hit.
    if (this.#verified.size >= 128) this.#verified.delete(this.#verified.keys().next().value!);
    this.#verified.set(path, before);
    return true;
  }

  async #initialize(): Promise<void> {
    if (this.#initialized) return;
    this.#initialized = true;
    try {
      await mkdir(this.paths.pdfRenderCacheDir, { recursive: true, mode: 0o700 });
      if (!(await lstat(this.paths.pdfRenderCacheDir)).isDirectory()) throw new Error("Invalid cache root");
      const manifestChecks = new Map<string, boolean>();
      const manifestMatches = async (key: PdfRenderCacheKey): Promise<boolean> => {
        const identity = [key.subjectId, key.sessionId, key.slot, key.sha256].join(":");
        const cached = manifestChecks.get(identity);
        if (cached !== undefined) return cached;
        let matches = false;
        try { matches = await this.#manifestMatches(key); }
        catch (error) { this.#report("manifest", error); }
        if (manifestChecks.size >= 128) manifestChecks.delete(manifestChecks.keys().next().value!);
        manifestChecks.set(identity, matches);
        return matches;
      };
      const walk = async (parent: string, parts: string[]): Promise<void> => {
        for (const child of await readdir(parent, { withFileTypes: true })) {
          const path = pdfRenderCacheChild(parent, child.name);
          const depth = parts.length;
          const validDir = depth < 2 ? ID.test(child.name) :
            depth === 2 ? child.name === "question" || child.name === "scheme" :
            depth === 3 ? HASH.test(child.name) : depth === 4 && child.name === SIGNATURE;
          if (depth < 5 && validDir && child.isDirectory()) {
            await walk(path, [...parts, child.name]);
            continue;
          }
          if (depth === 5 && child.isFile()) {
            const match = /^(\d+)-(\d+)-(\d+)-(\d+)\.png$/.exec(child.name);
            if (match) {
              const key = { subjectId: parts[0], sessionId: parts[1], slot: parts[2],
                sha256: parts[3], signature: parts[4], pageNumber: Number(match[1]),
                rotation: Number(match[2]), pixelWidth: Number(match[3]), pixelHeight: Number(match[4]) };
              if (validCacheKey(key) && path === pdfRenderCacheFile(this.paths, key) &&
                  await manifestMatches(key)) {
                const info = await lstat(path);
                if (info.size >= MIN_PNG && info.size <= MAX_BYTES && info.size <= this.limit) {
                  const file = await open(path, "r");
                  try {
                    const header = Buffer.alloc(33), trailer = Buffer.alloc(12);
                    const a = await file.read(header, 0, 33, 0);
                    const b = await file.read(trailer, 0, 12, info.size - 12);
                    if (a.bytesRead === 33 && b.bytesRead === 12 && validPngEdges(header, trailer, key)) {
                      const entry = { key, path, bytes: info.size, touched: info.mtimeMs };
                      this.#entries.set(path, entry); this.#used += entry.bytes;
                      await this.#trimVariants(entry);
                      while (this.#used > this.limit || this.#entries.size > MAX_ENTRIES) {
                        const oldest = this.#oldest();
                        if (oldest) await this.#remove(oldest);
                      }
                      continue;
                    }
                  } finally { await file.close(); }
                }
                this.#report("corrupt", new Error("Invalid PNG found during cache reconciliation"));
              }
            }
          }
          // Remove unindexed, malformed, stale and interrupted-write artifacts. Do not
          // follow symlinks; rm on a symlink removes only the link.
          await rm(path, { recursive: true, force: true });
        }
        // Empty namespace directories need not accumulate forever.
        if (parts.length && !(await readdir(parent)).length) await rm(parent, { recursive: true, force: true });
      };
      await walk(this.paths.pdfRenderCacheDir, []);
    } catch (error) {
      this.#disabled = true;
      this.#report("initialize", error);
    }
  }
}
