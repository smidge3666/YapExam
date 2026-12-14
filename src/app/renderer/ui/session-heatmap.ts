import { useSyncExternalStore } from "react";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

export type HeatmapRange = "auto" | 30 | 60 | 90;
export type HeatmapDays = 30 | 60 | 90 | 365;
export interface HeatmapPreferences {
  enabled: boolean;
  days: HeatmapRange;
  color: string | null;
  mondayFirst: boolean;
}
export const DEFAULT_HEATMAP: HeatmapPreferences = { enabled: true, days: "auto", color: null, mondayFirst: true };

export function resolveHeatmap(value: unknown): HeatmapPreferences {
  const v = value && typeof value === "object" ? value as Partial<HeatmapPreferences> : {};
  return {
    enabled: typeof v.enabled === "boolean" ? v.enabled : true,
    days: v.days === "auto" || v.days === 30 || v.days === 60 || v.days === 90 ? v.days : "auto",
    color: typeof v.color === "string" && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : null,
    mondayFirst: typeof v.mondayFirst === "boolean" ? v.mondayFirst : true,
  };
}
function load(): HeatmapPreferences {
  try { return resolveHeatmap(JSON.parse(readStored(STORAGE_KEYS.sessionHeatmap) ?? "null")); }
  catch { return { ...DEFAULT_HEATMAP }; }
}
export function createHeatmapStore(read: () => HeatmapPreferences, write: (value: string) => void) {
  let value = resolveHeatmap(read());
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    update(next: HeatmapPreferences) {
      value = resolveHeatmap(next);
      write(JSON.stringify(value));
      for (const listener of listeners) listener();
    },
  };
}
const store = createHeatmapStore(load, value => writeStored(STORAGE_KEYS.sessionHeatmap, value));
export const updateHeatmap = store.update;
export function useHeatmap() { return useSyncExternalStore(store.subscribe, store.getSnapshot, () => DEFAULT_HEATMAP); }

type SessionDate = { id: string; subjectId: string; createdAt: string };
export function localDay(date: Date): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
export function heatLevel(count: number): number {
  return count <= 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 3 : 4;
}
export function buildSessionCalendar(sessions: readonly SessionDate[], now: Date, days: HeatmapDays, mondayFirst: boolean) {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const session of sessions) {
    const timestamp = new Date(session.createdAt);
    if (!Number.isFinite(timestamp.getTime()) || timestamp > now) continue;
    const id = JSON.stringify([session.subjectId, session.id]);
    if (seen.has(id)) continue;
    seen.add(id);
    const key = localDay(timestamp);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1, 12);
  const offset = (start.getDay() + (mondayFirst ? 6 : 0)) % 7;
  const cells = Array.from({ length: days }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index, 12);
    const key = localDay(date);
    return { key, date, count: counts.get(key) ?? 0, week: Math.floor((offset + index) / 7), weekday: (offset + index) % 7 };
  });
  return { cells, weeks: Math.ceil((offset + days) / 7), total: cells.reduce((sum, cell) => sum + cell.count, 0) };
}
