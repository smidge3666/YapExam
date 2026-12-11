import { access, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { E } from "@shared/errors.js";
import { INVOKABLE_CHANNELS, PUSH_CHANNELS } from "@shared/ipc.js";
import { FINAL, IDS, RAW, SECOND, SECRET, recordTake, voiceFixture } from "../test-support/voice-fixture.js";
import { allowCaptureMedia, createVoiceIpc, validateVoiceRequest, VOICE_INVOKES } from "./voice-ipc.js";
import { OperationDoc } from "./answer-docs.js";

const matcher = (code: string) => ({ ok: false, error: { code, detail: null } });
function deferred() {
  let release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  return { done, release };
}

describe("Voice IPC and session departure", () => {
  it("strictly validates warm session and utterance requests", () => {
    const { unitId, ...run } = IDS;
    const session = { ...run, sessionVoiceId: "warm-1" };
    const hold = { ...session, utteranceId: "utterance-1" };
    const cut = { ...hold, lastSeq: 0, mode: "commit", reason: "switch", nextUnitId: SECOND.unitId, nextUtteranceId: "utterance-2", nextFresh: true };
    expect(validateVoiceRequest("voice:sessionOpen", session)).toEqual(session);
    expect(validateVoiceRequest("voice:holdStart", { ...hold, unitId, fresh: true })).toMatchObject({ fresh: true });
    expect(validateVoiceRequest("voice:holdChunk", { ...hold, seq: 0, pcm: new ArrayBuffer(4) })).toMatchObject({ seq: 0 });
    expect(validateVoiceRequest("voice:holdCut", cut)).toEqual(cut);
    expect(validateVoiceRequest("voice:sessionClose", { ...session, reason: "idle" })).toMatchObject({ reason: "idle" });
    expect(() => validateVoiceRequest("voice:sessionOpen", { ...session, credential: SECRET })).toThrow();
    expect(() => validateVoiceRequest("voice:holdStart", { ...hold, unitId, fresh: "true" })).toThrow();
    expect(() => validateVoiceRequest("voice:holdChunk", { ...hold, seq: -1, pcm: new ArrayBuffer(4) })).toThrow();
    expect(() => validateVoiceRequest("voice:holdChunk", { ...hold, seq: 0, pcm: [] })).toThrow();
    expect(() => validateVoiceRequest("voice:holdCut", { ...cut, reason: "release" })).toThrow();
    expect(() => validateVoiceRequest("voice:holdCut", { ...cut, mode: "cancel" })).toThrow();
    expect(() => validateVoiceRequest("voice:holdCut", { ...cut, nextUtteranceId: undefined })).toThrow();
    expect(() => validateVoiceRequest("voice:holdCut", { ...hold, lastSeq: null, mode: "commit", reason: "release", nextFresh: false })).toThrow();
    expect(() => validateVoiceRequest("voice:sessionClose", { ...session, reason: "switch" })).toThrow();
    expect(PUSH_CHANNELS).toEqual(expect.arrayContaining(["voice:sessionState", "voice:utteranceTranscript", "voice:pipeline"]));
  });
  it("allows explicit empty text reset but refuses a forged reset with nonempty text or voice evidence", () => {
    const draft = { ...IDS, expectedRevision: 0, structureRevision: "a".repeat(64), text: "", ink: [] };
    expect(validateVoiceRequest("answer:draftSave", { ...draft, resetText: true })).toMatchObject({ resetText: true });
    expect(() => validateVoiceRequest("answer:draftSave", { ...draft, resetText: false })).toThrow();
    expect(() => validateVoiceRequest("answer:draftSave", { ...draft, text: "typed", resetText: true })).toThrow();
    expect(() => validateVoiceRequest("answer:draftSave", { ...draft, voiceDraftId: "voice", resetText: true })).toThrow();
  });
  it("allowlists wire data, denies untrusted/dead peers and binds both frame and capture generation", async () => {
    const f = await voiceFixture();
    await f.seed(); await f.seed(SECOND);
    const service = vi.fn((id: string, sid: string) => f.service.voice(id, sid));
    const invoke = createVoiceIpc(service, f.notify);
    const peer = f.peer(), other = f.peer();
    try {
      expect(VOICE_INVOKES.every(channel => INVOKABLE_CHANNELS.includes(channel))).toBe(true);
      expect(PUSH_CHANNELS).toEqual(expect.arrayContaining(["voice:state", "voice:transcript"]));
      expect(await invoke("voice:start", null, IDS)).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:start", peer, { ...IDS, subjectId: "../wrong" })).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:start", peer, { ...IDS, secret: SECRET })).toMatchObject(matcher(E.ANSWER_STALE));
      expect(service).not.toHaveBeenCalled();
      const started = await invoke("voice:start", peer, IDS);
      expect(started.ok).toBe(true);
      if (!started.ok) throw Error("synthetic capture did not start");
      const cap = { ...IDS, captureId: started.value.captureId };
      const chunk = { ...cap, seq: 0, pcm: new ArrayBuffer(4) };
      expect(await invoke("answer:review", peer, { ...IDS, draftId: null, text: FINAL })).toMatchObject(matcher(E.ANSWER_BUSY));
      expect(await invoke("answer:normalize", peer, { ...IDS, draftId: null, text: FINAL, requestId: "req", reviewId: "review" })).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("answer:send", peer, { ...IDS, draftId: null, finalText: FINAL, submissionId: "submit", reviewId: "review",
        expectedRevision: 0, formatId: null, proceedWrong: false })).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:chunk", other, chunk)).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:chunk", peer, { ...chunk, sessionId: SECOND.sessionId })).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:chunk", peer, { ...chunk, pcm: new Uint8Array(4) })).toMatchObject(matcher(E.VOICE_PCM));
      expect(await invoke("voice:chunk", peer, chunk)).toEqual({ ok: true, value: { ackSeq: 0 } });
      const stop = { ...cap, mode: "finish", reason: "release", lastSeq: 0 };
      expect(await invoke("voice:stop", peer, stop)).toMatchObject({ ok: true, value: { state: "finished" } });
      expect(await invoke("voice:stop", peer, stop)).toMatchObject({ ok: true, value: { state: "finished" } });
      expect(other.send).not.toHaveBeenCalled();
      expect(peer.send.mock.calls.map(([, out]) => (out as { eventSeq: number }).eventSeq)).toEqual([1, 2, 3, 4]);
      const draft = { ...IDS, draftId: started.value.draftId, text: FINAL };
      expect(await invoke("answer:review", other, draft)).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:start", peer, IDS)).toMatchObject({ ok: true });
      expect(await invoke("answer:review", peer, draft)).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:chunk", peer, chunk)).toMatchObject(matcher(E.ANSWER_STALE));
      peer.live.mockReturnValue(false);
      expect(await invoke("voice:start", peer, IDS)).toMatchObject(matcher(E.ANSWER_STALE));
    } finally { await f.service.closeAll(); }
  });

  it("denies media outside an eligible top-level audio-only lease", async () => {
    const url = "file:///app/index.html";
    const request = { isMainFrame: true, requestingUrl: url, mediaTypes: ["audio"], securityOrigin: "file://" };
    expect(allowCaptureMedia(true, url, "media", request)).toBe(true);
    expect(allowCaptureMedia(false, url, "media", request)).toBe(false);
    expect(allowCaptureMedia(true, url, "display-capture", request)).toBe(false);
    for (const invalid of [{ mediaTypes: ["audio", "video"] }, { mediaTypes: ["video"] }, { mediaTypes: [] },
      { securityOrigin: "https://example.invalid" }, { requestingUrl: "file:///different/index.html" }, { isMainFrame: false }]) {
      expect(allowCaptureMedia(true, url, "media", { ...request, ...invalid })).toBe(false);
    }
    const dev = "http://localhost:5173/";
    const devRequest = { isMainFrame: true, requestingUrl: dev, mediaTypes: ["audio"] };
    expect(allowCaptureMedia(true, dev, "media", devRequest, "http://localhost:5173")).toBe(true);
    expect(allowCaptureMedia(true, dev, "media", devRequest, "http://localhost:5174")).toBe(false);

    let eligibility!: () => boolean;
    const f = await voiceFixture({ host: { acquireCapture: (_peer, eligible) => { eligibility = eligible; return () => {}; } } });
    try {
      await f.seed();
      const peer = f.peer();
      const service = f.service.voice(IDS.subjectId, IDS.sessionId);
      const start = service.start(peer, IDS);
      expect(eligibility()).toBe(false);
      const { captureId } = await start;
      expect(eligibility()).toBe(true);
      const stop = service.stop(peer, { ...IDS, captureId, mode: "cancel", lastSeq: null, reason: "leave" });
      expect(eligibility()).toBe(false);
      await stop;
    } finally { await f.service.closeAll(); }
  });

  it("cancels a stalled handshake by capture ID before start ACK, then permits another take", async () => {
    const opening = deferred();
    const f = await voiceFixture({ waitOpen: opening.done });
    try {
      await f.seed();
      const peer = f.peer();
      const invoke = createVoiceIpc((a, b) => f.service.voice(a, b), f.notify);
      const capture = { ...IDS, captureId: "pending-attempt" };
      const start = invoke("voice:start", peer, capture);
      await vi.waitFor(() => expect(f.sockets).toHaveLength(1));
      expect(peer.send).not.toHaveBeenCalled();
      const stop = { ...capture, mode: "cancel", lastSeq: null, reason: "release" };
      expect(await invoke("voice:stop", f.peer(), stop)).toMatchObject(matcher(E.ANSWER_STALE));
      f.notify.mockClear();
      expect(await invoke("voice:stop", peer, stop)).toMatchObject({ ok: true, value: { state: "cancelled" } });
      expect(await start).toMatchObject(matcher(E.VOICE_INTERRUPTED));
      expect(f.order).toContain("lease:released");
      expect(f.sockets[0]?.readyState).toBe(3);
      expect(f.notify).not.toHaveBeenCalled();
      opening.release();
      expect(await invoke("voice:start", peer, { ...IDS, captureId: "new-attempt" })).toMatchObject({
        ok: true, value: { captureId: "new-attempt" },
      });
    } finally { opening.release(); await f.service.closeAll(); }
  });

  it("Close/Switch/Delete share a departure barrier; drops late frames and waits for socket closure before SQLite and unlink", async () => {
    const socketGate = deferred();
    const f = await voiceFixture({ waitClose: socketGate.done });
    const { harness, dir } = await f.seed(); await f.seed(SECOND);
    const peer = f.peer();
    const invoke = createVoiceIpc((a, b) => f.service.voice(a, b), f.notify);
    try {
      const started = await invoke("voice:start", peer, IDS);
      if (!started.ok) throw Error("synthetic capture did not start");
      const capture = { ...IDS, captureId: started.value.captureId };
      const before = peer.send.mock.calls.length;
      const close = f.service.withDeparture(IDS.subjectId, IDS.sessionId, async () => {
        await f.service.close(IDS.subjectId, IDS.sessionId);
        f.order.push("sqlite:closed");
      });
      const remove = f.service.withDeparture(IDS.subjectId, IDS.sessionId, async () => {
        await f.service.closeForDeletion(IDS.subjectId, IDS.sessionId);
        await rm(dir, { recursive: true });
        f.order.push("unlink");
      });
      const switched = close.then(async () => {
        f.order.push("switch");
        expect(await invoke("answer:get", peer, SECOND)).toEqual({ ok: true, value: { answer: null } });
      });
      await vi.waitFor(() => expect(f.order).toContain("socket:close"));
      expect(f.service.isOpen(IDS.subjectId, IDS.sessionId)).toBe(true);
      expect(f.order).not.toContain("unlink");
      expect(await invoke("voice:chunk", peer, { ...capture, seq: 0, pcm: new ArrayBuffer(4) })).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:start", peer, IDS)).toMatchObject(matcher(E.ANSWER_STALE));
      expect(await invoke("voice:stop", peer, { ...capture, mode: "finish", lastSeq: null, reason: "release" })).toMatchObject(matcher(E.ANSWER_STALE));
      f.sockets[0]!.result();
      expect(peer.send).toHaveBeenCalledTimes(before);
      socketGate.release();
      await Promise.all([close, remove, switched]);
      const sequence = ["socket:close", "socket:closed", "lease:released", "sqlite:closed", "switch", "unlink"];
      expect(f.order.filter(step => sequence.includes(step))).toEqual(sequence);
      await expect(access(dir)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(f.service.ensureOpenForRead(IDS.subjectId, IDS.sessionId)).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await expect(access(dir)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(harness.inspect(ctx)).rejects.toThrow();
    } finally { socketGate.release(); await f.service.closeAll(); }
  });

  it("aborts the actual Formatter signal and drains its task and safe log before deletion", async () => {
    const started = deferred(), network = deferred();
    const format = vi.fn(async (_subjectId: string, _text: string, _target: string, signal: AbortSignal) => {
      signal.addEventListener("abort", () => { order.push("formatter:aborted"); }, { once: true });
      started.release();
      await network.done;
      order.push("formatter:returned");
      signal.throwIfAborted();
      return "must-not-commit";
    });
    const f = await voiceFixture({ host: { format } });
    const { order } = f;
    const { harness, dir } = await f.seed();
    const peer = f.peer();
    const invoke = createVoiceIpc((a, b) => f.service.voice(a, b), f.notify);
    try {
      const draft = await recordTake(f.service, peer);
      const review = await invoke("answer:review", peer, { ...draft, text: FINAL });
      if (!review.ok) throw Error("no review");
      const req = { ...draft, reviewId: review.value.reviewId };
      const normalized = invoke("answer:normalize", peer, { ...req, requestId: "format-1", text: FINAL });
      await started.done;
      expect((await harness.snapshot(OperationDoc, ctx))?.current).toMatchObject({ kind: "format", state: "active" });
      const removing = f.service.withDeparture(IDS.subjectId, IDS.sessionId, async () => {
        await f.service.closeForDeletion(IDS.subjectId, IDS.sessionId);
        order.push("storage:closed");
      });
      await vi.waitFor(() => expect(order).toContain("formatter:aborted"));
      expect(order).not.toContain("storage:closed");
      expect(await invoke("answer:send", peer, { ...req, submissionId: "late", expectedRevision: 0, finalText: FINAL, formatId: null, proceedWrong: false })).toMatchObject(matcher(E.ANSWER_STALE));
      network.release();
      expect(await normalized).toMatchObject(matcher(E.VOICE_INTERRUPTED));
      await removing;
      expect(order.slice(-3)).toEqual(["formatter:aborted", "formatter:returned", "storage:closed"]);
      const log = await readFile(join(dir, "session-log.jsonl"), "utf8");
      expect(log).toContain("voice.format.settle");
      for (const forbidden of [RAW, FINAL, SECRET, "must-not-commit", dir]) expect(log).not.toContain(forbidden);
      await f.service.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
      expect(await invoke("answer:listAnswered", peer, { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId })).toEqual({ ok: true, value: [] });
    } finally { network.release(); await f.service.closeAll(); }
  });

  it("drains a Send admitted before Close and preserves the previous committed answer", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), entered = deferred(), policyGate = deferred();
    const invoke = createVoiceIpc((a, b) => f.service.voice(a, b), f.notify);
    try {
      const draft = await recordTake(f.service, peer);
      const review = await invoke("answer:review", peer, { ...draft, text: FINAL });
      if (!review.ok) throw Error("no review");
      const request = { ...draft, reviewId: review.value.reviewId, expectedRevision: 0, submissionId: "saved",
        finalText: FINAL, formatId: null, proceedWrong: false };
      expect(await invoke("answer:send", peer, request)).toMatchObject({ ok: true, value: { revision: 1 } });
      f.policy.gate = policyGate.done;
      f.policy.onRead = entered.release;
      const pending = invoke("answer:send", peer, { ...request, expectedRevision: 1, submissionId: "interrupted" });
      await entered.done;
      const closed = vi.fn();
      const switching = f.service.withDeparture(IDS.subjectId, IDS.sessionId,
        () => f.service.close(IDS.subjectId, IDS.sessionId)).then(closed);
      expect(await invoke("answer:send", peer, request)).toMatchObject(matcher(E.ANSWER_STALE));
      expect(closed).not.toHaveBeenCalled();
      policyGate.release();
      expect(await pending).toMatchObject(matcher(E.ANSWER_STALE));
      await switching;
      await f.service.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
      expect(await invoke("answer:get", peer, IDS)).toMatchObject({ ok: true, value: { answer: { revision: 1, finalText: FINAL } } });
    } finally { policyGate.release(); await f.service.closeAll(); }
  });
});
