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
  const [metrics, setMetrics] = useState({ maxScroll: 0, fraction: 0, height: 0, travel: 1, controls: "" });

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const rail = railRef.current;
    if (!scroll || !rail) return;
    const measure = () => {
      const maxScroll = scroll.scrollHeight - scroll.clientHeight;
      const fraction = maxScroll > 1 ? Math.max(0, Math.min(1, scroll.scrollTop / maxScroll)) : 0;
      const track = rail.clientHeight;
      const height = Math.min(track, Math.max(44, Math.round(track * scroll.clientHeight / Math.max(1, scroll.scrollHeight))));
      setMetrics({ maxScroll, fraction, height, travel: Math.max(1, track - height), controls: scroll.id });
      if (maxScroll <= 1 && drag.current) {
        drag.current = null;
        setDragging(false);
      }
    };
    let frame: number | undefined;
    const schedule = () => {
      frame ??= requestAnimationFrame(() => { frame = undefined; measure(); });
    };
    const resize = () => {
      // Clip only the right gutter. The left one is included in clientLeft
      // with stable both-edges, and overlay scrollbars have no gutter.
      const gutter = scroll.offsetWidth - scroll.clientWidth - scroll.clientLeft;
      scroll.style.setProperty("--pdf-right-gutter", `${Math.max(0, gutter)}px`);
      scroll.toggleAttribute("data-overlay-scrollbar", gutter <= 0);
      measure();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(scroll);
    observer.observe(rail);
    const stack = scroll.querySelector(".pdf-page-stack");
    if (stack) observer.observe(stack, { box: "border-box" });
    scroll.addEventListener("scroll", schedule);
    resize();
    return () => {
      scroll.style.removeProperty("--pdf-right-gutter");
      scroll.removeAttribute("data-overlay-scrollbar");
      observer.disconnect();
      scroll.removeEventListener("scroll", schedule);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [scrollRef]);

  const { maxScroll, fraction, height, travel } = metrics;
  function move(event: PointerEvent<HTMLDivElement>) {
    const scroll = scrollRef.current;
    if (!scroll || drag.current?.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const top = event.clientY - event.currentTarget.getBoundingClientRect().top - drag.current.offset;
    scroll.scrollTop = Math.max(0, Math.min(1, top / travel)) * maxScroll;
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (drag.current || event.button !== 0 || !["mouse", "touch", "pen"].includes(event.pointerType)) return;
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
    drag.current = null;
    setDragging(false);
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* Already released. */ }
  }

  return <div className="pdf-scroll-rail" ref={railRef} hidden={maxScroll <= 1}
    role="scrollbar" aria-label={label} aria-orientation="vertical" aria-controls={metrics.controls || undefined}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}
    data-gesture-exclude="" data-dragging={dragging || undefined}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish}
    onPointerCancel={finish} onLostPointerCapture={finish}>
    <div className="pdf-scroll-thumb" style={{ height, transform: `translateY(${fraction * travel}px)` }} />
  </div>;
}
