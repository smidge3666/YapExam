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
import { bindOverlayActivation, type OverlayMark } from "./overlay-evidence.js";
import type { Box } from "@shared/analysis.js";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Displayed PDF.js viewport dimensions at scale 1 (including page rotation).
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
  /** A fragment was activated (click or Enter/Space). Select its unit, never an answer input. */
  readonly onOverlaySelect?: (unitId: string) => void;
  readonly onFeedback?: (feedback: FeedbackTarget | null) => void;
  readonly onSchemeRepair?: (unitId: string) => void;
}

/**
 * A normalized question fragment and its display text.
 */
export interface FeedbackTarget {
  readonly kind: "grade" | "saved";
  readonly unitId: string;
  readonly revision: number;
  readonly host: HTMLDivElement;
}

export interface ViewOverlayBox {
  readonly id: string;
  readonly unitId: string;
  /** Top-left origin, relative to the rendered viewport (`0..1`). */
  readonly box: Box;
  readonly label: string;
  readonly section: string;
  readonly warning: string | null;
  readonly mark: OverlayMark | null;
  readonly gradeRevision?: number;
  readonly feedbackLabel?: string;
  readonly savedRevision?: number;
  readonly savedLabel?: string;
  readonly savedButtonText?: string;
  readonly schemeMenuLabel?: string;
  readonly schemeRepairLabel?: string;
}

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
  viewportWidth: number;
  viewportHeight: number;
  canvas: HTMLCanvasElement | null;
  pendingCanvas: HTMLCanvasElement | null;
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
  readonly visible: boolean;
  readonly generation: number;
}

export class PdfViewerController {
  readonly #container: HTMLDivElement;
  readonly #scroll: HTMLDivElement;
  readonly #stack: HTMLDivElement;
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
  /** All fragments of the selected unit highlight together. */
  #selectedUnitId: string | null = null;
  #feedback: { kind: FeedbackTarget["kind"]; page: number; button: HTMLButtonElement; host: HTMLDivElement } | null = null;
  #enterObserver: IntersectionObserver | null = null;
  #exitObserver: IntersectionObserver | null = null;
  #resizeObserver: ResizeObserver | null = null;
  #loading: PDFDocumentLoadingTask | null = null;
  #document: PDFDocumentProxy | null = null;
  #generation = 0;
  #zoom: number = C.defaultZoom;
  #scale: number = C.defaultZoom;
  #measuredWidth = 0;
  #livePixels = 0;
  #cancelled = 0;
  #cancellationReported = false;
  #stalePaints = 0;
  #rendered = 0;
  #pageErrors = 0;
  #disposed = false;
  #disposePromise: Promise<void> | null = null;
  #pumpScheduled = false;
  #resizeTimer: ReturnType<typeof setTimeout> | null = null;
  #idleCleanupTimer: ReturnType<typeof setTimeout> | null = null;
  #programmaticScrollDepth = 0;


