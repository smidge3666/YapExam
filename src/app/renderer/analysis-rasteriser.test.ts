import { afterEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ getDocument: vi.fn(), GlobalWorkerOptions: { workerSrc: "" } }));
vi.mock("pdfjs-dist", () => mock);
import { RENDERER_ANALYSIS_CONFIG } from "./analysis-renderer-config.js";
import { AnalysisRasteriser, isExactWhite } from "./analysis-rasteriser.js";

const white = (width: number, height: number) => new Uint8ClampedArray(width * height * 4).fill(255);

describe("exact white detection", () => {
  it("accepts every fully opaque white pixel and rejects empty or incomplete readback", () => {
    expect(isExactWhite(white(1600, 1200), 1600, 1200)).toBe(true);
    expect(isExactWhite(white(0, 0), 0, 0)).toBe(false);
    expect(isExactWhite(white(1, 1), 2, 1)).toBe(false);
  });

  it.each([0, 1, 2, 3])("rejects a one-level difference in channel %s at any edge", channel => {
    const data = white(1600, 1200);
    for (const pixel of [0, 1599, 1600 * 600, 1600 * 1200 - 1]) {
      data[pixel * 4 + channel] = 254;
      expect(isExactWhite(data, 1600, 1200)).toBe(false);
      data[pixel * 4 + channel] = 255;
    }
  });

  it("rejects a tiny sparse Roman-part sized region, pale ink and transparency", () => {
    const data = white(1600, 1200);
    for (let y = 1; y < 12; y++) for (let x = 1580; x < 1590; x++) data[(y * 1600 + x) * 4] = 1;
    expect(isExactWhite(data, 1600, 1200)).toBe(false);
    const pale = white(10, 10);
    pale[25] = 254;
    expect(isExactWhite(pale, 10, 10)).toBe(false);
    const transparent = white(10, 10);
    transparent[3] = 0;
    expect(isExactWhite(transparent, 10, 10)).toBe(false);
  });
});

function fixture(opts: { ink?: boolean; readbackFails?: boolean; renderFails?: boolean; actualMime?: string } = {}) {
  const cleanup = vi.fn(), destroy = vi.fn(async () => {});
  const render = vi.fn(() => ({ promise: opts.renderFails ? Promise.reject(new Error("render failed")) : Promise.resolve() }));
  const page = { getViewport: ({ scale }: { scale: number }) => ({ width: 8 * scale, height: 10 * scale }), render, cleanup };
  mock.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: async () => page }), destroy });
  const context = { getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
    expect(render).toHaveBeenCalledTimes(1);
    if (opts.readbackFails) throw new Error("readback failed");
    const data = white(w, h);
    if (opts.ink) data[data.length - 4] = 254;
    return { data };
  }) };
  const canvas = {
    width: 0, height: 0, setAttribute: vi.fn(),
    getContext: vi.fn(() => context),
    toDataURL: vi.fn(() => "data:image/png;base64,AA=="),
    toBlob: vi.fn((callback: (blob: Blob) => void, type: string, _quality?: number) =>
      callback(new Blob([new Uint8Array([1, 2, 3])], { type: opts.actualMime ?? type }))),
  };
  vi.stubGlobal("document", { baseURI: "https://local.test/", createElement: vi.fn(() => canvas) });
  const digest = vi.fn(async () => new Uint8Array(32).buffer);
  vi.stubGlobal("crypto", { subtle: { digest } });
  const raster = new AnalysisRasteriser({ maxImagePixels: 1024, canvasAreaBytes: 1024 });
  return { raster, context, canvas, render, cleanup, destroy, digest };
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("renders a small preview without waiting for idle encoding or hashing", async () => {
  const f = fixture();
  try {
    await f.raster.open("https://local.test/page.pdf");
    await expect(f.raster.renderThumbnail(1)).resolves.toBe("data:image/png;base64,AA==");
    expect(f.canvas.toDataURL).toHaveBeenCalledWith("image/png");
    expect(f.canvas.toBlob).not.toHaveBeenCalled();
    expect(f.digest).not.toHaveBeenCalled();
    expect(f.cleanup).toHaveBeenCalledTimes(1);
    expect([f.canvas.width, f.canvas.height]).toEqual([0, 0]);
  } finally { await f.raster.dispose(); }
});

