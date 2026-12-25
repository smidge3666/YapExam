import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";
import { PDF_VIEWER_CONFIG as C, isMobilePdfViewer, pdfAssetOptions, pdfViewerLimits } from "../pdf-viewer-config.js";
import { effectivePreloadPages, preloadWindow, type PreloadPages } from "./preload-window.js";
import {
  type PdfRenderCacheIdentity, type PixelDimensions,
  baselineDimensions, sufficient, renderCachePage, lookupBitmap, lookupVisibleBitmap, pendingBitmap,
  decodeBitmap, encodeBitmap, cacheGeneration, cacheIsClearing,
  registerCacheParticipant, signalCacheParticipant, subscribePdfRenderCache,
  acquireWarm, releaseWarm, cacheEncodingBusy, cacheHasBitmap, warmBlocked,
} from "./render-cache.js";
import { sameCounters } from "./viewer-counters.js";
import type { PdfViewerErrorKind } from "@shared/types.js";
import { bindOverlayActivation, reanchorDisclosure, type DisclosureAnchor, type OverlayMark } from "./overlay-evidence.js";
import type { Box } from "@shared/analysis.js";
import { focusZoom, regionHorizontalScroll, regionRevealOffset, regionRevealOffsetForSpan, type RegionFraming } from "./region-framing.js";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function finishArrival(this: HTMLElement, event: AnimationEvent) {
  // A grade badge can finish its own animation inside the box first.
  if (event.target !== this) {
    this.addEventListener("animationend", finishArrival, { once: true });
    return;
  }
  delete this.dataset.justSelected;
}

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
  readonly cacheHitsL2: number;
  readonly cacheHitsL3: number;
  readonly cacheDecodes: number;
  readonly cacheEncodes: number;
  readonly cacheSkips: number;
  readonly warmPages: number;
  readonly warmFailedPages: number;
}

type FocusTarget = { x: number; y: number; height: number; page: number; top: number | undefined; offset: number; region: RegionFraming };

