import { expect, it, vi } from "vitest";
import type { AppNotification } from "@shared/types.js";
import { currentToastAction, type AnswerActions } from "../ui/AnswerPanel.js";
import type { HarnessApi } from "@shared/ipc.js";
import type { VoiceSessionEvent, VoicePipelineEvent, VoiceUtteranceTranscript } from "@shared/voice.js";
import { SessionVoiceController } from "./session-voice.js";
import { stopSessionCapture } from "./capture.js";

it.each(["answer:send", "answer:normalize"] as const)("a late %s failure cannot offer Retry on a switched or deleted paper", operation => {
  const address = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run", unitId: "1(a)" };
  const failure: AppNotification = { id: "fault", title: "Answer", message: "Try again", severity: "warning", count: 1, createdAt: "",
    action: { kind: "retry" }, context: { ...address, operation, draftId: "draft",
      ...(operation === "answer:send" ? { submissionId: "retry-id" } : { requestId: "retry-id" }) } };
  const binding: AnswerActions = { address, draftId: "draft", busy: false, retry: { operation, id: "retry-id" }, invoke: vi.fn() };
  expect(currentToastAction(failure, binding)).toBe(true);
  // Even deliberate collisions in the draft, request, run and unit IDs must not bind the other paper.
  expect(currentToastAction(failure, { ...binding, address: { ...address, sessionId: "c".repeat(32) } })).toBe(false);
  expect(currentToastAction(failure, null)).toBe(false);
  expect(binding.invoke).not.toHaveBeenCalled();
});

const run = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run" };
const q1 = { ...run, unitId: "1(a)" }, q2 = { ...run, unitId: "2(a)" };
function warmFixture(attach = true) {
  let state!: (event: VoiceSessionEvent) => void, pipeline!: (event: VoicePipelineEvent) => void;
  let transcript!: (event: VoiceUtteranceTranscript) => void, push!: (frame: ArrayBuffer) => void;
  let gated = false;
  const order: string[] = [];
  const offState = vi.fn(), offTranscript = vi.fn(), offPipeline = vi.fn();
  const api = {
    "voice:sessionOpen": vi.fn<HarnessApi["voice:sessionOpen"]>(async req => ({ ok: true, value: { sessionVoiceId: req.sessionVoiceId!, sampleRateHz: 16000, channels: 1 } })),
    "voice:holdStart": vi.fn<HarnessApi["voice:holdStart"]>(async req => { order.push("start:" + req.unitId); return { ok: true, value: undefined }; }),
    "voice:holdChunk": vi.fn<HarnessApi["voice:holdChunk"]>(async req => { order.push("chunk:" + req.utteranceId + ":" + req.seq); return { ok: true, value: { ackSeq: req.seq } }; }),
    "voice:holdCut": vi.fn<HarnessApi["voice:holdCut"]>(async req => { order.push("cut:" + req.utteranceId); return { ok: true, value: { utteranceId: req.utteranceId, state: req.mode === "cancel" ? "cancelled" : "committed" } }; }),
    "voice:sessionClose": vi.fn<HarnessApi["voice:sessionClose"]>(async () => ({ ok: true, value: undefined })),
    onVoiceSessionState: vi.fn((fn: typeof state) => { state = fn; return offState; }),
    onVoiceUtteranceTranscript: vi.fn((fn: typeof transcript) => { transcript = fn; return offTranscript; }),
    onVoicePipeline: vi.fn((fn: typeof pipeline) => { pipeline = fn; return offPipeline; }),
  };
  const saved = vi.fn(), onPipeline = vi.fn(), close = vi.fn(async () => { gated = false; });
  const mic = vi.fn((pcm: (frame: ArrayBuffer) => void) => {
    push = frame => { if (gated) pcm(frame); };
    return { start: async () => true, setStreaming: (value: boolean) => { gated = value; }, close };
  });
  const controller = new SessionVoiceController(run, api, { onUnitSaved: saved, onPipeline }, mic);
  if (attach) controller.attach();
  return { controller, api, order, saved, onPipeline, close, mic, offState, offTranscript, offPipeline, frame: () => push(new ArrayBuffer(3200)),
    state: (event: VoiceSessionEvent) => state(event), pipeline: (event: VoicePipelineEvent) => pipeline(event),
    transcript: (event: VoiceUtteranceTranscript) => transcript(event) };
}

