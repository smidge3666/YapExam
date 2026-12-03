import { useLayoutEffect, useRef, useState } from "react";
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
const QUESTION_MIN_WIDTH = 320;

function storedSchemeWidth(): number {
  return readStoredNumber(SCHEME_WIDTH_KEY, SCHEME_DEFAULT_WIDTH, SCHEME_MIN_WIDTH, 4000);
}

/**
 * Centre question viewer plus an optional, lazily mounted scheme viewer.
 * The two viewers are independent instances and can be scrolled separately.
 */
export function QuestionPaper({ subjectId, session, suspendedSlot, onError, headerEnd, composer, overlay }: { subjectId: string; session: SessionSummary; suspendedSlot?: PdfSlot | null; onError: (kind: PdfViewerErrorKind, message: string, page?: number) => void; headerEnd?: React.ReactNode; composer?: React.ReactNode; overlay?: ViewerOverlayInput }) {
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];
  const questionRef = useRef<PdfViewerHandle>(null);
  const schemeRef = useRef<PdfViewerHandle>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const questionPaneRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [schemeOpen, setSchemeOpen] = useState(false);
  const [schemeWidth, setSchemeWidth] = useState<number>(storedSchemeWidth);
  const hasQuestion = Boolean(session.questionPdf) && suspendedSlot !== "question";
  const hasScheme = Boolean(session.schemePdf) && suspendedSlot !== "scheme";
  const hasComposer = !!composer;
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
      const max = Math.max(SCHEME_MIN_WIDTH, bounds.width - QUESTION_MIN_WIDTH);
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

  const actions = hasScheme ? <div className="pdf-pane-actions">
    <button type="button" className="secondary-button" onClick={() => setSchemeOpen((open) => !open)} aria-pressed={schemeOpen}>{schemeOpen ? S.closeScheme : S.openScheme}</button>
  </div> : null;

  const address = { subjectId, sessionId: session.id };
  // The question viewer is mounted whenever the session claims a question PDF — including one that
  // is missing or corrupt on disk. That is deliberate: the viewer is what detects and reports the
  // failure (one toast and one log line per cause, contract §16), and a "no file in this slot"
  // placeholder in its place would swallow the failure the user most needs to see. The session
  // screen's own slot list states the file's presence; this pane states whether it can be opened.
  return <div className={`question-paper ${schemeOpen && hasScheme ? "with-scheme" : ""}`} ref={hostRef} style={{ "--scheme-width": `${schemeWidth}px` } as React.CSSProperties}>
    <div className="pdf-pane question-pane" ref={questionPaneRef}>
      {hasQuestion ? <PdfViewer key={`question:${session.questionPdf?.sha256}`} ref={questionRef} documentKey={`${subjectId}/${session.id}/question`} url={questionPdfUrl(address)} label={S.questionPaper} session={session} onError={onError} actions={actions} endActions={headerEnd} overlay={overlay} />
        : <div className="pdf-toolbar">{APP_STRINGS[currentAppLanguage()]["session.slot.empty"]}{actions}{headerEnd}</div>}
      {composer && <div className="pdf-composer-island" ref={composerRef}>{composer}</div>}
    </div>
    {schemeOpen && hasScheme && <div className="pdf-pane scheme-pane">
      <div className="scheme-resize-handle" role="separator" aria-orientation="vertical" aria-label={S.resizeScheme} onPointerDown={startResize} />
      {/* No overlay prop: contract §12 says the scheme viewer is constructed without a layer. */}
      <PdfViewer key={`scheme:${session.schemePdf?.sha256}`} ref={schemeRef} documentKey={`${subjectId}/${session.id}/scheme`} url={schemePdfUrl(address)} label={S.markingScheme} session={session} onError={onError} />
    </div>}
  </div>;
}
