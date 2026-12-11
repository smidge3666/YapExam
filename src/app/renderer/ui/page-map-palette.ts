import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { createContext, useContext, useSyncExternalStore } from "react";
import { DEFAULT_THEME, DEFAULT_THEME_NAME, THEME_PRESETS, themeMode, type Theme } from "./palette.js";
import type { MapStatus } from "./page-map-state.js";

export const PAGE_MAP_STATES = ["committed", "paired", "failed", "active", "pending", "unselected"] as const satisfies readonly MapStatus[];
export type PageMapPalette = Readonly<Record<MapStatus, string>>;
type Overrides = Partial<PageMapPalette>;
const LEGACY_DEFAULTS: Partial<PageMapPalette> = {
  committed: "#2563eb", failed: "#dc2626", active: "#d97706", pending: "#64748b", unselected: "#d1d5db",
};
// LearnHarness semantic colors from the same pinned theme source as palette.ts.
// Each tuple is success, error, warning respectively.
const SEMANTICS: Readonly<Record<string, readonly [string, string, string]>> = {
  [DEFAULT_THEME_NAME]: ["#22c55e", "#ef4444", "#f59e0b"],
  "Catppuccin Latte": ["#40a02b", "#d20f39", "#df8e1d"],
  "Catppuccin Frappé": ["#a6d189", "#e78284", "#e5c890"],
  "Catppuccin Macchiato": ["#a6da95", "#ed8796", "#eed49f"],
  "Catppuccin Mocha": ["#a6e3a1", "#f38ba8", "#f9e2af"],
  "Rosé Pine": ["#9ccfd8", "#eb6f92", "#f6c177"],
  "Rosé Pine Dawn": ["#56949f", "#b4637a", "#ea9d34"],
  "Gruvbox Dark": ["#b8bb26", "#fb4934", "#fabd2f"],
  Ivory: ["#3f8f6b", "#c43d3d", "#b8822a"],
  Pastel: ["#4f8a46", "#c0533f", "#b8862c"],
  "NvChad Onedark": ["#98c379", "#e06c75", "#e7c787"],
};

export function themePageMapPalette(theme: Theme): PageMapPalette {
  // Saved custom copies of a built-in retain its semantic colors when possible.
  const matching = Object.entries(THEME_PRESETS).find(([, palette]) => palette.background === theme.background && palette.accent === theme.accent)?.[0];
  const [paired, failed, active] = (Object.hasOwn(SEMANTICS, theme.name) ? SEMANTICS[theme.name] : undefined)
    ?? (matching ? SEMANTICS[matching] : undefined)
    ?? (themeMode(theme) === "light" ? ["#3f8f6b", "#c43d3d", "#b8822a"] : SEMANTICS[DEFAULT_THEME_NAME]!);
  return { committed: themeMode(theme) === "light" ? "#2563eb" : "#60a5fa", paired, failed, active, pending: theme.muted, unselected: theme.panel };
}
export const DEFAULT_PAGE_MAP_PALETTE = themePageMapPalette(DEFAULT_THEME);
export const PageMapThemeContext = createContext<Theme>(DEFAULT_THEME);

function validatedOverrides(value: unknown): Overrides {
  const candidate = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(PAGE_MAP_STATES.flatMap(status => {
    const color = candidate[status];
    return typeof color === "string" && /^#[\da-f]{6}$/i.test(color) ? [[status, color.toLowerCase()]] : [];
  }));
}
export function resolvePageMapPalette(value: unknown, theme: Theme = DEFAULT_THEME): PageMapPalette {
  return { ...themePageMapPalette(theme), ...validatedOverrides(value) };
}
/** Old saves wrote every color, including untouched defaults. Only differences are overrides. */
export function readPageMapOverrides(value: unknown): Overrides {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (record.version === 2) return validatedOverrides(record.overrides);
  const legacy = validatedOverrides(record);
  return Object.fromEntries(PAGE_MAP_STATES.flatMap(status => legacy[status] && legacy[status] !== LEGACY_DEFAULTS[status]
    ? [[status, legacy[status]]] : []));
}

let overrides: Overrides | undefined;
const listeners = new Set<() => void>();
const EMPTY_OVERRIDES: Overrides = {};
function getOverrides(): Overrides {
  if (overrides) return overrides;
  try { overrides = readPageMapOverrides(JSON.parse(readStored(STORAGE_KEYS.pageMapPalette) ?? "null")); }
  catch { overrides = EMPTY_OVERRIDES; }
  return overrides;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function save(value: unknown) {
  overrides = validatedOverrides(value);
  writeStored(STORAGE_KEYS.pageMapPalette, JSON.stringify({ version: 2, overrides }));
  for (const listener of listeners) listener();
}
/** Shared across floating settings and mounted paper screen; theme changes need no storage write. */
export function usePageMapColors() {
  const theme = useContext(PageMapThemeContext);
  const custom = useSyncExternalStore(subscribe, getOverrides, () => EMPTY_OVERRIDES);
  const colors = resolvePageMapPalette(custom, theme);
  return { colors, change: (status: MapStatus, color: string) => save({ ...getOverrides(), [status]: color }),
    reset: () => save({}) };
}
