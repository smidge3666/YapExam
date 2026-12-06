import { describe, expect, it } from "vitest";
import { DEFAULT_OVERLAY_PALETTE, OVERLAY_STATES, isOverlayHex, overlayBadgeInk,
  overlayPaletteVariables, resolveOverlayPalette, sharedOverlayOpacity, changeSharedOverlayOpacity, resetOverlayColors } from "./overlay-palette.js";

describe("question box appearance", () => {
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
