import { visionPage, visionReply } from "../test-support/vision-page.js";
import { describe, expect, it } from "vitest";
import { AnalysisManifestDoc, PageAnalysisDoc } from "./analysis-docs.js";
import { SessionAnalysisService } from "./session-analysis.js";
import { pageDocKey } from "./run-manifest.js";
import { ctx, SUBJECT, SESSION, setup, SUBJECT_TEST_TIMEOUT } from "../test-support/retry-fixture.js";

describe("main-owned failed-page batch", () => {
  it("repairs only the current manifest failures in both lanes and preserves the whole-run totals", async () => {
    let repairing = false;
    const f = await setup({ respond: (slot, page) => !repairing && (page === 1 || page === 3) ? "" :
      visionReply(visionPage(slot === "question" ? "question" : "scheme", { unitId: `${page}(a)` })) });
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: "batch" };
    try {
      await f.openForWork();
      const initial = await f.startRun({ runId: ids.runId, questionPages: [1,2,3], schemePages: [1,2,3], questionRange: "1-3", schemeRange: "1-3" });
      expect(initial).toMatchObject({ pagesTotal: 6, pagesDone: 6, pagesFailed: 4, modelCalls: 10 });
      const q2 = await f.service.readPage(SUBJECT, SESSION, "q:02");
      const s2 = await f.service.readPage(SUBJECT, SESSION, "s:02");
      repairing = true;
      const offset = f.calls.length;
      const batch = f.service.retryFailed(ids);
      await expect(f.service.retryPage({ ...ids, pageKey: "q:01" })).rejects.toThrow(/already in progress/);
      await expect(f.service.retryFailed(ids)).rejects.toThrow(/already in progress/);
      expect(await batch).toMatchObject({ runId: ids.runId, status: "complete", pagesTotal: 6, pagesDone: 6, pagesFailed: 0, modelCalls: 14 });
      expect(f.calls.slice(offset).sort()).toEqual(["question:1", "question:3", "scheme:1", "scheme:3"]);
      expect(await f.service.readPage(SUBJECT, SESSION, "q:02")).toEqual(q2);
      expect(await f.service.readPage(SUBJECT, SESSION, "s:02")).toEqual(s2);
      await expect(f.service.retryFailed(ids)).rejects.toThrow(/no failed pages/);
      expect(f.calls.length).toBe(offset+4);
    } finally { await f.close(); }
  });

  it("rejects an old run or stale selection before dispatch", async () => {
    const f = await setup();
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: "batch-current" };
    try {
      await f.openForWork();
      await f.startRun({ runId: ids.runId, questionPages: [1,2], questionRange: "1-2" });
      const offset = f.calls.length;
      await expect(f.service.retryFailed({ ...ids, runId: "batch-old" })).rejects.toThrow(/no longer current/);
      await f.service.setPageRanges(SUBJECT, SESSION, { question: null, scheme: null });
      await expect(f.service.retryFailed(ids)).rejects.toThrow(/selection changed/);
      expect(f.calls).toHaveLength(offset);
      expect(f.service.hasActiveAnalysis(SUBJECT, SESSION)).toBe(false);
    } finally { await f.close(); }
  });

  it("honors Stop before a retry claim or while the claim is in preflight", async () => {
    const f = await setup();
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: "batch-preflight-stop" };
    try {
      await f.openForWork();
      await f.startRun({ runId: ids.runId, questionPages: [1,2], questionRange: "1-2" });
      const offset = f.calls.length;
      const expected = { runId: ids.runId, status: "stopped", pagesTotal: 2, pagesDone: 2, pagesFailed: 2 };
      expect(await f.service.retryFailed({ ...ids, stopRequested: () => true })).toMatchObject(expected);
      const pending = f.service.retryFailed(ids);
      f.service.stop(SUBJECT, SESSION);
      expect(await pending).toMatchObject(expected);
      expect(f.calls).toHaveLength(offset);
      expect(f.service.hasActiveAnalysis(SUBJECT, SESSION)).toBe(false);
    } finally { await f.close(); }
  });

  it.each(["stop", "depart"] as const)("%s during a retry call prevents any later page or automatic retry", async (action) => {
    let repairing = false;
    let service: SessionAnalysisService;
    const f = await setup({ respond: (_slot, _page) => {
      if (repairing) service.stop(SUBJECT, SESSION);
      return "";
    } });
    service = f.service;
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: `batch-${action}` };
    try {
      await f.openForWork();
      const initial = await f.startRun({ runId: ids.runId, questionPages: [1,2,3], questionRange: "1-3" });
      expect(initial).toMatchObject({ pagesFailed: 3, modelCalls: 6 });
      repairing = true;
      const offset = f.calls.length;
      if (action === "depart") {
        // Departure while main is awaiting the first bitmap; hold the request rather than
        // providing the provider a reply. This cannot reach any model dispatch.
        let enter!: () => void;
        const entered = new Promise<void>(resolve => { enter = resolve; });
        service.setPageRequester(() => { enter(); return 1; });
        const pending = service.retryFailed(ids);
        await entered;
        await service.withDeparture(SUBJECT, SESSION, () => service.close(SUBJECT, SESSION));
        expect(await pending).toMatchObject({ runId: ids.runId, status: "stopped", pagesFailed: 3, modelCalls: 6 });
        expect(f.calls).toHaveLength(offset);
      } else {
        expect(await service.retryFailed(ids)).toMatchObject({ runId: ids.runId, status: "stopped", pagesFailed: 3, modelCalls: 7 });
        expect(f.calls.slice(offset)).toEqual(["question:1"]);
      }
    } finally { await f.close(); }
  });
});


