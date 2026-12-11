import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import type { DraftInkStroke } from "@shared/voice.js";
import type { Observation, PaperSlot } from "@shared/analysis.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { answerSheetFragment, unitAnswerSpaceRegions, unitManualStimulusRegions, unitQuestionRegions } from "@shared/ink-regions.js";
import { sha256File } from "../fs.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type PageDoc } from "../analysis/analysis-docs.js";
import { bindPageObservation } from "../analysis/page-validation.js";
import { buildStructureSnapshot } from "../analysis/paper-structure-snapshot.js";
import { verifyStructure } from "../analysis/paper-structure-validation.js";
import { assembleStructure } from "../analysis/paper-structure-assembler.js";
import { reconcileStructure } from "../analysis/structure-projection.js";
import type { StructureOutput } from "../analysis/paper-structure-types.js";
import { pageDocKey, pageKeyFor } from "../analysis/run-manifest.js";
import { FINAL, IDS, RAW, recordTake, voiceFixture } from "../test-support/voice-fixture.js";
import { createVoiceIpc } from "./voice-ipc.js";
import { draftStructureRevision, validateDraftInk, validateDraftOwnership } from "./draft-ink.js";

const B = { ...IDS, unitId: "2(a)" };
const ink: DraftInkStroke[] = [
  { fragment: { unitId: IDS.unitId, pageNumber: 1, box: [0.1, 0.1, 0.3, 0.2], width: 600, height: 800 },
    points: [{ x: 0.2, y: 0.2, pressure: 0.5 }], color: "#123456", nib: 0.005, smoothing: 30 },
  { fragment: answerSheetFragment(IDS.unitId),
    points: [{ x: 0.2, y: 0.3 }, { x: 0.3, y: 0.4 }], color: "#111111" },
];
const png = () => Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64")).buffer;

