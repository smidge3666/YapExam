import { useSyncExternalStore } from "react";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";

export interface PdfDisplayPreferences {
  readonly invert: boolean;
  /** Percentage of original saturation. */
  readonly saturation: number;
  readonly contrast: number;
}

export const DEFAULT_PDF_DISPLAY: PdfDisplayPreferences = Object.freeze({ invert: false, saturation: 100, contrast: 100 });
export const MAX_PDF_SATURATION = 200;
export const MAX_PDF_CONTRAST = 200;

export function resolvePdfDisplayPreferences(raw: unknown): PdfDisplayPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_PDF_DISPLAY;
  const { invert, saturation, contrast } = raw as Partial<PdfDisplayPreferences>;
  return {
    invert: invert === true,
    saturation: typeof saturation === "number" && Number.isFinite(saturation)
      ? Math.min(MAX_PDF_SATURATION, Math.max(0, Math.round(saturation)))
      : DEFAULT_PDF_DISPLAY.saturation,
    contrast: typeof contrast === "number" && Number.isFinite(contrast)
      ? Math.min(MAX_PDF_CONTRAST, Math.max(0, Math.round(contrast))) : DEFAULT_PDF_DISPLAY.contrast,
  };
}

export function pdfDisplayFilterCss(preferences: PdfDisplayPreferences): string {
  const { invert, saturation, contrast } = resolvePdfDisplayPreferences(preferences);
  // Avoid a compositing filter entirely at the default settings.
  return invert || saturation !== 100 || contrast !== 100 ? `invert(${invert ? 1 : 0}) saturate(${saturation}%) contrast(${contrast}%)` : "none";
}

/** One device-local preference, shared by the independently mounted paper viewers. */
export function createPdfDisplayStore(read: () => string | null, write: (value: string) => void) {
  let current = DEFAULT_PDF_DISPLAY;
  try { current = resolvePdfDisplayPreferences(JSON.parse(read() ?? "null")); } catch { /* malformed preference */ }
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(patch: Partial<PdfDisplayPreferences>) {
      const next = resolvePdfDisplayPreferences({ ...current, ...patch });
      if (next.invert === current.invert && next.saturation === current.saturation && next.contrast === current.contrast) return;
      current = next;
      write(JSON.stringify(next));
      for (const listener of listeners) listener();
    },
  };
}

const store = createPdfDisplayStore(
  () => readStored(STORAGE_KEYS.pdfDisplayFilter),
  value => writeStored(STORAGE_KEYS.pdfDisplayFilter, value),
);

export const updatePdfDisplay = store.update;
export function usePdfDisplayPreferences(): PdfDisplayPreferences {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => DEFAULT_PDF_DISPLAY);
}
