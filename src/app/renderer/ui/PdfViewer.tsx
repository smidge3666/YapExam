import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { PdfViewerErrorKind } from "@shared/types.js";
import type { SessionSummary } from "@shared/types.js";
import type { AnalysisStatus } from "@shared/analysis.js";
import type { QuestionUnitView } from "@shared/question-unit.js";
import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";
import { PdfViewerController, type PageGeometry, type ViewerMetrics, type ViewOverlayBox } from "../pdf/controller.js";
import { boxesByPage, overlayHiddenReason } from "../pdf/overlay-evidence.js";
import { overlayBoxLabel } from "./session-status.js";
import { currentPdfViewerLanguage, PDF_VIEWER_STRINGS } from "./pdf-viewer-strings.js";
import "./pdf-viewer.css";

export interface PdfViewerHandle {}

/**
 * Overlay input for one viewer (Gate 4).
 *
 * The scheme viewer is given nothing at all — contract §12's "the scheme viewer gets no overlay" is
 * expressed by the absence of this prop rather than by a flag, so there is no code path that could
 * enable it by mistake.
 */
export interface ViewerOverlayInput {
  /** The current run's stitched units, as read from `analysis:unit`/the unit list. */
  readonly units: readonly QuestionUnitView[];
  /** The run these units belong to; a unit from another run is dropped. */
  readonly runId: string | null;
  /** The session's analysis status, which decides whether the layer may draw at all. */
  readonly status: AnalysisStatus | null;
  /** Called when a box is selected; Phase 3 scope is select/highlight only. */
  readonly onSelect?: (boxId: string) => void;
  readonly selectedUnitId?: string | null;
}

interface PdfViewerProps {
  readonly documentKey: string;
  readonly url: string;
  readonly label: string;
  readonly session: SessionSummary;
  readonly onError?: (kind: PdfViewerErrorKind, message: string, page?: number) => void;
  readonly actions?: React.ReactNode;
  /** Question-viewer overlay data; omit it entirely for the scheme viewer (contract §12). */
  readonly overlay?: ViewerOverlayInput;
  /**
   * When provided, the page indicator and zoom control are published here (the
   * window chrome) instead of rendering a toolbar strip above the document
   * (spec §8 v3.7). Falls back to an inline toolbar when absent.
   */
  readonly endActions?: React.ReactNode;
}

/** One generic, instance-scoped PDF viewer. Question and scheme never share controller state. */
export const PdfViewer = forwardRef<PdfViewerHandle, PdfViewerProps>(function PdfViewer({ documentKey, url, label, session, onError, actions, overlay, endActions }, ref) {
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
      // A box activation is select/highlight only (contract §12): nothing here can start a model
      // call or write an answer.
      onOverlaySelect: (boxId) => overlay?.onSelect?.(boxId),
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

  /**
   * Push the overlay for every mounted page whenever the evidence, status or run changes.
   *
   * Re-running on every change (rather than incrementally) is what keeps the layer honest: the
   * whole page set is recomputed from the same evidence, so a box can never survive the run that
   * produced it being replaced by a stale one. Idempotent, because `setOverlay` replaces the page's
   * children wholesale.
   */
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (!overlay) {
      controller.clearOverlay();
      return;
    }
    // The scheme viewer never draws, whatever data it was handed.
    const hidden = overlayHiddenReason({ slot: "question", status: overlay.status ?? "not_started", hasRun: overlay.runId !== null });
    if (hidden !== null) {
      controller.clearOverlay();
      return;
    }
    const index = boxesByPage(overlay.units, { runId: overlay.runId, hidden: null });
    for (const page of pages) {
      const boxes = index.get(page.pageNumber) ?? [];
      const viewBoxes: ViewOverlayBox[] = boxes.map((box) => ({
        id: `${box.unitId}@${page.pageNumber}`,
        box: box.box,
        label: overlayBoxLabel({ unitId: box.unitId, marks: null, unresolved: box.identity === "unresolved" }),
        flags: [...box.drift, ...(box.identity === "unresolved" ? ["unresolved"] : [])],
      }));
      controller.setOverlay(page.pageNumber, viewBoxes);
    }
    // The selection is applied after the boxes exist, and after a re-place, so a zoom or resize
    // cannot silently clear a keyboard user's chosen box.
    controller.setSelectedBox(overlay.selectedUnitId ?? null);
  }, [overlay, pages]);

  const changeZoom = (next: number) => { setZoom(next); controllerRef.current?.setZoom(next); };
  const onScroll = () => controllerRef.current?.onScroll();

  const controls = <div className="pdf-toolbar"><span className="pdf-page-indicator">{S.pageOf(current, pages.length || null)}</span>{actions}<select value={zoom} onChange={(event) => changeZoom(Number(event.target.value))} aria-label={S.zoom}>{C.zoomSteps.map((step) => <option key={step} value={step}>{Math.round(step * 100)}%</option>)}</select>{metrics && <span className="pdf-debug-metrics" aria-label="PDF viewer metrics">{metrics.liveCanvases} canvases</span>}<span className="pdf-toolbar-spacer" aria-hidden="true" />{endActions}</div>;

  return <div className="pdf-viewer" ref={hostRef}>
    {controls}
    <div className="pdf-scroll" onScroll={onScroll} role="document" aria-label={label} />
    {Object.entries(errors).map(([page, message]) => <div className="pdf-error-summary" key={page}>Page {page}: {message} <button type="button" onClick={() => { setErrors((previous) => { const next = { ...previous }; delete next[Number(page)]; return next; }); controllerRef.current?.retry(Number(page)); }}>{S.retryPage(Number(page))}</button></div>)}
    <span className="sr-only">Scale {scale.toFixed(3)}; cancelled renders {cancellationCount}</span>
  </div>;
});
