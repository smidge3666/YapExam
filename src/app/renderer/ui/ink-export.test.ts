import { createCanvas } from "@napi-rs/canvas";
import { expect, it, vi } from "vitest";
import { HandwritingController } from "./handwriting.js";
import { paperExporter } from "./ink-export.js";
import type { OverlayBox } from "../pdf/overlay-evidence.js";

const raster = vi.hoisted(() => ({
  open: vi.fn(async () => 1), dispose: vi.fn(),
  renderPage: vi.fn(async () => ({ bytes: new Uint8Array(), mimeType: "image/png" })),
}));
vi.mock("../analysis-rasteriser.js", () => ({ AnalysisRasteriser: class { constructor() { return raster; } } }));

it.each([false, true])("shares one document and closes every bitmap before saving (abort=%s)", async abort => {
  vi.clearAllMocks();
  const close = vi.fn();
  vi.stubGlobal("document", { createElement: () => createCanvas(1,1) });
  vi.stubGlobal("createImageBitmap", async () => Object.assign(createCanvas(600,800), { close }));
  const controller = new AbortController();
  const handwriting = new HandwritingController();
  const regions: OverlayBox[] = ["a","b"].map(unitId => ({ id: unitId, unitId, box: [.1,.2,.4,.2],
    questionMarks: null, schemeMaxMarks: null, mark: null, drift: [], sectionTag: "" }));
  const entries = regions.map(({ unitId, box }) => ({ unitId, strokes: [{
    fragment: { unitId, box, width: 600, height: 800, pageNumber: 1 }, points: [{ x: .2, y: .3 }],
  }] }));
  handwriting.registerBatchExporter(paperExporter("question", "local", () => ({ selectedUnitId: null, boxes: new Map([[1, regions]]) })));
  const saved: string[] = [];
  try {
    const task = handwriting.exportBatch(entries, async (id, bytes) => {
      expect(bytes.byteLength).toBeGreaterThan(0);
      saved.push(id);
      expect(close).toHaveBeenCalledTimes(saved.length);
      if (abort) controller.abort();
    }, controller.signal);
    if (abort) await expect(task).rejects.toMatchObject({ name: "AbortError" });
    else await task;
    expect(saved).toEqual(abort ? ["a"] : ["a","b"]);
    expect(raster.open).toHaveBeenCalledTimes(1);
    expect(raster.renderPage).toHaveBeenCalledTimes(saved.length);
    expect(raster.dispose).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllGlobals(); }
});
