import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SettingsHelpLabel, settingsHelpPosition } from "./SettingsHelp.js";
import { dismissSettingsHelp } from "./settings-help-dismiss.js";

describe("Settings help", () => {
  it("renders a non-submitting help button separate from its setting's form label", () => {
    const html = renderToStaticMarkup(<form><SettingsHelpLabel label="Page scan" htmlFor="format" help="Retries use PNG." /><select id="format"><option>WebP</option></select></form>);
    expect(html).toContain('<label for="format">Page scan</label>');
    expect(html).toMatch(/<button type="button" class="settings-help-trigger" aria-label="Help: Page scan" aria-describedby="([^"]+)" aria-expanded="false"/);
    const descriptionId = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(html).toContain(`<span id="${descriptionId}" hidden="">Retries use PNG.</span>`);
    expect(html).not.toContain("settings-help-popup");
  });

  it.each([320, 360, 393, 430])("fits both sides and flips above a low anchor at %i CSS px", width => {
    const viewport = { left: 0, top: 0, width, height: 640 };
    for (const left of [0, width - 44]) {
      const upper = settingsHelpPosition({ left, right: left + 44, top: 50, bottom: 94 }, 100, viewport);
      expect(upper.left).toBeGreaterThanOrEqual(12);
      expect(upper.left + upper.width).toBeLessThanOrEqual(width - 12);
      expect(upper.top).toBe(100);
      const lower = settingsHelpPosition({ left, right: left + 44, top: 560, bottom: 604 }, 100, viewport);
      expect(lower.top + 100).toBeLessThan(560);
    }
  });

  it("clamps oversized help to the visual viewport, including keyboard occlusion", () => {
    const viewport = { left: 20, top: 40, width: 320, height: 180 };
    const result = settingsHelpPosition({ left: 40, right: 84, top: 120, bottom: 164 }, 500, viewport);
    expect(result).toEqual({ left: 32, top: 52, width: 296, maxHeight: 156 });
  });

  it("dismisses only the visible topmost help, without clicking its setting", () => {
    const makeButton = (hidden = false) => ({
      getClientRects: () => [1], closest: () => hidden ? {} : null,
      dispatchEvent: vi.fn(), click: vi.fn(),
    });
    const older = makeButton(), active = makeButton(), hidden = makeButton(true);
    const doc = { querySelectorAll: () => [older, active, hidden] } as unknown as Document;
    expect(dismissSettingsHelp(doc)).toBe(true);
    expect(active.dispatchEvent.mock.calls[0]?.[0].type).toBe("yapexam:settings-help-dismiss");
    expect(active.click).not.toHaveBeenCalled();
    expect(older.dispatchEvent).not.toHaveBeenCalled();
    expect(hidden.dispatchEvent).not.toHaveBeenCalled();
    expect(dismissSettingsHelp({ querySelectorAll: () => [hidden] } as unknown as Document)).toBe(false);
  });
});
