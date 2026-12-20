import { openAnalysisHarness } from "../test-support/analysis.js";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey, pageKeyFor } from "./run-manifest.js";
import { AnalysisRunner, type RunProgress } from "./analysis-runner.js";
import { AnalyzePageBatchTask } from "./page-batch-task.js";
import { BitmapRejected } from "./bitmap-broker.js";
import { createFakeModelCaller, type PageCallInput } from "./page-model-caller.js";
import { AnalyzePageTask, type PageTaskDeps } from "./page-task.js";
import { ctx, PNG, openRun, v4InputFor, heldV4Endpoint } from "../test-support/runner-fixture.js";

describe("two pages per Vision request", () => {
  const reply = (input: PageCallInput) => {
    const page = (pageNumber:number) => ({ figures:[], fragments:[{printedLabel:null,
      markdown:input.slot + pageNumber, box:[.1,.1,.4,.4], kind:"text", requiresVisualGrading:false, figureRefs:[]}] });
    return {text:JSON.stringify(input.batchPages
      ? {version:4,pages:input.batchPages.map(({pageNumber}) => ({pageNumber,...page(pageNumber)}))}
      : {version:4,...page(input.pageNumber)})};
  };
  const bitmap: PageTaskDeps["requestBitmap"] = async r => ({
    pageKey:r.pageKey,bytes:PNG,mimeType:"image/png",pixelWidth:10,pixelHeight:10,longEdgePx:r.longEdgePx,
  });

  it("shares two workers between pairs, reports all active keys and keeps odd tails single", async () => {
    const f = await openRun();
    const calls: string[] = [];
    const progress: RunProgress[] = [];
    const runner = new AnalysisRunner({harness:f.harness,onProgress:p => progress.push(p)});
    const input = {...v4InputFor(f.conversationId,"pairs",[1,3,5],[2,4,6],2),visionPagesPerCall:2 as const};
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const pending = runner.start(input,{...f.deps,requestBitmap:bitmap,caller:{async call(target,request) {
      calls.push(request.slot + ":" + (request.batchPages?.map(p => p.pageNumber).join(",") ?? request.pageNumber));
      request.onSlow?.(1000);
      await gate;
      return createFakeModelCaller(reply).call(target,request);
    }}});
    try {
      await vi.waitFor(() => expect(calls.slice().sort()).toEqual(["question:1,3","scheme:2,4"]));
      expect(progress.at(-1)?.activePageKeysBySlot).toEqual({question:["q:01","q:03"],scheme:["s:02","s:04"]});
      release();
      expect(await pending).toMatchObject({pagesDone:6,pagesFailed:0,modelCalls:4});
      expect(calls.sort()).toEqual(["question:1,3","question:5","scheme:2,4","scheme:6"]);
    } finally { release(); await pending.catch(() => {}); await f.close(); }
  });

  it("omits the persisted batch diagnostic on a manual single-page retry", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({baseUrl:endpoint.baseUrl});
    const runner = new AnalysisRunner({harness:f.harness});
    const input = {...v4InputFor(f.conversationId, "batch-repair", [1,2], [], 1), visionPagesPerCall:2 as const};
    let pending: Promise<RunProgress> | undefined;
    try {
      const invalid = createFakeModelCaller(() => ({text:JSON.stringify({version:4,pages:[]})}));
      expect(await runner.start(input, {...f.deps, requestBitmap:bitmap, caller:invalid})).toMatchObject({pagesFailed:2});
      const address = attemptDocKey(pageDocKey(input.runId, "q:01"), 1);
      expect(await f.harness.snapshot(PageAttemptDocFamily, address, ctx)).toMatchObject({
        validation:{checkName:"observation.pages",fieldPath:"$"},
      });
      pending = runner.start({...input, questionPages:[1], preserveRunTotals:true}, {...f.deps, requestBitmap:bitmap});
      await endpoint.wait("q:01");
      expect(endpoint.requests).toEqual([{version:4,slot:"question",pageNumber:1}]);
      endpoint.release("q:01");
      expect(await pending).toMatchObject({pagesFailed:1,modelCalls:2});
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("hands both kinds of split back to the single task and repairs failures individually in PNG", async () => {
    const f = await openRun();
    const runner = new AnalysisRunner({harness:f.harness});
    const input = {...v4InputFor(f.conversationId,"splits",[1,2,3,4,5,6],[],1),visionPagesPerCall:2 as const};
    const calls: PageCallInput[] = [];
    const caller = createFakeModelCaller(request => { calls.push(request); return reply(request); });
    try {
      const result = await runner.start(input,{...f.deps,caller,requestBitmap:async request => {
        if (request.pageNumber === 1) return {kind:"blank",pageKey:request.pageKey,pixelWidth:10,pixelHeight:10,longEdgePx:10};
        if (request.pageNumber >= 4) throw new BitmapRejected("too_large","fixture");
        return bitmap(request);
      }});
      expect(result).toMatchObject({pagesDone:6,pagesFailed:3,modelCalls:2});
      expect(calls.map(p => p.pageNumber)).toEqual([2,3]);
      const repaired = await runner.start({...input,preserveRunTotals:true},{...f.deps,caller,requestBitmap:async request => {
        expect(request.forcePng).toBe(true);
        return bitmap(request);
      }});
      expect(repaired).toMatchObject({pagesDone:6,pagesFailed:0,modelCalls:5});
      expect(calls.map(p => p.pageNumber)).toEqual([2,3,4,5,6]);
      expect(calls.every(p => !p.batchPages)).toBe(true);
    } finally { await f.close(); }
  });

  it.each(["overlap", "cross-slot", "settled", "reversed"])("refuses a %s pair before waking recovery", async mode => {
    const calls: string[] = [];
    const f = await openRun({onCall:page => calls.push(page)});
    const input = v4InputFor(f.conversationId, "invalid-pair", [1,2], [2], 2);
    try {
      const pages = [{pageKey:"q:01", pageNumber:1}, {pageKey:mode === "cross-slot" ? "s:02" : "q:02", pageNumber:2}];
      const address = {runId:input.runId, slot:"question" as const, extractionVersion:4 as const};
      await f.harness.commit(async tx => {
        const options = {ownership:{kind:"conversation" as const}, conversationId:f.conversationId};
        await tx.createTask(AnalyzePageBatchTask, {...address,pages:mode === "reversed" ? pages.reverse() : pages}, options);
        if (mode === "overlap") await tx.createTask(AnalyzePageTask,{...address,...pages[1]!},options);
        if (mode === "settled") Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(input.runId,"q:02"),"q:02"),
          {...address,...pages[1],status:"failed"});
      },ctx);
      const runner = new AnalysisRunner({harness:f.harness});
      await expect(runner.start(input,f.deps)).rejects.toThrow(/conflict/);
      expect(calls).toEqual([]);
      expect(await f.harness.snapshot(AnalysisManifestDoc,ctx)).toBeUndefined();
    } finally { await f.close(); }
  });

  it.each(["queued","split","dispatched"])("recovers a %s pair from SQLite without replay", async mode => {
    const f = await openRun();
    const input = {...v4InputFor(f.conversationId,"pair-reopen",[1,2],[],1),visionPagesPerCall:2 as const};
    const pages = [1,2].map(pageNumber => ({pageNumber,pageKey:pageKeyFor("question",pageNumber)}));
    await f.harness.commit(async tx => {
      Object.assign(await tx.doc(AnalysisManifestDoc), {runId:input.runId,extractionVersion:4,pageKeys:pages.map(p => p.pageKey)});
      await tx.createTask(AnalyzePageBatchTask,{runId:input.runId,slot:"question",extractionVersion:4,pages},
        {ownership:{kind:"conversation"},conversationId:f.conversationId});
      if (mode === "dispatched") for (const page of pages) {
        const address = attemptDocKey(pageDocKey(input.runId,page.pageKey),1);
        Object.assign(await tx.doc(PageAttemptDocFamily,address,page.pageKey),{...page,runId:input.runId,slot:"question",
          extractionVersion:4,attempt:1,modelId:"m",status:"interrupted",modelCalled:true});
      }
    },ctx);
    await f.close();
    const harness = await openAnalysisHarness(f.dbPath, AnalysisRunner.registry());
    try {
      const batchSizes: (number | undefined)[] = [];
      const runner = new AnalysisRunner({harness});
      const deps: PageTaskDeps = {...f.deps,caller:createFakeModelCaller(request => { batchSizes.push(request.batchPages?.length); return reply(request); }),
        requestBitmap:async request => mode === "split" && request.pageNumber === 2
          ? {kind:"blank",pageKey:request.pageKey,pixelWidth:10,pixelHeight:10,longEdgePx:10} : bitmap(request)};
      for (let i=0;i<2;i++) expect(await runner.start(input,deps)).toMatchObject({
        pagesDone:2,pagesFailed:mode === "dispatched" ? 2 : 0,modelCalls:1,
      });
      expect(batchSizes).toEqual(mode === "dispatched" ? [] : [mode === "queued" ? 2 : undefined]);
    } finally { await harness.close(ctx); }
  });
});
