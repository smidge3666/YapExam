import { expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { E } from "@shared/errors.js";
import type { VoiceSessionAddress } from "@shared/voice.js";
import { answerSheetFragment } from "@shared/ink-regions.js";
import { PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { IDS, RAW, voiceFixture } from "../test-support/voice-fixture.js";
import type { AnswerService, VoicePeer } from "./answer-service.js";
import { AnswerDraftDoc, answerKey, OperationDoc } from "./answer-docs.js";
import { VoiceFault } from "./voice-config.js";

const run = { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId };
const B = { ...IDS, unitId: "2(a)" };
const frame = () => new Uint8Array([1, 2, 3, 4]).buffer;
const ink = () => Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64")).buffer;
async function warm(service: AnswerService, peer: VoicePeer): Promise<VoiceSessionAddress> {
  const open = await service.sessionOpen(peer, { ...run, sessionVoiceId: "warm-test" });
  return { ...run, sessionVoiceId: open.sessionVoiceId };
}
async function take(service: AnswerService, peer: VoicePeer, session: VoiceSessionAddress, id: string, fresh = false) {
  await service.holdStart(peer, { ...session, unitId: IDS.unitId, utteranceId: id, fresh });
  service.holdChunk(peer, { ...session, utteranceId: id, seq: 0, pcm: frame() });
  expect(await service.holdCut(peer, { ...session, utteranceId: id, lastSeq: 0, mode: "commit", reason: "release" }))
    .toEqual({ state: "committed", utteranceId: id });
}

it("allows microphone setup only before the first hold on a warm session", async () => {
  let eligible!: () => boolean;
  const f = await voiceFixture({ host: {
    acquireCapture: (_, check) => { eligible = check; return () => {}; },
  } });
  try {
    await f.seed();
    const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
    const session = await warm(service, peer);
    expect(eligible()).toBe(true);
    for (const utteranceId of ["first", "second"]) {
      await service.holdStart(peer, { ...session, unitId: IDS.unitId, utteranceId });
      expect(eligible()).toBe(false);
      await service.holdCut(peer, { ...session, utteranceId, lastSeq: null, mode: "commit", reason: "release" });
      expect(eligible()).toBe(false);
    }
  } finally { await f.service.closeAll(); }
});

it("checkpoints and auto-saves the outgoing unit while the same socket records the next unit, then appends and starts fresh", async () => {
  const f = await voiceFixture();
  const { harness } = await f.seed();
  await harness.commit(async tx => {
    const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:02"), "q:02");
    Object.assign(page.units[0]!, { unitId: B.unitId, isContinuation: false });
  }, ctx);
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  f.formatter.mockImplementationOnce(async () => { await gate; return "normalized first"; });
  try {
    const session = await warm(service, peer);
    expect(service.busy).toBe(false);
    expect((await harness.snapshot(OperationDoc, ctx))?.current ?? null).toBeNull();
    await service.holdStart(peer, { ...session, unitId: IDS.unitId, utteranceId: "first" });
    service.holdChunk(peer, { ...session, utteranceId: "first", seq: 0, pcm: frame() });
    await service.holdCut(peer, { ...session, utteranceId: "first", lastSeq: 0, mode: "commit", reason: "switch",
      nextUnitId: B.unitId, nextUtteranceId: "second" });
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(1));
    expect(service.capturing).toBe(true);
    expect((await service.draftGet(peer, IDS)).text).toBe(RAW);
    expect((await service.get(peer, IDS)).answer).toBeNull();
    service.holdChunk(peer, { ...session, utteranceId: "second", seq: 0, pcm: frame() });
    await service.holdCut(peer, { ...session, utteranceId: "second", lastSeq: 0, mode: "commit", reason: "release" });
    await vi.waitFor(async () => expect((await service.draftGet(peer, B)).text).toBe(RAW));
    expect(f.formatter).toHaveBeenCalledTimes(1);
    expect(f.sockets).toHaveLength(1);
    release();
    await vi.waitFor(async () => {
      expect((await service.get(peer, IDS)).answer).toMatchObject({ revision: 1, finalText: "normalized first", rawTranscript: RAW });
      expect((await service.get(peer, B)).answer).toMatchObject({ revision: 1, rawTranscript: RAW });
      expect(service.busy).toBe(false);
    });
    await take(service, peer, session, "third");
    await vi.waitFor(async () => expect((await service.get(peer, IDS)).answer).toMatchObject({ revision: 2, rawTranscript: `${RAW} ${RAW}` }));
    expect(f.formatter.mock.calls[2]?.[1]).toBe(`normalized first ${RAW}`);
    await take(service, peer, session, "fresh", true);
    await vi.waitFor(async () => expect((await service.get(peer, IDS)).answer).toMatchObject({ revision: 3, rawTranscript: RAW }));
    expect(f.formatter.mock.calls[3]?.[1]).toBe(RAW);
    expect(f.sockets).toHaveLength(1);
    await service.sessionClose(peer, { ...session, reason: "leave" });
    expect(f.order).toContain("lease:released");
  } finally { release(); await f.service.closeAll(); }
});

it("coalesces newer speech into the durable draft and cancels an active Formatter on manual Clear", async () => {
  const f = await voiceFixture();
  await f.seed();
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  let aborted = 0;
  const pending = (_subject: string, _text: string, _language: string, signal: AbortSignal) =>
    new Promise<string>((_resolve, reject) => {
      const abort = () => { aborted++; reject(new VoiceFault(E.VOICE_INTERRUPTED)); };
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    });
  f.formatter.mockImplementation(pending);
  try {
    const session = await warm(service, peer);
    await take(service, peer, session, "first", true);
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(1));
    // The renderer may still carry the fresh flag while the first cut is
    // settling; only the first durable append may consume it.
    await take(service, peer, session, "second", true);
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(2));
    expect(aborted).toBe(1);
    const draft = await service.draftGet(peer, IDS);
    expect(draft.text).toBe(`${RAW} ${RAW}`);
    expect(f.formatter.mock.calls[1]?.[1]).toBe(draft.text);
    await service.draftSave(peer, { ...IDS, expectedRevision: draft.revision, structureRevision: draft.structureRevision, text: "", ink: [] });
    await vi.waitFor(() => expect(service.busy).toBe(false));
    expect(aborted).toBe(2);
    expect((await service.get(peer, IDS)).answer).toBeNull();
    expect((await service.draftGet(peer, IDS)).text).toBe("");
    expect(peer.send).toHaveBeenCalledWith("voice:pipeline", expect.objectContaining({ state: "cancelled", draftRevision: draft.revision + 1, code: null }));
  } finally { await f.service.closeAll(); }
});

