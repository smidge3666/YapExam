import { TestDomEventTarget } from "./test-dom-event-target.js";
import { describe, expect, it, vi } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { answerSheetFragment, boundaryPoint, exportInk, HandwritingController, insideBox, paintInk, pressureWidth, type InkFragment, type InkPoint } from "./handwriting.js";

import { emptyUnit } from "@shared/gradable-unit.js";
import { captureUnitStrokes, detectPaperInkUnits, drawTarget } from "./paper-handwriting.js";
import type { OverlayBox } from "../pdf/overlay-evidence.js";
import { DEFAULT_PEN_PREFERENCES, resolvePenPreferences } from "./pen-preferences.js";
import { TouchInkGuard } from "./touch-ink.js";

const fragment = (unitId = "1(a)", pageNumber = 1, box: InkFragment["box"] = [0.1, 0.2, 0.3, 0.4]): InkFragment => ({ unitId, pageNumber, box, width: 600, height: 800 });
const dot = (store: HandwritingController, region: InkFragment, point: InkPoint) => { const stroke = store.begin(region, point); expect(stroke).not.toBeNull(); stroke?.finish(); };
const factory = (w: number, h: number) => createCanvas(w, h) as unknown as HTMLCanvasElement;
const source = async (_pageNumber: number, longEdge: number) => {
  const canvas = createCanvas(Math.round(longEdge * .75), longEdge);
  const ctx = canvas.getContext("2d"); ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { image: canvas as unknown as CanvasImageSource, width: canvas.width, height: canvas.height };
};
async function decode(bytes: ArrayBuffer) {
  const image = await loadImage(new Uint8Array(bytes));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d"); ctx.drawImage(image, 0, 0);
  return { width: canvas.width, height: canvas.height, pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
}

describe("paper handwriting", () => {
  const region = (unitId: string, box: InkFragment["box"], extra: Partial<OverlayBox> = {}): OverlayBox => ({
    id: unitId, unitId, box, questionMarks: null, schemeMaxMarks: null, sectionTag: "", mark: null, drift: [], ...extra,
  });
  it("captures starts, spillover and margin letters while competing with written and choice neighbors", () => {
    const boxes = new Map([[1, [region("a", [.3,.2,.4,.1]), region("b", [.3,.4,.4,.1]),
      region("c", [.3,.6,.4,.1], { isChoice: true })]]]);
    const line = (x: number, y: number, end = y) => ({ fragment: fragment("paper", 1, [0,0,1,1]), points: [{ x, y }, { x, y: end }] });
    const strokes = [line(.4,.25,.65), line(.1,.25), line(.2,.38), line(.2,.58), line(.4,.65), line(.4,.95), line(.01,.25), line(.2,.38,.22)];
    const starts = (id: string) => captureUnitStrokes(id, strokes, boxes).map(s => s.points[0]);
    expect(starts("a")).toEqual([strokes[0]!.points[0], strokes[1]!.points[0], strokes[7]!.points[0]]);
    expect(starts("b")).toEqual([strokes[2]!.points[0]]);
    expect(starts("c")).toEqual([]);
    const review = region("", [.3,.33,.4,.05], { reviewRegion: { slot: "question", fragmentId: "r",
      pageKey: "q:01", box: [.3,.33,.4,.05], candidateUnitIds: [], reason: "unresolved" } });
    expect(captureUnitStrokes("a", [line(.2,.34)], new Map([[1, [boxes.get(1)![0]!, review]]]))).toEqual([]);
    const shared = region("", [.3,.2,.4,.1], { stimulusUnitIds: ["a","b"], sourceId: "figure" });
    expect(captureUnitStrokes("b", [strokes[0]!], new Map([[1, [boxes.get(1)![0]!, shared]]]))[0]?.fragment.sourceId).toBe("figure");
  });

  it("keeps a long stroke starting just below the box even when its center is far outside", () => {
    const boxes = new Map([[1, [region("a", [.3, .2, .4, .1])]]]);
    const stroke = { fragment: fragment("paper", 1, [0,0,1,1]), points: [{ x: .4, y: .305 }, { x: .4, y: .85 }] };
    expect(captureUnitStrokes("a", [stroke], boxes).map(s => s.points)).toEqual([stroke.points]);
  });

  it("compares horizontal and vertical gaps in actual portrait page units", () => {
    const boxes = new Map([[1, [region("right", [.6, .4, .2, .2]), region("below", [.4, .59, .2, .2])]]]);
    const stroke = { fragment: fragment("paper", 1, [0,0,1,1]), points: [{ x: .5, y: .5 }] };
    // On a 600 by 800 page, the gap to the right is 60 and the gap below is 72.
    expect(captureUnitStrokes("right", [stroke], boxes)).toHaveLength(1);
    expect(captureUnitStrokes("below", [stroke], boxes)).toEqual([]);
  });

  it("exports margin and spillover ink without a neighboring answer inside the expanded crop", async () => {
    const strokes = [
      { fragment: fragment("a"), points: [{ x: .2, y: .3 }, { x: .6, y: .3 }], color: "#ff0000" },
      { fragment: fragment("a"), points: [{ x: .02, y: .3 }], color: "#0000ff" },
      { fragment: fragment("b"), points: [{ x: .5, y: .4 }], color: "#00ff00" },
    ];
    const { width, pixels } = await decode(await exportInk(strokes, "a", source, factory));
    expect(width).toBeGreaterThan(.58 * 1536);
    const colors = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
      for (const channel of [0,1,2]) if (pixels[i+channel]! > 230 && pixels[i+(channel+1)%3]! < 30 && pixels[i+(channel+2)%3]! < 30)
        colors.add(channel);
    }
    expect(colors).toEqual(new Set([0,2]));
  });

  it("preserves undo when hydration returns equivalent reordered strokes", () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const region = fragment("a");
    const gesture = store.begin(region, { x: .2, y: .3 })!;
    gesture.move({ x: .25, y: .35 });
    gesture.finish();
    const revision = store.revision("a");
    const current = store.draftStrokes("a");
    const reordered = current.map(s => ({
      points: s.points.map(p => ({ pressure: p.pressure, y: p.y, x: p.x })),
      smoothing: s.smoothing, color: s.color, nib: s.nib,
      fragment: {
        trimTrailing: s.fragment.trimTrailing, sourceId: s.fragment.sourceId,
        height: s.fragment.height, width: s.fragment.width, box: [...s.fragment.box] as InkFragment["box"],
        pageNumber: s.fragment.pageNumber, unitId: s.fragment.unitId,
      },
    }));
    expect(store.syncDraft("a", reordered)).toBe(true);
    expect(store.draftStrokes("a")).toBe(current);
    expect(store.canUndo("a")).toBe(true);
    expect(store.revision("a")).toBe(revision);
    const changed = reordered.map(s => ({ ...s, points: s.points.map(p => ({ ...p, pressure: .8 })) }));
    expect(store.syncDraft("a", changed)).toBe(true);
    expect(store.draftStrokes("a")).toBe(changed);
    expect(store.revision("a")).toBe(revision + 1);
    expect(store.canUndo("a")).toBe(false);
  });

  it("batches UI notifications while preserving ink revisions and live notifications", () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const box = fragment(); let ui = 0, ink = 0;
    const offUi = store.subscribe(() => ui++), offInk = store.subscribeInk(() => ink++);
    const g = store.begin(box, { x: .2, y: .3 })!;
    const revision = store.revision(box.unitId);
    g.move({ x: .25, y: .3 }); g.move({ x: .3, y: .3 });
    expect(ui).toBe(1); expect(ink).toBe(3);
    expect(store.revision(box.unitId)).toBeGreaterThan(revision);
    expect(store.clear(box.unitId, revision)).toBe(false);
    g.finish(); expect(ui).toBe(2); expect(ink).toBe(4);
    const end = store.revision(box.unitId);
    store.setTool("eraser"); dot(store, box, { x: .25, y: .3 });
    expect(store.revision(box.unitId)).toBeGreaterThan(end);
    store.undo(box.unitId); expect(store.hasInk(box.unitId)).toBe(true);
    store.clear(box.unitId); expect(store.hasInk(box.unitId)).toBe(false);
    offUi(); offInk();
  });
  it("admits only inside an enabled box, terminates at its actual edge, and refuses re-entry", () => {
    const store = new HandwritingController(), box = fragment();
    expect(store.begin(box, { x: .2, y: .3 })).toBeNull();
    store.setEnabled(true);
    expect(insideBox({ x: .2, y: .1 }, box.box)).toBe(false);
    expect(store.begin(box, { x: .2, y: .1 })).toBeNull();
    const gesture = store.begin(box, { x: .2, y: .3 })!;
    gesture.move({ x: .6, y: .4 });
    expect(gesture.active()).toBe(false);
    const exit = boundaryPoint({ x: .2, y: .3 }, { x: .6, y: .4 }, box.box);
    expect(exit.x).toBeCloseTo(.4); expect(exit.y).toBeCloseTo(.35);
    gesture.move({ x: .3, y: .35 });
    expect(store.strokes()[0]!.points).toEqual([{ x: .2, y: .3 }, exit]);
    store.setEnabled(false); expect(store.hasInk("1(a)")).toBe(true);
  });

  it("tracks captured revisions separately from sheet drafts and keeps paper after submission", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const draft = vi.fn(); store.subscribeDraft(draft);
    const first = store.submissionRevision("a");
    const paper = [{ fragment: fragment("a"), points: [{ x: .2, y: .3 }] }];
    store.setPaperCapture(paper);
    expect(store.submissionRevision("a")).toBeGreaterThan(first);
    expect(draft).not.toHaveBeenCalled();
    expect(store.hasInk("a")).toBe(true);
    expect(store.hasInk("b")).toBe(false);
    dot(store, answerSheetFragment("a"), { x: .1, y: .2 });
    const revision = store.submissionRevision("a");
    store.setPaperCapture(structuredClone(paper));
    expect(store.submissionRevision("a")).toBe(revision);
    const exporter = vi.fn(async () => new ArrayBuffer(1));
    store.registerExporter(exporter);
    await store.exportPng("a");
    expect(exporter).toHaveBeenCalledWith([...paper, ...store.draftStrokes("a")], "a");
    store.clear("a", store.revision("a"));
    expect(store.draftStrokes("a")).toEqual([]);
    expect(store.hasInk("a")).toBe(true);
    store.setPaperCapture([]);
    expect(store.hasInk("a")).toBe(false);
  });

  it("isolates erase by page and undo and clear by unit", () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const a = fragment(), b = fragment("1(b)", 1), continuation = fragment("1(a)", 2);
    dot(store, a, { x: .2, y: .3 }); dot(store, b, { x: .2, y: .3 }); dot(store, continuation, { x: .2, y: .3 });
    const bRevision = store.revision("1(b)");
    store.setTool("eraser"); dot(store, a, { x: .2, y: .3 });
    expect(store.strokes().map(s => [s.fragment.unitId, s.fragment.pageNumber])).toEqual([["1(a)", 2], ["1(b)", 1]]);
    expect(store.revision("1(b)")).toBe(bRevision);
    store.undo("1(a)"); expect(store.strokes()).toHaveLength(3);
    store.clear("1(a)"); expect(store.hasInk("1(a)")).toBe(false); expect(store.hasAnyInk()).toBe(true);
    store.undo("1(a)"); expect(store.strokes()).toHaveLength(3);
    const revision = store.revision("1(a)"); store.setTool("pen"); dot(store, a, { x: .3, y: .4 });
    expect(store.clear("1(a)", revision)).toBe(false);
    expect(store.clear("1(a)", store.revision("1(a)"))).toBe(true);
    expect(store.canUndo("1(a)")).toBe(false); expect(store.hasInk("1(b)")).toBe(true);
    store.clearAll(); expect(store.hasAnyInk()).toBe(false);
  });

  it("allows the pen nib across a box edge in rendered ink", () => {
    const canvas = createCanvas(600, 800), ctx = canvas.getContext("2d");
    const box = fragment();
    paintInk(ctx as unknown as CanvasRenderingContext2D, [{ fragment: box, points: [{ x: .1, y: .3 }, { x: .1, y: .5 }] }], 600, 800);
    expect(ctx.getImageData(59, 300, 1, 1).data[3]).toBeGreaterThan(0);
    expect(ctx.getImageData(60, 300, 1, 1).data[3]).toBeGreaterThan(0);
  });

  it("validates stored pen preferences and clamps size and pressure", () => {
    expect(resolvePenPreferences(null)).toEqual(DEFAULT_PEN_PREFERENCES);
    expect(resolvePenPreferences({ size: 90, color: "#AB00CD", pressure: false })).toEqual({ size: 12, color: "#ab00cd", pressure: false, smoothing: 5, fingerDraw: false });
    expect(resolvePenPreferences({ size: -1, color: "invalid", pressure: "false" })).toEqual({ size: 1, color: "#111111", pressure: true, smoothing: 5, fingerDraw: false });
    expect(resolvePenPreferences({ fingerDraw: true }).fingerDraw).toBe(true);
    expect(resolvePenPreferences({ fingerDraw: "true" }).fingerDraw).toBe(false);
    expect(resolvePenPreferences({ size: NaN }).size).toBe(3);
    expect(resolvePenPreferences({ smoothing: -10 }).smoothing).toBe(0);
    expect(resolvePenPreferences({ smoothing: 250 }).smoothing).toBe(100);
    expect(resolvePenPreferences({ smoothing: 33.6 }).smoothing).toBe(34);
    expect(resolvePenPreferences({ smoothing: NaN }).smoothing).toBe(5);
    expect(resolvePenPreferences({ smoothing: 50, pressure: false })).toMatchObject({ smoothing: 50, pressure: false });
    expect(resolvePenPreferences({ smoothing: 0, pressure: true })).toMatchObject({ smoothing: 0, pressure: true });
    expect(pressureWidth(undefined)).toBe(1);
    expect(pressureWidth(.5)).toBe(1);
    expect(pressureWidth(-2)).toBeCloseTo(.3);
    expect(pressureWidth(2)).toBeCloseTo(1.7);
  });

  it("ignores touch by default and rolls back an admitted finger stroke when a second finger lands", () => {
    const store = new HandwritingController();
    const box = fragment();
    store.setEnabled(true);
    dot(store, box, { x: .2, y: .3 });
    const original = store.strokes()[0];
    let gesture: ReturnType<HandwritingController["begin"]> = null;
    const guard = new TouchInkGuard(() => gesture?.cancel());
    const first = { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0 };
    const second = { pointerId: 2, pointerType: "touch", isPrimary: false, button: 0 };
    guard.down(first);
    expect(guard.admits(first, store.fingerDraw)).toBe(false);
    guard.up(first);
    store.setPenPreferences({ ...DEFAULT_PEN_PREFERENCES, fingerDraw: true });
    guard.down(first);
    expect(guard.admits(first, store.fingerDraw)).toBe(true);
    let durableEdits = 0;
    store.subscribeDraft(() => durableEdits++);
    gesture = store.begin(box, { x: .25, y: .35 });
    gesture?.move({ x: .3, y: .4 });
    expect(store.strokes()).toHaveLength(2);
    guard.down(second);
    expect(gesture?.active()).toBe(false);
    expect(store.strokes()).toEqual([original]);
    expect(durableEdits).toBe(0);
    expect(guard.admits(second, store.fingerDraw)).toBe(false);
    guard.up(second);
    guard.up(first);
    guard.down(first);
    expect(guard.admits(first, store.fingerDraw)).toBe(true);
    gesture = store.begin(box, { x: .2, y: .3 }, true);
    expect(store.strokes()).toHaveLength(0);
    guard.down(second);
    expect(store.strokes()).toEqual([original]);
    expect(durableEdits).toBe(0);
    store.undo(box.unitId);
    expect(store.strokes()).toHaveLength(0);
  });

  it.each(["blur", "yapexam:mobile-pause"])("recovers from a missed touch release on %s without committing partial ink", (eventName) => {
    const win = new TestDomEventTarget();
    vi.stubGlobal("window", win);
    const store = new HandwritingController();
    const box = fragment();
    store.setEnabled(true);
    store.setPenPreferences({ ...DEFAULT_PEN_PREFERENCES, fingerDraw: true });
    dot(store, box, { x: .2, y: .3 });
    const original = store.strokes()[0];
    const durableEdit = vi.fn();
    store.subscribeDraft(durableEdit);
    let gesture: ReturnType<HandwritingController["begin"]> = null;
    const cancel = vi.fn(() => gesture?.cancel());
    const guard = new TouchInkGuard(cancel);
    const unbind = guard.bind();
    const touch = (pointerId: number) => ({ pointerId, pointerType: "touch", isPrimary: true, button: 0 });
    const down = (pointerId: number) => win.dispatchEvent(Object.assign(new Event("pointerdown"), touch(pointerId)));
    try {
      down(1);
      expect(guard.admits(touch(1), true)).toBe(true);
      gesture = store.begin(box, { x: .25, y: .35 });
      gesture?.move({ x: .3, y: .4 });
      expect(store.strokes()).toHaveLength(2);
      // WebView never delivers pointerup or pointercancel for pointer 1.
      win.dispatchEvent(new Event(eventName));
      expect(gesture?.active()).toBe(false);
      expect(store.strokes()).toEqual([original]);
      expect(durableEdit).not.toHaveBeenCalled();
      down(2);
      expect(guard.admits(touch(2), true)).toBe(true);
      expect(cancel).toHaveBeenCalledTimes(1);
      unbind();
      win.dispatchEvent(new Event("blur"));
      win.dispatchEvent(new Event("yapexam:mobile-pause"));
      down(3);
      expect(guard.admits(touch(3), true)).toBe(false);
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally { unbind(); vi.unstubAllGlobals(); }
  });

  it("snapshots pen color and size across changes, undo, and inverted paper", () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const box = fragment();
    store.setPenPreferences({ size: 2, color: "#111111", pressure: false, smoothing: 0, fingerDraw: false });
    dot(store, box, { x: .2, y: .3 });
    store.setPenPreferences({ size: 12, color: "#cc2222", pressure: true, smoothing: 100, fingerDraw: false });
    dot(store, box, { x: .3, y: .4 });
    expect(store.strokes().map(s => s.smoothing)).toEqual([0, 100]);
    expect(store.strokes().map(s => [s.nib, s.color])).toEqual([[2/800, "#111111"], [12/800, "#cc2222"]]);
    const canvas = createCanvas(600, 800), ctx = canvas.getContext("2d");
    paintInk(ctx as unknown as CanvasRenderingContext2D, store.strokes(), 600, 800, "inverted");
    const darkPaperInk = ctx.getImageData(120, 240, 1, 1).data;
    expect(Array.from(darkPaperInk.slice(0,3))).toEqual([238,238,238]);
    expect(darkPaperInk[3]).toBeGreaterThan(0);
    expect(Array.from(ctx.getImageData(180, 320, 1, 1).data)).toEqual([204,34,34,255]);
    expect(ctx.getImageData(184, 320, 1, 1).data[3]).toBeGreaterThan(0);
    store.undo(box.unitId);
    expect(store.strokes()[0]?.color).toBe("#111111");
    expect(store.strokes()[0]?.smoothing).toBe(0);
  });

  it("renders supported pressure as variable width, leaves mouse and disabled pressure fixed", () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const box = fragment();
    const settings = { size: 12, color: "#0000ff", pressure: true, smoothing: 50, fingerDraw: false };
    store.setPenPreferences(settings);
    const stroke = store.begin(box, { x: .15, y: .3, pressure: 0 })!;
    stroke.move({ x: .35, y: .3, pressure: 1 }); stroke.finish();
    const canvas = createCanvas(600, 800), ctx = canvas.getContext("2d");
    paintInk(ctx as unknown as CanvasRenderingContext2D, store.strokes(), 600, 800);
    expect(ctx.getImageData(90, 245, 1, 1).data[3]).toBe(0);
    expect(ctx.getImageData(210, 245, 1, 1).data[3]).toBeGreaterThan(0);
    const midpoint = ctx.getImageData(150, 240, 1, 1).data;
    expect(Array.from(midpoint)).toEqual([0,0,255,255]);
    store.setPenPreferences({ ...settings, pressure: false });
    const fixed = store.begin(box, { x: .15, y: .4, pressure: 0 })!;
    fixed.move({ x: .35, y: .4, pressure: 1 }); fixed.finish();
    store.setPenPreferences(settings);
    const mouse = store.begin(box, { x: .15, y: .5 })!;
    mouse.move({ x: .35, y: .5 }); mouse.finish();
    expect(store.strokes()[1]?.points.every(p => p.pressure === undefined)).toBe(true);
    expect(store.strokes()[2]?.points.every(p => p.pressure === undefined)).toBe(true);
    const crossing = boundaryPoint({x:.2,y:.3,pressure:0}, {x:.6,y:.3,pressure:1}, box.box);
    expect(crossing.pressure).toBeCloseTo(.5);
  });

  it("exports full source boxes with original colors, including printed content near the bottom and padded ink", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const box = fragment();
    store.setPenPreferences({ size: 12, color: "#cc2222", pressure: true, smoothing: 100, fingerDraw: false });
    dot(store, box, { x: .2, y: .3, pressure: 1 });
    const original = store.strokes()[0]!;
    const bytes = await exportInk(store.strokes(), box.unitId, async (page, edge) => {
      const rendered = await source(page, edge);
      const canvas = rendered.image as unknown as ReturnType<typeof createCanvas>;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#0033cc"; ctx.fillRect(canvas.width * .15, canvas.height * .58, 30, 18);
      ctx.fillStyle = "#00ff00"; ctx.fillRect(canvas.width * .7, canvas.height * .7, 30, 18);
      return rendered;
    }, factory);
    const { width, height, pixels } = await decode(bytes);
    const at = (x: number, y: number) => Array.from(pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
    expect(at(162, 213)).toEqual([204, 34, 34, 255]);
    expect(at(93, 793)).toEqual([0, 51, 204, 255]);
    expect(width).toBe(477); expect(height).toBe(836);
    let unrelatedGreen = false;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === 0 && pixels[i + 1] === 255 && pixels[i + 2] === 0) unrelatedGreen = true;
    expect(unrelatedGreen).toBe(false);
    store.setTool("eraser");
    dot(store, box, { x: .2, y: .327 });
    expect(store.hasInk(box.unitId)).toBe(false);
    store.undo(box.unitId);
    expect(store.strokes()[0]).toBe(original);
  });

  it("exports only the active unit, stacks its pages in order, and writes opaque white PNG", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const a2 = fragment("1(a)", 2), a1 = fragment("1(a)", 1);
    const line = store.begin(a2, { x: .15, y: .3 })!; line.move({ x: .35, y: .3 }); line.finish();
    dot(store, a1, { x: .15, y: .3 });
    const before = await exportInk(store.strokes(), "1(a)", source, factory);
    // Another unit owns a draft on the exact same shared stimulus box.
    dot(store, fragment("1(b)", 1, a1.box), { x: .3, y: .4 });
    const after = await exportInk(store.strokes(), "1(a)", source, factory);
    expect(new Uint8Array(after)).toEqual(new Uint8Array(before));
    expect(Array.from(new Uint8Array(after).slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const { width, height, pixels } = await decode(after);
    expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
    expect(Array.from(pixels.slice(0, 4))).toEqual([255, 255, 255, 255]);
    let topDark = 0, bottomDark = 0, opaque = true;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (pixels[p + 3] !== 255) opaque = false;
      if (pixels[p]! < 100) { if (y < height / 2) topDark++; else bottomDark++; }
    }
    expect(opaque).toBe(true);
    expect(topDark).toBeGreaterThan(0); expect(bottomDark).toBeGreaterThan(topDark * 3);
    await expect(exportInk(store.strokes(), "unknown", source, factory)).rejects.toThrow("No handwriting");
  });

  it("exports a virtual answer sheet without PDF rasterization, trims trailing space and keeps its lowest stroke", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const sheet = answerSheetFragment("1(a)");
    const pen = store.begin(sheet,{x:.2,y:.1})!; pen.move({x:.4,y:.25}); pen.finish();
    dot(store,answerSheetFragment("1(b)"),{x:.8,y:.9});
    const bytes = await exportInk(store.strokes(),"1(a)",async () => { throw new Error("Unexpected PDF raster"); },factory);
    const {width,height,pixels} = await decode(bytes);
    expect(width).toBe(1536);
    expect(height).toBeGreaterThan(650);
    expect(height).toBeLessThan(750);
    let last = 0;
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      if(pixels[(y*width+x)*4]! < 100) last=y;
    }
    expect(last).toBeGreaterThan(500);
    expect(height-last).toBeGreaterThan(150);
    expect(bytes.byteLength).toBeLessThan(4*1024*1024);
  });

  it("stacks trimmed detached paper ink before virtual ink and preserves original printed pixels", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const detached = {...fragment("1(a)",2,[0,0,1,1]),trimTrailing:true};
    dot(store,answerSheetFragment("1(a)"),{x:.2,y:.1});
    dot(store,detached,{x:.2,y:.2});
    const pages:number[]=[];
    const bytes = await exportInk(store.strokes(),"1(a)",async (page,edge) => {
      pages.push(page);const rendered=await source(page,edge);
      const canvas=rendered.image as unknown as ReturnType<typeof createCanvas>;
      const ctx=canvas.getContext("2d");ctx.fillStyle="#0033cc";ctx.fillRect(0,0,30,30);
      return rendered;
    },factory);
    const {width,height,pixels}=await decode(bytes);
    expect(pages).toEqual([2]);
    expect(width).toBe(1536);
    expect(height).toBeLessThan(1100);
    expect(Array.from(pixels.slice(0,4))).toEqual([0,51,204,255]);
    let top=0,bottom=0;
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=(y*width+x)*4;
      if(pixels[i]! < 100 && pixels[i+2]! < 100) {if(y<height*.6)top++;else bottom++;}
    }
    expect(top).toBeGreaterThan(0);expect(bottom).toBeGreaterThan(0);
    expect(Math.max(width,height)).toBeLessThanOrEqual(2048);
  });

  it("keeps bottom printed pixels for a visual answer region even when all ink is at the top", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const graph = {...fragment("1(a)",2,[0,0,1,1]),trimTrailing:false};
    dot(store,graph,{x:.2,y:.1});
    const png = await decode(await exportInk(store.strokes(),"1(a)",async (page,edge) => {
      const rendered=await source(page,edge);
      const canvas=rendered.image as unknown as ReturnType<typeof createCanvas>;
      const ctx=canvas.getContext("2d");ctx.fillStyle="#0033cc";ctx.fillRect(0,canvas.height-30,30,30);
      return rendered;
    },factory));
    expect(png.height).toBe(2048);
    const i=(png.height-1)*png.width*4;
    expect(Array.from(png.pixels.slice(i,i+4))).toEqual([0,51,204,255]);
  });

  it("caps long multi-page crops at 2048 pixels", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    for (let page = 1; page <= 4; page++) {
      const gesture = store.begin(fragment("1(a)", page, [0, 0, 1, 1]), { x: .1, y: .1 })!;
      gesture.move({ x: .9, y: .9 }); gesture.finish();
    }
    const png = await decode(await exportInk(store.strokes(), "1(a)", source, factory));
    expect(png.height).toBe(2048); expect(png.width).toBeLessThan(2048);
  });

  it("rejects an oversized encoded PNG before dispatch", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    dot(store, fragment(), { x: .2, y: .3 });
    await expect(exportInk(store.strokes(), "1(a)", source, (w, h) => {
      const canvas = factory(w, h);
      return { width: w, height: h, getContext: canvas.getContext.bind(canvas), toBlob: callback => callback(new Blob([new Uint8Array(4 * 1024 * 1024 + 1)])) } as HTMLCanvasElement;
    })).rejects.toThrow("4 MiB");
  });

  it("rejects missing source pixels and retains the original draft", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    dot(store, fragment(), { x: .2, y: .3 });
    const revision = store.revision("1(a)");
    await expect(exportInk(store.strokes(), "1(a)", async () => { throw new Error("Source missing"); }, factory)).rejects.toThrow("Source missing");
    expect(store.hasInk("1(a)")).toBe(true);
    expect(store.revision("1(a)")).toBe(revision);
    await expect(store.exportPng("1(a)")).rejects.toThrow("Question source unavailable");
  });
});

