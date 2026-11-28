import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";
import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";
import type { PdfViewerErrorKind } from "@shared/types.js";
import type { Box } from "@shared/analysis.js";
import { placeBox, type OverlayFrame } from "./overlay-geometry.js";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Page geometry in PDF units (CSS points at scale 1, origin top-left of the
 * unrotated page). The overlay layer in Phase 3 works in page-relative units.
 */
export interface PageGeometry {
  readonly pageNumber: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
}

export interface ViewerMetrics {
  readonly liveCanvases: number;
  readonly livePixels: number;
  readonly cancelledRenders: number;
  readonly stalePaints: number;
  readonly renderedPages: number;
  readonly pageErrors: number;
  readonly queuedJobs: number;
  readonly documentPages: number;
}

export interface ViewerCallbacks {
  readonly onPages: (pages: readonly PageGeometry[]) => void;
  readonly onScale: (scale: number) => void;
  readonly onError: (kind: PdfViewerErrorKind, message: string, pageNumber?: number) => void;
  readonly onMetrics: (metrics: ViewerMetrics) => void;
  readonly onCurrentPage: (page: number) => void;
  /**
   * Page overlay boxes changed for a page (Gate 4, contract §12).
   *
   * The controller owns the layer's DOM so the layer's lifetime is the page wrapper's lifetime —
   * a React child would be unmounted by the same re-render that the overlay is meant to survive.
   * The callback exists so the owning component learns the box set and can render labels itself.
   */
  readonly onOverlay?: (pageNumber: number, boxes: readonly OverlayBox[]) => void;
  /** A box was activated (click or Enter/Space). Selection only, never an answer input. */
  readonly onOverlaySelect?: (boxId: string) => void;
}

/**
 * One box the overlay may draw, as the controller receives it.
 *
 * Deliberately not `OverlayBox` from `overlay-evidence.ts`: the controller is a view primitive and
 * has no business knowing about units, sections or drift. It is given a box, a label and the frame
 * that box is stored in, and it draws it.
 */
export interface ViewOverlayBox {
  /** Stable per box, so a re-render replaces rather than duplicates it. */
  readonly id: string;
  /** The box in the frame `unit` names (contract §12, owner §33.1). */
  readonly box: Box;
  /** The accessible name: a printed question number, never translated rule text. */
  readonly label: string;
  /** A non-blocking flag marker (`mark_mismatch`, `section_mismatch`, `unresolved`). */
  readonly flags: readonly string[];
}

export type OverlayBox = ViewOverlayBox;

interface PageRecord {
  readonly pageNumber: number;
  readonly geometry: PageGeometry;
  readonly wrapper: HTMLDivElement;
  readonly canvasHost: HTMLDivElement;
  /**
   * The overlay layer: a SIBLING of `canvasHost`, never a child (contract §12, hazard 8).
   *
   * `#render` and `#release` both call `canvasHost.replaceChildren()`, and `#release` also zeroes
   * the canvas backing store, so anything inside the host is destroyed on every scroll release and
   * every re-render. A sibling survives both, which is exactly why the layer lives here.
   */
  readonly overlayLayer: HTMLDivElement;
  canvas: HTMLCanvasElement | null;
  task: RenderTask | null;
  taskGeneration: number;
  renderedGeneration: number;
  pageProxy: PDFPageProxy | null;
  active: boolean;
  error: { readonly kind: PdfViewerErrorKind; readonly message: string; readonly attempts: number } | null;
  paintedAt: number;
}

interface RenderJob {
  readonly pageNumber: number;
  readonly priority: number;
  readonly generation: number;
}

const PADDING = 16;