it.each([
  { slot: "question", target: 2, selected: [1,2,3], range: "1-3", neighbors: [1,3] },
  { slot: "scheme", target: 2, selected: [1,2,3], range: "1-3", neighbors: [1,3] },
  { slot: "question", target: 1, selected: [1,3], range: "1,3", neighbors: [] },
  { slot: "scheme", target: 3, selected: [1,2,3], range: "1-3", neighbors: [2] },
] as const)("retries $slot physical page $target using only selected adjacent context", async ({ slot, target, selected, range, neighbors }) => {
  let repair = false;
  const f = await setup({ respond: (s, n) => s === slot && n === target && !repair ? "" :
    visionReply(visionPage(s === "question" ? "question" : "scheme", { unitId: `${n}(a)` })) });
  const prefix = slot === "question" ? "q" : "s";
  const key = (n: number) => `${prefix}:0${n}`;
  try {
    await f.openForWork();
    const runId = "context-repair";
    const questionPages = slot === "question" ? selected : [1,2,3];
    const schemePages = slot === "scheme" ? selected : [1,2,3];
    expect(await f.startRun({ runId, questionPages, schemePages,
      questionRange: slot === "question" ? range : "1-3", schemeRange: slot === "scheme" ? range : "1-3" })).toMatchObject({ pagesFailed: 1 });
    expect(f.repairContext.every(context => context === undefined)).toBe(true);
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    const otherKeys = [...questionPages.map(n => `q:0${n}`), ...schemePages.map(n => `s:0${n}`)].filter(k => k !== key(target));
    const previous = await Promise.all(otherKeys.map(k => harness.snapshot(PageAnalysisDoc, pageDocKey(runId,k),ctx)));
    expect(previous.every(p => p?.status === "committed")).toBe(true);
    const callCount = f.calls.length, bitmapCount = f.bitmapRequests.length;
    repair = true;
    expect(await f.service.retryPage({ subjectId: SUBJECT, sessionId: SESSION, pageKey: key(target), runId })).toMatchObject({ runId, status: "complete", pagesFailed: 0 });
    expect(f.calls.slice(callCount)).toEqual([`${slot}:${target}`]);
    expect(f.bitmapRequests.slice(bitmapCount)).toEqual([key(target), ...neighbors.map(key)]);
    expect(f.repairContext.at(-1)?.neighbors.map(n => [n.pageNumber, n.image?.mimeType])).toEqual(neighbors.map(n => [n,"image/png"]));
    expect(await Promise.all(otherKeys.map(k => harness.snapshot(PageAnalysisDoc,pageDocKey(runId,k),ctx)))).toEqual(previous);
    expect(await harness.snapshot(PageAnalysisDoc,pageDocKey(runId,key(target)),ctx)).toMatchObject({ status:"committed", units:[{unitId:`${target}(a)`}] });
  } finally { await f.close(); }
}, SUBJECT_TEST_TIMEOUT);

it("keeps the standalone Biology (b) and (c) with question 5", async () => {
  // Bundled Selangor Biologi K2 Set 1, physical pp. 9–11 (printed 10–12).
  // Replay the labels offline: (a) finishes on its page, then each sibling starts a page.
  const f = await setup({ respond: (_slot, n) => {
    const unitId = ["5(a)", "1", "(c)"][n - 1]!;
    const questionText = ["5. Diagram 5.1 … (a)", "(b) Diagram 5.2 …", "(c) Diagram 5.3 …"][n - 1]!;
    return visionReply({ ...visionPage("question", { unitId, questionText }), openUnitAtPageEnd: null });
  } });
  try {
    await f.openForWork();
    const runId = "biology-siblings";
    expect(await f.startRun({ runId, questionPages: [1, 2, 3], questionRange: "1-3" }))
      .toMatchObject({ pagesFailed: 0 });
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    for (const [i, unitId] of ["5(a)", "5(b)", "5(c)"].entries()) {
      const page = await harness.snapshot(PageAnalysisDoc, pageDocKey(runId, `q:0${i + 1}`), ctx);
      expect(page?.units.map(u => u.unitId)).toEqual([unitId]);
    }
  } finally { await f.close(); }
});

