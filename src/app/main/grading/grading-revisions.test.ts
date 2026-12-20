import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { GradeDoc, gradeKey } from "./grade-task.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { writeSchema } from "../schema-service.js";
import { prepareGrade, validateGrade } from "./grader.js";
import { schemaText, schema, unit, answer, item, flatReply, reply, ids, durableSetup } from "../test-support/grading-fixture.js";

describe("Revision checks, cancellation and resume", () => {
  it("joins duplicate Grade, commits each unit once, reopens paused and skips committed grades", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    const duplicate = f.grading().start(ids.runId);
    expect(duplicate).toBe(start);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    release();
    const result = await start;
    expect(result.rows.map(r => [r.state, r.grade?.finalMarks])).toEqual([["committed", 1], ["committed", 1]]);
    expect(f.requests).toHaveLength(2);
    for (const row of result.rows) {
      const i = { runId: ids.runId, unitId: row.unitId, answerRevision: row.revision, gradingInputDigest: row.grade!.gradingInputDigest };
      expect((await f.harness.snapshot(GradeDoc, gradeKey(i), ctx))?.grade).toMatchObject({ awardedMarks: 1, finalMarks: 1, route: { model: "override" } });
    }
    await f.reopen();
    expect((await (await f.service().harnessForTest(ids.subjectId, ids.sessionId)).inspect(ctx)).scheduling).toBe("paused");
    expect((await f.grading().state(ids.runId)).rows.every(r => r.state === "committed")).toBe(true);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
  });
  it("6a: revised Send and SQLite reopen read only the new revision and the sibling's saved grade", async () => {
    const f = await durableSetup();
    // Seed committed grades under the real keys computed by the read path, without dispatch.
    const prepared = vi.spyOn(f.call, "prepare");
    await f.grading().state(ids.runId);
    const rubric = prepareGrade(unit(), answer(), schema);
    const evidence = validateGrade(rubric, reply(rubric, ["LIGHT   ENERGY", "chlorophyll"]));
    await f.harness.commit(async tx => {
      for (const [i, [input]] of prepared.mock.calls.entries()) {
        const { digest } = await prepared.mock.results[i]!.value;
        const key = { runId: ids.runId, unitId: input.unit.unitId, answerRevision: input.answer.revision, gradingInputDigest: digest };
        const cell = await tx.doc(GradeDoc, gradeKey(key), key);
        cell.state = "committed";
        cell.grade = { ...evidence, gradingInputDigest: digest, route: { providerId: null, model: null, thinking: null }, committedAt: 1 };
      }
    }, ctx);
    prepared.mockRestore();
    const before = await f.grading().state(ids.runId);
    expect(before.rows.map(r => [r.revision, r.state])).toEqual([[1, "committed"], [1, "committed"]]);

    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const addr = { ...ids, unitId: "1(a)" }, finalText = "My revised wording";
    const review = await voice.review(peer, { ...addr, text: finalText, draftId: null });
    expect(await voice.send(peer, { ...addr, draftId: review.draftId, expectedRevision: 1, finalText,
      submissionId: "revised-send", reviewId: review.reviewId, formatId: null, proceedWrong: false })).toMatchObject({ revision: 2 });
    const expected = [{ unitId: addr.unitId, revision: 2, state: "ungraded", grade: null, code: null }, before.rows[1]];
    expect((await f.grading().state(ids.runId)).rows).toEqual(expected);
    await f.reopen();
    expect(await f.grading().state(ids.runId)).toEqual({ running: false, rows: expected });
    expect(f.requests).toHaveLength(0);
  });
  it("rejects a late result for an edited answer revision and preserves independent grades", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const addr = { ...ids, unitId: "1(a)" }, finalText = "LIGHT   ENERGY and chlorophyll edited";
    const review = await voice.review(peer, { ...addr, text: finalText, draftId: null });
    expect(await voice.send(peer, { ...addr, draftId: review.draftId, expectedRevision: 1,
      submissionId: "edit-during-grade", finalText, reviewId: review.reviewId, formatId: null, proceedWrong: false }))
      .toMatchObject({ revision: 2 });
    release();
    const rows = (await start).rows;
    expect(rows.map(r => [r.revision, r.state])).toEqual([[2, "ungraded"], [1, "committed"]]);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(3);
    expect((await f.grading().state(ids.runId)).rows[0]?.grade?.finalMarks).toBe(1);
  });
  it("rejects late results for changed scheme text even when the parent maximum and answer revision stay the same", async () => {
    const f = await durableSetup();
    const scopedSchemeText = "(i) P1: explanation; (ii) P2: detail";
    const writeSchemeText = async (schemeText: string) => f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      const s = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "s:01"), "s:01");
      q.units[0]!.questionScope = { parentMaxMarks: 1, children: [{ label: "(i)", maxMarks: 0 }, { label: "(ii)", maxMarks: 1 }], requirement: "required", instruction: "Answer all parts." };
      s.units[0]!.schemeText = schemeText;
    }, ctx);
    await writeSchemeText(scopedSchemeText);
    f.setRaw(JSON.stringify(flatReply([item("P1",1,"(ii)")])));
    const release = f.hold();
    const start = f.grading().start(ids.runId,"1(a)");
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    await writeSchemeText("(ii) P1: explanation; (i) P2: detail");
    release();
    const late = await start;
    expect(late.rows.map(r => [r.revision, r.state])).toEqual([[1, "ungraded"], [1, "ungraded"]]);
    expect(f.requests).toHaveLength(1);
    f.setRaw(JSON.stringify(flatReply([item("P1",1,"(ii)")])));
    const retried = await f.grading().start(ids.runId,"1(a)");
    expect(retried.rows[0]).toMatchObject({ state: "committed", grade: { finalMarks: 1, effectiveMaximum: 1, childSubtotals: [{ label: "(i)", marks: 0 }, { label: "(ii)", marks: 1 }] } });
    expect(retried.rows[1]).toEqual(late.rows[1]);
    expect(f.requests).toHaveLength(2);
  });
  it("blocks new grading after a schema edit, while retaining an existing pinned grade", async () => {
    const f = await durableSetup();
    await f.grading().startUnit(ids.runId, "1(a)", 1);
    const before = await f.grading().state(ids.runId);
    await writeSchema(f.paths, f.resourcesDir, "spm-science-en", schemaText + "\nChanged schema.");
    const stale = await f.grading().state(ids.runId);
    expect(stale.rows[0]).toEqual(before.rows[0]);
    expect(stale.rows[1]).toMatchObject({ state: "ungraded", grade: null, code: E.GRADE_SCHEMA });
    await expect(f.grading().startUnit(ids.runId, "1(b)", 1)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(1);
  });
  it("rejects an in-flight grade when the pinned schema changes", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const started = f.grading().startUnit(ids.runId, "1(a)", 1);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    await writeSchema(f.paths, f.resourcesDir, "spm-science-en", schemaText + "\nChanged while grading.");
    release();
    await started;
    expect((await f.grading().state(ids.runId)).rows[0]).toMatchObject({ state: "ungraded", grade: null, code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(1);
  });
  it("invalidates an in-flight grade when the prompt changes; old committed grades stay immutable", async () => {
    const f = await durableSetup();
    const initial = await f.grading().start(ids.runId);
    const old = initial.rows[0]!.grade!;
    const oldKey = gradeKey({ runId: ids.runId, unitId: "1(a)", answerRevision: 1, gradingInputDigest: old.gradingInputDigest });
    const shadow = join(f.paths.userData, "agents/grader.md");
    await mkdir(join(shadow, ".."), { recursive: true });
    await writeFile(shadow, "first new prompt");
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["ungraded", "ungraded"]);
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    await writeFile(shadow, "second new prompt");
    release();
    expect((await start).rows.map(r => r.state)).toEqual(["ungraded", "committed"]);
    expect((await f.harness.snapshot(GradeDoc, oldKey, ctx))?.grade).toEqual(old);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(5);
    expect((await f.grading().state(ids.runId)).rows.every(r => r.state === "committed")).toBe(true);
  });
  it("missing diagram is a failed ungraded unit; Continue does not silently retry it", async () => {
    const f = await durableSetup(true);
    f.service().setPageRequester(() => null);
    const result = await f.grading().start(ids.runId);
    expect(result.rows.map(r => [r.state, r.grade?.finalMarks, r.code])).toEqual([
      ["failed", undefined, E.GRADE_IMAGE], ["committed", 1, null],
    ]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(1);
  });
  it("Stop before admission prevents all outbound calls", async () => {
    const f = await durableSetup();
    const start = f.grading().start(ids.runId);
    f.grading().stop(ids.runId);
    expect((await start).rows.map(r => r.state)).toEqual(["ungraded", "ungraded"]);
    expect(f.requests).toHaveLength(0);
  });
  it("Stop permits the in-flight unit to settle, admits no next unit", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.grading().stop(ids.runId);
    release();
    expect((await start).rows.map(r => r.state)).toEqual(["committed", "ungraded"]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
  });
  it("close during dispatch cancels, reopens paused and requires explicit Retry", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const close = f.service().withDeparture(ids.subjectId, ids.sessionId, () => f.service().close(ids.subjectId, ids.sessionId));
    await close;
    await start;
    release();
    expect(f.service().isOpen(ids.subjectId, ids.sessionId)).toBe(false);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["uncertain", "ungraded"]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
    expect(f.notify.mock.calls.flat().join(" ")).toContain("may already have been charged");
    await f.grading().start(ids.runId, "1(a)");
    expect(f.requests).toHaveLength(3);
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "committed"]);
  });
});
