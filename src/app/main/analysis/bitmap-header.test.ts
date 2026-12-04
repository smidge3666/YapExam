import { describe, expect, it } from "vitest";
import { matchesBitmapHeader } from "./bitmap-header.js";

const png = Buffer.alloc(33);
Buffer.from([137,80,78,71,13,10,26,10]).copy(png);
png.writeUInt32BE(13,8);
png.write("IHDR",12);
png.writeUInt32BE(1200,16);
png.writeUInt32BE(1600,20);
const chunk = (name: string, payload: Buffer) => {
  const header = Buffer.alloc(8);
  header.write(name); header.writeUInt32LE(payload.length,4);
  return Buffer.concat([header,payload,Buffer.alloc(payload.length & 1)]);
};
const riff = (...chunks: Buffer[]) => {
  const data = Buffer.concat(chunks);
  const header = Buffer.alloc(12); header.write("RIFF"); header.writeUInt32LE(data.length+4,4); header.write("WEBP",8);
  return Buffer.concat([header,data]);
};
const lossy = Buffer.from([0,0,0,0x9d,1,0x2a,0xb0,4,0x40,6]);
const lossless = Buffer.alloc(5); lossless[0] = 0x2f; lossless.writeUInt32LE(1199 | (1599<<14),1);
const extended = Buffer.alloc(10); extended.writeUIntLE(1199,4,3); extended.writeUIntLE(1599,7,3);

describe("analysis bitmap headers", () => {
  it("checks PNG signature, IHDR dimensions and declared MIME", () => {
    expect(matchesBitmapHeader(png,"image/png",1200,1600)).toBe(true);
    expect(matchesBitmapHeader(png,"image/webp",1200,1600)).toBe(false);
    expect(matchesBitmapHeader(png,"image/png",1600,1200)).toBe(false);
    expect(matchesBitmapHeader(png.subarray(0,24),"image/png",1200,1600)).toBe(false);
  });
  it("checks lossy, lossless and extended WebP dimensions", () => {
    for (const bytes of [riff(chunk("VP8 ",lossy)),riff(chunk("VP8L",lossless)),riff(chunk("VP8X",extended),chunk("VP8 ",lossy))]) {
      expect(matchesBitmapHeader(bytes,"image/webp",1200,1600)).toBe(true);
      expect(matchesBitmapHeader(bytes,"image/webp",1201,1600)).toBe(false);
      expect(matchesBitmapHeader(bytes,"image/png",1200,1600)).toBe(false);
      expect(matchesBitmapHeader(bytes.subarray(0,-1),"image/webp",1200,1600)).toBe(false);
    }
  });
  it("rejects inconsistent extended dimensions and chunks beyond the RIFF boundary", () => {
    const wrong = Buffer.from(extended); wrong[4] = wrong[4]! ^ 1;
    expect(matchesBitmapHeader(riff(chunk("VP8X",wrong),chunk("VP8 ",lossy)),"image/webp",1200,1600)).toBe(false);
    const bad = riff(chunk("VP8 ",lossy)); bad.writeUInt32LE(0xffffffff,16);
    expect(matchesBitmapHeader(bad,"image/webp",1200,1600)).toBe(false);
  });
});
