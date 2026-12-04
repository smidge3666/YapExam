/** Verify the declared image format and dimensions before applying its size cap.
 * This is a bounded header check, not an image decoder. */
export function matchesBitmapHeader(bytes: Uint8Array, mimeType: string, width: number, height: number): boolean {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number, value: string) => offset >= 0 && offset + value.length <= bytes.length &&
    [...value].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  if (mimeType === "image/png") {
    return bytes.length >= 33 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(8) === 13 && tag(12, "IHDR") && view.getUint32(16) === width && view.getUint32(20) === height;
  }
  if (mimeType !== "image/webp" || bytes.length < 20 || !tag(0, "RIFF") || !tag(8, "WEBP") ||
      view.getUint32(4, true) !== bytes.length - 8) return false;
  let canvas: [number, number] | undefined;
  let image: [number, number] | undefined;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset + 4, true);
    const data = offset + 8;
    const next = data + length + (length & 1);
    if (next > bytes.length) return false;
    if (tag(offset, "VP8X")) {
      if (offset !== 12 || length !== 10 || canvas || (bytes[data]! & 0x02)) return false;
      const u24 = (i: number) => bytes[i]! + 256 * bytes[i + 1]! + 65536 * bytes[i + 2]!;
      canvas = [u24(data + 4) + 1, u24(data + 7) + 1];
    } else if (tag(offset, "VP8 ")) {
      if (image || length < 10 || (bytes[data]! & 1) || bytes[data + 3] !== 0x9d || bytes[data + 4] !== 1 || bytes[data + 5] !== 0x2a) return false;
      image = [view.getUint16(data + 6, true) & 0x3fff, view.getUint16(data + 8, true) & 0x3fff];
    } else if (tag(offset, "VP8L")) {
      if (image || length < 5 || bytes[data] !== 0x2f) return false;
      const bits = view.getUint32(data + 1, true);
      if (bits >>> 29) return false;
      image = [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    offset = next;
    if (offset === bytes.length) {
      return image?.[0] === width && image[1] === height && (!canvas || (canvas[0] === width && canvas[1] === height));
    }
  }
  return false;
}