  constructor(container: HTMLDivElement, documentKey: string, callbacks: ViewerCallbacks) {
    this.#container = container;
    this.#documentKey = documentKey;
    this.#callbacks = callbacks;
    this.#scroll = container.querySelector<HTMLDivElement>(".pdf-scroll")!;
    this.#stack = this.#scroll.querySelector<HTMLDivElement>(".pdf-page-stack")!;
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
      // A concurrent dispose owns the loading task, including a task not yet open.
      if (generation !== this.#generation || this.#disposed) return;
      this.#document = pdf;
      await this.#readGeometry(pdf, generation);
      if (generation !== this.#generation) return;
      this.#installObservers();
      this.#measure();
      this.#centerHorizontally();
      this.#refreshPriorities();
      this.#schedule();
    } catch (error) {
      if (generation !== this.#generation || this.#disposed) return;
      this.#callbacks.onError(classify(error), messageOf(error));
    }
  }

  /** Read sizes in batches, but commit layout once so late wide pages cannot change the zoom. */
  async #readGeometry(pdf: PDFDocumentProxy, generation: number): Promise<void> {
    const geometries: PageGeometry[] = [];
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
        geometries.push({
          pageNumber: proxy.pageNumber,
          width: viewport.width,
          height: viewport.height,
          rotation: proxy.rotate,
        });
        proxy.cleanup();
      }
    }
    for (const geometry of geometries) this.#createPage(geometry);
    this.#callbacks.onPages(geometries);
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
    this.#stack.append(wrapper);
    this.#pages.set(geometry.pageNumber, {
      pageNumber: geometry.pageNumber,
      geometry,
      wrapper,
      canvasHost: host,
      overlayLayer: overlay,
      viewportWidth: 0,
      viewportHeight: 0,
      canvas: null,
      pendingCanvas: null,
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
   * cannot duplicate a box and a call with an empty list clears the layer.
   *
   * Called by the owner when committed evidence arrives or the run changes; `#measure()` calls the
   * re-placement half of it so zoom and resize move the boxes with the paper.
   */
  setOverlay(pageNumber: number, boxes: readonly ViewOverlayBox[]): void {
    const record = this.#pages.get(pageNumber);
    if (!record) return;
    // Polling can return the same evidence while a different unit is being graded.
    // Preserve the anchor and keyboard focus when the visible projection is unchanged.
    if (JSON.stringify(this.#overlayData.get(pageNumber) ?? []) === JSON.stringify(boxes)) return;
    if (boxes.length) this.#overlayData.set(pageNumber, boxes);
    else this.#overlayData.delete(pageNumber);
    this.#drawOverlay(record);
  }

  /** Drop every box on every page (a run switch, a stale analysis, or teardown). */
  clearOverlay(): void {
    this.#closeFeedback();
    this.#overlayData.clear();
    this.#selectedUnitId = null;
    for (const record of this.#pages.values()) this.#drawOverlay(record);
  }

  /** Highlight all fragments of a unit without changing geometry. */
  setSelectedUnit(unitId: string | null): void {
    if (this.#selectedUnitId === unitId) return;
    this.#closeFeedback();
    this.#selectedUnitId = unitId;
    // Only the attribute changes: no re-layout, so a keyboard user does not lose their place.
    for (const record of this.#pages.values()) {
      for (const node of record.overlayLayer.querySelectorAll<HTMLElement>(".pdf-overlay-box")) {
        const selected = node.dataset.unitId === unitId;
        node.setAttribute("aria-pressed", String(selected));
        for (const button of node.parentElement?.querySelectorAll<HTMLButtonElement>(".pdf-overlay-disclosure:not(.pdf-scheme-menu)") ?? []) {
          button.hidden = !selected;
        }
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
    if (this.#feedback?.page === record.pageNumber) this.#closeFeedback();
    const layer = record.overlayLayer;
    // A page with no data draws nothing — the layer is emptied rather than hidden, so a later
    // draw cannot stack on top of a stale child list.
    const active = document.activeElement;
    const focusedId = active instanceof HTMLElement && layer.contains(active) ? active.dataset.boxId : null;
    const focusedKind = active instanceof HTMLElement ? active.dataset.disclosureKind : undefined;
    let restoreFocus: HTMLElement | undefined;
    layer.replaceChildren();
    const boxes = this.#overlayData.get(record.pageNumber);
    if (!boxes || boxes.length === 0) return;

    const list = document.createElement("ol");
    list.className = "pdf-overlay-boxes";
    for (const item of boxes) {
      const fragment = document.createElement("li");
      fragment.className = "pdf-overlay-fragment";
      const entry = document.createElement("div");
      entry.className = "pdf-overlay-box";
      entry.dataset.boxId = item.id;
      entry.dataset.unitId = item.unitId;
      entry.dataset.page = String(record.pageNumber);
      // Keyboard-operable and named: a box is a real control, not a coloured rectangle.
      entry.tabIndex = 0;
      entry.setAttribute("role", "button");
      if (item.id === focusedId) restoreFocus = entry;
      entry.setAttribute("aria-label", item.mark ? `${item.label}. ${item.mark.label}` : item.label);
      if (item.mark) {
        if (item.mark.kind !== "review") entry.dataset.mark = item.mark.kind;
        const score = document.createElement("span");
        score.className = "pdf-overlay-mark";
        score.textContent = item.mark.label;
        entry.append(score);
      }
      entry.setAttribute("aria-pressed", item.unitId === this.#selectedUnitId ? "true" : "false");
      entry.title = item.warning ?? item.section;
      entry.setAttribute("aria-description", item.warning ? `${item.section}. ${item.warning}` : item.section);
      if (item.warning) {
        const badge = document.createElement("span");
        badge.className = "pdf-overlay-warning";
        badge.textContent = "!";
        badge.setAttribute("aria-hidden", "true");
        entry.append(badge);
      }
      // The role=button list item needs explicit keyboard activation.
      bindOverlayActivation(entry, item.unitId, id => this.#callbacks.onOverlaySelect?.(id));
      const [x, y, width, height] = item.box;
      entry.style.left = `${x * record.viewportWidth}px`;
      entry.style.top = `${y * record.viewportHeight}px`;
      entry.style.width = `${width * record.viewportWidth}px`;
      entry.style.height = `${height * record.viewportHeight}px`;
      fragment.append(entry);
      const addDisclosure = (kind: FeedbackTarget["kind"], revision: number, label: string, text: string) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `pdf-overlay-disclosure pdf-overlay-${kind === "grade" ? "score" : "saved"}-control`;
        button.dataset.boxId = item.id;
        button.dataset.disclosureKind = kind;
        button.hidden = item.unitId !== this.#selectedUnitId;
        button.style.left = kind === "grade" ? entry.style.left : `${(x + width) * record.viewportWidth}px`;
        button.style.top = entry.style.top;
        button.textContent = text;
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-expanded", "false");
        button.addEventListener("click", () => this.#toggleFeedback(record, item.unitId, button, kind, revision, label));
        fragment.append(button);
        if (focusedKind === kind && item.id === focusedId && !button.hidden) restoreFocus = button;
      };
      if (item.mark && item.gradeRevision !== undefined && item.feedbackLabel) {
        addDisclosure("grade", item.gradeRevision, item.feedbackLabel, item.mark.label.split(" · ")[0]!);
      }
      if (item.savedRevision !== undefined && item.savedLabel && item.savedButtonText) {
        entry.dataset.saved = "true";
        addDisclosure("saved", item.savedRevision, item.savedLabel, item.savedButtonText);
      }
      if (item.schemeMenuLabel && item.schemeRepairLabel) {
        const menu = document.createElement("button");
        menu.type = "button";
        menu.className = "pdf-overlay-disclosure pdf-scheme-menu";
        menu.style.left = `${(x + width) * record.viewportWidth}px`;
        menu.style.top = `${(y + height) * record.viewportHeight}px`;
        menu.textContent = "⋯";
        menu.setAttribute("aria-label", item.schemeMenuLabel);
        menu.setAttribute("aria-expanded", "false");
        menu.dataset.boxId = item.id;
        const action = document.createElement("button");
        action.type = "button";
        action.className = "pdf-scheme-menu-action";
        action.textContent = item.schemeRepairLabel;
        action.style.left = menu.style.left;
        action.style.top = menu.style.top;
        action.hidden = true;
        const close = (focus = false) => {
          action.hidden = true;
          menu.setAttribute("aria-expanded", "false");
          if (focus) menu.focus({ preventScroll: true });
        };
        menu.addEventListener("click", () => {
          if (!action.hidden) { close(); return; }
          action.hidden = false;
          menu.setAttribute("aria-expanded", "true");
          action.focus({ preventScroll: true });
        });
        action.addEventListener("click", () => { close(true); this.#callbacks.onSchemeRepair?.(item.unitId); });
        for (const control of [menu, action]) {
          control.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); close(true); } });
          control.addEventListener("blur", event => { if (event.relatedTarget !== menu && event.relatedTarget !== action) close(); });
        }
        fragment.append(menu, action);
      }
      list.append(fragment);
    }
    layer.append(list);
    restoreFocus?.focus({ preventScroll: true });
  }

  #toggleFeedback(record: PageRecord, unitId: string, button: HTMLButtonElement, kind: FeedbackTarget["kind"], revision: number, label: string): void {
    if (this.#feedback?.button === button) { this.#closeFeedback(); return; }
    this.#closeFeedback();
    if (unitId !== this.#selectedUnitId || button.hidden) return;
    const host = document.createElement("div");
    host.className = `pdf-feedback pdf-${kind === "grade" ? "grade-feedback" : "saved-answer"}`;
    host.id = `pdf-${kind === "grade" ? "grade-feedback" : "saved-answer"}`;
    host.setAttribute("role", "region");
    host.setAttribute("aria-label", label);
    this.#container.append(host);
    this.#feedback = { kind, page: record.pageNumber, button, host };
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-controls", host.id);
    if (!this.#positionFeedback()) return;
    document.addEventListener("pointerdown", this.#outsideFeedback, true);
    document.addEventListener("keydown", this.#feedbackKey, true);
    this.#callbacks.onFeedback?.({ kind, unitId, revision, host });
  }

  #outsideFeedback = (event: PointerEvent): void => {
    const feedback = this.#feedback;
    if (feedback && event.target instanceof Node && !feedback.host.contains(event.target) && !feedback.button.contains(event.target)) this.#closeFeedback();
  };

  #feedbackKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !this.#feedback) return;
    event.preventDefault();
    event.stopPropagation();
    this.#closeFeedback(true);
  };

  #closeFeedback(restoreFocus = false): void {
    const feedback = this.#feedback;
    if (!feedback) return;
    this.#feedback = null;
    document.removeEventListener("pointerdown", this.#outsideFeedback, true);
    document.removeEventListener("keydown", this.#feedbackKey, true);
    feedback.button.setAttribute("aria-expanded", "false");
    feedback.button.removeAttribute("aria-controls");
    feedback.host.remove();
    this.#callbacks.onFeedback?.(null);
    if (restoreFocus && feedback.button.isConnected) feedback.button.focus({ preventScroll: true });
  }

  #positionFeedback(): boolean {
    const feedback = this.#feedback;
    if (!feedback) return false;
    const anchor = feedback.button.getBoundingClientRect();
    const pane = this.#scroll.getBoundingClientRect();
    if (anchor.bottom <= pane.top || anchor.top >= pane.bottom || anchor.right <= pane.left || anchor.left >= pane.right) {
      this.#closeFeedback();
      return false;
    }
    const gap = 8;
    const width = Math.max(0, Math.min(320, pane.width - 2 * gap));
    const below = pane.bottom - anchor.bottom - gap;
    const above = anchor.top - pane.top - gap;
    const useBelow = below >= Math.min(260, above);
    feedback.host.style.width = `${width}px`;
    feedback.host.style.left = `${Math.max(pane.left + gap, Math.min(feedback.kind === "saved" ? anchor.right - width : anchor.left, pane.right - width - gap))}px`;
    feedback.host.style.maxHeight = `${Math.max(0, useBelow ? below : above)}px`;
    feedback.host.style.top = useBelow ? `${anchor.bottom + gap}px` : "auto";
    feedback.host.style.bottom = useBelow ? "auto" : `${window.innerHeight - anchor.top + gap}px`;
    return true;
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
      // Horizontal overflow changes viewport height, not fit width. No second zoom pass.
      if (this.#scroll.clientWidth === this.#measuredWidth) return;
      const anchor = this.#captureAnchor();
      this.#invalidateRenders();
      this.#measure();
      this.#restoreAnchor(anchor);
      this.#centerHorizontally();
      this.#refreshPriorities();
      this.#schedule();
    }, C.resizeDebounceMs);
  }

  setZoom(zoom: number): void {
    if (zoom === this.#zoom) return;
    this.#zoom = zoom;
    // Remember a selection made while PDF.js is still reading the document geometry.
    if (this.#pages.size === 0) return;
    const anchor = this.#captureAnchor();
    this.#invalidateRenders();
    this.#measure();
    this.#restoreAnchor(anchor);
    this.#centerHorizontally();
    this.#refreshPriorities();
    this.#schedule();
  }

  /** Fit-to-width, multiplied by the discrete zoom step. */
  #measure(): void {
    this.#measuredWidth = this.#scroll.clientWidth;
    const { paddingLeft, paddingRight } = getComputedStyle(this.#stack);
    const width = Math.max(1, this.#measuredWidth - parseFloat(paddingLeft) - parseFloat(paddingRight));
    let widest = 0;
    for (const record of this.#pages.values()) widest = Math.max(widest, record.geometry.width);
    this.#scale = (widest > 0 ? width / widest : 1) * this.#zoom;
    for (const record of this.#pages.values()) {
      const { width: pageWidth, height: pageHeight } = record.geometry;
      // The canvas fills this CSS viewport, including during a scaled preview. Do not use
      // backing-store dimensions (affected by DPR and canvas pixel budgets) for the overlay.
      record.viewportWidth = Math.round(pageWidth * this.#scale);
      record.viewportHeight = Math.round(pageHeight * this.#scale);
      record.wrapper.style.width = `${record.viewportWidth}px`;
      record.wrapper.style.height = `${record.viewportHeight}px`;
      // Zoom and resize both land here, so re-placing the overlay here is what makes boxes track
      // the paper through both (contract §12). The layer itself is never touched.
      this.#drawOverlay(record);
    }
    this.#callbacks.onScale(this.#scale);
  }

  #centerHorizontally(): void {
    this.#scroll.scrollLeft = (this.#scroll.scrollWidth - this.#scroll.clientWidth) / 2;
  }

  #captureAnchor(): { page: number; fraction: number } | null {
    const top = this.#scroll.scrollTop;
    for (const record of this.#pages.values()) {
      const start = record.wrapper.offsetTop;
      const end = start + record.wrapper.offsetHeight;
      if (top < end) {
        return { page: record.pageNumber, fraction: Math.max(0, top - start) / Math.max(1, record.wrapper.offsetHeight) };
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
    // Cancel unfinished work, but keep painted canvases as CSS-scaled previews.
    // Generation invalidation stops a superseded render swapping in its bitmap.
    this.#generation += 1;
    this.#queue.length = 0;
    for (const record of this.#pages.values()) {
      this.#cancelPending(record);
    }
  }

  #refreshPriorities(): void {
    const center = this.#scroll.scrollTop + this.#scroll.clientHeight / 2;
    this.#queue.length = 0;
    for (const record of this.#pages.values()) {
      if (!record.active || record.renderedGeneration === this.#generation || record.error) continue;
      const middle = record.wrapper.offsetTop + record.wrapper.offsetHeight / 2;
      this.#queue.push({
        pageNumber: record.pageNumber,
        priority: Math.abs(middle - center),
        visible: this.#visible(record),
        generation: this.#generation,
      });
    }
    this.#queue.sort((a, b) => Number(b.visible) - Number(a.visible) || a.priority - b.priority);
  }

  #visible(record: PageRecord): boolean {
    const top = this.#scroll.scrollTop;
    return record.wrapper.offsetTop < top + this.#scroll.clientHeight && record.wrapper.offsetTop + record.wrapper.offsetHeight > top;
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
      // A canceled render still owns its page until its task settles. Leave its replacement queued.
      // Do not compete with a visible unpainted page just to decode the prefetch margin.
      // Once visible work settles, the normal two-slot prefetch resumes.
      const visiblePending = [...this.#pages.values()].some(record => record.active && !record.error && record.renderedGeneration !== this.#generation && this.#visible(record));
      const next = this.#queue.findIndex((job) => !this.#running.has(job.pageNumber) && (!visiblePending || job.visible));
      if (next < 0) break;
      const job = this.#queue.splice(next, 1)[0]!;
      const record = this.#pages.get(job.pageNumber);
      // A fast drag can move 30 pages in one frame. A job whose page left the
      // active zone is dropped here and never started.
      if (!record || !record.active || record.renderedGeneration === this.#generation || record.error) continue;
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
    let pending: HTMLCanvasElement | null = null;
    try {
      const pageProxy = await pdf.getPage(record.pageNumber);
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
      canvas.dataset.page = String(record.pageNumber);
      // Do not replace the preview until the new pixels are ready. Both backing stores count.
      pending = record.pendingCanvas = canvas;
      this.#livePixels += canvas.width * canvas.height;
      // Enforce the hard bound immediately after allocation, before rendering
      // can complete. Observer timing is never trusted for memory safety.
      this.#enforceMemoryBound();
      if (record.pendingCanvas !== canvas || this.#isStale(record, generation, taskGeneration)) return;
      record.task = pageProxy.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport,
        transform: backingScale === 1 ? undefined : [backingScale, 0, 0, backingScale, 0, 0],
      });
      await record.task.promise;
      if (record.pendingCanvas !== canvas || this.#isStale(record, generation, taskGeneration)) return;
      record.pendingCanvas = null;
      this.#freeCanvas(record.canvas);
      record.canvasHost.replaceChildren(canvas);
      record.canvas = canvas;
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
      record.canvasHost.dataset.renderError = "true";
      this.#callbacks.onError("page_render_failure", messageOf(error), record.pageNumber);
    } finally {
      if (pending && record.pendingCanvas === pending) {
        this.#freeCanvas(pending);
        record.pendingCanvas = null;
      }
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
    delete record.canvasHost.dataset.renderError;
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
    const live = [...this.#pages.values()].filter((record) => record.canvas || record.pendingCanvas);
    live.sort((a, b) => Math.abs(this.#middle(b) - center) - Math.abs(this.#middle(a) - center));
    let count = live.reduce((sum, record) => sum + this.#canvasCount(record), 0);
    while (count > C.hardCanvasCap || this.#livePixels > C.totalCanvasPixels) {
      const record = live[0];
      if (!record) break;
      if (record.canvas && record.pendingCanvas) {
        // Under pressure, the preview is expendable; let the sharper replacement finish.
        this.#freeCanvas(record.canvas);
        record.canvas = null;
        count--;
      } else {
        count -= this.#canvasCount(record);
        this.#release(record);
        live.shift();
      }
    }
    this.#emitMetrics();
  }

  #middle(record: PageRecord): number {
    return record.wrapper.offsetTop + record.wrapper.offsetHeight / 2;
  }

  #canvasCount(record: PageRecord): number {
    return Number(record.canvas !== null) + Number(record.pendingCanvas !== null);
  }

  #freeCanvas(canvas: HTMLCanvasElement | null): void {
    if (!canvas) return;
    this.#livePixels -= canvas.width * canvas.height;
    // Removing the element alone does not free its backing store.
    canvas.width = 0;
    canvas.height = 0;
    canvas.remove();
  }

  #cancelPending(record: PageRecord): void {
    record.taskGeneration += 1;
    record.task?.cancel();
    record.task = null;
    record.pageProxy?.cleanup();
    record.pageProxy = null;
    this.#freeCanvas(record.pendingCanvas);
    record.pendingCanvas = null;
  }

  #release(record: PageRecord): void {
    if (this.#feedback?.page === record.pageNumber) this.#closeFeedback();
    this.#cancelPending(record);
    this.#freeCanvas(record.canvas);
    record.canvas = null;
    record.renderedGeneration = -1;
    record.canvasHost.replaceChildren();
  }

  scrollToPage(pageNumber: number): void {
    const record = this.#pages.get(pageNumber);
    if (!record) return;
    this.#scroll.scrollTop = record.wrapper.offsetTop;
    this.onScroll();
  }

  onScroll(): void {
    this.#positionFeedback();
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
      liveCanvases: [...this.#pages.values()].reduce((sum, record) => sum + this.#canvasCount(record), 0),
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

  #emit(event: string, message?: string, pageNumber?: number): void {
    window.dispatchEvent(
      new CustomEvent("pdf-viewer-telemetry", {
        detail: { documentKey: this.#documentKey, event, message, pageNumber },
      }),
    );
  }

  dispose(): Promise<void> {
    if (this.#disposePromise) return this.#disposePromise;
    this.#disposed = true;
    this.#closeFeedback();
    this.#generation += 1;
    this.#queue.length = 0;
    if (this.#resizeTimer) clearTimeout(this.#resizeTimer);
    if (this.#idleCleanupTimer) clearTimeout(this.#idleCleanupTimer);
    this.#enterObserver?.disconnect();
    this.#exitObserver?.disconnect();
    this.#resizeObserver?.disconnect();
    this.#enterObserver = null;
    this.#exitObserver = null;
    this.#resizeObserver = null;
    for (const record of this.#pages.values()) this.#release(record);
    this.#pages.clear();
    this.#stack.replaceChildren();
    // The overlay data belongs to this instance and goes with it, so a re-created controller for
    // the same session cannot inherit boxes from the previous document (contract §12).
    this.#overlayData.clear();
    this.#livePixels = 0;
    const loading = this.#loading;
    this.#loading = null;
    this.#document = null;
    // destroy(), unlike cleanup(), waits for PDF.js transport teardown and terminates
    // the worker. It owns the pending-open case too (there may be no proxy yet).
    this.#disposePromise = Promise.resolve().then(async () => {
      await loading?.destroy();
      this.#emit("document-closed");
    });
    this.#maybeReportCancellation();
    return this.#disposePromise;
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
