import { describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { boundaryPoint, exportInk, HandwritingController, insideBox, paintInk, type InkFragment, type InkPoint } from "./handwriting.js";

const fragment = (unitId = "1(a)", pageNumber = 1, box: InkFragment["box"] = [0.1, 0.2, 0.3, 0.4]): InkFragment => ({ unitId, pageNumber, box, width: 600, height: 800 });
const dot = (store: HandwritingController, region: InkFragment, point: InkPoint) => { const stroke = store.begin(region, point); expect(stroke).not.toBeNull(); stroke?.finish(); };
const factory = (w: number, h: number) => createCanvas(w, h) as unknown as HTMLCanvasElement;
async function decode(bytes: ArrayBuffer) {
  const image = await loadImage(new Uint8Array(bytes));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d"); ctx.drawImage(image, 0, 0);
  return { width: canvas.width, height: canvas.height, pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
}

describe("paper handwriting", () => {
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

  it("isolates erase, undo, and clear by question and confirmed fragment", () => {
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

  it("clips even the pen nib to its originating box in rendered ink", () => {
    const canvas = createCanvas(600, 800), ctx = canvas.getContext("2d");
    const box = fragment();
    paintInk(ctx as unknown as CanvasRenderingContext2D, [{ fragment: box, points: [{ x: .1, y: .3 }, { x: .1, y: .5 }] }], 600, 800);
    expect(ctx.getImageData(59, 300, 1, 1).data[3]).toBe(0);
    expect(ctx.getImageData(60, 300, 1, 1).data[3]).toBeGreaterThan(0);
  });

  it("exports only the active unit, stacks its pages in order, and writes opaque white PNG", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    const a2 = fragment("1(a)", 2), a1 = fragment("1(a)", 1);
    const line = store.begin(a2, { x: .15, y: .3 })!; line.move({ x: .35, y: .3 }); line.finish();
    dot(store, a1, { x: .15, y: .3 });
    const before = await exportInk(store.strokes(), "1(a)", factory);
    dot(store, fragment("1(b)", 1, [.6, .6, .3, .3]), { x: .8, y: .8 });
    const after = await exportInk(store.strokes(), "1(a)", factory);
    expect(new Uint8Array(after)).toEqual(new Uint8Array(before));
    expect(Array.from(new Uint8Array(after).slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const { width, height, pixels } = await decode(after);
    expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
    expect(Array.from(pixels.slice(0, 4))).toEqual([255, 255, 255, 255]);
    let topDark = 0, bottomDark = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      expect(pixels[p + 3]).toBe(255);
      if (pixels[p]! < 100) { if (y < height / 2) topDark++; else bottomDark++; }
    }
    expect(topDark).toBeGreaterThan(0); expect(bottomDark).toBeGreaterThan(topDark * 3);
    await expect(exportInk(store.strokes(), "unknown", factory)).rejects.toThrow("No handwriting");
  });

  it("caps long multi-page crops at 2048 pixels", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    for (let page = 1; page <= 4; page++) {
      const gesture = store.begin(fragment("1(a)", page, [0, 0, 1, 1]), { x: .1, y: .1 })!;
      gesture.move({ x: .9, y: .9 }); gesture.finish();
    }
    const png = await decode(await exportInk(store.strokes(), "1(a)", factory));
    expect(png.height).toBe(2048); expect(png.width).toBeLessThan(2048);
  });

  it("rejects an oversized encoded PNG before dispatch", async () => {
    const store = new HandwritingController(); store.setEnabled(true);
    dot(store, fragment(), { x: .2, y: .3 });
    await expect(exportInk(store.strokes(), "1(a)", (w, h) => {
      const canvas = factory(w, h);
      return { width: w, height: h, getContext: canvas.getContext.bind(canvas), toBlob: callback => callback(new Blob([new Uint8Array(4 * 1024 * 1024 + 1)])) } as HTMLCanvasElement;
    })).rejects.toThrow("4 MiB");
  });
});
