import { bindInteractiveSwipe, resistSwipe, shouldCommitSwipe, SWIPE_SETTLE } from "./useInteractiveSwipe.js";

const BLOCKING_LAYER = '[aria-modal="true"], dialog[open], .modal-backdrop, .answer-discard, .scheme-repair, .practice-context, .floating-audio-orb[data-held="true"], .hold-to-talk[aria-pressed="true"], .app-shell[inert], .pdf-viewer[data-writing="true"], .question-paper[data-scheme-gesture]';
const OTHER_GESTURE = 'input, textarea, select, button, [data-gesture-exclude], .pdf-toolbar, .pdf-writing-toolbar, [role="slider"], [contenteditable]:not([contenteditable="false"]), [role="textbox"], .floating-audio-orb, .pdf-viewer[data-writing="true"], .answer-sheet-canvas, .scheme-selecting, .scheme-resize-handle, .mobile-panel-handle';

function excludedTarget(target: Element): boolean {
  if (!target.closest(".app-shell") || (target.closest(OTHER_GESTURE) && !target.closest(".mobile-drawer-backdrop"))) return true;
  for (let node: Element | null = target; node; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowX)) return true;
    if (node.matches(".app-shell")) break;
  }
  return false;
}

export function bindMobileDrawerSwipe(
  getCollapsed: () => boolean | null,
  setOpen: (open: boolean) => void,
  fromRight: () => boolean = () => false,
): () => void {
  let opening = false, sign = 1, width = 300;
  let shell: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const available = () => !document.querySelector(BLOCKING_LAYER) && getCollapsed() !== null;
  const clear = () => {
    clearTimeout(timer);
    shell?.removeAttribute("data-drawer-motion");
    shell?.style.removeProperty("--drawer-progress");
    shell?.style.removeProperty("--drawer-ease");
    shell = null;
  };
  const render = (progress: number) => shell?.style.setProperty("--drawer-progress", String(progress));
  const dispose = bindInteractiveSwipe(window, {
    axis: "x", enabled: available,
    allow: target => !excludedTarget(target) &&
      (getCollapsed() === true || !!target.closest("#app-sidebar, .mobile-drawer-backdrop")),
    start: direction => {
      const collapsed = getCollapsed();
      if (collapsed === null || (collapsed && document.querySelector('.question-paper[data-active-panel="scheme"]'))) return false;
      opening = collapsed;
      sign = (fromRight() ? -1 : 1) * (opening ? 1 : -1);
      if (sign !== direction) return false;
      clear();
      shell = document.querySelector<HTMLElement>(".app-frame");
      const drawer = shell?.querySelector<HTMLElement>("#app-sidebar");
      width = drawer?.offsetWidth || 300;
      shell?.setAttribute("data-drawer-motion", "drag");
      render(opening ? 0 : 1);
      return true;
    },
    move: offset => {
      const advance = resistSwipe(Math.max(0, offset * sign), width) / width;
      render(opening ? advance : 1 - advance);
    },
    end: ({ offset, velocity, cancelled }) => {
      const commit = !cancelled && offset * sign > 0 && shouldCommitSwipe(offset * sign, velocity * sign, Math.max(56, width * .28));
      const open = commit ? opening : !opening;
      if (shell) {
        shell.setAttribute("data-drawer-motion", "settle");
        shell.style.setProperty("--drawer-ease", SWIPE_SETTLE);
        render(open ? 1 : 0);
        timer = setTimeout(clear, 320);
      }
      if (commit) setOpen(open);
    },
  });
  return () => { dispose(); clear(); };
}
