import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, REFERENCE_PALETTE, THEME_PRESETS, resolveTheme, themeMode, resolveCustomPresets, validPresetName } from "./palette.js";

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
