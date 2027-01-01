export const STORAGE_KEYS = {
  /** Appearance tokens (JSON object). */
  theme: "yapexam-theme",
  /** Locally saved custom theme presets (JSON array). */
  themePresets: "yapexam-theme-presets",
  /** Device-local update schedule and dismissed release, excluded from SAF. */
  updatePrefs: "yapexam-update-prefs",
  /** Independent question-box appearance (JSON). */
  overlayPalette: "yapexam-overlay-palette",
  /** Physical page-map status colors (JSON). */
  pageMapPalette: "yapexam-page-map-palette",
  sessionHeatmap: "yapexam-session-heatmap",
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
  drawingShortcuts: "yapexam-drawing-shortcuts",
  questionShortcuts: "yapexam-question-shortcuts",
  penPreferences: "yapexam-pen-preferences",
  choiceLayout: "yapexam-choice-layout",
  debugMode: "yapexam-debug-mode",
  animationSpeed: "yapexam-animation-speed",
  soundEffects: "yapexam-sound-effects",
  suppressNotifications: "yapexam-suppress-notifications",
  pdfMetrics: "yapexam-pdf-metrics",
  /** Practice FSRS scheduling preferences (JSON). */
  practiceFsrs: "yapexam-practice-fsrs",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];
