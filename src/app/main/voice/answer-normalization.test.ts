import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { resolveVoicePolicy } from "./answer-service.js";
import { FINAL, IDS, RAW, SECRET, recordTake, voiceFixture } from "../test-support/voice-fixture.js";
import { malaySchema } from "../test-support/answer-fixture.js";

const { subjectId, sessionId } = IDS;

describe("Voice answer normalization", () => {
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
