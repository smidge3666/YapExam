import { useEffect, useRef, useState } from "react";
import type { PdfViewerErrorKind } from "@shared/types.js";
import { questionPdfUrl } from "@shared/pdf-viewer.js";
import type { SessionSummary } from "@shared/types.js";
import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";
import { PdfViewerController, type PageGeometry, type ViewerMetrics } from "../pdf/controller.js";
import { currentPdfViewerLanguage, PDF_VIEWER_STRINGS } from "./pdf-viewer-strings.js";
import "./pdf-viewer.css";

export function PdfViewer({ subjectId, session, onError }: { subjectId: string; session: SessionSummary; onError?: (kind: PdfViewerErrorKind, message: string, page?: number) => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<PdfViewerController | null>(null);
  const [pages, setPages] = useState<readonly PageGeometry[]>([]);
  const [scale, setScale] = useState(1);
  const [zoom, setZoom] = useState<number>(C.defaultZoom);
  const [current, setCurrent] = useState(1);
  const [metrics, setMetrics] = useState<ViewerMetrics | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [cancellationCount, setCancellationCount] = useState(0);
  const language = currentPdfViewerLanguage();
  const S = PDF_VIEWER_STRINGS[language];

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const controller = new PdfViewerController(host, `${subjectId}/${session.id}`, {
      onPages: setPages,
      onScale: setScale,
      onCurrentPage: setCurrent,
      onMetrics: setMetrics,
      onError: (kind, message, page) => {
        if (kind === "cancelled") {
          setCancellationCount(Number(message.match(/^(\d+)/)?.[1] ?? 0));
        } else if (page) {
          setErrors((previous) => ({ ...previous, [page]: message }));
        }
        // Cancellation is reported once per document as an aggregate count.
        // The shell forwards real errors to the JSONL log only.
        onError?.(kind, message, page);
      },
    });
    controllerRef.current = controller;
    // Test-only event: asks the instance to release PDF.js document caches at a
    // quiescent pass boundary. It exposes no document or page state.
    const forceCleanup = () => { void controller.forceCleanup(); };
    window.addEventListener("pdf-viewer-force-cleanup", forceCleanup);
    void controller.open(questionPdfUrl({ subjectId, sessionId: session.id }));
    return () => {
      window.removeEventListener("pdf-viewer-force-cleanup", forceCleanup);
      controller.dispose();
      controllerRef.current = null;
    };
  }, [subjectId, session.id, onError]);

  const changeZoom = (next: number) => {
    setZoom(next);
    controllerRef.current?.setZoom(next);
  };

  return <div className="pdf-viewer" ref={hostRef}>
    <div className="pdf-toolbar">
      <span>{S.pageOf(current, pages.length || null)}</span>
      <span className="pdf-toolbar-spacer" aria-hidden="true" />
      <select value={zoom} onChange={(event) => changeZoom(Number(event.target.value))} aria-label={S.zoom}>
        {C.zoomSteps.map((step) => <option key={step} value={step}>{Math.round(step * 100)}%</option>)}
      </select>
      {metrics && <span className="pdf-debug-metrics" aria-label="PDF viewer metrics">{metrics.liveCanvases} canvases</span>}
    </div>
    <div className="pdf-scroll" onScroll={() => controllerRef.current?.onScroll()} role="document" aria-label={S.questionPaper} />
    {Object.entries(errors).map(([page, message]) => <div className="pdf-error-summary" key={page}>Page {page}: {message} <button type="button" onClick={() => { setErrors((previous) => { const next = { ...previous }; delete next[Number(page)]; return next; }); controllerRef.current?.retry(Number(page)); }}>{S.retryPage(Number(page))}</button></div>)}
    <span className="sr-only">Scale {scale.toFixed(3)}; cancelled renders {cancellationCount}</span>
  </div>;
}
