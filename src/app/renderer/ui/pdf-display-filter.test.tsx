import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PdfDisplayFilter } from "./PdfDisplayFilter.js";
import { createPdfDisplayStore, DEFAULT_PDF_DISPLAY, pdfDisplayFilterCss, resolvePdfDisplayPreferences } from "./pdf-display-filter.js";

describe("device-local PDF display preferences", () => {
  it("defaults to the original pixels and validates persisted preferences", () => {
    expect(pdfDisplayFilterCss(DEFAULT_PDF_DISPLAY)).toBe("none");
    for (const raw of [null, [], "invalid", {}, { invert: "true", saturation: "20" }]) {
      expect(resolvePdfDisplayPreferences(raw)).toEqual(DEFAULT_PDF_DISPLAY);
    }
    expect(resolvePdfDisplayPreferences({ invert: true, saturation: 550 })).toEqual({ invert: true, saturation: 200, contrast: 100 });
    expect(resolvePdfDisplayPreferences({ invert: true, saturation: -30 })).toEqual({ invert: true, saturation: 0, contrast: 100 });
    expect(resolvePdfDisplayPreferences({ saturation: NaN })).toEqual(DEFAULT_PDF_DISPLAY);
    expect(pdfDisplayFilterCss({ invert: true, saturation: 75, contrast: 65 })).toBe("invert(1) saturate(75%) contrast(65%)");
  });

  it("notifies all open viewers, retains settings without the rail, and restores on reload", () => {
    let persisted: string | null = "{corrupt";
    const read = () => persisted;
    const write = (value: string) => { persisted = value; };
    const store = createPdfDisplayStore(read, write);
    const question = vi.fn();
    const scheme = vi.fn();
    const rail = vi.fn();
    store.subscribe(question);
    store.subscribe(scheme);
    const hideRail = store.subscribe(rail);
    store.update({ invert: true });
    hideRail();
    store.update({ saturation: 40 });
    expect(question).toHaveBeenCalledTimes(2);
    expect(scheme).toHaveBeenCalledTimes(2);
    expect(rail).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({ invert: true, saturation: 40, contrast: 100 });
    expect(createPdfDisplayStore(read, write).getSnapshot()).toEqual(store.getSnapshot());
    const snapshot = store.getSnapshot();
    store.update({ saturation: 40 });
    expect(store.getSnapshot()).toBe(snapshot);
    expect(question).toHaveBeenCalledTimes(2);
  });

  it("renders a labeled checkbox and bounded sliders", () => {
    const markup = renderToStaticMarkup(<PdfDisplayFilter />);
    expect(markup).toContain('<details class="pdf-filter-disclosure"><summary>Filter</summary>');
    expect(markup).not.toMatch(/<details[^>]*\bopen=/);
    expect(markup).toContain("Invert");
    expect(markup).toContain('type="checkbox"');
    expect(markup).toContain("Saturation");
    expect(markup).toContain("Contrast");
    expect(resolvePdfDisplayPreferences({ contrast: 350 }).contrast).toBe(200);
    expect(resolvePdfDisplayPreferences({ contrast: -1 }).contrast).toBe(0);
    expect(pdfDisplayFilterCss({ invert: false, saturation: 100, contrast: 80 })).toContain("contrast(80%)");
    expect(markup).toContain('type="range"');
    expect(markup).toContain('min="0"');
    expect(markup).toContain('max="200"');
    expect(markup).toContain('value="100"');
  });
});
