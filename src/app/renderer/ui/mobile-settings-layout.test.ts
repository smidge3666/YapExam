import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const stylesheet = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = stylesheet("./mobile.css");
const root = ':root[data-mobile="true"] ';
const declarations = (source: string, selector: string) => [...source.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  .filter(match => match[1]!.trim() === selector || match[1]!.split(",").some(part => part.trim() === selector))
  .map(match => match[2]!).join("\n");
const rules = (selector: string) => declarations(css, root + selector);

const radiusGroup = (radius: "pill" | "card") => [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
  .filter(match => match[2]!.includes(`border-radius: var(--mobile-${radius}-radius);`))
  .flatMap(match => {
    const selector = match[1]!.trim();
    if (!selector.startsWith(root + ":is(") || !selector.endsWith(")")) return [];
    return selector.slice(root.length + 4, -1).split(",").map(part => part.trim());
  });

describe("paper controls across mobile and desktop", () => {
  const shared = stylesheet("../styles.css");
  const desktop = ':root:not([data-mobile="true"]) ';

  it("keeps mobile subject and paper breadcrumbs touch-sized", () => {
    expect(rules(".subject-hero .breadcrumb-link")).toContain("min-height: 44px");
    expect(rules(".paper-links .breadcrumb-link")).toContain("min-height: 32px");
  });

  it("fades mobile menus without scaling their touch targets", () => {
    const fade = shared.match(/:root\[data-mobile=true\] :is\(([^{}]+)\)\s*\{\s*animation-name: backdrop-in;/);
    const selectors = fade?.[1]?.split(",").map(part => part.trim());
    for (const menu of [".paper-session-options", ".provider-add-options", ".subject-session-options", ".model-picker-menu"]) {
      expect(selectors).toContain(menu);
    }
    expect(shared).toMatch(/@keyframes backdrop-in\s*\{\s*from\s*\{\s*opacity: 0;\s*\}\s*\}/);
  });

  it("limits active box dimming to selectable regions outside writing mode", () => {
    const viewer = stylesheet("./pdf-viewer.css");
    const selector = '.pdf-viewer:not([data-writing="true"]) .pdf-overlay-box:not([data-stimulus], [data-review-disabled]):active';
    expect(declarations(viewer.replace(/\s+/g, " "), selector + ", .pdf-overlay-disclosure:active:not(:disabled)")).toContain("opacity: .82");
    expect(declarations(viewer, ".pdf-overlay-box:active")).not.toContain("opacity");
  });

  it("preserves tile colors and draw button effects alongside press motion", () => {
    const properties = (source: string, selector: string) =>
      [...declarations(source, selector).matchAll(/transition-property:\s*([^;]+)/g)].at(-1)?.[1]?.split(",").map(p => p.trim());
    expect(properties(shared, ".home-tile")).toEqual(expect.arrayContaining(["scale", "transform", "background-color", "border-color"]));
    const viewer = stylesheet("./pdf-viewer.css");
    expect(properties(viewer, ".pdf-draw-toggle")).toEqual(expect.arrayContaining(["scale", "transform", "box-shadow", "filter"]));
    expect(declarations(viewer, ".pdf-draw-toggle")).toContain("transition-duration: calc(120ms * var(--motion-factor, 1))");
  });

  it("allows built-in phone tabs to shrink and wrap while keeping overflow scrollable", () => {
    const panels = stylesheet("./mobile-session-panels.css");
    const header = root + ".paper-panel-header ";
    expect(declarations(panels, header + '.paper-side-navigation:not(.with-plugins) [role="tab"]')).toContain("flex: 1 1 auto");
    const tab = declarations(panels, header + '[role="tab"]');
    expect(tab).toContain("white-space: normal");
    expect(tab).toContain("overflow-wrap: anywhere");
    const strip = declarations(shared, ".paper-side-navigation");
    expect(strip).toContain("overflow-x: auto");
    expect(strip).toContain("scrollbar-width: thin");
    expect(declarations(shared, ".paper-side-navigation::-webkit-scrollbar")).not.toContain("display: none");
  });

  it("reserves compact Analysis actions for desktop even when shared styles load last", () => {
    const actions = rules(".analysis-slot .analysis-slot-actions button");
    expect(actions).toContain("min-height: 44px");
    expect(actions).toContain("font-size: 14px");
    for (const button of [".secondary-button", ".danger-link"]) {
      const selector = ".session-side-panel .analysis-slot " + button;
      expect(declarations(shared, selector)).not.toMatch(/font-size|padding/);
      expect(declarations(shared, desktop + selector)).toContain("font-size: 11px");
    }
  });

  it("lets desktop Close grow with its text and keeps the mobile touch target", () => {
    const selector = ".question-paper-page .page-bar-actions > .secondary-button";
    const close = declarations(shared, desktop + selector);
    expect(close).toContain("min-height: 28px");
    expect(close).toContain("line-height: 1.2");
    expect(close + declarations(shared, selector)).not.toMatch(/(?:^|[;\s])height:/);
    expect(rules(selector)).toContain("min-height: 44px");
  });

  it("keeps the MCQ close icon square without the text button padding on phones and tablets", () => {
    const composer = stylesheet("./answer-composer.css");
    const icon = declarations(composer, "[data-mobile=true] .choice-row > .composer-icon");
    expect(icon).toContain("width: 44px");
    expect(icon).toContain("height: 44px");
    expect(icon).toContain("padding-inline: 0");
  });
});

describe("mobile settings layout", () => {
  it("keeps sound controls touch-sized without enlarging the checkbox", () => {
    const sound = ".settings-content .sound-settings ";
    expect(rules(sound + ':is(input[type="range"], button.secondary-button, label)')).toContain("min-height: 44px");
    expect(rules(sound + 'input[type="range"]')).toContain("touch-action: none");
    expect(rules(sound + ".sound-toggle")).toContain("min-width: 44px");
    expect(rules('.settings-content input[type="checkbox"]')).toContain("width: 22px; height: 22px");
    for (const selector of ['input[type="checkbox"]', "input", ":is(input, button.secondary-button, label)"]) {
      expect(rules(sound + selector)).not.toMatch(/min-(width|height):\s*44px/);
    }
  });

  it("fits settings cards and two columns of touch-sized theme swatches", () => {
    const card = rules(".settings-content .settings-card");
    expect(card).toContain("min-width: 0");
    expect(card).toContain("max-width: 100%");
    expect(card).toContain("border-radius: var(--mobile-card-radius)");
    expect(rules(".settings-content .theme-swatch-grid")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    const swatch = rules(".settings-content .theme-swatch-card");
    expect(swatch).toContain("min-height: 44px");
    expect(swatch).toContain("border-radius: var(--mobile-pill-radius)");
  });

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
    expect(rules(".session-heatmap-grid")).toContain("grid-template-columns: var(--weekday-width) repeat(var(--heatmap-weeks), minmax(0, 18px))");
    expect(rules(".session-heatmap-grid")).toContain("min-width: 0");
    expect(rules(".session-heatmap-grid .heatmap-tile")).toContain("min-width: 0");
    expect(rules('.session-heatmap-grid[data-annual="true"]')).toContain("grid-template-columns: var(--weekday-width) repeat(var(--heatmap-weeks), minmax(10px, 15px))");
    expect(rules('.session-heatmap-grid[data-annual="true"]')).toContain("min-width: calc(30px + var(--heatmap-weeks) * 13px)");
    expect(rules('.session-heatmap-grid[data-annual="true"] .heatmap-tile')).toContain("min-width: 10px");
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

  it("keeps modal actions reachable", () => {
    expect(rules(".modal-actions")).toMatch(/position: sticky;[\s\S]*bottom: 0;[\s\S]*flex: none;[\s\S]*flex-wrap: wrap;/);
    expect(rules(".modal .modal-actions > button")).toContain("min-height: 44px");
  });
});
