/**
 * Every `localStorage` key the renderer uses, in one module.
 *
 * Keep the YapExam preference namespace in one place. The rebrand starts
 * a fresh profile, without importing older application preferences.
 *
 * All access is wrapped: `localStorage` throws in a sandboxed/partitioned
 * context, and a preference is never worth crashing a viewer for.
 */

export const STORAGE_KEYS = {
  /** Appearance tokens (JSON object). */
  theme: "yapexam-theme",
  /** Locally saved custom theme presets (JSON array). */
  themePresets: "yapexam-theme-presets",
  /** Independent question-box appearance (JSON). */
  overlayPalette: "yapexam-overlay-palette",
  /** Physical page-map status colors (JSON). */
  pageMapPalette: "yapexam-page-map-palette",
  /** Viewer margin in px (number as string). */
  viewerMargin: "yapexam-viewer-margin",
  /** Display-only PDF inversion and saturation (JSON). */
  pdfDisplayFilter: "yapexam-pdf-display-filter",
  /** Number of adjacent PDF pages to pre-render. */
  pdfPreloadPages: "yapexam-pdf-preload-pages",
  /** Marking-scheme pane width in px (number as string). */
  schemePaneWidth: "yapexam-scheme-pane-width",
  /** Application UI language (`en` | `ms`). See `i18n.ts`. */
  appLanguage: "yapexam-language",
  holdShortcut: "yapexam-hold-shortcut",
  debugMode: "yapexam-debug-mode",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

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
