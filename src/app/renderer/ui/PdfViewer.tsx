import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PdfViewerErrorKind } from "@shared/types.js";
import type { SessionSummary } from "@shared/types.js";
import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";
import { PdfViewerController, type PageGeometry, type ViewerMetrics } from "../pdf/controller.js";
import { currentPdfViewerLanguage, PDF_VIEWER_STRINGS } from "./pdf-viewer-strings.js";
import "./pdf-viewer.css";

export interface PdfViewerHandle {}

interface PdfViewerProps {
  readonly documentKey: string;
  readonly url: string;
  readonly label: string;
  readonly session: SessionSummary;
  readonly onError?: (kind: PdfViewerErrorKind, message: string, page?: number) => void;
  readonly actions?: React.ReactNode;
  /**
   * When provided, the page indicator and zoom control are published here (the
   * window chrome) instead of rendering a toolbar strip above the document
   * (spec §8 v3.7). Falls back to an inline toolbar when absent.
   */
  readonly chromeSlot?: HTMLElement | null;
}

/** One generic, instance-scoped PDF viewer. Question and scheme never share controller state. */
export const PdfViewer = forwardRef<PdfViewerHandle, PdfViewerProps>(function PdfViewer({ documentKey, url, label, session, onError, actions, chromeSlot }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<PdfViewerController | null>(null);
  const [pages, setPages] = useState<readonly PageGeometry[]>([]);
  const [scale, setScale] = useState(1);
  const [zoom, setZoom] = useState<number>(C.defaultZoom);
  const [current, setCurrent] = useState(1);
  const [metrics, setMetrics] = useState<ViewerMetrics | null>(null);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [cancellationCount, setCancellationCount] = useState(0);
  const S = PDF_VIEWER_STRINGS[currentPdfViewerLanguage()];

  useImperativeHandle(ref, () => ({}), []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const controller = new PdfViewerController(host, documentKey, {
      onPages: setPages,
      onScale: setScale,
      onCurrentPage: setCurrent,
      onMetrics: setMetrics,
      onError: (kind, message, page) => {
        if (kind === "cancelled") setCancellationCount(Number(message.match(/^(\d+)/)?.[1] ?? 0));
        else if (page) setErrors((previous) => ({ ...previous, [page]: message }));
        onError?.(kind, message, page);
      },
    });
    controllerRef.current = controller;
    const forceCleanup = () => { void controller.forceCleanup(); };
    window.addEventListener("pdf-viewer-force-cleanup", forceCleanup);
    void controller.open(url);
    return () => {
      window.removeEventListener("pdf-viewer-force-cleanup", forceCleanup);
      controller.dispose();
      controllerRef.current = null;
    };
  }, [documentKey, url, session.id, onError]);

  const changeZoom = (next: number) => { setZoom(next); controllerRef.current?.setZoom(next); };
  const onScroll = () => controllerRef.current?.onScroll();

  const controls = <div className="pdf-toolbar"><span className="pdf-page-indicator">{S.pageOf(current, pages.length || null)}</span><span className="pdf-toolbar-spacer" aria-hidden="true" />{actions}<select value={zoom} onChange={(event) => changeZoom(Number(event.target.value))} aria-label={S.zoom}>{C.zoomSteps.map((step) => <option key={step} value={step}>{Math.round(step * 100)}%</option>)}</select>{metrics && <span className="pdf-debug-metrics" aria-label="PDF viewer metrics">{metrics.liveCanvases} canvases</span>}</div>;

  return <div className="pdf-viewer" ref={hostRef}>
    {chromeSlot ? createPortal(controls, chromeSlot) : controls}
    <div className="pdf-scroll" onScroll={onScroll} role="document" aria-label={label} />
    {Object.entries(errors).map(([page, message]) => <div className="pdf-error-summary" key={page}>Page {page}: {message} <button type="button" onClick={() => { setErrors((previous) => { const next = { ...previous }; delete next[Number(page)]; return next; }); controllerRef.current?.retry(Number(page)); }}>{S.retryPage(Number(page))}</button></div>)}
    <span className="sr-only">Scale {scale.toFixed(3)}; cancelled renders {cancellationCount}</span>
  </div>;
});
