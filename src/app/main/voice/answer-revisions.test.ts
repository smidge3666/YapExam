import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { FINAL, IDS, voiceFixture } from "../test-support/voice-fixture.js";
import { deferred } from "../test-support/answer-fixture.js";

const { subjectId, sessionId } = IDS;

describe("Voice answer revisions", () => {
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
});
