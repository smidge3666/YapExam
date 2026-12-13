import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CompressedPageCache, baselineDimensions, bitmapKey, renderCachePage,
  selectResolution, sufficient, validPng, lookupBitmap, lookupVisibleBitmap, decodeBitmap,
  encodeBitmap, clearPdfRenderCache, invalidatePdfRenderCache, pendingBitmap, cacheHasBitmap,
} from "./render-cache.js";

const identity = { subjectId: "subject", sessionId: "session", slot: "question" as const, sha256: "a".repeat(64) };
const page = renderCachePage(identity, 1, 0);
const key = (pixelWidth: number, pixelHeight: number, pageNumber = 1) =>
  ({ ...page, pageNumber, pixelWidth, pixelHeight });
function png(k: ReturnType<typeof key>, bytes = 64): ArrayBuffer {
  // Header fixture for metadata validation, not a real image decoder fixture.
  const data = new ArrayBuffer(bytes);
  const view = new DataView(data);
  view.setUint32(0,0x89504e47);
  view.setUint32(4,0x0d0a1a0a);
  view.setUint32(8,13);
  view.setUint32(12,0x49484452);
  view.setUint32(16,k.pixelWidth);
  view.setUint32(20,k.pixelHeight);
  return data;
}
const ok = <T>(value: T) => ({ok:true as const,value});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return {promise,resolve};
};

afterEach(() => { invalidatePdfRenderCache(); vi.unstubAllGlobals(); });

