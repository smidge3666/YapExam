import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import type { DraftInkStroke } from "@shared/voice.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { FINAL, IDS, RAW, recordTake, voiceFixture } from "../test-support/voice-fixture.js";
import { createVoiceIpc } from "./voice-ipc.js";
import { draftStructureRevision, validateDraftInk, validateDraftOwnership } from "./draft-ink.js";

const B = { ...IDS, unitId: "2(a)" };
const ink: DraftInkStroke[] = [
  { fragment: { unitId: IDS.unitId, pageNumber: 1, box: [0.1, 0.1, 0.3, 0.2], width: 600, height: 800 },
    points: [{ x: 0.2, y: 0.2, pressure: 0.5 }], color: "#123456", nib: 0.005, smoothing: 30 },
  { fragment: { unitId: IDS.unitId, pageNumber: 0, box: [0, 0, 1, 1], width: 1200, height: 1600, sourceId: "answer-sheet", trimTrailing: true },
    points: [{ x: 0.2, y: 0.3 }, { x: 0.3, y: 0.4 }], color: "#111111" },
];
const png = () => Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64")).buffer;

describe("durable answer drafts", () => {
  it("admits exact v4 question, linked stimulus, detached and virtual source identities", () => {
    const unit = { ...emptyUnit(IDS.unitId), runId: IDS.runId, structureRevision: "v4-revision",
      fragments: [{ pageKey: "q:01", box: [0.1, 0.1, 0.3, 0.2] as [number, number, number, number], fragmentId: "question-fragment" }],
      stimulusSources: [{ pageKey: "q:02", partIndex: 0, box: [0.1, 0.1, 0.3, 0.2] as [number, number, number, number], fragmentId: "linked-stimulus" }],
      answerSpaces: [{ pageKey: "q:03", box: [0.1, 0.1, 0.3, 0.2] as [number, number, number, number], fragmentId: "detached-space", requiresVisualGrading: false }],
    };
    const stroke = ink[0]!;
    const strokes = [
      { ...stroke, fragment: { ...stroke.fragment, sourceId: "question-fragment" } },
      { ...stroke, fragment: { ...stroke.fragment, sourceId: "linked-stimulus", pageNumber: 2 } },
      { ...stroke, fragment: { ...stroke.fragment, sourceId: "detached-space", pageNumber: 3, trimTrailing: true } },
      ink[1]!,
    ];
    expect(() => validateDraftInk(strokes)).not.toThrow();
    expect(() => validateDraftOwnership(strokes, unit)).not.toThrow();
    expect(() => validateDraftOwnership([stroke], unit)).toThrow();
    expect(() => validateDraftOwnership([{ ...strokes[2]!, fragment: { ...strokes[2]!.fragment, trimTrailing: false } }], unit)).toThrow();
    expect(() => validateDraftOwnership([{ ...ink[1]!, fragment: { ...ink[1]!.fragment, width: 1201 } }], unit)).toThrow();
    expect(draftStructureRevision({ ...unit, structureRevision: "repaired" }, "source")).not.toBe(draftStructureRevision(unit, "source"));
  });

  it("roundtrips text and editable ink across restart, isolated from submitted answers and other units", async () => {
    const f = await voiceFixture();
    const { harness } = await f.seed();
    await harness.commit(async tx => {
      const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:01"), "q:01");
      page.units.push({ ...page.units[0]!, unitId: B.unitId, box: [0.6, 0.6, 0.2, 0.2] });
    }, ctx);
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const review = await s.review(peer, { ...IDS, draftId: null, text: "submitted" });
      await s.send(peer, { ...IDS, draftId: review.draftId, reviewId: review.reviewId, expectedRevision: 0, submissionId: "old", finalText: "submitted", formatId: null, proceedWrong: false });
      const initialIndex = await s.draftList(peer, { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId });
      expect(initialIndex).toEqual([
        { unitId: IDS.unitId, revision: 0, structureRevision: expect.any(String), hasDraft: false },
        { unitId: B.unitId, revision: 0, structureRevision: expect.any(String), hasDraft: false },
      ]);
      const empty = await s.draftGet(peer, IDS);
      expect(empty).toEqual({ revision: 0, structureRevision: initialIndex[0]!.structureRevision, text: "", ink: [] });
      const req = { ...IDS, expectedRevision: 0, structureRevision: empty.structureRevision, text: FINAL, ink };
      const saved = await s.draftSave(peer, req);
      expect(saved).toEqual({ ...empty, revision: 1, text: FINAL, ink });
      const other = await s.draftGet(peer, B);
      expect(other).toMatchObject({ revision: 0, text: "", ink: [] });
      await s.draftSave(peer, { ...B, expectedRevision: 0, structureRevision: other.structureRevision, text: "other", ink: [] });
      expect(await s.draftGet(peer, IDS)).toEqual(saved);
      await expect(s.draftSave(peer, req)).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
      expect(await s.get(peer, IDS)).toMatchObject({ answer: { revision: 1, finalText: "submitted" } });
      await f.service.close(IDS.subjectId, IDS.sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
        const after = reopened.voice(IDS.subjectId, IDS.sessionId), p = f.peer();
        expect(await after.draftList(p, { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId })).toEqual([
          { unitId: IDS.unitId, revision: 1, structureRevision: empty.structureRevision, hasDraft: true },
          { unitId: B.unitId, revision: 1, structureRevision: other.structureRevision, hasDraft: true },
        ]);
        expect(await after.draftGet(p, IDS)).toEqual(saved);
        expect(await after.draftGet(p, B)).toMatchObject({ revision: 1, text: "other" });
        expect(await after.draftSave(p, { ...req, expectedRevision: 1, text: "", ink: [] })).toEqual({ ...empty, revision: 2 });
        expect(await after.draftList(p, { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId })).toEqual([
          { unitId: IDS.unitId, revision: 2, structureRevision: empty.structureRevision, hasDraft: false },
          { unitId: B.unitId, revision: 1, structureRevision: other.structureRevision, hasDraft: true },
        ]);
        await expect(after.draftSave(p, req)).rejects.toMatchObject({ code: E.ANSWER_CONFLICT });
        expect(await after.get(p, IDS)).toMatchObject({ answer: { revision: 1, finalText: "submitted" } });
      } finally { await reopened.closeAll(); }
      expect(f.sockets).toHaveLength(0);
      expect(f.formatter).not.toHaveBeenCalled();
    } finally { await f.service.closeAll(); }
  });

  it("restores spoken evidence with fresh review after restart and retains leases across other units", async () => {
    const f = await voiceFixture({ tag: "en" });
    const { harness } = await f.seed();
    await harness.commit(async tx => {
      const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:01"), "q:01");
      page.units.push({ ...page.units[0]!, unitId: B.unitId, box: [0.6, 0.6, 0.2, 0.2] });
    }, ctx);
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const a = await s.draftGet(peer, IDS);
      const spoken = await recordTake(f.service, peer);
      const saved = await s.draftSave(peer, { ...IDS, expectedRevision: 0, structureRevision: a.structureRevision, text: FINAL, ink: [], voiceDraftId: spoken.draftId });
      expect(saved.voice?.draftId).toBe(spoken.draftId);
      const b = await s.draftGet(peer, B);
      const spokenB = await recordTake(f.service, peer, B);
      await s.draftSave(peer, { ...B, expectedRevision: 0, structureRevision: b.structureRevision, text: "other speech", ink: [], voiceDraftId: spokenB.draftId });
      const previous = await s.review(peer, { ...spoken, text: FINAL });
      expect(previous.assessment).toMatchObject({ basis: "spoken_final", status: "wrong" });
      expect(await s.draftGet(peer, IDS)).toEqual(saved);
      await f.service.close(IDS.subjectId, IDS.sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
        const after = reopened.voice(IDS.subjectId, IDS.sessionId), p = f.peer();
        const restored = await after.draftGet(p, IDS);
        expect(restored.voice?.draftId).toBeTruthy();
        expect(restored.voice?.draftId).not.toBe(spoken.draftId);
        const restoreB = await after.draftGet(p, B);
        await after.draftSave(p, { ...B, expectedRevision: restoreB.revision, structureRevision: restoreB.structureRevision, text: "edited other speech", ink: [], voiceDraftId: restoreB.voice!.draftId });
        await expect(after.review(p, { ...spoken, text: FINAL })).rejects.toMatchObject({ code: E.ANSWER_STALE });
        await expect(after.review(f.peer(), { ...IDS, draftId: restored.voice!.draftId, text: FINAL })).rejects.toMatchObject({ code: E.ANSWER_STALE });
        const review = await after.review(p, { ...IDS, draftId: restored.voice!.draftId, text: FINAL });
        expect(review).toMatchObject({ assessment: { basis: "spoken_final", status: "wrong" }, formatId: null });
        const req = { ...IDS, draftId: review.draftId, reviewId: review.reviewId, expectedRevision: 0, submissionId: "restored", finalText: FINAL, formatId: null, proceedWrong: false, submittedDraftRevision: restored.revision };
        await expect(after.send(p, req)).rejects.toMatchObject({ code: E.ANSWER_REVIEW });
        expect(await after.draftGet(p, IDS)).toEqual(restored);
        expect(await after.send(p, { ...req, proceedWrong: true })).toMatchObject({ revision: 1, draftRevision: 2 });
        expect(await after.get(p, IDS)).toMatchObject({ answer: { rawTranscript: RAW, language: { basis: "spoken_final", proceeded: true } } });
        expect(await after.draftGet(p, IDS)).toMatchObject({ revision: 2, text: "", ink: [] });
        expect((await after.draftGet(p, IDS)).voice).toBeUndefined();
      } finally { await reopened.closeAll(); }
      expect(f.sockets).toHaveLength(2);
      expect(f.formatter).not.toHaveBeenCalled();
    } finally { await f.service.closeAll(); }
  });

  it("clears only the submitted modality and preserves newer revisions and retry receipts", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const empty = await s.draftGet(peer, IDS);
      const req = { ...IDS, expectedRevision: 0, structureRevision: empty.structureRevision, text: FINAL, ink };
      const one = await s.draftSave(peer, req);
      const review = await s.review(peer, { ...IDS, draftId: null, text: FINAL });
      const send = { ...IDS, draftId: review.draftId, reviewId: review.reviewId, expectedRevision: 0, submissionId: "text", finalText: FINAL, formatId: null, proceedWrong: false, submittedDraftRevision: one.revision };
      const two = await s.draftSave(peer, { ...req, expectedRevision: one.revision, text: "newer edit" });
      expect(await s.send(peer, send)).toMatchObject({ revision: 1, draftRevision: two.revision });
      expect(await s.draftGet(peer, IDS)).toEqual(two);
      const handwriting = { ...IDS, expectedRevision: 1, submissionId: "ink", pngBytes: png(), submittedDraftRevision: two.revision };
      const receipt = await s.saveHandwriting(peer, handwriting);
      expect(receipt).toMatchObject({ revision: 2, draftRevision: 3 });
      expect(await s.draftGet(peer, IDS)).toEqual({ ...two, revision: 3, ink: [] });
      await s.draftSave(peer, { ...req, expectedRevision: 3, text: "third edit" });
      expect(await s.saveHandwriting(peer, handwriting)).toEqual(receipt);
      expect(await s.draftGet(peer, IDS)).toMatchObject({ revision: 4, text: "third edit", ink });
      const next = await s.review(peer, { ...IDS, draftId: null, text: "third edit" });
      expect(await s.send(peer, { ...send, expectedRevision: 2, submissionId: "text-next", draftId: next.draftId, reviewId: next.reviewId, finalText: "third edit", submittedDraftRevision: 4 })).toMatchObject({ revision: 3, draftRevision: 5 });
      expect(await s.draftGet(peer, IDS)).toMatchObject({ revision: 5, text: "", ink });
    } finally { await f.service.closeAll(); }
  });

  it("rejects malformed and foreign ink, revision conflicts and old geometry after repair", async () => {
    const f = await voiceFixture();
    const { harness } = await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    const invoke = createVoiceIpc((id, sid) => f.service.voice(id, sid), f.notify);
    try {
      const empty = await s.draftGet(peer, IDS);
      const req = { ...IDS, expectedRevision: 0, structureRevision: empty.structureRevision, text: FINAL, ink };
      for (const bad of [
        { ...req, extra: true }, { ...req, text: "x".repeat(24001) }, { ...req, expectedRevision: -1 },
        { ...req, voiceDraftId: "forged" }, { ...req, ink: [{ ...ink[0]!, points: [{ x: Infinity, y: 0.2 }] }] },
        { ...req, ink: [{ ...ink[0]!, fragment: { ...ink[0]!.fragment, unitId: B.unitId } }] },
        { ...req, ink: [{ ...ink[0]!, fragment: { ...ink[0]!.fragment, sourceId: "foreign" } }] },
        { ...req, ink: [{ ...ink[0]!, fragment: { ...ink[0]!.fragment, pageNumber: 99 } }] },
        { ...req, ink: [{ ...ink[0]!, points: Array(100001).fill({ x: 0.2, y: 0.2 }) }] },
      ]) expect(await invoke("answer:draftSave", peer, bad)).toMatchObject({ ok: false });
      expect(await invoke("answer:draftSave", peer, req)).toMatchObject({ ok: true, value: { revision: 1 } });
      expect(await invoke("answer:listDrafts", peer, { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId })).toMatchObject({
        ok: true, value: [{ unitId: IDS.unitId, revision: 1, hasDraft: true }],
      });
      const both = await Promise.all([s.draftSave(peer, { ...req, expectedRevision: 1 }), s.draftSave(peer, { ...req, expectedRevision: 1 })].map(p => p.then(() => true, () => false)));
      expect(both).toEqual([true, false]);
      await harness.commit(async tx => {
        const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:01"), "q:01");
        page.units[0]!.box = [0.1, 0.1, 0.4, 0.2];
      }, ctx);
      const repaired = await s.draftGet(peer, IDS);
      expect(repaired).toMatchObject({ revision: 2, text: FINAL, ink: [] });
      expect(repaired.structureRevision).not.toBe(empty.structureRevision);
      await expect(s.draftSave(peer, { ...req, ink: [], expectedRevision: 2 })).rejects.toMatchObject({ code: E.ANSWER_STALE });
      expect(await s.draftSave(peer, { ...req, ink: [], expectedRevision: 2, structureRevision: repaired.structureRevision })).toMatchObject({ revision: 3 });
      expect(await s.get(peer, IDS)).toEqual({ answer: null });
      expect(f.sockets).toHaveLength(0);
      expect(f.formatter).not.toHaveBeenCalled();
    } finally { await f.service.closeAll(); }
  });

  it("drains pending local writes during departure without blocking unrelated review admission", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    let entered!: () => void, release!: () => void;
    const inRead = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const empty = await s.draftGet(peer, IDS);
    const readUnits = f.service.readUnits.bind(f.service);
    const spy = vi.spyOn(f.service, "readUnits").mockImplementationOnce(async (...args) => {
      entered();
      await gate;
      return readUnits(...args);
    });
    try {
      const saving = s.draftSave(peer, { ...IDS, expectedRevision: 0, structureRevision: empty.structureRevision, text: FINAL, ink: [] });
      const outcome = expect(saving).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await inRead;
      expect(s.busy).toBe(false);
      expect(await s.review(peer, { ...IDS, draftId: null, text: "independent" })).toMatchObject({ assessment: { basis: "typed_only" } });
      let drained = false;
      const invalidating = s.invalidate().then(() => { drained = true; });
      await Promise.resolve();
      expect(drained).toBe(false);
      release();
      await outcome;
      await invalidating;
      expect(await s.draftGet(peer, IDS)).toEqual(empty);
      expect(f.sockets).toHaveLength(0);
      expect(f.formatter).not.toHaveBeenCalled();
    } finally { release(); spy.mockRestore(); await f.service.closeAll(); }
  });
});
