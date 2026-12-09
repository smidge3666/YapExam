import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { useQuestionRepair } from "./question-repair.js";
import { useSchemeRepair } from "./scheme-selection.js";
import type { PdfSlot, PdfViewerErrorKind, SessionSummary } from "@shared/types.js";
import { questionPdfUrl, schemePdfUrl } from "@shared/pdf-viewer.js";
import type { PdfViewerHandle, ViewerOverlayInput } from "./PdfViewer.js";
import type { SchemeSelectionProps } from "./scheme-selection.js";
import { PdfViewer } from "./PdfViewer.js";
import { currentPdfViewerLanguage, PDF_VIEWER_STRINGS } from "./pdf-viewer-strings.js";
import { readStoredNumber, STORAGE_KEYS, writeStored } from "../storage.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import "./pdf-viewer.css";
import { animationDuration, useAnimationSpeed } from "./animation-speed.js";
import type { HandwritingController } from "./handwriting.js";
import { AnswerPreferencesContext } from "./AnswerPreferences.js";
import { drawingAction, drawingShortcutBlocked } from "./drawing-shortcuts.js";
import { MIN_PEN_SIZE, MAX_PEN_SIZE } from "./pen-preferences.js";

/** Persisted scheme-panel width; user preference, not session data. */
const SCHEME_WIDTH_KEY = STORAGE_KEYS.schemePaneWidth;
const SCHEME_DEFAULT_WIDTH = 420;
const SCHEME_MIN_WIDTH = 280;
const QUESTION_VISIBLE_EDGE = 40;

function storedSchemeWidth(): number {
  return readStoredNumber(SCHEME_WIDTH_KEY, SCHEME_DEFAULT_WIDTH, SCHEME_MIN_WIDTH, 4000);
}

/**
 * Centre question viewer plus an optional, lazily mounted scheme viewer.
 * The two viewers are independent instances and can be scrolled separately.
 */
