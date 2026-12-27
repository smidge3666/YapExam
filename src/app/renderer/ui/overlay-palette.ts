/** Device-local presentation only. These values never determine the grade. */
import { readStored, STORAGE_KEYS } from "../storage.js";

export const OVERLAY_STATES = ["full", "partial", "zero", "unknownMax", "ungraded"] as const;
export type OverlayState = typeof OVERLAY_STATES[number];
export type OverlayStyle = Readonly<{ border: string; fill: string; borderOpacity: number; fillOpacity: number }>;
export type OverlayPalette = Readonly<Record<OverlayState, OverlayStyle>>;

export const DEFAULT_OVERLAY_PALETTE: OverlayPalette = {
  full: { border: "#166534", fill: "#dcfce7", borderOpacity: 100, fillOpacity: 15 },
  partial: { border: "#854d0e", fill: "#fef08a", borderOpacity: 100, fillOpacity: 15 },
  zero: { border: "#991b1b", fill: "#fee2e2", borderOpacity: 100, fillOpacity: 15 },
  unknownMax: { border: "#525252", fill: "#dddddd", borderOpacity: 100, fillOpacity: 15 },
  ungraded: { border: "#7f7f7f", fill: "#ffffff", borderOpacity: 10, fillOpacity: 10 },
};

export const isOverlayHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const opacity = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value)
  ? Math.round(Math.min(100, Math.max(0, value))) : fallback;

/** Pick only known properties; tolerate older, incomplete or malformed preferences. */
export function resolveOverlayPalette(stored: unknown): OverlayPalette {
  const value = object(stored);
  return Object.fromEntries(OVERLAY_STATES.map(kind => {
    const base = DEFAULT_OVERLAY_PALETTE[kind], candidate = object(value[kind]);
    return [kind, {
      border: isOverlayHex(candidate.border) ? candidate.border.toLowerCase() : base.border,
      fill: isOverlayHex(candidate.fill) ? candidate.fill.toLowerCase() : base.fill,
      borderOpacity: opacity(candidate.borderOpacity, base.borderOpacity),
      fillOpacity: opacity(candidate.fillOpacity, base.fillOpacity),
    }];
  })) as OverlayPalette;
}

export function readOverlayPalette(): OverlayPalette {
  try {
    const palette = resolveOverlayPalette(JSON.parse(readStored(STORAGE_KEYS.overlayPalette) ?? "null"));
    // Older versions persisted the entire palette even when the user never opened Settings.
    // A shared slider edit also updates graded states, so leave those choices intact.
    const { border, fill, borderOpacity, fillOpacity } = palette.ungraded;
    const defaults = DEFAULT_OVERLAY_PALETTE.ungraded;
    if (border === defaults.border && fill === defaults.fill && borderOpacity === 100 && fillOpacity === 3 &&
        OVERLAY_STATES.every(kind => kind === "ungraded" ||
          (palette[kind].borderOpacity === DEFAULT_OVERLAY_PALETTE[kind].borderOpacity &&
           palette[kind].fillOpacity === DEFAULT_OVERLAY_PALETTE[kind].fillOpacity))) {
      return { ...palette, ungraded: defaults };
    }
    return palette;
  }
  catch { return resolveOverlayPalette(null); }
}

export type OverlayOpacity = "borderOpacity" | "fillOpacity";

/** Retain legacy per-state values until the corresponding shared control changes. */
export function sharedOverlayOpacity(palette: OverlayPalette, key: OverlayOpacity): number | null {
  const value = palette.full[key];
  return OVERLAY_STATES.every(kind => palette[kind][key] === value) ? value : null;
}

export function changeSharedOverlayOpacity(palette: OverlayPalette, key: OverlayOpacity, value: number): OverlayPalette {
  return resolveOverlayPalette(Object.fromEntries(OVERLAY_STATES.map(kind => [kind, { ...palette[kind], [key]: value }])));
}

export function resetOverlayColors(palette: OverlayPalette, kind: OverlayState): OverlayPalette {
  const { border, fill } = DEFAULT_OVERLAY_PALETTE[kind];
  return { ...palette, [kind]: { ...palette[kind], border, fill } };
}

/** Opaque score badges stay legible even when a user chooses transparent or very dark fills. */
export function overlayBadgeInk(fill: string): "#000000" | "#ffffff" {
  const linear = [1, 3, 5].map(i => {
    const channel = parseInt(fill.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#000000" : "#ffffff";
}

/** Only the validated palette reaches CSS custom properties, never arbitrary CSS. */
export function overlayPaletteVariables(palette: OverlayPalette): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const kind of OVERLAY_STATES) {
    const style = palette[kind], prefix = "--grade-" + kind;
    vars[prefix + "-border"] = style.border;
    vars[prefix + "-fill"] = style.fill;
    vars[prefix + "-border-opacity"] = style.borderOpacity + "%";
    vars[prefix + "-fill-opacity"] = style.fillOpacity + "%";
    vars[prefix + "-badge-ink"] = overlayBadgeInk(style.fill);
  }
  return vars;
}
