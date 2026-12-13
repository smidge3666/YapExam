import { bindInteractiveSwipe, shouldCommitSwipe, type SwipeDirection, type SwipeResult } from "./useInteractiveSwipe.js";
export const SETTINGS_TABS = ["general", "appearance", "models", "providers", "agents", "schemas", "debug"] as const;
export type SettingsTab = typeof SETTINGS_TABS[number];

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], .cm-editor, .model-picker-menu, .settings-help';
const MODAL = 'dialog[open], .modal-backdrop:not(.settings-backdrop), .schema-discard-dialog, [data-settings-help-open]';


export function adjacentSettingsTab(tab: SettingsTab, direction: 1 | -1): SettingsTab | undefined {
  return SETTINGS_TABS[SETTINGS_TABS.indexOf(tab) + direction];
}

export function settingsSwipeDisplacement(offset: number, direction: SwipeDirection, width: number): number {
  return Math.min(Math.max(0, offset * direction), Math.max(0, width)) * direction;
}

export function guardSettingsSwipeDeparture(
  tab: SettingsTab,
  departure: ((after: () => void) => void) | null,
  afterConfirmation: () => void,
): boolean {
  if ((tab !== "schemas" && tab !== "agents") || !departure) return true;
  // SchemaFiles calls immediately when clean and retains the callback for discard confirmation when dirty.
  let checking = true;
  let admitted = false;
  departure(() => {
    if (checking) admitted = true;
    else afterConfirmation();
  });
  checking = false;
  return admitted;
}

export function finishSettingsSwipe(commit: boolean, navigate: () => void, clear: (restoreNavigation: boolean) => void): void {
  if (commit) navigate();
  clear(!commit);
}

export function revealSettingsTab(nav: HTMLElement, reducedMotion: boolean): void {
  nav.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView({
    inline: "center", block: "nearest", behavior: reducedMotion ? "auto" : "smooth",
  });
}

export interface SettingsSwipeMotion {
  start: (direction: SwipeDirection) => boolean;
  move: (offset: number) => void;
  end: (result: SwipeResult) => void;
}

export function bindMobileSettingsSwipe(content: HTMLElement, active: () => boolean, navigate: (direction: 1 | -1) => void, motion?: SettingsSwipeMotion): () => void {
  const excluded = (target: Element) => {
    if (!content.contains(target) || target.closest(EDITABLE)) return true;
    for (let node: Element | null = target; node && node !== content; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(window.getComputedStyle(node).overflowX)) return true;
    }
    return false;
  };
  return bindInteractiveSwipe(window, {
    axis: "x",
    enabled: () => active() && !document.querySelector(MODAL),
    allow: target => !excluded(target),
    start: direction => motion?.start(direction) ?? true,
    move: offset => motion?.move(offset),
    end: result => {
      if (motion) motion.end(result);
      else if (!result.cancelled && shouldCommitSwipe(result.offset, result.velocity, 56)) navigate(result.offset < 0 ? 1 : -1);
    },
  });
}
