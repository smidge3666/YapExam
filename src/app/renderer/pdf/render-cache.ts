import {
  PDF_RENDER_CACHE_SIGNATURE, PDF_RENDER_CACHE_BASELINE_LONG_EDGE,
  PDF_RENDER_CACHE_MAX_ENTRY_BYTES, PDF_RENDER_CACHE_MAX_PIXELS,
  PDF_RENDER_CACHE_MEMORY_LIMIT,
  type PdfRenderCachePage, type PdfRenderCacheKey, type PdfRenderCacheEntry,
} from "@shared/pdf-render-cache.js";
import { isMobilePdfViewer, MOBILE_RENDER_CACHE_MEMORY_LIMIT } from "../pdf-viewer-config.js";

export type PdfRenderCacheIdentity = Pick<PdfRenderCachePage, "subjectId" | "sessionId" | "slot" | "sha256">;
export interface PixelDimensions { pixelWidth: number; pixelHeight: number }
export interface CachedBitmap extends PdfRenderCacheEntry { data: ArrayBuffer }
export interface CacheCandidate extends PdfRenderCacheEntry { source: "L2" | "L3"; epoch: number | null }
export interface CacheLookup { candidate: CacheCandidate | null; epoch: number | null }
export const renderCachePage = (identity: PdfRenderCacheIdentity, pageNumber: number, rotation: number): PdfRenderCachePage =>
  ({ ...identity, signature: PDF_RENDER_CACHE_SIGNATURE, pageNumber, rotation });

export function pageKey(page: PdfRenderCachePage): string {
  return JSON.stringify([page.subjectId, page.sessionId, page.slot, page.sha256, page.signature, page.pageNumber, page.rotation]);
}
export function bitmapKey(key: PdfRenderCacheKey): string {
  return JSON.stringify([pageKey(key), key.pixelWidth, key.pixelHeight]);
}
export function sameAspect(a: PixelDimensions, b: PixelDimensions): boolean {
  // Backing dimensions are floored. Accept only the rounding error of one pixel per axis.
  return Math.abs(a.pixelWidth * b.pixelHeight - b.pixelWidth * a.pixelHeight)
    <= Math.max(a.pixelWidth + b.pixelWidth, a.pixelHeight + b.pixelHeight);
}
export function sufficient(a: PixelDimensions, b: PixelDimensions): boolean {
  return sameAspect(a, b) && a.pixelWidth >= b.pixelWidth && a.pixelHeight >= b.pixelHeight;
}
const pixels = (a: PixelDimensions) => a.pixelWidth * a.pixelHeight;
export function selectResolution<T extends { key: PdfRenderCacheKey }>(entries: readonly T[], target: PixelDimensions): T | null {
  const compatible = entries.filter(e => sameAspect(e.key, target));
  const sharp = compatible.filter(e => sufficient(e.key, target)).sort((a,b) => pixels(a.key) - pixels(b.key));
  return sharp[0] ?? compatible.sort((a,b) => pixels(b.key) - pixels(a.key))[0] ?? null;
}
export function baselineDimensions(width: number, height: number): PixelDimensions {
  const scale = Math.min(PDF_RENDER_CACHE_BASELINE_LONG_EDGE / Math.max(width, height), Math.sqrt(PDF_RENDER_CACHE_MAX_PIXELS / (width * height)));
  return { pixelWidth: Math.max(1, Math.floor(width * scale)), pixelHeight: Math.max(1, Math.floor(height * scale)) };
}