export class PdfViewerController {
  readonly #container: HTMLDivElement;
  readonly #scroll: HTMLDivElement;
  readonly #callbacks: ViewerCallbacks;
  readonly #documentKey: string;
  readonly #pages = new Map<number, PageRecord>();
  readonly #queue: RenderJob[] = [];
  readonly #running = new Set<number>();
  /**
   * Overlay boxes by page, held by THIS instance and no other (contract §12).
   *
   * The question viewer's overlay can never write to the scheme viewer's DOM because the data and
   * the layers both belong to one controller. Kept outside the `PageRecord` so a re-created page
   * (a geometry re-read) keeps the boxes its owner already supplied.
   */
  readonly #overlayData = new Map<number, readonly ViewOverlayBox[]>();
  /** The currently highlighted box, so a selection survives a re-place on zoom/resize. */
  #selectedBoxId: string | null = null;
  #enterObserver: IntersectionObserver | null = null;
  #exitObserver: IntersectionObserver | null = null;
  #resizeObserver: ResizeObserver | null = null;
  #loading: PDFDocumentLoadingTask | null = null;
  #document: PDFDocumentProxy | null = null;
  #generation = 0;
  #zoom: number = C.defaultZoom;
  #fitScale: number = 1;
  #scale: number = C.defaultZoom;
  #livePixels = 0;
  #cancelled = 0;
  #cancellationReported = false;
  #stalePaints = 0;
  #rendered = 0;
  #pageErrors = 0;
  #disposed = false;
  #pumpScheduled = false;
  #resizeTimer: ReturnType<typeof setTimeout> | null = null;
  #idleCleanupTimer: ReturnType<typeof setTimeout> | null = null;
  #programmaticScrollDepth = 0;


  constructor(container: HTMLDivElement, documentKey: string, callbacks: ViewerCallbacks) {
    this.#container = container;
    this.#documentKey = documentKey;
    this.#callbacks = callbacks;
    this.#scroll = container.querySelector<HTMLDivElement>(".pdf-scroll")!;
  }