export interface ViewerCallbacks {
  readonly onPages: (pages: readonly PageGeometry[]) => void;
  readonly onFocusZoom?: (zoom: number) => void;
  readonly onScale: (scale: number) => void;
  readonly onError: (kind: PdfViewerErrorKind, message: string, pageNumber?: number) => void;
  readonly onMetrics: (metrics: ViewerMetrics) => void;
  readonly onCurrentPage: (page: number) => void;
  readonly onPagePainted?: (page: number, canvas: HTMLCanvasElement) => void;
  /** A fragment was activated (click or Enter/Space). Select its unit, never an answer input. */
  readonly onOverlaySelect?: (unitId: string) => void;
  readonly onFeedback?: (feedback: FeedbackTarget | null) => void;
  readonly onQuestionRepair?: (unitId: string) => void;
  readonly onReviewRepair?: (fragmentId: string) => void;
  readonly onQuestionRestore?: (unitId: string) => void;
  readonly onAnki?: (unitId: string) => void;
  readonly onSchemeRepair?: (unitId: string) => void;
  readonly onRemoveQuestion?: (unitId: string) => void;
  readonly onPracticeBookmark?: (unitId: string) => void;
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
  readonly stimulusUnitIds?: readonly string[];
  readonly isAnswerSpace?: boolean;
  readonly reviewRegion?: { fragmentId: string; repairable: boolean };
  readonly gradeRevision?: number;
  readonly gradeIdentity?: string;
  readonly feedbackLabel?: string;
  readonly savedRevision?: number;
  readonly savedLabel?: string;
  readonly savedButtonText?: string;
  readonly ankiLabel?: string;
  readonly schemeMenuLabel?: string;
  readonly schemeRepairLabel?: string;
  readonly questionRepairLabel?: string;
  readonly questionRestoreLabel?: string;
  readonly manualLabel?: string;
  readonly removeQuestionLabel?: string;
  readonly practiceBookmark?: {saved: boolean; disabled: boolean; label: string};
  readonly ankiBookmark?: {disabled: boolean; label: string};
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
  cancellationRequested: boolean;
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
  readonly #identity?: PdfRenderCacheIdentity;
  readonly #allocated = new Set<HTMLCanvasElement>();
  readonly #pinned = new Set<HTMLCanvasElement>();
  readonly #deferredFree = new Set<HTMLCanvasElement>();
  readonly #encodeTasks = new Set<Promise<boolean>>();
  readonly #renderTasks = new Set<Promise<void>>();
  readonly #deferredEncodes = new Map<HTMLCanvasElement, {record: PageRecord; epoch: number | null; generation: number}>();
  readonly #warmPages = new Set<number>();
  readonly #warmFailed = new Set<number>();
  #warmRecord: PageRecord | null = null;
  #warmTimer: ReturnType<typeof setTimeout> | null = null;
  #backgroundPaused = false;
  #cacheHitsL2 = 0;
  #cacheHitsL3 = 0;
  #cacheDecodes = 0;
  #cacheEncodes = 0;
  #cacheSkips = 0;
  #unregisterCache: (() => void) | null = null;
  #unsubscribeCache: (() => void) | null = null;
  #scheduleShared = () => this.#schedule();
  #visibilityChanged = () => {
    if (document.hidden) this.#stopWarm();
    this.#schedule();
  };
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
  #feedback: (DisclosureAnchor & { page: number; host: HTMLDivElement }) | null = null;
  #preloadPages: PreloadPages = C.defaultPreloadPages;
  readonly #mobile = isMobilePdfViewer();
  readonly #limits = pdfViewerLimits(this.#mobile);
  get #effectivePreloadPages(): PreloadPages {
    return effectivePreloadPages(this.#preloadPages, this.#mobile, window.innerWidth);
  }
  #resizeObserver: ResizeObserver | null = null;
  #loading: PDFDocumentLoadingTask | null = null;
  #document: PDFDocumentProxy | null = null;
  #generation = 0;
  #focus: FocusTarget | null = null;
  #freePan = false;
  #widest = 0;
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
  #wheelTimer: ReturnType<typeof setTimeout> | null = null;
  #lastMetrics: ViewerMetrics | null = null;
  #cleaning = false;
  #resizeTimer: ReturnType<typeof setTimeout> | null = null;
  #idleCleanupTimer: ReturnType<typeof setTimeout> | null = null;
  #cancelScrollAnimation: (() => void) | null = null;
  #programmaticScrollDepth = 0;


  constructor(container: HTMLDivElement, documentKey: string, callbacks: ViewerCallbacks, identity?: PdfRenderCacheIdentity) {
    this.#container = container;
    this.#documentKey = documentKey;
    this.#callbacks = callbacks;
    this.#identity = identity;
    this.#unregisterCache = registerCacheParticipant(this.#scheduleShared, () =>
      !this.#disposed && (this.#backgroundPaused || this.#resizeTimer !== null ||
        [...this.#pages.values()].some(record => record.active && !record.error && record.renderedGeneration !== this.#generation && this.#visible(record))));
    this.#unsubscribeCache = subscribePdfRenderCache(() => {
      this.#warmPages.clear();
      this.#warmFailed.clear();
      this.#deferredEncodes.clear();
      this.#stopWarm();
      this.#schedule();
    });
    document.addEventListener("visibilitychange", this.#visibilityChanged);
    this.#scroll = container.querySelector<HTMLDivElement>(".pdf-scroll")!;
    this.#stack = this.#scroll.querySelector<HTMLDivElement>(".pdf-page-stack")!;
  }

  async open(url: string): Promise<void> {
    const generation = ++this.#generation;
    this.#emit("document-opened");
    try {
      const task = getDocument({
        url,
        ...pdfAssetOptions(document.baseURI),
        enableXfa: false,
        // Stream local bytes while reading, and reduce custom-protocol range round trips.
        disableAutoFetch: false,
        disableStream: false,
        rangeChunkSize: C.rangeChunkBytes,
        enableHWA: true,
        maxImageSize: C.pdfJsImagePixels,
        canvasMaxAreaInBytes: this.#limits.pdfJsCanvasAreaBytes,
        verbosity: 0,
      });
      this.#loading = task;
      const pdf = await task.promise;
      // A concurrent dispose owns the loading task, including a task not yet open.
      if (generation !== this.#generation || this.#disposed) return;
      this.#document = pdf;
      const geometries = await this.#readGeometry(pdf, generation);
      if (!geometries || generation !== this.#generation) return;
      this.#installObservers();
      this.#measure();
      this.#callbacks.onPages(geometries);
      this.#centerHorizontally();
      this.#refreshPriorities();
      this.#schedule();
    } catch (error) {
      if (generation !== this.#generation || this.#disposed) return;
      this.#callbacks.onError(classify(error), messageOf(error));
    }
  }

  /** Read sizes in batches, but commit layout once so late wide pages cannot change the zoom. */
  async #readGeometry(pdf: PDFDocumentProxy, generation: number): Promise<PageGeometry[] | undefined> {
    const geometries: PageGeometry[] = [];
    const batchSize = C.geometryBatchSize;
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
      }
    }
    for (const geometry of geometries) this.#createPage(geometry);
    return geometries;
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
      cancellationRequested: false,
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
    const previous = new Map(this.#overlayData.get(pageNumber)?.map(box => [box.id, box]));
    if (boxes.length) this.#overlayData.set(pageNumber, boxes);
    else this.#overlayData.delete(pageNumber);
    this.#drawOverlay(record, true, previous);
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
    const animate = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // Only the attribute changes: no re-layout, so a keyboard user does not lose their place.
    for (const record of this.#pages.values()) {
      for (const node of record.overlayLayer.querySelectorAll<HTMLElement>(".pdf-overlay-box")) {
        if (node.dataset.stimulus === "true") {
          const source = this.#overlayData.get(record.pageNumber)?.find(box => box.id === node.dataset.boxId);
          node.dataset.stimulusInk = String(!!unitId && !!source?.stimulusUnitIds?.includes(unitId));
          continue;
        }
        if (node.dataset.review === "true") continue;
        const selected = node.dataset.unitId === unitId;
        if (selected && animate && node.getAttribute("aria-pressed") === "false") {
          node.dataset.justSelected = "true";
          node.addEventListener("animationend", finishArrival, { once: true });
        } else if (!selected && node.dataset.justSelected) {
          delete node.dataset.justSelected;
          node.removeEventListener("animationend", finishArrival);
        }
        node.setAttribute("aria-pressed", String(selected));
        // Switching between a static mark and the interactive verdict must not replay the pop.
        if (node.parentElement?.dataset.gradeArrived) delete node.parentElement.dataset.gradeArrived;
        for (const el of node.parentElement?.querySelectorAll<HTMLElement>(".pdf-overlay-quick-actions") ?? []) {
          el.hidden = !selected;
        }
        for (const button of node.parentElement?.querySelectorAll<HTMLButtonElement>(".pdf-overlay-disclosure") ?? []) {
          button.hidden = !selected;
          if (!selected && button.classList.contains("pdf-scheme-menu")) {
            button.setAttribute("aria-expanded", "false");
            const actions = node.parentElement?.querySelector<HTMLElement>(".pdf-scheme-menu-action");
            if (actions) actions.hidden = true;
          }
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
  #drawOverlay(record: PageRecord, reposition = true, previous?: Map<string, ViewOverlayBox>): void {
    const open = this.#feedback?.page === record.pageNumber ? this.#feedback : null;
    const replacement: { anchor: DisclosureAnchor | null } = { anchor: null };
    const layer = record.overlayLayer;
    // A page with no data draws nothing — the layer is emptied rather than hidden, so a later
    // draw cannot stack on top of a stale child list.
    const active = document.activeElement;
    const focusedId = active instanceof HTMLElement && layer.contains(active) ? active.dataset.boxId : null;
    const focusedKind = active instanceof HTMLElement ? active.dataset.disclosureKind : undefined;
    let restoreFocus: HTMLElement | undefined;
    layer.replaceChildren();
    const boxes = this.#overlayData.get(record.pageNumber);
    if (!boxes || boxes.length === 0) {
      if (open) this.#closeFeedback();
      return;
    }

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
      const [x, y, width, height] = item.box;
      entry.style.left = `${x * record.viewportWidth}px`;
      entry.style.top = `${y * record.viewportHeight}px`;
      entry.style.width = `${width * record.viewportWidth}px`;
      entry.style.height = `${height * record.viewportHeight}px`;
      fragment.append(entry);
      if (item.reviewRegion) {
        entry.dataset.review = "true";
        delete entry.dataset.unitId;
        entry.setAttribute("aria-label", item.label);
        entry.title = item.warning ?? item.label;
        if (item.reviewRegion.repairable) {
          entry.tabIndex = 0;
          entry.setAttribute("role", "button");
          bindOverlayActivation(entry, item.reviewRegion.fragmentId, id => this.#callbacks.onReviewRepair?.(id));
          if (item.id === focusedId) restoreFocus = entry;
        } else {
          entry.dataset.reviewDisabled = "true";
        }
        list.append(fragment);
        continue;
      }
      if (item.stimulusUnitIds) {
        entry.dataset.stimulus = "true";
        entry.dataset.stimulusInk = String(!!this.#selectedUnitId && item.stimulusUnitIds.includes(this.#selectedUnitId));
        entry.setAttribute("aria-label", item.label);
        entry.title = item.label;
        list.append(fragment);
        continue;
      }
      if (item.isAnswerSpace) {
        entry.dataset.answerSpace = "true";
        entry.tabIndex = 0;
        entry.setAttribute("role", "button");
        entry.setAttribute("aria-label", item.label);
        entry.setAttribute("aria-pressed", String(item.unitId === this.#selectedUnitId));
        entry.title = item.label;
        bindOverlayActivation(entry, item.unitId, id => this.#callbacks.onOverlaySelect?.(id));
        if (item.id === focusedId) restoreFocus = entry;
        list.append(fragment);
        continue;
      }
      // Keyboard-operable and named: a box is a real control, not a coloured rectangle.
      entry.tabIndex = 0;
      entry.setAttribute("role", "button");
      if (item.id === focusedId) restoreFocus = entry;
      entry.setAttribute("aria-label", item.mark ? `${item.label}. ${item.mark.label}` : item.label);
      if (item.manualLabel) {
        const badge = document.createElement("span");
        badge.className = "pdf-manual-question-label";
        badge.textContent = item.manualLabel;
        entry.dataset.manual = "true";
        entry.append(badge);
      }
      const prior = previous?.get(item.id);
      if (item.mark && item.mark.kind !== "review" && prior &&
          (!prior.mark || prior.gradeRevision !== item.gradeRevision || prior.gradeIdentity !== item.gradeIdentity)) {
        fragment.dataset.gradeArrived = "true";
      }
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
      const addDisclosure = (kind: FeedbackTarget["kind"], revision: number, identity: string, label: string, text: string) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `pdf-overlay-disclosure pdf-overlay-${kind === "grade" ? "score" : "saved"}-control`;
        button.dataset.boxId = item.id;
        button.dataset.disclosureKind = kind;
        button.hidden = item.unitId !== this.#selectedUnitId;
        button.style.left = kind === "grade" ? entry.style.left : `${(x + width) * record.viewportWidth}px`;
        if (kind === "grade" && item.mark?.choiceVerdict) {
          button.classList.add("pdf-choice-verdict");
          button.style.top = `${(y + height) * record.viewportHeight}px`;
        } else button.style.top = entry.style.top;
        button.textContent = text;
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-expanded", "false");
        const anchor: DisclosureAnchor = { fragmentId: item.id, kind, revision, identity, button };
        button.addEventListener("click", () => this.#toggleFeedback(record, item.unitId, anchor, label));
        fragment.append(button);
        if (open && reanchorDisclosure(open, anchor)) replacement.anchor = anchor;
        if (focusedKind === kind && item.id === focusedId && !button.hidden) restoreFocus = button;
      };
      if (item.mark && item.gradeRevision !== undefined && item.feedbackLabel) {
        addDisclosure("grade", item.gradeRevision, item.gradeIdentity ?? "", item.feedbackLabel, item.mark.label.split(" · ")[0]!);
      }
      if (item.savedRevision !== undefined && item.savedLabel && item.savedButtonText) {
        entry.dataset.saved = "true";
        addDisclosure("saved", item.savedRevision, "", item.savedLabel, item.savedButtonText);
      }
      if (item.practiceBookmark || item.ankiBookmark) {
        const quickActions = document.createElement("div");
        quickActions.className = "pdf-overlay-quick-actions";
        quickActions.hidden = item.unitId !== this.#selectedUnitId;
        quickActions.style.left = `${(x + width) * record.viewportWidth}px`;
        quickActions.style.top = entry.style.top;
        if (item.practiceBookmark) {
          const bookmark = document.createElement("button");
          bookmark.type = "button";
          bookmark.className = "pdf-overlay-disclosure practice-overlay-bookmark";
          bookmark.dataset.boxId = item.id;
          bookmark.dataset.disclosureKind = "practice-bookmark";
          bookmark.hidden = item.unitId !== this.#selectedUnitId;
          bookmark.textContent = item.practiceBookmark.saved ? "★" : "☆";
          bookmark.title = item.practiceBookmark.label;
          bookmark.setAttribute("aria-label", item.practiceBookmark.label);
          bookmark.setAttribute("aria-pressed", String(item.practiceBookmark.saved));
          bookmark.disabled = item.practiceBookmark.disabled;
          bookmark.addEventListener("click", () => this.#callbacks.onPracticeBookmark?.(item.unitId));
          quickActions.append(bookmark);
          if (focusedKind === "practice-bookmark" && item.id === focusedId && !bookmark.hidden && !bookmark.disabled) restoreFocus = bookmark;
        }
        if (item.ankiBookmark) {
          const ankiButton = document.createElement("button");
          ankiButton.type = "button";
          ankiButton.className = "pdf-overlay-disclosure anki-overlay-flag";
          ankiButton.dataset.boxId = item.id;
          ankiButton.dataset.disclosureKind = "anki-flag";
          ankiButton.hidden = item.unitId !== this.#selectedUnitId;
          ankiButton.title = item.ankiBookmark.label;
          ankiButton.setAttribute("aria-label", item.ankiBookmark.label);
          ankiButton.disabled = item.ankiBookmark.disabled;
          ankiButton.append(createAnkiIconSvg());
          ankiButton.addEventListener("click", () => this.#callbacks.onAnki?.(item.unitId));
          quickActions.append(ankiButton);
          if (focusedKind === "anki-flag" && item.id === focusedId && !ankiButton.hidden && !ankiButton.disabled) restoreFocus = ankiButton;
        }
        fragment.append(quickActions);
      }
      if (item.schemeMenuLabel && (item.ankiLabel || item.schemeRepairLabel || item.removeQuestionLabel || item.questionRepairLabel || item.questionRestoreLabel)) {
        const menu = document.createElement("button");
        menu.type = "button";
        menu.className = "pdf-overlay-disclosure pdf-scheme-menu";
        menu.dataset.disclosureKind = "scheme-menu";
        menu.hidden = item.unitId !== this.#selectedUnitId;
        menu.style.left = `${(x + width) * record.viewportWidth}px`;
        menu.style.top = `${(y + height) * record.viewportHeight}px`;
        menu.textContent = "⋯";
        menu.setAttribute("aria-label", item.schemeMenuLabel);
        menu.setAttribute("aria-expanded", "false");
        menu.dataset.boxId = item.id;
        const actions = document.createElement("div");
        actions.className = "pdf-scheme-menu-action";
        actions.hidden = true;
        const buttons: HTMLButtonElement[] = [];
        const close = (focus = false) => {
          actions.hidden = true;
          menu.setAttribute("aria-expanded", "false");
          if (focus) menu.focus({ preventScroll: true });
        };
        const addAction = (label: string, callback: () => void, danger = false) => {
          const action = document.createElement("button");
          action.type = "button";
          action.textContent = label;
          if (danger) action.className = "danger-link";
          action.addEventListener("click", () => { close(true); callback(); });
          actions.append(action);
          buttons.push(action);
        };
        if (item.schemeRepairLabel) addAction(item.schemeRepairLabel, () => this.#callbacks.onSchemeRepair?.(item.unitId));
        if (item.questionRepairLabel) addAction(item.questionRepairLabel, () => this.#callbacks.onQuestionRepair?.(item.unitId));
        if (item.questionRestoreLabel) addAction(item.questionRestoreLabel, () => this.#callbacks.onQuestionRestore?.(item.unitId));
        if (item.ankiLabel) addAction(item.ankiLabel, () => this.#callbacks.onAnki?.(item.unitId));
        if (item.removeQuestionLabel) addAction(item.removeQuestionLabel, () => this.#callbacks.onRemoveQuestion?.(item.unitId), true);
        menu.addEventListener("click", () => {
          if (!actions.hidden) { close(); return; }
          actions.hidden = false;
          // Both the page and its scroll pane clip the menu. Measure only on open.
          const page = layer.getBoundingClientRect();
          const pane = this.#scroll.getBoundingClientRect();
          const anchor = menu.getBoundingClientRect();
          const left = Math.max(page.left, pane.left);
          const right = Math.min(page.right, pane.right);
          const above = anchor.top - Math.max(page.top, pane.top) - 4;
          const below = Math.min(page.bottom, pane.bottom) - anchor.bottom - 4;
          actions.style.maxWidth = `${Math.max(0, Math.min(180, right - left))}px`;
          actions.style.maxHeight = `${Math.max(0, above, below)}px`;
          const height = actions.offsetHeight;
          const top = above >= below || above >= height ? anchor.top - 4 - height : anchor.bottom + 4;
          actions.style.top = `${top - page.top}px`;
          actions.style.left = `${Math.max(left, Math.min(anchor.right, right) - actions.offsetWidth) - page.left}px`;
          actions.scrollTop = 0;
          menu.setAttribute("aria-expanded", "true");
          buttons[0]?.focus({ preventScroll: true });
        });
        const controls = [menu, ...buttons];
        for (const control of controls) {
          control.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); close(true); } });
          control.addEventListener("blur", event => { if (!controls.some(candidate => candidate === event.relatedTarget)) close(); });
        }
        fragment.append(menu, actions);
        if (focusedKind === "scheme-menu" && item.id === focusedId && !menu.hidden) restoreFocus = menu;
      }
      list.append(fragment);
    }
    layer.append(list);
    if (open) {
      if (replacement.anchor) {
        this.#feedback = { ...open, ...replacement.anchor };
        if (reposition) this.#positionFeedback();
      } else this.#closeFeedback();
    }
    restoreFocus?.focus({ preventScroll: true });
  }

  #toggleFeedback(record: PageRecord, unitId: string, anchor: DisclosureAnchor, label: string): void {
    const { button, kind, revision } = anchor;
    if (this.#feedback?.button === button) { this.#closeFeedback(); return; }
    this.#closeFeedback();
    if (unitId !== this.#selectedUnitId || button.hidden) return;
    const host = document.createElement("div");
    host.className = `pdf-feedback pdf-${kind === "grade" ? "grade-feedback" : "saved-answer"}`;
    host.id = `pdf-${kind === "grade" ? "grade-feedback" : "saved-answer"}`;
    host.setAttribute("role", "region");
    host.setAttribute("aria-label", label);
    this.#container.append(host);
    this.#feedback = { ...anchor, page: record.pageNumber, host };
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
    if (!feedback.button.isConnected || feedback.button.hidden) {
      this.#closeFeedback();
      return false;
    }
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
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = new ResizeObserver(() => this.#onResize());
    this.#resizeObserver.observe(this.#scroll);
  }

  setPreloadPages(pages: PreloadPages): void {
    if (pages === this.#preloadPages || this.#disposed) return;
    this.#preloadPages = pages;
    if (pages !== "all") this.#stopWarm();
    this.#refreshPriorities();
    this.#schedule();
  }

  setBackgroundPaused(paused: boolean): void {
    this.#backgroundPaused = paused;
    if (paused) this.#stopWarm();
    signalCacheParticipant();
  }

  #stopWarm(): void {
    if (this.#warmRecord) this.#cancelPending(this.#warmRecord);
  }

  #onResize(): void {
    this.#stopWarm();
    if (this.#resizeTimer) clearTimeout(this.#resizeTimer);
    this.#resizeTimer = setTimeout(() => {
      this.#resizeTimer = null;
      const focus = this.#focus;
      const widthChanged = this.#scroll.clientWidth !== this.#measuredWidth;
      if (focus && (widthChanged || focus.height !== this.#scroll.clientHeight)) {
        this.#refocus(focus);
        return;
      }
      if (!widthChanged) {
        // A height-only change needs no new raster or fit-width measurement.
        this.#positionFeedback();
        this.#schedule();
        return;
      }
      this.#cancelScrollAnimation?.();
      const anchor = this.captureAnchor();
      const pan = this.#scroll.scrollLeft / this.#scale;
      this.#invalidateRenders();
      this.#measure();
      this.#restoreAnchor(anchor);
      if (this.#freePan) this.#scroll.scrollLeft = pan * this.#scale;
      else this.#centerHorizontally();
      this.#positionFeedback();
      this.#refreshPriorities();
      this.#schedule();
    }, C.resizeDebounceMs);
  }

  #refocus({ page, top, offset, region }: FocusTarget): void {
    const insets = region.measureInsets?.();
    this.scrollToPage(page, top, insets?.top ?? offset, 0, {
      ...region, bottomOffset: insets?.bottom ?? region.bottomOffset,
    });
  }

  #releaseFocus(): void {
    if (!this.#focus) return;
    this.#focus = null;
    this.#freePan = true;
  }

  cancelReveal(): void {
    this.#freePan = false;
    this.#focus = null;
    this.#cancelScrollAnimation?.();
  }

  setZoom(zoom: number, cursor?: { x: number; y: number; page: HTMLElement }): void {
    this.cancelReveal();
    if (zoom === this.#zoom) return;
    this.#zoom = zoom;
    // Remember a selection made while PDF.js is still reading the document geometry.
    if (this.#pages.size === 0) return;
    // Keep geometry and ink synchronous. A continuous wheel gesture otherwise
    // starts new PDF.js jobs on every frame only to cancel them on the next.
    if (this.#wheelTimer) clearTimeout(this.#wheelTimer);
    this.#wheelTimer = cursor ? setTimeout(() => {
      this.#wheelTimer = null;
      this.#schedule();
    }, 90) : null;
    const anchor = cursor ? null : this.captureAnchor();
    const oldPage = cursor?.page.getBoundingClientRect();
    this.#invalidateRenders();
    this.#measure();
    if (cursor && oldPage?.width && oldPage.height) {
      const page = cursor.page.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (cursor.x - oldPage.left) / oldPage.width));
      const y = Math.max(0, Math.min(1, (cursor.y - oldPage.top) / oldPage.height));
      this.#scroll.scrollLeft += page.left - oldPage.left + (page.width - oldPage.width) * x;
      this.#scroll.scrollTop += page.top - oldPage.top + (page.height - oldPage.height) * y;
    } else {
      this.#restoreAnchor(anchor);
      this.#centerHorizontally();
    }
    this.#positionFeedback();
    this.#refreshPriorities();
    this.#schedule();
  }

  #availableWidth(): number {
    const { paddingLeft, paddingRight } = getComputedStyle(this.#stack);
    return Math.max(1, this.#scroll.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight));
  }

  /** Fit-to-width, multiplied by the discrete zoom step. */
  #measure(width = this.#availableWidth()): void {
    this.#measuredWidth = this.#scroll.clientWidth;
    let widest = 0;
    for (const record of this.#pages.values()) widest = Math.max(widest, record.geometry.width);
    this.#widest = widest;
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
      this.#drawOverlay(record, false);
    }
    this.#callbacks.onScale(this.#scale);
  }

  #centerHorizontally(): void {
    this.#scroll.scrollLeft = (this.#scroll.scrollWidth - this.#scroll.clientWidth) / 2;
  }

  captureAnchor(): { page: number; fraction: number } | null {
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
    this.#stopWarm();
    for (const record of this.#pages.values()) {
      this.#cancelPending(record);
    }
  }

  #refreshPriorities(): void {
    const top = this.#scroll.scrollTop;
    const height = this.#scroll.clientHeight;
    const center = top + height / 2;
    const dpr = Math.min(window.devicePixelRatio || 1, this.#limits.dprCap);
    const targets = preloadWindow([...this.#pages.values()].map(record => {
      const area = Math.max(1, record.geometry.width * record.geometry.height * this.#scale ** 2);
      const backingScale = Math.max(0.1, Math.min(dpr, Math.sqrt(this.#limits.perCanvasPixels / area)));
      return { pageNumber: record.pageNumber, top: record.wrapper.offsetTop, height: record.wrapper.offsetHeight, pixels: Math.ceil(area * backingScale ** 2) };
    }), top, height, this.#effectivePreloadPages, this.#mobile);
    this.#queue.length = 0;
    for (const record of this.#pages.values()) {
      const active = targets.has(record.pageNumber);
      if (!active && record !== this.#warmRecord) {
        if (this.#mobile || this.#preloadPages === 0 || !record.canvas) {
          if (record.active || record.canvas || record.pendingCanvas) this.#release(record);
        } else if (record.active) this.#cancelPending(record);
      }
      record.active = active;
    }
    for (const record of this.#pages.values()) {
      if (record.active && record.canvas && sufficient({pixelWidth: record.canvas.width,pixelHeight: record.canvas.height}, this.#dimensions(record))) {
        record.renderedGeneration = this.#generation;
      }
      if (!record.active || record.renderedGeneration === this.#generation || record.error) continue;
      const middle = record.wrapper.offsetTop + record.wrapper.offsetHeight / 2;
      this.#queue.push({
        pageNumber: record.pageNumber,
        // On a phone several pages can fit on screen. Paint the reading
        // edge first instead of filling the middle and leaving page one blank.
        priority: this.#mobile && this.#visible(record) ? record.pageNumber : Math.abs(middle - center),
        visible: this.#visible(record),
        generation: this.#generation,
      });
    }
    this.#queue.sort((a, b) => Number(b.visible) - Number(a.visible) || a.priority - b.priority);
    if (this.#queue.some(job => job.visible)) this.#stopWarm();
    signalCacheParticipant();
    // If scrolling outruns both speculative jobs, preempt one to make room for visible work.
    if (this.#running.size >= this.#limits.renderConcurrency && this.#queue.some(job => job.visible && !this.#running.has(job.pageNumber))) {
      const speculative = [...this.#running].map(page => this.#pages.get(page)!)
        .filter(record => record.active && !this.#visible(record) && record.task)
        .sort((a, b) => Math.abs(this.#middle(b) - center) - Math.abs(this.#middle(a) - center));
      if (speculative.length === this.#running.size) this.#cancelPending(speculative[0]!);
    }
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
    if (this.#disposed || this.#cleaning || this.#wheelTimer) return;
    if (this.#warmRecord && warmBlocked()) this.#stopWarm();
    if (!cacheEncodingBusy()) {
      const deferred = this.#deferredEncodes.entries().next().value;
      if (deferred) {
        const [canvas, job] = deferred;
        this.#deferredEncodes.delete(canvas);
        if (job.generation === cacheGeneration() && this.#allocated.has(canvas)) this.#cacheCanvas(job.record, canvas, job.epoch);
      }
    }
    while (this.#running.size < this.#limits.renderConcurrency && this.#queue.length > 0) {
      // A canceled render still owns its page until its task settles. Leave its replacement queued.
      // Don't compete for the decoder while a visible page is still loading. Once
      // visible work settles, fill BOTH slots with adjacent pages rather than serializing them.
      const visiblePending = [...this.#pages.values()].some(record => record.active && !record.error && record.renderedGeneration !== this.#generation && this.#visible(record));
      const next = this.#queue.findIndex((job) => !this.#running.has(job.pageNumber) && (job.visible || (!visiblePending && !this.#backgroundPaused && !document.hidden)));
      if (next < 0) break;
      const job = this.#queue.splice(next, 1)[0]!;
      const record = this.#pages.get(job.pageNumber);
      // A fast drag can move 30 pages in one frame. A job whose page left the
      // active zone is dropped here and never started.
      if (!record || !record.active || record.renderedGeneration === this.#generation || record.error) continue;
      if (job.generation !== this.#generation) continue;
      this.#running.add(job.pageNumber);
      const render = this.#render(record, job.generation).finally(() => {
        this.#renderTasks.delete(render);
        this.#running.delete(job.pageNumber);
        this.#maybeReportCancellation();
        this.#schedule();
        signalCacheParticipant();
      });
      this.#renderTasks.add(render);
    }
    this.#maybeWarm();
    this.#emitMetrics();
  }

  #dimensions(record: PageRecord, warm = false): PixelDimensions {
    const { width, height } = record.geometry;
    if (warm) return baselineDimensions(width, height);
    const scale = Math.min((window.devicePixelRatio || 1) * this.#scale, this.#limits.dprCap * this.#scale,
      Math.sqrt(this.#limits.perCanvasPixels / Math.max(1, width * height)));
    return { pixelWidth: Math.max(1, Math.floor(width * scale)), pixelHeight: Math.max(1, Math.floor(height * scale)) };
  }

  #maybeWarm(): void {
    if (this.#disposed || !this.#identity || this.#effectivePreloadPages !== "all" || this.#backgroundPaused ||
        document.hidden || this.#resizeTimer || this.#warmRecord || this.#warmTimer ||
        this.#queue.length || this.#running.size || !this.#document || cacheIsClearing()) return;
    const center = this.#scroll.scrollTop + this.#scroll.clientHeight / 2;
    const record = [...this.#pages.values()]
      .filter(r => !this.#warmPages.has(r.pageNumber) && !this.#warmFailed.has(r.pageNumber) && !r.error)
      .sort((a,b) => Math.abs(this.#middle(a)-center)-Math.abs(this.#middle(b)-center))[0];
    if (!record || !acquireWarm(this.#scheduleShared)) return;
    this.#warmRecord = record;
    this.#running.add(record.pageNumber);
    const render = this.#render(record, this.#generation, true).finally(() => {
      this.#renderTasks.delete(render);
      this.#running.delete(record.pageNumber);
      this.#warmRecord = null;
      // Yield a frame between pages, including after cancellation.
      if (!this.#disposed) this.#warmTimer = setTimeout(() => {
        this.#warmTimer = null;
        this.#schedule();
      }, 16);
      releaseWarm(this.#scheduleShared);
      this.#schedule();
    });
    this.#renderTasks.add(render);
  }

  #publish(record: PageRecord, canvas: HTMLCanvasElement, generation: number, sharp: boolean): void {
    record.pendingCanvas = null;
    this.#freeCanvas(record.canvas);
    record.canvasHost.replaceChildren(canvas);
    record.canvas = canvas;
    if (sharp) record.renderedGeneration = generation;
    record.paintedAt = performance.now();
    record.error = null;
    this.#callbacks.onPagePainted?.(record.pageNumber, canvas);
  }

  #cacheCanvas(record: PageRecord, canvas: HTMLCanvasElement, epoch: number | null): Promise<boolean> | null {
    if (!this.#identity || cacheIsClearing()) return null;
    const page = renderCachePage(this.#identity, record.pageNumber, record.geometry.rotation);
    const key = { ...page, pixelWidth: canvas.width, pixelHeight: canvas.height };
    if (cacheHasBitmap(key) || pendingBitmap(key)) return null;
    const started = cacheGeneration();
    this.#pinned.add(canvas);
    const task = encodeBitmap(key, canvas, epoch, () => !this.#disposed, () => {
      this.#pinned.delete(canvas);
      if (this.#deferredFree.delete(canvas)) this.#freeCanvas(canvas);
      this.#schedule();
    });
    if (!task) {
      if (record.canvas === canvas && cacheEncodingBusy()) {
        this.#deferredEncodes.set(canvas, {record, epoch, generation: started});
      } else this.#cacheSkips++;
      return null;
    }
    this.#encodeTasks.add(task);
    void task.then(stored => {
      if (stored && started === cacheGeneration()) {
        this.#cacheEncodes++;
        if (sufficient(key, this.#dimensions(record, true))) this.#warmPages.add(record.pageNumber);
      } else this.#cacheSkips++;
    }).finally(() => {
      this.#encodeTasks.delete(task);
      if (!this.#disposed) { this.#emitMetrics(); this.#schedule(); }
    });
    return task;
  }

  async #render(record: PageRecord, generation: number, warm = false): Promise<void> {
    const pdf = this.#document;
    if (!pdf) return;
    const taskGeneration = ++record.taskGeneration;
    record.cancellationRequested = false;
    let startedCacheGeneration = cacheGeneration();
    const target = this.#dimensions(record, warm);
    const stale = () => this.#isStale(record, generation, taskGeneration, warm);
    let pending: HTMLCanvasElement | null = null;
    let epoch: number | null = null;
    let attempted = false;
    try {
      if (this.#identity && !cacheIsClearing()) {
        const page = renderCachePage(this.#identity, record.pageNumber, record.geometry.rotation);
        const visible = !warm && this.#visible(record);
        if (!visible) {
          const inFlight = pendingBitmap({...page, ...target});
          if (inFlight) await inFlight;
          if (stale()) return;
        }
        const lookup = visible ? await lookupVisibleBitmap(page, target) : await lookupBitmap(page, target, !warm);
        if (stale()) return;
        epoch = lookup.epoch;
        startedCacheGeneration = cacheGeneration();
        const candidate = lookup.candidate;
        if (candidate && warm && sufficient(candidate.key, target)) {
          this.#warmPages.add(record.pageNumber);
          return;
        }
        if (candidate && !warm && (!record.canvas || sufficient(candidate.key, target) ||
            candidate.key.pixelWidth * candidate.key.pixelHeight > record.canvas.width * record.canvas.height)) {
          pending = this.#allocateCanvas(record, candidate.key, false);
          if (!pending && sufficient(candidate.key, target)) {
            this.#retryPriority();
            return;
          }
          if (pending) {
            const outcome = await decodeBitmap(candidate, pending, () => !stale());
            if (stale()) return;
            if (outcome === "hit") {
              this.#cacheDecodes++;
              if (candidate.source === "L2") this.#cacheHitsL2++;
              else this.#cacheHitsL3++;
              if (sufficient(candidate.key, this.#dimensions(record,true))) this.#warmPages.add(record.pageNumber);
              const sharp = sufficient(candidate.key,target);
              this.#publish(record, pending, generation, sharp);
              pending = null;
              this.#emitMetrics();
              if (sharp) return;
            } else {
              this.#freeCanvas(pending);
              record.pendingCanvas = pending = null;
            }
          }
        }
      }
      if (stale()) return;
      pending = this.#allocateCanvas(record, target, warm);
      if (!pending) {
        if (warm) this.#warmFailed.add(record.pageNumber);
        else this.#retryPriority();
        return;
      }
      const pageProxy = await pdf.getPage(record.pageNumber);
      if (stale()) { pageProxy.cleanup(); return; }
      record.pageProxy = pageProxy;
      const viewport = pageProxy.getViewport({ scale: 1 });
      const backingScale = Math.max(target.pixelWidth / viewport.width, target.pixelHeight / viewport.height);
      attempted = true;
      record.task = pageProxy.render({
        canvas: pending,
        canvasContext: pending.getContext("2d")!,
        viewport,
        transform: [backingScale, 0, 0, backingScale, 0, 0],
      });
      await record.task.promise;
      if (stale()) return;
      this.#rendered += 1;
      if (!warm) {
        this.#publish(record, pending, generation, true);
        this.#emitMetrics();
      }
      // Publish before starting asynchronous encoding. Scroll generations do not
      // invalidate valid source pixels; clear/mutation and dispose do.
      const canvas = pending;
      const encode = startedCacheGeneration === cacheGeneration() ? this.#cacheCanvas(record, canvas, epoch) : null;
      if (!warm) pending = null;
      else {
        // Baseline warming never replaces or mounts a visible canvas.
        record.pendingCanvas = null;
        this.#freeCanvas(canvas);
        pending = null;
        if (encode && await encode) this.#warmPages.add(record.pageNumber);
        else if (!stale() && startedCacheGeneration === cacheGeneration()) this.#warmFailed.add(record.pageNumber);
      }
    } catch (error) {
      if (isCancellation(error)) {
        this.#cancelled += 1;
        return;
      }
      if (stale()) return;
      if (warm) { this.#warmFailed.add(record.pageNumber); return; }
      const attempts = (record.error?.attempts ?? 0) + 1;
      this.#pageErrors += 1;
      record.error = { kind: "page_render_failure", message: messageOf(error), attempts };
      record.canvasHost.dataset.renderError = "true";
      this.#callbacks.onError("page_render_failure", messageOf(error), record.pageNumber);
    } finally {
      if (pending) {
        this.#freeCanvas(pending);
        if (record.pendingCanvas === pending) record.pendingCanvas = null;
      }
      record.task = null;
      if (record.pageProxy) {
        record.pageProxy.cleanup();
        record.pageProxy = null;
      }
      if (warm && attempted && !stale() && !this.#warmPages.has(record.pageNumber) && startedCacheGeneration === cacheGeneration()) this.#warmFailed.add(record.pageNumber);
      this.#emitMetrics();
    }
  }

  #retryPriority(): void {
    if (this.#disposed || this.#warmTimer) return;
    this.#warmTimer = setTimeout(() => {
      this.#warmTimer = null;
      this.#refreshPriorities();
      this.#schedule();
    }, 32);
  }

  #isStale(record: PageRecord, generation: number, taskGeneration: number, warm = false): boolean {
    return this.#disposed || generation !== this.#generation || taskGeneration !== record.taskGeneration ||
      (warm ? this.#warmRecord !== record || this.#preloadPages !== "all" || this.#backgroundPaused || document.hidden : !record.active);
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
  #allocateCanvas(record: PageRecord, target: PixelDimensions, warm: boolean): HTMLCanvasElement | null {
    const pixels = target.pixelWidth * target.pixelHeight;
    const fits = () => this.#allocated.size < this.#limits.hardCanvasCap && this.#livePixels + pixels <= this.#limits.totalCanvasPixels;
    const center = this.#scroll.scrollTop + this.#scroll.clientHeight / 2;
    const victims = [...this.#pages.values()]
      .filter(r => r.canvas && r !== record && !this.#visible(r) && !this.#pinned.has(r.canvas) && (!warm || !r.active))
      .sort((a,b) => Number(a.active)-Number(b.active) || Math.abs(this.#middle(b)-center)-Math.abs(this.#middle(a)-center));
    while (!fits() && victims.length) {
      const victim = victims.shift()!;
      this.#freeCanvas(victim.canvas);
      victim.canvas = null;
      victim.renderedGeneration = -1;
    }
    if (!fits() && !warm && record.canvas && !this.#pinned.has(record.canvas) && !this.#visible(record)) {
      this.#freeCanvas(record.canvas);
      record.canvas = null;
      record.renderedGeneration = -1;
    }
    if (!fits()) return null;
    // Reserve before changing either backing dimension.
    const canvas = document.createElement("canvas");
    this.#allocated.add(canvas);
    this.#livePixels += pixels;
    canvas.width = target.pixelWidth;
    canvas.height = target.pixelHeight;
    canvas.dataset.page = String(record.pageNumber);
    record.pendingCanvas = canvas;
    return canvas;
  }

  #middle(record: PageRecord): number {
    return record.wrapper.offsetTop + record.wrapper.offsetHeight / 2;
  }

  #freeCanvas(canvas: HTMLCanvasElement | null): void {
    if (!canvas || !this.#allocated.has(canvas)) return;
    if (this.#deferredEncodes.delete(canvas)) this.#cacheSkips++;
    canvas.remove();
    if (this.#pinned.has(canvas)) {
      this.#deferredFree.add(canvas);
      return;
    }
    this.#allocated.delete(canvas);
    this.#livePixels -= canvas.width * canvas.height;
    canvas.width = 0;
    canvas.height = 0;
  }

  #cancelPending(record: PageRecord): void {
    // Multiple scroll/resize callbacks can invalidate the same unsettled task.
    // Only its first cancellation needs to invalidate the epoch and signal PDF.js.
    if (record.cancellationRequested) return;
    record.cancellationRequested = true;
    record.taskGeneration += 1;
    record.task?.cancel();
    // A pending decode/render owns its buffer until its finally block. A
    // canceled task may still write pixels before its promise settles.
  }

  #release(record: PageRecord): void {
    if (this.#feedback?.page === record.pageNumber) this.#closeFeedback();
    this.#cancelPending(record);
    this.#freeCanvas(record.canvas);
    record.canvas = null;
    record.renderedGeneration = -1;
    record.canvasHost.replaceChildren();
  }

  // Commit the new geometry before framing. Only the final scroll position
  // should drive render priorities when the scale changes.
  #applyFocusZoom(next: number, width: number): boolean {
    const changed = next !== this.#zoom || this.#measuredWidth !== this.#scroll.clientWidth;
    if (changed) {
      if (this.#wheelTimer) clearTimeout(this.#wheelTimer);
      this.#wheelTimer = null;
      this.#zoom = next;
      this.#invalidateRenders();
      this.#measure(width);
    }
    this.#callbacks.onFocusZoom?.(next);
    return changed;
  }

  scrollToPage(pageNumber: number, top?: number, topOffset = 16, smoothDurationMs = 0, region?: RegionFraming): boolean {
    const record = this.#pages.get(pageNumber);
    if (!record || record.viewportHeight <= 0 || record.viewportWidth <= 0) return false;
    const previous = this.#focus;
    this.cancelReveal();
    if (region?.focus && region.left !== undefined && region.right !== undefined) {
      const width = this.#availableWidth();
      const next = focusZoom(record.geometry.width, this.#widest, width,
        region.left, region.right, previous ? this.#zoom : undefined);
      if (this.#applyFocusZoom(next, width)) smoothDurationMs = 0;
      this.#focus = { x: this.#scroll.scrollLeft, y: this.#scroll.scrollTop,
        height: this.#scroll.clientHeight, page: pageNumber, top, offset: topOffset, region };
    }
    const targetY = () => {
      const endRecord = region?.endPage !== undefined && region.endBottom !== undefined
        ? this.#pages.get(region.endPage)
        : undefined;
      const startYAbs = record.wrapper.offsetTop + (top ?? 0) * record.viewportHeight;
      const spanHeightPx = endRecord && endRecord.viewportHeight > 0 && top !== undefined && region?.endBottom !== undefined
        ? (endRecord.wrapper.offsetTop + region.endBottom * endRecord.viewportHeight) - startYAbs
        : null;
      const offset = spanHeightPx !== null && Number.isFinite(spanHeightPx) && spanHeightPx >= 0
        ? regionRevealOffsetForSpan(spanHeightPx, topOffset, region, this.#scroll.clientHeight)
        : regionRevealOffset(top, topOffset, region, record.viewportHeight, this.#scroll.clientHeight);
      const y = record.wrapper.offsetTop + (top === undefined ? 0 : top * record.viewportHeight - offset);
      return Math.max(0, Math.min(this.scrollableHeight, y));
    };
    const targetX = () => regionHorizontalScroll(record.wrapper.offsetLeft, record.viewportWidth,
      this.#scroll.clientWidth, this.scrollableWidth, region?.left, region?.right);
    const position = (x: number | null, y: number) => {
      this.#scroll.scrollTop = y;
      if (x !== null) this.#scroll.scrollLeft = x;
      // Read back browser clamping and fractional pixel rounding before scroll events arrive.
      if (this.#focus) {
        this.#focus.x = this.#scroll.scrollLeft;
        this.#focus.y = this.#scroll.scrollTop;
      }
      this.onScroll();
    };
    const startY = this.#scroll.scrollTop;
    const startX = this.#scroll.scrollLeft;
    const initialEndY = targetY();
    const initialEndX = targetX();
    const animate = smoothDurationMs > 0 && (Math.abs(initialEndY - startY) >= 1 ||
      (initialEndX !== null && Math.abs(initialEndX - startX) >= 1)) &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches && typeof requestAnimationFrame === "function";
    if (!animate) {
      position(initialEndX, initialEndY);
      return true;
    }
    const startedAt = performance.now();
    let raf = 0;
    const cancel = (event?: Event) => {
      if (event) this.#releaseFocus();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      this.#scroll.removeEventListener("wheel", cancel);
      this.#scroll.removeEventListener("pointerdown", cancel);
      this.#scroll.removeEventListener("touchstart", cancel);
      if (this.#cancelScrollAnimation === cancel) this.#cancelScrollAnimation = null;
    };
    this.#cancelScrollAnimation = cancel;
    this.#scroll.addEventListener("wheel", cancel, { passive: true, once: true });
    this.#scroll.addEventListener("pointerdown", cancel, { passive: true, once: true });
    this.#scroll.addEventListener("touchstart", cancel, { passive: true, once: true });
    const step = (now: number) => {
      if (this.#cancelScrollAnimation !== cancel) return;
      if (this.#disposed || !record.wrapper.isConnected) { cancel(); return; }
      const progress = Math.min(1, Math.max(0, (now - startedAt) / smoothDurationMs));
      const eased = 1 - (1 - progress) ** 3;
      const endX = targetX();
      position(endX === null ? null : startX + (endX - startX) * eased, startY + (targetY() - startY) * eased);
      if (progress < 1) raf = requestAnimationFrame(step);
      else cancel();
    };
    raf = requestAnimationFrame(step);
    return true;
  }

  onScroll(): void {
    this.#positionFeedback();
    if (this.#programmaticScrollDepth > 0) return;
    const focus = this.#focus;
    if (focus) {
      // Before the debounced resize, the browser can clamp an edge column
      // against the old page stack. Only movement beyond that clamp is user pan.
      const movedX = focus.x !== this.#scroll.scrollLeft &&
        Math.abs(Math.min(focus.x, this.scrollableWidth) - this.#scroll.scrollLeft) > 1;
      const movedY = focus.y !== this.#scroll.scrollTop &&
        Math.abs(Math.min(focus.y, this.scrollableHeight) - this.#scroll.scrollTop) > 1;
      if (movedX || movedY) {
        this.#releaseFocus();
        this.#cancelScrollAnimation?.();
      }
    }
    this.#stopWarm();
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

  get scrollableWidth(): number {
    return Math.max(0, this.#scroll.scrollWidth - this.#scroll.clientWidth);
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
    if (this.#running.size !== 0 || this.#queue.length !== 0 || this.#disposed || this.#cleaning) return;
    this.#cleaning = true;
    try {
      await this.#document?.cleanup(false);
    } catch (error) {
      if (!this.#disposed) this.#callbacks.onError("worker_failure", messageOf(error));
    } finally {
      this.#cleaning = false;
      this.#schedule();
    }
  }

  metrics(): ViewerMetrics {
    return {
      liveCanvases: this.#allocated.size,
      livePixels: this.#livePixels,
      cancelledRenders: this.#cancelled,
      stalePaints: this.#stalePaints,
      renderedPages: this.#rendered,
      pageErrors: this.#pageErrors,
      queuedJobs: this.#queue.length,
      documentPages: this.#pages.size,
      cacheHitsL2: this.#cacheHitsL2,
      cacheHitsL3: this.#cacheHitsL3,
      cacheDecodes: this.#cacheDecodes,
      cacheEncodes: this.#cacheEncodes,
      cacheSkips: this.#cacheSkips,
      warmPages: this.#warmPages.size,
      warmFailedPages: this.#warmFailed.size,
    };
  }

  #emitMetrics(): void {
    const metrics = this.metrics();
    // Pumps and render-finally callbacks frequently observe identical counters.
    // Avoid redundant React updates and event dispatch without hiding changes.
    if (this.#lastMetrics && sameCounters(this.#lastMetrics, metrics)) return;
    this.#lastMetrics = metrics;
    this.#callbacks.onMetrics(metrics);
    // Test harness hook. It carries counters only; no renderer state is shared
    // between viewer instances or exposed as a public application API.
    window.dispatchEvent(new CustomEvent("pdf-viewer-metrics", { detail: { ...metrics, documentKey: this.#documentKey } }));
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
    if (this.#wheelTimer) clearTimeout(this.#wheelTimer);
    this.#unsubscribeCache?.();
    this.#unregisterCache?.();
    document.removeEventListener("visibilitychange", this.#visibilityChanged);
    if (this.#warmTimer) clearTimeout(this.#warmTimer);
    this.#stopWarm();
    this.#closeFeedback();
    this.#generation += 1;
    this.#queue.length = 0;
    if (this.#resizeTimer) clearTimeout(this.#resizeTimer);
    if (this.#idleCleanupTimer) clearTimeout(this.#idleCleanupTimer);
    this.#cancelScrollAnimation?.();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    for (const record of this.#pages.values()) this.#release(record);
    this.#pages.clear();
    this.#stack.replaceChildren();
    // The overlay data belongs to this instance and goes with it, so a re-created controller for
    // the same session cannot inherit boxes from the previous document (contract §12).
    this.#overlayData.clear();
    const loading = this.#loading;
    this.#loading = null;
    this.#document = null;
    // destroy(), unlike cleanup(), waits for PDF.js transport teardown and terminates
    // the worker. It owns the pending-open case too (there may be no proxy yet).
    this.#disposePromise = Promise.resolve().then(async () => {
      await loading?.destroy();
      await Promise.allSettled([...this.#renderTasks]);
      await Promise.allSettled([...this.#encodeTasks]);
      this.#emit("document-closed");
    });
    this.#maybeReportCancellation();
    return this.#disposePromise;
  }
}

function createAnkiIconSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const rect = document.createElementNS(ns, "rect");
  rect.setAttribute("x", "2.5");
  rect.setAttribute("y", "2.5");
  rect.setAttribute("width", "19");
  rect.setAttribute("height", "19");
  rect.setAttribute("rx", "4.5");
  rect.setAttribute("fill", "#2a2d34");
  rect.setAttribute("stroke", "currentColor");
  rect.setAttribute("stroke-width", "1.4");
  rect.setAttribute("stroke-opacity", "0.65");
  const star = document.createElementNS(ns, "path");
  star.setAttribute("d", "M12.9 5.8 14.7 9.6l4.1.6-3 2.9.7 4.1-3.6-1.9-3.7 1.9.7-4.1-3-2.9 4.1-.6 1.9-3.8Z");
  star.setAttribute("fill", "#39a0ff");
  star.setAttribute("stroke", "#8fd0ff");
  star.setAttribute("stroke-width", "0.9");
  star.setAttribute("stroke-linejoin", "round");
  svg.append(rect, star);
  return svg;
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
