import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import type { StoredAnswer } from "@shared/voice.js";

export class HandwritingFault extends Error {}
const invalid = () => new HandwritingFault("The handwriting image was invalid. Rewrite or try again.");
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_EDGE = 2048;
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
}

/** Only accept bounded, complete PNGs in the ordinary 8-bit canvas export formats. */
export function validateInk(value: unknown): asserts value is ArrayBuffer {
  if (!(value instanceof ArrayBuffer) || value.byteLength < 57 || value.byteLength > MAX_BYTES) throw invalid();
  const png = Buffer.from(value);
  if (!png.subarray(0, 8).equals(signature)) throw invalid();
  let width = 0, height = 0, channels = 0;
  const compressed: Buffer[] = [];
  let ended = false, dataEnded = false;
  for (let offset = 8; offset < png.length;) {
    if (offset + 12 > png.length) throw invalid();
    const size = png.readUInt32BE(offset), end = offset + 12 + size;
    if (end > png.length) throw invalid();
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(png.subarray(offset + 4, end - 4)) !== png.readUInt32BE(end - 4)) throw invalid();
    if (offset === 8 && type !== "IHDR") throw invalid();
    if (type === "IHDR") {
      if (offset !== 8 || size !== 13) throw invalid();
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[data[9]!] ?? 0;
      if (!width || !height || width > MAX_EDGE || height > MAX_EDGE || !channels ||
          data[8] !== 8 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) throw invalid();
    } else if (type === "IDAT") {
      if (dataEnded) throw invalid();
      compressed.push(data);
    } else {
      if (compressed.length) dataEnded = true;
      if (type === "IEND") {
        if (size !== 0 || end !== png.length || !compressed.length) throw invalid();
        ended = true;
      } else if (type !== "PLTE" && type[0] === type[0]?.toUpperCase()) throw invalid();
    }
    offset = end;
  }
  if (!ended) throw invalid();
  const stride = 1 + width * channels, expected = stride * height;
  let pixels: Buffer;
  try { pixels = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected }); }
  catch { throw invalid(); }
  if (pixels.length !== expected) throw invalid();
  for (let row = 0; row < pixels.length; row += stride) if (pixels[row]! > 4) throw invalid();
}

/** The stored hash is a binding to the exact submitted PNG bytes, not a transcription. */
export function decodeHandwritingImage(image: unknown): Buffer {
  if (!image || typeof image !== "object") throw invalid();
  const { pngBase64, sha256 } = image as Partial<NonNullable<StoredAnswer["handwritingImage"]>>;
  if (typeof pngBase64 !== "string" || pngBase64.length > Math.ceil(MAX_BYTES / 3) * 4 ||
      typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw invalid();
  const bytes = Buffer.from(pngBase64, "base64");
  if (bytes.toString("base64") !== pngBase64 || createHash("sha256").update(bytes).digest("hex") !== sha256) throw invalid();
  validateInk(Uint8Array.from(bytes).buffer);
  return bytes;
}

/** Legacy recognized text remains readable but cannot establish a handwriting image revision. */
export function hasAnswerContent(answer: StoredAnswer): boolean {
  if (!answer.answered || !Number.isSafeInteger(answer.revision) || answer.revision <= 0) return false;
  if (answer.handwritingImage === undefined && answer.inputBasis !== "handwriting") return typeof answer.finalText === "string" && !!answer.finalText.trim();
  if (answer.inputBasis !== "handwriting" || answer.finalText !== "") return false;
  try { decodeHandwritingImage(answer.handwritingImage); return true; }
  catch { return false; }
}
