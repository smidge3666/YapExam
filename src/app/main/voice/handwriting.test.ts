import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { IDS, voiceFixture } from "../test-support/voice-fixture.js";
import { createVoiceIpc } from "./voice-ipc.js";
import { parseHandwritingReading, validateInk } from "./handwriting.js";
import { createHandwritingModelCaller, type PageModelTarget } from "../analysis/page-model-caller.js";

const ink = () => Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1).buffer;
describe("handwriting recognition and commit", () => {
  it("checks PNG signature/size and parses only bounded literal reading objects", () => {
    expect(() => validateInk(ink())).not.toThrow();
    expect(() => validateInk(new ArrayBuffer(9))).toThrow();
    expect(() => validateInk(new ArrayBuffer(4 * 1024 * 1024 + 1))).toThrow();
    expect(parseHandwritingReading('{"text":"10⁻¹ mol","unreadableReason":"sign unclear"}')).toEqual({ text: "10⁻¹ mol", unreadableReason: "sign unclear" });
    expect(parseHandwritingReading('{"text":"","isVisualOnly":true}')).toEqual({ text: "", isVisualOnly: true });
    expect(() => parseHandwritingReading('{"text":"answer","question":"extra"}')).toThrow();
    expect(() => parseHandwritingReading('{"text":1}')).toThrow();
  });
  it("sends only the unchanged ink and prompt through Vision plan transport", async () => {
    const dispatch = vi.fn(async () => ({ text: '{"text":"10⁻¹ mol"}', usage: null }));
    const caller = createHandwritingModelCaller(async () => null, dispatch);
    const target = { kind: "chatgpt-plan", providerId: "fixture", modelId: "fixture", inputModalities: ["image", "text"],
      contextLength: null, thinking: "off", temperature: null, maxOutputTokens: null, planOptions: {} } as PageModelTarget;
    const png = new Uint8Array(ink());
    await caller.call(target, { handwritingPng: png, promptText: "literal reading", signal: new AbortController().signal, timeoutMs: 1000, slowWarnMs: 1000 });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith("fixture", expect.objectContaining({
      instructions: "literal reading", content: [{ type: "image", mimeType: "image/png", data: Buffer.from(png).toString("base64") }]
    }));
  });
  it("keeps recognition stateless and drops cancelled replies; only the owning frame cancels", async () => {
    let signal: AbortSignal | undefined;
    let reply!: (value: { text: string }) => void;
    const recognizeHandwriting = vi.fn(async (_subject: string, _png: ArrayBuffer, s: AbortSignal) => {
      signal = s;
      return new Promise<{ text: string }>(resolve => { reply = resolve; });
    });
    const f = await voiceFixture({ host: { recognizeHandwriting } });
    await f.seed();
    const invoke = createVoiceIpc((subjectId, sessionId) => f.service.voice(subjectId, sessionId), f.notify);
    const peer = f.peer(), other = f.peer();
    try {
      const req = { ...IDS, requestId: "read", pngBytes: ink() };
      expect(await invoke("handwriting:recognize", null, req)).toMatchObject({ ok: false });
      expect(await invoke("handwriting:recognize", peer, { ...req, runId: "wrong" })).toMatchObject({ ok: false });
      expect(await invoke("handwriting:recognize", peer, { ...req, pngBytes: new ArrayBuffer(9) })).toMatchObject({ ok: false });
      expect(recognizeHandwriting).not.toHaveBeenCalled();
      const pending = invoke("handwriting:recognize", peer, req);
      await vi.waitFor(() => expect(recognizeHandwriting).toHaveBeenCalledTimes(1));
      const cancel = { ...IDS, requestId: "read" };
      await invoke("handwriting:cancel", other, cancel);
      expect(signal?.aborted).toBe(false);
      expect(await invoke("handwriting:recognize", peer, req)).toMatchObject({ ok: false, error: { code: E.ANSWER_BUSY } });
      await invoke("handwriting:cancel", peer, cancel);
      expect(signal?.aborted).toBe(true);
      reply({ text: "late private reading" });
      expect(await pending).toMatchObject({ ok: false });
      expect(await invoke("answer:get", peer, IDS)).toEqual({ ok: true, value: { answer: null } });
      const next = invoke("handwriting:recognize", peer, { ...req, requestId: "next" });
      await vi.waitFor(() => expect(recognizeHandwriting).toHaveBeenCalledTimes(2));
      reply({ text: "10⁻¹ mol" });
      expect(await next).toEqual({ ok: true, value: { text: "10⁻¹ mol" } });
      expect(await invoke("answer:get", peer, IDS)).toEqual({ ok: true, value: { answer: null } });
    } finally { await f.service.closeAll(); }
  });
  it("shares idempotent revision commits, preserves a typed draft and reloads only final handwriting text", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const draft = await s.review(peer, { ...IDS, draftId: null, text: "typed draft" });
      const req = { ...IDS, expectedRevision: 0, submissionId: "ink-submit", text: "10⁻¹ mol" };
      expect(await s.saveHandwriting(peer, req)).toMatchObject({ revision: 1 });
      expect(await s.saveHandwriting(peer, req)).toMatchObject({ revision: 1 });
      await expect(s.saveHandwriting(peer, { ...req, text: "wrong" })).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
      await expect(s.saveHandwriting(peer, { ...req, submissionId: "stale" })).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
      expect(await s.get(peer, IDS)).toMatchObject({ answer: { finalText: req.text, inputBasis: "handwriting", rawTranscript: "", segments: [], normalizedText: null } });
      expect((await s.review(peer, { ...IDS, draftId: draft.draftId, text: "typed draft" })).draftId).toBe(draft.draftId);
      await f.service.close(IDS.subjectId, IDS.sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
        const after = reopened.voice(IDS.subjectId, IDS.sessionId);
        expect(await after.get(f.peer(), IDS)).toMatchObject({ answer: { finalText: req.text, inputBasis: "handwriting", revision: 1 } });
        expect(await after.saveHandwriting(f.peer(), req)).toMatchObject({ revision: 1 });
        expect(await after.saveHandwriting(f.peer(), { ...req, submissionId: "correction", expectedRevision: 1, text: "10⁻² mol" })).toMatchObject({ revision: 2 });
        expect(f.formatter).not.toHaveBeenCalled();
      } finally { await reopened.closeAll(); }
    } finally { await f.service.closeAll(); }
  });
});
