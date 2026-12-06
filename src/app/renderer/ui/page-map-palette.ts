import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { useSyncExternalStore } from "react";
import type { MapStatus } from "./page-map-state.js";

export const PAGE_MAP_STATES = ["committed", "failed", "active", "pending", "unselected"] as const satisfies readonly MapStatus[];
export type PageMapPalette = Readonly<Record<MapStatus, string>>;
export const DEFAULT_PAGE_MAP_PALETTE: PageMapPalette = {
  committed: "#2563eb", failed: "#dc2626", active: "#d97706", pending: "#64748b", unselected: "#d1d5db",
};
export function resolvePageMapPalette(value: unknown): PageMapPalette {
  const candidate = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(PAGE_MAP_STATES.map(status => {
    const color = candidate[status];
    return [status, typeof color === "string" && /^#[\da-f]{6}$/i.test(color) ? color.toLowerCase() : DEFAULT_PAGE_MAP_PALETTE[status]];
  })) as PageMapPalette;
}

let palette: PageMapPalette | undefined;
const listeners = new Set<() => void>();
function getPalette(): PageMapPalette {
  if (palette) return palette;
  try { palette = resolvePageMapPalette(JSON.parse(readStored(STORAGE_KEYS.pageMapPalette) ?? "null")); }
  catch { palette = DEFAULT_PAGE_MAP_PALETTE; }
  return palette;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function save(value: unknown) {
  palette = resolvePageMapPalette(value);
  writeStored(STORAGE_KEYS.pageMapPalette, JSON.stringify(palette));
  for (const listener of listeners) listener();
}
/** Shared across the floating settings window and mounted paper screen. */
export function usePageMapColors() {
  const colors = useSyncExternalStore(subscribe, getPalette, () => DEFAULT_PAGE_MAP_PALETTE);
  return { colors, change: (status: MapStatus, color: string) => save({ ...getPalette(), [status]: color }),
    reset: () => save(DEFAULT_PAGE_MAP_PALETTE) };
}
