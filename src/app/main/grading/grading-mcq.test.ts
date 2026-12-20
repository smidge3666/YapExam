import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { gradingNoticeTitle, gradingReviewNotice } from "../analysis/session-analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { ManualSchemeDoc, repairKey, saveScheme } from "../analysis/manual-scheme.js";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { answerSheetFragment } from "@shared/ink-regions.js";
import { schema, unit, answer, ids, durableSetup, seedVerifiedUnit } from "../test-support/grading-fixture.js";

describe("Structured paper capture and MCQ grading", () => {
  it("captures a partial paper without persisting missing pages, schemes or answers", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f,"auto",{keyed:true});
    const address = { runId:ids.runId, unitId };
    const page = pageDocKey(ids.runId,"q:02");
    await f.harness.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.pageKeys = [...m.pageKeys,"q:02"];
    },ctx);
    const grading = f.grading();
    const deps = (grading as unknown as { deps: { stale(): Promise<boolean> } }).deps;
    vi.spyOn(deps,"stale").mockResolvedValueOnce(true);
    await expect(grading.start(ids.runId)).rejects.toMatchObject({code:E.GRADE_STALE});
    expect(await f.harness.snapshot(PageAnalysisDoc,page,ctx)).toBeUndefined();
    expect(await f.harness.snapshot(ManualSchemeDoc,repairKey(ids.runId,unitId),ctx)).toBeUndefined();
    expect(await f.harness.snapshot(AnswerDoc,answerKey(address),ctx)).toBeUndefined();
    expect(f.requests).toHaveLength(0);
  });

  it.each([
    { paperType: "subjective", pinned: false, schemaId: null },
    { paperType: "objective", pinned: true, schemaId: null },
    { paperType: "objective", pinned: false, schemaId: "general" },
    { paperType: "objective", pinned: true, schemaId: "missing-schema" },
  ] as const)("keeps schema checks for $paperType with pinned=$pinned and current=$schemaId", async ({ paperType, pinned, schemaId }) => {
    const f = await durableSetup(false, schemaId);
    const unitId = await seedVerifiedUnit(f, paperType, { pinned, keyed: paperType === "objective" });
    await expect(f.grading().startUnit(ids.runId, unitId, 1, paperType === "objective"))
      .rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(0);
  });
  async function saveKeyedChoice(f: Awaited<ReturnType<typeof durableSetup>>, unitId: string, choice: "A" | "B" = "B") {
    const [unit] = await f.service().readUnits(ids.subjectId, ids.sessionId);
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    await voice.saveChoice({ identity: {}, live: () => true, send: vi.fn() },
      { ...ids, unitId, choice, structureRevision: unit!.structureRevision!, expectedRevision: 0, submissionId: "mcq-save" });
  }
  it.each([["B", 1], ["A", 0]] as const)("grades diagram selection %s locally", async (selected, marks) => {
    const f = await durableSetup(false, null, true);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned:false, keyed:true, grid:true });
    await saveKeyedChoice(f, unitId, selected);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(result.rows).toMatchObject([{unitId, state:"committed", grade:{
      choiceResult:{selected, correct:"B"}, finalMarks:marks, route:{providerId:null},
    }}]);
    expect(f.requests).toEqual([]);
  });
  it.each([1, 2])("grades only the MCQ and warns once for %i written answers without a schema", async extraWritten => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "auto", { pinned: false, keyed: true, extraWritten });
    await saveKeyedChoice(f, unitId);
    const written = (await f.service().readUnits(ids.subjectId, ids.sessionId)).filter(u => !u.choice);
    expect(written).toHaveLength(extraWritten);
    await expect(f.grading().startUnit(ids.runId, written[0]!.unitId, 1)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(0);

    f.notify.mockClear();
    const result = await f.grading().start(ids.runId);
    expect(result.rows).toMatchObject([
      { unitId, state: "committed", grade: { finalMarks: 1, route: { providerId: null } } },
      ...written.map(u => ({ unitId: u.unitId, state: "ungraded", grade: null, code: E.GRADE_SCHEMA })),
    ]);
    expect(f.notify).toHaveBeenCalledExactlyOnceWith("Grading incomplete", expect.stringMatching(/choose.*schema.*reanalyse/i), "warning");
    expect(f.requests).toHaveLength(0);
  });
  it("skips schema warnings for a targeted choice or an unanswered written question", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "auto", { pinned: false, keyed: true, extraWritten: 1 });
    await saveKeyedChoice(f, unitId);
    f.notify.mockClear();
    const result = await f.grading().startUnit(ids.runId, unitId, 1);
    expect(result.rows[0]?.state).toBe("committed");
    const written = result.rows[1]!;
    await f.harness.commit(async tx => {
      const seed = { runId: ids.runId, unitId: written.unitId };
      (await tx.doc(AnswerDoc, answerKey(seed), seed)).current = null;
    }, ctx);
    expect((await f.grading().start(ids.runId)).rows).toEqual([result.rows[0]]);
    expect(f.notify).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
  });
  it("keeps a local grade readable and clearable after adding a schema but blocks new grades without touching saved evidence", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed: true });
    await saveKeyedChoice(f, unitId);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    const row = result.rows[0]!;
    expect(row.state).toBe("committed");
    f.host.schemaId = async () => "general";
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    const cleared = await f.grading().clear(ids.runId, unitId, row.revision, row.grade!.gradingInputDigest, row.grade!.committedAt);
    expect(cleared.rows).toMatchObject([{ unitId, state: "ungraded", grade: null, code: E.GRADE_SCHEMA }]);
    const address = {runId:ids.runId,unitId};
    const answerBefore = await f.harness.snapshot(AnswerDoc,answerKey(address),ctx);
    await expect(f.grading().startUnit(ids.runId, unitId, 1, true)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    await expect(f.grading().start(ids.runId)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(await f.harness.snapshot(AnswerDoc,answerKey(address),ctx)).toEqual(answerBefore);
    expect(f.requests).toHaveLength(0);
  });
  it.each([true, false])("binds a direct key to the same saved answer, with existing options=%s", async keyed => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed });
    const address = { ...ids, unitId };
    await saveKeyedChoice(f, unitId);
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    const unit = await f.service().readUnit(ids.subjectId, ids.sessionId, unitId);
    const apply = (schemeText: string, entry: "choice" | "text" = "choice") => f.service().changeSchemeRepair({
      ...address, entry, structureRevision: unit!.structureRevision!, content: { schemeText, schemeMaxMarks: 1 },
    }, 9, false);
    await expect(apply("A", "text")).rejects.toThrow(/changed/);
    await expect(apply(keyed ? "C" : "A/B")).rejects.toThrow(/valid answer key/);
    await apply("A");
    await expect(apply("B")).rejects.toThrow(/changed/);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(result.rows[0]?.grade).toMatchObject({ choiceResult: { selected: "B", correct: "A" }, finalMarks: 0 });
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    await f.service().changeSchemeRepair(address, 9, true);
    expect((await f.grading().state(ids.runId)).rows[0]?.grade).toBeNull();
    if (keyed) expect((await f.grading().startUnit(ids.runId, unitId, 1)).rows[0]?.grade?.finalMarks).toBe(1);
    expect(f.requests).toHaveLength(0);
  });
  it("keeps an unscored choice saved under a crop when a direct key replaces it", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed: true, unallocated: true });
    await f.harness.commit(async tx => {
      await saveScheme(tx, await tx.doc(AnalysisManifestDoc), unitId, { schemeText: "B", schemeMaxMarks: null },
        [{ pageNumber: 1, box: [0, 0, 1, 1] }], false, false);
    }, ctx);
    await saveKeyedChoice(f, unitId);
    expect((await f.grading().state(ids.runId)).rows[0]?.grade).toBeNull();
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    const setKey = async (schemeText: string) => {
      const current = await f.service().readUnit(ids.subjectId, ids.sessionId, unitId);
      await f.service().changeSchemeRepair({ ...ids, unitId, entry: "choice",
        structureRevision: current!.structureRevision!, content: { schemeText, schemeMaxMarks: null } }, 9, false);
    };
    await setKey("A");
    const wrong = await f.grading().startUnit(ids.runId, unitId, 1);
    expect(wrong.rows[0]).toMatchObject({ revision: 1, grade: { choiceResult: { selected: "B", correct: "A" },
      finalMarks: null, effectiveMaximum: null, items: [] } });
    await setKey("B");
    expect((await f.grading().state(ids.runId)).rows[0]?.grade).toBeNull();
    const correct = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(correct.rows[0]).toMatchObject({ revision: 1, grade: { choiceResult: { selected: "B", correct: "B" },
      finalMarks: null, effectiveMaximum: null, items: [] } });
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(correct.rows);
    expect(f.requests).toHaveLength(0);
  });
  it("scores a verified choice instantly and reopens the grade without a subject schema", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed: true });
    await saveKeyedChoice(f, unitId);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(result.rows).toMatchObject([{ unitId, state: "committed", grade: { finalMarks: 1, route: { providerId: null } } }]);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    expect(f.requests).toHaveLength(0);
  });
  it.each(["auto", "objective"] as const)("persists local correctness without a numeric score for %s", async mode => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, mode, { pinned: false, keyed: true, unallocated: true });
    await saveKeyedChoice(f, unitId);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(result.rows[0]).toMatchObject({ state: "committed", grade: { finalMarks: null, awardedMarks: null,
      effectiveMaximum: null, items: [], choiceResult: { selected: "B", correct: "B" } } });
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    expect(f.requests).toHaveLength(0);
  });

  it("rejects text and ink draft saves for an MCQ even with the current structure revision", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f, "objective");
    const address = { ...ids, unitId };
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const before = await voice.draftGet(peer, address);
    const request = { ...address, expectedRevision: before.revision, structureRevision: before.structureRevision };
    await expect(voice.draftSave(peer, { ...request, text: "typed", ink: [] })).rejects.toMatchObject({ code: E.ANSWER_STALE });
    await expect(voice.draftSave(peer, { ...request, text: "", ink: [{
      fragment: answerSheetFragment(unitId), color: "#111111", points: [{ x: 0.2, y: 0.3 }],
    }] })).rejects.toMatchObject({ code: E.ANSWER_STALE });
    expect(await voice.draftGet(peer, address)).toEqual(before);
  });
  it("notifies on an unkeyed MCQ GradeFault during batch grading only", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f, "objective");
    const [choice] = await f.service().readUnits(ids.subjectId, ids.sessionId);
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    await voice.saveChoice({ identity: {}, live: () => true, send: vi.fn() },
      { ...ids, unitId, choice: "B", structureRevision: choice!.structureRevision!, expectedRevision: 0, submissionId: "mcq-save" });
    f.notify.mockClear();
    expect((await f.grading().state(ids.runId)).rows[0]?.code).toBe(E.GRADE_REVIEW);
    expect(f.notify).not.toHaveBeenCalled();
    const result = await f.grading().start(ids.runId);
    expect(result.rows).toMatchObject([{ unitId, grade: null, code: E.GRADE_REVIEW }]);
    expect(choice!.printedUnitId).toBe("1");
    expect(f.notify).toHaveBeenCalledExactlyOnceWith("Grading incomplete: 1",
      "Your answer is saved. No unique, verified answer key for this question. Open “View / fix answer scheme” to check the key.", "warning");
    expect(f.requests).toHaveLength(0);
  });
  it.each([undefined, null, "   "])("uses a generic title for a missing printed label (%j)", label => {
    expect(gradingNoticeTitle(label)).toBe("Grading incomplete");
    expect(gradingNoticeTitle("  4  ")).toBe("Grading incomplete: 4");
    expect(gradingReviewNotice()).not.toMatch(/grader|check the key/i);
  });

  it("reports a stale MCQ selection without sending the student to repair a verified key", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f, "objective", { keyed: true });
    const [choice] = await f.service().readUnits(ids.subjectId, ids.sessionId);
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    await voice.saveChoice({ identity: {}, live: () => true, send: vi.fn() },
      { ...ids, unitId, choice: "B", structureRevision: choice!.structureRevision!, expectedRevision: 0, submissionId: "mcq-stale" });
    await f.harness.commit(async tx => {
      const address = { ...ids, unitId };
      const doc = await tx.doc(AnswerDoc, answerKey(address), address);
      if (!doc.current) throw new Error("Missing fixture answer");
      doc.current = { ...doc.current, choiceRevision: "stale-fixture-revision" };
    }, ctx);
    f.notify.mockClear();
    expect((await f.grading().start(ids.runId)).rows[0]?.grade).toBeNull();
    expect(f.notify).toHaveBeenCalledExactlyOnceWith("Grading incomplete: 1",
      "Your answer is saved. Check your selection against the current question.", "warning");
    expect(f.requests).toHaveLength(0);
  });
});