it.each([
  ["mic_denied", E.VOICE_PERMISSION],
  ["device_lost", E.VOICE_DEVICE],
  ["error", E.VOICE_PCM],
] as const)("reports %s exactly once and releases the warm socket", async (reason, code) => {
  const f = await voiceFixture();
  await f.seed();
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  try {
    const session = await warm(service, peer);
    await Promise.all([
      service.sessionClose(peer, { ...session, reason }),
      service.sessionClose(peer, { ...session, reason }),
    ]);
    await service.sessionClose(peer, { ...session, reason });
    expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code }), expect.objectContaining({ operation: "capture" }));
    expect(f.order.filter(item => item === "lease:released")).toHaveLength(1);
    expect(service.busy).toBe(false);
  } finally { await f.service.closeAll(); }
});

it("preserves an active and queued text pipeline across ink-only draft saves", async () => {
  const f = await voiceFixture();
  const { harness } = await f.seed();
  await harness.commit(async tx => {
    const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:02"), "q:02");
    Object.assign(page.units[0]!, { unitId: B.unitId, isContinuation: false });
  }, ctx);
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  f.formatter.mockImplementationOnce(async () => { await gate; return "formatted"; });
  try {
    const session = await warm(service, peer);
    await take(service, peer, session, "one");
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(1));
    await service.holdStart(peer, { ...session, unitId: B.unitId, utteranceId: "two" });
    service.holdChunk(peer, { ...session, utteranceId: "two", seq: 0, pcm: frame() });
    await service.holdCut(peer, { ...session, utteranceId: "two", lastSeq: 0, mode: "commit", reason: "release" });
    await vi.waitFor(async () => expect((await service.draftGet(peer, B)).text).toBe(RAW));
    for (const addr of [IDS, B]) {
      const draft = await service.draftGet(peer, addr);
      const stroke = { fragment: answerSheetFragment(addr.unitId), points: [{ x: 0.2, y: 0.3 }] };
      const saved = await service.draftSave(peer, { ...addr, expectedRevision: draft.revision,
        structureRevision: draft.structureRevision, text: draft.text, voiceDraftId: draft.voice!.draftId, ink: [stroke] });
      expect(saved).toMatchObject({ revision: draft.revision + 1, text: RAW, ink: [stroke] });
    }
    expect(peer.send).not.toHaveBeenCalledWith("voice:pipeline", expect.objectContaining({ state: "cancelled" }));
    release();
    await vi.waitFor(async () => {
      for (const addr of [IDS, B]) {
        expect((await service.get(peer, addr)).answer).toMatchObject({ revision: 1, rawTranscript: RAW });
        expect(await service.draftGet(peer, addr)).toMatchObject({ revision: 3, text: "", ink: [{ points: [{ x: 0.2, y: 0.3 }] }] });
      }
      expect(service.busy).toBe(false);
    });
    expect(f.formatter).toHaveBeenCalledTimes(2);
  } finally { release(); await f.service.closeAll(); }
});