describe("compressed display cache", () => {
  it("isolates slot, source content, page, rotation, and exact backing dimensions", () => {
    const k = key(800,1200);
    const alternatives = [
      {...k, slot: "scheme" as const}, {...k, sha256: "b".repeat(64)},
      {...k, pageNumber: 2}, {...k, rotation: 90},
      {...k, pixelWidth: 801}, {...k, sessionId: "another"},
    ];
    const cache = new CompressedPageCache();
    expect(cache.put(k,png(k))).toBe(true);
    for (const alternate of alternatives) {
      expect(bitmapKey(alternate)).not.toBe(bitmapKey(k));
      expect(cache.get(alternate)).toBeUndefined();
    }
  });

  it("selects the smallest sufficient same-aspect entry, otherwise the best preview", () => {
    const entries = [key(1600,2400),key(800,1200),key(1000,1500),key(1200,800)]
      .map(key => ({key,bytes:64}));
    expect(selectResolution(entries,key(800,1200))?.key).toEqual(key(800,1200));
    expect(selectResolution(entries,key(900,1350))?.key).toEqual(key(1000,1500));
    const preview = selectResolution(entries,key(1800,2700))!;
    expect(preview.key).toEqual(key(1600,2400));
    expect(sufficient(preview.key,key(1800,2700))).toBe(false);
    expect(selectResolution(entries,key(500,500))).toBeNull();
    expect(baselineDimensions(600,800)).toEqual({pixelWidth:1200,pixelHeight:1600});
    expect(baselineDimensions(800,600)).toEqual({pixelWidth:1600,pixelHeight:1200});
  });

  it("retains only baseline plus recent variant and evicts the least recently used by bytes", () => {
    const cache = new CompressedPageCache(3 * 64);
    const baseline = key(800,1600), old = key(400,800), sharp = key(1200,2400);
    expect(cache.put(baseline,png(baseline))).toBe(true);
    expect(cache.put(old,png(old))).toBe(true);
    expect(cache.put(sharp,png(sharp))).toBe(true);
    expect(cache.get(old)).toBeUndefined();
    expect(cache.usedBytes).toBe(128);
    const second = key(800,1600,2), third = key(800,1600,3);
    cache.put(second,png(second));
    cache.get(baseline); // recently used; the sharp variant is now oldest
    cache.put(third,png(third));
    expect(cache.get(sharp)).toBeUndefined();
    expect(cache.get(baseline)).toBeDefined();
    expect(cache.usedBytes).toBe(192);
    cache.clear();
    expect(cache.usedBytes).toBe(0);
  });

  it("rejects incorrect PNG signatures, dimensions, and over-budget decoded sizes", () => {
    const k = key(800,1200);
    expect(validPng(new ArrayBuffer(64),k)).toBe(false);
    expect(validPng(png(k),key(800,1201))).toBe(false);
    const enormous = key(8000,12000);
    expect(validPng(png(enormous),enormous)).toBe(false);
    expect(new CompressedPageCache(32).put(k,png(k))).toBe(false);
  });

  it("does not start a second decoder until the previous bitmap is closed", async () => {
    const a = key(800,1200), b = key(800,1200,2);
    const held = deferred<ImageBitmap>();
    const closeA = vi.fn(), closeB = vi.fn();
    const makeBitmap = vi.fn().mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce({width:800,height:1200,close:closeB});
    const read = vi.fn().mockImplementation(async ({key}) => ok(png(key)));
    vi.stubGlobal("window",{harness:{"pdfCache:read":read}});
    vi.stubGlobal("createImageBitmap",makeBitmap);
    const canvas = () => ({getContext:() => ({drawImage:vi.fn()})}) as unknown as HTMLCanvasElement;
    const first = decodeBitmap({key:a,bytes:64,source:"L3",epoch:1},canvas(),()=>true);
    const second = decodeBitmap({key:b,bytes:64,source:"L3",epoch:1},canvas(),()=>true);
    await vi.waitFor(()=>expect(makeBitmap).toHaveBeenCalledTimes(1));
    expect(read).toHaveBeenCalledTimes(1);
    held.resolve({width:800,height:1200,close:closeA} as unknown as ImageBitmap);
    expect(await first).toBe("hit");
    expect(await second).toBe("hit");
    expect(makeBitmap).toHaveBeenCalledTimes(2);
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(closeB).toHaveBeenCalledTimes(1);
  });

  it("never looks up a populated cache after a visible page has bypassed an unfinished encode", async () => {
    vi.useFakeTimers();
    const lookup = vi.fn();
    const write = vi.fn().mockResolvedValue(ok(true));
    const get = vi.spyOn(CompressedPageCache.prototype, "get");
    const entries = vi.spyOn(CompressedPageCache.prototype, "entries");
    const k = key(100, 200);
    vi.stubGlobal("window", { harness: { "pdfCache:lookup": lookup, "pdfCache:write": write } });
    let finish!: BlobCallback;
    const canvas = { toBlob: (callback: BlobCallback) => { finish = callback; } } as HTMLCanvasElement;
    try {
      const encoding = encodeBitmap(k, canvas, 1, () => true, vi.fn());
      const visible = lookupVisibleBitmap(page, k);
      await vi.advanceTimersByTimeAsync(32);
      expect(await visible).toEqual({ candidate: null, epoch: null });
      get.mockClear();
      entries.mockClear();
      finish(new Blob([png(k)], { type: "image/png" }));
      expect(await encoding).toBe(true);
      expect(write).toHaveBeenCalledOnce();
      expect(get).not.toHaveBeenCalled();
      expect(entries).toHaveBeenCalledTimes(1); // insertion only, not lookupBitmap
      expect(lookup).not.toHaveBeenCalled();
      expect(cacheHasBitmap(k)).toBe(true);
    } finally {
      get.mockRestore();
      entries.mockRestore();
      vi.useRealTimers();
    }
  });

  it("lets visible pages bypass slow disk metadata while clear still drains the lookup", async () => {
    vi.useFakeTimers();
    const metadata = deferred<ReturnType<typeof ok<{ epoch: number; entries: never[] }>>>();
    const clear = vi.fn().mockResolvedValue(ok({ epoch: 3 }));
    vi.stubGlobal("window", { harness: { "pdfCache:lookup": () => metadata.promise, "pdfCache:clear": clear } });
    try {
      const visible = lookupVisibleBitmap(page, key(100, 200));
      await vi.advanceTimersByTimeAsync(35);
      expect(await visible).toEqual({ candidate: null, epoch: null });
      const clearing = clearPdfRenderCache();
      await Promise.resolve();
      expect(clear).not.toHaveBeenCalled();
      metadata.resolve(ok({ epoch: 1, entries: [] }));
      await clearing;
      expect(clear).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("clear waits for pinned encoding, rejects late writes, and empties warm bytes", async () => {
    const k = key(800,1200);
    let finish!: BlobCallback;
    const unpin = vi.fn();
    const write = vi.fn().mockResolvedValue(ok(true));
    const lookup = vi.fn().mockResolvedValue(ok({epoch:2,entries:[]}));
    const clear = vi.fn().mockResolvedValue(ok({epoch:2,usedBytes:0,limitBytes:512}));
    vi.stubGlobal("window",{harness:{"pdfCache:write":write,"pdfCache:lookup":lookup,"pdfCache:clear":clear}});
    const canvas = {toBlob:(callback:BlobCallback)=>{finish=callback;}} as unknown as HTMLCanvasElement;
    const encode = encodeBitmap(k,canvas,1,()=>true,unpin)!;
    expect(pendingBitmap(k)).toBe(encode);
    const clearing = clearPdfRenderCache();
    expect(clear).not.toHaveBeenCalled();
    expect(unpin).not.toHaveBeenCalled();
    finish(new Blob([png(k)],{type:"image/png"}));
    expect(await encode).toBe(false);
    await clearing;
    expect(unpin).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledTimes(1);
    expect((await lookupBitmap(page,k)).candidate).toBeNull();
  });
});
