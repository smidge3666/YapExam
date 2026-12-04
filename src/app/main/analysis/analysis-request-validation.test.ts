/**
 * IPC runtime validation (contract §9; review finding 5).
 *
 * The shared TypeScript payload declaration is a contract, not a check: a sandboxed renderer
 * can call the bridge with anything. These predicates are what the handlers actually run, so
 * they are tested directly with hostile and malformed shapes.
 */

import { describe, expect, it } from "vitest";
import { isValidBitmapRequest, validateStartRequest } from "./analysis-ipc.js";

const ID = "a".repeat(32);
const SESSION = "b".repeat(32);
const DIGEST = "c".repeat(64);

const validStart = {
  subjectId: ID,
  sessionId: SESSION,
  questionPageRange: null,
  schemePageRange: "5-12, 14",
  questionPageCount: 29,
  schemePageCount: 29,
};

describe("analysis:start validation", () => {
  it("accepts a well-formed request", () => {
    expect(validateStartRequest(validStart)).toBeNull();
    expect(validateStartRequest({ ...validStart, fresh: true })).toBeNull();
    expect(validateStartRequest({ ...validStart, fresh: false })).toBeNull();
    expect(validateStartRequest({ ...validStart, fresh: "true" })).toMatch(/boolean/);
  });

  const badIds = [
    ["path traversal in subjectId", { ...validStart, subjectId: "../../etc/passwd" }],
    ["uppercase hex in sessionId", { ...validStart, sessionId: "A".repeat(32) }],
    ["short id", { ...validStart, subjectId: "abc" }],
    ["non-string id", { ...validStart, subjectId: 42 }],
  ] as const;

  for (const [name, request] of badIds) {
    it(`rejects ${name}`, () => {
      expect(validateStartRequest(request)).toMatch(/32 lowercase hex/);
    });
  }

  it("rejects a non-string, non-null range", () => {
    expect(validateStartRequest({ ...validStart, questionPageRange: 5 })).toMatch(/string or null/);
    expect(validateStartRequest({ ...validStart, schemePageRange: {} })).toMatch(/string or null/);
  });

  it("rejects an implausible page count", () => {
    expect(validateStartRequest({ ...validStart, questionPageCount: 0 })).toMatch(/PageCount/);
    expect(validateStartRequest({ ...validStart, questionPageCount: -3 })).toMatch(/PageCount/);
    expect(validateStartRequest({ ...validStart, schemePageCount: 10_001 })).toMatch(/PageCount/);
    expect(validateStartRequest({ ...validStart, schemePageCount: 2.5 })).toMatch(/PageCount/);
  });
});

describe("analysis:submitBitmap validation", () => {
  const validBitmap = {
    subjectId: ID,
    sessionId: SESSION,
    runId: "run-1",
    pageKey: "q:07",
    requestId: "00000000-0000-4000-8000-000000000001", purpose: "analysis", reason: "initial",
    kind: "image", mimeType: "image/png",
    bytes: new ArrayBuffer(8),
    longEdgePx: 1600,
    pixelWidth: 1064,
    pixelHeight: 1600,
    sha256: DIGEST,
  };

  it("accepts a well-formed submission", () => {
    expect(isValidBitmapRequest(validBitmap)).toBe(true);
  });

  it("accepts only a byte-free initial analysis blank and a declared image MIME", () => {
    const { bytes, sha256, mimeType, ...identity } = validBitmap;
    const blank = { ...identity, kind: "blank" };
    expect(isValidBitmapRequest(blank)).toBe(true);
    expect(isValidBitmapRequest({ ...blank, bytes })).toBe(false);
    expect(isValidBitmapRequest({ ...blank, sha256 })).toBe(false);
    expect(isValidBitmapRequest({ ...blank, mimeType })).toBe(false);
    expect(isValidBitmapRequest({ ...blank, purpose: "grading" })).toBe(false);
    expect(isValidBitmapRequest({ ...blank, reason: "fallback_after_cap" })).toBe(false);
    expect(isValidBitmapRequest({ ...validBitmap, mimeType: "image/webp" })).toBe(true);
    expect(isValidBitmapRequest({ ...validBitmap, mimeType: undefined })).toBe(false);
  });

  it("rejects a page key that is not a slot-page address", () => {
    for (const pageKey of ["", "07", "q-07", "q:7", "x:07", "../q:07"]) {
      expect(isValidBitmapRequest({ ...validBitmap, pageKey })).toBe(false);
    }
  });

  it("accepts either binary form and rejects everything else", () => {
    // Both are legitimate across the bridge: Electron structured-clones an ArrayBuffer, and
    // a sender may hand over a typed-array view of one.
    expect(isValidBitmapRequest({ ...validBitmap, bytes: new Uint8Array(8) })).toBe(true);
    expect(isValidBitmapRequest({ ...validBitmap, bytes: new ArrayBuffer(8) })).toBe(true);

    // Anything that is not binary is refused: a string, a plain object, null, undefined.
    expect(isValidBitmapRequest({ ...validBitmap, bytes: "AAAA" })).toBe(false);
    expect(isValidBitmapRequest({ ...validBitmap, bytes: {} })).toBe(false);
    expect(isValidBitmapRequest({ ...validBitmap, bytes: null })).toBe(false);
    expect(isValidBitmapRequest({ ...validBitmap, bytes: undefined })).toBe(false);
  });

  it("rejects a digest that is not a sha256 hex string", () => {
    for (const sha256 of ["", "abc", "C".repeat(64), "g".repeat(64)]) {
      expect(isValidBitmapRequest({ ...validBitmap, sha256 })).toBe(false);
    }
  });

  it("rejects implausible dimensions", () => {
    expect(isValidBitmapRequest({ ...validBitmap, longEdgePx: 0 })).toBe(false);
    expect(isValidBitmapRequest({ ...validBitmap, pixelWidth: -1 })).toBe(false);
    expect(isValidBitmapRequest({ ...validBitmap, pixelHeight: 1.5 })).toBe(false);
  });

  it("rejects a missing run or identity", () => {
    expect(isValidBitmapRequest({ ...validBitmap, runId: "" })).toBe(false);
    expect(isValidBitmapRequest({ ...validBitmap, subjectId: "x" })).toBe(false);
  });
});
