import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeImage } from "./native-image-mobile.js";

afterEach(() => vi.unstubAllGlobals());

function canvasFixture(pixels: number[] = [], png = "iVBORw0KGgo=") {
  const context = {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(pixels) })),
  };
  return {
    width: 300, height: 150,
    getContext: vi.fn(() => context),
    toDataURL: vi.fn(() => "data:image/png;base64," + png),
    context,
  };
}

describe("mobile native image adapter", () => {
  it.each([new Uint8Array(), Uint8Array.of(1, 2, 3)])("returns an empty image when decoding fails", async bytes => {
    const canvas = canvasFixture();
    vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });
    vi.stubGlobal("createImageBitmap", vi.fn(async () => {
      throw new DOMException("Undecodable image", "InvalidStateError");
    }));
    const image = await nativeImage.createFromBuffer(bytes);
    expect(image.isEmpty()).toBe(true);
    expect(image.getSize()).toEqual({ width: 0, height: 0 });
    expect(canvas.getContext).not.toHaveBeenCalled();
  });

  it("decodes, crops, premultiplies BGRA pixels and exports PNG bytes", async () => {
    const source = canvasFixture();
    const cropped = canvasFixture([200, 100, 50, 128, 20, 40, 60, 255, 255, 255, 255, 0, 1, 2, 3, 255]);
    const bitmap = { width: 4, height: 3, close: vi.fn() };
    const createElement = vi.fn().mockReturnValueOnce(source).mockReturnValueOnce(cropped);
    const decode = vi.fn(async (_blob: Blob) => bitmap);
    vi.stubGlobal("document", { createElement });
    vi.stubGlobal("createImageBitmap", decode);

    const bytes = Uint8Array.of(137, 80, 78, 71);
    const image = await nativeImage.createFromBuffer(bytes);
    expect(new Uint8Array(await decode.mock.calls[0]![0].arrayBuffer())).toEqual(bytes);
    expect(image.isEmpty()).toBe(false);
    expect(image.getSize()).toEqual({ width: 4, height: 3 });
    expect(source.context.drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0);
    expect(bitmap.close).toHaveBeenCalledTimes(1);

    const crop = image.crop({ x: 1, y: 1, width: 2, height: 2 });
    expect(crop.getSize()).toEqual({ width: 2, height: 2 });
    expect(crop.isEmpty()).toBe(false);
    expect(cropped.context.drawImage).toHaveBeenCalledExactlyOnceWith(source, 1, 1, 2, 2, 0, 0, 2, 2);
    expect([...crop.toBitmap()]).toEqual([25, 50, 100, 128, 60, 40, 20, 255, 0, 0, 0, 0, 3, 2, 1, 255]);
    expect(cropped.context.getImageData).toHaveBeenCalledExactlyOnceWith(0, 0, 2, 2);
    expect([...crop.toPNG()]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(cropped.toDataURL).toHaveBeenCalledExactlyOnceWith("image/png");
  });
});