it.each(["hold", "toggle"] as const)("keeps %s streaming through unit switch and serializes outgoing chunks before the cut", async mode => {
  const f = warmFixture(), c = f.controller;
  try {
    await c.startStreaming(q1, mode);
    const old = c.getSnapshot().active!.utteranceId;
    f.frame();
    const cut = c.switchUnit(q2, true);
    const next = c.getSnapshot().active!.utteranceId;
    expect(c.getSnapshot().active).toMatchObject({ unitId: q2.unitId, mode, fresh: true });
    f.frame();
    await cut;
    await c.stopStreaming("commit");
    expect(f.order).toEqual(["start:1(a)", "chunk:" + old + ":0", "cut:" + old, "chunk:" + next + ":0", "cut:" + next]);
    expect(f.api["voice:holdCut"]).toHaveBeenNthCalledWith(1, expect.objectContaining({ lastSeq: 0, nextUnitId: q2.unitId, nextUtteranceId: next, nextFresh: true }));
    expect(f.api["voice:holdCut"]).toHaveBeenNthCalledWith(2, expect.objectContaining({ lastSeq: 0 }));
    f.frame();
    expect(c.getSnapshot().sessionState).toBe("warm");
    expect(f.api["voice:holdChunk"]).toHaveBeenCalledTimes(2);
    await c.startStreaming(q1, mode);
    await c.stopStreaming("cancel");
    expect(f.api["voice:holdCut"]).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "cancel", lastSeq: null }));
    expect(f.mic).toHaveBeenCalledTimes(1);
    expect(f.api["voice:sessionOpen"]).toHaveBeenCalledTimes(1);
    expect(f.close).not.toHaveBeenCalled();
  } finally { await c.close(); c.dispose(); }
});

it("attaches only after commit, detaches and reattaches under StrictMode without duplicate listeners", async () => {
  const f = warmFixture(false), c = f.controller;
  expect(f.api.onVoiceSessionState).not.toHaveBeenCalled();
  expect(f.api.onVoicePipeline).not.toHaveBeenCalled();
  await c.startStreaming(q1, "hold");
  expect(f.api["voice:sessionOpen"]).not.toHaveBeenCalled();
  const firstCleanup = c.attach();
  const stalePipeline = f.api.onVoicePipeline.mock.calls[0]![0];
  firstCleanup();
  expect(f.offState).toHaveBeenCalledTimes(1);
  expect(f.offTranscript).toHaveBeenCalledTimes(1);
  expect(f.offPipeline).toHaveBeenCalledTimes(1);
  const secondCleanup = c.attach();
  try {
    firstCleanup(); // A stale cleanup cannot detach the new subscription.
    stalePipeline({ ...q1, eventSeq: 99, state: "saved", revision: 99, finalText: "stale", code: null });
    f.pipeline({ ...q1, eventSeq: 1, state: "saved", revision: 1, finalText: "current", code: null });
    expect(f.saved).toHaveBeenCalledExactlyOnceWith(q1.unitId, 1, "current", undefined);
    await c.startStreaming(q1, "hold");
    expect(c.isStreaming).toBe(true);
    secondCleanup();
    expect(f.close).toHaveBeenCalledTimes(1);
    expect(f.offPipeline).toHaveBeenCalledTimes(2);
    expect(c.getSnapshot().active).toBeNull();
    await c.close();
  } finally { secondCleanup(); await c.close(); }
});

it("clears one pipeline's presentation without accepting replayed events or removing other units", () => {
  const f = warmFixture(), c = f.controller;
  try {
    const failed = { ...q1, eventSeq: 3, state: "failed", code: null } as const;
    f.pipeline(failed);
    f.pipeline({ ...q2, eventSeq: 4, state: "formatting", code: null });
    const previous = c.getSnapshot();
    c.clearPipeline(q1.unitId);
    expect(c.getSnapshot()).not.toBe(previous);
    expect(c.getSnapshot().pipelines.has(q1.unitId)).toBe(false);
    expect(c.getSnapshot().pipelines.get(q2.unitId)?.state).toBe("formatting");
    f.pipeline(failed);
    expect(c.getSnapshot().pipelines.has(q1.unitId)).toBe(false);
    f.pipeline({ ...q1, eventSeq: 5, state: "queued", code: null });
    expect(c.getSnapshot().pipelines.get(q1.unitId)?.state).toBe("queued");
  } finally { c.dispose(); }
});

it("clears cancelled background pipeline statuses and ignores stale busy events", () => {
  const f = warmFixture(), c = f.controller;
  try {
    f.pipeline({ ...q1, eventSeq: 1, state: "formatting", code: null });
    f.pipeline({ ...q2, eventSeq: 2, state: "saving", code: null });
    f.pipeline({ ...q1, eventSeq: 3, state: "cancelled", code: null });
    expect(c.getSnapshot().pipelines.has(q1.unitId)).toBe(false);
    expect(c.getSnapshot().pipelines.get(q2.unitId)?.state).toBe("saving");
    f.pipeline({ ...q1, eventSeq: 2, state: "saving", code: null });
    expect(c.getSnapshot().pipelines.has(q1.unitId)).toBe(false);
    f.pipeline({ ...q1, eventSeq: 4, state: "queued", code: null });
    expect(c.getSnapshot().pipelines.get(q1.unitId)?.state).toBe("queued");
  } finally { c.dispose(); }
});