it("settles Stop, resumes only pending pages after reopen, and finalizes a repair in the same run", async () => {
  let repair = false;
  const f = await setup({ respond: (slot, page) => slot === "scheme" && page === 2 && !repair ? "" :
    visionReply({ ...visionPage(slot === "question" ? slot : "scheme", {
      isContinuation: page === 2,
      ...(slot === "question" && page === 2 ? { questionMarks: null } : {}),
    }), openUnitAtPageEnd: page === 2 ? null : "1(a)" }) });
  const input = { runId: "gate-3c-lifecycle", questionPages: [2, 1], schemePages: [2, 1], questionRange: "1-2", schemeRange: "1-2" };
  try {
    let stopOnce = true;
    f.service.setProgressSink((event) => {
      if (stopOnce && event.settledPage?.pageKey === "q:01") { stopOnce = false; f.service.stop(SUBJECT, SESSION); }
    });
    await f.openForWork();
    const stopped = await f.startRun(input);
    expect(stopped).toMatchObject({ status: "stopped" });
    expect(stopped.pagesDone).toBe(f.calls.length);
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1"]);
    const beforeReopen = [...f.calls];
    await f.service.close(SUBJECT, SESSION);
    await f.service.ensureOpenForRead(SUBJECT, SESSION);
    expect((await f.service.readUnit(SUBJECT, SESSION, "1(a)"))?.fragments).toHaveLength(1);
    expect(f.calls).toEqual(beforeReopen);
    await f.openForWork();
    expect(await f.startRun(input)).toMatchObject({ status: "complete_with_failures", pagesDone: 4, pagesFailed: 1 });
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1", "question:2"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1", "scheme:2", "scheme:2"]);
    expect(Object.fromEntries(f.calls.map((call, i) => [call, f.contexts[i]]))).toEqual({
      "question:1": [null,null], "question:2": ["1(a)","BAHAGIAN A"],
      "scheme:1": [null,null], "scheme:2": ["1(a)","BAHAGIAN A"],
    });
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    expect(await harness.snapshot(AnalysisManifestDoc, ctx)).toMatchObject({ pairing: "unknown", pairingMissingPages: ["s:02"] });
    repair = true;
    expect(await f.service.retryPage({ subjectId: SUBJECT, sessionId: SESSION, pageKey: "s:02", runId: "unused-new-id" }))
      .toMatchObject({ runId: input.runId, status: "complete", pagesFailed: 0 });
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1", "question:2"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1", "scheme:2", "scheme:2", "scheme:2"]);
    expect(await harness.snapshot(AnalysisManifestDoc, ctx)).toMatchObject({ pairing: "paired", pairingMissingPages: [] });
    expect((await f.service.readUnit(SUBJECT, SESSION, "1(a)"))?.fragments).toHaveLength(2);
  } finally { await f.close(); }
}, SUBJECT_TEST_TIMEOUT);

it("never jumps selection gaps or failed physical predecessors for context", async () => {
  const f = await setup({ respond:(slot,n) => slot === "scheme" && n === 2 ? "" : visionReply({
    ...visionPage(slot === "question" ? slot : "scheme", { unitId: `${n}(a)` }),
    ...(slot === "question" ? { sectionInstruction: "Answer all questions." } : {}),
  }) });
  try {
    await f.openForWork();
    await f.startRun({runId:"gap",questionPages:[1,3],schemePages:[1,2,3],questionRange:"1,3",schemeRange:"1-3"});
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1","question:3"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1","scheme:2","scheme:2","scheme:3"]);
    expect(Object.fromEntries(f.calls.map((call, i) => [call, f.contexts[i]]))).toEqual({
      "question:1": [null,null], "question:3": [null,null], "scheme:1": [null,null],
      "scheme:2": ["1(a)","BAHAGIAN A"], "scheme:3": [null,null],
    });
    expect(f.sectionContexts).toEqual(f.calls.map(() => undefined));
  } finally { await f.close(); }
});

it("carries an instruction-only page's section evidence across committed question pages only", async () => {
  const instruction = "Answer all questions.";
  const f = await setup({ respond: (slot, n) => {
    if (slot === "scheme") return visionReply(visionPage("scheme", { unitId: `${n}(a)` }));
    if (n === 1) return visionReply({ ...visionPage("question"), pageKind: "cover_or_blank", units: [], openUnitAtPageEnd: null, sectionInstruction: instruction });
    return visionReply({ ...visionPage("question", { unitId: `${n-1}(a)` }), sectionInstruction: n === 2 ? instruction : null });
  } });
  try {
    await f.openForWork();
    await f.startRun({runId:"section-context", questionPages:[1,2,3], schemePages:[1], questionRange:"1-3", schemeRange:"1"});
    expect(f.calls.filter(call => call.startsWith("question:"))).toEqual(["question:1","question:2","question:3"]);
    expect(f.calls.filter(call => call.startsWith("scheme:"))).toEqual(["scheme:1"]);
    expect(Object.fromEntries(f.calls.map((call, i) => [call, f.sectionContexts[i]]))).toEqual({
      "question:1": undefined, "question:2": instruction, "question:3": instruction, "scheme:1": undefined,
    });
    const harness = await f.service.harnessForTest(SUBJECT, SESSION);
    expect(await harness.snapshot(PageAnalysisDoc, pageDocKey("section-context", "q:03"), ctx)).toMatchObject({sectionInstruction:null});
  } finally { await f.close(); }
});
