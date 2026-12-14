import { bindInteractiveSwipe, resistSwipe, shouldCommitSwipe, SWIPE_SETTLE } from "./useInteractiveSwipe.js";

const EXCLUDED = 'input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [data-gesture-exclude], .floating-audio-orb, .pdf-toolbar, .pdf-writing-toolbar, .answer-sheet-canvas, .scheme-selecting, .scheme-repair, .scheme-resize-handle';
const BLOCKING = '[aria-modal="true"], dialog[open], .modal-backdrop, .answer-discard, .scheme-repair, .practice-context, .floating-audio-orb[data-held="true"], .hold-to-talk[aria-pressed="true"], .pdf-viewer[data-writing="true"], .mobile-pdf-menu, .model-picker-menu, .paper-session-options, .app-frame:not(.rail-collapsed), .app-frame[data-drawer-motion="drag"], .app-shell[inert]';

/** Let an oversized paper pan horizontally and leave controls and ink alone. */
function acceptsTarget(host: HTMLElement, target: Element): boolean {
  if (!host.contains(target) || target.closest(EXCLUDED)) return false;
  for (let node: Element | null = target; node && node !== host; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowX)) return false;
  }
  return true;
}

export function panelSwipePosition(opening: boolean, offset: number, width: number): number {
  const progress = resistSwipe(Math.max(0, opening ? -offset : offset), width);
  return opening ? Math.max(0, width - progress) : Math.min(width, progress);
}

export function commitsPanelSwipe(opening: boolean, offset: number, velocity: number, width: number): boolean {
  const sign = opening ? -1 : 1;
  return offset * sign > 0 && shouldCommitSwipe(offset * sign, velocity * sign, Math.max(56, width * .28));
}

/** Drag the shared pane from the right without resizing either PDF. */
export function bindMobilePanelSwipe(host: HTMLElement, options: {
  available: () => boolean;
  open: () => boolean;
  commit: (open: boolean) => void;
  settleMs: () => number;
}): () => void {
  let opening = true, width = 0, disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    host.removeAttribute("data-panel-gesture");
    host.style.removeProperty("--panel-swipe-x");
    host.style.removeProperty("--panel-swipe-ease");
  };
  const position = (x: number) => host.style.setProperty("--panel-swipe-x", `${x}px`);
  const dispose = bindInteractiveSwipe(host, {
    axis: "x",
    enabled: () => options.available() && !document.querySelector(BLOCKING),
    allow: target => acceptsTarget(host, target),
    start: direction => {
      opening = !options.open();
      if (direction !== (opening ? -1 : 1)) return false;
      const pane = host.querySelector<HTMLElement>("#paper-controls");
      width = pane?.offsetWidth ?? 0;
      if (!width) return false;
      clear();
      host.setAttribute("data-panel-gesture", "drag");
      position(opening ? width : 0);
      return true;
    },
    move: offset => position(panelSwipePosition(opening, offset, width)),
    end: ({ offset, velocity, cancelled }) => {
      if (disposed) return;
      const committed = !cancelled && commitsPanelSwipe(opening, offset, velocity, width);
      const open = committed ? opening : !opening;
      host.setAttribute("data-panel-gesture", "settle");
      host.style.setProperty("--panel-swipe-ease", SWIPE_SETTLE);
      position(open ? 0 : width);
      if (committed) options.commit(open);
      timer = setTimeout(clear, options.settleMs());
    },
  });
  return () => { disposed = true; dispose(); clear(); };
}
