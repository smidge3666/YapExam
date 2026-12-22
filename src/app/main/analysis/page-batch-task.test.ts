import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptCursorDoc, PageAttemptDocFamily } from "./analysis-docs.js";
import { AnalysisRunner } from "./analysis-runner.js";
import { BitmapRejected } from "./bitmap-broker.js";
import { AnalyzePageBatchTask } from "./page-batch-task.js";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/types.js";
import { createPageModelCaller, createFakeModelCaller, type PageCallInput } from "./page-model-caller.js";
import type { PageTaskDeps } from "./page-task.js";
import { attemptDocKey, pageDocKey } from "./run-manifest.js";

const runId = "pair";
const pages = [{ pageKey:"q:01", pageNumber:1 }, { pageKey:"q:03", pageNumber:3 }];
const response = JSON.stringify({version:4, pages:pages.map(({pageNumber}) => ({pageNumber, figures:[], fragments:[
  {printedLabel:null, markdown:"fixture", box:[0,0,.5,.5], kind:"text", requiresVisualGrading:false, figureRefs:[]},
]}))});
type Raster = "image" | "blank" | "too_large" | "encode_format";

async function fixture(rasters: Raster[] = [], replies: (string | number)[] = []) {
  const path = join(await trackTempDir("vision-pair-"), "session.sqlite");
  const calls: PageCallInput[] = [];
  const target = {providerId:"p", modelId:"m", baseUrl:"http://127.0.0.1:1", inputModalities:["image"],
    thinking:"off", temperature:null, maxOutputTokens:null, contextLength:null};
  const deps: PageTaskDeps = {
    config: ANALYSIS_CONFIG, logEvent:vi.fn(), sleep:vi.fn(async () => {}),
    loadPrompt:vi.fn(async () => ({role:"vision",path:"fixture",text:"fixture",source:"bundled" as const,promptHash:"a".repeat(64)})),
    resolveTarget:async () => ({...target,target}),
    requestBitmap:vi.fn(async ({pageKey,forcePng}) => {
      const kind = rasters.shift() ?? "image";
      const size = {pageKey,pixelWidth:100,pixelHeight:100,longEdgePx:100};
      if (kind === "blank") return {...size,kind:"blank" as const};
      if (kind !== "image") throw new BitmapRejected(kind,"fixture","image/webp");
      return {...size,bytes:Uint8Array.of(1,2),mimeType:forcePng ? "image/png":"image/webp"};
    }),
    caller:createFakeModelCaller(input => {
      calls.push({ ...input, batchPages: input.batchPages?.slice() });
      const reply = replies.shift() ?? response;
      return typeof reply === "string" ? {text:reply} : {text:"",failure:{text:"",status:reply,stopReason:"error",
        errorMessage:null,latencyMs:10,usage:null,timedOut:false,retryAfterMs:5000}};
    }),
  };
  const harness = await Harness.open(await openNodeSqliteStorage(path), {
    models:() => ({}) as never, registry:AnalysisRunner.registry(() => deps), onReport:() => {},
  },ctx);
  const root = await harness.root(ctx);
  const id = await harness.commit(async tx => {
    Object.assign(await tx.doc(AnalysisManifestDoc), {runId, extractionVersion:4, pageKeys:pages.map(p => p.pageKey)});
    return tx.createTask(AnalyzePageBatchTask, {runId, extractionVersion:4,slot:"question",pages},
      {ownership:{kind:"conversation"},conversationId:root.id});
  },ctx);
  const key = (i:number) => pageDocKey(runId,pages[i]!.pageKey);
  return { deps, calls, harness, id, close:() => harness.close(ctx),
    run: async () => { harness.resume(); return (await harness.waitForTask(id,ctx)).state.outcome; },
    page:(i:number) => harness.snapshot(PageAnalysisDoc,key(i),ctx),
    attempt:(i:number) => harness.snapshot(PageAttemptDocFamily,attemptDocKey(key(i),1),ctx),
    cursor:(i:number) => harness.snapshot(PageAttemptCursorDoc,key(i),ctx),
  };
}

it("binds two distinct records in one settlement and attributes the call and usage once", async () => {
  const f = await fixture();
  try {
    expect(await f.run()).toMatchObject({status:"completed",result:{unsettledPageKeys:[]}});
    expect(f.deps.loadPrompt).toHaveBeenCalledWith(4,false,true);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.batchPages?.map(p => p.pageNumber)).toEqual([1,3]);
    const a = await f.page(0), b = await f.page(1);
    expect(a).toMatchObject({status:"committed",modelCalls:1,usage:{inputTokens:0}});
    expect(b).toMatchObject({status:"committed",modelCalls:0,usage:null});
    expect(a?.observation?.pageRecordId).not.toEqual(b?.observation?.pageRecordId);
    for (const i of [0,1]) expect(await f.attempt(i)).toMatchObject({modelCalled:true,modelId:"m",latencyMs:1,attempt:1});
  } finally { await f.close(); }
});

