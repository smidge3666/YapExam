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

/** Determine native control appearance from the actual background, including custom edits. */
export function themeMode(palette: Pick<ReferencePalette, "background">): "dark" | "light" {
  const rgb = palette.background.slice(1).match(/../g)!.map(channel => parseInt(channel, 16) / 255);
  const linear = rgb.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722 > 0.179 ? "light" : "dark";
}

function mix(a: string, b: string, fraction: number): string {
  return "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - fraction)
    + parseInt(b.slice(i, i + 2), 16) * fraction).toString(16).padStart(2, "0")).join("");
}

/** LearnHarness palette color data, pinned to 58553c6a980ac0f396524c7ae462cf497d0dbd29.
 * Adapted independently to YapExam's eight editable tokens. The learnharness dark preset replaces upstream Default.
 * Columns: background, surface, border, text, secondary text, accent.
 * https://github.com/amosblomqvist/learnharness/blob/58553c6a980ac0f396524c7ae462cf497d0dbd29/src/core/themes.ts
 */
function adapt(background: string, panel: string, line: string, text: string, muted: string, accent: string): ReferencePalette {
  return { background, panel, line, text, muted, accent,
    raised: mix(panel, line, 0.55), dim: mix(muted, text, 0.25) };
}

export const DEFAULT_THEME_NAME = "learnharness dark";

export const THEME_PRESETS: Readonly<Record<string, ReferencePalette>> = {
  [DEFAULT_THEME_NAME]: REFERENCE_PALETTE,
  "Catppuccin Latte": adapt("#eff1f5", "#e6e9ef", "#ccd0da", "#4c4f69", "#6c6f85", "#8839ef"),
  "Catppuccin Frappé": adapt("#303446", "#414559", "#51576d", "#c6d0f5", "#a5adce", "#ca9ee6"),
  "Catppuccin Macchiato": adapt("#24273a", "#363a4f", "#494d64", "#cad3f5", "#a5adcb", "#c6a0f6"),
  "Catppuccin Mocha": adapt("#1e1e2e", "#313244", "#45475a", "#cdd6f4", "#a6adc8", "#cba6f7"),
  "Rosé Pine": adapt("#191724", "#1f1d2e", "#403d52", "#e0def4", "#908caa", "#c4a7e7"),
  "Rosé Pine Dawn": adapt("#faf4ed", "#fffaf3", "#dfdad9", "#575279", "#797593", "#907aa9"),
  "Gruvbox Dark": adapt("#282828", "#32302f", "#504945", "#ebdbb2", "#a89984", "#fe8019"),
  Ivory: adapt("#faf9f5", "#f0eee6", "#e0ddd2", "#3d3d3a", "#83827d", "#d97757"),
  Pastel: adapt("#f2f0e8", "#e8e6dc", "#d6d3c6", "#4a4842", "#8f8b80", "#4f8a46"),
  "NvChad Onedark": adapt("#1e222a", "#282c34", "#42464e", "#abb2bf", "#565c64", "#61afef"),
};

const RETIRED_PRESETS = new Set(["Neutral", "Sage", "Clay"]);

export type ThemePresetName = keyof typeof THEME_PRESETS;
export type Theme = ReferencePalette & { readonly name: string };

export const DEFAULT_THEME: Theme = { name: DEFAULT_THEME_NAME, ...REFERENCE_PALETTE };

/** Load a stored theme, filling any key a preset does not carry. */
export function resolveTheme(stored: unknown): Theme {
  if (!stored || typeof stored !== "object") return DEFAULT_THEME;
  const value = stored as Partial<Theme>;
  if (typeof value.name === "string" && RETIRED_PRESETS.has(value.name)) return DEFAULT_THEME;
  const name = typeof value.name === "string" && value.name !== "Reference" ? value.name : DEFAULT_THEME_NAME;
  const named = Object.hasOwn(THEME_PRESETS, name) ? THEME_PRESETS[name] : undefined;
  const base: Theme = { ...DEFAULT_THEME, ...(named ?? {}), name };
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
    && !["custom", "reference", ...Array.from(RETIRED_PRESETS, key => key.toLowerCase()), ...Object.keys(THEME_PRESETS).map(key => key.toLowerCase()),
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
