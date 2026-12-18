import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { COVER_UNIT_ID } from "@shared/cover-preview.js";
import type { SessionSummary } from "@shared/types.js";
import { COVER_PREVIEW_STRINGS, currentAppLanguage } from "../i18n.js";
import { readCoverThumb, watchCoverThumb } from "../pdf/cover-thumb-queue.js";
import { getCoverInkController } from "./cover-ink.js";
import { inkColor, type InkStroke } from "./handwriting.js";
import { compileStroke, toSvgPathData } from "./ink-geometry.js";

const idleSubscribe = () => () => {};
const zero = () => 0;

/** Same geometry and color as the paper, on the original-theme thumbnail. */
export function CoverInkOverlay({ width, height, strokes }: { width: number; height: number; strokes: readonly InkStroke[] }) {
  const visible = strokes.filter(stroke => stroke.fragment.unitId === COVER_UNIT_ID && stroke.fragment.pageNumber === 1 &&
    stroke.fragment.width === width && stroke.fragment.height === height && stroke.points.length);
  if (!visible.length) return null;
  return <svg className="session-cover-ink" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
    {visible.map((stroke, index) => {
      const geometry = compileStroke(stroke), color = inkColor(stroke);
      return <path key={index} d={toSvgPathData(geometry)}
        fill={geometry.kind === "fixed" ? "none" : color}
        stroke={geometry.kind === "fixed" ? color : "none"}
        strokeWidth={geometry.kind === "fixed" ? geometry.width : undefined}
        strokeLinecap={geometry.kind === "fixed" ? "round" : undefined}
        strokeLinejoin={geometry.kind === "fixed" ? "round" : undefined}
        fillRule="nonzero" />;
    })}
  </svg>;
}

export function SessionCoverPreview({ session, paused = false }: { session: SessionSummary; paused?: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const sha256 = session.questionPdf?.sha256;
  const [naturalRatio, setNaturalRatio] = useState<{ sha256: string; ratio: number }>();
  const ratio = naturalRatio?.sha256 === sha256 ? naturalRatio?.ratio : undefined;
  const strings = COVER_PREVIEW_STRINGS[currentAppLanguage()];
  useEffect(() => {
    const element = host.current;
    if (!element || !sha256 || paused) { setVisible(false); return; }
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)),
      { root: element.closest(".session-list") });
    observer.observe(element);
    return () => observer.disconnect();
  }, [sha256, paused]);

  // Resolve on every visible render: replacement can dispose a controller even
  // when the new PDF happens to have exactly the same hash.
  const controller = visible && !paused && sha256 ? getCoverInkController(session) : undefined;
  const [preview, setPreview] = useState<{ controller: typeof controller; src: string | null | undefined; composed?: boolean }>({ controller: undefined, src: undefined });
  useSyncExternalStore(controller?.subscribe ?? idleSubscribe, controller?.getSnapshot ?? zero, zero);
  useSyncExternalStore(controller?.drawing.subscribeInk ?? idleSubscribe, () => controller?.drawing.revision(COVER_UNIT_ID) ?? 0, zero);
  useEffect(() => {
    if (!controller) return;
    const unwatch = watchCoverThumb(controller.address, (src, composed) => {
      setPreview({ controller, src, composed });
      // A cached or captured PNG doesn't imply the ink controller is hydrated.
      if (src !== undefined) void controller.load().then(() => { controller.takeThumb(); });
    }, async () => {
      const alreadyReady = controller.ready;
      if (!await controller.load()) throw new Error("cover preview unavailable");
      const bytes = controller.takeThumb();
      // A ready controller may already have transferred its bytes. Disk is
      // authoritative after URL eviction or a derived-cache clear.
      return bytes ?? (alreadyReady ? readCoverThumb(controller.address) : null);
    });
    return unwatch;
  }, [controller]);

  const src = preview.controller === controller ? preview.src : undefined;
  const geometry = controller?.geometry;
  const strokes = controller?.drawing.draftStrokes(COVER_UNIT_ID) ?? [];
  return <span ref={host} className="session-cover-preview" aria-hidden="true" title={strings.preview}>
    {src && visible ? <span className="session-cover-paper" style={{ aspectRatio: ratio ?? "210 / 297", "--cover-ratio": ratio ?? 210 / 297 } as CSSProperties}>
      <img className="session-cover-image" src={src} alt="" draggable={false} onError={() => setPreview({ controller, src: null })}
        onLoad={event => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (sha256 && naturalWidth > 0 && naturalHeight > 0) setNaturalRatio({ sha256, ratio: naturalWidth / naturalHeight });
        }} />
      {!preview.composed && geometry && <CoverInkOverlay width={geometry.width} height={geometry.height} strokes={strokes} />}
    </span> : <span className={`session-cover-placeholder${sha256 && src === undefined ? " session-cover-loading" : ""}`} style={{ aspectRatio: ratio, "--cover-ratio": ratio ?? 210 / 297 } as CSSProperties}
      title={sha256 && src === undefined ? strings.loading : strings.unavailable}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d="M6 3h8l4 4v14H6zM14 3v5h5M9 12h6M9 16h6" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </span>}
  </span>;
}
