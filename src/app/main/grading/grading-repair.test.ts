import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { AnalysisManifestDoc, PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { AnalyzePageTask, initialPage } from "../analysis/page-task.js";
import { saveScheme } from "../analysis/manual-scheme.js";
import { visionPage } from "../test-support/vision-page.js";
import type { ManualQuestion } from "@shared/analysis.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { unit, answer, flatReply, ids, png, durableSetup } from "../test-support/grading-fixture.js";

describe("Grade eligibility after repair or stopped analysis", () => {
  it("removes a question from grading and answer reads without deleting saved evidence or unrelated grades", async () => {
    const f = await durableSetup();
    const before = await f.grading().start(ids.runId);
    const address = { ...ids, unitId: "1(b)" };
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const beforeAnswer = await f.harness.snapshot(AnswerDoc, answerKey(address), ctx);
    const beforePage = await f.service().readPage(ids.subjectId, ids.sessionId, "q:01");
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    await expect(f.service().removeUnit(address, 10)).rejects.toMatchObject({code:E.INVALID});
    await expect(f.service().removeUnit({...address,runId:"wrong-run"}, 9)).rejects.toMatchObject({code:E.INVALID});
    await f.service().removeUnit(address, 9);
    expect(await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId)).toBeNull();
    expect(await f.service().readPage(ids.subjectId, ids.sessionId, "q:01")).toEqual(beforePage);
    expect(await f.harness.snapshot(AnswerDoc, answerKey(address), ctx)).toEqual(beforeAnswer);
    expect((await f.grading().state(ids.runId)).rows).toEqual([before.rows[0]]);
    expect(await f.service().voice(ids.subjectId, ids.sessionId).list(peer, ids)).toEqual([{unitId:"1(a)",revision:1}]);
    await expect(f.service().voice(ids.subjectId, ids.sessionId).get(peer, address)).rejects.toMatchObject({code:E.ANSWER_STALE});
    await expect(f.grading().start(ids.runId, address.unitId)).rejects.toBeDefined();
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual([before.rows[0]]);
    expect(await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId)).toBeNull();
    expect(f.requests).toHaveLength(2);
  });
  it("keeps saved answers separate on both sides of a printed-label collision after reopening", async () => {
    const f = await durableSetup();
    const addresses = ["7(b)", "7(b)@16.2"];
    await f.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.pageKeys = ["q:16","s:01"];
      const q = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:16"),"q:16");
      const s = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01");
      s.units[0]!.unitId = "7(b)";
      Object.assign(q,initialPage({ runId:ids.runId,pageNumber:16,pageKey:"q:16",slot:"question" },1),
        visionPage("question",{unitId:"7(b)",questionText:"(b)(ii) Complete the table."}), {status:"committed"});
      q.units.push({...q.units[0]!,questionText:"(b) Predict the response.",identityEvidence:"new_occurrence"});
      for (const unitId of addresses) {
        const seed = { runId: ids.runId, unitId };
        const cell = await tx.doc(AnswerDoc,answerKey(seed),seed);
        cell.current = { ...answer(), ...seed, finalText:"Saved for "+unitId };
      }
    },ctx);
    await f.reopen();
    const rows = (await f.grading().start(ids.runId)).rows;
    expect(rows.map(r=>[r.unitId,r.code,r.grade])).toEqual(addresses.map(id=>[id,E.GRADE_IDENTITY,null]));
    expect(f.requests).toHaveLength(0);
  });
  it("admits no task for a maximum conflict or incomplete transcription", async () => {
    const f = await durableSetup();
    await f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01");
      const s = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01");
      q.units[0]!.questionMarks=3;
      s.units[1]!.schemeText="[UNREADABLE]";
    },ctx);
    const rows=(await f.grading().start(ids.runId)).rows;
    expect(rows.map(r=>[r.state,r.code,r.grade])).toEqual([["ungraded",E.GRADE_MAXIMUM,null],["ungraded",E.GRADE_RUBRIC,null]]);
    expect(f.requests).toHaveLength(0);
  });
  it("preserves a committed grade when a maximum conflict temporarily hides it", async () => {
    const f=await durableSetup();
    const saved=(await f.grading().startUnit(ids.runId,"1(a)",1)).rows[0]!;
    const setMarks=(marks:number)=>f.harness.commit(async tx=>{(await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01")).units[0]!.questionMarks=marks;},ctx);
    await setMarks(3);
    expect((await f.grading().state(ids.runId)).rows[0]).toMatchObject({state:"ungraded",code:E.GRADE_MAXIMUM,grade:null});
    await setMarks(1);
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(saved);
    expect(f.requests).toHaveLength(1);
  });
  it("masks older exact digests for the cleared revision until an explicit new grade", async () => {
    const f = await durableSetup();
    const shadow = join(f.paths.userData, "agents/grader.md");
    await mkdir(join(shadow, ".."), { recursive: true });
    await writeFile(shadow, "first prompt");
    const old = (await f.grading().startUnit(ids.runId, "1(a)", 1)).rows[0]!;
    await writeFile(shadow, "second prompt");
    const current = (await f.grading().startUnit(ids.runId, "1(a)", 1)).rows[0]!;
    expect(current.grade!.gradingInputDigest).not.toBe(old.grade!.gradingInputDigest);
    await f.grading().clear(ids.runId, current.unitId, current.revision, current.grade!.gradingInputDigest, current.grade!.committedAt);
    await writeFile(shadow, "first prompt");
    await f.reopen();
    const ungraded = { unitId: old.unitId, revision: old.revision, state: "ungraded", grade: null, code: null };
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(ungraded);
    const harness = await f.service().harnessForTest(ids.subjectId, ids.sessionId);
    const setMarks = (marks: number) => harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      q.units[0]!.questionMarks = marks;
    }, ctx);
    await setMarks(3);
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual({ ...ungraded, code: E.GRADE_MAXIMUM });
    expect(f.requests).toHaveLength(2);
    await setMarks(1);
    const fresh = (await f.grading().startUnit(ids.runId, old.unitId, old.revision)).rows[0]!;
    expect(fresh.state).toBe("committed");
    expect(fresh.grade!.gradingInputDigest).toBe(old.grade!.gradingInputDigest);
    expect(fresh.grade!.committedAt).toBeGreaterThan(current.grade!.committedAt);
    await setMarks(3);
    expect((await f.grading().state(ids.runId)).rows[0]).toMatchObject({state:"ungraded",code:E.GRADE_MAXIMUM,grade:null});
    await setMarks(1);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(fresh);
    expect(f.requests).toHaveLength(3);
  });
  it("persists explicit needs_review without grade and requires explicit Retry", async () => {
    const f=await durableSetup();
    f.setRaw(JSON.stringify({status:"needs_review",reason:"PRIVATE_REVIEW_REASON"}));
    const result=await f.grading().startUnit(ids.runId,"1(a)",1);
    expect(result.rows[0]).toMatchObject({state:"failed",code:E.GRADE_REVIEW,grade:null,reviewReason:"PRIVATE_REVIEW_REASON"});
    expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^Grading incomplete/),
      "Your answer is saved. The marking scheme and answer need review before marks can be awarded.", "warning");
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows[0]).toMatchObject({state:"failed",code:E.GRADE_REVIEW,grade:null,reviewReason:"PRIVATE_REVIEW_REASON"});
    expect(f.requests).toHaveLength(1);
    f.setRaw(JSON.stringify(flatReply()));
    expect((await f.grading().start(ids.runId,"1(a)")).rows[0]).toMatchObject({state:"committed",grade:{finalMarks:1}});
    expect(f.requests).toHaveLength(2);
  });
  it("manual scheme preview is reversible, durable and invalidates only the affected grade", async () => {
    const f = await durableSetup();
    const before = await f.grading().start(ids.runId);
    const address = { ...ids, unitId: "1(b)" };
    const content = { schemeText: unit().rubric!.schemeText, schemeMaxMarks: 1 };
    const piece = { pageNumber: 1, box: [0, 0, 1, 1] as [number,number,number,number], bytes: Uint8Array.from(png).buffer, pixelWidth: 1, pixelHeight: 1 };
    const request = { ...address, pieces: [piece] };
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    const call = vi.fn(async () => JSON.stringify({ unitId: address.unitId, ...content, requiresVisualGrading:false }));
    await expect(f.service().readSchemeRepair(request, 10, call)).rejects.toMatchObject({code:E.INVALID});
    expect(call).not.toHaveBeenCalled();
    await expect(f.service().readSchemeRepair({...request, pieces:[{...piece,pageNumber:2}]}, 9, call)).rejects.toMatchObject({code:E.INVALID});
    expect(call).not.toHaveBeenCalled();
    const preview = await f.service().readSchemeRepair(request, 9, call);
    expect(call).toHaveBeenCalledTimes(1);
    expect(await f.grading().state(ids.runId)).toEqual(before);
    const edited = { ...preview.content, schemeText: "[UNREADABLE]", schemeMaxMarks: 1 };
    await f.service().changeSchemeRepair({...address, previewId:preview.previewId, content:edited}, 9, false);
    const after = await f.grading().state(ids.runId);
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(after.rows[1]).toMatchObject({state:"ungraded",revision:1,grade:null});
    expect(f.requests).toHaveLength(2);
    await f.reopen();
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    expect(await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId)).toMatchObject({marks:{schemeMaximum:1},manualScheme:{regions:[{pageNumber:1,box:[0,0,1,1]}],content:edited}});
    expect(await f.grading().state(ids.runId)).toEqual(after);
    expect(after.rows[1]?.code).toBe(E.GRADE_RUBRIC);
    const blocked = await f.grading().start(ids.runId);
    expect(blocked.rows[1]?.grade).toBeNull();
    expect(f.requests).toHaveLength(2);
    const repaired = { ...edited, schemeText: "P1: corrected explanation [1]" };
    const fresh = await f.service().readSchemeRepair(request, 9, async () => JSON.stringify({ unitId: address.unitId, ...repaired, requiresVisualGrading:false }));
    await f.service().changeSchemeRepair({...address, previewId:fresh.previewId, content:fresh.content}, 9, false);
    f.setRaw(JSON.stringify(flatReply()));
    const regraded = await f.grading().start(ids.runId);
    expect(regraded.rows[1]?.grade?.finalMarks).toBe(1);
    expect(regraded.rows[0]).toEqual(before.rows[0]);
    expect(f.requests).toHaveLength(3);
    await expect(f.service().readSchemeRepair(request, 9, async () => JSON.stringify({unitId:"1(a)",...content}))).rejects.toMatchObject({code:E.INVALID});
    expect(await f.grading().state(ids.runId)).toEqual(regraded);
    await f.service().changeSchemeRepair(address, 9, true);
    expect(await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId)).toMatchObject({marks:{schemeMaximum:1},schemePages:[1]});
    expect((await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId))?.manualScheme).toBeUndefined();
    expect(await f.grading().state(ids.runId)).toEqual(before);
    expect(f.requests).toHaveLength(3);
  });
  it("invalidates manual question grades on every repair and restore without changing the saved answer or neighboring grade", async () => {
    const f = await durableSetup();
    const before = await f.grading().start(ids.runId);
    const unitId = "1(a)";
    const address = {runId:ids.runId,unitId};
    const saved = await f.harness.snapshot(AnswerDoc,answerKey(address),ctx);
    const q = await f.harness.snapshot(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),ctx);
    const part = q!.units[0]!;
    const correction: ManualQuestion = {revision:"repair-1",unitId,originalUnitId:unitId,
      content:{printedUnitId:unitId,questionText:part.questionText!,questionMarks:part.questionMarks},
      regions:[{pageNumber:1,box:part.box!}],stimulusRegions:[],contextComplete:true,requiresVisualGrading:false};
    const change = (revision: string, repair: ManualQuestion | null) => f.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.questionRepairs = {[unitId]:{runId:ids.runId,questionSha256:manifest.questionSha256!,schemeSha256:manifest.schemeSha256,revision,correction:repair}};
    },ctx);
    await change(correction.revision,correction);
    const after = await f.grading().state(ids.runId);
    expect(after.rows[0]).toMatchObject({unitId,state:"ungraded",grade:null});
    expect(after.rows[1]).toEqual(before.rows[1]);
    expect(f.requests).toHaveLength(2);
    const repaired = (await f.grading().startUnit(ids.runId,unitId,1)).rows[0]!;
    expect(repaired.state).toBe("committed");
    expect(repaired.grade!.gradingInputDigest).not.toBe(before.rows[0]!.grade!.gradingInputDigest);
    await change("repair-2",{...correction,revision:"repair-2",regions:[{pageNumber:1,box:[.1,.1,.3,.3]}]});
    expect((await f.grading().state(ids.runId)).rows[0]).toMatchObject({unitId,state:"ungraded",grade:null});
    await change("restored",null);
    expect(await f.harness.snapshot(AnswerDoc,answerKey(address),ctx)).toEqual(saved);
    await f.reopen();
    const restored = await f.grading().state(ids.runId);
    expect(restored.rows[0]).toMatchObject({unitId,state:"ungraded",grade:null});
    expect(restored.rows[1]).toEqual(before.rows[1]);
    expect(f.requests).toHaveLength(3);
  });
  it.each(["running", "stopping"] as const)("blocks Grade and Retry when the analysis is %s", async status => {
    const f = await durableSetup();
    await f.harness.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = status; }, ctx);
    await expect(f.grading().start(ids.runId)).rejects.toBeDefined();
    await expect(f.grading().start(ids.runId, "1(a)")).rejects.toBeDefined();
    expect(f.requests).toHaveLength(0);
    expect((await f.harness.inspect(ctx)).scheduling).toBe("paused");
    expect((await f.harness.inspect(ctx)).tasks).toHaveLength(0);
  });
  it("grades saved answers on a stopped run when both selected slots are fully committed", async () => {
    const f = await durableSetup();
    await f.harness.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = "stopped"; }, ctx);
    expect((await f.grading().start(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "committed"]);
    expect(f.requests).toHaveLength(2);
  });
  it("grades only the family closed by a later distinct root, and drops stale grades when the evidence changes", async () => {
    const f = await durableSetup();
    await f.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.status = "stopped";
      manifest.pageKeys = ["q:01", "q:02", "s:01", "s:02"];
      for (const key of ["q:01", "s:01"]) {
        const page = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId,key), key);
        page.units.push({ ...page.units[0]!, unitId: "2(a)" });
      }
      const address = { runId: ids.runId, unitId: "2(a)" };
      (await tx.doc(AnswerDoc, answerKey(address), address)).current = { ...answer(), ...address };
    }, ctx);
    expect((await f.grading().state(ids.runId)).rows.map(r => [r.unitId,r.code])).toEqual([
      ["1(a)",null], ["1(b)",null], ["2(a)",E.GRADE_UNCONFIRMED]
    ]);
    const marked = await f.grading().start(ids.runId);
    expect(marked.rows.map(r => [r.unitId,r.state])).toEqual([
      ["1(a)","committed"], ["1(b)","committed"], ["2(a)","ungraded"]
    ]);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId, "2(a)");
    expect(f.requests).toHaveLength(2);
    await f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01");
      q.units[0]!.questionText = "Explain the changed question.";
    }, ctx);
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["ungraded","committed","ungraded"]);
    expect(f.requests).toHaveLength(2);
  });
  it.each([false,true])("requires contiguous closure in each slot; manual correction=%s", async manual => {
    const f = await durableSetup();
    await f.harness.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.status = "stopped";
      m.pageKeys = ["q:01","q:02","s:01","s:02","s:03","s:04"];
      const q = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01");
      q.units.push({ ...q.units[0]!, unitId: "2(a)" });
      const s = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:01"),"s:01");
      const later = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"s:03"),"s:03");
      Object.assign(later, { ...s, pageKey: "s:03", pageNumber: 3, units: [{ ...s.units[0]!, unitId:"2(a)" }] });
      if (manual) await saveScheme(tx, m, "1(a)", { schemeText: unit().rubric!.schemeText,schemeMaxMarks:1 }, [{pageNumber:1,box:[0,0,1,1]}],false,false);
    }, ctx);
    const result = await f.grading().start(ids.runId);
    expect(result.rows.map(r => [r.unitId,r.state,r.code])).toEqual([
      ["1(a)", manual ? "committed" : "ungraded", manual ? null : E.GRADE_UNCONFIRMED],
      ["1(b)","ungraded", E.GRADE_UNCONFIRMED],
    ]);
    expect(f.requests).toHaveLength(manual ? 1 : 0);
    // A correction cannot compensate for an unclosed question family.
    await f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc,pageDocKey(ids.runId,"q:01"),"q:01");
      q.units.pop();
    }, ctx);
    expect((await f.grading().state(ids.runId)).rows.every(r => r.code === E.GRADE_UNCONFIRMED && !r.grade)).toBe(true);
  });
  it("blocks stopped-run grading while a recoverable Vision task is pending", async () => {
    const f = await durableSetup();
    const conversationId = await f.service().conversationIdForTest(ids.subjectId,ids.sessionId);
    await f.harness.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.status = "stopped";
      m.pageKeys = ["q:01","q:02","s:01"];
      await tx.createTask(AnalyzePageTask, { runId:ids.runId,pageKey:"q:02",slot:"question",pageNumber:2 },
        { ownership:{kind:"conversation"}, conversationId });
    }, ctx);
    await expect(f.grading().state(ids.runId)).rejects.toMatchObject({code:E.GRADE_BUSY});
    await expect(f.grading().start(ids.runId)).rejects.toMatchObject({code:E.GRADE_BUSY});
    expect(f.requests).toHaveLength(0);
    expect((await f.harness.inspect(ctx)).scheduling).toBe("paused");
  });
  it.each([false, true])("keeps paused-task and stale error precedence for a stopped v4 run (stale: %s)", async stale => {
    const f = await durableSetup();
    const conversationId = await f.service().conversationIdForTest(ids.subjectId,ids.sessionId);
    await f.harness.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.status = "stopped";
      m.extractionVersion = 4;
      m.pageKeys = ["q:01","q:02","s:01"];
      await tx.createTask(AnalyzePageTask, { runId:ids.runId,pageKey:"q:02",slot:"question",pageNumber:2 },
        { ownership:{kind:"conversation"}, conversationId });
    }, ctx);
    const grading = f.grading();
    const deps = (grading as unknown as { deps: { stale(): Promise<boolean> } }).deps;
    vi.spyOn(deps,"stale").mockResolvedValueOnce(stale);
    await expect(grading.start(ids.runId)).rejects.toMatchObject({code:stale ? E.GRADE_STALE : E.GRADE_BUSY});
    expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(ids.runId,"q:02"),ctx)).toBeUndefined();
    expect(f.requests).toHaveLength(0);
  });
});
