import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SettingsSelect } from "./SettingsSelect.js";
import { DrawingPreferenceControls } from "./AnswerPreferences.js";
import { compactAnswerPlaceholder } from "./AnswerPanel.js";
import { ThemePresets } from "./ThemePresets.js";
import { SessionHeatmapSettings } from "./SessionHeatmap.js";
import { NativePrompt } from "./PiNativeSettings.js";
import { DEFAULT_THEME, THEME_PRESETS } from "./palette.js";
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
  it.each([true, false])("associates labels without wrapping the picker or its options (mobile=%s)", mobile => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: String(mobile) } } });
    try {
      const cases = [
        [renderToStaticMarkup(<ThemePresets theme={DEFAULT_THEME} setTheme={vi.fn()} />), ["theme-preset-setting"]],
        [renderToStaticMarkup(<SessionHeatmapSettings />), ["heatmap-range-setting", "heatmap-first-day-setting"]],
        [renderToStaticMarkup(<NativePrompt prompt={{id:"fixture",kind:"select",message:"Choose",options:[{id:"choice",label:"Choice"}]}} busy={false} language="en" onAction={vi.fn()} />), ["native-prompt-value"]],
      ] as const;
      const heatmap = renderToStaticMarkup(<SessionHeatmapSettings />);
      expect(heatmap).toContain("Automatic");
      expect(heatmap).toContain(mobile ? 'data-value="auto"' : '<option value="auto" selected="">Automatic</option>');
      for (const [html, ids] of cases) {
        for (const id of ids) {
          expect(html).toMatch(new RegExp('<label for="' + id + '">[^<]+</label>'));
          expect(html).toMatch(new RegExp('<' + (mobile ? 'button' : 'select') + '[^>]*id="' + id + '"'));
        }
        for (const label of html.matchAll(/<label(?:\s[^>]*)?>[\s\S]*?<\/label>/g)) {
          expect(label[0]).not.toContain('class="model-picker');
          expect(label[0]).not.toContain("<select");
        }
      }
    } finally { vi.unstubAllGlobals(); }
  });
  it("forwards the supplied click handler to the mobile picker wrapper", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    try {
      const onClick = vi.fn();
      const picker = SettingsSelect({label:"Policy",value:"reported",onClick,onValueChange:vi.fn(),children:<option value="reported">Reported</option>});
      expect(picker.props.onClick).toBe(onClick);
      const event = {stopPropagation:vi.fn(),preventDefault:vi.fn()};
      picker.props.onClick(event);
      expect(onClick).toHaveBeenCalledExactlyOnceWith(event);
    } finally { vi.unstubAllGlobals(); }
  });
  it("uses printed question ID and resolved marks without inventing a missing allocation", () => {
    const unit = {...emptyUnit("q"), printedUnitId: "1(b)", questionMarks: 2};
    expect(compactAnswerPlaceholder(unit, "q")).toBe("1B (2M)");
    expect(compactAnswerPlaceholder({...unit, printedUnitId: "5(c)(ii)"}, "q")).toBe("5C(II) (2M)");
    expect(compactAnswerPlaceholder({...unit, questionMarks: null}, "q")).toBe("1B");
    expect(compactAnswerPlaceholder({...unit, printedUnitId: undefined}, "q")).toBe("Q (2M)");
  });
  it("renders visual theme swatch cards reflecting the active preset", () => {
    const html = renderToStaticMarkup(<ThemePresets theme={DEFAULT_THEME} setTheme={vi.fn()} />);
    expect(html).toContain('class="theme-swatch-grid"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('title="Catppuccin Mocha"');
    expect(html).toContain('title="Rosé Pine"');
  });
  it("applies the chosen preset when its swatch is clicked", () => {
    const setTheme = vi.fn();
    const name = "Rosé Pine";
    let click: (() => void) | undefined;
    // Capture the button handler during server rendering in the Node test environment.
    function Capture() {
      const presets = ThemePresets({ theme: DEFAULT_THEME, setTheme });
      for (const group of Children.toArray(presets.props.children)) {
        if (!isValidElement<{ className: string; children: ReactNode }>(group) || group.props.className !== "theme-swatch-grid") continue;
        for (const button of Children.toArray(group.props.children)) {
          if (isValidElement<{ title: string; onClick: () => void }>(button) && button.type === "button" && button.props.title === name) {
            click = button.props.onClick;
          }
        }
      }
      return presets;
    }
    renderToStaticMarkup(<Capture />);
    expect(setTheme).not.toHaveBeenCalled();
    expect(click).toBeTypeOf("function");
    click!();
    expect(setTheme).toHaveBeenCalledExactlyOnceWith({ name, ...THEME_PRESETS[name] });
  });
});
