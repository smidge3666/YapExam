import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

export type PenPreferences = { size: number; color: string; pressure: boolean };
export const MIN_PEN_SIZE = 1;
export const MAX_PEN_SIZE = 12;
export const DEFAULT_PEN_PREFERENCES: Readonly<PenPreferences> = { size: 3, color: "#111111", pressure: true };

export function resolvePenPreferences(raw: unknown): PenPreferences {
  const v = raw && typeof raw === "object" ? raw as Partial<PenPreferences> : {};
  return {
    size: typeof v.size === "number" && Number.isFinite(v.size) ? Math.round(Math.max(MIN_PEN_SIZE, Math.min(MAX_PEN_SIZE, v.size)) * 2) / 2 : DEFAULT_PEN_PREFERENCES.size,
    color: typeof v.color === "string" && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color.toLowerCase() : DEFAULT_PEN_PREFERENCES.color,
    pressure: typeof v.pressure === "boolean" ? v.pressure : DEFAULT_PEN_PREFERENCES.pressure,
  };
}

export function readPenPreferences(): PenPreferences {
  try { return resolvePenPreferences(JSON.parse(readStored(STORAGE_KEYS.penPreferences) ?? "null")); }
  catch { return resolvePenPreferences(null); }
}
export function writePenPreferences(value: PenPreferences): void {
  writeStored(STORAGE_KEYS.penPreferences, JSON.stringify(value));
}
