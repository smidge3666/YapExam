// One touch recognizer for mobile panels, paging and sheet dismissal. It claims
// only a single-finger axis gesture, leaving taps and native orthogonal scroll alone.
export type SwipeDirection = 1 | -1;
export type SwipeResult = { offset: number; velocity: number; cancelled: boolean };
export interface InteractiveSwipeOptions {
  axis: "x" | "y";
  followDetachedTarget?: boolean;
  enabled: () => boolean;
  allow: (target: Element) => boolean;
  start: (direction: SwipeDirection) => boolean;
  move: (offset: number) => void;
  end: (result: SwipeResult) => void;
}

export const SWIPE_SETTLE = "cubic-bezier(.22,.78,.22,1)";
const SLOP = 7;
const DOMINANCE = 1.3;
const VELOCITY_WINDOW = 100;

export function resistSwipe(offset: number, limit: number): number {
  if (limit <= 0) return 0;
  const magnitude = Math.abs(offset);
  if (magnitude <= limit) return offset;
  const extra = magnitude - limit;
  return Math.sign(offset) * (limit + extra * .25 / (1 + extra / limit));
}

/** The distance is the caller's commitment threshold, not the panel width.
 * A recent fling in the same direction projects at most one threshold ahead.
 */
export function shouldCommitSwipe(offset: number, velocity: number, distance: number): boolean {
  if (distance <= 0 || Math.abs(offset) < SLOP) return false;
  const projected = Math.sign(offset) === Math.sign(velocity)
    ? Math.min(Math.abs(velocity) * 140, distance) : 0;
  return Math.abs(offset) + projected >= distance;
}

type Sample = { time: number; offset: number };
type Tracking = { id: number; primary: number; cross: number; claimed: boolean; offset: number; samples: Sample[] };

export function bindInteractiveSwipe(root: HTMLElement | Window, options: InteractiveSwipeOptions): () => void {
  let tracking: Tracking | null = null;
  let targetListeners: AbortController | undefined;
  const release = () => {
    tracking = null;
    targetListeners?.abort();
    targetListeners = undefined;
  };
  let suppressClick = false;
  let suppressUntil = 0;
  const pens = new Set<number>();
  const available = () => !document.hidden && !pens.size && options.enabled();
  const primary = (touch: Touch) => options.axis === "x" ? touch.clientX : touch.clientY;
  const cross = (touch: Touch) => options.axis === "x" ? touch.clientY : touch.clientX;
  const cancel = () => {
    const current = tracking;
    release();
    if (current?.claimed) options.end({ offset: current.offset, velocity: 0, cancelled: true });
  };
  const record = (current: Tracking, offset: number, time: number) => {
    current.offset = offset;
    current.samples.push({ offset, time });
    while (current.samples.length > 1 && current.samples[0]!.time < time - VELOCITY_WINDOW) current.samples.shift();
  };
  const start = (event: TouchEvent) => {
    if (event.touches.length !== 1) { cancel(); return; }
    cancel();
    suppressClick = false;
    if (event.defaultPrevented || !available()) return;
    const touch = event.touches[0]!;
    const target = touch.target;
    if (!(target instanceof Element) || (root !== window && !(root as HTMLElement).contains(target)) || !options.allow(target)) return;
    // Touch events stay addressed to the initial node even after an overlay
    // redraw disconnects it. Handle only events that bypass window capture.
    if (options.followDetachedTarget) {
      targetListeners = new AbortController();
      const config = { signal: targetListeners.signal, passive: false };
      const detached = (handle: (event: TouchEvent) => void) => (event: Event) => {
        if (!event.composedPath().includes(window)) handle(event as TouchEvent);
      };
      target.addEventListener("touchmove", detached(move), config);
      target.addEventListener("touchend", detached(end), config);
      target.addEventListener("touchcancel", detached(touchCancel), config);
    }
    tracking = { id: touch.identifier, primary: primary(touch), cross: cross(touch), claimed: false, offset: 0, samples: [{ offset: 0, time: event.timeStamp }] };
  };
  const move = (event: TouchEvent) => {
    const current = tracking;
    if (!current) return;
    const touch = event.touches[0];
    if (!available() || event.touches.length !== 1 || touch?.identifier !== current.id || event.defaultPrevented || !event.cancelable) {
      cancel(); return;
    }
    const offset = primary(touch) - current.primary;
    const perpendicular = Math.abs(cross(touch) - current.cross);
    if (!current.claimed) {
      if (Math.max(Math.abs(offset), perpendicular) < SLOP) return;
      if (Math.abs(offset) < SLOP || Math.abs(offset) < perpendicular * DOMINANCE || !options.start(offset < 0 ? -1 : 1)) {
        release(); return;
      }
      current.claimed = true;
      suppressClick = true;
    }
    event.preventDefault();
    record(current, offset, event.timeStamp);
    options.move(offset);
  };
  const end = (event: TouchEvent) => {
    const current = tracking;
    release();
    if (suppressClick && !event.touches.length) suppressUntil = event.timeStamp + 500;
    if (!current?.claimed) return;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === current.id);
    if (!touch || event.touches.length || !available() || event.defaultPrevented) {
      options.end({ offset: current.offset, velocity: 0, cancelled: true }); return;
    }
    if (event.cancelable) event.preventDefault();
    record(current, primary(touch) - current.primary, event.timeStamp);
    const first = current.samples[0]!;
    const elapsed = event.timeStamp - first.time;
    const velocity = elapsed > 0 ? (current.offset - first.offset) / elapsed : 0;
    options.end({ offset: current.offset, velocity, cancelled: false });
  };
  const touchCancel = (event: TouchEvent) => {
    cancel();
    if (suppressClick) suppressUntil = event.timeStamp + 500;
  };
  const reset = () => { cancel(); suppressClick = false; pens.clear(); };
  const pointerDown = (event: PointerEvent) => {
    if (event.pointerType === "pen") { pens.add(event.pointerId); cancel(); }
    if (event.pointerType !== "touch") suppressClick = false;
  };
  const pointerEnd = (event: PointerEvent) => { pens.delete(event.pointerId); };
  const click = (event: MouseEvent) => {
    if (!event.detail || !suppressClick || tracking || event.timeStamp > suppressUntil) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("touchstart", start, { capture: true, passive: true });
  window.addEventListener("touchmove", move, { capture: true, passive: false });
  window.addEventListener("touchend", end, { capture: true, passive: false });
  window.addEventListener("touchcancel", touchCancel, true);
  window.addEventListener("pointerdown", pointerDown, true);
  window.addEventListener("pointerup", pointerEnd, true);
  window.addEventListener("pointercancel", pointerEnd, true);
  window.addEventListener("click", click, true);
  window.addEventListener("blur", reset);
  window.addEventListener("yapexam:mobile-pause", reset);
  return () => {
    reset();
    window.removeEventListener("touchstart", start, true);
    window.removeEventListener("touchmove", move, true);
    window.removeEventListener("touchend", end, true);
    window.removeEventListener("touchcancel", touchCancel, true);
    window.removeEventListener("pointerdown", pointerDown, true);
    window.removeEventListener("pointerup", pointerEnd, true);
    window.removeEventListener("pointercancel", pointerEnd, true);
    window.removeEventListener("click", click, true);
    window.removeEventListener("blur", reset);
    window.removeEventListener("yapexam:mobile-pause", reset);
  };
}
