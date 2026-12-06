import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, resolveCustomPresets, validPresetName } from "./palette.js";

describe("custom theme presets", () => {
  it("round-trips a named custom palette independently of the active theme", () => {
    const preset = { ...DEFAULT_THEME, name: "Ocean", background: "#123456", accent: "#abcdef" };
    expect(resolveCustomPresets(JSON.parse(JSON.stringify([preset])))).toEqual([preset]);
  });
  it("rejects duplicate, blank, reserved and oversized names and normalizes invalid colors", () => {
    const presets = resolveCustomPresets([
      null, {}, { name: "Reference" }, { name: "CUSTOM" }, { name: "   " }, { name: "x".repeat(65) },
      { name: " Ocean ", background: "#123456", accent: "bad" }, { name: "ocean" },
    ]);
    expect(presets).toEqual([{ ...DEFAULT_THEME, name: "Ocean", background: "#123456" }]);
    expect(validPresetName(" OCEAN ", presets)).toBe(false);
    expect(validPresetName("Another", presets)).toBe(true);
    expect(resolveCustomPresets({ name: "Ocean" })).toEqual([]);
  });
});
