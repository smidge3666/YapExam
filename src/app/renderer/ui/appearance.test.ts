import { describe, expect, it, vi } from "vitest";
import { DEFAULT_THEME, REFERENCE_PALETTE, THEME_PRESETS, resolveTheme, themeMode, resolveCustomPresets, validPresetName } from "./palette.js";
import { DEFAULT_OVERLAY_PALETTE, OVERLAY_STATES, isOverlayHex, overlayBadgeInk, overlayPaletteVariables, readOverlayPalette, resolveOverlayPalette, sharedOverlayOpacity, changeSharedOverlayOpacity, resetOverlayColors } from "./overlay-palette.js";

describe("custom theme presets", () => {
  it("round-trips a named custom palette independently of the active theme", () => {
    const preset = { ...DEFAULT_THEME, name: "Ocean", background: "#123456", accent: "#abcdef" };
    expect(resolveCustomPresets(JSON.parse(JSON.stringify([preset])))).toEqual([preset]);
  });
  it("rejects duplicate, blank, reserved and oversized names and normalizes invalid colors", () => {
    const presets = resolveCustomPresets([
      null, {}, { name: "Reference" }, { name: "learnharness dark" }, { name: "CUSTOM" }, { name: "   " }, { name: "x".repeat(65) },
      { name: " Ocean ", background: "#123456", accent: "bad" }, { name: "ocean" },
    ]);
    expect(presets).toEqual([{ ...DEFAULT_THEME, name: "Ocean", background: "#123456" }]);
    expect(validPresetName(" OCEAN ", presets)).toBe(false);
    expect(validPresetName("Another", presets)).toBe(true);
    expect(resolveCustomPresets({ name: "Ocean" })).toEqual([]);
  });
});