describe("rasteriser white-page bypass", () => {
  it("reads every pixel once after render and releases canvas/page without encoding or hashing", async () => {
    const f = fixture();
    try {
      await f.raster.open("https://local.test/page.pdf");
      expect(await f.raster.renderPage("q:01", 1, 10, { detectBlank: true })).toEqual({
        kind: "blank", pageKey: "q:01", pixelWidth: 8, pixelHeight: 10, longEdgePx: 10,
      });
      expect(f.canvas.getContext).toHaveBeenCalledWith("2d", { alpha: false });
      expect(f.canvas.setAttribute).toHaveBeenCalledWith("data-yapexam-raster", "");
      expect(f.context.getImageData).toHaveBeenCalledExactlyOnceWith(0, 0, 8, 10);
      expect(f.canvas.toBlob).not.toHaveBeenCalled();
      expect(f.digest).not.toHaveBeenCalled();
      expect(f.cleanup).toHaveBeenCalledTimes(1);
      expect([f.canvas.width, f.canvas.height, f.raster.renders]).toEqual([0, 0, 1]);
    } finally { await f.raster.dispose(); }
  });

  it.each([{ ink: true }, { readbackFails: true }])("encodes and hashes when blank proof is absent: %j", async options => {
    const f = fixture(options);
    try {
      await f.raster.open("https://local.test/page.pdf");
      const result = await f.raster.renderPage("q:01", 1, 10, { detectBlank: true });
      expect(result).toMatchObject({ kind: "image", mimeType: "image/png", sha256: "0".repeat(64) });
      expect(f.canvas.toBlob).toHaveBeenCalledTimes(1);
      expect(f.digest).toHaveBeenCalledTimes(1);
      expect(f.cleanup).toHaveBeenCalledTimes(1);
      expect([f.canvas.width, f.canvas.height]).toEqual([0, 0]);
    } finally { await f.raster.dispose(); }
  });

  it("reports actual Blob.type when the browser silently returns PNG for WebP", async () => {
    const f = fixture({ ink: true, actualMime: "image/png" });
    try {
      await f.raster.open("https://local.test/page.pdf");
      const result = await f.raster.renderPage("q:01", 1, 10, { detectBlank: true, encoding: { mimeType: "image/webp", quality: 0.90 } });
      expect(result).toMatchObject({ kind: "image", mimeType: "image/png" });
      expect(f.canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/webp", 0.90);
    } finally { await f.raster.dispose(); }
  });

  it("default grading/full-page and manual repair crop keep PNG and skip blank checks", async () => {
    const f = fixture();
    try {
      await f.raster.open("https://local.test/page.pdf");
      expect(await f.raster.renderPage("s:01", 1, 10)).toMatchObject({ kind: "image", mimeType: "image/png" });
      expect(await f.raster.renderRegion({ pageNumber: 1, box: [0, 0, 0.5, 0.5] }, 10)).toMatchObject({ pixelWidth: 4, pixelHeight: 5 });
      expect(f.context.getImageData).not.toHaveBeenCalled();
      expect(f.canvas.toBlob).toHaveBeenCalledTimes(2);
      expect(f.canvas.toBlob).toHaveBeenLastCalledWith(expect.any(Function), "image/png", undefined);
      expect(f.cleanup).toHaveBeenCalledTimes(2);
    } finally { await f.raster.dispose(); }
  });

  it("cancels a silent PDF task, but renews its watchdog on a render continuation", async () => {
    vi.useFakeTimers();
    const f = fixture();
    let reject!: (err: Error) => void;
    const promise = new Promise<void>((_, fail) => { reject = fail; });
    const task = { promise, cancel: vi.fn(() => reject(new Error("cancelled"))), onContinue: (_resume: () => void) => {} };
    f.render.mockReturnValueOnce(task);
    const budget = RENDERER_ANALYSIS_CONFIG.rasterIdleTimeoutMs;
    try {
      await f.raster.open("https://local.test/page.pdf");
      const failure = expect(f.raster.renderPage("q:01", 1, 10)).rejects.toThrow("stopped making progress");
      await vi.advanceTimersByTimeAsync(budget - 1);
      const resume = vi.fn();
      task.onContinue(resume);
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(budget - 1);
      expect(task.cancel).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await failure;
      expect(f.cleanup).toHaveBeenCalledOnce();
      expect(f.canvas.toBlob).not.toHaveBeenCalled();
      await expect(f.raster.renderPage("q:02", 2, 10)).resolves.toMatchObject({ pageKey: "q:02" });
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); await f.raster.dispose(); }
  });

  it("releases a stalled encoder and ignores its callback after the next page", async () => {
    vi.useFakeTimers();
    const f = fixture();
    let late!: (blob: Blob) => void;
    f.canvas.toBlob.mockImplementationOnce(cb => { late = cb; });
    try {
      await f.raster.open("https://local.test/page.pdf");
      const failure = expect(f.raster.renderPage("s:13", 13, 10)).rejects.toThrow("encoder did not respond");
      await vi.advanceTimersByTimeAsync(RENDERER_ANALYSIS_CONFIG.rasterIdleTimeoutMs);
      await failure;
      expect(f.canvas.width).toBe(0);
      await expect(f.raster.renderPage("s:14", 14, 10)).resolves.toMatchObject({ pageKey: "s:14" });
      late(new Blob());
      expect(f.raster.renders).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); await f.raster.dispose(); }
  });

  it("does not classify an incomplete render and still cleans up", async () => {
    const f = fixture({ renderFails: true });
    try {
      await f.raster.open("https://local.test/page.pdf");
      await expect(f.raster.renderPage("q:01", 1, 10, { detectBlank: true })).rejects.toThrow("render failed");
      expect(f.context.getImageData).not.toHaveBeenCalled();
      expect(f.canvas.toBlob).not.toHaveBeenCalled();
      expect(f.cleanup).toHaveBeenCalledTimes(1);
      expect([f.canvas.width, f.canvas.height]).toEqual([0, 0]);
    } finally { await f.raster.dispose(); }
  });
});
