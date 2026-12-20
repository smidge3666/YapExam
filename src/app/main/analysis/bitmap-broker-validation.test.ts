import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BitmapBroker, type BitmapRequest } from "./bitmap-broker.js";
import { broker, REQUEST, bytes } from "../test-support/bitmap-fixture.js";

/**
 * The shipped fallback sequence (review round 3, finding 1).
 *
 * Round 3's finding was decisive: the broker rejected AND REMOVED the pending request on the
 * first over-cap submission, so the renderer's one permitted re-render had no outstanding
 * request to land on. The 1024 px fallback could never succeed in the product; the earlier
 * tests passed only because they manually opened a second request that the shipped path does
 * not create.
 *
 * These tests therefore drive ONE request through the whole sequence, exactly as the bridge and
 * page Task do: `request()` once, then `accept()` at 1600 px, then at 1024 px.
 */
describe("the over-cap fallback keeps ONE outstanding request (review round 3, finding 1)", () => {
  const over = (longEdgePx: number, size: number) => ({
    ...REQUEST,
    reason: longEdgePx === 1024 ? "fallback_after_cap" as const : "initial" as const,
    bytes: bytes(size),
    mimeType: "image/png",
    pixelWidth: 1,
    pixelHeight: 1,
    longEdgePx,
  });

  it("the FIRST over-cap render is refused but NOT terminal, and names the fallback size", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const refusal = await b.accept(over(1600, 150));

    expect(refusal).toMatchObject({ accepted: false, code: "too_large", retryLongEdgePx: 1024 });
    // The crucial assertion: the SAME request is still waiting. Before the fix it was 0.
    expect(b.pendingCount).toBe(1);
    expect(b.inFlightCount).toBe(1);

    // And the page task's promise has not settled: no failure, no model call, still in progress.
    let settled = false;
    void pending.then(
      () => (settled = true),
      () => (settled = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);

    b.abortAll("test over");
    await expect(pending).rejects.toBeDefined();
  });

  it("a 1024 px fallback that FITS is accepted on that same request: one model call", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const refusal = await b.accept(over(1600, 150));
    expect(refusal).toMatchObject({ accepted: false, retryLongEdgePx: 1024 });

    // The renderer renders once smaller and resubmits onto the still-pending request.
    const accepted = await b.accept(over(1024, 80));
    expect(accepted).toMatchObject({ accepted: true, pageKey: "s:01" });

    // Resolves ONCE, at the fallback size. This is the shipped sequence that previously failed.
    await expect(pending).resolves.toMatchObject({ longEdgePx: 1024 });
    expect(b.pendingCount).toBe(0);
    expect(b.inFlightCount).toBe(0);
  });

  it("a 1024 px fallback that is STILL too large is terminal, with no third render", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    await b.accept(over(1600, 150));
    const terminal = await b.accept(over(1024, 120));

    expect(terminal).toMatchObject({ accepted: false, code: "too_large" });
    expect(terminal.accepted === false && terminal.retryLongEdgePx).toBeUndefined();
    // Settled now, as a typed failure, without waiting for the request timer.
    await expect(pending).rejects.toMatchObject({ code: "too_large" });
    expect(b.pendingCount).toBe(0);
    expect(b.inFlightCount).toBe(0);

    // A third submission finds nothing outstanding: the one permitted fallback is spent.
    const third = await b.accept(over(1024, 50));
    expect(third.accepted).toBe(false);
  });

  it("a submission at the wrong render size is refused, so a third render cannot be smuggled in", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Before any refusal, main expects 1600 px. Answering at 900 px is not the render asked for.
    const wrong = await b.accept(over(900, 10));
    expect(wrong).toMatchObject({ accepted: false, code: "too_large" });
    expect(b.pendingCount).toBe(1);

    b.abortAll("test over");
    await expect(pending).rejects.toBeDefined();
  });

  it("a submission for a different run cannot settle this request", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const wrongRun = await b.accept({ ...over(1600, 10), runId: "run-2" });
    expect(wrongRun).toMatchObject({ accepted: false, code: "unknown_run" });
    expect(b.pendingCount).toBe(1);

    b.abortAll("test over");
    await expect(pending).rejects.toBeDefined();
  });
});

