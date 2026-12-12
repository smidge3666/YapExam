import { describe, expect, it, vi } from "vitest";
import { effectivePreloadPages, preloadWindow, resolvePreloadPages } from "./preload-window.js";
import { createPdfPreloadStore } from "../ui/pdf-preload-preference.js";

const pages = Array.from({ length: 40 }, (_, i) => ({
  pageNumber: i + 1, top: i * 2016, height: 2000, pixels: 2_000_000,
}));
const sorted = (set: Set<number>) => [...set].sort((a, b) => a - b);

describe("PDF page preloading", () => {
  it("preloads two full pages even when zoom makes pages taller than the viewport", () => {
    expect(sorted(preloadWindow(pages, 0, 800, 2))).toEqual([1, 2, 3]);
    expect(sorted(preloadWindow(pages, 10 * 2016 + 400, 800, 2))).toEqual([9, 10, 11, 12, 13]);
    expect(sorted(preloadWindow(pages, 39 * 2016, 800, 2))).toEqual([38, 39, 40]);
  });
  it("handles multiple visible pages, document jumps and a disabled buffer", () => {
    expect(sorted(preloadWindow(pages, 1800, 800, 0))).toEqual([1, 2]);
    expect(sorted(preloadWindow(pages, 30 * 2016, 800, 1))).toEqual([30, 31, 32]);
    expect(preloadWindow(pages, 0, 0, 3).size).toBe(0);
  });
  it("keeps the decoded window bounded in whole-document mode", () => {
    expect(sorted(preloadWindow(pages, 0, 800, "all"))).toEqual([1, 2, 3]);
    expect(resolvePreloadPages("all")).toBe("all");
  });
  it("caps mobile warm radius and bounds mobile backing stores independently of desktop", () => {
    expect(effectivePreloadPages("all", true, 390)).toBe(1);
    expect(effectivePreloadPages("all", true, 900)).toBe(2);
    expect(effectivePreloadPages(0, true, 900)).toBe(0);
    expect(effectivePreloadPages("all", false, 390)).toBe("all");
    expect(sorted(preloadWindow(pages, 10 * 2016 + 400, 800, 1, true))).toEqual([10, 11, 12]);
    expect(sorted(preloadWindow(pages, 10 * 2016 + 400, 800, 2, true))).toEqual([9, 10, 11, 12, 13]);
    expect(preloadWindow(pages.map(p => ({ ...p, pixels: 4_000_000 })), 1800, 800, 2, true).size).toBe(3);
  });
  it("prioritizes visible pages within the canvas and pixel limits", () => {
    const huge = pages.map(p => ({ ...p, pixels: 8_000_000 }));
    const window = preloadWindow(huge, 1800, 800, 3);
    expect(window.size).toBe(4);
    expect(window.has(1)).toBe(true);
    expect(window.has(2)).toBe(true);
    expect(preloadWindow(pages, 1800, 8000, 3).size).toBeLessThanOrEqual(8);
  });
  it("persists the setting and updates independent viewers; invalid values default to two", () => {
    for (const invalid of [null, "", "4", -1, 2.5, "garbage"]) expect(resolvePreloadPages(invalid)).toBe(2);
    let persisted: string | null = null;
    const store = createPdfPreloadStore(() => persisted, value => { persisted = value; });
    const question = vi.fn();
    const scheme = vi.fn();
    store.subscribe(question);
    const unsubscribe = store.subscribe(scheme);
    store.update(3);
    expect(question).toHaveBeenCalledTimes(1);
    expect(scheme).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.update("all");
    expect(createPdfPreloadStore(() => persisted, () => {}).getSnapshot()).toBe("all");
    store.update(0);
    expect(scheme).toHaveBeenCalledTimes(1);
    expect(createPdfPreloadStore(() => persisted, () => {}).getSnapshot()).toBe(0);
  });
});
