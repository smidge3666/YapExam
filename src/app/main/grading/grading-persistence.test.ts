import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { GradeDoc, gradeKey } from "./grade-task.js";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { answer, flatReply, ids, png, durableSetup } from "../test-support/grading-fixture.js";

describe("Saved grades and concurrent edits", () => {
  it("passes committed scheme page context through the durable service and invalidates grades when it changes", async () => {
    const f=await durableSetup();
    const setContext=(text:string)=>f.harness.commit(async tx=>{
      const s=await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01");
      s.transcript=text;
    },ctx);
    await setContext("General marking note: allow equivalent expressions.");
    const first=(await f.grading().startUnit(ids.runId,"1(a)",1)).rows[0]!;
    expect(first.state).toBe("committed");
    expect(JSON.stringify(f.requests[0])).toContain("General marking note: allow equivalent expressions.");
    await setContext("General marking note: require units.");
    expect((await f.grading().state(ids.runId)).rows[0]).toMatchObject({state:"ungraded",grade:null});
    const second=(await f.grading().startUnit(ids.runId,"1(a)",1)).rows[0]!;
    expect(second.state).toBe("committed");
    expect(second.grade!.gradingInputDigest).not.toBe(first.grade!.gradingInputDigest);
    expect(JSON.stringify(f.requests[1])).toContain("General marking note: require units.");
  });
  it("reads restored answers and grades immediately while a passive Practice lookup is still pending", async () => {
    const f = await durableSetup();
    const service = f.service();
    const address = { ...ids, unitId: "1(a)" };
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const initialGrade = await f.grading().start(ids.runId);
    const initialAnswer = await service.voice(ids.subjectId, ids.sessionId).get(peer, address);
    const path = join(f.dir, "scheme.pdf");
    const original = await readFile(path);
    const replace = (bytes: string | Buffer) => service.withLifecycle(ids.subjectId, ids.sessionId, () =>
      service.withIdlePdfMutation(ids.subjectId, ids.sessionId, () => writeFile(path, bytes)));
    await replace("%PDF-1.4 changed scheme");
    expect(await service.state(ids.subjectId, ids.sessionId)).toMatchObject({ status: "stale", stale: true });
    await expect(service.voice(ids.subjectId, ids.sessionId).get(peer, address)).rejects.toMatchObject({ code: E.ANSWER_STALE });
    await expect(f.grading().state(ids.runId)).rejects.toMatchObject({ code: E.GRADE_STALE });
    await replace(original);
    service.beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    expect(await service.state(ids.subjectId, ids.sessionId)).toMatchObject({ status: "complete", stale: false });
    let entered!: () => void, release!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const finish = new Promise<void>(resolve => { release = resolve; });
    const lookup = service.withPracticeLocator(address, 9, async identity => {
      entered(); await finish; return identity;
    });
    try {
      await ready;
      expect(await service.voice(ids.subjectId, ids.sessionId).get(peer, address)).toEqual(initialAnswer);
      expect(await f.grading().state(ids.runId)).toEqual(initialGrade);
      expect(f.requests).toHaveLength(2);
    } finally { release(); await lookup; }
  });

  it("clears only the selected grade, persists the tombstone, and grades it again only on explicit Resume", async () => {
    const f = await durableSetup();
    const before = await f.grading().start(ids.runId);
    const row = before.rows[0]!;
    const grade = row.grade!;
    const key = { runId: ids.runId, unitId: row.unitId, answerRevision: row.revision, gradingInputDigest: grade.gradingInputDigest };
    const savedAnswer = await f.harness.snapshot(AnswerDoc, answerKey(key), ctx);
    const clear = () => f.grading().clear(ids.runId, row.unitId, row.revision, grade.gradingInputDigest, grade.committedAt);
    const clearing = clear();
    expect(f.grading().busy).toBe(true);
    expect(() => f.grading().start(ids.runId)).toThrow(E.GRADE_BUSY);
    expect(clear).toThrow(E.GRADE_BUSY);
    const expected = { running: false, rows: [{ unitId: row.unitId, revision: row.revision, state: "ungraded", grade: null, code: null }, before.rows[1]] };
    expect(await clearing).toEqual(expected);
    expect(f.grading().busy).toBe(false);
    expect(await f.harness.snapshot(GradeDoc, gradeKey(key), ctx)).toMatchObject({ state: "ungraded", attempt: null, grade: null, code: null });
    expect(await f.harness.snapshot(AnswerDoc, answerKey(key), ctx)).toEqual(savedAnswer);
    expect(f.requests).toHaveLength(2);
    await f.reopen();
    const reopened = await f.service().harnessForTest(ids.subjectId, ids.sessionId);
    expect((await reopened.inspect(ctx)).scheduling).toBe("paused");
    expect(await reopened.snapshot(AnswerDoc, answerKey(key), ctx)).toEqual(savedAnswer);
    expect(await f.grading().state(ids.runId)).toEqual(expected);
    await expect(clear()).rejects.toMatchObject({ code: E.GRADE_STALE });
    expect(f.requests).toHaveLength(2);
    const resumed = await f.grading().start(ids.runId);
    expect(resumed.rows[0]).toMatchObject({ unitId: row.unitId, revision: row.revision, state: "committed", grade: { gradingInputDigest: grade.gradingInputDigest } });
    expect(resumed.rows[1]).toEqual(before.rows[1]);
    expect(f.requests).toHaveLength(3);
    await expect(clear()).rejects.toMatchObject({ code: E.GRADE_STALE });
    expect(await f.grading().state(ids.runId)).toEqual(resumed);
  });
  it("rejects stale clear guards and a clear during live grading without changing a grade", async () => {
    const f = await durableSetup();
    const row = (await f.grading().startUnit(ids.runId, "1(a)", 1)).rows[0]!;
    const grade = row.grade!;
    const clear = (revision = row.revision, digest = grade.gradingInputDigest, committedAt = grade.committedAt) =>
      f.grading().clear(ids.runId, row.unitId, revision, digest, committedAt);
    await expect(clear(row.revision + 1)).rejects.toMatchObject({ code: E.GRADE_STALE });
    await expect(clear(row.revision, "0".repeat(64))).rejects.toMatchObject({ code: E.GRADE_STALE });
    await expect(clear(row.revision, grade.gradingInputDigest, grade.committedAt + 1)).rejects.toMatchObject({ code: E.GRADE_STALE });
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(row);
    const release = f.hold(1);
    const started = f.grading().startUnit(ids.runId, "1(b)", 1);
    try {
      await vi.waitFor(() => expect(f.requests).toHaveLength(2));
      expect(() => clear()).toThrow(E.GRADE_BUSY);
    } finally { release(); }
    expect((await started).rows[0]).toEqual(row);
    expect(f.requests).toHaveLength(2);
  });
  it("does not admit an answer write between read-only startup snapshots", async () => {
    const f = await durableSetup();
    const next = { ...ids, unitId:"1(b)" };
    const answers = f.service().voice(ids.subjectId,ids.sessionId);
    const peer = { identity:{}, live:() => true, send:vi.fn() };
    const text = "Late answer during target capture";
    const review = await answers.review(peer,{ ...next, draftId:null, text });
    const harness = f.harness as unknown as { snapshot(...args: unknown[]): Promise<unknown> };
    const snapshot = harness.snapshot.bind(harness);
    let entered!: () => void, release!: () => void;
    const captureEntered = new Promise<void>(r => { entered = r; });
    const gate = new Promise<void>(r => { release = r; });
    let held = false;
    const spy = vi.spyOn(harness,"snapshot").mockImplementation(async (...args) => {
      if (!held && args[0] === AnswerDoc && args[1] === answerKey(next)) {
        held = true;
        entered();
        await gate;
      }
      return snapshot(...args);
    });
    const wiring = (answers as unknown as {deps:{gradingCapture(): Promise<unknown> | undefined}}).deps;
    const writeGate = vi.spyOn(wiring,"gradingCapture");
    const grading = f.grading().start(ids.runId);
    let write: ReturnType<typeof answers.send> | undefined;
    try {
      await Promise.race([captureEntered,grading.then(() => { throw Error("capture skipped"); })]);
      write = answers.send(peer,{ ...next, draftId:review.draftId, submissionId:"capture-edit",
        expectedRevision:1, reviewId:review.reviewId, finalText:text, formatId:null, proceedWrong:false });
      await vi.waitFor(() => expect(writeGate).toHaveReturnedWith(expect.any(Promise)));
      expect((await f.harness.snapshot(AnswerDoc,answerKey(next),ctx))?.current?.revision).toBe(1);
    } finally {
      release();
      spy.mockRestore();
      writeGate.mockRestore();
    }
    await expect(write).resolves.toMatchObject({revision:2});
    const outcome = await grading;
    expect(outcome.rows.find(row => row.unitId === next.unitId)).toMatchObject({revision:2,state:"ungraded",grade:null});
    expect(f.requests.every(request => !JSON.stringify(request).includes(text))).toBe(true);
  });
  it.each([true, false])("excludes a save during grading preflight (already submitted: %s)", async alreadySubmitted => {
    const f = await durableSetup();
    const grading = f.grading();
    const next = { ...ids, unitId: "1(b)" };
    if (!alreadySubmitted) {
      await f.harness.commit(async tx => {
        (await tx.doc(AnswerDoc, answerKey(next), next)).current = null;
      }, ctx);
    }
    const deps = (grading as unknown as { deps: { stale(): Promise<boolean> } }).deps;
    const stale = deps.stale.bind(deps);
    let entered!: () => void, release!: () => void;
    const preflight = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const holdPreflight = vi.spyOn(deps, "stale").mockImplementationOnce(async () => {
      entered();
      await gate;
      return stale();
    });
    const pending = grading.start(ids.runId);
    const expectedRevision = alreadySubmitted ? 1 : 0;
    const text = "Synthetic late revision after batch start";
    try {
      await preflight;
      expect(grading.busy).toBe(true);
      const peer = { identity: {}, live: () => true, send: vi.fn() };
      const answers = f.service().voice(ids.subjectId, ids.sessionId);
      const review = await answers.review(peer, { ...next, draftId: null, text });
      await expect(answers.send(peer, { ...next, draftId: review.draftId, submissionId: "preflight-edit",
        expectedRevision, reviewId: review.reviewId, finalText: text, formatId: null, proceedWrong: false }))
        .resolves.toMatchObject({ revision: expectedRevision + 1 });
    } finally {
      release();
      holdPreflight.mockRestore();
    }
    const outcome = await pending;
    expect(f.requests).toHaveLength(1);
    expect(JSON.stringify(f.requests[0])).not.toContain(text);
    expect(outcome.rows[0]).toMatchObject({ unitId: "1(a)", state: "committed" });
    expect(outcome.rows[1]).toMatchObject({ unitId: next.unitId, revision: expectedRevision + 1, state: "ungraded", grade: null });
  });

  it("keeps queued text and ink saves separate from the active batch’s submitted revisions", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const pending = f.grading().start(ids.runId);
    const current = f.service();
    const answers = current.voice(ids.subjectId, ids.sessionId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const next = { ...ids, unitId: "1(b)" };
    try {
      await vi.waitFor(() => expect(f.requests).toHaveLength(1));
      expect(() => f.grading().start(ids.runId, next.unitId)).toThrow(E.GRADE_BUSY);
      await expect(current.withIdlePdfMutation(ids.subjectId, ids.sessionId, async () => {})).rejects.toThrow(/PDF cannot be removed/);
      const reviewed = await answers.review(peer, { ...next, draftId: null, text: "Synthetic local edit" });
      await expect(answers.send(peer, { ...next, draftId: reviewed.draftId, submissionId: "edit-during-grade",
        expectedRevision: 1, reviewId: reviewed.reviewId, finalText: "Synthetic local edit", formatId: null, proceedWrong: false }))
        .resolves.toMatchObject({ revision: 2 });
      await expect(answers.saveHandwriting(peer, { ...next, submissionId: "ink-during-grade", expectedRevision: 2,
        pngBytes: Uint8Array.from(png).buffer })).resolves.toMatchObject({ revision: 3 });
      expect((await answers.get(peer, next)).answer).toMatchObject({ revision: 3, inputBasis: "handwriting" });
    } finally { release(); }
    const outcome = await pending;
    expect(outcome.rows[0]).toMatchObject({ unitId: "1(a)", revision: 1, state: "committed" });
    expect(outcome.rows[1]).toMatchObject({ unitId: "1(b)", revision: 3, inputBasis: "handwriting", state: "ungraded", grade: null });
    expect(f.requests).toHaveLength(1);
  });

  it("does not commit a grader response for a replaced in-flight revision and continues the batch", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const pending = f.grading().start(ids.runId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const first = { ...ids, unitId: "1(a)" };
    try {
      await vi.waitFor(() => expect(f.requests).toHaveLength(1));
      await expect(f.service().voice(ids.subjectId, ids.sessionId).saveHandwriting(peer, { ...first,
        submissionId: "replace-in-flight", expectedRevision: 1, pngBytes: Uint8Array.from(png).buffer }))
        .resolves.toMatchObject({ revision: 2 });
    } finally { release(); }
    const outcome = await pending;
    expect(outcome.rows[0]).toMatchObject({ unitId: "1(a)", revision: 2, state: "ungraded", grade: null });
    expect(outcome.rows[1]).toMatchObject({ unitId: "1(b)", revision: 1, state: "committed" });
    expect(f.requests).toHaveLength(2);
    expect(f.notify).not.toHaveBeenCalled();
  });

  it("refuses an instant MCQ grade on a written answer before provider work", async () => {
    const f = await durableSetup();
    await expect(f.grading().startUnit(ids.runId, "1(a)", 1, true)).rejects.toMatchObject({ code: E.GRADE_STALE });
    expect(f.requests).toHaveLength(0);
  });
  it("starts only the requested answer revision and does not implicitly retry failed grading", async () => {
    const f = await durableSetup();
    await expect(f.grading().startUnit(ids.runId, "1(a)", 2)).rejects.toMatchObject({ code: E.GRADE_STALE });
    expect(f.requests).toHaveLength(0);
    const state = await f.grading().startUnit(ids.runId, "1(a)", 1);
    expect(state.rows.map(r => [r.unitId, r.state])).toEqual([["1(a)", "committed"], ["1(b)", "ungraded"]]);
    expect(f.requests).toHaveLength(1);
    await f.grading().startUnit(ids.runId, "1(a)", 1);
    expect(f.requests).toHaveLength(1);
    f.setRaw("malformed");
    await f.grading().startUnit(ids.runId, "1(b)", 1);
    expect(f.requests).toHaveLength(2);
    await f.grading().startUnit(ids.runId, "1(b)", 1);
    expect(f.requests).toHaveLength(2);
    f.setRaw(JSON.stringify(flatReply()));
    await expect(f.grading().start(ids.runId, "1(b)", 2, true)).rejects.toMatchObject({code:E.GRADE_STALE});
    expect(f.requests).toHaveLength(2);
    expect((await f.grading().start(ids.runId, "1(b)", 1, true)).rows[1]).toMatchObject({state:"committed",revision:1});
    expect(f.requests).toHaveLength(3);
  });
});
