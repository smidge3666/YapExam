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

async function openViewer(reduced = false, extraCallbacks?: Partial<import("./controller.js").ViewerCallbacks>) {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++id, fn); return id; });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  vi.spyOn(performance, "now").mockReturnValue(0);
  vi.stubGlobal("queueMicrotask", vi.fn()); // Skip the unrelated raster queue.
  vi.stubGlobal("window", Object.assign(new EventTarget(), { matchMedia: () => ({ matches: reduced }) }));
  vi.stubGlobal("HTMLElement", class {});
  let resize!: () => void;
  vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect() {} });
  vi.stubGlobal("getComputedStyle", () => ({paddingLeft:"0", paddingRight:"0"}));
  class ElementStub extends EventTarget {
    className = "";
    classList = { contains: (name: string) => this.className.split(" ").includes(name) };
    style = {};
    dataset: Record<string, string> = {};
    isConnected = true;
    children: ElementStub[] = [];
    parentElement?: ElementStub;
    attributes = new Map<string, string>();
    append(...children: ElementStub[]) {
      for (const child of children) child.parentElement = this;
      this.children.push(...children);
    }
    replaceChildren() { this.children = []; }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    getAttribute(name: string) { return this.attributes.get(name); }
    querySelectorAll(selector: string): ElementStub[] {
      return this.children.flatMap(child => child.className.split(" ").includes(selector.slice(1)) ? [child] : child.querySelectorAll(selector));
    }
  }
  vi.stubGlobal("document", Object.assign(new EventTarget(), {
    baseURI:"https://localhost/", createElement: () => new ElementStub(), createElementNS: () => new ElementStub(),
  }));
  const pages: HTMLElement[] = [];
  const stack = { append: (page: HTMLElement) => pages.push(page), replaceChildren: vi.fn() };
  const scroll = Object.assign(new EventTarget(), {
    clientWidth:600, clientHeight:600, scrollWidth:1200, scrollHeight:3200,
    scrollLeft:0, scrollTop:0, querySelector: () => stack,
  });
  const onScale = vi.fn();
  viewer = new PdfViewerController({ querySelector: () => scroll } as unknown as HTMLDivElement, "test", {
    onPages: vi.fn(), onScale, onError: (_, message) => { throw new Error(message); },
    onMetrics: vi.fn(), onCurrentPage: vi.fn(),
    ...extraCallbacks,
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
  const boxes = () => pages[0]!.querySelectorAll<HTMLElement>(".pdf-overlay-box");
  return {scroll, frames, page, tick, boxes, resize, onScale};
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

it("opens the question actions below a top-left trigger and above a low trigger inside a panned PDF", async () => {
  const { scroll, page } = await openViewer();
  viewer.setOverlay(2, [{ id: "q", unitId: "1", label: "Q1", section: "", warning: null, mark: null,
    box: [.1, .1, .2, .1], schemeMenuLabel: "Actions", schemeRepairLabel: "Fix scheme", ankiLabel: "Flag for Anki" }]);
  const menu = page.querySelectorAll<HTMLElement>(".pdf-scheme-menu")[0]!;
  const actions = page.querySelectorAll<HTMLElement>(".pdf-scheme-menu-action")[0]!;
  const layer = page.querySelectorAll<HTMLElement>(".pdf-overlay-layer")[0]!;
  Object.assign(scroll, { getBoundingClientRect: () => ({ left: 10, top: 20, right: 310, bottom: 320 }) });
  Object.assign(layer, { getBoundingClientRect: () => ({ left: -90, top: -80, right: 710, bottom: 1520 }) });
  Object.assign(actions, { offsetWidth: 160, offsetHeight: 120 });
  Object.assign(actions.children[0]!, { focus: vi.fn() });
  Object.assign(menu, { getBoundingClientRect: () => ({ right: 50, top: 30, bottom: 50 }) });
  menu.dispatchEvent(new Event("click"));
  expect(actions.hidden).toBe(false);
  expect(parseFloat(actions.style.left)).toBeGreaterThanOrEqual(100);
  expect(parseFloat(actions.style.top)).toBeGreaterThanOrEqual(130);
  menu.dispatchEvent(new Event("click"));
  Object.assign(menu, { getBoundingClientRect: () => ({ right: 270, top: 280, bottom: 300 }) });
  menu.dispatchEvent(new Event("click"));
  expect(parseFloat(actions.style.top) + actions.offsetHeight).toBeLessThanOrEqual(360);
  expect(parseFloat(actions.style.left) + actions.offsetWidth).toBeLessThanOrEqual(400);
});

it("renders the Anki quick-flag icon beside the Practice star and toggles visibility with selection", async () => {
  const onPracticeBookmark = vi.fn();
  const onAnki = vi.fn();
  const { page } = await openViewer(false, { onPracticeBookmark, onAnki });
  viewer.setOverlay(2, [{
    id: "q1", unitId: "1", label: "Q1", section: "", warning: null, mark: null,
    box: [.1, .1, .3, .1],
    practiceBookmark: { saved: false, disabled: false, label: "Save to Practice" },
    ankiBookmark: { disabled: false, label: "Flag for Anki" },
  }]);
  const container = page.querySelectorAll<HTMLElement>(".pdf-overlay-quick-actions")[0]!;
  const star = container.querySelectorAll<HTMLButtonElement>(".practice-overlay-bookmark")[0]!;
  const anki = container.querySelectorAll<HTMLButtonElement>(".anki-overlay-flag")[0]!;
  expect(container.hidden).toBe(true);
  expect(star.textContent).toBe("☆");
  expect((anki.children[0] as unknown as { attributes: Map<string, string> })?.attributes.get("viewBox")).toBe("0 0 24 24");
  viewer.setSelectedUnit("1");
  expect(container.hidden).toBe(false);
  expect(star.hidden).toBe(false);
  expect(anki.hidden).toBe(false);
  star.dispatchEvent(new Event("click"));
  anki.dispatchEvent(new Event("click"));
  expect(onPracticeBookmark).toHaveBeenCalledWith("1");
  expect(onAnki).toHaveBeenCalledWith("1");
  viewer.setSelectedUnit(null);
  expect(container.hidden).toBe(true);
});

it("pulses only on selection changes, never on same-unit redraws", async () => {
  const { boxes } = await openViewer();
  const first = { id: "a", unitId: "1", box: [0, 0, .4, .4] as [number, number, number, number],
    label: "Q1", section: "", warning: null, mark: null };
  const second = { ...first, id: "b", unitId: "2" };
  viewer.setOverlay(1, [first, second]);
  viewer.setSelectedUnit("1");
  expect(boxes()[0]!.dataset.justSelected).toBe("true");
  boxes()[0]!.dispatchEvent(new Event("animationend"));
  viewer.setSelectedUnit("1");
  expect(boxes()[0]!.dataset.justSelected).toBeUndefined();
  viewer.setSelectedUnit("2");
  expect(boxes()[1]!.dataset.justSelected).toBe("true");
  viewer.setSelectedUnit("1");
  expect(boxes()[1]!.dataset.justSelected).toBeUndefined();
  viewer.setOverlay(1, [{ ...first, savedRevision: 1 }, second]);
  expect(boxes()[0]!.getAttribute("aria-pressed")).toBe("true");
  expect(boxes()[0]!.dataset.justSelected).toBeUndefined();
  const graded = { ...first, mark: { kind: "full" as const, label: "1/1" }, gradeRevision: 1 };
  viewer.setOverlay(1, [graded, second]);
  expect(boxes()[0]!.parentElement!.dataset.gradeArrived).toBe("true");
  expect(boxes()[0]!.dataset.justSelected).toBeUndefined();
  viewer.setOverlay(1, [{ ...graded, savedRevision: 2 }, second]);
  expect(boxes()[0]!.parentElement!.dataset.gradeArrived).toBeUndefined();
  expect(boxes()[0]!.dataset.justSelected).toBeUndefined();
});

describe("Focus", () => {
  it("retains framing when the browser clamps the right edge before resize measurement", async () => {
    const {scroll, resize} = await openViewer();
    viewer.scrollToPage(1, .5, 16, 0, {focus:true,left:.68,right:.98});
    expect(scroll.scrollLeft).toBe(600);
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
    try {
      scroll.clientWidth = 750;
      scroll.scrollLeft = scroll.scrollWidth - scroll.clientWidth;
      viewer.onScroll();
      resize();
      scroll.scrollWidth = 1500;
      vi.advanceTimersByTime(150);
      expect(scroll.scrollLeft).toBe(750);
    } finally { vi.useRealTimers(); }
  });

  it.each(["pan", "read", "wheel", "pointerdown", "touchstart"])("releases resize framing after %s until the next reveal", async action => {
    const {scroll, resize, tick, frames} = await openViewer();
    const manual = action === "pan" || action === "read";
    const target = {focus:true, left:.68, right:.98};
    viewer.scrollToPage(1, .5, 16, 100, target);
    tick(manual ? 100 : 40);
    if (manual) {
      if (action === "pan") scroll.scrollLeft = 60;
      else scroll.scrollTop += 200;
      viewer.onScroll();
    } else scroll.dispatchEvent(new Event(action));
    expect(frames.size).toBe(0);
    const {scrollLeft,scrollTop} = scroll;
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
    try {
      scroll.clientHeight = 400;
      resize();
      vi.advanceTimersByTime(150);
      expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([scrollLeft,scrollTop]);
      scroll.clientWidth = 450;
      resize();
      vi.advanceTimersByTime(150);
      expect(scroll.scrollLeft).toBeCloseTo(scrollLeft * .75);
      expect(scroll.scrollTop).toBe(scrollTop);
      viewer.scrollToPage(1, .5, 16, 0, target);
      expect(scroll.scrollLeft).toBeCloseTo(522);
      expect(scroll.scrollTop).toBe(584);
    } finally { vi.useRealTimers(); }
  });

  it("places a scale change directly at the target and measures once per width change", async () => {
    const {scroll, resize, onScale, frames} = await openViewer();
    const writes: number[] = [];
    Object.defineProperty(scroll, "scrollLeft", {
      get: () => writes.at(-1) ?? 0, set: (x:number) => writes.push(x),
    });
    const manualZoom = vi.spyOn(viewer, "setZoom");
    const update = vi.spyOn(viewer, "onScroll");
    onScale.mockClear();
    viewer.scrollToPage(1, .5, 16, 100, {focus:true, left:.05, right:.55});
    expect(manualZoom).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toBeCloseTo(31.2);
    expect(update).toHaveBeenCalledTimes(1);
    expect(onScale).toHaveBeenCalledExactlyOnceWith(1.84);
    viewer.onScroll(); // A delayed native scroll event for our own write.
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
    try {
      for (const [width,zoom] of [[1600,1.94],[360,1.8]] as const) {
        onScale.mockClear();
        update.mockClear();
        scroll.clientWidth = width;
        resize();
        vi.advanceTimersByTime(150);
        expect(onScale).toHaveBeenCalledExactlyOnceWith(width / 600 * zoom);
        expect(update).toHaveBeenCalledTimes(1);
      }
    } finally { vi.useRealTimers(); }
  });

  it.each([1, 1.25, 1.6, 2])("reframes on pane resize until a manual zoom of %s overrides it", async zoom => {
    const {scroll, page, resize} = await openViewer();
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
    try {
      viewer.scrollToPage(2, .1, 16, 100, {focus:true,left:.55,right:.95,
        measureInsets: () => ({top:scroll.clientHeight/2})});
      scroll.clientHeight = 400;
      resize();
      vi.advanceTimersByTime(150);
      expect(scroll.scrollTop).toBeCloseTo(1600 + .1 * 1600 - 200);
      scroll.clientWidth = 450;
      resize();
      vi.advanceTimersByTime(150);
      expect(page.style.width).toBe("600px");
      expect(scroll.scrollLeft).toBe(425);
      viewer.setZoom(zoom);
      scroll.clientWidth = 600;
      resize();
      vi.advanceTimersByTime(150);
      expect(page.style.width).toBe(Math.round(400*zoom)+"px");
      expect(scroll.scrollLeft).toBe(300);
    } finally { vi.useRealTimers(); }
  });

  it.each([.02,.35,.68])("frames a tall column at %s, returns to per-page fit and respects manual zoom", async left => {
    const {scroll, page, frames} = await openViewer(true);
    viewer.scrollToPage(1, .1, 16, 100, {focus:true, left, right:left+.3, bottom:.99});
    expect(scroll.scrollLeft).toBeCloseTo(Math.max(0, Math.min(600,(left+.15)*1200-300)));
    expect(scroll.scrollTop).toBe(144);
    viewer.scrollToPage(2, .1, 16, 100, {focus:true,left:.05,right:.95});
    expect(page.style.width).toBe("600px");
    viewer.setZoom(1);
    viewer.scrollToPage(2, .1, 16, 0, region);
    expect(page.style.width).toBe("400px");
    expect(frames.size).toBe(0);
  });
});