describe("a reply is bound to the renderer that was asked (review finding 5)", () => {
  it("a bitmap from a different renderer is refused", async () => {
    const b = broker();
    const pending = b.request(REQUEST, 42); // asked renderer 42
    await new Promise((resolve) => setTimeout(resolve, 0));

    const image = {
      ...REQUEST,
      bytes: bytes(10),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
    };
    const wrong = await b.accept({ ...image, senderId: 99 });
    expect(wrong).toMatchObject({ accepted: false });
    // The real request is still outstanding, so the correct renderer can still answer.
    expect(b.pendingCount).toBe(1);

    const right = await b.accept({ ...image, senderId: 42 });
    expect(right).toMatchObject({ accepted: true });
    await pending;
  });

  it("a bitmap for an already-committed page is refused before any model call", async () => {
    const b = broker({ committed: (_run, pageKey) => pageKey === "s:01" });
    await expect(b.request(REQUEST)).rejects.toMatchObject({ code: "already_committed" });
  });

  it("a page outside the selected range is never requested from the renderer", async () => {
    const b = broker({ selected: (_run, pageKey) => pageKey !== "s:01" });
    await expect(b.request(REQUEST)).rejects.toMatchObject({ code: "page_out_of_range" });
  });

  it("only one page per analysis slot is pending at a time", async () => {
    const b = broker();
    const first = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(b.request({ ...REQUEST, pageKey: "s:02", pageNumber: 2 })).rejects.toMatchObject({ code: "busy" });
    b.abortAll("test over");
    await expect(first).rejects.toBeDefined();
  });

  it("accepts opposite slots concurrently, rejects duplicate slots and other runs, and routes each result", async () => {
    const b = broker();
    const question: BitmapRequest = { ...REQUEST, slot: "question", pageKey: "q:01", requestId: "q-request-1" };
    const s = b.request(REQUEST, 11);
    const q = b.request(question, 22);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(b.pendingCount).toBe(2);
    await expect(b.request(REQUEST)).rejects.toMatchObject({ code: "busy" });
    await expect(b.request({ ...question, pageKey: "q:02", pageNumber: 2 })).rejects.toMatchObject({ code: "busy" });
    const input = { ...REQUEST, bytes: bytes(10), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, longEdgePx: 1600 };
    expect(await b.accept({ ...input, pageKey: question.pageKey, requestId: question.requestId, senderId: 11 })).toMatchObject({ accepted: false });
    expect(await b.accept({ ...input, pageKey: question.pageKey, requestId: question.requestId, senderId: 22 })).toMatchObject({ accepted: true });
    await expect(q).resolves.toMatchObject({ pageKey: "q:01" });
    expect(b.pendingCount).toBe(1);
    await expect(b.request({ ...question, runId: "other" })).rejects.toMatchObject({ code: "busy" });
    expect(await b.accept({ ...input, pageKey: REQUEST.pageKey, senderId: 11 })).toMatchObject({ accepted: true });
    await expect(s).resolves.toMatchObject({ pageKey: "s:01" });
    expect(b.pendingCount).toBe(0);
  });

  it("grading requests remain exclusive in either direction", async () => {
    const b = new BitmapBroker({
      imageBytesCap: 1000, fallbackLongEdgePx: 1024, requestTimeoutMs: 5000,
      isCommitted: async (_run, key) => key === "q:01" || key === "q:02",
      isSelected: async () => true, isGradeSelected: async () => true,
    });
    const grade: BitmapRequest = { ...REQUEST, slot: "question", pageKey: "q:01", purpose: "grading", requestId: "grade-1" };
    const pendingGrade = b.request(grade);
    const gradeResult = expect(pendingGrade).rejects.toMatchObject({ code: "unknown_run" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(b.request(REQUEST)).rejects.toMatchObject({ code: "busy" });
    await expect(b.request({ ...grade, pageKey: "q:02", pageNumber: 2, requestId: "grade-2" })).rejects.toMatchObject({ code: "busy" });
    b.abortAll("done");
    await gradeResult;
    b.reset();
    const pendingAnalysis = b.request(REQUEST);
    const analysisResult = expect(pendingAnalysis).rejects.toMatchObject({ code: "unknown_run" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(b.request(grade)).rejects.toMatchObject({ code: "busy" });
    b.abortAll("done");
    await analysisResult;
    expect(b.pendingCount).toBe(0);
  });
  it("allows an uncommitted page only for a live practice capture permit", async () => {
    let allowed = false;
    const b = new BitmapBroker({imageBytesCap:1000,fallbackLongEdgePx:1024,requestTimeoutMs:5000,
      isCommitted:async()=>false,isSelected:async()=>false,isGradeSelected:async()=>allowed,
      isPracticeSelected:(run,key)=>allowed&&run==="run-1"&&key==="q:03"});
    const request: BitmapRequest = {...REQUEST,purpose:"grading",slot:"question",pageKey:"q:03",pageNumber:3,requestId:"practice-1"};
    await expect(b.request(request)).rejects.toMatchObject({code:"already_committed"});
    allowed = true;
    await expect(b.request({...request,pageKey:"q:04",pageNumber:4})).rejects.toMatchObject({code:"already_committed"});
    const pending = b.request(request,17);
    const rejection = expect(pending).rejects.toMatchObject({code:"unknown_run"});
    await new Promise(resolve=>setTimeout(resolve,0));
    const input = {...request,bytes:bytes(20),mimeType:"image/png",pixelWidth:100,pixelHeight:1600,senderId:17};
    expect(await b.accept({...input,senderId:18})).toMatchObject({accepted:false});
    allowed=false;
    expect(await b.accept(input)).toMatchObject({accepted:false,code:"already_committed"});
    b.abortAll("done");
    await rejection;
  });
});

function profiledImage(request: BitmapRequest, size: number, mimeType = request.encoding!.mimeType, edge = request.longEdgePx) {
  const bytes = Buffer.alloc(size);
  if (mimeType === "image/png") {
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
    bytes.writeUInt32BE(13, 8); bytes.write("IHDR", 12);
    bytes.writeUInt32BE(edge, 16); bytes.writeUInt32BE(edge, 20);
  } else {
    bytes.write("RIFF"); bytes.writeUInt32LE(size - 8, 4); bytes.write("WEBP", 8);
    bytes.write("VP8 ", 12); bytes.writeUInt32LE(size - 20, 16);
    Buffer.from([0x9d, 1, 0x2a]).copy(bytes, 23);
    bytes.writeUInt16LE(edge, 26); bytes.writeUInt16LE(edge, 28);
  }
  return { ...request, kind: "image" as const, bytes, mimeType, pixelWidth: edge, pixelHeight: edge,
    longEdgePx: edge, reason: edge === request.longEdgePx ? "initial" as const : "fallback_after_cap" as const,
    sha256: createHash("sha256").update(bytes).digest("hex") };
}

const webpRequest: BitmapRequest = { ...REQUEST, encoding: { mimeType: "image/webp", quality: 0.9 }, imageBytesCap: 100 };
const pngRequest: BitmapRequest = { ...REQUEST, encoding: { mimeType: "image/png" }, imageBytesCap: 100 };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe("profiled analysis transport", () => {
  it.each([99, 100, 101])("applies the PNG cap at %i bytes", async size => {
    const b = broker();
    const pending = b.request(pngRequest);
    await tick();
    const result = await b.accept(profiledImage(pngRequest, size));
    if (size <= 100) {
      expect(result).toMatchObject({ accepted: true, bytes: size });
      await expect(pending).resolves.toMatchObject({ mimeType: "image/png" });
    } else {
      expect(result).toMatchObject({ accepted: false, retryLongEdgePx: 1024 });
      expect(await b.accept(profiledImage(pngRequest, 99, "image/png", 1024))).toMatchObject({ accepted: true });
      await expect(pending).resolves.toMatchObject({ longEdgePx: 1024 });
    }
    expect(b.pendingCount).toBe(0);
  });

  it.each([98, 100, 102])("applies the bound WebP cap at %i bytes", async size => {
    const b = broker({ cap: 1000 });
    const pending = b.request(webpRequest);
    await tick();
    const result = await b.accept(profiledImage(webpRequest, size));
    if (size <= 100) expect(result).toMatchObject({ accepted: true, bytes: size });
    else {
      expect(result).toMatchObject({ accepted: false, retryLongEdgePx: 1024 });
      expect(await b.accept(profiledImage(webpRequest, 100, "image/webp", 1024))).toMatchObject({ accepted: true });
    }
    await expect(pending).resolves.toMatchObject({ mimeType: "image/webp" });
    expect(b.pendingCount).toBe(0);
  });

  it.each([80, 120])("settles wrong actual MIME immediately even at %i bytes", async size => {
    const b = broker();
    const rejected = expect(b.request(webpRequest)).rejects.toMatchObject({ code: "encode_format" });
    await tick();
    const result = await b.accept(profiledImage(webpRequest, size, "image/png"));
    expect(result).toMatchObject({ accepted: false, code: "encode_format" });
    expect(result).not.toHaveProperty("retryLongEdgePx");
    await rejected;
    expect(b.pendingCount).toBe(0);
  });

  it.each(["wrong MIME", "second overflow"])("settles a WebP fallback with %s", async mode => {
    const b = broker();
    const code = mode === "wrong MIME" ? "encode_format" : "too_large";
    const rejected = expect(b.request(webpRequest)).rejects.toMatchObject({ code });
    await tick();
    expect(await b.accept(profiledImage(webpRequest, 102))).toMatchObject({ retryLongEdgePx: 1024 });
    const result = await b.accept(profiledImage(webpRequest, 102, mode === "wrong MIME" ? "image/png" : "image/webp", 1024));
    expect(result).toMatchObject({ accepted: false, code });
    expect(result).not.toHaveProperty("retryLongEdgePx");
    await rejected;
    expect(b.pendingCount).toBe(0);
  });

  it.each(["header", "dimensions", "digest"])("rejects a bad %s before size fallback", async what => {
    const b = broker();
    const code = what === "digest" ? "duplicate" : "encode_format";
    const rejected = expect(b.request(webpRequest)).rejects.toMatchObject({ code });
    await tick();
    const image = profiledImage(webpRequest, 102);
    if (what === "header") image.bytes[0] = 0;
    const result = await b.accept({ ...image, ...(what === "dimensions" ? { pixelWidth: 100 } : {}), ...(what === "digest" ? { sha256: "0".repeat(64) } : {}) });
    expect(result).toMatchObject({ accepted: false, code });
    expect(result).not.toHaveProperty("retryLongEdgePx");
    await rejected;
    expect(b.pendingCount).toBe(0);
  });

  it("binds a byte-free blank to the exact pending analysis acquisition", async () => {
    const b = broker();
    const pending = b.request(webpRequest, 42);
    await tick();
    const blank = { ...webpRequest, kind: "blank" as const, pixelWidth: 1200, pixelHeight: 1600, senderId: 42 };
    expect(await b.accept({ ...blank, senderId: 99 })).toMatchObject({ accepted: false });
    expect(await b.accept({ ...blank, requestId: "old" })).toMatchObject({ accepted: false });
    expect(await b.accept({ ...blank, purpose: "grading" })).toMatchObject({ accepted: false });
    expect(b.pendingCount).toBe(1);
    expect(await b.accept(blank)).toEqual({ accepted: true, pageKey: REQUEST.pageKey, bytes: 0 });
    await expect(pending).resolves.toEqual({ kind: "blank", pageKey: REQUEST.pageKey, pixelWidth: 1200, pixelHeight: 1600, longEdgePx: 1600 });
    expect(b.pendingCount).toBe(0);
  });

  it("refuses blanks on fallback and after Close", async () => {
    const b = broker();
    const first = expect(b.request(webpRequest)).rejects.toMatchObject({ code: "unknown_page" });
    await tick();
    expect(await b.accept(profiledImage(webpRequest, 102))).toMatchObject({ retryLongEdgePx: 1024 });
    expect(await b.accept({ ...webpRequest, kind: "blank", reason: "fallback_after_cap", longEdgePx: 1024, pixelWidth: 1024, pixelHeight: 1024 })).toMatchObject({ accepted: false });
    await first;
    const next = expect(b.request(webpRequest)).rejects.toMatchObject({ code: "unknown_run" });
    await tick();
    b.abortAll("closed");
    await next;
    expect(await b.accept({ ...webpRequest, kind: "blank", pixelWidth: 1200, pixelHeight: 1600 })).toMatchObject({ accepted: false, code: "unknown_run" });
    expect(b.pendingCount).toBe(0);
  });
});
