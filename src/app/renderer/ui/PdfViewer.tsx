import { type RefObject, forwardRef, useContext, useId, useLayoutEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { GradeReview, type SavedAnswerView } from "./AnswerPanel.js";
import type { PdfViewerErrorKind } from "@shared/types.js";
import type { SessionSummary } from "@shared/types.js";
import type { GradeRow, StructureSummary } from "@shared/analysis.js";
import type { AnswerAddress } from "@shared/voice.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";
import { PdfViewerController, type PageGeometry, type ViewerMetrics, type ViewOverlayBox, type FeedbackTarget } from "../pdf/controller.js";
import { boxesByPage, overlayHiddenReason, primaryQuestionBoxes, reviewRegionRepairable, structureAllowsUnits } from "../pdf/overlay-evidence.js";
import type { RegionFraming } from "../pdf/region-framing.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import { captureCoverThumb, drainCoverThumb } from "../pdf/cover-thumb-queue.js";
import { APP_STRINGS, DEBUG_STRINGS, currentAppLanguage, GRADING_STRINGS, VOICE_STRINGS } from "../i18n.js";
import { overlayBoxLabel, overlayDriftTooltip } from "./session-status.js";
import { allocationLine, reviewCode } from "./mark-display.js";
import { currentPdfViewerLanguage, PDF_VIEWER_STRINGS } from "./pdf-viewer-strings.js";
import { useSchemeSelection, type SchemeSelectionProps, schemeStrings } from "./scheme-selection.js";
import "./pdf-viewer.css";
import { pdfDisplayFilterCss, usePdfDisplayPreferences } from "./pdf-display-filter.js";
import "./pdf-display-filter.css";
import { usePdfPreloadPages } from "./pdf-preload-preference.js";
import { pdfMetricsPreference } from "../storage.js";
import { paintInk, exportInk, isAnswerSheetFragment, type HandwritingController } from "./handwriting.js";
import { bindPaperHandwriting, captureUnitStrokes, type Selection } from "./paper-handwriting.js";
import { AnswerPreferencesContext } from "./AnswerPreferences.js";
import { PdfScrollRail } from "./PdfScrollRail.js";
import { bindPdfPinch } from "./pdf-pinch.js";
import { COVER_UNIT_ID, type CoverInkController } from "./cover-ink.js";
import { paperExporter, validateInk } from "./ink-export.js";

import { createWheelZoom, MIN_WHEEL_ZOOM } from "./pdf-wheel-zoom.js";

/** A small in-memory bookmark, independent of the lifetime of the PDF reader. */
export interface PdfReadingPosition {
  zoom: number;
  anchor: { page: number; fraction: number } | null;
  left: number;
  navigationRevision?: number;
}

export interface PdfViewerHandle { cancelReveal(): void; scrollToPage(page: number, top?: number, topOffset?: number, smoothDurationMs?: number, region?: RegionFraming): boolean; }

/**
 * Overlay input for one viewer (Gate 4).
 *
 * The scheme viewer is given nothing at all — contract §12's "the scheme viewer gets no overlay" is
 * expressed by the absence of this prop rather than by a flag, so there is no code path that could
 * enable it by mistake.
 */
export interface ViewerOverlayInput {
  /** The current run's stitched units, as read from `analysis:unit`/the unit list. */
  readonly units: readonly GradableUnit[];
  readonly gradeRows?: readonly GradeRow[];
  readonly savedAnswer?: (SavedAnswerView & { address: AnswerAddress }) | null;
  /** The run these units belong to; a unit from another run is dropped. */
  readonly runId: string | null;
  /** The session's analysis status, which decides whether the layer may draw at all. */
  readonly status: string | null;
  readonly structure?: StructureSummary;
  /** Select a unit; optional callback queues a reveal once the draft-safe selection is accepted. */
  readonly onSelect?: (unitId: string, onAccepted?: () => void) => void;
  readonly onDrawSelect?: (unitId: string) => boolean;
  readonly selectedUnitId?: string | null;
  readonly onQuestionRepair?: (unitId: string) => void;
  readonly onReviewRepair?: (fragmentId: string) => void;
  readonly onQuestionRestore?: (unitId: string) => void;
  readonly onAnki?: (unitId: string) => void;
  readonly onSchemeRepair?: (unitId: string) => void;
  readonly onRemoveQuestion?: (unitId: string) => void;
  readonly practiceBookmark?: { unitId: string; saved: boolean; disabled: boolean; label: string; onClick: () => void };
  readonly ankiBookmark?: { unitId: string; disabled: boolean; label: string };
}

interface PdfViewerProps {
  readonly focus?: boolean;
  readonly onFocusChange?: (active: boolean) => void;
  readonly documentKey: string;
  readonly url: string;
  readonly label: string;
  readonly session: SessionSummary;
  readonly onError?: (kind: PdfViewerErrorKind, message: string, page?: number) => void;
  readonly mobileStartActions?: React.ReactNode;
  readonly actions?: React.ReactNode;
  readonly centerActions?: React.ReactNode;
  /** Question-viewer overlay data; omit it entirely for the scheme viewer (contract §12). */
  readonly overlay?: ViewerOverlayInput;
  readonly handwriting?: HandwritingController;
  readonly coverInk?: CoverInkController;
  readonly drawingAllowed?: boolean;
  readonly onCurrentPage?: (page: number) => void;
  /**
   * When provided, the page indicator and zoom control are published here (the
   * window chrome) instead of rendering a toolbar strip above the document
   * (spec §8 v3.7). Falls back to an inline toolbar when absent.
   */
  readonly endActions?: React.ReactNode;
  readonly schemeSelection?: SchemeSelectionProps;
  readonly readingPosition?: RefObject<PdfReadingPosition | null>;
  readonly targetPage?: number;
  readonly navigationRevision?: number;
  /** Physical page count from the loaded document, independent of selected analysis range. */
  readonly onPageCount?: (count: number) => void;
  readonly backgroundPaused?: boolean;
}

/** One generic, instance-scoped PDF viewer. Question and scheme never share controller state. */
export const PdfViewer = forwardRef<PdfViewerHandle, PdfViewerProps>(function PdfViewer({ focus, onFocusChange, documentKey, url, label, session, onError, actions, mobileStartActions, centerActions, overlay, handwriting, coverInk, drawingAllowed = true, onCurrentPage, endActions, schemeSelection, readingPosition, targetPage, navigationRevision, onPageCount, backgroundPaused = false }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollId = useId();
  const controllerRef = useRef<PdfViewerController | null>(null);
  const onSelectRef = useRef<ViewerOverlayInput["onSelect"]>(undefined);
  const onDrawSelectRef = useRef<ViewerOverlayInput["onDrawSelect"]>(undefined);
  const onQuestionRepairRef = useRef<ViewerOverlayInput["onQuestionRepair"]>(undefined);
  const onReviewRepairRef = useRef<ViewerOverlayInput["onReviewRepair"]>(undefined);
  const onQuestionRestoreRef = useRef<ViewerOverlayInput["onQuestionRestore"]>(undefined);
  const onAnkiRef = useRef<ViewerOverlayInput["onAnki"]>(undefined);
  const onSchemeRepairRef = useRef<ViewerOverlayInput["onSchemeRepair"]>(undefined);
  const onRemoveQuestionRef = useRef<ViewerOverlayInput["onRemoveQuestion"]>(undefined);
  const practiceBookmarkRef = useRef<ViewerOverlayInput["practiceBookmark"]>(undefined);
  const inkSelection = useRef<Selection>({ selectedUnitId: null, boxes: new Map() });
  const previewRefresh = useRef<((page: number) => void) | null>(null);
  const inkRefresh = useRef<(() => void) | null>(null);
  const inkInversion = useRef<((value: boolean) => void) | null>(null);
  const onPageCountRef = useRef(onPageCount);
  const onCurrentPageRef = useRef(onCurrentPage);
  const [feedback, setFeedback] = useState<FeedbackTarget | null>(null);
  const [pages, setPages] = useState<readonly PageGeometry[]>([]);
  const [scale, setScale] = useState(1);
  const [bookmark] = useState(() => readingPosition?.current);
  const [zoom, setZoom] = useState<number>(bookmark?.zoom ?? C.defaultZoom);
  const zoomRef = useRef<number>(zoom);
  const [current, setCurrent] = useState(1);
  const [metrics, setMetrics] = useState<ViewerMetrics | null>(null);
  const showMetrics = useSyncExternalStore(pdfMetricsPreference.subscribe, pdfMetricsPreference.getSnapshot);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [documentFailed, setDocumentFailed] = useState(false);
  const [cancellationCount, setCancellationCount] = useState(0);
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];
  const displayPreferences = usePdfDisplayPreferences();
  const preloadPages = usePdfPreloadPages();
  const { penPreferences } = useContext(AnswerPreferencesContext);
  const slot = documentKey.endsWith("/scheme") ? "scheme" : "question";
  const sourceHash = (slot === "scheme" ? session.schemePdf : session.questionPdf)?.sha256;

  useImperativeHandle(ref, () => ({ cancelReveal: () => controllerRef.current?.cancelReveal(), scrollToPage: (page, top, topOffset, smoothDurationMs, region) => controllerRef.current?.scrollToPage(page, top, topOffset, smoothDurationMs, region) ?? false }), []);
  useLayoutEffect(() => { onPageCountRef.current = onPageCount; }, [onPageCount]);
  useLayoutEffect(() => { onCurrentPageRef.current = onCurrentPage; }, [onCurrentPage]);
  useSchemeSelection(hostRef, schemeSelection, pages);
  useLayoutEffect(() => {
    const controller = controllerRef.current;
    if (!controller || !pages.length) return;
    if (targetPage && (!bookmark || navigationRevision !== bookmark.navigationRevision)) {
      controller.scrollToPage(targetPage);
    } else if (bookmark) {
      if (bookmark.anchor) controller.scrollToPage(bookmark.anchor.page, bookmark.anchor.fraction, 0);
      controller.scrollElement.scrollLeft = bookmark.left;
    }
    if (!readingPosition) return;
    return () => {
      const scroll = controller.scrollElement;
      if (!scroll.clientWidth) return;
      readingPosition.current = {
        zoom: zoomRef.current, left: scroll.scrollLeft, navigationRevision,
        anchor: scroll.scrollTop > 0 ? controller.captureAnchor() : null,
      };
    };
  }, [targetPage, navigationRevision, pages, bookmark, readingPosition]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setPages([]);
    setDocumentFailed(false);
    setErrors({});
    const controller = new PdfViewerController(host, documentKey, {
      onPages: loadedPages => {
        setPages(loadedPages);
        if (loadedPages.length) onPageCountRef.current?.(loadedPages.length);
      },
      onFocusZoom: next => {
        zoomRef.current = Math.round(next * 100) / 100;
        setZoom(zoomRef.current);
      },
      onScale: setScale,
      onCurrentPage: page => { setCurrent(page); onCurrentPageRef.current?.(page); },
      onPagePainted: page => previewRefresh.current?.(page),
      onMetrics: setMetrics,
      // A box activation is select/highlight only (contract §12): nothing here can start a model
      // call or write an answer.
      onFeedback: setFeedback,
      onOverlaySelect: (unitId) => onSelectRef.current?.(unitId),
      onQuestionRepair: unitId => onQuestionRepairRef.current?.(unitId),
      onReviewRepair: fragmentId => onReviewRepairRef.current?.(fragmentId),
      onQuestionRestore: unitId => onQuestionRestoreRef.current?.(unitId),
      onAnki: unitId => onAnkiRef.current?.(unitId),
      onSchemeRepair: (unitId) => onSchemeRepairRef.current?.(unitId),
      onRemoveQuestion: (unitId) => onRemoveQuestionRef.current?.(unitId),
      onPracticeBookmark: (unitId) => { const bookmark = practiceBookmarkRef.current; if (bookmark?.unitId === unitId && !bookmark.disabled) bookmark.onClick(); },
      onError: (kind, message, page) => {
        if (kind === "cancelled") setCancellationCount(Number(message.match(/^(\d+)/)?.[1] ?? 0));
        else if (page) setErrors((previous) => ({ ...previous, [page]: message }));
        else setDocumentFailed(true);
        onError?.(kind, message, page);
      },
    }, sourceHash ? { subjectId: session.subjectId, sessionId: session.id, slot, sha256: sourceHash } : undefined);
    const close = pdfSlotReaders.register(documentKey, () => controller.dispose());
    if (!close) return;
    controllerRef.current = controller;
    controller.setZoom(zoomRef.current);
    const forceCleanup = () => { void controller.forceCleanup(); };
    window.addEventListener("pdf-viewer-force-cleanup", forceCleanup);
    void controller.open(url);
    return () => {
      window.removeEventListener("pdf-viewer-force-cleanup", forceCleanup);
      void close().catch(() => onError?.("worker_failure", APP_STRINGS[currentAppLanguage()]["session.slot.teardownError"]));
      controllerRef.current = null;
    };
  }, [documentKey, url, session.id, session.subjectId, slot, sourceHash, onError]);

  useLayoutEffect(() => { controllerRef.current?.setPreloadPages(preloadPages); }, [preloadPages, documentKey, url, session.id, onError]);

  useLayoutEffect(() => { controllerRef.current?.setBackgroundPaused(backgroundPaused); }, [backgroundPaused, documentKey, url, session.id, sourceHash, onError]);
  const writing = drawingAllowed && (coverInk?.drawing.enabled ?? handwriting?.enabled ?? false);
  const mobile = typeof document !== "undefined" && document.documentElement?.dataset.mobile === "true";
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const stack = scroll?.querySelector<HTMLElement>(".pdf-page-stack");
    if (!scroll || !stack) return;
    const unbindPinch = mobile || writing ? bindPdfPinch(scroll, stack, () => zoomRef.current, next => {
      onFocusChange?.(false);
      zoomRef.current = next; setZoom(next); controllerRef.current?.setZoom(next);
    }) : undefined;
    if (!mobile) {
      const wheelZoom = createWheelZoom();
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        const next = wheelZoom(zoomRef.current, event, scroll.clientHeight);
        onFocusChange?.(false);
        if (next === zoomRef.current) { controllerRef.current?.cancelReveal(); return; }
        let page = event.target instanceof Element ? event.target.closest<HTMLElement>(".pdf-page") : null;
        if (!page) {
          let nearest = Infinity;
          for (const candidate of stack.querySelectorAll<HTMLElement>(".pdf-page")) {
            const { top, bottom } = candidate.getBoundingClientRect();
            const distance = Math.max(0, top - event.clientY, event.clientY - bottom);
            if (distance < nearest) { nearest = distance; page = candidate; }
            if (!distance || top > event.clientY) break;
          }
        }
        zoomRef.current = next;
        setZoom(next);
        controllerRef.current?.setZoom(next, page ? { x: event.clientX, y: event.clientY, page } : undefined);
      };
      scroll.addEventListener("wheel", onWheel, { passive: false });
      return () => {
        scroll.removeEventListener("wheel", onWheel);
        unbindPinch?.();
      };
    }
    return unbindPinch;
  }, [documentKey, url, onFocusChange, mobile, writing]);

  const strings = APP_STRINGS[currentAppLanguage()];
  const { units, gradeRows, savedAnswer, runId, status, structure, onSelect, onDrawSelect, selectedUnitId, onAnki, onSchemeRepair, onQuestionRepair, onReviewRepair, onQuestionRestore, onRemoveQuestion, practiceBookmark, ankiBookmark } = overlay ?? {};
  // The inline letter and save state already identify the current choice.
  const currentSaved = savedAnswer && savedAnswer.inputBasis !== "choice" && savedAnswer.address.subjectId === session.subjectId && savedAnswer.address.sessionId === session.id &&
    savedAnswer.address.runId === runId && savedAnswer.address.unitId === selectedUnitId ? savedAnswer : null;
  const voice = VOICE_STRINGS[currentAppLanguage()];
  useLayoutEffect(() => {
    onSelectRef.current = onSelect;
    onDrawSelectRef.current = onDrawSelect;
    onQuestionRepairRef.current = onQuestionRepair;
    onReviewRepairRef.current = onReviewRepair;
    onQuestionRestoreRef.current = onQuestionRestore;
    onAnkiRef.current = onAnki;
    onSchemeRepairRef.current = onSchemeRepair;
    onRemoveQuestionRef.current = onRemoveQuestion;
    practiceBookmarkRef.current = practiceBookmark;
  }, [onSelect, onDrawSelect, onAnki, onSchemeRepair, onQuestionRepair, onReviewRepair, onQuestionRestore, onRemoveQuestion, practiceBookmark]);

  /**
   * Push the overlay for every mounted page whenever the evidence, status or run changes.
   *
   * Re-running on every change (rather than incrementally) is what keeps the layer honest: the
   * whole page set is recomputed from the same evidence, so a box can never survive the run that
   * produced it being replaced by a stale one. Idempotent, because `setOverlay` replaces the page's
   * children wholesale.
   */
  useLayoutEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const hidden = overlayHiddenReason({ slot: "question", status: status ?? null, hasRun: Boolean(runId) });
    if (!units || !runId || hidden !== null) {
      controller.clearOverlay();
      return;
    }
    const unitById = new Map(units.map(unit => [unit.unitId, unit]));
    const rows = new Map(gradeRows?.map(row => [row.unitId, row]));
    const index = boxesByPage(units, { runId, hidden, structure }, { rows: gradeRows ?? [], labels: strings["overlay.mark"] });
    const primaryBoxes = primaryQuestionBoxes(index);
    for (const page of pages) {
      const boxes = index.get(page.pageNumber) ?? [];
      const viewBoxes: ViewOverlayBox[] = boxes.map(box => {
        if (box.reviewRegion) return {
          id: box.id, unitId: "", box: box.box, reviewRegion: {fragmentId:box.reviewRegion.fragmentId, repairable:!!onReviewRepair && reviewRegionRepairable(structure, box.reviewRegion, units)},
          label: currentAppLanguage() === "ms" ? "Kawasan perlu semakan" : "Region needs review",
          section:"", warning:null, mark:null,
        };
        if (box.isAnswerSpace) return {
          id:box.id, unitId:box.unitId, box:box.box, isAnswerSpace:true,
          label:`${currentAppLanguage() === "ms" ? "Ruang jawapan" : "Answer space"} · ${unitById.get(box.unitId)?.printedUnitId ?? box.unitId}`,
          section:"", warning:null, mark:null,
        };
        if (box.stimulusUnitIds) return {
          id: box.id, unitId: box.unitId, box: box.box, stimulusUnitIds: box.stimulusUnitIds,
          label: currentAppLanguage() === "ms" ? "Rangsangan dikongsi" : "Shared stimulus",
          section: "", warning: null, mark: null,
        };
        const isPrimary = primaryBoxes.has(box);
        return {
          id: box.id,
          unitId: box.unitId,
          box: box.box,
          label: box.marks ? `${strings["overlay.questionBoxNoMarks"](unitById.get(box.unitId)?.printedUnitId ?? box.unitId)}, ${allocationLine(box.marks, currentAppLanguage())}`
            : overlayBoxLabel({ unitId: unitById.get(box.unitId)?.printedUnitId ?? box.unitId, marks: box.questionMarks, strings }),
          manualLabel: unitById.get(box.unitId)?.manualQuestion ? (currentAppLanguage() === "ms" ? "Dipilih manual" : "Manually selected") : undefined,
          section: box.sectionTag === "unspecified" ? strings["overlay.unspecifiedSection"] : box.sectionTag,
          warning: overlayDriftTooltip(box, strings),
          mark: box.mark,
          gradeRevision: box.mark && (box.mark.kind !== "review" || reviewCode(undefined, rows.get(box.unitId))) ? rows.get(box.unitId)?.revision : undefined,
          gradeIdentity: box.mark ? JSON.stringify([box.mark.kind, rows.get(box.unitId)]) : undefined,
          feedbackLabel: box.mark ? GRADING_STRINGS[currentAppLanguage()].feedback(unitById.get(box.unitId)?.printedUnitId ?? box.unitId, box.mark.label) : undefined,
          savedRevision: currentSaved?.address.unitId === box.unitId ? currentSaved.revision : undefined,
          savedLabel: currentSaved?.address.unitId === box.unitId ? `${voice.unit(unitById.get(box.unitId)?.printedUnitId ?? box.unitId)}: ${voice.saved}` : undefined,
          savedButtonText: currentSaved?.address.unitId === box.unitId ? voice.savedShort : undefined,
          ankiLabel: onAnki && box.unitId === selectedUnitId ? (currentAppLanguage() === "ms" ? "Simpan ke Anki" : "Flag for Anki") : undefined,
          schemeMenuLabel: isPrimary && (onAnki || onSchemeRepair || onRemoveQuestion || onQuestionRepair) ? schemeStrings(currentAppLanguage()).menu(unitById.get(box.unitId)?.printedUnitId ?? box.unitId) : undefined,
          questionRepairLabel: onQuestionRepair ? (currentAppLanguage() === "ms" ? "Betulkan soalan" : "Fix question") : undefined,
          questionRestoreLabel: onQuestionRestore && unitById.get(box.unitId)?.manualQuestion ? (unitById.get(box.unitId)?.manualQuestion?.originalUnitId ? (currentAppLanguage() === "ms" ? "Pulihkan soalan automatik" : "Restore automatic question") : (currentAppLanguage() === "ms" ? "Buang soalan manual" : "Remove manual question")) : undefined,
          schemeRepairLabel: onSchemeRepair ? schemeStrings(currentAppLanguage()).open : undefined,
          removeQuestionLabel: onRemoveQuestion && !unitById.get(box.unitId)?.manualQuestion ? (currentAppLanguage() === "ms" ? "Buang soalan" : "Remove question") : undefined,
          practiceBookmark: isPrimary && practiceBookmark?.unitId === box.unitId ? {saved: practiceBookmark.saved, disabled: practiceBookmark.disabled, label: practiceBookmark.label} : undefined,
          ankiBookmark: isPrimary && ankiBookmark?.unitId === box.unitId ? {disabled: ankiBookmark.disabled, label: ankiBookmark.label} : undefined,
        };
      });
      controller.setOverlay(page.pageNumber, viewBoxes);
    }
  }, [documentKey, url, session.id, onError, units, gradeRows, strings, runId, status, structure, pages, currentSaved, voice, onAnki, onSchemeRepair, onQuestionRepair, onReviewRepair, onQuestionRestore, onRemoveQuestion, practiceBookmark, ankiBookmark]);

  useLayoutEffect(() => {
    controllerRef.current?.setSelectedUnit(selectedUnitId ?? null);
  }, [documentKey, url, session.id, onError, runId, selectedUnitId]);

  useLayoutEffect(() => slot === "question" ? coverInk?.registerPages(pages) : undefined, [coverInk, pages, slot]);
  useLayoutEffect(() => {
    inkSelection.current = { units, answeredUnitIds: new Set(gradeRows?.map(row => row.unitId)), selectedUnitId: selectedUnitId ?? null, boxes: boxesByPage(units ?? [], { runId: runId ?? null, structure, hidden: overlayHiddenReason({ slot, status: status ?? null, hasRun: !!runId }) }) };
    inkRefresh.current?.();
  }, [units, gradeRows, runId, status, structure, selectedUnitId, slot]);
  useLayoutEffect(() => {
    if (slot !== "question" || !handwriting || !coverInk) return;
    const update = () => {
      const { selectedUnitId, boxes } = inkSelection.current;
      const first = pages[0];
      handwriting.setPaperCapture(selectedUnitId && first && coverInk.matches(first)
        ? captureUnitStrokes(selectedUnitId, coverInk.drawing.draftStrokes(COVER_UNIT_ID), boxes) : []);
    };
    update();
    return coverInk.drawing.subscribe(update);
  }, [handwriting, coverInk, pages, units, runId, status, structure, selectedUnitId, slot]);
  useLayoutEffect(() => () => handwriting?.setPaperCapture([]), [handwriting, coverInk, slot]);
  useLayoutEffect(() => {
    if (!hostRef.current || slot !== "question" || !coverInk || !pages.length) return;
    const binding = bindPaperHandwriting(hostRef.current, pages, coverInk, () => inkSelection.current,
      unitId => onDrawSelectRef.current?.(unitId) ?? false, false, drawingAllowed);
    inkRefresh.current = binding.refresh;
    inkInversion.current = binding.setInverted;
    return () => { inkRefresh.current = null; inkInversion.current = null; binding.dispose(); };
  }, [handwriting, coverInk, drawingAllowed, pages, slot, documentKey, url]);
  useLayoutEffect(() => {
    if (slot !== "question" || !coverInk?.ready || !pages.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const capture = () => {
      clearTimeout(timer);
      timer = undefined;
      const source = hostRef.current?.querySelector<HTMLCanvasElement>(`.pdf-page-inner > canvas[data-page="${current}"]`);
      if (!source) return;
      coverInk.takeThumb(); // Discard any pre-capture bytes retained during ink hydration.
      captureCoverThumb(coverInk.address, source, pdfDisplayFilterCss(displayPreferences), ctx => {
        const strokes = pages[0] && coverInk.matches(pages[0])
          ? coverInk.drawing.draftStrokes(COVER_UNIT_ID).filter(stroke => stroke.fragment.pageNumber === current)
          : [];
        paintInk(ctx, strokes, ctx.canvas.width, ctx.canvas.height, displayPreferences.invert ? "inverted" : "normal");
      });
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(capture, 250);
    };
    previewRefresh.current = page => { if (page === current) schedule(); };
    const stopCover = coverInk.drawing.subscribeInk(schedule);
    coverInk.flushPreview = () => {
      if (timer !== undefined) capture();
      return drainCoverThumb(coverInk.address);
    };
    schedule();
    return () => {
      clearTimeout(timer);
      stopCover();
      previewRefresh.current = null;
      coverInk.flushPreview = undefined;
    };
  }, [coverInk, coverInk?.ready, current, displayPreferences, pages, slot]);
  useLayoutEffect(() => { inkInversion.current?.(displayPreferences.invert); }, [handwriting, coverInk, drawingAllowed, pages, slot, documentKey, url, displayPreferences.invert]);
  useLayoutEffect(() => {
    if (slot !== "question" || !handwriting || !sourceHash) return;
    let alive = true;
    const unregister = handwriting.registerExporter(async (strokes, unitId) => {
      const current = () => alive && inkSelection.current.selectedUnitId === unitId ? inkSelection.current : null;
      const entry = { unitId, strokes };
      validateInk(current(), entry);
      if (strokes.every(({ fragment }) => isAnswerSheetFragment(fragment))) {
        const bytes = await exportInk(strokes, unitId, async () => { throw new Error("Unexpected answer sheet raster"); });
        validateInk(current(), entry);
        return bytes;
      }
      const single = paperExporter(documentKey, url, current);
      let result: ArrayBuffer | undefined;
      await single([entry], async (_, bytes) => { result = bytes; }, new AbortController().signal);
      validateInk(current(), entry);
      if (!result) throw new Error("Handwriting source is no longer current");
      return result;
    });
    const unregisterBatch = handwriting.registerBatchExporter(paperExporter(documentKey, url, () => alive ? inkSelection.current : null));
    return () => { alive = false; unregister(); unregisterBatch(); };
  }, [handwriting, sourceHash, slot, documentKey, url]);

  const changeZoom = (value: string) => {
    onFocusChange?.(value === "focus");
    if (value === "focus") return;
    const next = Number(value);
    zoomRef.current = next;
    setZoom(next);
    controllerRef.current?.setZoom(next);
  };
  const onScroll = () => controllerRef.current?.onScroll();

  const zoomOptions = [...new Set([...(mobile ? [] : [MIN_WHEEL_ZOOM]), ...C.zoomSteps, ...(focus ? [] : [zoom])])].sort((a, b) => a - b);
  const controls = <div className="pdf-toolbar" data-compact={mobile || undefined}>{mobile && mobileStartActions && <div className="pdf-mobile-sidebar">{mobileStartActions}</div>}<div className="pdf-toolbar-start"><span className="pdf-page-indicator" aria-hidden="true" title={S.pageOf(current, pages.length || null)}>{current}/{pages.length || "…"}</span><span className="sr-only">{S.pageOf(current, pages.length || null)}</span><select value={focus ? "focus" : zoom} onChange={(event) => changeZoom(event.target.value)} aria-label={S.zoom}>
    {onFocusChange && <option value="focus">{S.focus}</option>}{zoomOptions.map((step) => <option key={step} value={step} aria-label={step === 1 ? (currentAppLanguage() === "ms" ? "Isi lebar (100%)" : "Fill width (100%)") : undefined}>{step === 1 ? (currentAppLanguage() === "ms" ? "Isi lebar" : "Fill") : Math.round(step * 100) + "%"}</option>)}</select>{actions}{showMetrics && metrics && <span className="pdf-debug-metrics" aria-label={DEBUG_STRINGS[currentAppLanguage()].metricsLabel} title={`Prepared ${metrics.warmPages} / ${metrics.documentPages} pages${metrics.warmFailedPages ? ` · ${metrics.warmFailedPages} unavailable` : ""}`}>{metrics.liveCanvases} canvases</span>}</div><div className="pdf-toolbar-center">{centerActions}</div><div className="pdf-toolbar-end">{endActions}</div></div>;

  return <div className="pdf-viewer" ref={hostRef} data-writing={writing || undefined} data-finger-draw={writing && coverInk?.ready && penPreferences.fingerDraw || undefined} data-pdf-inverted={displayPreferences.invert || undefined} style={{ "--pdf-loading-label": JSON.stringify(S.loadingPage), "--pdf-display-filter": pdfDisplayFilterCss(displayPreferences) } as React.CSSProperties}>
    {controls}
    {feedback && feedback.unitId === selectedUnitId && createPortal(
      feedback.kind === "grade" ? <GradeReview row={gradeRows?.find(row => row.unitId === feedback.unitId)} revision={feedback.revision} language={currentAppLanguage()} />
        : currentSaved?.revision === feedback.revision && <div className="answer-saved" data-testid="saved-answer-review"><strong>{voice.saved}</strong>{currentSaved.imageBase64 ? <img data-testid="saved-answer-image" src={`data:image/png;base64,${currentSaved.imageBase64}`} alt={currentAppLanguage() === "ms" ? "Tulisan tangan anda" : "Your handwriting"} /> : <p data-testid="saved-answer-text">{currentSaved.text}</p>}</div>,
      feedback.host,
    )}
    <div className="pdf-scroll-frame">
      <div className="pdf-scroll" ref={scrollRef} id={scrollId} onScroll={onScroll} role="document" aria-label={label} aria-busy={!pages.length && !documentFailed}>
        <div className="pdf-page-stack" />
        {!pages.length && !documentFailed && <div className="pdf-loading-document" role="status">{S.loadingDocument}</div>}
      </div>
      <PdfScrollRail scrollRef={scrollRef} active={writing} label={currentAppLanguage() === "ms" ? "Skrol kertas" : "Scroll paper"}
        onInteract={() => controllerRef.current?.cancelReveal()} />
    </div>
    {Object.entries(errors).map(([page, message]) => <div className="pdf-error-summary" key={page}>Page {page}: {message} <button type="button" onClick={() => { setErrors((previous) => { const next = { ...previous }; delete next[Number(page)]; return next; }); controllerRef.current?.retry(Number(page)); }}>{S.retryPage(Number(page))}</button></div>)}
    <span className="sr-only">Scale {scale.toFixed(3)}; cancelled renders {cancellationCount}</span>
  </div>;
});