it("advances the watermark and forwards cancellation for an absent pipeline without publishing a new snapshot", () => {
  const f = warmFixture(), c = f.controller, notify = vi.fn();
  const unsubscribe = c.subscribe(notify);
  try {
    const initial = c.getSnapshot();
    const cancelled = { ...q1, eventSeq: 3, state: "cancelled", code: null } as const;
    f.pipeline(cancelled);
    expect(c.getSnapshot()).toBe(initial);
    expect(notify).not.toHaveBeenCalled();
    expect(f.onPipeline).toHaveBeenCalledExactlyOnceWith(cancelled);
    f.pipeline({ ...q1, eventSeq: 2, state: "formatting", code: null });
    f.pipeline(cancelled);
    expect(notify).not.toHaveBeenCalled();
    expect(f.onPipeline).toHaveBeenCalledTimes(1);
    f.pipeline({ ...q1, eventSeq: 4, state: "queued", code: null });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot().pipelines.get(q1.unitId)?.state).toBe("queued");
  } finally { unsubscribe(); c.dispose(); }
});

function delayClose(f: ReturnType<typeof warmFixture>) {
  let resolve!: (value: Awaited<ReturnType<HarnessApi["voice:sessionClose"]>>) => void;
  f.api["voice:sessionClose"].mockReturnValueOnce(new Promise(r => { resolve = r; }));
  const closing = f.controller.close("leave");
  return { closing, finish: () => resolve({ ok: true, value: undefined }) };
}

it.each(["hold", "toggle"] as const)("waits for closing capture before restarting %s mode on the latest selected unit", async mode => {
  const f = warmFixture(), c = f.controller;
  try {
    await c.startStreaming(q1, mode);
    const drain = delayClose(f);
    const restart = c.startStreaming(q1, mode);
    expect(c.isStreaming).toBe(true);
    expect(c.getSnapshot()).toMatchObject({ sessionState: "connecting", active: { unitId: q1.unitId, mode } });
    await c.switchUnit(q2, true);
    expect(c.getSnapshot().active).toMatchObject({ unitId: q2.unitId, fresh: true });
    expect(f.api["voice:sessionOpen"]).toHaveBeenCalledTimes(1);
    expect(f.api["voice:holdStart"]).toHaveBeenCalledTimes(1);
    expect(f.api["voice:holdCut"]).not.toHaveBeenCalled();
    expect(f.mic).toHaveBeenCalledTimes(1);
    drain.finish();
    await drain.closing;
    await restart;
    expect(f.api["voice:sessionOpen"]).toHaveBeenCalledTimes(2);
    expect(f.api["voice:holdStart"]).toHaveBeenLastCalledWith(expect.objectContaining({ unitId: q2.unitId, fresh: true }));
    expect(c.getSnapshot().sessionState).toBe("streaming");
  } finally { await c.close(); c.dispose(); }
});

it.each(["commit", "cancel"] as const)("does not reopen if a waiting hold is stopped with %s before the close drains", async mode => {
  const f = warmFixture(), c = f.controller;
  try {
    await c.startStreaming(q1, "hold");
    const drain = delayClose(f);
    const restart = c.startStreaming(q2, "hold");
    expect(c.isStreaming).toBe(true);
    await c.stopStreaming(mode);
    expect(c.isStreaming).toBe(false);
    expect(c.getSnapshot().active).toBeNull();
    drain.finish();
    await restart;
    await drain.closing;
    expect(f.api["voice:sessionOpen"]).toHaveBeenCalledTimes(1);
    expect(f.api["voice:holdStart"]).toHaveBeenCalledTimes(1);
    expect(f.api["voice:holdCut"]).not.toHaveBeenCalled();
    expect(f.mic).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot().sessionState).toBe("sleeping");
  } finally { await c.close(); c.dispose(); }
});

it("discards a waiting start on detach and only admits a new attachment's still-held intent", async () => {
  const f = warmFixture(false), c = f.controller;
  const detach = c.attach();
  try {
    await c.startStreaming(q1, "hold");
    const drain = delayClose(f);
    const stale = c.startStreaming(q1, "hold");
    detach();
    const nextDetach = c.attach();
    try {
      expect(c.isStreaming).toBe(false);
      const current = c.startStreaming(q2, "hold");
      drain.finish();
      await Promise.all([stale, current, drain.closing]);
      expect(f.api["voice:sessionOpen"]).toHaveBeenCalledTimes(2);
      expect(f.api["voice:holdStart"]).toHaveBeenCalledTimes(2);
      expect(f.api["voice:holdStart"]).toHaveBeenLastCalledWith(expect.objectContaining({ unitId: q2.unitId }));
    } finally { nextDetach(); }
  } finally { await c.close(); c.dispose(); }
});