describe("whole-paper ink", () => {
  const page = { pageNumber: 1, width: 600, height: 800, rotation: 0 };
  const line = (x: number, y: number, length = 12) => ({
    fragment: fragment("paper"), points: [{ x, y }, { x: x + length / page.width, y }],
  });
  const box = (unitId: string, y: number, extra: Partial<OverlayBox> = {}): OverlayBox => ({
    id: unitId, unitId, box: [.3, y, .4, .08], mark: null, questionMarks: null, schemeMaxMarks: null,
    sectionTag: "", drift: [], ...extra,
  });
  const units = ["a", "b", "c", "d"].map(emptyUnit);
  const spaces = [{ pageKey: "q:1", box: fragment().box }];
  it("projects prompts, gaps and trimmed answer spaces, ignoring short marks and saved or blocked neighbors", () => {
    const boxesByPage = new Map([[1, [box("a", .1), box("a", .3, { isAnswerSpace: true, sourceId: "line" }),
      box("b", .5), box("c", .7, { isChoice: true }), box("d", .85)]]]);
    const input = { units: [units[0]!, units[1]!, { ...units[2]!, choice: { options: [] } }, { ...units[3]!, structureReview: "blocked" }],
      answeredUnitIds: new Set<string>(), boxesByPage };
    const noise = [line(.4,.12,0), line(.2,.13,.6)];
    expect(detectPaperInkUnits({ ...input, paperStrokes: noise }).size).toBe(0);
    const paperStrokes = [line(.4,.11), line(.4,.27), line(.4,.35), line(.4,.72), line(.4,.88)];
    const detected = detectPaperInkUnits({ ...input, paperStrokes });
    expect([...detected.keys()]).toEqual(["a"]);
    expect(detected.get("a")?.map(s => s.fragment.sourceId)).toEqual([undefined, "line", "line"]);
    expect(detected.get("a")?.[1]?.fragment.trimTrailing).toBe(true);
    expect(drawTarget({ boxes: boxesByPage, selectedUnitId: null }, page, { x: .4, y: .27 })).toBe("a");
    expect(detectPaperInkUnits({ ...input, paperStrokes, answeredUnitIds: new Set(["a"]) }).size).toBe(0);
    expect(detectPaperInkUnits({ ...input, paperStrokes: [line(.4,.11,4), line(.4,.12,4)] }).size).toBe(1);
  });
  it("resolves shared figures by same-page answer spaces, ties and committed order", () => {
    const figure = box("", .1, { stimulusUnitIds: ["c", "b", "a"], sourceId: "figure" });
    const boxes = new Map([[1, [figure, box("b", .4, { sourceOrder: 1 }), box("a", .6, { sourceOrder: 0 })]], [2, [box("c", .1)]]]);
    const setup = (a: boolean | undefined, b: boolean | undefined, saved: string[] = []) => ({
      boxes, boxesByPage: boxes, selectedUnitId: "b", answeredUnitIds: new Set(saved), paperStrokes: [line(.251,.12)],
      units: units.map(u => {
        const detached = u.unitId === "a" ? a : u.unitId === "b" && b;
        return detached === undefined ? u : { ...u, answerSpaces: detached ? spaces : [] };
      }),
    });
    const winners = (a: boolean | undefined, b: boolean | undefined, saved?: string[]) => [...detectPaperInkUnits(setup(a,b,saved)).keys()];
    // The assembler omits answerSpaces entirely when no detached space exists.
    expect(winners(true, undefined)).toEqual(["b"]);
    expect(winners(undefined, false)).toEqual(["a", "b"]);
    expect(winners(undefined, undefined)).toEqual(["a", "b"]);
    expect(drawTarget(setup(undefined, true), page, { x: .4, y: .12 })).toBe("a");
    expect(drawTarget(setup(false, undefined), page, { x: .4, y: .12 })).toBe("b");
    expect(winners(false,true)).toEqual(["a"]);
    expect(winners(false,true,["b"])).toEqual(["a"]);
    expect(winners(false,false)).toEqual(["a","b"]);
    expect(winners(true,true)).toEqual(["a"]);
    expect(winners(true,true,["a"])).toEqual([]);
    expect(winners(true,true,["a","b"])).toEqual([]);
    expect(winners(true,undefined,["b"])).toEqual([]);
    expect(winners(false,false,["a"])).toEqual(["b"]);
    expect(winners(false,false,["a","b"])).toEqual([]);
    expect(drawTarget(setup(false,true), page, { x: .251, y: .12 })).toBe("a");
    expect(drawTarget(setup(false,false), page, { x: .4, y: .12 })).toBe("b");
    expect(drawTarget(setup(false,true,["a"]), page, { x: .4, y: .12 })).toBe("b");
  });
  it("keeps a saved figure out of a sibling's direct answer while allowing manual capture", () => {
    const figure = box("", .1, { stimulusUnitIds: ["a", "b"], sourceId: "figure" });
    const boxesByPage = new Map([[1, [figure, box("a", .4), box("b", .6)]]]);
    const paperStrokes = [line(.4,.12), line(.4,.42)];
    const detected = detectPaperInkUnits({ boxesByPage, paperStrokes, answeredUnitIds: new Set(["b"]),
      units: units.map(u => u.unitId === "a" ? { ...u, answerSpaces: spaces } : u) });
    expect([...detected.keys()]).toEqual(["a"]);
    expect(detected.get("a")?.map(s => s.points)).toEqual([paperStrokes[1]!.points]);
    expect(captureUnitStrokes("a", paperStrokes, boxesByPage)).toHaveLength(2);
  });
});
