// Android gesture navigation may reserve ~30 CSS px for system Back.
// Keep an inner-edge band reachable without excluding native Back gestures.
const EDGE = 64;
const THRESHOLD = 56;
// Claim horizontal intent before Android WebView's native scroll slop.
const SLOP = 6;
const DOMINANCE = 1.4;

const BLOCKING_LAYER = '[aria-modal="true"], dialog[open], .modal-backdrop, .answer-discard, .scheme-repair, .practice-context, .floating-audio-orb[data-held="true"], .pdf-viewer[data-writing="true"]';
const OTHER_GESTURE = '.mobile-pdf-menu, .model-picker-menu, .mobile-writing-toolbar, input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .floating-audio-orb, .pdf-viewer[data-writing="true"], .answer-sheet-canvas, .scheme-selecting, .scheme-resize-handle, .mobile-panel-handle';

function excludedTarget(target: Element): boolean {
  if (!target.closest(".app-shell") || target.closest(OTHER_GESTURE)) return true;
  // Preserve intentional horizontal scrolling in both directions, even at
  // the edge; the explicit drawer toggle remains available there.
  for (let node: Element | null = target; node; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowX)) return true;
    if (node.matches(".app-shell")) break;
  }
  return false;
}

/** Touch events survive native panning's pointercancel. Claim only a
 * directional single-finger gesture; never consume its initial tap. */
export function bindMobileDrawerSwipe(getCollapsed: () => boolean | null, setOpen: (open: boolean) => void): () => void {
  let gesture: { id: number; x: number; y: number; opening: boolean; claimed: boolean } | null = null;
  let consumed = false;
  let suppressClickUntil = 0;
  const pens = new Set<number>();
  const available = () => pens.size || document.hidden || document.querySelector(BLOCKING_LAYER) ? null : getCollapsed();
  const clear = () => { gesture = null; consumed = false; suppressClickUntil = 0; };
  const reset = () => { clear(); pens.clear(); };
  const start = (event: TouchEvent) => {
    if (event.touches.length !== 1) { gesture = null; return; }
    clear();
    if (event.defaultPrevented) return;
    const touch = event.touches[0]!;
    const collapsed = available();
    if (collapsed === null || !(touch.target instanceof Element) || excludedTarget(touch.target)) return;
    const shell = touch.target.closest(".app-shell");
    const edgeX = touch.clientX - (shell?.getBoundingClientRect().left ?? 0);
    if (collapsed ? edgeX < 0 || edgeX > EDGE : !touch.target.closest("#app-sidebar, .mobile-drawer-backdrop")) return;
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, opening: collapsed, claimed: false };
  };
  const movement = (touch: Touch, current: NonNullable<typeof gesture>) => ({
    dx: (touch.clientX - current.x) * (current.opening ? 1 : -1),
    dy: Math.abs(touch.clientY - current.y),
  });
  const move = (event: TouchEvent) => {
    const current = gesture;
    if (!current) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch?.identifier !== current.id ||
        available() !== current.opening || event.defaultPrevented || !event.cancelable) {
      gesture = null;
      return;
    }
    const { dx, dy } = movement(touch, current);
    if (!current.claimed && Math.max(Math.abs(dx), dy) < SLOP) return;
    if (dx < SLOP || dx < dy * DOMINANCE) { gesture = null; return; }
    current.claimed = true;
    consumed = true;
    // Prevent native pan and the compatibility click only after horizontal intent.
    event.preventDefault();
  };
  const end = (event: TouchEvent) => {
    const current = gesture;
    gesture = null;
    if (!event.touches.length && consumed) {
      // A claimed swipe may have subsequently been cancelled by a second
      // finger, a change of direction, or a newly opened modal.
      suppressClickUntil = event.timeStamp + 500;
      consumed = false;
    }
    if (!current?.claimed || event.touches.length || available() !== current.opening ||
        event.defaultPrevented || !event.cancelable) return;
    const touch = Array.from(event.changedTouches).find(t => t.identifier === current.id);
    if (!touch) return;
    const { dx, dy } = movement(touch, current);
    event.preventDefault();
    if (dx >= THRESHOLD && dx >= dy * DOMINANCE) setOpen(current.opening);
  };
  const pointerDown = (event: PointerEvent) => {
    suppressClickUntil = 0;
    if (event.pointerType === "pen") {
      pens.add(event.pointerId);
      gesture = null;
    }
  };
  const pointerEnd = (event: PointerEvent) => { pens.delete(event.pointerId); };
  const click = (event: MouseEvent) => {
    if (!event.detail || !suppressClickUntil || event.timeStamp > suppressClickUntil) return;
    suppressClickUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("touchstart", start, { capture: true, passive: true });
  window.addEventListener("touchmove", move, { capture: true, passive: false });
  window.addEventListener("touchend", end, { capture: true, passive: false });
  window.addEventListener("touchcancel", clear, true);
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
    window.removeEventListener("touchcancel", clear, true);
    window.removeEventListener("pointerdown", pointerDown, true);
    window.removeEventListener("pointerup", pointerEnd, true);
    window.removeEventListener("pointercancel", pointerEnd, true);
    window.removeEventListener("click", click, true);
    window.removeEventListener("blur", reset);
    window.removeEventListener("yapexam:mobile-pause", reset);
  };
}
