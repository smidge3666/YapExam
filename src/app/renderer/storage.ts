/**
 * Every `localStorage` key the renderer uses, in one module.
 *
 * Keep the YapExam preference namespace in one place. The rebrand starts
 * a fresh profile, without importing older application preferences.
 *
 * All access is wrapped: `localStorage` throws in a sandboxed/partitioned
 * context, and a preference is never worth crashing a viewer for.
 */

import { STORAGE_KEYS, type StorageKey } from "@shared/storage-keys.js";
export { STORAGE_KEYS, type StorageKey };

export function readStored(key: StorageKey, fallback: string | null = null): string | null {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeStored(key: StorageKey, value: string): void {
  try {
    localStorage.setItem(key, value);
    if (key !== STORAGE_KEYS.updatePrefs && typeof document !== "undefined" && document.documentElement?.dataset.mobile === "true") {
      window.dispatchEvent(new Event("yapexam:ui-preferences-changed"));
    }
  } catch {
    // Blocked storage: the preference simply does not persist this run.
  }
}

/** Read a stored number, clamped into `[min, max]`. */
export function readStoredNumber(
  key: StorageKey,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(readStored(key));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** Independent boolean preferences, synchronously readable by event handlers. */
export function createBooleanPreference(read: () => string | null, write: (value: string) => void) {
  let value = read() === "true";
  let revision = 0;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    getRevision: () => revision,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(next: boolean) {
      const changed = next !== value;
      value = next;
      if (changed) revision++;
      write(String(next));
      if (changed) for (const listener of listeners) listener();
    },
  };
}

export const suppressNotificationsPreference = createBooleanPreference(
  () => readStored(STORAGE_KEYS.suppressNotifications),
  value => writeStored(STORAGE_KEYS.suppressNotifications, value),
);
export const pdfMetricsPreference = createBooleanPreference(
  () => readStored(STORAGE_KEYS.pdfMetrics),
  value => writeStored(STORAGE_KEYS.pdfMetrics, value),
);
