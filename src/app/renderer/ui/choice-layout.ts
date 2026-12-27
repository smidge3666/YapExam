import type { CSSProperties } from "react";
import { readStored, STORAGE_KEYS } from "../storage.js";

export const DEFAULT_CHOICE_LAYOUT = { left: false, invertSwipe: false, x: 20, y: 20, curve: 17 };
export type ChoiceLayout = typeof DEFAULT_CHOICE_LAYOUT;
export const layoutLimits = { x: 140, y: 100, curve: 64 };

export function readChoiceLayout(): ChoiceLayout {
  try {
    const value = JSON.parse(readStored(STORAGE_KEYS.choiceLayout) ?? "{}");
    const number = (key: keyof typeof layoutLimits) => Number.isInteger(value?.[key])
      ? Math.max(0, Math.min(layoutLimits[key], value[key])) : DEFAULT_CHOICE_LAYOUT[key];
    return { left: value?.left === true, invertSwipe: value?.invertSwipe === true, x: number("x"), y: number("y"), curve: number("curve") };
  } catch {
    return DEFAULT_CHOICE_LAYOUT;
  }
}

export function choiceLayoutStyle(layout: ChoiceLayout): CSSProperties {
  return {
    "--arc-inset": layout.x + "px",
    "--arc-height": layout.y / 100,
    "--arc-bend": (layout.left ? -1 : 1) * layout.curve + "px",
  } as CSSProperties;
}
