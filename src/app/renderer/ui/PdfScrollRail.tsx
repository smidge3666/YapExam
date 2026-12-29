import { type PointerEvent, type RefObject, useLayoutEffect, useRef, useState } from "react";

interface Props {
  scrollRef: RefObject<HTMLDivElement | null>;
  active: boolean;
  label: string;
  onInteract?: () => void;
}

export function PdfScrollRail(props: Props) {
  return props.active ? <ActiveRail {...props} /> : null;
}

function ActiveRail({ scrollRef, label, onInteract }: Props) {
  const railRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; offset: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [metrics, setMetrics] = useState({ maxScroll: 0, fraction: 0, height: 0, travel: 0, collapsed: true, controls: "" });

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const rail = railRef.current;
    if (!scroll || !rail) return;
    const restoreScrollbar = () => {
      scroll.style.removeProperty("--pdf-right-gutter");
      scroll.removeAttribute("data-overlay-scrollbar");
    };
    const measure = () => {
      const maxScroll = scroll.scrollHeight - scroll.clientHeight;
      const track = rail.clientHeight;
      const collapsed = maxScroll <= 1 || track < 32;
      const fraction = collapsed ? 0 : Math.max(0, Math.min(1, scroll.scrollTop / maxScroll));
      // Keep at least 16px of travel, even for nearly fitting documents.
      const minThumb = Math.min(44, Math.floor(track / 2));
      const proportional = Math.round(track * scroll.clientHeight / Math.max(1, scroll.scrollHeight));
      const height = collapsed ? 0 : Math.min(track - 16, Math.max(minThumb, proportional));
      setMetrics({ maxScroll, fraction, height, travel: track - height, collapsed, controls: scroll.id });
      if (collapsed) {
        restoreScrollbar();
        if (drag.current) finishDrag(rail);
        return;
      }
      // Clip only the right gutter. The left one is included in clientLeft
      // with stable both-edges, and overlay scrollbars have no gutter.
      const gutter = scroll.offsetWidth - scroll.clientWidth - scroll.clientLeft;
      scroll.style.setProperty("--pdf-right-gutter", `${Math.max(0, gutter)}px`);
      scroll.toggleAttribute("data-overlay-scrollbar", gutter <= 0);
    };
    let frame: number | undefined;
    const schedule = () => {
      frame ??= requestAnimationFrame(() => { frame = undefined; measure(); });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(rail);
    const stack = scroll.querySelector(".pdf-page-stack");
    if (stack) observer.observe(stack, { box: "border-box" });
    scroll.addEventListener("scroll", schedule);
    measure();
    return () => {
      restoreScrollbar();
      observer.disconnect();
      scroll.removeEventListener("scroll", schedule);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [scrollRef]);

  const { maxScroll, fraction, height, travel, collapsed } = metrics;
  function move(event: PointerEvent<HTMLDivElement>) {
    const scroll = scrollRef.current;
    if (!scroll || drag.current?.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const top = event.clientY - event.currentTarget.getBoundingClientRect().top - drag.current.offset;
    scroll.scrollTop = Math.max(0, Math.min(1, top / travel)) * maxScroll;
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (collapsed || drag.current || event.button !== 0 || !["mouse", "touch", "pen"].includes(event.pointerType)) return;
    event.preventDefault();
    event.stopPropagation();
    onInteract?.();
    const rail = event.currentTarget;
    // The full hit width at the thumb's height is grabbable, including its transparent sides.
    const offset = event.clientY - rail.getBoundingClientRect().top - fraction * travel;
    const grabbed = offset >= 0 && offset <= height;
    drag.current = { pointerId: event.pointerId, offset: grabbed ? offset : height / 2 };
    setDragging(true);
    try { rail.setPointerCapture(event.pointerId); } catch { /* Synthetic pointers may lack capture. */ }
    if (!grabbed) move(event);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    finishDrag(event.currentTarget);
  }

  function finishDrag(rail: HTMLDivElement) {
    if (!drag.current) return;
    const { pointerId } = drag.current;
    drag.current = null;
    setDragging(false);
    try { rail.releasePointerCapture(pointerId); } catch { /* Already released. */ }
  }

  return <div className="pdf-scroll-rail" ref={railRef} data-collapsed={collapsed || undefined} aria-hidden={collapsed || undefined}
    role="scrollbar" aria-label={label} aria-orientation="vertical" aria-controls={metrics.controls || undefined}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}
    data-gesture-exclude="" data-dragging={dragging || undefined}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish}
    onPointerCancel={finish} onLostPointerCapture={finish}>
    <div className="pdf-scroll-thumb" style={{ height, transform: `translateY(${fraction * travel}px)` }} />
  </div>;
}
