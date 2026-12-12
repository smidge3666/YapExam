import { createHash } from "node:crypto";
import { crc32, deflateSync, inflateSync as aliasedInflate } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { decodeHandwritingImage, validateInk } from "../../../app/main/voice/handwriting.js";
import { inflateSync } from "./node-zlib.js";

vi.mock("node:zlib", async importOriginal => {
  const actual = await importOriginal<typeof import("node:zlib")>();
  const mobile = await import("./node-zlib.js");
  return { ...actual, inflateSync: vi.fn(mobile.inflateSync) };
});

const node = await vi.importActual<typeof import("node:zlib")>("node:zlib");
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function chunk(type: string, data: Uint8Array): Buffer {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length, 0);
  result.write(type, 4, "ascii");
  result.set(data, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}
function png(compressed: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", compressed), chunk("IEND", Buffer.alloc(0))]);
}
const asInk = (bytes: Buffer) => Uint8Array.from(bytes).buffer;
const image = (bytes: Buffer) => ({ pngBase64: bytes.toString("base64"), sha256: createHash("sha256").update(bytes).digest("hex") });

describe("mobile zlib parity", () => {
  it("inflates empty, stored, fixed and dynamic Node zlib streams, with chunk boundaries", () => {
    const raw = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 71 + Math.floor(i / 13)) & 255));
    for (const input of [Buffer.alloc(0), raw, Buffer.alloc(300000, 42)]) {
      for (const options of [{ level: 0 }, { level: 6 }, { strategy: node.constants.Z_FIXED }]) {
        const compressed = node.deflateSync(input, options);
        const limit = Math.max(input.length, 1);
        expect(inflateSync(compressed, { maxOutputLength: limit })).toEqual(node.inflateSync(compressed, { maxOutputLength: limit }));
      }
    }
  });

  it("rejects a decompression bomb, broken checksum and truncated input", () => {
    const compressed = deflateSync(Buffer.alloc(2 * 1024 * 1024, 0));
    const bad = Buffer.from(compressed);
    bad[bad.length - 1] = bad[bad.length - 1]! ^ 1;
    for (const inflate of [inflateSync, node.inflateSync]) {
      expect(() => inflate(compressed, { maxOutputLength: 4 })).toThrow();
      expect(() => inflate(bad, { maxOutputLength: 2 * 1024 * 1024 })).toThrow();
      expect(() => inflate(compressed.subarray(0, -5), { maxOutputLength: 2 * 1024 * 1024 })).toThrow();
    }
  });

  it("uses the aliased inflater in actual handwriting validation and stored image decoding", () => {
    const valid = png(deflateSync(Buffer.from([0, 10, 20, 30])));
    vi.mocked(aliasedInflate).mockClear();
    expect(() => validateInk(asInk(valid))).not.toThrow();
    expect(decodeHandwritingImage(image(valid))).toEqual(valid);
    expect(aliasedInflate).toHaveBeenCalledTimes(2);
    expect(aliasedInflate).toHaveBeenCalledWith(expect.any(Uint8Array), { maxOutputLength: 4 });

    const corrupt = Buffer.from(valid);
    corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 1;
    expect(() => validateInk(asInk(corrupt))).toThrow();
    expect(() => decodeHandwritingImage(image(corrupt))).toThrow();
    // Recomputed PNG CRCs cannot hide a zlib integrity error or output overflow.
    const corruptZlib = deflateSync(Buffer.from([0, 10, 20, 30]));
    corruptZlib[corruptZlib.length - 1] = corruptZlib[corruptZlib.length - 1]! ^ 1;
    for (const invalid of [png(corruptZlib), png(deflateSync(Buffer.alloc(2 * 1024 * 1024)))]) {
      expect(() => validateInk(asInk(invalid))).toThrow();
      expect(() => decodeHandwritingImage(image(invalid))).toThrow();
    }
    expect(() => decodeHandwritingImage({ ...image(valid), sha256: "0".repeat(64) })).toThrow();
  });
});
