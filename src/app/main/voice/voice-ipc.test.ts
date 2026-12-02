import { access, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { E } from "@shared/errors.js";
import { INVOKABLE_CHANNELS, PUSH_CHANNELS } from "@shared/ipc.js";
import { FINAL, IDS, RAW, SECOND, SECRET, recordTake, voiceFixture } from "../test-support/voice-fixture.js";
import { createVoiceIpc, VOICE_INVOKES } from "./voice-ipc.js";
import { OperationDoc } from "./answer-docs.js";

const matcher = (code: string) => ({ ok: false, error: { code, detail: null } });
function deferred() {
  let release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  return { done, release };
}

describe("Voice IPC and session departure", () => {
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
