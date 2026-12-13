import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SettingsSelect } from "./SettingsSelect.js";
import { DrawingPreferenceControls } from "./AnswerPreferences.js";
import { compactAnswerPlaceholder } from "./AnswerPanel.js";
import { emptyUnit } from "@shared/gradable-unit.js";

describe("mobile settings selectors", () => {
  const element = <SettingsSelect label="Preset" id="preset" value="2" onValueChange={vi.fn()}>
    <optgroup label="Light"><option value="1" disabled>Ivory</option></optgroup>
    <optgroup label="Dark"><option value="2">Dark</option></optgroup>
  </SettingsSelect>;
  it("retains the native desktop select", () => {
    const html = renderToStaticMarkup(element);
    expect(html).toContain('<select id="preset">');
    expect(html).toContain('value="2" selected=""');
    expect(html).not.toContain("model-picker");
  });
  it("uses the shared click-only picker with grouped and disabled choices on mobile", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    try {
      const html = renderToStaticMarkup(element);
      expect(html).not.toContain("<select");
      expect(html).toContain('id="preset"');
      expect(html).toContain('aria-label="Preset"');
      expect(html).toContain('data-value="2"');
      expect(html).toContain('class="model-picker-group">Light');
      expect(html).toMatch(/data-value="1"[^>]*disabled="">Ivory/);
      expect(html).toMatch(/data-value="2"[^>]*aria-selected="true">Dark/);
      const preferences = renderToStaticMarkup(<DrawingPreferenceControls />);
      expect(preferences).not.toContain("pen-shortcut-setting");
      expect(preferences).not.toContain("eraser-shortcut-setting");
      expect(preferences).toContain("Pen pressure sensitivity");
      expect(preferences).toContain("Stroke smoothing");
    } finally { vi.unstubAllGlobals(); }
  });
  it("uses printed question ID and resolved marks without inventing a missing allocation", () => {
    const unit = {...emptyUnit("q"), printedUnitId: "1(b)", questionMarks: 2};
    expect(compactAnswerPlaceholder(unit, "q")).toBe("1B (2M)");
    expect(compactAnswerPlaceholder({...unit, printedUnitId: "5(c)(ii)"}, "q")).toBe("5C(II) (2M)");
    expect(compactAnswerPlaceholder({...unit, questionMarks: null}, "q")).toBe("1B");
    expect(compactAnswerPlaceholder({...unit, printedUnitId: undefined}, "q")).toBe("Q (2M)");
  });
});
