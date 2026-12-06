import { useLayoutEffect, useRef, useState } from "react";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { useSchemeRepair } from "./scheme-selection.js";
import type { PdfSlot, PdfViewerErrorKind, SessionSummary } from "@shared/types.js";
import { questionPdfUrl, schemePdfUrl } from "@shared/pdf-viewer.js";
import type { PdfViewerHandle, ViewerOverlayInput } from "./PdfViewer.js";
import { PdfViewer } from "./PdfViewer.js";
import { currentPdfViewerLanguage, PDF_VIEWER_STRINGS } from "./pdf-viewer-strings.js";
import { readStoredNumber, STORAGE_KEYS, writeStored } from "../storage.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import "./pdf-viewer.css";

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
export function QuestionPaper({ subjectId, session, suspendedSlot, onError, headerEnd, composer, overlay, onRepairChanged, repairBlocked = false, onPageCount, navigation, backgroundPaused = false }: { subjectId: string; session: SessionSummary; suspendedSlot?: PdfSlot | null; onError: (kind: PdfViewerErrorKind, message: string, page?: number) => void; headerEnd?: React.ReactNode; composer?: React.ReactNode; overlay?: ViewerOverlayInput; onRepairChanged?: () => Promise<void>; repairBlocked?: boolean; onPageCount?: (slot: PdfSlot, count: number) => void; navigation?: { slot: PdfSlot; page: number; revision: number } | null; backgroundPaused?: boolean }) {
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];
  const questionRef = useRef<PdfViewerHandle>(null);
  const schemeRef = useRef<PdfViewerHandle>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const questionPaneRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [schemeOpen, setSchemeOpen] = useState(false);
  const [repairTarget, setRepairTarget] = useState<{ runId: string; unitId: string; revision: number } | null>(null);
  const [schemeWidth, setSchemeWidth] = useState<number>(storedSchemeWidth);
  const hasQuestion = Boolean(session.questionPdf) && suspendedSlot !== "question";
  const hasScheme = Boolean(session.schemePdf) && suspendedSlot !== "scheme";
  const hasComposer = !!composer;
  const handledNavigation = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!navigation || handledNavigation.current === navigation.revision) return;
    handledNavigation.current = navigation.revision;
    if (navigation.slot === "scheme" && hasScheme && !repairTarget) setSchemeOpen(true);
    if (navigation.slot === "question" && !repairTarget) setSchemeOpen(false);
  }, [navigation, hasScheme, repairTarget]);
  const repairUnit = hasScheme && repairTarget?.runId === overlay?.runId
    ? overlay?.units.find(unit => unit.unitId === repairTarget?.unitId && unit.runId === repairTarget?.runId) : undefined;
  const questionOverlay: ViewerOverlayInput | undefined = overlay && {
    ...overlay,
    onSchemeRepair: hasScheme && onRepairChanged ? unitId => {
      if (!overlay.runId || !overlay.units.some(unit => unit.unitId === unitId && unit.runId === overlay.runId)) return;
      setRepairTarget(previous => ({ unitId, runId: overlay.runId!, revision: (previous?.revision ?? 0) + 1 }));
      setSchemeOpen(true);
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
  const stimulusPages = [...new Set(selected?.stimulusSources?.map(s => Number(s.pageKey.slice(2))))];
  const actions = <> {stimulusPages.map(n => <button type="button" key={n} className="secondary-button"
    onClick={() => questionRef.current?.scrollToPage(n)}>{currentAppLanguage() === "ms" ? "Rangsangan" : "Stimulus"} · {n}</button>)}</>;
  const schemeToggle = hasScheme && <div className="pdf-pane-actions">
    <button type="button" className="secondary-button" onClick={() => { if (schemeOpen) setRepairTarget(null); setSchemeOpen(open => !open); }} aria-pressed={schemeOpen}>{schemeOpen ? S.closeScheme : S.openScheme}</button>
  </div>;

  const address = { subjectId, sessionId: session.id };
  // The question viewer is mounted whenever the session claims a question PDF — including one that
  // is missing or corrupt on disk. That is deliberate: the viewer is what detects and reports the
  // failure (one toast and one log line per cause, contract §16), and a "no file in this slot"
  // placeholder in its place would swallow the failure the user most needs to see. The session
  // screen's own slot list states the file's presence; this pane states whether it can be opened.
  return <div className={`question-paper ${schemeOpen && hasScheme ? "with-scheme" : ""}`} ref={hostRef} style={{ "--scheme-width": `${schemeWidth}px` } as React.CSSProperties}>
    <div className="pdf-pane question-pane" ref={questionPaneRef}>
      {hasQuestion ? <PdfViewer key={`question:${session.questionPdf?.sha256}`} ref={questionRef} documentKey={`${subjectId}/${session.id}/question`} url={questionPdfUrl(address)} label={S.questionPaper} session={session} onError={onError} backgroundPaused={backgroundPaused || !!repairTarget} actions={actions} endActions={<>{headerEnd}{!schemeOpen && schemeToggle}</>} overlay={questionOverlay} onPageCount={count => onPageCount?.("question", count)} targetPage={navigation?.slot === "question" ? navigation.page : undefined} navigationRevision={navigation?.revision} />
        : <div className="pdf-toolbar">{APP_STRINGS[currentAppLanguage()]["session.slot.empty"]}{actions}<span className="pdf-toolbar-spacer" />{headerEnd}{!schemeOpen && schemeToggle}</div>}
      {composer && <div className="pdf-composer-island" ref={composerRef}>{composer}</div>}
    </div>
    {schemeOpen && hasScheme && <div className="pdf-pane scheme-pane">
      <div className="scheme-resize-handle" role="separator" aria-orientation="vertical" aria-label={S.resizeScheme} onPointerDown={startResize} />
      {repairUnit && repairTarget && onRepairChanged
        ? <SchemeRepairViewer key={JSON.stringify([repairUnit.runId, repairUnit.unitId, repairTarget.revision, session.schemePdf?.sha256])}
            subjectId={subjectId} session={session} unit={repairUnit} onError={onError}
            onChanged={onRepairChanged} onClose={() => { setRepairTarget(null); setSchemeOpen(false); }} blocked={repairBlocked} onPageCount={count => onPageCount?.("scheme", count)} />
        : <PdfViewer key={`scheme:${session.schemePdf?.sha256}`} ref={schemeRef} documentKey={`${subjectId}/${session.id}/scheme`} url={schemePdfUrl(address)} label={S.markingScheme} session={session} onError={onError} backgroundPaused={backgroundPaused} endActions={schemeToggle} onPageCount={count => onPageCount?.("scheme", count)} targetPage={navigation?.slot === "scheme" ? navigation.page : undefined} navigationRevision={navigation?.revision} />}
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