describe("LearnHarness theme catalog", () => {
  it("keeps learnharness dark as the dark default and offers every other upstream theme", () => {
    expect(DEFAULT_THEME).toEqual({ name: "learnharness dark", ...REFERENCE_PALETTE });
    expect(Object.keys(THEME_PRESETS)).toEqual([
      "learnharness dark", "Catppuccin Latte", "Catppuccin Frappé", "Catppuccin Macchiato", "Catppuccin Mocha",
      "Rosé Pine", "Rosé Pine Dawn", "Gruvbox Dark", "Ivory", "Pastel", "NvChad Onedark",
    ]);
    expect(Object.entries(THEME_PRESETS).filter(([, palette]) => themeMode(palette) === "light").map(([name]) => name))
      .toEqual(["Catppuccin Latte", "Rosé Pine Dawn", "Ivory", "Pastel"]);
    for (const [name, palette] of Object.entries(THEME_PRESETS)) {
      expect(Object.values(palette).every(color => /^#[0-9a-f]{6}$/.test(color))).toBe(true);
      expect(resolveTheme({ name })).toEqual({ name, ...palette });
      expect(resolveTheme(JSON.parse(JSON.stringify({ name, ...palette })))).toEqual({ name, ...palette });
    }
    expect(THEME_PRESETS["Catppuccin Mocha"]?.accent).toBe("#cba6f7");
    expect(THEME_PRESETS["Ivory"]?.background).toBe("#faf9f5");
    expect(themeMode(DEFAULT_THEME)).toBe("dark");
  });
  it("migrates the old Reference name while preserving edits", () => {
    expect(resolveTheme({ name: "Reference" })).toEqual(DEFAULT_THEME);
    expect(resolveTheme({ name: "Reference", accent: "#abcdef" })).toEqual({ ...DEFAULT_THEME, accent: "#abcdef" });
    expect(validPresetName("REFERENCE", [])).toBe(false);
    expect(validPresetName("LearnHarness Dark", [])).toBe(false);
  });
  it("migrates retired built-ins without deleting genuine custom palettes", () => {
    for (const name of ["Neutral", "Sage", "Clay"]) {
      expect(resolveTheme({ name, background: "#123456" })).toEqual(DEFAULT_THEME);
    }
    const custom = { ...DEFAULT_THEME, name: "My light", background: "#ffffff", text: "#222222" };
    expect(resolveTheme(custom)).toEqual(custom);
    expect(themeMode(custom)).toBe("light");
    expect(resolveCustomPresets([custom])).toEqual([custom]);
  });
});

describe("question box appearance", () => {
  it("uses faint ungraded boxes for fresh, reset and previously saved defaults", () => {
    const defaults = resolveOverlayPalette(null);
    expect(defaults.ungraded).toMatchObject({ borderOpacity: 10, fillOpacity: 10 });
    const legacy = { ...defaults, ungraded: { ...defaults.ungraded, borderOpacity: 100, fillOpacity: 3 } };
    const getItem = vi.fn<() => string | null>().mockReturnValue(null);
    vi.stubGlobal("localStorage", { getItem });
    try {
      expect(readOverlayPalette()).toEqual(defaults);
      getItem.mockReturnValue(JSON.stringify(legacy));
      expect(readOverlayPalette()).toEqual(defaults);
      for (const custom of [
        changeSharedOverlayOpacity(legacy, "fillOpacity", 3),
        changeSharedOverlayOpacity(legacy, "fillOpacity", 40),
        { ...legacy, ungraded: { ...legacy.ungraded, border: "#123456" } },
      ]) {
        getItem.mockReturnValue(JSON.stringify(custom));
        expect(readOverlayPalette()).toEqual(custom);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("preserves the default palette for absent, corrupt or incomplete settings", () => {
    for (const raw of [null, 3, [], "corrupt", {}]) expect(resolveOverlayPalette(raw)).toEqual(DEFAULT_OVERLAY_PALETTE);
    const resolved = resolveOverlayPalette({ full: { border: "#ABCDEF" } });
    expect(resolved.full).toEqual({ ...DEFAULT_OVERLAY_PALETTE.full, border: "#abcdef" });
    for (const kind of OVERLAY_STATES.filter(kind => kind !== "full")) expect(resolved[kind]).toEqual(DEFAULT_OVERLAY_PALETTE[kind]);
  });
  it("validates colors, clamps opacity, and never accepts arbitrary CSS", () => {
    const result = resolveOverlayPalette({
      full: { border: "url(https://example.invalid)", fill: "#ABCDEF", borderOpacity: 123, fillOpacity: -12, extra: "anything" },
      partial: { border: "#123", fill: "red", borderOpacity: "45", fillOpacity: NaN },
      unknown: { border: "#000000" },
    });
    expect(result.full).toEqual({ border: "#166534", fill: "#abcdef", borderOpacity: 100, fillOpacity: 0 });
    expect(result.partial).toEqual(DEFAULT_OVERLAY_PALETTE.partial);
    expect(Object.keys(result)).toEqual([...OVERLAY_STATES]);
    expect(isOverlayHex("#00AAff")).toBe(true);
    expect(isOverlayHex("#00AAff80")).toBe(false);
  });
  it("round-trips independent border and fill values and opacities for all states", () => {
    const customized = resolveOverlayPalette(Object.fromEntries(OVERLAY_STATES.map((kind, i) => [kind, {
      border: "#" + String(i + 1).repeat(6), fill: "#" + String(9 - i).repeat(6), borderOpacity: i * 23, fillOpacity: 100 - i * 21,
    }])));
    expect(resolveOverlayPalette(JSON.parse(JSON.stringify(customized)))).toEqual(customized);
    const variables = overlayPaletteVariables(customized);
    for (const kind of OVERLAY_STATES) {
      const s = customized[kind];
      expect(variables["--grade-" + kind + "-border"]).toBe(s.border);
      expect(variables["--grade-" + kind + "-fill"]).toBe(s.fill);
      expect(variables["--grade-" + kind + "-border-opacity"]).toBe(s.borderOpacity + "%");
      expect(variables["--grade-" + kind + "-fill-opacity"]).toBe(s.fillOpacity + "%");
    }
  });
  it("keeps the opaque score badge legible independently of the border and fill opacity", () => {
    expect(overlayBadgeInk("#000000")).toBe("#ffffff");
    expect(overlayBadgeInk("#ffffff")).toBe("#000000");
    expect(overlayBadgeInk("#121233")).toBe("#ffffff");
    expect(overlayBadgeInk("#fef08a")).toBe("#000000");
    expect(overlayPaletteVariables(resolveOverlayPalette({ full: { fill: "#121233", fillOpacity: 0 } }))["--grade-full-badge-ink"]).toBe("#ffffff");
  });
  it("preserves divergent legacy opacity until each shared setting changes", () => {
    const old = resolveOverlayPalette({ full: { border: "#112233", borderOpacity: 40, fillOpacity: 25 } });
    expect(sharedOverlayOpacity(old, "borderOpacity")).toBeNull();
    expect(sharedOverlayOpacity(old, "fillOpacity")).toBeNull();
    const changed = changeSharedOverlayOpacity(old, "borderOpacity", 60);
    expect(sharedOverlayOpacity(changed, "borderOpacity")).toBe(60);
    for (const kind of OVERLAY_STATES) expect(changed[kind]).toEqual({ ...old[kind], borderOpacity: 60 });
    const both = changeSharedOverlayOpacity(changed, "fillOpacity", 45);
    expect(sharedOverlayOpacity(both, "fillOpacity")).toBe(45);
    expect(resetOverlayColors(both, "full")).toEqual({ ...both, full: { ...DEFAULT_OVERLAY_PALETTE.full, borderOpacity: 60, fillOpacity: 45 } });
  });
});
