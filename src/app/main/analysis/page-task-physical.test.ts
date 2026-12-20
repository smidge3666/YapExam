import { openAnalysisHarness } from "../test-support/analysis.js";
import { describe, expect, it } from "vitest";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey } from "./run-manifest.js";
import { BitmapRejected, type BitmapRequest } from "./bitmap-broker.js";
import { type PageCallInput } from "./page-model-caller.js";
import type { PageObservation } from "@shared/analysis.js";
import { ctx, questionReply, type HarnessFixture, PNG, openFixture, runPage, blankBitmap } from "../test-support/page-task-fixture.js";

describe("v4 physical extraction, durable evidence and historical compatibility", () => {
  const question: PageObservation = {
    version: 4, figures: [{id:"local",caption:null,box:[.15,.4,.3,.2]}],
    fragments: [
      {printedLabel:null,markdown:"Continuation of a printed paragraph.",kind:"text",box:[.1,.02,.8,.1],
        marks:null,requiresVisualGrading:false,figureRefs:[]},
      {printedLabel:"(ii)",markdown:'(ii) State the colour. <figure id="local"/>\n___\n[1]',
        kind:"text",box:[.1,.2,.8,.4],marks:{text:"[1]",amounts:[1]},requiresVisualGrading:true,figureRefs:["local"]},
      {printedLabel:"(ii)",markdown:"Nyatakan warna.",kind:"text",box:[.1,.65,.8,.1],
        marks:{text:"[1]",amounts:[1]},requiresVisualGrading:false,figureRefs:[]},
    ],
  };
  const scheme: PageObservation = {
    version: 4, figures: [{id:"local",caption:null,box:[.3,.5,.3,.2]}],
    fragments: [
      {printedLabel:"II",markdown:"P1: Blue [1]\nP2: Round [1]\nMax 2",
        kind:"table",box:[.1,.1,.8,.25],marks:{text:"[1] [1] Max 2",amounts:[1,1,2]},requiresVisualGrading:false,figureRefs:[]},
      {printedLabel:"II",markdown:'Biru / Bulat <figure id="local"/>',kind:"table",box:[.1,.45,.8,.3],
        marks:null,requiresVisualGrading:true,figureRefs:["local"]},
    ],
  };
  const runId = "physical-run";
  async function manifest(f: HarnessFixture, pageKeys: string[]) {
    const root = await f.harness.root(ctx);
    await root.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.runId = runId;
      m.extractionVersion = 4;
      m.pageKeys = pageKeys;
      m.schemaSnapshot = {schemaId:"legacy",digest:"digest",body:"Semantic rules excluded from v4",language:"en",source:"bundled"};
    },ctx);
  }
  it("persists both lanes and reopens the exact observations alongside an unchanged historical v3 page", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({replies:[questionReply(), JSON.stringify(question),JSON.stringify(scheme)],onCall:i=>calls.push(i)});
    let closed = false;
    try {
      await runPage(f,{runId:"old-run",pageKey:"q:01",slot:"question",pageNumber:1});
      const old = await f.harness.snapshot(PageAnalysisDoc,pageDocKey("old-run","q:01"),ctx);
      expect(old?.units).toHaveLength(1);
      expect(old).not.toHaveProperty("extractionVersion");
      await manifest(f,["q:02","s:02"]);
      await runPage(f,{runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2});
      await runPage(f,{runId,extractionVersion:4,pageKey:"s:02",slot:"scheme",pageNumber:2});
      const q = await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx);
      const s = await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"s:02"),ctx);
      for (const [record,source] of [[q,question],[s,scheme]] as const) {
        expect(record).toMatchObject({extractionVersion:4,status:"committed",units:[],figures:[],confidence:null});
        expect(record?.observation?.fragments.map(r=>r.box)).toEqual(source.fragments.map(r=>r.box));
        expect(record?.observation?.fragments.map(r=>r.marks)).toEqual(source.fragments.map(r=>r.marks));
        expect(record?.observation?.figures[0]?.localId).toBe("local");
        expect(record?.observation?.fragments.every(r=>r.fragmentId.startsWith(record.observation!.pageRecordId))).toBe(true);
      }
      expect(q?.observation?.figures[0]?.id).not.toBe(s?.observation?.figures[0]?.id);
      expect(calls).toHaveLength(3);
      for (const call of calls.slice(1)) {
        expect(call.extractionVersion).toBe(4);
        for (const name of ["schemaBody","previousOpenUnitId","previousClosedUnitId","previousSectionHeading","previousSectionInstruction","previousPageFailed","failedPageRepair"])
          expect(call).not.toHaveProperty(name);
      }
      expect(await f.harness.snapshot(PageAttemptDocFamily,attemptDocKey(pageDocKey(runId,"q:02"),1),ctx))
        .toMatchObject({extractionVersion:4,status:"committed",modelCalled:true});
      await f.close();
      closed = true;
      const reopened = await openAnalysisHarness(f.storagePath, f.registry);
      try {
        expect(await reopened.snapshot(PageAnalysisDoc,pageDocKey("old-run","q:01"),ctx)).toEqual(old);
        expect(await reopened.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx)).toEqual(q);
        expect(await reopened.snapshot(PageAnalysisDoc,pageDocKey(runId,"s:02"),ctx)).toEqual(s);
        expect(await reopened.snapshot(AnalysisManifestDoc,ctx)).toMatchObject({extractionVersion:4,runId});
        expect(calls).toHaveLength(3);
      } finally { await reopened.close(ctx); }
    } finally { if (!closed) await f.close(); }
  });

  const webp = "image/webp";
  const png = "image/png";
  const retryBitmap = (request: BitmapRequest, initialPng = false) => {
    const usePng = initialPng || request.forcePng;
    return Promise.resolve({ pageKey: request.pageKey, bytes: usePng ? PNG : new Uint8Array(4),
      mimeType: usePng ? png : webp, pixelWidth: 1064, pixelHeight: 1600, longEdgePx: request.longEdgePx });
  };
  const rateLimit = { status: 429, retryAfterMs: 1234 };

  it.each([
    { failure: rateLimit, code: "rate_limited" },
    { failure: { status: 503 }, code: "server_error" },
    { failure: { timedOut: true }, code: "timeout" },
    { failure: { errorMessage: "socket hang up" }, code: "network" },
  ])("retains WebP after $code without changing attempts or backoff", async ({ failure, code }) => {
    const sent: PageCallInput["image"][] = [];
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [failure],
      onCall: call => sent.push(call.image), bitmapOverride: retryBitmap });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent.map(({ mimeType, bytes }) => [mimeType, bytes.length])).toEqual([[webp, 4], [webp, 4]]);
      expect(f.logEvents.find(event => event.event === "analysis.task.retry")).toMatchObject({
        code, backoffMs: code === "rate_limited" ? 1234 : ANALYSIS_CONFIG.backoffBaseMs,
      });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:02"), ctx))
        .toMatchObject({ status: "committed", attempts: 2, modelCalls: 2 });
    } finally { await f.close(); }
  });

  it.each([400, 422])("keeps compatibility PNG after %s and a subsequent rate limit", async status => {
    const sent: string[] = [];
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [{ status }, rateLimit],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride: retryBitmap });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([webp, png, png]);
    } finally { await f.close(); }
  });

  it.each([400,422])("keeps WebP for a rate limit, then switches to PNG after %s", async status => {
    const sent: string[] = [];
    const f = await openFixture({ replies:[JSON.stringify(question)], failures:[rateLimit,{status}],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride:retryBitmap, configOverrides:{retryCap:2} });
    try {
      await manifest(f,["q:02"]);
      await runPage(f,{ runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2 });
      expect(sent).toEqual([webp,webp,png]);
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx))
        .toMatchObject({status:"committed",attempts:3,modelCalls:3});
    } finally { await f.close(); }
  });

  it.each([false,true])("keeps PNG after a rate limit on a legacy retry or an explicit manual repair (%s)", async failedPageRepair => {
    const sent: string[] = [];
    const f = await openFixture({ replies:[JSON.stringify(question)], failures:[rateLimit],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride:retryBitmap, configOverrides:{retryCap:2} });
    try {
      await manifest(f,["q:02"]);
      // priorAttempts=1 starts the real task with the old checkpoint shape:
      // { phase:"call", attempt:2 } and no encoding flag.
      await runPage(f,{ runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2,
        priorAttempts:failedPageRepair ? 0 : 1, failedPageRepair });
      expect(sent).toEqual([png,png]);
      expect(f.bitmapRequests.map(request => request.forcePng)).toEqual([true,true]);
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx))
        .toMatchObject({status:"committed"});
    } finally { await f.close(); }
  });

  it("can switch a transient WebP retry to PNG when WebP encoding then fails", async () => {
    const sent: string[] = [];
    let requested = 0;
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [rateLimit],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride: request => ++requested === 2
        ? Promise.reject(new BitmapRejected("encode_format", "Cannot encode synthetic image.", webp)) : retryBitmap(request) });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([webp, png]);
      expect(requested).toBe(3);
    } finally { await f.close(); }
  });

  it.each(["malformed JSON", ""])("switches to PNG after unusable evidence (%j)", async text => {
    const sent: string[] = [];
    const f = await openFixture({ replies: [text, JSON.stringify(question)], bitmapOverride: retryBitmap,
      onCall: call => sent.push(call.image.mimeType) });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([webp, png]);
    } finally { await f.close(); }
  });

  it("keeps the configured PNG after a later transient failure", async () => {
    const sent: string[] = [];
    let requested = 0;
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [rateLimit],
      bitmapOverride: request => retryBitmap(request, ++requested === 1),
      onCall: call => sent.push(call.image.mimeType) });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([png, png]);
      expect(f.bitmapRequests[1]?.forcePng).toBe(true);
    } finally { await f.close(); }
  });

  it("retries only the failed target, keeping v4 validation feedback and original attempt evidence", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({replies:[JSON.stringify({...question,fragments:[]}), JSON.stringify(question)],
      onCall:i=>calls.push(i), bitmapOverride: retryBitmap, configOverrides:{retryCap:0}});
    try {
      await manifest(f,["q:01","q:02","q:03"]);
      await runPage(f,{runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2});
      const failed = await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx);
      expect(failed).toMatchObject({extractionVersion:4,status:"failed",observation:null,error:{code:"malformed_output"}});
      await runPage(f,{runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2,priorAttempts:1,failedPageRepair:true});
      expect(f.bitmapRequests.map(r=>r.pageNumber)).toEqual([2,2]);
      expect(calls.map(call => call.image.mimeType)).toEqual([webp, png]);
      expect(calls[1]).not.toHaveProperty("failedPageRepair");
      expect(calls[1]?.validationFeedback).toEqual({checkName:"observation empty nonblank",fieldPath:"$"});
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx)).toMatchObject({status:"committed",attempts:2,extractionVersion:4});
      expect(await f.harness.snapshot(PageAttemptDocFamily,attemptDocKey(pageDocKey(runId,"q:02"),1),ctx)).toMatchObject({status:"failed",extractionVersion:4});
      expect(await f.harness.snapshot(PageAttemptDocFamily,attemptDocKey(pageDocKey(runId,"q:02"),2),ctx)).toMatchObject({status:"committed",extractionVersion:4});
    } finally { await f.close(); }
  });

  it("commits only locally proven blank pages with empty v4 evidence and zero model calls", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({onCall:i=>calls.push(i),bitmapOverride:request=>blankBitmap(request)});
    try {
      await manifest(f,["s:01"]);
      await runPage(f,{runId,extractionVersion:4,pageKey:"s:01",slot:"scheme",pageNumber:1});
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"s:01"),ctx)).toMatchObject({
        extractionVersion:4,status:"committed",producer:"local_blank",modelCalls:0,observation:{version:4,fragments:[],figures:[]},
      });
      expect(calls).toHaveLength(0);
    } finally { await f.close(); }
  });
});
