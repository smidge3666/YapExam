import { afterEach, describe, expect, it, vi } from "vitest";
import { PdfViewerController } from "./controller.js";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 2,
      getPage: (pageNumber: number) => ({
        pageNumber, rotate: 0, getViewport: () => ({ width: pageNumber === 1 ? 600 : 400, height: 800 }),
      }),
    }),
    destroy: vi.fn(),
  }),
}));

let viewer: PdfViewerController;
afterEach(async () => {
  await viewer?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openViewer(reduced = false) {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++id, fn); return id; });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  vi.spyOn(performance, "now").mockReturnValue(0);
  vi.stubGlobal("queueMicrotask", vi.fn()); // Skip the unrelated raster queue.
  vi.stubGlobal("window", Object.assign(new EventTarget(), { matchMedia: () => ({ matches: reduced }) }));
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("getComputedStyle", () => ({paddingLeft:"0", paddingRight:"0"}));
  vi.stubGlobal("document", Object.assign(new EventTarget(), {
    baseURI:"https://localhost/", createElement: () => ({
      style:{}, dataset:{}, isConnected:true, append: vi.fn(), setAttribute: vi.fn(), replaceChildren: vi.fn(),
    }),
  }));
  const pages: HTMLElement[] = [];
  const stack = { append: (page: HTMLElement) => pages.push(page), replaceChildren: vi.fn() };
  const scroll = Object.assign(new EventTarget(), {
    clientWidth:600, clientHeight:600, scrollWidth:1200, scrollHeight:3200,
    scrollLeft:0, scrollTop:0, querySelector: () => stack,
  });
  viewer = new PdfViewerController({ querySelector: () => scroll } as unknown as HTMLDivElement, "test", {
    onPages: vi.fn(), onScale: vi.fn(), onError: (_, message) => { throw new Error(message); },
    onMetrics: vi.fn(), onCurrentPage: vi.fn(),
  });
  viewer.setZoom(2);
  await viewer.open("test.pdf");
  Object.assign(pages[0]!, {offsetLeft:0, offsetTop:0});
  const page = Object.assign(pages[1]!, {offsetLeft:200, offsetTop:1600});
  Object.assign(scroll, {scrollLeft:0, scrollTop:0});
  const tick = (ms: number) => {
    expect(frames.size).toBe(1);
    const [key, callback] = [...frames][0]!;
    frames.delete(key);
    callback(ms);
  };
  return {scroll, frames, page, tick};
}

const region = {left:.5, right:.75, bottom:.5, bottomOffset:100, overflow:"bottom"} as const;
describe("scrollToPage", () => {
  it("eases both axes and remeasures the narrower target page on each frame", async () => {
    const {scroll, tick, page, frames} = await openViewer();
    expect(viewer.scrollToPage(2, .25, 100, 100, region)).toBe(true);
    tick(50);
    expect(scroll.scrollLeft).toBe(400 * .875);
    expect(scroll.scrollTop).toBe(1900 * .875);
    page.offsetLeft += 40;
    page.offsetTop += 30;
    tick(100);
    expect(scroll.scrollLeft).toBe(440);
    expect(scroll.scrollTop).toBe(1930);
    expect(frames.size).toBe(0);
  });
  it("animates a horizontal-only move and preserves pan on jumps and bookmark restores", async () => {
    const {scroll, tick} = await openViewer();
    scroll.scrollTop = 1900;
    viewer.scrollToPage(2, .25, 100, 100, region);
    tick(50);
    expect(scroll.scrollLeft).toBe(350);
    expect(scroll.scrollTop).toBe(1900);
    tick(100);
    viewer.scrollToPage(1);
    expect(scroll.scrollLeft).toBe(400);
    viewer.scrollToPage(2, .25, 0, 100);
    tick(100);
    expect(scroll.scrollTop).toBe(2000);
    expect(scroll.scrollLeft).toBe(400);
  });
  it.each([true, false])("jumps immediately and clamps both axes (reduced motion %s)", async reduced => {
    const {scroll, frames} = await openViewer(reduced);
    viewer.scrollToPage(2, .25, 100, reduced ? 100 : 0, region);
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([400,1900]);
    viewer.scrollToPage(2, .95, 100, 0, {left:.95,right:1});
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([600,2600]);
    viewer.scrollToPage(1, 0, 100, 0, {left:0,right:.1});
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([0,0]);
    expect(frames.size).toBe(0);
  });
  it.each(["wheel","pointerdown","touchstart","jump","dispose"])("cancels both axes on %s", async action => {
    const {scroll, frames, tick} = await openViewer();
    viewer.scrollToPage(2, .25, 100, 100, region);
    tick(50);
    const stale = [...frames.values()][0]!;
    if (action === "jump") viewer.scrollToPage(1);
    else if (action === "dispose") await viewer.dispose();
    else scroll.dispatchEvent(new Event(action));
    expect(frames.size).toBe(0);
    stale(100);
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([350, action === "jump" ? 0 : 1900 * .875]);
  });
});
