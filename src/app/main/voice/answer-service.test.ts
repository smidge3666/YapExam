import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { E } from "@shared/errors.js";
import { VoiceFault } from "./voice-config.js";
import { resolveVoicePolicy } from "./answer-service.js";
import { AnalysisManifestDoc } from "../analysis/analysis-docs.js";
import { AnswerDoc, OperationDoc, answerKey } from "./answer-docs.js";
import { FINAL, IDS, RAW, SECRET, recordTake, voiceFixture } from "../test-support/voice-fixture.js";

const { subjectId, sessionId } = IDS;
const malaySchema = { schemaId: "offline", language: "ms", body: "# Example", source: "bundled" as const, digest: "raw-schema-digest" };
function deferred() {
  let release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  return { done, release };
}

describe("durable voice answers", () => {
  it("keeps a quarantined unit's saved answer readable but blocks new capture and answer writes", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const review = await s.review(peer, {...IDS,draftId:null,text:FINAL});
      const request = {...IDS,draftId:review.draftId,submissionId:"before-review",expectedRevision:0,
        reviewId:review.reviewId,finalText:FINAL,formatId:null,proceedWrong:false};
      await s.send(peer,request);
      const readUnits = f.service.readUnits.bind(f.service);
      const spy = vi.spyOn(f.service,"readUnits").mockImplementation(async (...args) =>
        (await readUnits(...args)).map(u=>({...u,structureReview:"identity_conflict",structureRevision:"new"})));
      try {
        expect(await s.get(peer,IDS)).toMatchObject({answer:{revision:1,finalText:FINAL}});
        expect(await s.list(peer,IDS)).toEqual([{unitId:IDS.unitId,revision:1}]);
        await expect(s.review(peer,{...IDS,draftId:null,text:FINAL})).rejects.toMatchObject({code:E.ANSWER_STALE});
        await expect(s.send(peer,{...request,submissionId:"after-review",expectedRevision:1})).rejects.toMatchObject({code:E.ANSWER_STALE});
        await expect(s.start(peer,IDS)).rejects.toMatchObject({code:E.ANSWER_STALE});
        expect(f.sockets).toHaveLength(0);
        expect(f.formatter).not.toHaveBeenCalled();
        expect(await s.get(peer,IDS)).toMatchObject({answer:{revision:1,finalText:FINAL}});
      } finally {spy.mockRestore();}
    } finally {await f.service.closeAll();}
  });
  it("requires an explicit current clear before an older repaired written answer can become a choice", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), service = f.service.voice(subjectId, sessionId);
    try {
      const review = await service.review(peer, {...IDS,draftId:null,text:FINAL});
      await service.send(peer,{...IDS,draftId:review.draftId,submissionId:"older-written-answer",expectedRevision:0,
        reviewId:review.reviewId,finalText:FINAL,formatId:null,proceedWrong:false});
      const readUnits = f.service.readUnits.bind(f.service), revision = "a".repeat(64);
      const spy = vi.spyOn(f.service,"readUnits").mockImplementation(async (...args) =>
        (await readUnits(...args)).map(u=>({...u,choice:{options:[]},structureRevision:revision})));
      try {
        const clear = {...IDS,choice:null,submissionId:"clear-older-answer",expectedRevision:1,structureRevision:revision};
        await expect(service.saveChoice(peer,{...clear,choice:"A"})).rejects.toMatchObject({code:E.ANSWER_CONFLICT});
        await expect(service.saveChoice(peer,{...clear,expectedRevision:0})).rejects.toMatchObject({code:E.ANSWER_CONFLICT});
        await expect(service.saveChoice(peer,{...clear,structureRevision:"b".repeat(64)})).rejects.toMatchObject({code:E.ANSWER_STALE});
        expect(await service.get(peer,IDS)).toMatchObject({answer:{finalText:FINAL,revision:1}});
        expect(await service.saveChoice(peer,clear)).toMatchObject({answered:false,revision:2});
        expect(await service.saveChoice(peer,clear)).toMatchObject({answered:false,revision:2});
        expect(await service.saveChoice(peer,{...clear,choice:"B",submissionId:"current-choice",expectedRevision:2}))
          .toMatchObject({answered:true,revision:3});
        expect(await service.get(peer,IDS)).toMatchObject({answer:{inputBasis:"choice",finalText:"B",revision:3}});
      } finally { spy.mockRestore(); }
    } finally { await f.service.closeAll(); }
  });
  it("admits review, Normalize and Send while passive answer reads are pending, but excludes a second fresh draft", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    const readsEntered = deferred(), releaseReads = deferred(), policyEntered = deferred(), releasePolicy = deferred();
    const readUnits = f.service.readUnits.bind(f.service);
    let reads = 0;
    const spy = vi.spyOn(f.service, "readUnits").mockImplementation(async (...args) => {
      if (++reads <= 2) {
        if (reads === 2) readsEntered.release();
        await releaseReads.done;
      }
      return readUnits(...args);
    });
    try {
      const get = s.get(peer, IDS), list = s.list(peer, IDS);
      await readsEntered.done;
      expect(s.busy).toBe(false);
      f.policy.onRead = policyEntered.release;
      f.policy.gate = releasePolicy.done;
      const reviewing = s.review(peer, { ...IDS, draftId: null, text: FINAL });
      await policyEntered.done;
      expect(s.busy).toBe(true);
      await expect(async () => s.review(peer, { ...IDS, draftId: null, text: FINAL })).rejects.toMatchObject({ code: E.ANSWER_BUSY });
      releasePolicy.release();
      const review = await reviewing;
      expect(s.busy).toBe(false);
      const draft = { ...IDS, draftId: review.draftId };
      const formatted = await s.normalize(peer, { ...draft, text: FINAL, reviewId: review.reviewId, requestId: "passive-read-format" });
      const final = await s.review(peer, { ...draft, text: formatted.normalizedText });
      const send = { ...draft, submissionId: "passive-read-send", expectedRevision: 0, reviewId: final.reviewId,
        finalText: formatted.normalizedText, formatId: formatted.formatId, proceedWrong: false };
      const receipt = { unitId: IDS.unitId, revision: 1, answered: true };
      expect(await Promise.all([s.send(peer, send), s.send(peer, send)])).toEqual([receipt, receipt]);
      expect(s.busy).toBe(false);
      releaseReads.release();
      expect(await get).toMatchObject({ answer: { revision: 1, finalText: formatted.normalizedText } });
      expect(await list).toEqual([{ unitId: IDS.unitId, revision: 1 }]);
      expect(f.formatter).toHaveBeenCalledTimes(1);
      expect(f.sockets).toHaveLength(0);
    } finally {
      releaseReads.release(); releasePolicy.release();
      await f.service.closeAll(); spy.mockRestore();
    }
  });

  it("keeps handwriting saves locked during PDF mutation and accepts them once it ends", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    const entered = deferred(), release = deferred();
    const mutation = f.service.withIdlePdfMutation(subjectId, sessionId, async () => {
      entered.release();
      await release.done;
    });
    const valid = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
    const saved = { ...IDS, submissionId: "ink-pdf-guard", expectedRevision: 0,
      pngBytes: Uint8Array.from(valid).buffer };
    try {
      await entered.done;
      await expect(s.saveHandwriting(peer, saved)).rejects.toMatchObject({ code: E.ANSWER_STALE });
    } finally {
      release.release();
      await mutation;
    }
    try {
      await expect(s.saveHandwriting(peer, saved)).resolves.toMatchObject({ revision: 1 });
    } finally { await f.service.closeAll(); }
  });

  it("rejects pending reads when analysis admission discards the old draft", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    const entered = deferred(), release = deferred();
    const readUnits = f.service.readUnits.bind(f.service);
    const spy = vi.spyOn(f.service, "readUnits").mockImplementation(async (...args) => {
      entered.release(); await release.done; return readUnits(...args);
    });
    try {
      const get = s.get(peer, IDS);
      const outcome = expect(get).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await entered.done;
      expect(s.busy).toBe(false);
      s.discardIdleDraft();
      release.release();
      await outcome;
      expect(await s.get(peer, IDS)).toEqual({ answer: null });
    } finally { release.release(); await f.service.closeAll(); spy.mockRestore(); }
  });

  it("drains both passive reads and active mutations before completing invalidation", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    const readEntered = deferred(), releaseRead = deferred(), policyEntered = deferred(), releasePolicy = deferred();
    const readUnits = f.service.readUnits.bind(f.service);
    const spy = vi.spyOn(f.service, "readUnits").mockImplementationOnce(async (...args) => {
      readEntered.release(); await releaseRead.done; return readUnits(...args);
    });
    try {
      const get = expect(s.get(peer, IDS)).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await readEntered.done;
      f.policy.onRead = policyEntered.release;
      f.policy.gate = releasePolicy.done;
      const review = expect(s.review(peer, { ...IDS, draftId: null, text: FINAL })).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await policyEntered.done;
      let invalidated = false;
      const invalidating = s.invalidate().then(() => { invalidated = true; });
      await expect(async () => s.list(peer, IDS)).rejects.toMatchObject({ code: E.ANSWER_STALE });
      releasePolicy.release();
      await review;
      expect(invalidated).toBe(false);
      releaseRead.release();
      await get;
      await invalidating;
      expect(s.busy).toBe(false);
      expect(await s.get(peer, IDS)).toEqual({ answer: null });
    } finally {
      releaseRead.release(); releasePolicy.release();
      await f.service.closeAll(); spy.mockRestore();
    }
  });

  it.each(["absent", "missing", "malformed"] as const)("records, reviews and saves without a usable policy (%s)", async kind => {
    const read = vi.fn(async () => {
      if (kind === "missing") throw Error("private schema path");
      if (kind === "malformed") throw Error("invalid schema");
      return malaySchema;
    });
    const policy = vi.fn(() => resolveVoicePolicy({ schemaId: kind === "absent" ? null : "offline" }, read));
    const f = await voiceFixture({ host: { policy }, tag: "en" });
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const draft = await recordTake(f.service, peer);
      expect(policy).not.toHaveBeenCalled();
      const review = await s.review(peer, { ...draft, text: FINAL });
      expect(review).toMatchObject({ assessment: { status: "unassessed", basis: "spoken_final", language: null, totalWords: 1,
        taggedWords: 0, foreignWords: 0, proceeded: false } });
      const request = { ...draft, submissionId: "speech-no-policy", expectedRevision: 0, reviewId: review.reviewId,
        finalText: FINAL, formatId: null, proceedWrong: false };
      expect(await s.send(peer, request)).toMatchObject({ revision: 1 });
      expect(await s.get(peer, IDS)).toMatchObject({ answer: { rawTranscript: RAW, finalText: FINAL, segments: [{ words: [{ language: "en" }] }],
        language: { status: "unassessed", policyDigest: review.policyDigest } } });
      const typed = await s.review(peer, { ...IDS, draftId: null, text: "Typed without any policy" });
      expect(typed).toMatchObject({ assessment: { status: "unassessed", basis: "typed_only", totalWords: 0 },
        policyDigest: review.policyDigest });
      expect(await s.send(peer, { ...request, draftId: typed.draftId, submissionId: "typed-no-policy", expectedRevision: 1,
        reviewId: typed.reviewId, finalText: "Typed without any policy" })).toMatchObject({ revision: 2 });
      expect(await s.get(peer, IDS)).toMatchObject({ answer: { rawTranscript: "", segments: [], finalText: "Typed without any policy" } });
      expect(f.notify).toHaveBeenCalledTimes(kind === "absent" ? 0 : 1);
      if (kind !== "absent") expect(f.notify).toHaveBeenCalledWith(expect.objectContaining({ code: E.ANSWER_SCHEMA }), expect.objectContaining({ operation: "answer:policy" }));
      await expect(s.normalize(peer, { ...IDS, draftId: typed.draftId, text: "Typed without any policy", reviewId: typed.reviewId,
        requestId: "no-policy-format" })).rejects.toMatchObject({ code: E.ANSWER_SCHEMA });
      expect(f.formatter).not.toHaveBeenCalled();
      if (kind === "absent") expect(read).not.toHaveBeenCalled();
    } finally { await f.service.closeAll(); }
  });

  it("invalidates a reviewed draft when an unavailable policy changes or becomes available", async () => {
    let schemaId: string | null = null;
    const policy = () => resolveVoicePolicy({ schemaId }, async id => {
      if (id === "available") return malaySchema;
      throw Error("missing");
    });
    const f = await voiceFixture({ host: { policy } });
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const review = await s.review(peer, { ...IDS, text: FINAL, draftId: null });
      const request = { ...IDS, draftId: review.draftId, submissionId: "policy-switch", expectedRevision: 0, reviewId: review.reviewId,
        finalText: FINAL, formatId: null, proceedWrong: false };
      schemaId = "missing-one";
      await expect(s.send(peer, request)).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      const invalid = await s.review(peer, { ...IDS, draftId: review.draftId, text: FINAL });
      expect(invalid.policyDigest).not.toBe(review.policyDigest);
      schemaId = null;
      await expect(s.send(peer, { ...request, reviewId: invalid.reviewId })).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      const absent = await s.review(peer, { ...IDS, draftId: review.draftId, text: FINAL });
      expect(absent.policyDigest).toBe(review.policyDigest);
      schemaId = "available";
      await expect(s.send(peer, { ...request, reviewId: absent.reviewId })).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      const available = await s.review(peer, { ...IDS, draftId: review.draftId, text: FINAL });
      expect(available.assessment.language).toBe("ms");
      expect(available).not.toHaveProperty("lengthHint");
      expect(await s.send(peer, { ...request, reviewId: available.reviewId })).toMatchObject({ revision: 1 });
    } finally { await f.service.closeAll(); }
  });

  it("does not reuse a cached Normalize response when its target policy is no longer available", async () => {
    let schemaId: string | null = "offline";
    const policy = () => resolveVoicePolicy({ schemaId }, async () => malaySchema);
    const f = await voiceFixture({ host: { policy } });
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const review = await s.review(peer, { ...IDS, draftId: null, text: FINAL });
      const request = { ...IDS, draftId: review.draftId, requestId: "normalize-retry", reviewId: review.reviewId, text: FINAL };
      const normalized = await s.normalize(peer, request);
      expect(await s.normalize(peer, request)).toEqual(normalized);
      schemaId = null;
      await expect(s.normalize(peer, request)).rejects.toMatchObject({ code: E.ANSWER_SCHEMA });
      expect(f.formatter).toHaveBeenCalledTimes(1);
    } finally { await f.service.closeAll(); }
  });

  it("uses the raw schema digest separately from the versioned policy and invalidates same-language edits", async () => {
    let schema = { ...malaySchema };
    const policy = () => resolveVoicePolicy({ schemaId: schema.schemaId }, async () => schema);
    const before = await policy();
    expect(before).toMatchObject({ language: "ms", schemaDigest: schema.digest });
    expect(before.digest).not.toBe(schema.digest);
    schema = { ...schema, body: "new prose", digest: "new-raw-digest" };
    expect((await policy()).digest).not.toBe(before.digest);
  });

  it("rejects stale format receipts after a policy change without losing typed wording", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const review = await s.review(peer, { ...IDS, draftId: null, text: FINAL });
      const draft = { ...IDS, draftId: review.draftId };
      const normalize = { ...draft, text: FINAL, reviewId: review.reviewId, requestId: "stale-format" };
      const result = await s.normalize(peer, normalize);
      expect(await s.review(peer, { ...draft, text: result.normalizedText })).toMatchObject({ formatId: result.formatId });
      f.policy.digest = "changed";
      await expect(s.normalize(peer, normalize)).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      const updated = await s.review(peer, { ...draft, text: result.normalizedText });
      expect(updated).toMatchObject({ formatId: null, assessment: { language: "ms", status: "unassessed" } });
      const send = { ...draft, submissionId: "stale-format-send", expectedRevision: 0, reviewId: updated.reviewId,
        finalText: result.normalizedText, formatId: result.formatId, proceedWrong: false };
      await expect(s.send(peer, send)).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      await expect(s.send(peer, { ...send, formatId: null })).resolves.toMatchObject({ revision: 1 });
      expect((await s.get(peer, IDS)).answer).toMatchObject({ finalText: result.normalizedText, normalizedText: null, formatId: null });
      expect(f.formatter).toHaveBeenCalledTimes(1);
    } finally { await f.service.closeAll(); }
  });

  it("rejects a change after Send admission but before the answer commit", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const review = await s.review(peer, { ...IDS, draftId: null, text: FINAL });
      let reads = 0;
      f.policy.onRead = () => { if (++reads === 2) f.policy.digest = "changed-at-commit"; };
      const send = { ...IDS, draftId: review.draftId, submissionId: "commit-policy-change", expectedRevision: 0,
        reviewId: review.reviewId, finalText: FINAL, formatId: null, proceedWrong: false };
      await expect(s.send(peer, send)).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      expect((await s.get(peer, IDS)).answer).toBeNull();
      f.policy.onRead = undefined;
      const current = await s.review(peer, { ...IDS, draftId: review.draftId, text: FINAL });
      await expect(s.send(peer, { ...send, reviewId: current.reviewId })).resolves.toMatchObject({ revision: 1 });
      expect((await s.get(peer, IDS)).answer).toMatchObject({ finalText: FINAL, language: { policyDigest: "changed-at-commit" } });
    } finally { await f.service.closeAll(); }
  });

  it("checks the policy again at the final dispatch boundary and after the response", async () => {
    for (const moment of ["dispatch", "response"] as const) {
      let change = () => {};
      let dispatched = false;
      const f = await voiceFixture({ host: { format: async (_id, _text, _lang, _signal, _report, beforeDispatch) => {
        if (moment === "dispatch") change();
        await beforeDispatch?.();
        dispatched = true;
        if (moment === "response") change();
        return "stale result";
      } } });
      change = () => { f.policy.digest = "changed"; };
      await f.seed();
      const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
      try {
        const review = await s.review(peer, { ...IDS, draftId: null, text: FINAL });
        await expect(s.normalize(peer, { ...IDS, draftId: review.draftId, text: FINAL, reviewId: review.reviewId,
          requestId: "policy-change" })).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
        expect(dispatched).toBe(moment === "response");
        expect(await s.review(peer, { ...IDS, draftId: review.draftId, text: FINAL })).toMatchObject({ formatId: null });
        expect((await s.get(peer, IDS)).answer).toBeNull();
      } finally { await f.service.closeAll(); }
    }
  });

  it.each([false, true])("commits typed-only wording without Deepgram or a capture (normalize: %s)", async normalize => {
    const credential = vi.fn(async () => { throw new VoiceFault(E.VOICE_AUTH); });
    const f = await voiceFixture({ host: { credential } });
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      let finalText = "An entirely typed answer";
      let review = await s.review(peer, { ...IDS, text: finalText, draftId: null });
      const draft = { ...IDS, draftId: review.draftId };
      expect(review.assessment).toMatchObject({ status: "unassessed", basis: "typed_only", taggedWords: 0, totalWords: 0, proceeded: false });
      await expect(s.review(f.peer(), { ...draft, text: finalText })).rejects.toMatchObject({ code: E.ANSWER_STALE });
      let formatId = null;
      if (normalize) {
        const result = await s.normalize(peer, { ...draft, text: finalText, reviewId: review.reviewId, requestId: "typed-format" });
        formatId = result.formatId;
        finalText = result.normalizedText;
        review = await s.review(peer, { ...draft, text: finalText });
      }
      expect(await s.list(peer, IDS)).toEqual([]);
      const request = { ...draft, submissionId: "typed-submit", expectedRevision: 0, finalText, reviewId: review.reviewId, formatId, proceedWrong: false };
      const receipt = { unitId: IDS.unitId, revision: 1, answered: true };
      expect(await Promise.all([s.send(peer, request), s.send(peer, request)])).toEqual([receipt, receipt]);
      await expect(s.send(peer, { ...request, submissionId: "typed-stale-revision" })).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
      await f.service.close(subjectId, sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(subjectId, sessionId);
        const after = reopened.voice(subjectId, sessionId);
        expect(await after.get(f.peer(), IDS)).toMatchObject({ answer: { rawTranscript: "", segments: [], finalText, revision: 1,
          normalizedText: normalize ? finalText : null, formatId, language: { status: "unassessed", basis: "typed_only", taggedWords: 0 } } });
        expect(await after.send(f.peer(), request)).toEqual(receipt);
        expect(f.formatter).toHaveBeenCalledTimes(normalize ? 1 : 0);
        expect(credential).not.toHaveBeenCalled();
        expect(f.sockets).toHaveLength(0);
        expect(f.order).toEqual([]);
      } finally { await reopened.closeAll(); }
    } finally { await f.service.closeAll(); }
  });

  it("preserves original and edited evidence, reloads from one SQLite DB, and ACKs identical retry without a draft", async () => {
    const f = await voiceFixture();
    const { harness, dir } = await f.seed();
    const peer = f.peer();
    const s = f.service.voice(subjectId, sessionId);
    try {
      expect((await f.service.readUnits(subjectId, sessionId))[0]?.fragments).toHaveLength(2);
      expect(await s.get(peer, IDS)).toEqual({ answer: null });
      expect(await s.list(peer, IDS)).toEqual([]);
      expect(await harness.snapshot(AnswerDoc, answerKey(IDS), ctx)).toBeUndefined();
      const draft = await recordTake(f.service, peer);
      const review = await s.review(peer, { ...draft, text: FINAL });
      expect(review).toMatchObject({ assessment: { status: "match", basis: "spoken_final", taggedWords: 1 } });
      const normalize = { ...draft, text: FINAL, requestId: "format-1", reviewId: review.reviewId };
      const normalized = await s.normalize(peer, normalize);
      expect(await s.normalize(peer, normalize)).toEqual(normalized);
      expect(await s.get(peer, IDS)).toEqual({ answer: null }); // Normalize is not Send.
      const request = { ...draft, submissionId: "submit-1", expectedRevision: 0, reviewId: review.reviewId,
        finalText: FINAL, formatId: normalized.formatId, proceedWrong: false };
      const receipt = { unitId: IDS.unitId, revision: 1, answered: true };
      expect(await Promise.all([s.send(peer, request), s.send(peer, request)])).toEqual([receipt, receipt]);
      expect(await s.list(peer, IDS)).toEqual([{ unitId: IDS.unitId, revision: 1 }]);
      await f.service.close(subjectId, sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(subjectId, sessionId);
        const after = reopened.voice(subjectId, sessionId);
        expect(await after.get(f.peer(), IDS)).toMatchObject({ answer: { revision: 1, rawTranscript: RAW,
          normalizedText: "synthetic normalized", formatId: normalized.formatId, finalText: FINAL, segments: [{ words: [{ language: "ms" }] }], language: { status: "match" } } });
        expect(await after.send(f.peer(), request)).toEqual(receipt);
        await expect(after.send(f.peer(), { ...request, finalText: "conflicting edit" })).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
        expect((await (await reopened.harnessForTest(subjectId, sessionId)).inspect(ctx)).scheduling).toBe("paused");
        expect(f.formatter).toHaveBeenCalledTimes(1);
        expect((await readdir(dir)).filter(name => name.endsWith(".sqlite"))).toEqual(["analysis-v5.sqlite"]);
        const log = await readFile(join(dir, "session-log.jsonl"), "utf8");
        for (const secret of [RAW, FINAL, SECRET, "synthetic normalized", dir]) expect(log).not.toContain(secret);
        expect(log).toContain("voice.format.settle");
      } finally { await reopened.closeAll(); }
    } finally { await f.service.closeAll(); }
  });

  it("binds review and explicit red override to evidence, wording and fresh policy; only one revision racer wins", async () => {
    const f = await voiceFixture({ tag: "en" });
    await f.seed();
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const draft = await recordTake(f.service, peer);
      const review = await s.review(peer, { ...draft, text: FINAL });
      expect(review.assessment.status).toBe("wrong");
      const request = { ...draft, submissionId: "first", expectedRevision: 0, reviewId: review.reviewId, finalText: FINAL, formatId: null, proceedWrong: false };
      await expect(s.send(peer, request)).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      await expect(s.send(peer, { ...request, finalText: "new edit", proceedWrong: true })).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      f.policy.digest = "changed";
      await expect(s.send(peer, { ...request, proceedWrong: true })).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      const newReview = await s.review(peer, { ...draft, text: FINAL });
      const approved = { ...request, reviewId: newReview.reviewId, proceedWrong: true };
      const races = await Promise.allSettled([s.send(peer, approved), s.send(peer, { ...approved, submissionId: "second" })]);
      expect(races.map(r => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(await s.get(peer, IDS)).toMatchObject({ answer: { revision: 1, language: { status: "wrong", proceeded: true, policyDigest: "changed" } } });
      const newer = { ...approved, expectedRevision: 1, submissionId: "third" };
      expect(await s.send(peer, newer)).toMatchObject({ revision: 2 });
      await expect(s.send(peer, { ...approved, submissionId: "new-but-outdated" })).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
      expect((await s.get(peer, IDS)).answer?.revision).toBe(2);
    } finally { await f.service.closeAll(); }
  });

  it("recovers an active marker once, leaves the scheduler paused and rejects stale PDF/run", async () => {
    const f = await voiceFixture();
    const { dir, harness } = await f.seed();
    await harness.commit(async tx => {
      (await tx.doc(OperationDoc)).current = { ...{ runId: IDS.runId, unitId: IDS.unitId }, id: "old", ownerEpoch: "dead",
        kind: "capture", state: "active", startedAt: 1 };
    }, ctx);
    await f.service.close(subjectId, sessionId);
    expect(f.notify).not.toHaveBeenCalled();
    const reopened = f.build();
    try {
      await reopened.ensureOpenForRead(subjectId, sessionId, true);
      const h = await reopened.harnessForTest(subjectId, sessionId);
      expect((await h.snapshot(OperationDoc, ctx))?.current?.state).toBe("active");
      expect(f.notify).not.toHaveBeenCalled();
      await reopened.ensureOpenForRead(subjectId, sessionId);
      expect(await h.snapshot(OperationDoc, ctx)).toEqual({ current: null });
      expect(await h.inspect(ctx)).toMatchObject({ scheduling: "paused", tasks: [] });
      expect(f.notify).toHaveBeenCalledTimes(1);
      expect(f.notify).toHaveBeenCalledWith(expect.objectContaining({ code: E.VOICE_INTERRUPTED }), expect.objectContaining({ operation: "capture", unitId: IDS.unitId }));
      expect(f.sockets).toHaveLength(0);
      expect(f.formatter).not.toHaveBeenCalled();
      const s = reopened.voice(subjectId, sessionId), peer = f.peer();
      await h.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).runId = "run-changed"; }, ctx);
      await expect(s.get(peer, IDS)).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await h.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).runId = IDS.runId; }, ctx);
      await writeFile(join(dir, "question.pdf"), "replaced");
      await expect(s.get(peer, IDS)).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await reopened.close(subjectId, sessionId);
      await reopened.ensureOpenForRead(subjectId, sessionId);
      expect(f.notify).toHaveBeenCalledTimes(1);
    } finally { await reopened.closeAll(); }
  });
});

