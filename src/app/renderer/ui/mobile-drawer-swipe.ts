import { bindInteractiveSwipe, resistSwipe, shouldCommitSwipe, SWIPE_SETTLE } from "./useInteractiveSwipe.js";

const BLOCKING_LAYER = '[aria-modal="true"], dialog[open], .modal-backdrop, .answer-discard, .scheme-repair, .practice-context, .floating-audio-orb[data-held="true"], .hold-to-talk[aria-pressed="true"], .app-shell[inert], .pdf-viewer[data-writing="true"], .question-paper[data-scheme-gesture]';
const OTHER_GESTURE = '.mobile-pdf-menu, .model-picker-menu, input, textarea, select, [data-gesture-exclude], .pdf-toolbar, .pdf-writing-toolbar, [role="slider"], [contenteditable]:not([contenteditable="false"]), [role="textbox"], .floating-audio-orb, .pdf-viewer[data-writing="true"], .answer-sheet-canvas, .scheme-selecting, .scheme-resize-handle, .mobile-panel-handle, .controls-pane';

function excludedTarget(target: Element): boolean {
  const shell = target.closest(".app-shell");
  if (!shell || target.closest(OTHER_GESTURE)) return true;
  // Home tiles and drawer rows are tap actions. Only a claimed drag suppresses their click.
  if (target.closest("button") && !target.closest(".mobile-drawer-backdrop") && !shell.querySelector(".home-page")) return true;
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
  let opening = false, sign = 1, width = 300, right = false;
  let shell: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserver | undefined;
  let expectedCollapsed: boolean;
  let active = false;
  const available = () => !document.querySelector(BLOCKING_LAYER) && getCollapsed() !== null;
  const clear = () => {
    active = false;
    clearTimeout(timer);
    observer?.disconnect();
    observer = undefined;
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
      const nextRight = fromRight();
      const nextSign = (nextRight ? -1 : 1) * (collapsed ? 1 : -1);
      if (nextSign !== direction) return false;
      clear();
      opening = collapsed;
      right = nextRight;
      sign = nextSign;
      active = true;
      shell = document.querySelector<HTMLElement>(".app-frame");
      const drawer = shell?.querySelector<HTMLElement>("#app-sidebar");
      width = drawer?.offsetWidth || 300;
      expectedCollapsed = collapsed;
      if (shell) {
        observer = new MutationObserver(() => {
          if (getCollapsed() !== expectedCollapsed || fromRight() !== right) clear();
        });
        observer.observe(shell, { attributes: true, attributeFilter: ["class", "inert"] });
        shell.setAttribute("data-drawer-motion", "drag");
      }
      render(opening ? 0 : 1);
      return true;
    },
    move: offset => {
      const advance = resistSwipe(Math.max(0, offset * sign), width) / width;
      render(opening ? advance : 1 - advance);
    },
    end: ({ offset, velocity, cancelled }) => {
      if (!active || getCollapsed() !== opening || fromRight() !== right) { clear(); return; }
      const commit = !cancelled && offset * sign > 0 && shouldCommitSwipe(offset * sign, velocity * sign, Math.max(56, width * .28));
      const open = commit ? opening : !opening;
      expectedCollapsed = !open;
      if (shell) {
        shell.setAttribute("data-drawer-motion", "settle");
        shell.style.setProperty("--drawer-ease", SWIPE_SETTLE);
        render(open ? 1 : 0);
        timer = setTimeout(clear, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320);
      }
      if (commit) setOpen(open);
    },
  });
  return () => { dispose(); clear(); };
}