it("explicitly clearing an empty draft invalidates a cut whose Finalize marker has not arrived", async () => {
  const f = await voiceFixture();
  await f.seed();
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  try {
    const session = await warm(service, peer);
    const socket = f.sockets[0]!;
    const originalSend = socket.send.bind(socket);
    vi.spyOn(socket, "send").mockImplementation(data => {
      if (data !== '{"type":"Finalize"}') originalSend(data);
    });
    await take(service, peer, session, "pending");
    const draft = await service.draftGet(peer, IDS);
    expect(draft.text).toBe("");
    await service.draftSave(peer, { ...IDS, expectedRevision: draft.revision,
      structureRevision: draft.structureRevision, text: "", ink: [], resetText: true });
    socket.result(true);
    await vi.waitFor(() => expect(service.busy).toBe(false));
    expect((await service.draftGet(peer, IDS)).text).toBe("");
    expect(f.formatter).not.toHaveBeenCalled();
    expect(peer.send).toHaveBeenCalledWith("voice:pipeline", expect.objectContaining({ state: "cancelled", draftRevision: 1 }));
  } finally { await f.service.closeAll(); }
});

it("coalesces a finalized revisit while the prior job is inside its answer commit", async () => {
  const f = await voiceFixture();
  await f.seed();
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  let formatRelease!: () => void, commitRelease!: () => void;
  const formatGate = new Promise<void>(resolve => { formatRelease = resolve; });
  const commitGate = new Promise<void>(resolve => { commitRelease = resolve; });
  let committing = false;
  f.formatter.mockImplementationOnce(async () => { await formatGate; return "obsolete formatted"; });
  peer.send.mockImplementation((channel, payload) => {
    if (channel === "voice:pipeline" && (payload as { state: string }).state === "saving" && !committing) {
      f.policy.gate = commitGate;
      f.policy.onRead = () => { committing = true; };
    }
  });
  try {
    const session = await warm(service, peer);
    await take(service, peer, session, "one");
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(1));
    await service.holdStart(peer, { ...session, unitId: IDS.unitId, utteranceId: "two" });
    service.holdChunk(peer, { ...session, utteranceId: "two", seq: 0, pcm: frame() });
    formatRelease();
    await vi.waitFor(() => expect(committing).toBe(true));
    await service.holdCut(peer, { ...session, utteranceId: "two", lastSeq: 0, mode: "commit", reason: "release" });
    // The synthetic Finalize marker settles in a microtask before we release
    // the old writer, so the old job must see the cancellation at commit.
    await Promise.resolve();
    f.policy.gate = undefined;
    commitRelease();
    await vi.waitFor(async () => expect((await service.get(peer, IDS)).answer).toMatchObject({
      revision: 1, rawTranscript: `${RAW} ${RAW}`, finalText: "synthetic normalized",
    }));
    expect(f.formatter.mock.calls[1]?.[1]).toBe(`${RAW} ${RAW}`);
    expect(peer.send).not.toHaveBeenCalledWith("voice:pipeline", expect.objectContaining({ state: "saved", finalText: "obsolete formatted" }));
    expect(peer.send).not.toHaveBeenCalledWith("voice:pipeline", expect.objectContaining({ state: "failed" }));
    expect(f.notify).not.toHaveBeenCalledWith(expect.objectContaining({ code: E.ANSWER_CONFLICT }), expect.anything());
  } finally { formatRelease(); commitRelease(); await f.service.closeAll(); }
});