it("projects only real Formatter task events to the agent log, never speech or provider error text", async () => {
  const marker = "PRIVATE FORMATTER PROVIDER ERROR";
  let fail = false;
  const f = await voiceFixture({host:{format:async (_subject,text,_language,_signal,report)=>{
    report("start",{model:"vendor/formatter",thinking:"custom",promptHash:marker});
    if (fail) throw Error(marker+" "+SECRET);
    report("response",{model:"vendor/formatter",thinking:"custom",usage:{inputTokens:3,outputTokens:2,reasoningTokens:0,cost:null},ms:12});
    return "PRIVATE NORMALIZED ANSWER";
  }}});
  const {dir} = await f.seed();
  try {
    const peer = f.peer(), s = f.service.voice(subjectId,sessionId);
    const draft = await recordTake(f.service,peer);
    const review = await s.review(peer,{...draft,text:FINAL});
    await s.normalize(peer,{...draft,text:FINAL,reviewId:review.reviewId,requestId:"safe-format-1"});
    const second = await s.review(peer,{...IDS,draftId:null,text:FINAL});
    fail = true;
    await expect(s.normalize(peer,{...IDS,draftId:second.draftId,text:FINAL,reviewId:second.reviewId,requestId:"safe-format-2"})).rejects.toMatchObject({code:E.ANSWER_FORMAT});
    const page = await f.service.sessionLogForTest(subjectId,sessionId)!.read();
    const rows = page.rows.filter(r=>r.worker==="formatter");
    expect(rows.map(r=>[r.scope,r.status])).toEqual([
      ["voice.format.admit","admitted"],["voice.format.start","running"],["voice.format.response","responded"],["voice.format.settle","committed"],
      ["voice.format.admit","admitted"],["voice.format.start","running"],["voice.format.settle","failed"],
    ]);
    expect(rows[2]?.context).toMatchObject({model:"vendor/formatter",thinking:"custom",ms:12,usage:{inputTokens:3,outputTokens:2,reasoningTokens:0,cost:null}});
    expect(rows[6]?.context.code).toBe(E.ANSWER_FORMAT);
    await f.service.closeAll();
    const raw = await readFile(join(dir,"agent-log.jsonl"),"utf8");
    for (const privateValue of [marker,RAW,FINAL,SECRET,"PRIVATE NORMALIZED ANSWER",dir]) expect(raw+JSON.stringify(page)).not.toContain(privateValue);
    expect(raw).not.toContain("voice.failure");
    expect(raw).not.toContain("voice.transcript");
  } finally {await f.service.closeAll();}
});