it.each(["blank","too_large"] as const)("settles only local %s results and leaves survivors untouched", async kind => {
  for (const split of [true,false]) {
    const f = await fixture([split ? "image" : kind,kind]);
    try {
      expect(await f.run()).toMatchObject({status:"completed",result:{unsettledPageKeys:split ? ["q:01"] : []}});
      expect(f.calls).toHaveLength(0);
      for (const i of split ? [1] : [0,1]) {
        expect(await f.page(i)).toMatchObject({modelCalls:0,...(kind === "blank" ? {producer:"local_blank",status:"committed"} :
          {status:"failed",error:{code:"image_too_large"}})});
      }
      if (split) {
        expect(await f.page(0)).toBeUndefined();
        expect(await f.attempt(0)).toBeUndefined();
      }
    } finally { await f.close(); }
  }
});

it.each([400,422,"encode_format"] as const)("sticks to PNG after %s, including through rate limits", async reason => {
  const encode = reason === "encode_format";
  const f = await fixture(encode ? ["image","encode_format"] : [],encode ? [429] : [reason,429]);
  try {
    await f.run();
    expect(f.calls.map(c => c.batchPages?.map(p => p.image.mimeType))).toEqual([
      ...(encode ? [] : [["image/webp","image/webp"]]), ["image/png","image/png"], ["image/png","image/png"],
    ]);
    expect(f.deps.sleep).toHaveBeenCalledWith(5000,expect.anything());
    expect(await f.page(0)).toMatchObject({attempts:3,modelCalls:encode ? 2 : 3,status:"committed"});
    expect(await f.page(1)).toMatchObject({attempts:3,modelCalls:0});
  } finally { await f.close(); }
});

it("rejects the entire response, forwards only structural feedback and caps retries", async () => {
  const f = await fixture([], Array(3).fill(response.replace('"pageNumber":3','"pageNumber":1')));
  try {
    await f.run();
    expect(f.calls).toHaveLength(3);
    expect(f.calls[1]?.validationFeedback).toEqual({checkName:"observation.pageNumber",fieldPath:"pages[1].pageNumber"});
    expect(f.calls[1]?.image.mimeType).toBe("image/png");
    for (const i of [0,1]) expect(await f.page(i)).toMatchObject({status:"failed",observation:null,modelCalls:i ? 0 : 3});
  } finally { await f.close(); }
});

it("does not create attempts or cursors when departure precedes the first phase", async () => {
  const f = await fixture();
  try {
    f.deps.departureSignal = AbortSignal.abort();
    expect(await f.run()).toMatchObject({status:"aborted"});
    expect(f.deps.requestBitmap).not.toHaveBeenCalled();
    for (const i of [0,1]) {
      expect(await f.page(i)).toBeUndefined();
      expect(await f.attempt(i)).toBeUndefined();
      expect(await f.cursor(i)).toBeUndefined();
    }
  } finally { await f.close(); }
});

it.each(["bitmap", "model"])("interrupts a pending %s without recording an extraction error or replay", async phase => {
  const f = await fixture();
  try {
    let notify!: () => void;
    const started = new Promise<void>(resolve => { notify = resolve; });
    const hold = (signal: AbortSignal) => new Promise<never>((_, reject) => {
      notify();
      signal.addEventListener("abort", () => reject(new Error("cancelled")));
    });
    const departure = new AbortController();
    f.deps.departureSignal = departure.signal;
    if (phase === "bitmap") f.deps.requestBitmap = (_, signal) => hold(signal!);
    f.deps.caller.call = vi.fn((_target, input) => hold(input.signal));
    const pending = f.run();
    await started;
    if (phase === "bitmap") departure.abort();
    else await f.harness.abortTask(f.id,ctx);
    expect(await pending).toMatchObject({status:"aborted"});
    f.harness.resume();
    expect((await f.harness.inspect(ctx)).tasks).toHaveLength(0);
    expect(f.deps.caller.call).toHaveBeenCalledTimes(phase === "model" ? 1 : 0);
    for (const i of [0,1]) {
      expect(await f.page(i)).toBeUndefined();
      expect(await f.attempt(i)).toMatchObject({status:"interrupted",modelCalled:phase === "model",errorCode:null});
      expect(await f.cursor(i)).toMatchObject({attempts:1,modelCalls:phase === "model" && i === 0 ? 1 : 0});
    }
  } finally { await f.close(); }
});

it("reserves both ACP page slots at send and never retries an interrupted or invalid pair", async () => {
  const f = await fixture();
  try {
    const target = { providerId: ANTIGRAVITY_PROVIDER_ID, modelId: "synthetic", thinking: "off", maxOutputTokens: null,
      temperature: null, kind: "antigravity-acp", contextLength: null, inputModalities: ["text", "image"] } as const;
    f.deps.resolveTarget = async () => ({ ...target, target });
    const evidence: unknown[] = [];
    f.deps.caller = createPageModelCaller(async () => { throw Error("no key"); }, undefined, async (_input, admit) => {
      evidence.push(await f.attempt(0));
      await admit!();
      for (const i of [0,1]) evidence.push(await f.attempt(i));
      throw Error("uncertain");
    });
    await f.run();
    expect(evidence).toEqual([undefined, ...[0,1].map(() => expect.objectContaining({ providerId: ANTIGRAVITY_PROVIDER_ID,
      status: "interrupted", modelCalled: true }))]);
    for (const i of [0,1]) expect(await f.page(i)).toMatchObject({ status: "failed", attempts: 1, modelCalls: 1 - i, usage: null });
    expect(f.deps.sleep).not.toHaveBeenCalled();
  } finally { await f.close(); }
});