it("ignores a late transcript for the previous unit but refreshes its background save", async () => {
  const f = warmFixture(), c = f.controller;
  try {
    await c.startStreaming(q1, "hold");
    const sessionVoiceId = f.api["voice:sessionOpen"].mock.calls[0]![0].sessionVoiceId!;
    const utteranceId = c.getSnapshot().active!.utteranceId;
    await c.switchUnit(q2);
    f.transcript({ ...q1, sessionVoiceId, utteranceId, eventSeq: 1, segmentId: "0", text: "old words", words: [], languages: [], language: null, isFinal: true });
    expect(c.getSnapshot().active?.final).toBe("");
    f.pipeline({ ...q1, eventSeq: 4, state: "saved", revision: 2, finalText: "saved words", draftRevision: 3, code: null });
    f.pipeline({ ...q1, eventSeq: 3, state: "formatting", code: null });
    expect(f.saved).toHaveBeenCalledExactlyOnceWith(q1.unitId, 2, "saved words", 3);
    expect(c.getSnapshot().pipelines.get(q1.unitId)?.state).toBe("saved");
    const departure = stopSessionCapture(run);
    expect(f.close).toHaveBeenCalledTimes(1);
    expect(f.api["voice:sessionClose"]).toHaveBeenCalledWith(expect.objectContaining({ reason: "leave" }));
    await departure;
    expect(c.getSnapshot().active).toBeNull();
  } finally { await c.close(); c.dispose(); }
});

it("drops the microphone on idle sleep and opens a new session on the next hold", async () => {
  const f = warmFixture(), c = f.controller;
  try {
    await c.startStreaming(q1, "hold");
    await c.stopStreaming("commit");
    const sessionVoiceId = f.api["voice:sessionOpen"].mock.calls[0]![0].sessionVoiceId!;
    f.state({ ...run, sessionVoiceId, eventSeq: 1, state: "sleeping", code: null });
    expect(f.close).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot().sessionState).toBe("sleeping");
    await Promise.resolve();
    await c.startStreaming(q1, "hold");
    expect(f.api["voice:sessionOpen"]).toHaveBeenCalledTimes(2);
    expect(f.api["voice:sessionOpen"].mock.calls[1]![0].sessionVoiceId).not.toBe(sessionVoiceId);
  } finally { await c.close(); c.dispose(); }
});

it("closes immediately during a pending open and closes again if the open is admitted late", async () => {
  const f = warmFixture(), c = f.controller;
  let resolve!: (value: Awaited<ReturnType<HarnessApi["voice:sessionOpen"]>>) => void;
  f.api["voice:sessionOpen"].mockReturnValueOnce(new Promise(r => { resolve = r; }));
  try {
    const start = c.startStreaming(q1, "hold");
    await Promise.resolve();
    const sessionVoiceId = f.api["voice:sessionOpen"].mock.calls[0]![0].sessionVoiceId!;
    const close = c.close("leave");
    expect(f.api["voice:sessionClose"]).toHaveBeenCalledTimes(1);
    expect(c.isStreaming).toBe(false);
    expect(f.mic).not.toHaveBeenCalled();
    resolve({ ok: true, value: { sessionVoiceId, sampleRateHz: 16000, channels: 1 } });
    await close;
    await start;
    expect(f.api["voice:sessionClose"]).toHaveBeenCalledTimes(2);
    expect(f.api["voice:holdStart"]).not.toHaveBeenCalled();
    expect(f.mic).not.toHaveBeenCalled();
  } finally { await c.close(); c.dispose(); }
});

it("stops forwarding queued frames when the server cuts a maximum-duration hold", async () => {
  const f = warmFixture(), c = f.controller;
  try {
    await c.startStreaming(q1, "hold");
    const sessionVoiceId = f.api["voice:sessionOpen"].mock.calls[0]![0].sessionVoiceId!;
    f.frame();
    f.state({ ...run, sessionVoiceId, eventSeq: 1, state: "warm", code: null });
    f.frame();
    expect(c.isStreaming).toBe(false);
    expect(c.getSnapshot().sessionState).toBe("warm");
    await c.startStreaming(q2, "hold");
    expect(f.api["voice:holdChunk"]).not.toHaveBeenCalled();
    expect(f.api["voice:sessionOpen"]).toHaveBeenCalledTimes(1);
  } finally { await c.close(); c.dispose(); }
});
