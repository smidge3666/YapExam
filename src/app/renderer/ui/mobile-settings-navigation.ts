export const SETTINGS_TABS = ["general", "appearance", "models", "providers", "agents", "schemas", "debug"] as const;
export type SettingsTab = typeof SETTINGS_TABS[number];

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], .cm-editor, .model-picker-menu, .settings-help';
const MODAL = 'dialog[open], .modal-backdrop:not(.settings-backdrop), .schema-discard-dialog, [data-settings-help-open]';
const SLOP = 6, DISTANCE = 56, DOMINANCE = 1.4;

export function adjacentSettingsTab(tab: SettingsTab, direction: 1 | -1): SettingsTab | undefined {
  return SETTINGS_TABS[SETTINGS_TABS.indexOf(tab) + direction];
}

export function revealSettingsTab(nav: HTMLElement, reducedMotion: boolean): void {
  nav.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView({
    inline: "center", block: "nearest", behavior: reducedMotion ? "auto" : "smooth",
  });
}

/** Recognize horizontal single-finger intent, leaving ordinary taps and
 * vertical/native control scrolling untouched. Navigation stays with the
 * caller so schema departure and pending saves use the same guarded path. */
export function bindMobileSettingsSwipe(content: HTMLElement, active: () => boolean, navigate: (direction: 1 | -1) => void): () => void {
  let current: { id: number; x: number; y: number; claimed: boolean } | null = null;
  let consumed = false;
  let suppressClickUntil = 0;
  const available = () => active() && !document.hidden && !document.querySelector(MODAL);
  const excluded = (target: Element) => {
    if (!content.contains(target) || target.closest(EDITABLE)) return true;
    for (let node: Element | null = target; node && node !== content; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowX)) return true;
    }
    return false;
  };
  const clear = () => { current = null; consumed = false; suppressClickUntil = 0; };
  const start = (event: TouchEvent) => {
    if (event.touches.length !== 1) { current = null; return; }
    clear();
    const touch = event.touches[0]!;
    if (!available() || event.defaultPrevented || !(touch.target instanceof Element) || excluded(touch.target)) return;
    current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, claimed: false };
  };
  const move = (event: TouchEvent) => {
    const gesture = current, touch = event.touches[0];
    if (!gesture) return;
    if (!available() || event.touches.length !== 1 || touch?.identifier !== gesture.id || event.defaultPrevented || !event.cancelable) {
      current = null; return;
    }
    const dx = Math.abs(touch.clientX - gesture.x), dy = Math.abs(touch.clientY - gesture.y);
    if (!gesture.claimed && Math.max(dx, dy) < SLOP) return;
    if (dx < SLOP || dx < dy * DOMINANCE) { current = null; return; }
    gesture.claimed = true;
    consumed = true;
    event.preventDefault();
  };
  const end = (event: TouchEvent) => {
    const gesture = current;
    current = null;
    if (!event.touches.length && consumed) {
      suppressClickUntil = event.timeStamp + 500;
      consumed = false;
    }
    if (!gesture?.claimed || event.touches.length || !available() || event.defaultPrevented || !event.cancelable) return;
    const touch = Array.from(event.changedTouches).find(t => t.identifier === gesture.id);
    if (!touch) return;
    const dx = touch.clientX - gesture.x, dy = Math.abs(touch.clientY - gesture.y);
    event.preventDefault();
    if (Math.abs(dx) >= DISTANCE && Math.abs(dx) >= dy * DOMINANCE) navigate(dx < 0 ? 1 : -1);
  };
  const pointerDown = () => { suppressClickUntil = 0; };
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
  window.addEventListener("click", click, true);
  window.addEventListener("blur", clear);
  window.addEventListener("yapexam:mobile-pause", clear);
  return () => {
    clear();
    window.removeEventListener("touchstart", start, true);
    window.removeEventListener("touchmove", move, true);
    window.removeEventListener("touchend", end, true);
    window.removeEventListener("touchcancel", clear, true);
    window.removeEventListener("pointerdown", pointerDown, true);
    window.removeEventListener("click", click, true);
    window.removeEventListener("blur", clear);
    window.removeEventListener("yapexam:mobile-pause", clear);
  };
}
