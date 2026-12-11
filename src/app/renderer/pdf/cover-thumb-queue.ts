import type { CoverAddress } from "@shared/cover-preview.js";
import { questionPdfUrl } from "@shared/pdf-viewer.js";
import { AnalysisRasteriser } from "../analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG as C } from "../analysis-renderer-config.js";
import { pdfSlotReaders, type SlotReaders } from "./slot-readers.js";

const LONG_EDGE = 360;
const URL_LIMIT = 32;
type Snapshot = string | null | undefined; // ready, unavailable, loading
type Listener = (snapshot: Snapshot) => void;
type Entry = {
  address: CoverAddress;
  listeners: Set<Listener>;
  snapshot: Snapshot;
  generation: number;
  pending: boolean;
  read?: () => Promise<ArrayBuffer | null>;
};

// A failed destroy must remain registered with SlotReaders, just like a viewer.
class UnreleasedCoverReader extends Error {}
type Dependencies = {
  read(address: CoverAddress): Promise<ArrayBuffer | null>;
  render(address: CoverAddress): Promise<ArrayBuffer>;
  save(address: CoverAddress, bytes: ArrayBuffer): Promise<boolean>;
  url(bytes: ArrayBuffer): string;
  revoke(url: string): void;
  slots: SlotReaders;
};
const keyOf = (a: CoverAddress) => JSON.stringify([a.subjectId, a.sessionId, a.sha256]);
const slotOf = (a: CoverAddress) => `${a.subjectId}/${a.sessionId}/question`;

/** One renderer queue. Only visible rows request PDF renders; URLs are disposable. */
export class CoverThumbQueue {
  #entries = new Map<string, Entry>();
  #tail: Promise<void> = Promise.resolve();
  #suspended = false;
  #queued = 0;
  constructor(private readonly deps: Dependencies, private readonly limit = URL_LIMIT) {}

  watch(address: CoverAddress, listener: Listener, read?: () => Promise<ArrayBuffer | null>): () => void {
    const entry = this.#entry(address);
    entry.listeners.add(listener);
    if (read) entry.read = read;
    listener(entry.snapshot);
    if (entry.snapshot === undefined) this.#schedule(entry);
    return () => {
      entry.listeners.delete(listener);
      if (!entry.listeners.size) entry.read = undefined;
      this.#prune(entry);
      this.#trim();
    };
  }