/** Shared byte LRU. Two variants: baseline and most recently useful other resolution. */
export class CompressedPageCache {
  #entries = new Map<string, CachedBitmap>();
  #bytes = 0;
  constructor(readonly limit = PDF_RENDER_CACHE_MEMORY_LIMIT) {}
  get usedBytes(): number { return this.#bytes; }
  entries(page: PdfRenderCachePage): CachedBitmap[] {
    const id = pageKey(page);
    return [...this.#entries.values()].filter(e => pageKey(e.key) === id);
  }
  get(key: PdfRenderCacheKey): CachedBitmap | undefined {
    const id = bitmapKey(key);
    const value = this.#entries.get(id);
    if (value) { this.#entries.delete(id); this.#entries.set(id, value); }
    return value;
  }
  delete(key: PdfRenderCacheKey): void {
    const id = bitmapKey(key);
    const old = this.#entries.get(id);
    if (old) { this.#entries.delete(id); this.#bytes -= old.bytes; }
  }
  put(key: PdfRenderCacheKey, data: ArrayBuffer): boolean {
    if (!data.byteLength || data.byteLength > Math.min(this.limit, PDF_RENDER_CACHE_MAX_ENTRY_BYTES) || !validPng(data, key)) return false;
    this.delete(key);
    const baseline = (k: PdfRenderCacheKey) => Math.max(k.pixelWidth, k.pixelHeight) === PDF_RENDER_CACHE_BASELINE_LONG_EDGE;
    for (const old of this.entries(key)) {
      if (baseline(old.key) === baseline(key)) this.delete(old.key);
    }
    while (this.#bytes + data.byteLength > this.limit) {
      const first = this.#entries.values().next().value;
      if (!first) return false;
      this.delete(first.key);
    }
    this.#entries.set(bitmapKey(key), { key, data, bytes: data.byteLength });
    this.#bytes += data.byteLength;
    return true;
  }
  clear(): void { this.#entries.clear(); this.#bytes = 0; }
}
export function validPng(data: ArrayBuffer, key: PixelDimensions): boolean {
  if (data.byteLength < 33 || data.byteLength > PDF_RENDER_CACHE_MAX_ENTRY_BYTES ||
      !Number.isSafeInteger(key.pixelWidth) || !Number.isSafeInteger(key.pixelHeight) ||
      key.pixelWidth <= 0 || key.pixelHeight <= 0 || pixels(key) > PDF_RENDER_CACHE_MAX_PIXELS) return false;
  const d = new DataView(data);
  return d.getUint32(0) === 0x89504e47 && d.getUint32(4) === 0x0d0a1a0a &&
    d.getUint32(8) === 13 && d.getUint32(12) === 0x49484452 &&
    d.getUint32(16) === key.pixelWidth && d.getUint32(20) === key.pixelHeight;
}

const memory = new CompressedPageCache(isMobilePdfViewer() ? MOBILE_RENDER_CACHE_MEMORY_LIMIT : PDF_RENDER_CACHE_MEMORY_LIMIT);
let generation = 0;
let diskEpoch: number | null = null;
let clearing = false;
const listeners = new Set<() => void>();
const pending = new Map<string, Promise<boolean>>();
const operations = new Set<Promise<unknown>>();
let activeEncode = false;
const encodeQueue: Array<() => void> = [];
let decodeTail: Promise<unknown> | null = null;
let activeDecode = false;
let activeWarm: (() => void) | null = null;
const participants = new Map<() => void, () => boolean>();

export function subscribePdfRenderCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function notify(): void { for (const listener of listeners) listener(); }
export function invalidatePdfRenderCache(): void {
  generation++;
  memory.clear();
  diskEpoch = null;
  notify();
}
export function cacheGeneration(): number { return generation; }
export function cacheIsClearing(): boolean { return clearing; }
function observeEpoch(epoch: number): void {
  if (diskEpoch !== null && epoch !== diskEpoch) invalidatePdfRenderCache();
  diskEpoch = epoch;
}
function track<T>(operation: Promise<T>): Promise<T> {
  operations.add(operation);
  void operation.finally(() => { operations.delete(operation); }).catch(() => {});
  return operation;
}
export async function pdfRenderCacheUsage(): Promise<{ usedBytes: number; limitBytes: number; memoryBytes: number }> {
  const result = await window.harness["pdfCache:usage"]();
  if (!result.ok) throw new Error(result.error.message);
  observeEpoch(result.value.epoch);
  return { usedBytes: result.value.usedBytes, limitBytes: result.value.limitBytes, memoryBytes: memory.usedBytes };
}
export async function clearPdfRenderCache(): Promise<void> {
  if (clearing) return;
  clearing = true;
  invalidatePdfRenderCache();
  try {
    await Promise.allSettled([...operations]);
    const result = await window.harness["pdfCache:clear"]();
    if (!result.ok) throw new Error(result.error.message);
    diskEpoch = result.value.epoch;
  } finally { clearing = false; notify(); }
}
export function registerCacheParticipant(schedule: () => void, blocksWarm: () => boolean): () => void {
  participants.set(schedule, blocksWarm);
  return () => { participants.delete(schedule); };
}
export function signalCacheParticipant(): void { for (const schedule of participants.keys()) schedule(); }
export function warmBlocked(): boolean {
  return clearing || [...participants.values()].some(blocks => blocks());
}
export function acquireWarm(schedule: () => void): boolean {
  if (activeWarm || activeEncode || activeDecode || warmBlocked()) return false;
  activeWarm = schedule;
  return true;
}
export function releaseWarm(schedule: () => void): void {
  if (activeWarm !== schedule) return;
  activeWarm = null;
  signalCacheParticipant();
}
export function cacheEncodingBusy(): boolean { return activeEncode; }
export function cacheHasBitmap(key: PdfRenderCacheKey): boolean { return !!memory.get(key); }

export async function lookupBitmap(page: PdfRenderCachePage, target: PixelDimensions, allowPreview = true): Promise<CacheLookup> {
  if (clearing) return { candidate: null, epoch: null };
  const local = selectResolution(memory.entries(page), target);
  if (local && sufficient(local.key, target)) return { candidate: { key: local.key, bytes: local.bytes, source: "L2", epoch: diskEpoch }, epoch: diskEpoch };
  const started = generation;
  try {
    const result = await track(window.harness["pdfCache:lookup"]({ page }));
    if (clearing || started !== generation) return { candidate: null, epoch: null };
    if (result.ok) {
      observeEpoch(result.value.epoch);
      const candidates: CacheCandidate[] = [
        ...memory.entries(page).map(({ key, bytes }): CacheCandidate => ({ key, bytes, source: "L2", epoch: diskEpoch })),
        ...result.value.entries.map(({key,bytes}): CacheCandidate => ({ key, bytes, source: "L3", epoch: diskEpoch })),
      ];
      const chosen = selectResolution(candidates, target);
      return { candidate: chosen && (allowPreview || sufficient(chosen.key, target)) ? chosen : null, epoch: diskEpoch };
    }
  } catch { /* Cache is disposable; render the PDF instead. */ }
  return { candidate: allowPreview && local ? { key: local.key, bytes: local.bytes, source: "L2", epoch: diskEpoch } : null, epoch: diskEpoch };
}

/** Cache I/O is serialized with reconciliation and writes. A visible page can
 * render from its source if metadata is slow. Late lookups remain tracked for
 * Clear, but never own a canvas or authorize a write for the fallback render. */
export async function lookupVisibleBitmap(page: PdfRenderCachePage, target: PixelDimensions): Promise<CacheLookup> {
  const key = { ...page, ...target };
  const inFlight = pendingBitmap(key);
  // An encoder can publish to memory before the disk write settles. A late
  // completion must never launch another disk lookup after the deadline.
  let timedOut = false;
  const lookup = inFlight && !cacheHasBitmap(key)
    ? inFlight.then(() => {
      if (timedOut) return { candidate: null, epoch: null };
      return cacheHasBitmap(key) ? lookupBitmap(page, target) : { candidate: null, epoch: null };
    })
    : lookupBitmap(page, target);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fallback = new Promise<CacheLookup>(resolve => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve({ candidate: null, epoch: null });
    }, 32);
  });
  try { return await Promise.race([lookup, fallback]); }
  finally { clearTimeout(timer); }
}

export function pendingBitmap(key: PdfRenderCacheKey): Promise<boolean> | undefined {
  return pending.get(bitmapKey(key));
}

/** One transient bitmap / IPC read at a time. A busy lane defers rather than duplicates decode allocations. */
export function decodeBitmap(candidate: CacheCandidate, canvas: HTMLCanvasElement, valid: () => boolean): Promise<"hit" | "miss"> {
  if (clearing || !valid()) return Promise.resolve("miss");
  const previous = decodeTail;
  const started = generation;
  const current = () => !clearing && started === generation && valid();
  activeDecode = true;
  const work = (async () => {
    await previous;
    if (!current()) return "miss" as const;
    let bitmap: ImageBitmap | null = null;
    try {
      let data = memory.get(candidate.key)?.data;
      if (!data && candidate.epoch !== null) {
        const response = await window.harness["pdfCache:read"]({key:candidate.key,epoch:candidate.epoch});
        if (!response.ok || !response.value) return "miss" as const;
        data = response.value;
      }
      if (!data || !current()) return "miss" as const;
      if (!validPng(data, candidate.key)) throw new Error("Invalid cached PNG header");
      bitmap = await createImageBitmap(new Blob([data], { type: "image/png" }));
      if (!current()) return "miss" as const;
      if (bitmap.width !== candidate.key.pixelWidth || bitmap.height !== candidate.key.pixelHeight) throw new Error("Invalid cached bitmap dimensions");
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      memory.put(candidate.key, data);
      return "hit" as const;
    } catch {
      memory.delete(candidate.key);
      if (current() && candidate.epoch !== null) {
        try { await window.harness["pdfCache:discard"]({key:candidate.key,epoch:candidate.epoch}); } catch { /* fallback */ }
      }
      return "miss" as const;
    } finally { bitmap?.close(); }
  })();
  const tracked = track(work).finally(() => {
    if (decodeTail === tracked) { decodeTail = null; activeDecode = false; }
    signalCacheParticipant();
  });
  decodeTail = tracked;
  return tracked;
}

/** Bounded single encoder/writer. Caller pins the source through the callback. */
export function encodeBitmap(key: PdfRenderCacheKey, canvas: HTMLCanvasElement, epoch: number | null, valid: () => boolean, unpin: () => void): Promise<boolean> | null {
  const id = bitmapKey(key);
  if (clearing || !valid() || encodeQueue.length >= 3 || pending.has(id) || memory.get(key)) { unpin(); return null; }
  const started = generation;
  const current = () => !clearing && started === generation && valid();
  let resolve!: (stored: boolean) => void;
  const work = new Promise<boolean>(r => { resolve = r; });
  const tracked = track(work);
  pending.set(id, tracked);
  const run = () => {
    activeEncode = true;
    void (async () => {
      let blob: Blob | null = null;
      try {
        if (current()) blob = await new Promise<Blob | null>(r => canvas.toBlob(r, "image/png"));
      } catch { /* failed encode */ }
      finally { unpin(); }
      if (!blob || !current() || blob.size > PDF_RENDER_CACHE_MAX_ENTRY_BYTES) return false;
      try {
        const data = await blob.arrayBuffer();
        blob = null;
        if (!current() || !validPng(data,key)) return false;
        const retained = memory.put(key,data);
        if (epoch === null || !current()) return retained;
        const result = await window.harness["pdfCache:write"]({ key, epoch, bytes: data });
        return current() && (retained || (result.ok && result.value));
      } catch { return false; }
    })().then(resolve, () => resolve(false)).finally(() => {
      pending.delete(id);
      activeEncode = false;
      encodeQueue.shift()?.();
      signalCacheParticipant();
    });
  };
  if (activeEncode) encodeQueue.push(run);
  else run();
  return tracked;
}