function v4Page(runId: string, slot: PaperSlot, labels: string[], extra: Observation[] = []): PageDoc {
  const pageKey = pageKeyFor(slot, 1);
  const fragments: Observation[] = [
    ...labels.map((label, i): Observation => ({
      printedLabel: label,
      markdown: `${slot === "question" ? "Question" : "Rubric"} ${label}`,
      box: [0.12, 0.13 + i * 0.2, 0.7, 0.1],
      kind: "text",
      marks: { text: `[${i + 1}]`, amounts: [i + 1] },
      requiresVisualGrading: false,
      figureRefs: [],
    })),
    ...extra,
  ];
  return {
    ...PageAnalysisDoc.definition.initial(pageKey),
    pageKey, slot, pageNumber: 1, runId, attempts: 1,
    status: "committed", committedAt: 100, producer: "vision", pageKind: slot, extractionVersion: 4, error: null,
    observation: bindPageObservation({ version: 4, fragments, figures: [] }, { runId, slot, pageNumber: 1, attempt: 1 }),
  };
}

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

  it("saves and restores drafts through v4 projectCommittedUnits including detached answer spaces", async () => {
    const f = await voiceFixture();
    const { dir, harness } = await f.seed();
    await writeFile(join(dir, "scheme.pdf"), "%PDF-1.4 synthetic scheme");
    const schemeSha256 = await sha256File(join(dir, "scheme.pdf"));
    const promptHash = "a".repeat(64);
    const qPage = v4Page(IDS.runId, "question", ["A", "B"], [{
      printedLabel: null, markdown: "Answer space", box: [0.12, 0.6, 0.7, 0.3],
      kind: "answer_space", marks: null, requiresVisualGrading: false, figureRefs: [],
    }]);
    const sPage = v4Page(IDS.runId, "scheme", ["A", "B"]);
    let unitId = "";
    await harness.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.extractionVersion = 4;
      m.schemeSha256 = schemeSha256;
      m.pageKeys = [qPage.pageKey, sPage.pageKey];
      const snapshot = buildStructureSnapshot({ manifest: m, pages: [qPage, sPage], pageCounts: { question: 1, scheme: 1 }, promptHash });
      const proposal: StructureOutput = {
        version: 5,
        inputDigest: snapshot.input.inputDigest,
        units: [
          { label: "A", question: ["Q1.1"], scheme: ["S1.1"], marks: 1 },
          { label: "B", question: ["Q1.2"], scheme: ["S1.2"], marks: 2, answerSpace: ["Q1.3"] },
        ],
      };
      const verified = verifyStructure(snapshot, JSON.stringify(proposal));
      expect(verified.errors).toEqual([]);
      const projection = reconcileStructure(null, assembleStructure(snapshot, verified.verified));
      m.structure = {
        state: "ready", code: null, canRetry: false, inputDigest: projection.inputDigest,
        promptHash, routeHash: "rhash", pageCounts: { question: 1, scheme: 1 }, projection,
      };
      for (const p of [qPage, sPage]) {
        const doc = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, p.pageKey), p.pageKey);
        Object.assign(doc, p);
      }
      unitId = projection.units[1]!.unitId;
    }, ctx);

    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    const addr = { subjectId: IDS.subjectId, sessionId: IDS.sessionId, runId: IDS.runId, unitId };
    try {
      const units = await f.service.readUnits(IDS.subjectId, IDS.sessionId);
      const unitB = units.find(u => u.unitId === unitId)!;
      const qRegion = unitQuestionRegions(unitB, true)[0]!;
      const spaceRegion = unitAnswerSpaceRegions(unitB, true)[0]!;
      const v4Ink: DraftInkStroke[] = [
        { fragment: { unitId, pageNumber: qRegion.pageNumber, box: qRegion.box, width: 600, height: 800, sourceId: qRegion.sourceId },
          points: [{ x: qRegion.box[0] + 0.05, y: qRegion.box[1] + 0.02 }], color: "#111111" },
        { fragment: { unitId, pageNumber: spaceRegion.pageNumber, box: spaceRegion.box, width: 600, height: 800, sourceId: spaceRegion.sourceId, trimTrailing: spaceRegion.trimTrailing },
          points: [{ x: spaceRegion.box[0] + 0.05, y: spaceRegion.box[1] + 0.05 }], color: "#cc2222" },
        { fragment: answerSheetFragment(unitId), points: [{ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.3 }], color: "#123456" },
      ];
      const initial = await s.draftGet(peer, addr);
      const saved = await s.draftSave(peer, { ...addr, expectedRevision: 0, structureRevision: initial.structureRevision, text: "v4 draft", ink: v4Ink });
      expect(saved).toMatchObject({ revision: 1, text: "v4 draft", ink: v4Ink });
      // Same-run structure update (changed question text) invalidates ink while preserving recoverable text.
      await harness.commit(async tx => {
        const m = await tx.doc(AnalysisManifestDoc);
        const u = m.structure!.projection!.units.find(item => item.unitId === unitId)!;
        u.questionText = "Updated Question B text";
      }, ctx);
      const updated = await s.draftGet(peer, addr);
      expect(updated.structureRevision).not.toBe(initial.structureRevision);
      expect(updated).toMatchObject({ revision: 1, text: "v4 draft", ink: [] });
      await expect(s.draftSave(peer, { ...addr, expectedRevision: 1, structureRevision: initial.structureRevision, text: "stale", ink: v4Ink }))
        .rejects.toMatchObject({ code: E.ANSWER_STALE });
      const resaved = await s.draftSave(peer, { ...addr, expectedRevision: 1, structureRevision: updated.structureRevision, text: "v4 draft edited", ink: [] });
      expect(resaved).toMatchObject({ revision: 2, text: "v4 draft edited", ink: [] });
    } finally { await f.service.closeAll(); }
  });

  it("saves and restores drafts on an older run with an active manual question repair", async () => {
    const f = await voiceFixture();
    const { harness } = await f.seed();
    await harness.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.questionRepairs = {
        [IDS.unitId]: {
          runId: IDS.runId,
          questionSha256: m.questionSha256!,
          schemeSha256: m.schemeSha256,
          revision: "mq-1",
          correction: {
            revision: "mq-1",
            unitId: IDS.unitId,
            originalUnitId: IDS.unitId,
            content: { printedUnitId: IDS.unitId, questionText: "Repaired question", questionMarks: 2 },
            regions: [{ pageNumber: 1, box: [0.2, 0.2, 0.5, 0.2] }],
            stimulusRegions: [{ pageNumber: 1, box: [0.1, 0.05, 0.8, 0.1] }],
            answerSpaceRegions: [{ pageNumber: 1, box: [0.2, 0.5, 0.6, 0.3] }],
            requiresVisualGrading: false,
            contextComplete: true,
          },
        },
      };
    }, ctx);
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const units = await f.service.readUnits(IDS.subjectId, IDS.sessionId);
      const unit = units.find(u => u.unitId === IDS.unitId)!;
      const qRegion = unitQuestionRegions(unit, false)[0]!;
      const stimRegion = unitManualStimulusRegions(unit, false)[0]!;
      const spaceRegion = unitAnswerSpaceRegions(unit, false)[0]!;
      const manualInk: DraftInkStroke[] = [
        { fragment: { unitId: IDS.unitId, pageNumber: qRegion.pageNumber, box: qRegion.box, width: 600, height: 800 },
          points: [{ x: 0.3, y: 0.3 }] },
        { fragment: { unitId: IDS.unitId, pageNumber: stimRegion.pageNumber, box: stimRegion.box, width: 600, height: 800 },
          points: [{ x: 0.2, y: 0.1 }] },
        { fragment: { unitId: IDS.unitId, pageNumber: spaceRegion.pageNumber, box: spaceRegion.box, width: 600, height: 800, sourceId: spaceRegion.sourceId, trimTrailing: spaceRegion.trimTrailing },
          points: [{ x: 0.4, y: 0.6 }] },
      ];
      const initial = await s.draftGet(peer, IDS);
      // Pre-repair box from the original page analysis must be rejected.
      await expect(s.draftSave(peer, { ...IDS, expectedRevision: 0, structureRevision: initial.structureRevision, text: "", ink: [ink[0]!] }))
        .rejects.toMatchObject({ code: E.ANSWER_STALE });
      const saved = await s.draftSave(peer, { ...IDS, expectedRevision: 0, structureRevision: initial.structureRevision, text: "manual repair draft", ink: manualInk });
      expect(saved).toMatchObject({ revision: 1, text: "manual repair draft", ink: manualInk });
      await f.service.close(IDS.subjectId, IDS.sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
        const after = reopened.voice(IDS.subjectId, IDS.sessionId), p = f.peer();
        expect(await after.draftGet(p, IDS)).toEqual(saved);
      } finally { await reopened.closeAll(); }
    } finally { await f.service.closeAll(); }
  });

  it("keeps spoken draft leases usable across analysis starts/retries while clearing cached review state", async () => {
    const f = await voiceFixture({ tag: "en" });
    await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const empty = await s.draftGet(peer, IDS);
      const spoken = await recordTake(f.service, peer);
      const saved = await s.draftSave(peer, { ...IDS, expectedRevision: 0, structureRevision: empty.structureRevision, text: FINAL, ink: [], voiceDraftId: spoken.draftId });
      const reviewed = await s.review(peer, { ...spoken, text: FINAL });
      // Simulate analysis start or structure retry calling discardIdleDraft() with no address.
      s.discardIdleDraft();
      // Subsequent draft save with the cached spoken draftId must still succeed.
      const resaved = await s.draftSave(peer, { ...IDS, expectedRevision: saved.revision, structureRevision: saved.structureRevision, text: `${FINAL} edited`, ink: [], voiceDraftId: saved.voice!.draftId });
      expect(resaved).toMatchObject({ revision: 2, text: `${FINAL} edited`, voice: { draftId: spoken.draftId } });
      // Cached review was invalidated, so sending with the old reviewId requires fresh review.
      await expect(s.send(peer, { ...IDS, draftId: reviewed.draftId, reviewId: reviewed.reviewId, expectedRevision: 0, submissionId: "old-review", finalText: FINAL, formatId: null, proceedWrong: true }))
        .rejects.toMatchObject({ code: E.ANSWER_REVIEW });
      // Explicit unit removal still discards that unit's lease.
      s.discardIdleDraft(IDS);
      await expect(s.draftSave(peer, { ...IDS, expectedRevision: resaved.revision, structureRevision: resaved.structureRevision, text: "after remove", ink: [], voiceDraftId: saved.voice!.draftId }))
        .rejects.toMatchObject({ code: E.ANSWER_STALE });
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

  it("handles incremental heavy-ink saves across checkpoints and reopens cleanly", async () => {
    const f = await voiceFixture();
    await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    try {
      const empty = await s.draftGet(peer, IDS);
      const strokes: DraftInkStroke[] = [];
      let rev = 0;
      // 40 incremental saves cross the 32-delta checkpoint threshold.
      for (let i = 0; i < 40; i++) {
        strokes.push({
          fragment: answerSheetFragment(IDS.unitId),
          points: Array.from({ length: 50 }, (_, j) => ({ x: 0.05 + (j * 0.015), y: 0.02 + (i * 0.02), pressure: 0.5 })),
          color: "#111111", nib: 0.004, smoothing: 50,
        });
        const saved = await s.draftSave(peer, { ...IDS, expectedRevision: rev, structureRevision: empty.structureRevision, text: "", ink: strokes });
        rev = saved.revision;
      }
      // Typing after heavy ink should succeed cleanly without mutating ink.
      const withText = await s.draftSave(peer, { ...IDS, expectedRevision: rev, structureRevision: empty.structureRevision, text: "note beside heavy ink", ink: strokes });
      expect(withText.revision).toBe(41);
      await f.service.close(IDS.subjectId, IDS.sessionId);
      const reopened = f.build();
      try {
        await reopened.ensureOpenForRead(IDS.subjectId, IDS.sessionId);
        const restored = await reopened.voice(IDS.subjectId, IDS.sessionId).draftGet(f.peer(), IDS);
        expect(restored.revision).toBe(41);
        expect(restored.text).toBe("note beside heavy ink");
        expect(restored.ink).toEqual(strokes);
      } finally { await reopened.closeAll(); }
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
    const { harness } = await f.seed();
    const peer = f.peer(), s = f.service.voice(IDS.subjectId, IDS.sessionId);
    let entered!: () => void, release!: () => void;
    const inCommit = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const empty = await s.draftGet(peer, IDS);
    const commit = harness.commit.bind(harness);
    const spy = vi.spyOn(harness, "commit").mockImplementationOnce(async (...args) => {
      entered();
      await gate;
      return commit(...args);
    });
    try {
      const saving = s.draftSave(peer, { ...IDS, expectedRevision: 0, structureRevision: empty.structureRevision, text: FINAL, ink: [] });
      const outcome = expect(saving).rejects.toMatchObject({ code: E.ANSWER_STALE });
      await inCommit;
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
