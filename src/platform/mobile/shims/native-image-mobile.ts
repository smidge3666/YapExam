// Browser image decoding is asynchronous; the mobile build awaits it at the
// single core cropSourceImage boundary. All subsequent operations are local.
type Rect = { x: number; y: number; width: number; height: number };

class MobileImage {
  constructor(private readonly canvas: HTMLCanvasElement) {}
  isEmpty(): boolean { return !this.canvas.width || !this.canvas.height; }
  getSize() { return { width: this.canvas.width, height: this.canvas.height }; }
  crop({ x, y, width, height }: Rect): MobileImage {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Image canvas unavailable.");
    ctx.drawImage(this.canvas, x, y, width, height, 0, 0, width, height);
    return new MobileImage(canvas);
  }
  toBitmap(): Buffer {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("Image canvas unavailable.");
    const { width, height } = this.canvas;
    const rgba = ctx.getImageData(0, 0, width, height).data;
    // Match the native bitmap's premultiplied BGRA byte order.
    const bitmap = Buffer.alloc(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      const a = rgba[i + 3]!;
      bitmap[i] = Math.round(rgba[i + 2]! * a / 255);
      bitmap[i + 1] = Math.round(rgba[i + 1]! * a / 255);
      bitmap[i + 2] = Math.round(rgba[i]! * a / 255);
      bitmap[i + 3] = a;
    }
    return bitmap;
  }
  toPNG(): Buffer {
    const png = this.canvas.toDataURL("image/png");
    if (!png.startsWith("data:image/png;base64,")) throw new Error("Image encoding failed.");
    return Buffer.from(png.slice("data:image/png;base64,".length), "base64");
  }
}

export const nativeImage = {
  async createFromBuffer(bytes: Uint8Array): Promise<MobileImage> {
    const canvas = document.createElement("canvas");
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)]));
    } catch {
      // Electron represents undecodable input as an empty image. The shared
      // crop routine checks isEmpty() and supplies its own controlled error.
      canvas.width = canvas.height = 0;
      return new MobileImage(canvas);
    }
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Image canvas unavailable.");
      ctx.drawImage(bitmap, 0, 0);
      return new MobileImage(canvas);
    } finally { bitmap.close(); }
  },
};