  /** Capture an already-rendered original page while the viewer still owns its canvas. */
  capture(address: CoverAddress, source: HTMLCanvasElement): void {
    if (this.#suspended || this.#queued || !source.width || !source.height || this.deps.slots.isBlocked(slotOf(address))) return;
    const entry = this.#entry(address);
    if (entry.pending || typeof entry.snapshot === "string") return;
    const scale = Math.min(1, LONG_EDGE / Math.max(source.width, source.height));
    let canvas: HTMLCanvasElement | undefined;
    try {
      canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) { this.#prune(entry); return; }
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      this.#schedule(entry, canvas);
    } catch { this.#prune(entry); }
    finally { if (canvas && !entry.pending) canvas.width = canvas.height = 0; }
  }

  forget(subjectId: string, sessionId?: string): void {
    for (const [key, entry] of this.#entries) {
      if (entry.address.subjectId !== subjectId || (sessionId !== undefined && entry.address.sessionId !== sessionId)) continue;
      this.#entries.delete(key);
      entry.generation++;
      this.#set(entry, null);
    }
  }

  /** Drain saves before main deletes derived files. New jobs wait until resume. */
  async suspend(): Promise<void> {
    this.#suspended = true;
    for (const entry of this.#entries.values()) {
      entry.generation++;
      this.#set(entry, undefined);
    }
    await this.#tail;
  }
  resume(): void {
    this.#suspended = false;
    for (const entry of this.#entries.values()) {
      if (entry.listeners.size && entry.snapshot === undefined) this.#schedule(entry);
      else this.#prune(entry);
    }
  }

  #entry(address: CoverAddress): Entry {
    const key = keyOf(address);
    const entry = this.#entries.get(key) ?? { address, listeners: new Set(), snapshot: undefined, generation: 0, pending: false };
    // Map insertion order is LRU. Visible entries remain pinned until unobserved.
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry;
  }
  #set(entry: Entry, snapshot: Snapshot): void {
    if (typeof entry.snapshot === "string" && entry.snapshot !== snapshot) this.deps.revoke(entry.snapshot);
    entry.snapshot = snapshot;
    for (const listener of entry.listeners) listener(snapshot);
  }
  #prune(entry: Entry): void {
    const key = keyOf(entry.address);
    if (!entry.listeners.size && !entry.pending && typeof entry.snapshot !== "string" && this.#entries.get(key) === entry) this.#entries.delete(key);
  }
  #trim(): void {
    let count = [...this.#entries.values()].filter(entry => typeof entry.snapshot === "string").length;
    for (const [key, entry] of this.#entries) {
      if (count <= this.limit) break;
      if (entry.listeners.size || entry.pending || typeof entry.snapshot !== "string") continue;
      this.#entries.delete(key);
      this.deps.revoke(entry.snapshot);
      count--;
    }
  }
  #schedule(entry: Entry, canvas?: HTMLCanvasElement): void {
    if (this.#suspended || entry.pending) return;
    entry.pending = true;
    this.#queued++;
    const generation = ++entry.generation;
    let closing = false;
    const current = () => !closing && !this.#suspended && generation === entry.generation &&
      this.#entries.get(keyOf(entry.address)) === entry && (!!canvas || entry.listeners.size > 0);
    const run = this.#tail.then(async () => {
      // Give an opening/visible viewer a chance to paint first.
      if (!canvas) await new Promise<void>(resolve => setTimeout(resolve, 25));
      if (!current()) return;
      // Register before the read/open. Replacement must join both the PDF reader
      // and the subsequent save; no old-hash thumbnail may race an unlink.
      let work: Promise<void>;
      const close = this.deps.slots.register(slotOf(entry.address), async () => {
        closing = true;
        try { await work; } catch (error) {
          if (error instanceof UnreleasedCoverReader) throw error;
        }
      });
      if (!close) {
        // A slot mutation temporarily refuses new readers. A still-visible
        // row can retry after the barrier releases, even for the same hash.
        await new Promise<void>(resolve => setTimeout(resolve, 100));
        return;
      }
      work = Promise.resolve().then(async () => {
        let bytes = await (entry.read?.() ?? this.deps.read(entry.address));
        if (!current()) return;
        if (!bytes) {
          bytes = canvas ? await encode(canvas) : await this.deps.render(entry.address);
          if (!current()) return;
          if (!await this.deps.save(entry.address, bytes)) throw new Error("cover thumbnail unavailable");
        }
        if (current()) this.#set(entry, this.deps.url(bytes));
      });
      try { await work; }
      finally { await close(); }
    }).catch(() => {
      if (generation === entry.generation) this.#set(entry, null);
    }).finally(() => {
      if (canvas) canvas.width = canvas.height = 0;
      this.#queued--;
      entry.pending = false;
      // A row can return while an interrupted job is finishing.
      if (entry.listeners.size && entry.snapshot === undefined && !this.#suspended &&
          this.#entries.get(keyOf(entry.address)) === entry) this.#schedule(entry);
      this.#prune(entry);
      this.#trim();
    });
    this.#tail = run;
  }
}

async function encode(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("cover thumbnail encoder timed out")), C.rasterIdleTimeoutMs);
    try {
      canvas.toBlob(value => {
        clearTimeout(timeout);
        if (value) resolve(value); else reject(new Error("cover thumbnail unavailable"));
      }, "image/png");
    } catch (error) { clearTimeout(timeout); reject(error); }
  });
  return blob.arrayBuffer();
}

async function render(address: CoverAddress): Promise<ArrayBuffer> {
  const raster = new AnalysisRasteriser({ maxImagePixels: C.pdfJsMaxImagePixels, canvasAreaBytes: C.pdfJsCanvasAreaBytes });
  try {
    await raster.open(questionPdfUrl(address));
    const page = await raster.renderPage("q:01", 1, LONG_EDGE);
    return new Uint8Array(page.bytes).buffer;
  } finally {
    try { await raster.dispose(); }
    catch { throw new UnreleasedCoverReader("cover PDF reader did not release"); }
  }
}

export async function readCoverThumb(address: CoverAddress): Promise<ArrayBuffer | null> {
  const result = await window.harness["session:getCoverPreview"](address);
  if (!result.ok) throw new Error("cover preview unavailable");
  return result.value.thumb;
}

const queue = new CoverThumbQueue({
  slots: pdfSlotReaders,
  read: readCoverThumb,
  render,
  save: async (address, bytes) => {
    const result = await window.harness["session:saveCoverThumb"]({ ...address, bytes });
    return result.ok && result.value;
  },
  url: bytes => URL.createObjectURL(new Blob([bytes], { type: "image/png" })),
  revoke: url => URL.revokeObjectURL(url),
});
export const watchCoverThumb = (address: CoverAddress, listener: Listener, read?: () => Promise<ArrayBuffer | null>) => queue.watch(address, listener, read);
export const captureCoverThumb = (address: CoverAddress, canvas: HTMLCanvasElement) => queue.capture(address, canvas);
export const forgetCoverThumb = (subjectId: string, sessionId?: string) => queue.forget(subjectId, sessionId);
export const suspendCoverThumbs = () => queue.suspend();
export const clearCoverThumbs = () => queue.resume();
