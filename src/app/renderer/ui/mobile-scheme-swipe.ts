import { bindInteractiveSwipe, resistSwipe, shouldCommitSwipe, SWIPE_SETTLE } from "./useInteractiveSwipe.js";

const EXCLUDED = 'input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [data-gesture-exclude], .floating-audio-orb, .pdf-toolbar, .pdf-writing-toolbar, .answer-sheet-canvas, .scheme-selecting, .scheme-repair, .scheme-resize-handle, .mobile-panel-handle, .controls-pane';
const BLOCKING = '[aria-modal="true"], dialog[open], .modal-backdrop, .answer-discard, .scheme-repair, .practice-context, .floating-audio-orb[data-held="true"], .hold-to-talk[aria-pressed="true"], .pdf-viewer[data-writing="true"], .paper-session-options, .app-frame:not(.rail-collapsed), .app-frame[data-drawer-motion], .app-shell[inert]';

/** Let an oversized paper pan horizontally and leave controls and ink alone. */
function acceptsTarget(host: HTMLElement, target: Element): boolean {
  if (!host.contains(target) || target.closest(EXCLUDED)) return false;
  for (let node: Element | null = target; node && node !== host; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowX)) return false;
  }
  return true;
}

export function schemeSwipePosition(opening: boolean, offset: number, width: number): number {
  const progress = resistSwipe(Math.max(0, opening ? offset : -offset), width);
  return opening ? Math.min(0, progress - width) : Math.max(-width, -progress);
}

export function commitsSchemeSwipe(opening: boolean, offset: number, velocity: number, width: number): boolean {
  const sign = opening ? 1 : -1;
  return offset * sign > 0 && shouldCommitSwipe(offset * sign, velocity * sign, Math.max(56, width * .28));
}

/** The scheme enters from the left on a rightward swipe. Preview keeps the
 * existing question and scheme surfaces in place; only a CSS transform changes. */
export function bindMobileSchemeSwipe(host: HTMLElement, options: {
  available: () => boolean;
  open: () => boolean;
  preview: (visible: boolean) => void;
  commit: (open: boolean) => void;
  settleMs: () => number;
}): () => void {
  let opening = true, width = 0, settling = false, disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    host.removeAttribute("data-scheme-gesture");
    host.style.removeProperty("--scheme-swipe-x");
    host.style.removeProperty("--scheme-swipe-ease");
    settling = false;
  };
  const position = (x: number) => host.style.setProperty("--scheme-swipe-x", `${x}px`);
  const dispose = bindInteractiveSwipe(host, {
    axis: "x",
    enabled: () => !settling && options.available() && !document.querySelector(BLOCKING),
    allow: target => acceptsTarget(host, target),
    start: direction => {
      opening = !options.open();
      if (direction !== (opening ? 1 : -1)) return false;
      const pane = host.querySelector<HTMLElement>("#paper-scheme");
      width = pane?.offsetWidth ?? 0;
      if (!width) return false;
      host.setAttribute("data-scheme-gesture", "drag");
      position(opening ? -width : 0);
      options.preview(true);
      return true;
    },
    move: offset => position(schemeSwipePosition(opening, offset, width)),
    end: ({ offset, velocity, cancelled }) => {
      if (disposed) return;
      const committed = !cancelled && commitsSchemeSwipe(opening, offset, velocity, width);
      const open = committed ? opening : !opening;
      settling = true;
      host.setAttribute("data-scheme-gesture", "settle");
      host.style.setProperty("--scheme-swipe-ease", SWIPE_SETTLE);
      position(open ? 0 : -width);
      if (committed) options.commit(open);
      timer = setTimeout(() => { clear(); options.preview(false); }, options.settleMs());
    },
  });
  return () => { disposed = true; dispose(); clear(); };
}
