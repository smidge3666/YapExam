import * as node from "node:crypto";
import { describe, expect, it } from "vitest";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "./node-crypto.js";

describe("mobile crypto parity", () => {
  it("matches SHA-256 for binary and incremental UTF-8 input", () => {
    const data = Uint8Array.of(0, 255, 128, 42, 9).subarray(1, 4);
    for (const encoding of ["hex", "base64", "base64url"] as const) {
      expect(createHash("sha256").update("你好").update(data).update("f0", "hex").digest(encoding))
        .toBe(node.createHash("sha256").update("你好").update(data).update("f0", "hex").digest(encoding));
    }
    expect(createHash("sha256").digest()).toEqual(node.createHash("sha256").digest());
  });

  it("matches HMAC-SHA256 for byte and string keys and all cursor encodings", () => {
    for (const key of [Buffer.from([0, 255, 12]), "long secret ".repeat(10)]) {
      const payload = Buffer.from("cursor payload");
      expect(createHmac("sha256", key).update(payload).digest()).toEqual(node.createHmac("sha256", key).update(payload).digest());
      for (const encoding of ["hex", "base64", "base64url"] as const) {
        expect(createHmac("sha256", key).update(payload).digest(encoding))
          .toBe(node.createHmac("sha256", key).update(payload).digest(encoding));
      }
    }
  });

  it("matches equal and different byte views, including offsets and mismatched lengths", () => {
    const first = Uint8Array.of(8, 1, 2, 3, 9).subarray(1, 4);
    for (const other of [Uint8Array.of(1, 2, 3), Uint8Array.of(0, 2, 3), Uint8Array.of(1, 2, 4)]) {
      expect(timingSafeEqual(first, other)).toBe(node.timingSafeEqual(first, other));
    }
    expect(timingSafeEqual(new DataView(first.buffer, first.byteOffset, 3), first)).toBe(true);
    expect(timingSafeEqual(new Uint8Array(), new Uint8Array())).toBe(true);
    expect(() => timingSafeEqual(first, Uint8Array.of(1))).toThrow(RangeError);
    expect(() => node.timingSafeEqual(first, Uint8Array.of(1))).toThrow(RangeError);
  });

  it("returns secure random bytes including WebCrypto-sized chunks and v4 UUIDs", () => {
    expect(randomBytes(0)).toHaveLength(0);
    const first = randomBytes(65537), second = randomBytes(65537);
    expect(first).toHaveLength(65537);
    expect(Buffer.isBuffer(first)).toBe(true);
    expect(first.equals(second)).toBe(false);
    expect(first.some(value => value !== 0)).toBe(true);
    const id = randomUUID();
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(randomUUID()).not.toBe(id);
    expect(() => randomBytes(-1)).toThrow(RangeError);
  });
});