it("admits review, send and handwriting on a different unit while rejecting the occupied voice unit", async () => {
  const f = await voiceFixture();
  const { harness } = await f.seed();
  await harness.commit(async tx => {
    const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:02"), "q:02");
    Object.assign(page.units[0]!, { unitId: B.unitId, isContinuation: false });
  }, ctx);
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  f.formatter.mockImplementationOnce(async () => { await gate; return "formatted"; });
  try {
    f.service.beginAgentLogVisit(IDS.subjectId, IDS.sessionId, 9)();
    const lookup = () => f.service.withPracticeLocator(B, 9, identity => identity);
    const initialIdentity = await lookup();
    const original = await service.review(peer, { ...IDS, draftId: null, text: "manual" });
    const submission = { ...IDS, draftId: original.draftId, reviewId: original.reviewId, submissionId: "blocked",
      expectedRevision: 0, finalText: "manual", formatId: null, proceedWrong: false };
    const blocked = async () => {
      const current = await service.draftGet(peer, IDS);
      const draftId = current.voice?.draftId ?? original.draftId;
      await expect(async () => service.review(peer, { ...IDS, draftId, text: "manual" })).rejects.toMatchObject({ code: E.ANSWER_BUSY });
      await expect(service.send(peer, submission)).rejects.toMatchObject({ code: E.ANSWER_BUSY });
      await expect(service.saveHandwriting(peer, { ...IDS, submissionId: "blocked-ink", expectedRevision: 0, pngBytes: ink() })).rejects.toMatchObject({ code: E.ANSWER_BUSY });
    };
    const session = await warm(service, peer);
    await service.holdStart(peer, { ...session, unitId: IDS.unitId, utteranceId: "one" });
    service.holdChunk(peer, { ...session, utteranceId: "one", seq: 0, pcm: frame() });
    await blocked();
    expect(await lookup()).toEqual(initialIdentity);
    const snapshot = vi.fn();
    await expect(f.service.withPracticeSnapshot(B, 9, snapshot)).rejects.toThrow("Finish the current paper operation");
    expect(snapshot).not.toHaveBeenCalled();
    const other = await service.review(peer, { ...B, draftId: null, text: "other" });
    await service.send(peer, { ...B, draftId: other.draftId, reviewId: other.reviewId, submissionId: "other-text",
      expectedRevision: 0, finalText: "other", formatId: null, proceedWrong: false });
    await service.holdCut(peer, { ...session, utteranceId: "one", lastSeq: 0, mode: "commit", reason: "release" });
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(1));
    await blocked();
    expect(await lookup()).toEqual(initialIdentity);
    await expect(f.service.withPracticeSnapshot(B, 9, snapshot)).rejects.toThrow("Finish the current paper operation");
    expect(snapshot).not.toHaveBeenCalled();
    await service.saveHandwriting(peer, { ...B, submissionId: "other-ink", expectedRevision: 1, pngBytes: ink() });
    expect((await service.get(peer, B)).answer).toMatchObject({ revision: 2, inputBasis: "handwriting" });
    release();
    await vi.waitFor(async () => expect((await service.get(peer, IDS)).answer).toMatchObject({ revision: 1, finalText: "formatted" }));
  } finally { release(); await f.service.closeAll(); }
});

