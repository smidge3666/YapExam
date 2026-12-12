import { PDF_VIEWER_CONFIG as C } from "../pdf-viewer-config.js";

type Point = { x: number; y: number };
const midpoint = (a: Touch, b: Touch): Point => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
const distance = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
export function pinchZoom(initial: number, ratio: number): number {
  return Math.max(C.zoomSteps[0], Math.min(C.zoomSteps[C.zoomSteps.length - 1]!, initial * ratio));
}

/** Touch events remain available when the browser cancels pointer events for
 * native one-finger panning. Prevent native scrolling only during a pinch. */
export function bindPdfPinch(scroll: HTMLElement, stack: HTMLElement, getZoom: () => number, commit: (zoom: number) => void): () => void {
  let pinch: { ids: [number, number]; start: Point; center: Point; distance: number; origin: Point; initialZoom: number; zoom: number; page: HTMLElement | undefined; pagePoint: Point } | null = null;
  const startedInside = new Set<number>();
  let suppressUntilReleased = false;
  const start = (event: TouchEvent) => {
    for (const touch of Array.from(event.changedTouches)) if (touch.target instanceof Node && scroll.contains(touch.target)) startedInside.add(touch.identifier);
    if (pinch || suppressUntilReleased) { event.preventDefault(); return; }
    const touches = Array.from(event.touches).filter(t => startedInside.has(t.identifier));
    if (touches.length !== 2) return;
    const [a, b] = touches as [Touch, Touch];
    const center = midpoint(a, b), length = distance(a, b);
    if (length < 1) return;
    event.preventDefault();
    const rect = stack.getBoundingClientRect();
    const page = Array.from(stack.querySelectorAll<HTMLElement>(".pdf-page")).find(node => {
      const r = node.getBoundingClientRect(); return center.y >= r.top && center.y <= r.bottom;
    });
    const p = page?.getBoundingClientRect();
    const zoom = getZoom();
    pinch = { ids: [a.identifier, b.identifier], start: center, center, distance: length,
      origin: { x: center.x - rect.left, y: center.y - rect.top }, initialZoom: zoom, zoom, page,
      pagePoint: p ? { x: (center.x - p.left) / Math.max(1, p.width), y: (center.y - p.top) / Math.max(1, p.height) } : { x: .5, y: .5 } };
    stack.style.transformOrigin = `${pinch.origin.x}px ${pinch.origin.y}px`;
  };
  const move = (event: TouchEvent) => {
    if (suppressUntilReleased) { event.preventDefault(); return; }
    const current = pinch;
    if (!current) return;
    const touches = Array.from(event.touches);
    const a = touches.find(t => t.identifier === current.ids[0]), b = touches.find(t => t.identifier === current.ids[1]);
    if (!a || !b) return;
    event.preventDefault();
    current.center = midpoint(a, b);
    current.zoom = pinchZoom(current.initialZoom, distance(a, b) / current.distance);
    stack.style.transform = `translate(${current.center.x - current.start.x}px,${current.center.y - current.start.y}px) scale(${current.zoom / current.initialZoom})`;
  };
  const clear = () => { stack.style.removeProperty("transform"); stack.style.removeProperty("transform-origin"); pinch = null; };
  const end = (event: TouchEvent) => {
    for (const touch of Array.from(event.changedTouches)) startedInside.delete(touch.identifier);
    const current = pinch;
    if (!current) {
      if (suppressUntilReleased) { event.preventDefault(); if (!event.touches.length) suppressUntilReleased = false; }
      return;
    }
    if (event.type !== "touchcancel" && current.ids.every(id => Array.from(event.touches).some(t => t.identifier === id))) return;
    event.preventDefault();
    suppressUntilReleased = event.touches.length > 0;
    clear();
    if (event.type === "touchcancel") return;
    const next = Math.round(current.zoom * 100) / 100;
    commit(next);
    if (current.page?.isConnected) {
      const r = current.page.getBoundingClientRect();
      scroll.scrollLeft += r.left + r.width * current.pagePoint.x - current.center.x;
      scroll.scrollTop += r.top + r.height * current.pagePoint.y - current.center.y;
    }
  };
  window.addEventListener("touchstart", start, { passive: false, capture: true });
  window.addEventListener("touchmove", move, { passive: false, capture: true });
  window.addEventListener("touchend", end, { passive: false, capture: true });
  window.addEventListener("touchcancel", end, { passive: false, capture: true });
  return () => {
    clear();
    window.removeEventListener("touchstart", start, true);
    window.removeEventListener("touchmove", move, true);
    window.removeEventListener("touchend", end, true);
    window.removeEventListener("touchcancel", end, true);
  };
}
