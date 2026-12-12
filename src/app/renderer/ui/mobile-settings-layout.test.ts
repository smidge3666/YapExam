import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./mobile.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const root = ':root[data-mobile="true"] ';
const rules = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  .filter(match => match[1]!.trim() === root + selector || match[1]!.trim().split(",").some(part => part.trim() === root + selector))
  .map(match => match[2]!).join("\n");

const radiusGroup = (radius: "pill" | "card") => [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  .filter(match => match[2]!.includes(`border-radius: var(--mobile-${radius}-radius);`))
  .flatMap(match => {
    const selector = match[1]!.trim();
    if (!selector.startsWith(root + ":is(") || !selector.endsWith(")")) return [];
    return selector.slice(root.length + 4, -1).split(",").map(part => part.trim());
  });

describe("mobile settings layout", () => {
  it("bounds the settings viewport and keeps the tabs and content independently scrollable", () => {
    expect(rules(".settings-backdrop")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(rules(".settings-window")).toContain("max-width: 100%");
    expect(rules(".settings-window")).toContain("overflow: hidden");
    expect(rules(".settings-layout")).toMatch(/flex: 1 1 0;[\s\S]*min-width: 0;[\s\S]*min-height: 0;/);
    expect(rules(".settings-layout")).toContain("overflow: hidden");
    expect(rules(".settings-window > .page-bar")).toContain("flex: none");
    const tabs = rules(".settings-nav.tabs");
    expect(tabs).toContain("flex: none");
    expect(tabs).toContain("overflow-x: auto");
    expect(tabs).toContain("overflow-y: hidden");
    expect(tabs).toContain("touch-action: pan-x");
    expect(rules(".settings-nav.tabs button")).toMatch(/flex: none;[\s\S]*min-height: 44px;[\s\S]*white-space: nowrap;/);
    expect(rules(".settings-content")).toMatch(/min-width: 0;[\s\S]*min-height: 0;[\s\S]*overflow-x: hidden;[\s\S]*overflow-y: auto;/);
  });

  it("avoids intrinsic-width overflow from appearance and schema controls on phones", () => {
    expect(rules(".settings-content .color-grid")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    expect(rules('.settings-content .color-grid > .color-control')).toContain("grid-template-columns: 22px minmax(0, 1fr) 14px");
    expect(rules('.settings-content .color-control')).toMatch(/min-height: 44px;[\s\S]*border-radius: var\(--mobile-pill-radius\);/);
    expect(rules('.settings-content .color-grid > .color-control > span')).toContain("min-width: 0");
    expect(rules('.settings-content .color-grid > .color-control code')).toContain("min-width: 0");
    expect(rules(".settings-content .preset-save")).toContain("flex-direction: column");
    expect(rules(".settings-content .preset-save .field")).toContain("min-width: 0");
    expect(rules('.settings-content .margin-row input[type="range"]')).toContain("min-width: 0");
    expect(rules(".settings-content .schema-list")).toContain("flex-direction: column");
    expect(rules(".settings-content .schema-id-input")).toContain("width: 100%");
    expect(rules(".settings-content .routing-grid:not(.header)")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(rules(".settings-content .overlay-colour-field")).toContain("flex-wrap: wrap");
    expect(rules(".settings-content .page-map-setting-row")).toContain("max-width: 100%");
    expect(rules(".settings-content .overlay-style-preview")).toContain("max-width: 100%");
  });

  it("bounds Home content with side-by-side portrait tiles and a fitting heatmap grid", () => {
    expect(rules(".main-content")).toContain("overflow-x: hidden");
    expect(rules(".home-hero h1")).toContain("white-space: normal");
    expect(rules(".page-section")).toMatch(/min-width: 0;[\s\S]*max-width: 100%;/);
    expect(rules(".session-heatmap")).toMatch(/min-width: 0;[\s\S]*max-width: 100%;/);
    expect(rules(".home-action-tiles")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    expect(rules(".home-action-tiles:not(:has(.home-recent-tile))")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(rules(".session-heatmap-scroll")).toContain("overflow: visible");
    expect(rules(".session-heatmap-grid")).toContain("grid-template-columns: 26px repeat(var(--heatmap-weeks), minmax(0, 18px))");
    expect(rules(".session-heatmap-grid")).toContain("min-width: 0");
    expect(rules(".session-heatmap-grid .heatmap-tile")).toContain("min-width: 0");
    for (const selector of [".link-button", ".subject-settings-toggle", "button.row"]) {
      expect(rules(selector)).toMatch(/min-width: 44px;[\s\S]*min-height: 44px;/);
    }
  });

  it("rounds portrait session entries as cards rather than pills", () => {
    expect(radiusGroup("card")).toContain(".session-row");
    expect(radiusGroup("card")).toContain(".session-entry");
    expect(radiusGroup("pill")).not.toContain(".session-entry");
  });

  it("gives mobile pill inputs and selects room inside their rounded ends", () => {
    const fields = rules(':is(.modal, .settings-content) :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), select)');
    expect(fields).toContain("border-radius: var(--mobile-pill-radius)");
    expect(fields).toContain("padding-inline: 14px");
  });

  it("keeps color-edit affordances inside tappable, keyboard-visible native labels", () => {
    for (const selector of [".settings-content .color-control", ".settings-content .overlay-colour-picker", ".settings-content .page-map-setting-row"]) {
      const pill = rules(selector);
      expect(pill).toContain("min-height: 44px");
      expect(pill).toContain("border-radius: var(--mobile-pill-radius)");
    }
    const colorLabels = ".settings-content :is(.color-control, .overlay-colour-picker, .page-map-setting-row)";
    expect(rules(colorLabels + "::after")).toContain("pointer-events: none");
    expect(rules(colorLabels + ":has(input:focus-visible)")).toContain("outline: 2px solid var(--accent)");
  });

  it("keeps native provider search and close controls together and modal actions reachable", () => {
    expect(rules(".pi-native-modal > .modal-header")).toContain("grid-template-columns: minmax(0, 1fr) 44px");
    expect(rules(".pi-native-modal .provider-header-actions")).toContain("display: contents");
    expect(rules(".pi-native-modal .provider-search")).toContain("grid-column: 1 / -1");
    expect(rules(".pi-native-modal .close-button")).toContain("grid-row: 1");
    expect(rules(".provider-modal > .modal-header .close-button")).toMatch(/width: 44px;[\s\S]*height: 44px;/);
    expect(rules(".modal-actions")).toMatch(/position: sticky;[\s\S]*bottom: 0;[\s\S]*flex: none;[\s\S]*flex-wrap: wrap;/);
    expect(rules(".modal .modal-actions > button")).toContain("min-height: 44px");
  });
  it("keeps the phone Settings surface opaque from its first frame and centers Back", () => {
    expect(rules(".settings-backdrop")).toMatch(/background: var\(--app-bg\);[\s\S]*opacity: 1;[\s\S]*transition: none;/);
    expect(rules(".settings-window")).toMatch(/opacity: 1;[\s\S]*transform: none;[\s\S]*transition: none;/);
    expect(rules(".settings-window > .page-bar > button")).toMatch(/align-items: center;[\s\S]*justify-content: center;/);
  });
  it("bounds both mobile overflow menus independently of their trigger width", () => {
    expect(css).toContain("width: min(224px, calc(100vw - 64px));");
    expect(rules(".paper-session-options")).toContain("width: min(200px, calc(100vw - 110px));");
    expect(rules(".question-paper-page .page-bar:has(.paper-session-options)")).toContain("z-index: 29");
  });
});