  async open(url: string): Promise<void> {
    const generation = ++this.#generation;
    this.#emit("document-opened");
    try {
      const task = getDocument({
        url,
        cMapUrl: new URL("pdf-assets/cmaps/", document.baseURI).toString(),
        standardFontDataUrl: new URL("pdf-assets/standard_fonts/", document.baseURI).toString(),
        wasmUrl: new URL("pdf-assets/wasm/", document.baseURI).toString(),
        useWorkerFetch: true,
        enableXfa: false,
        // Keep range streaming memory-bounded. Auto-fetching the remainder
        // would defeat the protocol's purpose on large scanned papers.
        disableAutoFetch: true,
        disableStream: false,
        rangeChunkSize: 65536,
        maxImageSize: C.pdfJsImagePixels,
        canvasMaxAreaInBytes: C.pdfJsCanvasAreaBytes,
        verbosity: 0,
      });
      this.#loading = task;
      const pdf = await task.promise;
      if (generation !== this.#generation || this.#disposed) {
        void task.destroy();
        return;
      }
      this.#document = pdf;
      await this.#readGeometry(pdf, generation);
      if (generation !== this.#generation) return;
      this.#installObservers();
      this.#installMeasurementHooks();
      this.#measure();
      this.#refreshPriorities();
      this.#schedule();
    } catch (error) {
      if (generation !== this.#generation || this.#disposed) return;
      this.#callbacks.onError(classify(error), messageOf(error));
    }
  }

  /** Read every page's size up front, in batches, releasing each proxy. */
  async #readGeometry(pdf: PDFDocumentProxy, generation: number): Promise<void> {
    const batchSize = 4;
    for (let start = 1; start <= pdf.numPages; start += batchSize) {
      const numbers = Array.from({ length: Math.min(batchSize, pdf.numPages - start + 1) }, (_, index) => start + index);
      const proxies = await Promise.all(numbers.map((pageNumber) => pdf.getPage(pageNumber)));
      if (generation !== this.#generation) {
        for (const proxy of proxies) proxy.cleanup();
        return;
      }
      for (const proxy of proxies) {
        const viewport = proxy.getViewport({ scale: 1 });
        this.#createPage({
          pageNumber: proxy.pageNumber,
          width: viewport.width,
          height: viewport.height,
          rotation: proxy.rotate,
        });
        proxy.cleanup();
      }
      this.#callbacks.onPages([...this.#pages.values()].map((record) => record.geometry));
      this.#measure();
      this.#refreshPriorities();
      this.#schedule();
    }
  }

  #createPage(geometry: PageGeometry): void {
    const wrapper = document.createElement("div");
    wrapper.className = "pdf-page";
    wrapper.dataset.page = String(geometry.pageNumber);
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", `Page ${geometry.pageNumber}`);
    const host = document.createElement("div");
    host.className = "pdf-page-inner";
    wrapper.append(host);
    // The overlay layer is a sibling of the canvas host and is created and destroyed with the
    // page wrapper, so it can never outlive a page or leak past document destroy (contract §12).
    // It is created even when this viewer will never draw anything (the scheme viewer): an empty
    // layer is one node, and keeping page construction uniform means there is no second code path
    // where "the overlay viewer" could be constructed by mistake.
    const overlay = document.createElement("div");
    overlay.className = "pdf-overlay-layer";
    overlay.dataset.page = String(geometry.pageNumber);
    // Not focusable and not announced: the boxes inside it are the interactive elements. A
    // second focus stop on the page would double every keyboard traversal.
    overlay.setAttribute("aria-hidden", "false");
    wrapper.append(overlay);
    this.#scroll.append(wrapper);
    this.#pages.set(geometry.pageNumber, {
      pageNumber: geometry.pageNumber,
      geometry,
      wrapper,
      canvasHost: host,
      overlayLayer: overlay,
      canvas: null,
      task: null,
      taskGeneration: 0,
      renderedGeneration: -1,
      pageProxy: null,
      active: false,
      error: null,
      paintedAt: 0,
    });
  }

  /**
   * Replace the boxes drawn on one page (Gate 4, contract §12).
   *
   * Idempotent by construction: the layer's children are replaced wholesale, so a repeated call
   * cannot duplicate a box and a call with an empty list clears the layer. Positions come from
   * `placeBox`, which is the ONE place a stored frame becomes pixels (owner §33.1).
   *
   * Called by the owner when committed evidence arrives or the run changes; `#measure()` calls the
   * re-placement half of it so zoom and resize move the boxes with the paper.
   */
  setOverlay(pageNumber: number, boxes: readonly ViewOverlayBox[]): void {
    const record = this.#pages.get(pageNumber);
    if (!record) return;
    this.#overlayData.set(pageNumber, [...boxes]);
    this.#drawOverlay(record);
    this.#callbacks.onOverlay?.(pageNumber, [...boxes]);
  }

  /** Drop every box on every page (a run switch, a stale analysis, or teardown). */
  clearOverlay(): void {
    this.#overlayData.clear();
    this.#selectedBoxId = null;
    for (const record of this.#pages.values()) this.#drawOverlay(record);
  }

  /** Highlight one box without changing any geometry. */
  setSelectedBox(boxId: string | null): void {
    if (this.#selectedBoxId === boxId) return;
    this.#selectedBoxId = boxId;
    // Only the attribute changes: no re-layout, so a keyboard user does not lose their place.
    for (const record of this.#pages.values()) {
      for (const node of record.overlayLayer.querySelectorAll<HTMLElement>(".pdf-overlay-box")) {
        node.setAttribute("aria-pressed", node.dataset.boxId === boxId ? "true" : "false");
      }
    }
  }

  /**
   * Draw one page's layer from the data currently held for it.
   *
   * Deliberately has no side effects on the canvas or the render queue: an overlay draw never
   * invalidates a render, so a box arriving cannot cause the page under it to repaint.
   */
  #drawOverlay(record: PageRecord): void {
    const layer = record.overlayLayer;
    // A page with no data draws nothing — the layer is emptied rather than hidden, so a later
    // draw cannot stack on top of a stale child list.
    layer.replaceChildren();
    const boxes = this.#overlayData.get(record.pageNumber);
    if (!boxes || boxes.length === 0) return;

    // The frame every box on this page is resolved against. A page whose own size is unknown (a
    // failed page) produces holes rather than a guessed one (owner §33.1).
    const frame: OverlayFrame = {
      pageWidthPt: record.geometry.width,
      pageHeightPt: record.geometry.height,
      scale: this.#scale,
    };

    const list = document.createElement("ol");
    list.className = "pdf-overlay-boxes";
    for (const item of boxes) {
      const placed = placeBox(item.box, frame);
      if (!placed.ok) continue; // A box that cannot be placed is one skipped box, not a dead viewer.
      const entry = document.createElement("li");
      entry.className = "pdf-overlay-box";
      entry.dataset.boxId = item.id;
      entry.dataset.page = String(record.pageNumber);
      // Keyboard-operable and named: a box is a real control, not a coloured rectangle.
      entry.tabIndex = 0;
      entry.setAttribute("role", "button");
      entry.setAttribute("aria-label", item.label);
      entry.setAttribute("aria-pressed", item.id === this.#selectedBoxId ? "true" : "false");
      if (item.flags.length > 0) entry.dataset.flags = item.flags.join(" ");
      // The frame is recorded on the node so the measurement can confirm WHICH arithmetic ran
      // (owner §33.1), rather than inferring it from the numbers it is trying to check.
      entry.dataset.unit = item.box.unit;
      // Select/highlight only (contract §12: no answer input in Phase 3). The listener is added
      // per box and the box is removed with the layer, so it cannot outlive its element.
      const select = () => this.#callbacks.onOverlaySelect?.(item.id);
      entry.addEventListener("click", select);
      entry.addEventListener("keydown", (event) => {
        // A div with role=button does not get Enter/Space activation for free.
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select();
        }
      });
      const { left, top, width, height } = placed.rect;
      entry.style.left = `${left}px`;
      entry.style.top = `${top}px`;
      entry.style.width = `${width}px`;
      entry.style.height = `${height}px`;
      list.append(entry);
    }
    layer.append(list);
  }

  #installObservers(): void {
    this.#enterObserver?.disconnect();
    this.#exitObserver?.disconnect();
    this.#resizeObserver?.disconnect();

    this.#enterObserver = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const record = this.#pages.get(Number((entry.target as HTMLElement).dataset.page));
          if (!record || record.active) continue;
          record.active = true;
          changed = true;
        }
        if (changed) this.#onActiveChange();
      },
      { root: this.#scroll, rootMargin: `${C.prefetchMarginPx}px 0px` },
    );

    // A second, larger observer decides when a page really leaves. Because it
    // fires later than the enter observer, the page has to travel an extra
    // hysteresis distance before its canvas is eligible for release.
    this.#exitObserver = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          if (entry.isIntersecting) continue;
          const record = this.#pages.get(Number((entry.target as HTMLElement).dataset.page));
          if (!record || !record.active) continue;
          record.active = false;
          // Leaving the active zone is an explicit release event. The counter
          // pass below remains authoritative for cap/pixel enforcement.
          this.#release(record);
          changed = true;
        }
        if (changed) this.#onActiveChange();
      },
      { root: this.#scroll, rootMargin: `${C.prefetchMarginPx + C.hysteresisPx}px 0px` },
    );

    this.#resizeObserver = new ResizeObserver(() => this.#onResize());
    this.#resizeObserver.observe(this.#scroll);

    for (const record of this.#pages.values()) {
      this.#enterObserver.observe(record.wrapper);
      this.#exitObserver.observe(record.wrapper);
    }
  }

  #onActiveChange(): void {
    this.#refreshPriorities();
    this.#enforceMemoryBound();
    this.#schedule();
    this.#emitMetrics();
  }

  #onResize(): void {
    if (this.#resizeTimer) clearTimeout(this.#resizeTimer);
    this.#resizeTimer = setTimeout(() => {
      this.#resizeTimer = null;
      const anchor = this.#captureAnchor();
      this.#invalidateRenders();
      this.#measure();
      this.#restoreAnchor(anchor);
      this.#refreshPriorities();
      this.#schedule();
    }, C.resizeDebounceMs);
  }

  setZoom(zoom: number): void {
    if (zoom === this.#zoom) return;
    const anchor = this.#captureAnchor();
    this.#invalidateRenders();
    this.#zoom = zoom;
    this.#measure();
    this.#restoreAnchor(anchor);
    this.#callbacks.onScale(this.#scale);
    this.#refreshPriorities();
    this.#schedule();
  }

  /** Fit-to-width, multiplied by the discrete zoom step. */
  #measure(): void {
    const width = this.#scroll.clientWidth - PADDING * 2;
    let widest = 0;
    for (const record of this.#pages.values()) widest = Math.max(widest, record.geometry.width);
    this.#fitScale = widest > 0 && width > 0 ? width / widest : 1;
    this.#scale = this.#fitScale * this.#zoom;
    for (const record of this.#pages.values()) {
      const { width: pageWidth, height: pageHeight } = record.geometry;
      record.wrapper.style.width = `${Math.round(pageWidth * this.#scale)}px`;
      record.wrapper.style.height = `${Math.round(pageHeight * this.#scale)}px`;
      record.canvasHost.style.width = `${Math.round(pageWidth * this.#scale)}px`;
      record.canvasHost.style.height = `${Math.round(pageHeight * this.#scale)}px`;
      if (record.canvas) {
        record.canvas.style.width = `${Math.round(pageWidth * this.#scale)}px`;
        record.canvas.style.height = `${Math.round(pageHeight * this.#scale)}px`;
      }
      // Zoom and resize both land here, so re-placing the overlay here is what makes boxes track
      // the paper through both (contract §12). The layer itself is never touched.
      this.#drawOverlay(record);
    }
    this.#callbacks.onScale(this.#scale);
  }

  #captureAnchor(): { page: number; fraction: number } | null {
    const top = this.#scroll.scrollTop;
    for (const record of this.#pages.values()) {
      const start = record.wrapper.offsetTop;
      const end = start + record.wrapper.offsetHeight;
      if (top >= start && top < end) {
        return { page: record.pageNumber, fraction: (top - start) / Math.max(1, record.wrapper.offsetHeight) };
      }
    }
    return null;
  }

  #restoreAnchor(anchor: { page: number; fraction: number } | null): void {
    if (!anchor) return;
    const record = this.#pages.get(anchor.page);
    if (!record) return;
    this.#scroll.scrollTop = record.wrapper.offsetTop + record.wrapper.offsetHeight * anchor.fraction;
  }

  #invalidateRenders(): void {
    // Scale changes invalidate every bitmap. Generation invalidation makes an
    // in-flight completion unable to paint the old viewport.
    this.#generation += 1;
    this.#queue.length = 0;
    for (const record of this.#pages.values()) {
      this.#release(record);
      record.renderedGeneration = -1;
    }
  }

  #refreshPriorities(): void {
    const center = this.#scroll.scrollTop + this.#scroll.clientHeight / 2;
    this.#queue.length = 0;
    for (const record of this.#pages.values()) {
      if (!record.active || record.canvas || record.error) continue;
      const middle = record.wrapper.offsetTop + record.wrapper.offsetHeight / 2;
      this.#queue.push({
        pageNumber: record.pageNumber,
        priority: Math.abs(middle - center),
        generation: this.#generation,
      });
    }
    this.#queue.sort((a, b) => a.priority - b.priority);
  }

  #schedule(): void {
    if (this.#pumpScheduled || this.#disposed) return;
    this.#pumpScheduled = true;
    queueMicrotask(() => {
      this.#pumpScheduled = false;
      void this.#pump();
    });
  }

  async #pump(): Promise<void> {
    if (this.#disposed) return;
    while (this.#running.size < C.renderConcurrency && this.#queue.length > 0) {
      const job = this.#queue.shift()!;
      const record = this.#pages.get(job.pageNumber);
      // A fast drag can move 30 pages in one frame. A job whose page left the
      // active zone is dropped here and never started.
      if (!record || !record.active || record.canvas || record.error) continue;
      if (job.generation !== this.#generation) continue;
      this.#running.add(job.pageNumber);
      void this.#render(record, job.generation).finally(() => {
        this.#running.delete(job.pageNumber);
        this.#maybeReportCancellation();
        this.#schedule();
      });
    }
    this.#emitMetrics();
  }

  async #render(record: PageRecord, generation: number): Promise<void> {
    const pdf = this.#document;
    if (!pdf) return;
    const taskGeneration = ++record.taskGeneration;
    let pageProxy: PDFPageProxy | null = null;
    try {
      pageProxy = await pdf.getPage(record.pageNumber);
      if (this.#isStale(record, generation, taskGeneration)) {
        pageProxy.cleanup();
        return;
      }
      record.pageProxy = pageProxy;
      const viewport = pageProxy.getViewport({ scale: this.#scale });
      const dpr = Math.min(window.devicePixelRatio || 1, C.dprCap);
      const pixelBudgetScale = Math.sqrt(C.perCanvasPixels / Math.max(1, viewport.width * viewport.height));
      const backingScale = Math.max(0.1, Math.min(dpr, pixelBudgetScale));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width * backingScale));
      canvas.height = Math.max(1, Math.floor(viewport.height * backingScale));
      canvas.style.width = `${Math.round(viewport.width)}px`;
      canvas.style.height = `${Math.round(viewport.height)}px`;
      canvas.dataset.page = String(record.pageNumber);
      record.canvasHost.replaceChildren(canvas);
      record.canvas = canvas;
      this.#livePixels += canvas.width * canvas.height;
      // Enforce the hard bound immediately after allocation, before rendering
      // can complete. Observer timing is never trusted for memory safety.
      this.#enforceMemoryBound();
      if (!record.canvas || this.#isStale(record, generation, taskGeneration)) {
        pageProxy.cleanup();
        return;
      }
      record.task = pageProxy.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport,
        transform: backingScale === 1 ? undefined : [backingScale, 0, 0, backingScale, 0, 0],
      });
      await record.task.promise;
      // RenderTask can settle after cancellation. It is only a stale paint if
      // this task's canvas is still attached to the DOM, i.e. something could
      // actually have been shown from a released or superseded render.
      if (this.#isStale(record, generation, taskGeneration)) {
        if (record.canvas === canvas && canvas.isConnected) this.#stalePaints += 1;
        this.#release(record);
        return;
      }
      record.renderedGeneration = generation;
      record.paintedAt = performance.now();
      record.error = null;
      this.#rendered += 1;
      this.#enforceMemoryBound();
    } catch (error) {
      if (isCancellation(error)) {
        this.#cancelled += 1;
        // Cancellation is control flow. It is reported once, at dispose, as
        // an aggregate count rather than one JSONL line per cancelled task.
        return;
      }
      if (this.#isStale(record, generation, taskGeneration)) return;
      const attempts = (record.error?.attempts ?? 0) + 1;
      this.#pageErrors += 1;
      record.error = { kind: "page_render_failure", message: messageOf(error), attempts };
      this.#callbacks.onError("page_render_failure", messageOf(error), record.pageNumber);
      this.#release(record);
    } finally {
      record.task = null;
      if (record.pageProxy) {
        record.pageProxy.cleanup();
        record.pageProxy = null;
      }
      this.#emitMetrics();
    }
  }

  #isStale(record: PageRecord, generation: number, taskGeneration: number): boolean {
    return (
      this.#disposed ||
      generation !== this.#generation ||
      taskGeneration !== record.taskGeneration ||
      !record.active
    );
  }

  retry(pageNumber: number): void {
    const record = this.#pages.get(pageNumber);
    if (!record?.error) return;
    if (record.error.attempts >= C.retryCap) return;
    record.error = null;
    record.active = true;
    this.#refreshPriorities();
    this.#schedule();
  }

  /**
   * The memory bound is enforced by counters, not by trusting observers to have
   * fired. Farthest-from-viewport pages lose their canvas first.
   */
  #enforceMemoryBound(): void {
    const center = this.#scroll.scrollTop + this.#scroll.clientHeight / 2;
    const live = [...this.#pages.values()].filter((record) => record.canvas !== null);
    live.sort((a, b) => Math.abs(this.#middle(b) - center) - Math.abs(this.#middle(a) - center));
    while (live.length > C.hardCanvasCap || this.#livePixels > C.totalCanvasPixels) {
      const record = live.shift();
      if (!record) break;
      this.#release(record);
    }
    this.#emitMetrics();
  }

  #middle(record: PageRecord): number {
    return record.wrapper.offsetTop + record.wrapper.offsetHeight / 2;
  }

  /** Cancel, zero the backing store, drop the element, release the page proxy. */
  #release(record: PageRecord): void {
    if (record.task) {
      record.task.cancel();
      record.task = null;
      record.taskGeneration += 1;
    }
    if (record.pageProxy) {
      record.pageProxy.cleanup();
      record.pageProxy = null;
    }
    const canvas = record.canvas;
    if (canvas) {
      this.#livePixels -= canvas.width * canvas.height;
      // Removing the element is not enough: zeroing the attributes frees the
      // backing store, which is where the memory actually lives.
      canvas.width = 0;
      canvas.height = 0;
      canvas.remove();
      record.canvas = null;
    }
    record.canvasHost.replaceChildren();
  }

  scrollToPage(pageNumber: number): void {
    const record = this.#pages.get(pageNumber);
    if (!record) return;
    this.#scroll.scrollTop = record.wrapper.offsetTop;
    this.onScroll();
  }

  onScroll(): void {
    if (this.#programmaticScrollDepth > 0) return;
    if (this.#idleCleanupTimer) clearTimeout(this.#idleCleanupTimer);
    this.#idleCleanupTimer = setTimeout(() => {
      this.#idleCleanupTimer = null;
      void this.forceCleanup();
    }, C.idleCleanupMs);
    const center = this.#scroll.scrollTop + this.#scroll.clientHeight / 3;
    let current = 1;
    for (const record of this.#pages.values()) {
      if (record.wrapper.offsetTop <= center) current = record.pageNumber;
    }
    this.#callbacks.onCurrentPage(current);
    this.#refreshPriorities();
    this.#schedule();
  }

  get scrollElement(): HTMLDivElement {
    return this.#scroll;
  }

  get scrollableHeight(): number {
    return Math.max(0, this.#scroll.scrollHeight - this.#scroll.clientHeight);
  }

  pageHost(pageNumber: number): HTMLElement | null {
    return this.#pages.get(pageNumber)?.canvasHost ?? null;
  }

  async forceCleanup(): Promise<void> {
    // Cleanup may have been requested while the final visible render was still
    // settling. Retry briefly instead of silently dropping the idle cleanup.
    for (let attempt = 0; attempt < 20 && this.#running.size !== 0 && !this.#disposed; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (this.#running.size !== 0 || this.#disposed) return;
    await this.#document?.cleanup(false);
  }

  metrics(): ViewerMetrics {
    return {
      liveCanvases: [...this.#pages.values()].filter((record) => record.canvas !== null).length,
      livePixels: this.#livePixels,
      cancelledRenders: this.#cancelled,
      stalePaints: this.#stalePaints,
      renderedPages: this.#rendered,
      pageErrors: this.#pageErrors,
      queuedJobs: this.#queue.length,
      documentPages: this.#pages.size,
    };
  }

  #emitMetrics(): void {
    const metrics = this.metrics();
    this.#callbacks.onMetrics(metrics);
    // Test harness hook. It carries counters only; no renderer state is shared
    // between viewer instances or exposed as a public application API.
    window.dispatchEvent(new CustomEvent("pdf-viewer-metrics", { detail: metrics }));
  }

  #maybeReportCancellation(): void {
    if (!this.#disposed || this.#running.size !== 0 || this.#cancelled === 0 || this.#cancellationReported) return;
    this.#cancellationReported = true;
    this.#callbacks.onError("cancelled", `${this.#cancelled} renders cancelled`, undefined);
    this.#cancelled = 0;
  }

  /**
   * Measurement support for the Gate 4 overlay placement run (`scripts/measure-overlay.mjs`).
   *
   * Two things the measurement needs and the product must not expose as an API, following the
   * existing `pdf-viewer-metrics` hook's shape exactly (an event carrying plain data, no public
   * method and no shared renderer state):
   *
   * - **seed**: draw a box on one page at a known page-relative rect, in a named frame, so the
   *   measurement has something real to compare against. It goes through the SAME `setOverlay` and
   *   the SAME `drawOverlay`/`placeBox` code the product uses, so what it measures is the shipped
   *   arithmetic rather than a copy of it.
   * - **report**: read back every mounted box's actual rect (from the DOM) alongside the page's own
   *   canvas rect, so a reader can compute placement error in CSS pixels.
   *
   * Both are inert until a listener asks: no cost while running, and nothing a product path calls.
   */
  #installMeasurementHooks(): void {
    this.#onMeasureSeed = (event: Event) => {
      const detail = (event as CustomEvent<{
        pageNumber: number;
        boxes: readonly { id: string; unit: "pdf-points" | "normalised"; x: number; y: number; width: number; height: number }[];
      }>).detail;
      if (!detail || !detail.boxes) return;
      this.setOverlay(detail.pageNumber, detail.boxes.map((box) => ({
        id: box.id,
        box: { unit: box.unit, x: box.x, y: box.y, width: box.width, height: box.height },
        label: box.id,
        flags: [],
      })));
    };
    this.#onMeasureReport = (event: Event) => {
      const detail = (event as CustomEvent<{ reply: (value: unknown) => void }>).detail;
      if (!detail?.reply) return;
      detail.reply(this.#measureOverlay());
    };
    window.addEventListener("pdf-overlay-measure-seed", this.#onMeasureSeed);
    window.addEventListener("pdf-overlay-measure-report", this.#onMeasureReport);
  }

  #onMeasureSeed: ((event: Event) => void) | null = null;
  #onMeasureReport: ((event: Event) => void) | null = null;

  /**
   * One reading of every mounted overlay box, in CSS pixels, against its page's canvas.
   *
   * The error it makes computable is the one that matters: a box drawn from a stored frame must land
   * at `stored * pageSize(or 1) * scale` within the page. Reporting the page's canvas rect and the
   * box's rect rather than a verdict keeps the arithmetic in the measurement script, where a reader
   * can check it.
   */
  #measureOverlay(): readonly {
    pageNumber: number;
    boxId: string | null;
    canvas: { left: number; top: number; width: number; height: number; backingWidth: number; backingHeight: number } | null;
    wrapper: { left: number; top: number; width: number; height: number };
    /** The page's displayed size at scale 1, and the viewer's scale — the frame placeBox used. */
    geometry: { widthPt: number; heightPt: number; rotation: number; scale: number };
    boxes: readonly { boxId: string | null; left: number; top: number; width: number; height: number; unit: string | null }[];
  }[] {
    const out: {
      pageNumber: number;
      boxId: string | null;
      canvas: { left: number; top: number; width: number; height: number; backingWidth: number; backingHeight: number } | null;
      wrapper: { left: number; top: number; width: number; height: number };
      geometry: { widthPt: number; heightPt: number; rotation: number; scale: number };
      boxes: readonly { boxId: string | null; left: number; top: number; width: number; height: number; unit: string | null }[];
    }[] = [];
    for (const record of this.#pages.values()) {
      const layer = record.overlayLayer;
      if (!layer) continue;
      const entries = [...layer.querySelectorAll<HTMLElement>(".pdf-overlay-box")];
      if (entries.length === 0) continue;
      const wrapperRect = record.wrapper.getBoundingClientRect();
      const canvasRect = record.canvas?.getBoundingClientRect() ?? null;
      const canvas = canvasRect
        ? {
            left: canvasRect.left - wrapperRect.left,
            top: canvasRect.top - wrapperRect.top,
            width: canvasRect.width,
            height: canvasRect.height,
            backingWidth: record.canvas?.width ?? 0,
            backingHeight: record.canvas?.height ?? 0,
          }
        : null;
      out.push({
        pageNumber: record.pageNumber,
        boxId: null,
        canvas,
        wrapper: { left: 0, top: 0, width: wrapperRect.width, height: wrapperRect.height },
        // The same frame the boxes were placed in, so the measurement can recompute the expected
        // rect independently of `placeBox` and compare rather than trusting the same code twice.
        geometry: {
          widthPt: record.geometry.width,
          heightPt: record.geometry.height,
          rotation: record.geometry.rotation,
          scale: this.#scale,
        },
        boxes: entries.map((entry) => {
          const rect = entry.getBoundingClientRect();
          return {
            boxId: entry.dataset.boxId ?? null,
            left: rect.left - wrapperRect.left,
            top: rect.top - wrapperRect.top,
            width: rect.width,
            height: rect.height,
            unit: entry.dataset.unit ?? null,
          };
        }),
      });
    }
    return out;
  }

  #emit(event: string, message?: string, pageNumber?: number): void {
    window.dispatchEvent(
      new CustomEvent("pdf-viewer-telemetry", {
        detail: { documentKey: this.#documentKey, event, message, pageNumber },
      }),
    );
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#generation += 1;
    this.#queue.length = 0;
    if (this.#resizeTimer) clearTimeout(this.#resizeTimer);
    if (this.#idleCleanupTimer) clearTimeout(this.#idleCleanupTimer);
    this.#enterObserver?.disconnect();
    this.#exitObserver?.disconnect();
    this.#resizeObserver?.disconnect();
    // The measurement hooks are window-level listeners, so they are removed here or the window
    // accumulates one pair per viewer instance across a session's lifetime.
    if (this.#onMeasureSeed) window.removeEventListener("pdf-overlay-measure-seed", this.#onMeasureSeed);
    if (this.#onMeasureReport) window.removeEventListener("pdf-overlay-measure-report", this.#onMeasureReport);
    this.#onMeasureSeed = null;
    this.#onMeasureReport = null;
    this.#enterObserver = null;
    this.#exitObserver = null;
    this.#resizeObserver = null;
    for (const record of this.#pages.values()) this.#release(record);
    this.#pages.clear();
    // The overlay data belongs to this instance and goes with it, so a re-created controller for
    // the same session cannot inherit boxes from the previous document (contract §12).
    this.#overlayData.clear();
    this.#livePixels = 0;
    const loading = this.#loading;
    this.#loading = null;
    const document = this.#document;
    this.#document = null;
    // Cleanup releases loaded fonts and transport resources before destroying
    // the loading task, which is what terminates the worker.
    void document?.cleanup().catch(() => undefined).finally(() => { void loading?.destroy(); });
    this.#maybeReportCancellation();
    this.#emit("document-closed");
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isCancellation(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name ?? "";
  return name === "RenderingCancelledException" || /RenderingCancelledException/.test(messageOf(error));
}

function classify(error: unknown): PdfViewerErrorKind {
  const name = (error as { name?: string } | null)?.name ?? "";
  const message = messageOf(error);
  if (name === "PasswordException") return "password_protected";
  if (name === "MissingPDFException" || name === "UnexpectedResponseException" || /404|not found|Unexpected server response/i.test(message)) return "missing_file";
  if (name === "InvalidPDFException" || /invalid|corrupt|format|Invalid PDF structure/i.test(message)) return "invalid_pdf";
  if (/worker/i.test(message)) return "worker_failure";
  return "invalid_pdf";
}