export function QuestionPaper({ subjectId, session, activePanel, onPanelChange, controls, suspendedSlot, onError, headerEnd, composer, overlay, handwriting, onRepairChanged, repairBlocked = false, onPageCount, navigation, backgroundPaused = false, practiceSelection }: { subjectId: string; session: SessionSummary; activePanel: "controls" | "scheme" | null; onPanelChange: (panel: "controls" | "scheme" | null) => void; controls: React.ReactNode; suspendedSlot?: PdfSlot | null; onError: (kind: PdfViewerErrorKind, message: string, page?: number) => void; headerEnd?: React.ReactNode; composer?: React.ReactNode; overlay?: ViewerOverlayInput; handwriting?: HandwritingController; onRepairChanged?: () => Promise<void>; repairBlocked?: boolean; onPageCount?: (slot: PdfSlot, count: number) => void; navigation?: { slot: PdfSlot; page: number; revision: number } | null; backgroundPaused?: boolean; practiceSelection?: SchemeSelectionProps }) {
  const animationSpeed = useAnimationSpeed();
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];
  const questionRef = useRef<PdfViewerHandle>(null);
  const schemeRef = useRef<PdfViewerHandle>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const questionPaneRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [schemeRetained, setSchemeRetained] = useState(false);
  const repairWasClosed = useRef(false);
  const [repairTarget, setRepairTarget] = useState<{ runId: string; unitId: string; revision: number } | null>(null);
  const [schemeWidth, setSchemeWidth] = useState<number>(storedSchemeWidth);
  const hasQuestion = Boolean(session.questionPdf) && suspendedSlot !== "question";
  const hasScheme = Boolean(session.schemePdf) && suspendedSlot !== "scheme";
  const hasComposer = !!composer;
  const schemeOpen = activePanel === "scheme" && hasScheme;
  // Keep the outgoing reader for one short compositor transition only. Slot
  // removal bypasses this retention, so reader teardown barriers are unchanged.
  useLayoutEffect(() => {
    if (!hasScheme) {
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
  }, [schemeOpen, hasScheme, schemeRetained, repairTarget, animationSpeed]);
  const repairUnit = hasScheme && repairTarget?.runId === overlay?.runId
    ? overlay?.units.find(unit => unit.unitId === repairTarget?.unitId && unit.runId === repairTarget?.runId) : undefined;
  const questionRepairAllowed = !!overlay?.runId && (overlay.status === "complete" || overlay.status === "complete_with_failures") && !repairBlocked && !practiceSelection && !!onRepairChanged;
  const questionRepair = useQuestionRepair({ runId: overlay?.runId ?? null, subjectId, sessionId: session.id, sourceHash: session.questionPdf?.sha256, blocked: !questionRepairAllowed, onChanged: onRepairChanged });
  const questionOverlay: ViewerOverlayInput | undefined = overlay && {
    ...overlay,
    onQuestionRepair: questionRepairAllowed ? unitId => { setRepairTarget(null); onPanelChange(null); questionRepair.start(unitId); } : undefined,
    onQuestionRestore: questionRepairAllowed ? unitId => void questionRepair.restore(unitId) : undefined,
    onSchemeRepair: hasScheme && onRepairChanged ? unitId => {
      if (!overlay.runId || !overlay.units.some(unit => unit.unitId === unitId && unit.runId === overlay.runId)) return;
      questionRepair.cancel();
      repairWasClosed.current = false;
      setRepairTarget(previous => ({ unitId, runId: overlay.runId!, revision: (previous?.revision ?? 0) + 1 }));
      onPanelChange("scheme");
    } : undefined,
  };
  // Leave scrollable room below the final page so the floating composer cannot
  // permanently cover a question at the bottom of the document.
  useLayoutEffect(() => {
    const pane = questionPaneRef.current;
    const island = composerRef.current;
    if (!pane || !island || !hasComposer) return;
    const update = () => pane.style.setProperty("--composer-clearance", `${Math.ceil(island.getBoundingClientRect().height + 28)}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(island);
    return () => { observer.disconnect(); pane.style.removeProperty("--composer-clearance"); };
  }, [hasComposer]);

  /** Drag the scheme panel's left edge; the width persists across sessions. */
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const host = hostRef.current;
    if (!host) return;
    const bounds = host.getBoundingClientRect();
    draggingRef.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    let latest = schemeWidth;
    const move = (moveEvent: PointerEvent) => {
      if (!draggingRef.current) return;
      const max = Math.max(SCHEME_MIN_WIDTH, bounds.width - QUESTION_VISIBLE_EDGE);
      latest = Math.round(Math.min(max, Math.max(SCHEME_MIN_WIDTH, bounds.right - moveEvent.clientX)));
      setSchemeWidth(latest);
    };
    const end = () => {
      draggingRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      writeStored(SCHEME_WIDTH_KEY, String(latest));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  const selected = questionOverlay?.units.find(u => u.runId === questionOverlay.runId && u.unitId === questionOverlay.selectedUnitId);
  const writingUnit = selected?.fragments.some(fragment => /^q:\d+$/.test(fragment.pageKey)) && questionOverlay?.status !== "stale" ? selected.unitId : null;
  const { drawingShortcuts, penPreferences, updatePen } = useContext(AnswerPreferencesContext);
  useLayoutEffect(() => { handwriting?.setPenPreferences(penPreferences); }, [handwriting, penPreferences]);
  const writingEnabled = !!handwriting?.enabled && hasQuestion && !practiceSelection && !questionRepair.active;
  useEffect(() => {
    if (!writingEnabled || !handwriting) return;
    const keydown = (event: KeyboardEvent) => {
      const host = hostRef.current;
      if (!event.isTrusted || !handwriting.enabled || !host || drawingShortcutBlocked(event, host)) return;
      const action = drawingAction(event, drawingShortcuts);
      if (!action || action === "undo" && (!writingUnit || !handwriting.canUndo(writingUnit))) return;
      event.preventDefault();
      if (event.repeat) return;
      if (action === "undo") { if (writingUnit) handwriting.undo(writingUnit); }
      else handwriting.setTool(action);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [writingEnabled, writingUnit, handwriting, drawingShortcuts]);
  const ms = currentAppLanguage() === "ms";
  const stimulusPages = [...new Set([...(selected?.stimulusSources?.map(s => Number(s.pageKey.slice(2))) ?? []), ...(selected?.manualQuestion?.stimulusRegions.map(r => r.pageNumber) ?? [])])];
  const actions = <> {questionRepairAllowed && !questionRepair.active && <button type="button" className="secondary-button" onClick={() => { setRepairTarget(null); onPanelChange(null); questionRepair.start(null); }}>{ms ? "Pilih soalan" : "Select question"}</button>}{stimulusPages.map(n => <button type="button" key={n} className="secondary-button"
    onClick={() => questionRef.current?.scrollToPage(n)}>{currentAppLanguage() === "ms" ? "Rangsangan" : "Stimulus"} · {n}</button>)}</>;
  const address = { subjectId, sessionId: session.id };
  // The question viewer is mounted whenever the session claims a question PDF — including one that
  // is missing or corrupt on disk. That is deliberate: the viewer is what detects and reports the
  // failure (one toast and one log line per cause, contract §16), and a "no file in this slot"
  // placeholder in its place would swallow the failure the user most needs to see. The session
  // screen's own slot list states the file's presence; this pane states whether it can be opened.
  return <div className="question-paper" data-active-panel={activePanel ?? "none"} ref={hostRef} style={{ "--scheme-width": `${schemeWidth}px` } as React.CSSProperties}>
    <div className="pdf-pane question-pane" ref={questionPaneRef}>
      {hasQuestion ? <PdfViewer key={`question:${session.questionPdf?.sha256}`} ref={questionRef} documentKey={`${subjectId}/${session.id}/question`} url={questionPdfUrl(address)} label={S.questionPaper} session={session} onError={onError} backgroundPaused={backgroundPaused || !!repairTarget} actions={actions} endActions={headerEnd} overlay={practiceSelection || questionRepair.active ? undefined : questionOverlay} handwriting={practiceSelection || questionRepair.active ? undefined : handwriting} schemeSelection={practiceSelection ?? questionRepair.selection} onPageCount={count => onPageCount?.("question", count)} targetPage={navigation?.slot === "question" ? navigation.page : undefined} navigationRevision={navigation?.revision} />
        : <div className="pdf-toolbar">{APP_STRINGS[currentAppLanguage()]["session.slot.empty"]}{actions}<span className="pdf-toolbar-spacer" />{headerEnd}</div>}
      {questionRepair.controls}
      {hasQuestion && !practiceSelection && !questionRepair.active && handwriting?.enabled && <div className="pdf-writing-toolbar" role="toolbar" aria-label={ms ? "Alat tulisan tangan" : "Handwriting tools"}>
        <button type="button" className="secondary-button" title={`Pen (${drawingShortcuts.pen.toUpperCase()})`} aria-keyshortcuts={drawingShortcuts.pen.toUpperCase()} aria-pressed={handwriting.tool === "pen"} onClick={() => handwriting.setTool("pen")}>Pen</button>
        <button type="button" className="secondary-button" title={`${ms ? "Pemadam" : "Eraser"} (${drawingShortcuts.eraser.toUpperCase()})`} aria-keyshortcuts={drawingShortcuts.eraser.toUpperCase()} aria-pressed={handwriting.tool === "eraser"} disabled={!writingUnit} onClick={() => handwriting.setTool("eraser")}>{ms ? "Pemadam" : "Eraser"}</button>
        <button type="button" className="secondary-button" title={`${ms ? "Buat asal" : "Undo"} (Ctrl+Z)`} aria-keyshortcuts="Control+Z" disabled={!writingUnit || !handwriting.canUndo(writingUnit)} onClick={() => writingUnit && handwriting.undo(writingUnit)}>{ms ? "Buat asal" : "Undo"}</button>
        <button type="button" className="secondary-button" disabled={!writingUnit || !handwriting.hasInk(writingUnit)} onClick={() => writingUnit && handwriting.clear(writingUnit)}>{ms ? "Padam semua" : "Clear"}</button>
        <label className="pdf-pen-size" title={ms ? "Saiz pen" : "Pen size"}>
          <span>{ms ? "Saiz" : "Size"}</span>
          <input type="range" min={MIN_PEN_SIZE} max={MAX_PEN_SIZE} step={0.5} value={penPreferences.size} aria-label={ms ? "Saiz pen" : "Pen size"} onChange={event => updatePen({ size: Number(event.target.value) })} />
          <output>{penPreferences.size}</output>
        </label>
        <label className="pdf-pen-color" title={ms ? "Warna pen" : "Pen color"}>
          <input type="color" value={penPreferences.color} aria-label={ms ? "Warna pen" : "Pen color"} onChange={event => updatePen({ color: event.target.value })} />
        </label>
        <span>{writingUnit ? `${ms ? "Menulis untuk" : "Writing for"}: ${writingUnit}` : ms ? "Pilih soalan" : "Select a question"}</span>
      </div>}
      {composer && <div className="pdf-composer-island" ref={composerRef} hidden={questionRepair.active}>{composer}</div>}
    </div>
    {controls}
    {hasScheme && (schemeOpen || schemeRetained) && <div id="paper-scheme" className="pdf-pane scheme-pane paper-overlay" data-open={schemeOpen} inert={!schemeOpen} aria-hidden={!schemeOpen}>
      <div className="scheme-resize-handle" role="separator" aria-orientation="vertical" aria-label={S.resizeScheme} onPointerDown={startResize} />
      {repairUnit && repairTarget && onRepairChanged
        ? <SchemeRepairViewer key={JSON.stringify([repairUnit.runId, repairUnit.unitId, repairTarget.revision, session.schemePdf?.sha256])}
            subjectId={subjectId} session={session} unit={repairUnit} onError={onError}
            onChanged={onRepairChanged} onClose={() => onPanelChange(null)} blocked={repairBlocked || !schemeOpen} onPageCount={count => onPageCount?.("scheme", count)} />
        : <PdfViewer key={`scheme:${session.schemePdf?.sha256}`} ref={schemeRef} documentKey={`${subjectId}/${session.id}/scheme`} url={schemePdfUrl(address)} label={S.markingScheme} session={session} onError={onError} backgroundPaused={backgroundPaused || !schemeOpen} onPageCount={count => onPageCount?.("scheme", count)} targetPage={navigation?.slot === "scheme" ? navigation.page : undefined} navigationRevision={navigation?.revision} />}
    </div>}
  </div>;
}


function SchemeRepairViewer({ subjectId, session, unit, onError, onChanged, onClose, blocked, onPageCount }: {
  subjectId: string; session: SessionSummary; unit: GradableUnit;
  onError: (kind: PdfViewerErrorKind, message: string, page?: number) => void;
  onChanged: () => Promise<void>; onClose: () => void; blocked: boolean; onPageCount?: (count: number) => void;
}) {
  const address = { subjectId, sessionId: session.id, runId: unit.runId, unitId: unit.unitId };
  const repair = useSchemeRepair({ address, unit, onChanged, onClose, blocked, onError: message => onError("page_render_failure", message) });
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];
  return <>
    <PdfViewer documentKey={`${subjectId}/${session.id}/scheme`} url={schemePdfUrl(address)} label={S.markingScheme}
      session={session} onError={onError} backgroundPaused onPageCount={onPageCount} schemeSelection={repair.selection} targetPage={repair.targetPage} />
    {repair.controls}
  </>;
}
