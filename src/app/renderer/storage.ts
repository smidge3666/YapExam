/**
 * Every `localStorage` key the renderer uses, in one module.
 *
 * Phase 1/2 grew these inline at each call site and the names diverged
 * (`spm-harness-viewer-margin` next to `spm.schemePaneWidth`). One module means
 * a key is renamed once, and a stale key is impossible to miss.
 *
 * All access is wrapped: `localStorage` throws in a sandboxed/partitioned
 * context, and a preference is never worth crashing a viewer for.
 */

export const STORAGE_KEYS = {
  /** Appearance tokens (JSON object). */
  theme: "spm-harness-theme",
  /** Independent question-box appearance (JSON). */
  overlayPalette: "spm-harness-overlay-palette",
  /** Viewer margin in px (number as string). */
  viewerMargin: "spm-harness-viewer-margin",
  /** Marking-scheme pane width in px (number as string). */
  schemePaneWidth: "spm-harness-scheme-pane-width",
  /** Application UI language (`en` | `ms`). See `i18n.ts`. */
  appLanguage: "spm-harness-language",
  holdShortcut: "spm-harness-hold-shortcut",
  debugMode: "spm-harness-debug-mode",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/**
 * Keys written by an earlier build. Read once, then rewritten under the current
 * name, so a rename never silently drops a user preference.
 */
const LEGACY_KEYS: Readonly<Record<string, string>> = {
  [STORAGE_KEYS.schemePaneWidth]: "spm.schemePaneWidth",
};

export function readStored(key: StorageKey, fallback: string | null = null): string | null {
  try {
    const value = localStorage.getItem(key);
    if (value !== null) return value;
    const legacy = LEGACY_KEYS[key];
    return legacy ? localStorage.getItem(legacy) : fallback;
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
