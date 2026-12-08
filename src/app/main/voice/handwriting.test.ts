import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { describe, expect, it } from "vitest";
import { E } from "@shared/errors.js";
import { IDS, voiceFixture } from "../test-support/voice-fixture.js";
import { AnswerDoc, answerKey } from "./answer-docs.js";
import { createVoiceIpc, VOICE_INVOKES } from "./voice-ipc.js";
import { decodeHandwritingImage, hasAnswerContent, validateInk } from "./handwriting.js";

// Two ordinary lossless RGB PNGs generated locally from distinct single pixels.
const INK = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";
const OTHER = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgZGIGAAAOAAfXb+R4AAAAAElFTkSuQmCC";
const ink = (base64 = INK) => Uint8Array.from(Buffer.from(base64, "base64")).buffer;
const image = (base64 = INK) => ({ pngBase64: base64, sha256: createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex") });

describe("direct handwriting image submission", () => {
  it("checks actual PNG integrity, extent and the exact stored hash", () => {
    expect(() => validateInk(ink())).not.toThrow();
    expect(() => validateInk(new ArrayBuffer(9))).toThrow();
    expect(() => validateInk(new ArrayBuffer(4 * 1024 * 1024 + 1))).toThrow();
    expect(() => validateInk(ink().slice(0, -1))).toThrow();
    // Valid chunk CRCs do not excuse an excessive edge, bad scanline filter, or truncated decoded pixels.
    expect(() => validateInk(ink("iVBORw0KGgoAAAANSUhEUgAACAEAAAABCAIAAAAqtLKbAAAAHElEQVR4nO3BAQ0AAADCoPdPbQ8HFAAAAAAA8GgYBAABAnBbPQAAAABJRU5ErkJggg=="))).toThrow();
    expect(() => validateInk(ink("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNlYGAAAAAYAAY32LKtAAAAAElFTkSuQmCC"))).toThrow();
    expect(() => validateInk(ink("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=="))).toThrow();
    const corrupted = new Uint8Array(ink());
    corrupted[45] = corrupted[45]! ^ 1;
    expect(() => validateInk(corrupted.buffer)).toThrow();
    expect(decodeHandwritingImage(image())).toEqual(Buffer.from(INK, "base64"));
    expect(() => decodeHandwritingImage({ ...image(), sha256: image(OTHER).sha256 })).toThrow();
    expect(() => decodeHandwritingImage({ ...image(), pngBase64: INK + " " })).toThrow();
  });

  it("only admits direct image saves from a live peer with the exact revision payload", async () => {
    const f = await voiceFixture();
    await f.seed();
    const invoke = createVoiceIpc((subjectId, sessionId) => f.service.voice(subjectId, sessionId), f.notify);
    const peer = f.peer(), req = { ...IDS, submissionId: "ink-save", expectedRevision: 0, pngBytes: ink() };
    try {
      expect(VOICE_INVOKES).not.toContain("handwriting:recognize");
      expect(VOICE_INVOKES).not.toContain("handwriting:cancel");
      expect(await invoke("handwriting:save", null, req)).toMatchObject({ ok: false });
      expect(await invoke("handwriting:save", peer, { ...req, runId: "wrong" })).toMatchObject({ ok: false });
      expect(await invoke("handwriting:save", peer, { ...req, pngBytes: new ArrayBuffer(9) })).toMatchObject({ ok: false });
      expect(await invoke("handwriting:save", peer, { ...req, text: "obsolete OCR payload" })).toMatchObject({ ok: false });
      expect(await invoke("answer:get", peer, IDS)).toEqual({ ok: true, value: { answer: null } });
      expect(await invoke("handwriting:save", peer, req)).toMatchObject({ ok: true, value: { revision: 1 } });
      expect(await invoke("answer:get", peer, IDS)).toMatchObject({ ok: true, value: { answer: { finalText: "", handwritingImage: image() } } });
      expect(f.formatter).not.toHaveBeenCalled();
      expect(f.sockets).toHaveLength(0);
    } finally { await f.service.closeAll(); }
  });

  it("preserves the exact image across idempotent commits, restart and replacement revisions", async () => {
    const f = await voiceFixture();
    const { harness } = await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const draft = await s.review(peer, { ...IDS, draftId: null, text: "typed draft" });
      const req = { ...IDS, expectedRevision: 0, submissionId: "ink-submit", pngBytes: ink() };
      expect(await s.saveHandwriting(peer, req)).toMatchObject({ revision: 1 });
      expect(await s.saveHandwriting(peer, req)).toMatchObject({ revision: 1 });
      await expect(s.saveHandwriting(peer, { ...req, pngBytes: ink(OTHER) })).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
      await expect(s.saveHandwriting(peer, { ...req, submissionId: "stale" })).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
      const saved = (await s.get(peer, IDS)).answer!;
      expect(saved).toMatchObject({ finalText: "", handwritingImage: image(), inputBasis: "handwriting", rawTranscript: "", segments: [], normalizedText: null });
      expect(hasAnswerContent(saved)).toBe(true);
      expect(hasAnswerContent({ ...saved, handwritingImage: undefined })).toBe(false);
      expect(hasAnswerContent({ ...saved, handwritingImage: image(OTHER), finalText: "mixed evidence" })).toBe(false);
      expect(hasAnswerContent({ ...saved, handwritingImage: undefined, finalText: "legacy handwriting reading" })).toBe(false);
      expect(hasAnswerContent({ ...saved, handwritingImage: undefined, inputBasis: undefined, finalText: "typed answer" })).toBe(true);
      const run = { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId };
      expect(await s.list(peer, run)).toEqual([{ unitId: IDS.unitId, revision: 1 }]);
      expect((await s.review(peer, { ...IDS, draftId: draft.draftId, text: "typed draft" })).draftId).toBe(draft.draftId);
      // A corrupted image cannot make an empty revision eligible.
      await harness.commit(async tx => {
        const cell = await tx.doc(AnswerDoc, answerKey(IDS), IDS);
        cell.current!.handwritingImage!.sha256 = "0".repeat(64);
      }, ctx);
      expect(await s.list(peer, run)).toEqual([]);
      await harness.commit(async tx => {
        const cell = await tx.doc(AnswerDoc, answerKey(IDS), IDS);
        cell.current!.handwritingImage = image();
      }, ctx);
      await f.service.close(IDS.subjectId, IDS.sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
        const after = reopened.voice(IDS.subjectId, IDS.sessionId), otherPeer = f.peer();
        expect(await after.get(otherPeer, IDS)).toMatchObject({ answer: { finalText: "", handwritingImage: image(), revision: 1 } });
        expect(await after.saveHandwriting(otherPeer, req)).toMatchObject({ revision: 1 });
        expect(await after.saveHandwriting(otherPeer, { ...req, submissionId: "replacement", expectedRevision: 1, pngBytes: ink(OTHER) })).toMatchObject({ revision: 2 });
        expect(await after.get(otherPeer, IDS)).toMatchObject({ answer: { finalText: "", handwritingImage: image(OTHER), revision: 2 } });
        const review = await after.review(otherPeer, { ...IDS, draftId: null, text: "typed replacement" });
        expect(await after.send(otherPeer, { ...IDS, ...review, submissionId: "typed", expectedRevision: 2, finalText: "typed replacement", proceedWrong: false })).toMatchObject({ revision: 3 });
        const typed = (await after.get(otherPeer, IDS)).answer!;
        expect(typed.handwritingImage).toBeUndefined();
        expect(typed.inputBasis).toBeUndefined();
        expect(typed.finalText).toBe("typed replacement");
        expect(f.formatter).not.toHaveBeenCalled();
      } finally { await reopened.closeAll(); }
    } finally { await f.service.closeAll(); }
  });
});
