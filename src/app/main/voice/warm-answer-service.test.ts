import { expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { E } from "@shared/errors.js";
import type { VoiceSessionAddress } from "@shared/voice.js";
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
  } finally { await f.service.closeAll(); }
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
