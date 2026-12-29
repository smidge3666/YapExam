import { choiceLayoutStyle } from "./choice-layout.js";
import { playSound } from "./sound-effects.js";
import { boundaryFeedback } from "./study-feedback.js";
import { createRef, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { useQuestionRepair } from "./question-repair.js";
import { useSchemeRepair } from "./scheme-selection.js";
import type { PdfSlot, PdfViewerErrorKind, SessionSummary } from "@shared/types.js";
import { questionPdfUrl, schemePdfUrl } from "@shared/pdf-viewer.js";
import type { PdfReadingPosition, PdfViewerHandle, ViewerOverlayInput } from "./PdfViewer.js";
import type { SchemeSelectionProps } from "./scheme-selection.js";
import { PdfViewer } from "./PdfViewer.js";
import { currentPdfViewerLanguage, PDF_VIEWER_STRINGS } from "./pdf-viewer-strings.js";
import { readStoredNumber, STORAGE_KEYS, writeStored } from "../storage.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import "./pdf-viewer.css";
import { animationDuration, useAnimationSpeed } from "./animation-speed.js";
import type { HandwritingController } from "./handwriting.js";
import { COVER_UNIT_ID, type CoverInkController } from "./cover-ink.js";
import { AnswerSheet } from "./AnswerSheet.js";
import { AnswerPreferencesContext } from "./AnswerPreferences.js";
import { drawingAction, drawingShortcutBlocked, paperOverlayOpen } from "./drawing-shortcuts.js";
import { MIN_PEN_SIZE, MAX_PEN_SIZE } from "./pen-preferences.js";
import { MobileWritingControls } from "./MobileWritingControls.js";
import { boxesByPage, overlayHiddenReason, reviewRegionRepairable, structureAllowsUnits } from "../pdf/overlay-evidence.js";
import { adjacentQuestion, consumeQuestionShortcut, questionKeyLabel, questionRevealTopOffset, questionTargets, resolveQuestionReveal, type QuestionTarget } from "./question-navigation.js";
import { structuredGradingNeedsReview } from "./mark-display.js";
import { SidebarIcon } from "./WindowChrome.js";
import { ArrowDownIcon, ArrowUpIcon } from "./icons.js";
import { bindInteractiveSwipe, shouldCommitSwipe } from "./useInteractiveSwipe.js";
import { bindMobilePanelSwipe } from "./mobile-panel-swipe.js";
import { isMobile, isMobileDrawer, isMobileAppActive } from "../mobile-lifecycle.js";

/** Persisted scheme-panel width; user preference, not session data. */
const emptySubscribe = () => () => {};
const emptySnapshot = () => 0;
const SCHEME_WIDTH_KEY = STORAGE_KEYS.schemePaneWidth;
const SCHEME_DEFAULT_WIDTH = 420;
const SCHEME_MIN_WIDTH = 280;
const QUESTION_VISIBLE_EDGE = 120;

function storedSchemeWidth(): number {
  return readStoredNumber(SCHEME_WIDTH_KEY, SCHEME_DEFAULT_WIDTH, SCHEME_MIN_WIDTH, 4000);
}

export function focusAnswerOnEnter(event: KeyboardEvent, composer: HTMLElement | null): boolean {
  if (event.key !== "Enter" || event.defaultPrevented || paperOverlayOpen() || isMobile() || event.isComposing || event.repeat ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  if (event.target !== document.body && !(event.target instanceof Element && event.target.matches(".question-pane .pdf-scroll"))) return false;
  const editor = composer?.querySelector<HTMLTextAreaElement>(".answer-editor textarea:not([readonly])");
  if (!editor) return false;
  event.preventDefault();
  editor.focus({ preventScroll: true });
  return true;
}

/** Bind one pointer drag; the caller cancels it when unmounting. */
export function bindPanelResize(host: Pick<HTMLElement, "getBoundingClientRect">, pointerId: number, initialWidth: number, sheet: boolean, setWidth: (width: number) => void, onEnd: () => void): () => void {
  const previousCursor = document.body.style.cursor;
  const previousSelection = document.body.style.userSelect;
  document.body.style.cursor = "col-resize";
  document.body.style.userSelect = "none";
  let latest = initialWidth;
  let ended = false;
  const move = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    const bounds = host.getBoundingClientRect();
    const max = Math.max(0, sheet ? bounds.width * .55 : bounds.width - QUESTION_VISIBLE_EDGE);
    const min = Math.min(SCHEME_MIN_WIDTH, max);
    latest = Math.round(Math.min(max, Math.max(min, bounds.right - event.clientX)));
    setWidth(latest);
  };
  const end = () => {
    if (ended) return;
    ended = true;
    document.body.style.cursor = previousCursor;
    document.body.style.userSelect = previousSelection;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", finish);
    window.removeEventListener("pointercancel", finish);
    writeStored(SCHEME_WIDTH_KEY, String(latest));
    onEnd();
  };
  const finish = (event: PointerEvent) => { if (event.pointerId === pointerId) end(); };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", finish);
  window.addEventListener("pointercancel", finish);
  return end;
}

/**
 * Centre question viewer plus an optional, lazily mounted scheme viewer.
 * The two viewers are independent instances and can be scrolled separately.
 */
export function QuestionPaper({ subjectId, session, activePanel, sheetLocked = false, schemeSelected = false, onPanelChange, controls, panelNavigation, floatingTools, onPluginPage, narrowMobile = typeof window !== "undefined" && isMobileDrawer(), suspendedSlot, onError, headerEnd, composer, overlay, handwriting, coverInk, onRepairChanged, repairBlocked = false, onPageCount, unitReveal, navigation, backgroundPaused = false, practiceSelection, audioOrb, mobileSidebarToggle }: { subjectId: string; session: SessionSummary; activePanel: "controls" | "scheme" | "sheet" | null; sheetLocked?: boolean; schemeSelected?: boolean; onPanelChange: (panel: "controls" | "scheme" | "sheet" | null) => void; controls: React.ReactNode; panelNavigation?: React.ReactNode; floatingTools?: React.ReactNode; onPluginPage?: (slot: PdfSlot, page: number) => void; narrowMobile?: boolean; suspendedSlot?: PdfSlot | null; onError: (kind: PdfViewerErrorKind, message: string, page?: number) => void; headerEnd?: React.ReactNode; composer?: (advance: () => void) => React.ReactNode; overlay?: ViewerOverlayInput; handwriting?: HandwritingController; coverInk?: CoverInkController; onRepairChanged?: () => Promise<void>; repairBlocked?: boolean; onPageCount?: (slot: PdfSlot, count: number) => void; unitReveal?: { runId: string; unitId: string } | null; navigation?: { slot: PdfSlot; page: number; revision: number } | null; backgroundPaused?: boolean; practiceSelection?: SchemeSelectionProps; mobileSidebarToggle?: React.ReactNode; audioOrb?: (navigate: (direction: "previous" | "next") => string | null) => React.ReactNode }) {
  const animationSpeed = useAnimationSpeed();
  const mobile = typeof document !== "undefined" && document.documentElement?.dataset.mobile === "true";
  const [paperMenuOpen, setPaperMenuOpen] = useState(false);
  const paperMenuTrigger = useRef<HTMLButtonElement>(null);
  const paperMenu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!paperMenuOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!paperMenu.current?.contains(target) && !paperMenuTrigger.current?.contains(target)) setPaperMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setPaperMenuOpen(false);
        paperMenuTrigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [paperMenuOpen]);
  const [sheetPeek, setSheetPeek] = useState(false);
  useLayoutEffect(() => {
    if (activePanel !== "sheet") setSheetPeek(false);
  }, [activePanel]);
  const coverDrawing = coverInk?.drawing;
  useSyncExternalStore(coverDrawing?.subscribe ?? emptySubscribe, coverDrawing?.getSnapshot ?? emptySnapshot, coverDrawing?.getSnapshot ?? emptySnapshot);
  useSyncExternalStore(coverInk?.subscribe ?? emptySubscribe, coverInk?.getSnapshot ?? emptySnapshot, coverInk?.getSnapshot ?? emptySnapshot);
  useSyncExternalStore(handwriting?.subscribe ?? emptySubscribe, handwriting?.getSnapshot ?? emptySnapshot, handwriting?.getSnapshot ?? emptySnapshot);
  const [currentPage, setCurrentPage] = useState(1);
  const [questionPageCount, setQuestionPageCount] = useState<{ hash: string | undefined; count: number }>({ hash: undefined, count: 0 });
  useLayoutEffect(() => { void coverInk?.load(); return () => coverDrawing?.setEnabled(false); }, [coverInk, coverDrawing]);
  useLayoutEffect(() => {
    if (handwriting && coverDrawing) { handwriting.setEnabled(coverDrawing.enabled); handwriting.setTool(coverDrawing.tool); }
  }, [handwriting, coverDrawing]);
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];
  const questionRef = useRef<PdfViewerHandle>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const questionPaneRef = useRef<HTMLDivElement>(null);
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const writingToolbarRef = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(false);
  const pendingReveal = useRef<{ runId: string | null; sourceHash: string | undefined; unitId: string } | null>(null);
  const resizeCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => resizeCleanup.current?.(), []);
  const [schemeRetained, setSchemeRetained] = useState(false);
  const repairWasClosed = useRef(false);
  const [repairTarget, setRepairTarget] = useState<{ runId: string; unitId: string; revision: number } | null>(null);
  const [schemeWidth, setSchemeWidth] = useState<number>(storedSchemeWidth);
  const [resizingPanel, setResizingPanel] = useState(false);
  const hasQuestion = Boolean(session.questionPdf) && suspendedSlot !== "question";
  const hasScheme = Boolean(session.schemePdf) && suspendedSlot !== "scheme";
  const schemePosition = useMemo(() => createRef<PdfReadingPosition>(),
    [subjectId, session.id, session.schemePdf?.sha256, hasScheme]);
  const hasComposer = !!composer;
  const repairUnit = suspendedSlot !== "scheme" && repairTarget?.runId === overlay?.runId
    ? overlay?.units.find(unit => unit.unitId === repairTarget?.unitId && unit.runId === repairTarget?.runId) : undefined;
  const hasSchemePane = hasScheme || !!repairUnit;
  const schemeOpen = activePanel === "scheme" && hasSchemePane;
  const schemeClose = !narrowMobile && <button type="button" className="secondary-button paper-scheme-close" aria-label={S.closeScheme} title={S.closeScheme} onClick={() => onPanelChange("controls")}>×</button>;
  // Keep the outgoing reader for one short compositor transition only. Slot
  // removal bypasses this retention, so reader teardown barriers are unchanged.
  useLayoutEffect(() => {
    if (!hasSchemePane) {
      if (activePanel === "scheme") onPanelChange(null);
      repairWasClosed.current = false;
      setSchemeRetained(false);
      setRepairTarget(null);
      return;
    }
    if (schemeOpen) {
      if (repairWasClosed.current) {
        repairWasClosed.current = false;
        setRepairTarget(null);
      }
      setSchemeRetained(true);
      return;
    }
    repairWasClosed.current = !!repairTarget;
    if (!schemeRetained) return;
    const release = () => {
      setSchemeRetained(false);
      setRepairTarget(null);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      release();
      return;
    }
    const timer = window.setTimeout(release, animationDuration(280, animationSpeed));
    return () => window.clearTimeout(timer);
  }, [activePanel, onPanelChange, schemeOpen, hasSchemePane, schemeRetained, repairTarget, animationSpeed]);
  const questionRepairAllowed = !!overlay?.runId && (overlay.status === "complete" || overlay.status === "complete_with_failures" || !!overlay.structure && overlay.structure.state === "interrupted" && overlay.status === "stopped") && (!overlay.structure || structureAllowsUnits(overlay.structure) || overlay.structure.state === "interrupted") && !repairBlocked && !practiceSelection && !!onRepairChanged;
  const questionRepair = useQuestionRepair({ runId: overlay?.runId ?? null, subjectId, sessionId: session.id, sourceHash: session.questionPdf?.sha256, blocked: !questionRepairAllowed, onChanged: onRepairChanged });
  const reviewRepairAllowed = questionRepairAllowed && overlay?.structure?.reviewRegions.some(region => region.slot === "question" && reviewRegionRepairable(overlay.structure, region, overlay.units));
  const selectingByStroke = useRef(false);
  const [autoSelect, setAutoSelect] = useState(true);
  const [manualUnit, setManualUnit] = useState<string | null>(null);
  const questionOverlay: ViewerOverlayInput | undefined = overlay && {
    ...overlay,
    onSelect: !autoSelect && overlay.onSelect ? (id, accept) => {
      setManualUnit(id);
      overlay.onSelect?.(id, accept);
    } : overlay.onSelect,
    onDrawSelect: unitId => {
      selectingByStroke.current = true;
      try { return overlay.onDrawSelect?.(unitId) ?? false; }
      finally { selectingByStroke.current = false; }
    },
    onReviewRepair: reviewRepairAllowed ? fragmentId => {
      const region = overlay.structure?.reviewRegions.find(item => item.fragmentId === fragmentId && item.slot === "question");
      if (!region || !reviewRegionRepairable(overlay.structure, region, overlay.units)) return;
      const candidate = region.candidateUnitIds.length === 1 && overlay.units.some(unit => unit.runId === overlay.runId && unit.unitId === region.candidateUnitIds[0]) ? region.candidateUnitIds[0]! : null;
      setRepairTarget(null); onPanelChange(null); questionRepair.start(candidate);
    } : undefined,
    onQuestionRepair: questionRepairAllowed ? unitId => { setRepairTarget(null); onPanelChange(null); questionRepair.start(unitId); } : undefined,
    onQuestionRestore: questionRepairAllowed ? unitId => void questionRepair.restore(unitId) : undefined,
    onSchemeRepair: suspendedSlot !== "scheme" && onRepairChanged && (questionRepairAllowed || !overlay.structure) ? unitId => {
      if (!overlay.runId || !overlay.units.some(unit => unit.unitId === unitId && unit.runId === overlay.runId)) return;
      questionRepair.cancel();
      repairWasClosed.current = false;
      setRepairTarget(previous => ({ unitId, runId: overlay.runId!, revision: (previous?.revision ?? 0) + 1 }));
      onPanelChange("scheme");
    } : undefined,
  };
  const selected = questionOverlay?.units.find(u => u.runId === questionOverlay.runId && u.unitId === questionOverlay.selectedUnitId);
  // A pen-down selection on a mixed paper must keep the paper binding alive.
  const drawing = !!(coverDrawing?.enabled ?? handwriting?.enabled);
  const drawingMixed = drawing && overlay?.units.some(unit => !unit.choice);
  const mobileChoice = mobile && !drawingMixed && !selected?.structureReview && (selected ? !!selected.choice :
    session.paperType === "objective" || !!overlay?.units.length && overlay.units.every(unit => unit.choice));
  const writingEnabled = !mobileChoice && drawing && hasQuestion && !practiceSelection && !questionRepair.active;
  // Leave scrollable room below the final page so the floating bottom bar and
  // composer cannot permanently cover a question at the bottom of the document.
  useLayoutEffect(() => {
    const pane = questionPaneRef.current;
    const dock = mobile ? bottomBarRef.current : composerRef.current ?? bottomBarRef.current;
    if (!pane) return;
    if (!dock) { pane.style.removeProperty("--composer-clearance"); return; }
    const update = () => {
      let clearance = Math.ceil(dock.getBoundingClientRect().height + 28);
      // A shorter composer must not clamp the last page's scroll position under the pen.
      const previous = parseFloat(pane.style.getPropertyValue("--composer-clearance")) || 0;
      if (writingEnabled && clearance < previous) {
        const scroll = pane.querySelector(".pdf-scroll");
        if (scroll) {
          const remaining = Math.max(0, scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop);
          clearance = Math.max(clearance, previous - Math.floor(remaining));
        }
      }
      pane.style.setProperty("--composer-clearance", `${clearance}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    // Keep the previous padding until the replacement dock has been measured.
    // Even a single layout read with fallback padding can permanently clamp scrollTop.
    return () => observer.disconnect();
  }, [hasComposer, overlay?.selectedUnitId, questionRepair.active, hasQuestion, mobile, writingEnabled]);

  /** Drag the scheme panel's left edge; the width persists across sessions. */
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const host = hostRef.current;
    if (!host) return;
    resizeCleanup.current?.();
    setResizingPanel(true);
    resizeCleanup.current = bindPanelResize(host, event.pointerId, schemeWidth, activePanel === "sheet", setSchemeWidth, () => {
      resizeCleanup.current = null;
      setResizingPanel(false);
    });
  };

  const writingUnit = !sheetLocked && selected && !selected.choice && !selected.structureReview && structureAllowsUnits(questionOverlay?.structure) && selected.fragments.some(fragment => /^q:\d+$/.test(fragment.pageKey)) && questionOverlay?.status !== "stale" ? selected.unitId : null;
  const { drawingShortcuts, questionShortcuts, penPreferences, updatePen, choiceLayout } = useContext(AnswerPreferencesContext);
  const overlayPages = useMemo(() => overlay ? boxesByPage(overlay.units, {
    runId: overlay.runId, structure: overlay.structure,
    hidden: overlayHiddenReason({ slot: "question", status: overlay.status, hasRun: !!overlay.runId }),
  }) : new Map<number, readonly import("../pdf/overlay-evidence.js").OverlayBox[]>(), [overlay?.units, overlay?.runId, overlay?.structure, overlay?.status]);
  const hasOverlay = !!overlay;
  const targets = useMemo(() => hasOverlay ? questionTargets(overlayPages) : [], [hasOverlay, overlayPages]);
  const navigationEnabled = hasQuestion && !!overlay?.onSelect && !practiceSelection && !questionRepair.active && !repairTarget;
  const sheetOpen = activePanel === "sheet" && writingEnabled && !!writingUnit;
  const targetDrawing = sheetOpen ? handwriting : coverDrawing;
  const targetUnit = sheetOpen ? writingUnit : COVER_UNIT_ID;
  const canClear = sheetOpen ? !!writingUnit && !!handwriting?.draftStrokes(writingUnit).length : !!coverDrawing?.draftStrokes(COVER_UNIT_ID).some(s => s.fragment.pageNumber === currentPage);
  const clear = () => {
    if (sheetOpen && writingUnit) handwriting?.clear(writingUnit);
    else coverInk?.clearPage(currentPage);
  };
  const setTool = (tool: "pen" | "eraser") => { coverDrawing?.setTool(tool); handwriting?.setTool(tool); };
  const previous = navigationEnabled ? adjacentQuestion(targets, overlay?.selectedUnitId, "previous") : undefined;
  const next = navigationEnabled ? adjacentQuestion(targets, overlay?.selectedUnitId, "next") : undefined;
  const questionPosition = targets.findIndex(target => target.unitId === selected?.unitId) + 1;
  const orbSelection = useRef(overlay?.selectedUnitId);
  useLayoutEffect(() => { orbSelection.current = overlay?.selectedUnitId; }, [overlay?.selectedUnitId, overlay?.runId]);
  const focusAfterSend = useRef<string | null>(null);
  useLayoutEffect(() => {
    const target = focusAfterSend.current;
    focusAfterSend.current = null;
    if (target && target === selected?.unitId && !selected.choice && !selected.structureReview &&
        document.activeElement === document.body && !paperOverlayOpen()) {
      composerRef.current?.querySelector<HTMLTextAreaElement>(".answer-editor textarea")?.focus({ preventScroll: true });
    }
  }, [selected?.unitId, overlay?.runId]);
  const selectTarget = (target: QuestionTarget | undefined, direction: "previous" | "next", focusEditor = false) => {
    if (!target) {
      boundaryFeedback(targets.length);
      return false;
    }
    let accepted = false;
    overlay?.onSelect?.(target.unitId, () => {
      accepted = true;
      focusAfterSend.current = focusEditor ? target.unitId : null;
      playSound(direction === "next" ? "stepNext" : "stepPrev");
      orbSelection.current = target.unitId;
      pendingReveal.current = { runId: overlay.runId, sourceHash: session.questionPdf?.sha256, unitId: target.unitId };
    });
    return accepted;
  };
  const navigateOrb = (direction: "previous" | "next") => {
    if (!navigationEnabled || !targets.length) return null;
    const target = adjacentQuestion(targets, orbSelection.current, direction);
    if (!target) {
      boundaryFeedback(targets.length);
      return null;
    }
    let accepted = false;
    // Pointer moves can arrive before an ordinary continuous-event update commits.
    // Publish the accepted unit now so the next scrub sees the current selection.
    flushSync(() => { accepted = selectTarget(target, direction); });
    if (!accepted) return null;
    return overlay?.units.find(unit => unit.unitId === target.unitId)?.printedUnitId ?? target.unitId;
  };
  const writingTopOffset = () => {
    const toolbar = writingToolbarRef.current;
    const scroll = questionPaneRef.current?.querySelector(".pdf-scroll");
    return toolbar && scroll ? 16 + Math.max(0, toolbar.getBoundingClientRect().bottom - scroll.getBoundingClientRect().top) : 16;
  };
  const revealTopOffset = () => {
    const scroll = questionPaneRef.current?.querySelector(".pdf-scroll");
    if (mobile && selected?.choice && !writingEnabled) return writingTopOffset();
    return questionRevealTopOffset(scroll?.clientHeight ?? 0, writingTopOffset());
  };
  // Add scroll range above page one without moving the paper under the pen.
  useLayoutEffect(() => {
    const toolbar = writingToolbarRef.current;
    const scroll = questionPaneRef.current?.querySelector<HTMLElement>(".pdf-scroll");
    if (!scroll) return;
    const frame = scroll.parentElement!;
    let clearance = parseFloat(frame.style.getPropertyValue("--writing-clearance")) || 0;
    const setClearance = (height: number) => {
      const position = scroll.scrollTop - clearance;
      // Keep any already visible space until the reader scrolls past it.
      const next = Math.max(height, -position);
      if (next === clearance) return;
      clearance = next;
      if (next) frame.style.setProperty("--writing-clearance", `${next}px`);
      else frame.style.removeProperty("--writing-clearance");
      scroll.scrollTop = position + next;
    };
    if (!writingEnabled || !toolbar) {
      setClearance(0);
      if (!clearance) return;
      const release = () => {
        if (scroll.scrollTop < clearance) return;
        setClearance(0);
        scroll.removeEventListener("scrollend", release);
      };
      scroll.addEventListener("scrollend", release);
      return () => scroll.removeEventListener("scrollend", release);
    }
    const host = hostRef.current;
    const update = () => {
      setClearance(Math.ceil(writingTopOffset()));
      if (mobile) host?.style.setProperty("--mobile-writing-toolbar-height", `${Math.ceil(toolbar.getBoundingClientRect().height + 8)}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(toolbar);
    observer.observe(scroll);
    return () => { observer.disconnect(); host?.style.removeProperty("--mobile-writing-toolbar-height"); };
  }, [writingEnabled, session.questionPdf?.sha256, mobile]);

  useLayoutEffect(() => {
    if (unitReveal) pendingReveal.current = { ...unitReveal, sourceHash: session.questionPdf?.sha256 };
  }, [unitReveal]);
  useLayoutEffect(() => {
    // Stroke-start selection must never move the page under the pen.
    if (!navigationEnabled || !selected || selectingByStroke.current) {
      questionRef.current?.cancelReveal();
      return;
    }
    if (focus) pendingReveal.current = { runId: selected.runId, unitId: selected.unitId, sourceHash: session.questionPdf?.sha256 };
    else questionRef.current?.cancelReveal();
  }, [focus, navigationEnabled, selected?.runId, selected?.unitId, session.questionPdf?.sha256]);
  // The accepted selection mounts or replaces the composer. Reveal only after its
  // clearance has been applied above and the floating writing toolbar is laid out.
  useLayoutEffect(() => {
    const pending = pendingReveal.current;
    if (!pending) return;
    if (!navigationEnabled || pending.runId !== overlay?.runId || pending.sourceHash !== session.questionPdf?.sha256 ||
        pending.unitId !== overlay?.selectedUnitId) {
      pendingReveal.current = null;
      return;
    }
    const target = targets.find(item => item.unitId === pending.unitId);
    // Page geometry may still be loading; onPageCount re-renders this paper
    // when measurement finishes. Keep the request only while its selection is current.
    const reveal = target ? resolveQuestionReveal(target, overlayPages) : null;
    const duration = animationDuration(260, animationSpeed);
    const stack = questionPaneRef.current?.querySelector(".pdf-page-stack");
    const bottomOffset = () => stack ? parseFloat(getComputedStyle(stack).paddingBottom) || 0 : 0;
    const revealed = reveal && questionRef.current?.scrollToPage(
      reveal.page,
      reveal.top,
      reveal.useWritingTopOffset ? writingTopOffset() : revealTopOffset(),
      duration,
      {
        focus,
        measureInsets: () => reveal.useWritingTopOffset
          ? { top: writingTopOffset(), bottom: bottomOffset() }
          : { top: revealTopOffset() },
        bottom: reveal.bottom,
        endPage: reveal.endPage,
        endBottom: reveal.endBottom,
        bottomOffset: reveal.useWritingTopOffset ? bottomOffset() : undefined,
        left: reveal.left,
        right: reveal.right,
        overflow: reveal.overflow,
        align: reveal.align,
      },
    );
    if (!target || revealed) pendingReveal.current = null;
  });
  useEffect(() => {
    if (!navigationEnabled) return;
    const keydown = (event: KeyboardEvent) => {
      const host = hostRef.current;
      if (!event.isTrusted || !host || drawingShortcutBlocked(event, host)) return;
      if (focusAnswerOnEnter(event, composerRef.current)) return;
      const action = consumeQuestionShortcut(event, questionShortcuts);
      if (!action) return;
      const target = action === "previous" ? previous : next;
      if (!event.repeat) selectTarget(target, action);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [navigationEnabled, previous, next, questionShortcuts, overlay?.onSelect]);
  useLayoutEffect(() => { handwriting?.setPenPreferences(penPreferences); coverDrawing?.setPenPreferences(penPreferences); }, [handwriting, coverDrawing, penPreferences]);
  const panelOpen = activePanel === "controls" || schemeOpen;
  const swipeActive = mobileChoice && autoSelect && navigationEnabled && targets.length > 0 && !suspendedSlot &&
    !(narrowMobile && panelOpen) && !paperMenuOpen;
  const step = useRef(navigateOrb);
  useLayoutEffect(() => { step.current = navigateOrb; });
  useLayoutEffect(() => {
    const scroll = questionPaneRef.current?.querySelector<HTMLElement>(".pdf-scroll");
    if (!scroll) return;
    if (!autoSelect && manualUnit) {
      const clearSelection = () => setManualUnit(null);
      scroll.addEventListener("touchmove", clearSelection, { passive: true });
      return () => scroll.removeEventListener("touchmove", clearSelection);
    }
    if (!swipeActive) return;
    return bindInteractiveSwipe(scroll, {
      axis: "y",
      followDetachedTarget: true,
      enabled: () => isMobileAppActive() && !paperOverlayOpen() && !scroll.closest("[inert]"),
      allow: target => !target.closest("button:not(.pdf-overlay-box), [data-gesture-exclude], input, textarea"),
      start: () => true,
      move: () => {},
      end: ({ cancelled, offset, velocity }) => {
        if (!cancelled && Math.abs(offset) >= 20 && shouldCommitSwipe(offset, velocity, 48)) {
          const advance = choiceLayout.invertSwipe ? offset > 0 : offset < 0;
          step.current(advance ? "next" : "previous");
        }
      },
    });
  }, [swipeActive, choiceLayout.invertSwipe, autoSelect, manualUnit, overlay?.runId, session.questionPdf?.sha256]);
  const panelToggle = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(panelOpen);
  useLayoutEffect(() => {
    if (narrowMobile && wasOpen.current && !panelOpen && activePanel === null && !questionRepair.active) {
      panelToggle.current?.focus({ preventScroll: true });
    }
    wasOpen.current = panelOpen;
  }, [narrowMobile, panelOpen, activePanel, questionRepair.active]);
  const reopenPanel = () => onPanelChange(hasScheme && schemeSelected ? "scheme" : "controls");
  const panelSwipe = useRef({ available: false, panelOpen, onPanelChange, reopenPanel, animationSpeed });
  useLayoutEffect(() => {
    panelSwipe.current = {
      available: !sheetOpen && !writingEnabled && !questionRepair.active && !repairTarget && !practiceSelection && !suspendedSlot && !paperMenuOpen,
      panelOpen, onPanelChange, reopenPanel, animationSpeed,
    };
  });
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!narrowMobile || !host) return;
    return bindMobilePanelSwipe(host, {
      available: () => isMobileDrawer() && isMobileAppActive() && panelSwipe.current.available,
      open: () => panelSwipe.current.panelOpen,
      commit: open => open ? panelSwipe.current.reopenPanel() : panelSwipe.current.onPanelChange(null),
      settleMs: () => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : animationDuration(280, panelSwipe.current.animationSpeed),
    });
  }, [narrowMobile]);
  useLayoutEffect(() => {
    if (activePanel === "sheet" && !sheetOpen) onPanelChange(null);
  }, [activePanel, sheetOpen, onPanelChange]);
  useEffect(() => {
    if (!writingEnabled) return;
    const keydown = (event: KeyboardEvent) => {
      const host = hostRef.current;
      if (!event.isTrusted || !host || drawingShortcutBlocked(event, host)) return;
      const action = drawingAction(event, drawingShortcuts);
      if (!action || action === "undo" && (!targetUnit || !targetDrawing?.canUndo(targetUnit))) return;
      event.preventDefault();
      if (event.repeat) return;
      if (action === "undo") { if (targetUnit) targetDrawing?.undo(targetUnit); }
      else setTool(action);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [writingEnabled, targetUnit, targetDrawing, handwriting, coverDrawing, drawingShortcuts]);
  const ms = currentAppLanguage() === "ms";
  const clearPageLabel = sheetOpen ? undefined : ms ? `Padam halaman ${currentPage}` : `Clear page ${currentPage}`;
  const stimulusPages = [...new Set([...(selected?.stimulusSources?.filter(s => /^q:\d+$/.test(s.pageKey)).map(s => Number(s.pageKey.slice(2))) ?? []), ...(selected?.manualQuestion?.stimulusRegions.map(r => r.pageNumber) ?? [])])];
  const figurePages = [...new Set(selected?.figureSources?.filter(s => s.slot === "question").map(s => s.pageNumber) ?? [])];
  const questionPages = [...new Set(selected?.manualQuestion
    ? selected.manualQuestion.regions.map(r => r.pageNumber)
    : selected?.fragments.filter(f => /^q:\d+$/.test(f.pageKey)).map(f => Number(f.pageKey.slice(2))) ?? [])];
  const answerPages = [...new Set(selected?.manualQuestion?.answerSpaceRegions !== undefined
    ? selected.manualQuestion.answerSpaceRegions.map(r => r.pageNumber)
    : selected?.answerSpaces?.filter(f => /^q:\d+$/.test(f.pageKey)).map(f => Number(f.pageKey.slice(2))) ?? [])];
  const detachedPages = answerPages.filter(n => !questionPages.includes(n));
  const drawAllowed = !mobileChoice && hasQuestion && !practiceSelection && !questionRepair.active && Boolean(handwriting || coverInk);
  const questionPagesLoaded = hasQuestion && questionPageCount.hash === session.questionPdf?.sha256 && questionPageCount.count > 0;
  const drawLabel = ms ? "Mod lukisan" : "Draw mode";
  const toggleWriting = () => { coverDrawing?.setEnabled(!writingEnabled); handwriting?.setEnabled(!writingEnabled); };
  const swipeLabel = ms ? "Leret untuk memilih soalan" : "Swipe to select questions";
  const swipeToggle = mobileChoice && navigationEnabled && targets.length > 0 && <button type="button" className="pdf-swipe-toggle"
    aria-label={swipeLabel} title={swipeLabel} aria-pressed={autoSelect}
    onClick={() => { setManualUnit(null); setAutoSelect(value => !value); }}>
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 6l4-4 4 4M8 18l4 4 4-4"/><rect x="4" y="9" width="16" height="6" rx="2"/>
    </svg>
  </button>;
  const drawToggle = drawAllowed && <button type="button" className="write-mode pdf-draw-toggle" aria-label={drawLabel} title={drawLabel} aria-pressed={writingEnabled} disabled={!questionPagesLoaded} onClick={toggleWriting}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="m16 3 5 5-12 12-6 1 1-6L16 3Z"/><path d="m13 6 5 5"/></svg></button>;
  const actions = navigationEnabled && targets.length > 0 ? <div className="pdf-question-navigation" role="group" aria-label={ms ? "Navigasi soalan" : "Question navigation"}>
    <button type="button" className="secondary-button pdf-nav-step" disabled={!previous} aria-keyshortcuts={mobile ? undefined : questionShortcuts.previous.length === 1 ? questionShortcuts.previous.toUpperCase() : questionShortcuts.previous} aria-label={ms ? "Soalan sebelumnya" : "Previous question"} title={(ms ? "Soalan sebelumnya" : "Previous question") + (mobile ? "" : ` (${questionKeyLabel(questionShortcuts.previous)})`)} onClick={() => selectTarget(previous, "previous")}><ArrowUpIcon size={13} /></button>
    <button type="button" className="secondary-button pdf-nav-step" disabled={!next} aria-keyshortcuts={mobile ? undefined : questionShortcuts.next.length === 1 ? questionShortcuts.next.toUpperCase() : questionShortcuts.next} aria-label={ms ? "Soalan seterusnya" : "Next question"} title={(ms ? "Soalan seterusnya" : "Next question") + (mobile ? "" : ` (${questionKeyLabel(questionShortcuts.next)})`)} onClick={() => selectTarget(next, "next")}><ArrowDownIcon size={13} /></button>
    <span className="pdf-question-position">{questionPosition || "–"}/{targets.length}</span>
  </div> : null;
  const contextActions = <>{selected && structuredGradingNeedsReview(selected) && !questionRepair.active && <ReviewUnitActions
    unit={selected} blocked={!questionRepairAllowed} language={ms ? "ms" : "en"}
    onFix={hasQuestion ? questionOverlay?.onQuestionRepair : undefined} onRestore={questionOverlay?.onQuestionRestore}
    onScheme={questionOverlay?.onSchemeRepair} onRemove={questionOverlay?.onRemoveQuestion} />}{stimulusPages.map(n => <button type="button" key={n} className="secondary-button"
    onClick={() => questionRef.current?.scrollToPage(n)}>{currentAppLanguage() === "ms" ? "Rangsangan" : "Stimulus"} · {n}</button>)}{figurePages.map(n => <button type="button" key={`figure:${n}`} className="secondary-button" onClick={() => questionRef.current?.scrollToPage(n)}>{ms ? "Rajah" : "Figure"} · {n}</button>)}{detachedPages.map(n => <button type="button" key={`answer:${n}`} className="secondary-button" onClick={() => questionRef.current?.scrollToPage(n)}>{ms ? "Ruang jawapan" : "Answer space"} · {n}</button>)}{detachedPages.length > 0 && questionPages.map(n => <button type="button" key={`question:${n}`} className="secondary-button" onClick={() => questionRef.current?.scrollToPage(n)}>{ms ? "Soalan" : "Question"} · {n}</button>)}</>;
  const showSelectQuestion = questionRepairAllowed && !questionRepair.active;
  const reselect = () => { setRepairTarget(null); onPanelChange(null); questionRepair.start(null); };
  const showPaperMenu = mobile && !questionRepair.active && !practiceSelection &&
    (showSelectQuestion || navigationEnabled && targets.length > 0 || stimulusPages.length > 0 || figurePages.length > 0 || detachedPages.length > 0 || !!selected && structuredGradingNeedsReview(selected));
  useLayoutEffect(() => { setPaperMenuOpen(false); }, [showPaperMenu, session.id]);
  const menuTrigger = showPaperMenu && <button type="button" ref={paperMenuTrigger} className="mobile-pdf-menu-toggle" aria-label={ms ? "Tindakan PDF" : "PDF actions"} aria-expanded={paperMenuOpen} onClick={() => setPaperMenuOpen(open => !open)}>⋮</button>;
  const centerActions = mobile && !practiceSelection ? null : contextActions;
  const toolbarActions = mobile ? null : actions;
  const closeLabel = ms ? "Tutup panel" : "Close paper controls";
  const showLabel = ms ? "Tunjukkan panel" : "Show paper controls";
  const endActions = mobile ? <>{headerEnd}{menuTrigger}{narrowMobile &&
    <button type="button" ref={panelToggle} className="window-control paper-controls-toggle" aria-label={panelOpen ? closeLabel : showLabel}
      aria-expanded={panelOpen} aria-controls="paper-controls" onClick={() => panelOpen ? onPanelChange(null) : reopenPanel()}>
      <SidebarIcon collapsed={!panelOpen} />
    </button>}</> : headerEnd;
  const showBottomBar = !questionRepair.active && (!mobile && showSelectQuestion || !!swipeToggle || drawAllowed || hasComposer);
  const address = { subjectId, sessionId: session.id };
  // Keep the outgoing page visible as the pane slides away. Tab changes are immediate.
  const renderScheme = hasSchemePane && (schemeOpen || (!panelOpen && schemeRetained));
  const showScheme = renderScheme || (narrowMobile && activePanel === null && schemeSelected && hasScheme);
  const scheme = hasSchemePane && (narrowMobile || schemeOpen || schemeRetained) && <div id="paper-scheme" className="pdf-pane scheme-pane" role="tabpanel"
      aria-labelledby="session-tab-scheme" hidden={!showScheme} data-open={schemeOpen} inert={!schemeOpen} aria-hidden={!schemeOpen}>
      {renderScheme && (repairUnit && repairTarget && onRepairChanged
        ? <SchemeRepairViewer key={JSON.stringify([repairUnit.runId, repairUnit.unitId, repairTarget.revision, session.schemePdf?.sha256])}
            subjectId={subjectId} session={session} unit={repairUnit} onError={onError}
            onChanged={onRepairChanged} onClose={() => onPanelChange(null)} endActions={schemeClose} mobileStartActions={mobile && !narrowMobile && schemeOpen ? mobileSidebarToggle : undefined} blocked={repairBlocked || !schemeOpen} onPageCount={count => onPageCount?.("scheme", count)} />
        : <PdfViewer key={`scheme:${session.schemePdf?.sha256}`} readingPosition={schemePosition} documentKey={`${subjectId}/${session.id}/scheme`} url={schemePdfUrl(address)} label={S.markingScheme} session={session} onError={onError} mobileStartActions={mobile && !narrowMobile && schemeOpen ? mobileSidebarToggle : undefined} backgroundPaused={backgroundPaused || !schemeOpen} onCurrentPage={page => onPluginPage?.("scheme", page)} onPageCount={count => onPageCount?.("scheme", count)} targetPage={navigation?.slot === "scheme" ? navigation.page : undefined} navigationRevision={navigation?.revision} endActions={schemeClose} />)}
    </div>;
  // The question viewer is mounted whenever the session claims a question PDF — including one that
  // is missing or corrupt on disk. That is deliberate: the viewer is what detects and reports the
  // failure (one toast and one log line per cause, contract §16), and a "no file in this slot"
  // placeholder in its place would swallow the failure the user most needs to see. The session
  // screen's own slot list states the file's presence; this pane states whether it can be opened.
  return <div className="question-paper" data-active-panel={activePanel ?? "none"} data-sheet-open={sheetOpen || undefined} data-sheet-peek={mobile && sheetPeek || undefined} data-resizing={resizingPanel || undefined} ref={hostRef} style={{ "--scheme-width": `${schemeWidth}px` } as React.CSSProperties}>
    <div className="pdf-pane question-pane" data-choice-mode={swipeActive ? "swipe" : mobileChoice ? "scroll" : undefined}
      style={mobileChoice ? choiceLayoutStyle(choiceLayout) : undefined}
      data-arc-left={mobileChoice && choiceLayout.left || undefined}
      data-choice-visible={mobileChoice && navigationEnabled && (autoSelect || manualUnit === selected?.unitId) || undefined} inert={narrowMobile && panelOpen} ref={questionPaneRef}>
      {hasQuestion ? <PdfViewer key={`question:${session.questionPdf?.sha256}`} ref={questionRef} focus={focus} onFocusChange={setFocus} documentKey={`${subjectId}/${session.id}/question`} url={questionPdfUrl(address)} label={S.questionPaper} session={session} onError={onError} backgroundPaused={backgroundPaused || !!repairTarget} mobileStartActions={mobile && (narrowMobile || !schemeOpen) ? mobileSidebarToggle : undefined} actions={toolbarActions} centerActions={centerActions} endActions={endActions} overlay={practiceSelection || questionRepair.active ? undefined : questionOverlay} handwriting={practiceSelection || questionRepair.active ? undefined : handwriting} coverInk={coverInk} drawingAllowed={!mobileChoice && !practiceSelection && !questionRepair.active} onCurrentPage={page => { setCurrentPage(page); onPluginPage?.("question", page); }} schemeSelection={practiceSelection ?? questionRepair.selection} onPageCount={count => { setQuestionPageCount({ hash: session.questionPdf?.sha256, count }); onPageCount?.("question", count); }} targetPage={navigation?.slot === "question" ? navigation.page : undefined} navigationRevision={navigation?.revision} />
        : <div className="pdf-toolbar" data-compact={mobile || undefined}>{mobile && (narrowMobile || !schemeOpen) && mobileSidebarToggle && <div className="pdf-mobile-sidebar">{mobileSidebarToggle}</div>}<div className="pdf-toolbar-start">{APP_STRINGS[currentAppLanguage()]["session.slot.empty"]}{toolbarActions}</div><div className="pdf-toolbar-center">{centerActions}</div><div className="pdf-toolbar-end">{endActions}</div></div>}
      {floatingTools}
      {showPaperMenu && paperMenuOpen && <div ref={paperMenu} className="mobile-pdf-menu" data-gesture-exclude role="group" aria-label={ms ? "Tindakan PDF" : "PDF actions"} onClick={event => {
        if ((event.target as HTMLElement).closest("button:not(:disabled)")) { setPaperMenuOpen(false); paperMenuTrigger.current?.focus(); }
      }}>
        {showSelectQuestion && <button type="button" onClick={reselect}>{ms ? "Pilih semula soalan" : "Reselect question"}</button>}
        {navigationEnabled && targets.length > 0 && <>
          <button type="button" disabled={!previous} onClick={() => selectTarget(previous, "previous")}>{ms ? "Soalan sebelumnya" : "Previous question"}</button>
          <button type="button" disabled={!next} onClick={() => selectTarget(next, "next")}>{ms ? "Soalan seterusnya" : "Next question"}</button>
        </>}
        {contextActions}
      </div>}
      {questionRepair.controls}
      {writingEnabled && <div className={mobile ? "pdf-writing-toolbar mobile-writing-toolbar" : "pdf-writing-toolbar"} ref={writingToolbarRef} role="toolbar" data-gesture-exclude={mobile || undefined} aria-label={ms ? "Alat tulisan tangan" : "Handwriting tools"}>
        {mobile ? <MobileWritingControls ms={ms} tool={(coverDrawing ?? handwriting)?.tool} canUndo={!!targetUnit && !!targetDrawing?.canUndo(targetUnit)} hasInk={canClear} clearPageLabel={clearPageLabel} sheetAvailable={!!writingUnit} sheetOpen={sheetOpen} preferences={penPreferences} setTool={setTool} undo={() => { if (targetUnit) targetDrawing?.undo(targetUnit); }} clear={clear} updatePen={updatePen} toggleSheet={() => { onPanelChange(sheetOpen ? null : "sheet"); }} /> : <>
        <button type="button" className="secondary-button" title={`Pen (${drawingShortcuts.pen.toUpperCase()})`} aria-keyshortcuts={drawingShortcuts.pen.toUpperCase()} aria-pressed={(coverDrawing ?? handwriting)?.tool === "pen"} onClick={() => setTool("pen")}>Pen</button>
        <button type="button" className="secondary-button" title={`${ms ? "Pemadam" : "Eraser"} (${drawingShortcuts.eraser.toUpperCase()})`} aria-keyshortcuts={drawingShortcuts.eraser.toUpperCase()} aria-pressed={(coverDrawing ?? handwriting)?.tool === "eraser"} onClick={() => setTool("eraser")}>{ms ? "Pemadam" : "Eraser"}</button>
        <button type="button" className="secondary-button" title={`${ms ? "Buat asal" : "Undo"} (Ctrl+Z)`} aria-keyshortcuts="Control+Z" disabled={!targetUnit || !targetDrawing?.canUndo(targetUnit)} onClick={() => targetUnit && targetDrawing?.undo(targetUnit)}>{ms ? "Buat asal" : "Undo"}</button>
        <button type="button" className="secondary-button" aria-label={clearPageLabel} title={clearPageLabel} disabled={!canClear} onClick={clear}>{ms ? "Padam" : "Clear"}</button>
        <label className="pdf-pen-size" title={ms ? "Saiz pen" : "Pen size"}>
          <span>{ms ? "Saiz" : "Size"}</span>
          <input type="range" min={MIN_PEN_SIZE} max={MAX_PEN_SIZE} step={0.5} value={penPreferences.size} aria-label={ms ? "Saiz pen" : "Pen size"} onChange={event => updatePen({ size: Number(event.target.value) })} />
          <output>{penPreferences.size}</output>
        </label>
        <label className="pdf-pen-color" title={ms ? "Warna pen" : "Pen color"}>
          <input type="color" value={penPreferences.color} aria-label={ms ? "Warna pen" : "Pen color"} onChange={event => updatePen({ color: event.target.value })} />
        </label>
        <button type="button" className="secondary-button" disabled={!writingUnit} aria-pressed={sheetOpen} onClick={() => { onPanelChange(sheetOpen ? null : "sheet"); }}>{ms ? "Helaian jawapan" : "Answer sheet"}</button></>}
      </div>}
      {showBottomBar && <div className="pdf-bottom-bar" ref={bottomBarRef}>
        <div className="pdf-bottom-left">
          {!mobile && showSelectQuestion && <button type="button" className="secondary-button pdf-select-question" onClick={reselect}>{ms ? "Pilih soalan" : "Select question"}</button>}
        </div>
        <div className="pdf-bottom-center">
          {!mobile && drawToggle}
          {composer && <div className="pdf-composer-island" ref={composerRef}>{composer(() => { if (next) selectTarget(next, "next", true); })}</div>}
          {mobile && (swipeToggle || drawToggle)}
        </div>
        <div className="pdf-bottom-right" aria-hidden="true" />
      </div>}
      {mobile && !mobileChoice && !selected?.choice && audioOrb?.(navigateOrb)}
    </div>
    {narrowMobile && panelOpen && <div className="paper-panel-backdrop" aria-hidden="true" onClick={() => onPanelChange(null)} />}
    <aside id="paper-controls" className="paper-overlay controls-pane" data-open={panelOpen} inert={!panelOpen} aria-hidden={!panelOpen}>
      {narrowMobile ? <div className="paper-panel-header">
        {panelNavigation}
        <button type="button" className="window-control paper-panel-close" aria-label={closeLabel} onClick={() => onPanelChange(null)}>×</button>
      </div> : <div className="scheme-resize-handle" role="separator" aria-orientation="vertical" aria-label={S.resizeControls} onPointerDown={startResize} />}
      {!narrowMobile && panelNavigation}
      <div className="session-side-panel controls-scroll" hidden={showScheme}>
        {controls}
      </div>
      {scheme}
    </aside>
    {sheetOpen && handwriting && writingUnit && <div className="pdf-pane answer-sheet-pane">
      <div className="scheme-resize-handle" role="separator" aria-orientation="vertical" aria-label={ms ? "Ubah saiz helaian jawapan" : "Resize answer sheet"} onPointerDown={startResize} />
      {mobile && <button type="button" className="secondary-button mobile-sheet-peek" aria-pressed={sheetPeek} onClick={() => setSheetPeek(value => !value)}>{sheetPeek ? (ms ? "Kembali ke helaian jawapan" : "Return to answer sheet") : (ms ? "Lihat soalan" : "Peek question")}</button>}
      <AnswerSheet key={writingUnit} unitId={writingUnit} label={selected?.printedUnitId ?? writingUnit} handwriting={handwriting} language={ms ? "ms" : "en"} onClose={() => onPanelChange(null)} />
    </div>}
  </div>;
}


/** Both quarantined identities and answerable units with incomplete grading evidence expose repair. */
export function ReviewUnitActions({unit, blocked, language, onFix, onRestore, onScheme, onRemove}: {
  unit: GradableUnit; blocked: boolean; language: "en" | "ms";
  onFix?: (id: string) => void; onRestore?: (id: string) => void;
  onScheme?: (id: string) => void; onRemove?: (id: string) => void;
}) {
  if (!structuredGradingNeedsReview(unit)) return null;
  const ms = language === "ms";
  return <span role="group" aria-label={ms ? "Tindakan semakan" : "Review actions"} className="pdf-review-actions">
    <span>{unit.printedUnitId ?? unit.unitId} · {ms ? "Perlu semakan" : "Needs review"}</span>
    {onFix && <button type="button" className="secondary-button" disabled={blocked} onClick={() => onFix(unit.unitId)}>{ms ? "Betulkan soalan" : "Fix question"}</button>}
    {unit.manualQuestion && onRestore && <button type="button" className="secondary-button" disabled={blocked} onClick={() => onRestore(unit.unitId)}>{unit.manualQuestion.originalUnitId ? (ms ? "Pulihkan soalan automatik" : "Restore automatic question") : (ms ? "Buang soalan manual" : "Remove manual question")}</button>}
    {onScheme && <button type="button" className="secondary-button" disabled={blocked} onClick={() => onScheme(unit.unitId)}>{ms ? "Edit skema pemarkahan" : "Edit marking scheme"}</button>}
    {!unit.manualQuestion && onRemove && <button type="button" className="secondary-button" disabled={blocked} onClick={() => onRemove(unit.unitId)}>{ms ? "Buang soalan" : "Remove question"}</button>}
  </span>;
}

function SchemeRepairViewer({ subjectId, session, unit, onError, onChanged, onClose, blocked, onPageCount, endActions, mobileStartActions }: {
  subjectId: string; session: SessionSummary; unit: GradableUnit;
  onError: (kind: PdfViewerErrorKind, message: string, page?: number) => void;
  onChanged: () => Promise<void>; onClose: () => void; blocked: boolean; onPageCount?: (count: number) => void; endActions: React.ReactNode; mobileStartActions?: React.ReactNode;
}) {
  const address = { subjectId, sessionId: session.id, runId: unit.runId, unitId: unit.unitId };
  const repair = useSchemeRepair({ address, unit, hasPdf: !!session.schemePdf, onChanged, onClose, blocked, onError: message => onError("page_render_failure", message) });
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];
  return <>
    {session.schemePdf && <PdfViewer documentKey={`${subjectId}/${session.id}/scheme`} url={schemePdfUrl(address)} label={S.markingScheme}
      session={session} onError={onError} backgroundPaused onPageCount={onPageCount} schemeSelection={repair.selection} targetPage={repair.targetPage} endActions={endActions} mobileStartActions={mobileStartActions} />}
    {repair.controls}
  </>;
}
