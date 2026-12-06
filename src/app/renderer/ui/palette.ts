/**
 * The reference palette, sampled from the Learn Harness sidebar (the visual
 * reference this shell is modelled on) plus the YapExam shell.
 *
 * Why a TypeScript module and not only CSS custom properties: `App.tsx`
 * persists the appearance theme as a JSON object, so the defaults have to exist
 * as a value as well as as a stylesheet fallback. `styles.css` `:root` mirrors
 * these exact hex values — change one, change both.
 *
 * Nothing here is user-visible text.
 */
export const REFERENCE_PALETTE = {
  /** Sidebar surface (reference: #141414). */
  background: "#141414",
  /** Cards, popovers, dropdowns one step lighter than the sidebar. */
  panel: "#1c1c1c",
  /** Raised rows (selected subject, active pill). */
  raised: "#282c34",
  /** Hairlines (sidebar divider, control borders). */
  line: "#3a3a3a",
  /** Default glyph / inactive label. */
  muted: "#8d8d8d",
  /** Section labels, captions, dates. */
  dim: "#767676",
  /** Body text in the panel. */
  text: "#e6e6e6",
  /** Brand + focus. Deliberately muted: the reference has no accent colour. */
  accent: "#a0a0a0",
} as const;

/** A full palette: every surface and text tone, each a `#rrggbb` string. */
export type ReferencePalette = Record<keyof typeof REFERENCE_PALETTE, string>;

/**
 * Named appearance presets. The first one is the reference look and is what a
 * fresh profile gets; the others are the same geometry with a different hue, so
 * a user who wants colour keeps the layout.
 */
export const THEME_PRESETS: Readonly<Record<string, ReferencePalette>> = {
  Reference: REFERENCE_PALETTE,
  Neutral: {
    background: "#15171c",
    panel: "#1d2027",
    raised: "#292c34",
    line: "#30343d",
    muted: "#9196a3",
    dim: "#626874",
    text: "#e7e8ec",
    accent: "#8e86d8",
  },
  Sage: {
    background: "#151a19",
    panel: "#1d2423",
    raised: "#26302d",
    line: "#33403c",
    muted: "#8ca49d",
    dim: "#5f746f",
    text: "#e6ebe9",
    accent: "#7aa6a0",
  },
  Clay: {
    background: "#1b1716",
    panel: "#29201d",
    raised: "#332925",
    line: "#3f3430",
    muted: "#a89189",
    dim: "#7a635c",
    text: "#ece5e2",
    accent: "#b58c74",
  },
};

export type ThemePresetName = keyof typeof THEME_PRESETS;
export type Theme = ReferencePalette & { readonly name: string };

export const DEFAULT_THEME: Theme = { name: "Reference", ...REFERENCE_PALETTE };

/** Load a stored theme, filling any key a preset does not carry. */
export function resolveTheme(stored: unknown): Theme {
  if (!stored || typeof stored !== "object") return DEFAULT_THEME;
  const value = stored as Partial<Theme>;
  const named = typeof value.name === "string" && Object.hasOwn(THEME_PRESETS, value.name) ? THEME_PRESETS[value.name] : undefined;
  const base: Theme = { ...DEFAULT_THEME, ...(named ?? {}), name: typeof value.name === "string" ? value.name : "Reference" };
  const picked: Record<string, string> = { ...base };
  for (const key of Object.keys(REFERENCE_PALETTE) as (keyof ReferencePalette)[]) {
    const candidate = value[key];
    if (typeof candidate === "string" && /^#[0-9a-f]{6}$/i.test(candidate)) picked[key] = candidate;
  }
  return picked as unknown as Theme;
}

/** Custom names may not shadow built-in presets or the unsaved-edit label. */
export function validPresetName(name: string, existing: readonly Theme[]): boolean {
  const normalized = name.trim().toLowerCase();
  return normalized.length > 0 && normalized.length <= 64
    && !["custom", ...Object.keys(THEME_PRESETS).map(key => key.toLowerCase()),
      ...existing.map(preset => preset.name.toLowerCase())].includes(normalized);
}

export function resolveCustomPresets(stored: unknown): Theme[] {
  if (!Array.isArray(stored)) return [];
  const presets: Theme[] = [];
  for (const candidate of stored) {
    if (!candidate || typeof candidate !== "object" || typeof candidate.name !== "string"
      || !validPresetName(candidate.name, presets)) continue;
    presets.push(resolveTheme({ ...candidate, name: candidate.name.trim() }));
  }
  return presets;
}