it("retains raw drafts when Formatter fails or a saved handwriting answer requires explicit replacement", async () => {
  const f = await voiceFixture();
  await f.seed();
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  f.formatter.mockRejectedValueOnce(new VoiceFault(E.ANSWER_FORMAT));
  try {
    const session = await warm(service, peer);
    await take(service, peer, session, "failure");
    await vi.waitFor(() => expect(peer.send).toHaveBeenCalledWith("voice:pipeline",
      expect.objectContaining({ state: "failed", code: E.ANSWER_FORMAT })));
    expect((await service.draftGet(peer, IDS)).text).toBe(RAW);
    expect((await service.get(peer, IDS)).answer).toBeNull();
    await service.saveHandwriting(peer, { ...IDS, submissionId: "ink", expectedRevision: 0, pngBytes: ink() });
    await take(service, peer, session, "conflict", true);
    await vi.waitFor(() => expect(peer.send).toHaveBeenCalledWith("voice:pipeline",
      expect.objectContaining({ state: "handwriting_conflict" })));
    expect((await service.get(peer, IDS)).answer).toMatchObject({ inputBasis: "handwriting", revision: 1 });
    expect((await service.draftGet(peer, IDS)).text).toBe(RAW);
    expect(f.formatter).toHaveBeenCalledTimes(1);
  } finally { await f.service.closeAll(); }
});

it("drains an acknowledged cut into the durable draft even when paper departure races finalization", async () => {
  const f = await voiceFixture();
  await f.seed();
  const peer = f.peer(), service = f.service.voice(IDS.subjectId, IDS.sessionId);
  const reopened = f.build();
  try {
    const session = await warm(service, peer);
    await take(service, peer, session, "departing");
    await f.service.close(IDS.subjectId, IDS.sessionId);
    await reopened.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
    const after = reopened.voice(IDS.subjectId, IDS.sessionId);
    const harness = await reopened.harnessForTest(IDS.subjectId, IDS.sessionId);
    const draft = await harness.snapshot(AnswerDraftDoc, answerKey(IDS), ctx);
    const saved = (await after.get(peer, IDS)).answer;
    expect(draft?.voice?.raw ?? saved?.rawTranscript).toBe(RAW);
    expect(f.order.indexOf("socket:closed")).toBeLessThan(f.order.indexOf("lease:released"));
  } finally { await reopened.closeAll(); await f.service.closeAll(); }
});

it("allows passive Practice lookup during warm capture and formatting without admitting snapshots", async () => {
  const f = await voiceFixture();
  const { harness } = await f.seed();
  const other = { ...IDS, unitId: "2(a)" };
  await harness.commit(async tx => {
    const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:02"), "q:02");
    Object.assign(page.units[0]!, { unitId: other.unitId, isContinuation: false });
  }, ctx);
  f.service.beginAgentLogVisit(IDS.subjectId, IDS.sessionId, 9)();
  const voice = f.service.voice(IDS.subjectId, IDS.sessionId), peer = f.peer();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  f.formatter.mockImplementationOnce(async () => { await gate; return "normalized"; });
  const lookup = () => f.service.withPracticeLocator(other, 9, identity => identity);
  const snapshot = vi.fn();
  try {
    const baseline = await lookup();
    const open = await voice.sessionOpen(peer, { ...IDS, sessionVoiceId: "practice-lookup" });
    const session = { ...IDS, sessionVoiceId: open.sessionVoiceId };
    await voice.holdStart(peer, { ...session, utteranceId: "first" });
    voice.holdChunk(peer, { ...session, utteranceId: "first", seq: 0, pcm: new Uint8Array([1, 2, 3, 4]).buffer });
    expect(voice.capturing).toBe(true);
    expect(await lookup()).toEqual(baseline);
    await expect(f.service.withPracticeSnapshot(other, 9, snapshot)).rejects.toThrow("Finish the current paper operation");
    await voice.holdCut(peer, { ...session, utteranceId: "first", lastSeq: 0, mode: "commit", reason: "release" });
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(1));
    expect(voice.busy).toBe(true);
    expect(await lookup()).toEqual(baseline);
    await expect(f.service.withPracticeSnapshot(other, 9, snapshot)).rejects.toThrow("Finish the current paper operation");
    expect(snapshot).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(voice.busy).toBe(false));
  } finally { release(); await f.service.closeAll(); }
});
