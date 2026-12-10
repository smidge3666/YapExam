import { describe, expect, it, vi } from "vitest";
import { callPlanResponses, PlanTransportFault } from "../chatgpt-plan-transport.js";
import { classifyModelFailure } from "./page-errors.js";
import { createPageModelCaller, type PageCallInput, type PageModelTarget, type PlanPageDispatch } from "./page-model-caller.js";
import { parseVisionPage } from "./page-validation.js";
import { visionPage, visionReply, visionSchema } from "../test-support/vision-page.js";

const target: Extract<PageModelTarget, {kind:"chatgpt-plan"}> = {
  kind: "chatgpt-plan", providerId: "plan-provider", modelId: "listed-model",
  thinking: "high", planOptions: { reasoningEffort: "high" },
  maxOutputTokens: null, temperature: null, contextLength: null, inputModalities: [],
};
const image = (bytes: number[], mimeType = "image/png") => ({
  bytes: Uint8Array.from(bytes), mimeType, pixelWidth: 1600, pixelHeight: 1064,
});
const input = (changes: Partial<PageCallInput> = {}): PageCallInput => ({
  promptText: "synthetic vision prompt", image: image([1,2,3]), slot: "question", pageNumber: 7,
  signal: new AbortController().signal, timeoutMs: 5000, slowWarnMs: 4000, ...changes,
});
const ev = (type: string, fields: object) => "data: " + JSON.stringify({type,...fields}) + "\n\n";
const delta = (text: string) => ev("response.output_text.delta",{delta:text});
const done = (usage?: object) => ev("response.completed",{response:{status:"completed",usage}});
const sse = (text: string) => new Response(text,{headers:{"content-type":"text/event-stream"}});
const key = () => vi.fn(async () => { throw new Error("legacy key must not be accessed"); });
function harness(response: Response) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
  const resolveKey = key();
  const dispatch = vi.fn<PlanPageDispatch>(async (providerId, request) => {
    expect(providerId).toBe(target.providerId);
    return callPlanResponses({...request, accessToken:"synthetic-plan-token", fetch});
  });
  return {fetch, resolveKey, dispatch, caller:createPageModelCaller(resolveKey,dispatch)};
}

describe("Vision through ChatGPT plan transport", () => {
  it.each(["question","scheme"] as const)("v4 %s plan payload contains a single target and no legacy context", async slot => {
    const {caller,fetch,resolveKey}=harness(sse(delta('{"version":4,"fragments":[],"figures":[]}')+done()));
    const result=await caller.call(target,input({extractionVersion:4,slot,promptText:"physical-only prompt",
      schemaBody:"LEGACY_SCHEMA",previousOpenUnitId:"5(c)",previousClosedUnitId:"5(b)",
      previousSectionHeading:"LEGACY_SECTION",previousSectionInstruction:"LEGACY_INSTRUCTION",
      failedPageRepair:{neighbors:[{pageNumber:6,image:image([4,5,6])}]},
      validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"}}));
    expect(result.stopReason).toBe("stop");
    expect(resolveKey).not.toHaveBeenCalled();
    const body=JSON.parse(fetch.mock.calls[0]![1]!.body as string);
    expect(body.instructions).toBe("physical-only prompt");
    expect(body.input[0].content).toEqual([
      {type:"input_text",text:JSON.stringify({version:4,slot,pageNumber:7,validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"}})},
      {type:"input_image",image_url:"data:image/png;base64,AQID",detail:"auto"},
    ]);
  });
  it.each(["question","scheme","retry","manual"] as const)("puts escaped schema context only in user data for %s", async mode => {
    const {caller,fetch}=harness(sse(delta("{}")+done()));
    const schema=visionSchema();
    const slot=mode==="question"?"question":"scheme";
    await caller.call(target,input({slot,schemaBody:schema.body,
      ...(mode==="retry"?{failedPageRepair:{neighbors:[]}}:{}),
      ...(mode==="manual"?{manualScheme:{unitId:"2",questionText:"Question",pages:[7],images:[image([1])]}}:{})
    }));
    const body=JSON.parse(fetch.mock.calls[0]![1]!.body as string);
    expect(body.instructions).toBe("synthetic vision prompt");
    expect(body.input[0].content).toContainEqual({type:"input_text",text:"<exam_schema_context>\nFixture guide &amp; &lt;/exam_schema_context&gt;\n</exam_schema_context>"});
  });
  it("passes only the completed final answer to the role validator, which remains authoritative", async () => {
    const page = visionPage("question");
    const message = (id: string, phase: string, text: string) => ({
      type: "message", role: "assistant", id, phase, status: "completed", content: [{ type: "output_text", text }],
    });
    for (const [text, valid] of [[visionReply(page), true], ['{"pageKind":"question"}', false]] as const) {
      const commentary = message("comment", "commentary", "Exam page is being reviewed.");
      const answer = message("answer", "final_answer", text);
      const { caller, fetch } = harness(sse(ev("response.queued", {}) +
        ev("response.output_text.delta", { output_index: 0, content_index: 0, item_id: "comment", delta: commentary.content[0]!.text }) +
        ev("response.output_text.delta", { output_index: 1, content_index: 0, item_id: "answer", delta: text }) +
        ev("response.completed", { response: { status: "completed", output: [commentary, answer] } })));
      const result = await caller.call(target, input());
      expect(result).toMatchObject({ stopReason: "stop", text });
      const parsed = parseVisionPage(result.text, "question");
      expect(parsed.ok).toBe(valid);
      if (parsed.ok) expect(parsed.value).toEqual(page);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("sends exactly the page-local metadata and image, even when modalities are unknown", async () => {
    const {caller,fetch,resolveKey,dispatch} = harness(sse(delta('{"pageKind":"question"}') + done({input_tokens:10,output_tokens:3})));
    const result = await caller.call(target,input({previousOpenUnitId:"1(a)",previousSectionHeading:"Section A",
      previousSectionInstruction:"Answer all",previousPageFailed:true}));
    expect(result).toMatchObject({stopReason:"stop",text:'{"pageKind":"question"}',
      usage:{inputTokens:10,outputTokens:3,reasoningTokens:null,cost:null}});
    expect(resolveKey).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url,init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(init).toMatchObject({redirect:"error",headers:{Authorization:"Bearer synthetic-plan-token"}});
    const body = JSON.parse(init!.body as string);
    expect(body).toMatchObject({model:"listed-model",instructions:"synthetic vision prompt",store:false,stream:true,tools:[],reasoning:{effort:"high"}});
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("max_output_tokens");
    const parts = body.input[0].content;
    expect(parts).toHaveLength(2);
    expect(JSON.parse(parts[0].text)).toEqual({slot:"question",pageNumber:7,previousOpenUnitId:"1(a)",
      previousSectionHeading:"Section A",previousPageFailed:true,previousSectionInstruction:"Answer all"});
    expect(parts[1]).toEqual({type:"input_image",image_url:"data:image/png;base64,AQID",detail:"auto"});
  });
  it("manual repair sends only the ordered explicit selection and no ordinary page image", async () => {
    const {caller,fetch,resolveKey} = harness(sse(delta('{"unitId":"2"}') + done()));
    const result = await caller.call(target,input({slot:"scheme",pageNumber:9,
      validationFeedback:{checkName:"JSON syntax",fieldPath:"$"},
      manualScheme:{unitId:"2",questionText:"synthetic question",pages:[9,10],
        images:[image([4,5,6]),image([7,8,9])]} }));
    expect(result.stopReason).toBe("stop");
    expect(result.usage).toBeNull();
    const parts = JSON.parse(fetch.mock.calls[0]![1]!.body as string).input[0].content;
    expect(JSON.parse(parts[0].text)).toEqual({slot:"scheme",mode:"manual_scheme_repair",unitId:"2",questionText:"synthetic question",pageNumbers:[9,10]});
    expect(parts.slice(1).map((p:{image_url:string})=>p.image_url)).toEqual(["data:image/png;base64,BAUG","data:image/png;base64,BwgJ"]);
    expect(resolveKey).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("failed-page repair labels the sole target and its two context-only neighbors", async () => {
    const {caller,fetch} = harness(sse(delta('{}') + done()));
    expect((await caller.call(target,input({validationFeedback:{checkName:"unit.unitId",fieldPath:"units[0].unitId"},failedPageRepair:{neighbors:[
      {pageNumber:6,image:image([4,5,6])}, {pageNumber:8,image:image([7,8,9],"image/webp")},
    ]}}))).stopReason).toBe("stop");
    const parts = JSON.parse(fetch.mock.calls[0]![1]!.body as string).input[0].content;
    expect(JSON.parse(parts[0].text)).toMatchObject({slot:"question",mode:"failed_page_repair",pageNumber:7,targetPageNumber:7,contextPageNumbers:[6,8],
      validationFeedback:{checkName:"unit.unitId",fieldPath:"units[0].unitId"}});
    expect(parts.slice(1).map((part: {type:string;text?:string;image_url?:string})=>part.type === "input_text" ? JSON.parse(part.text!) : part.image_url)).toEqual([
      {role:"extraction_target",slot:"question",pageNumber:7}, "data:image/png;base64,AQID",
      {role:"context_only",slot:"question",pageNumber:6}, "data:image/png;base64,BAUG",
      {role:"context_only",slot:"question",pageNumber:8}, "data:image/webp;base64,BwgJ",
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("forwards only bounded structural validation metadata on ordinary page calls", async () => {
    const extraSummary = {checkName:"JSON syntax",fieldPath:"$",summary:"PRIVATE_REPLY"};
    for (const [feedback, expected] of [
      [extraSummary, {checkName:"JSON syntax",fieldPath:"$"}],
      [{checkName:"unit.figureRefs[]",fieldPath:"units[0]"}, {checkName:"unit.figureRefs[]",fieldPath:"units[0]"}],
      [{checkName:"x".repeat(97),fieldPath:"$"}, undefined],
      [{checkName:"PRIVATE_REPLY",fieldPath:"$"}, undefined],
      [{checkName:"unit.unitId",fieldPath:"units[0].privateText"}, undefined],
      [{checkName:"unit.unitId",fieldPath:"units["+"9".repeat(161)+"]"}, undefined],
      [{checkName:"unit.unitId",fieldPath:"units[0].raw\ntext"}, undefined],
    ] as const) {
      const {caller,fetch} = harness(sse(delta('{}') + done()));
      await caller.call(target,input({validationFeedback:feedback}));
      const parts = JSON.parse(fetch.mock.calls[0]![1]!.body as string).input[0].content;
      expect(parts).toHaveLength(2);
      expect(JSON.parse(parts[0].text).validationFeedback).toEqual(expected);
      expect(parts[0].text).not.toContain("PRIVATE_REPLY");
    }
  });
  it("sends only a canonical closed question ID in ordinary and failed-page calls", async () => {
    const cases: [Partial<PageCallInput>, string | undefined][] = [
      [{ previousClosedUnitId: "9(c)" }, "9(c)"],
      [{ previousClosedUnitId: "9(c)", failedPageRepair: { neighbors: [] } }, "9(c)"],
      [{ previousClosedUnitId: "9(c)", previousOpenUnitId: "9(c)" }, undefined],
      [{ previousClosedUnitId: "9(c)", previousPageFailed: true }, undefined],
      [{ previousClosedUnitId: "9(c)", slot: "scheme" }, "9(c)"],
      [{ previousClosedUnitId: "9(c)", manualScheme: { unitId: "2", questionText: "synthetic", pages: [7], images: [image([1])] } }, undefined],
      [{ previousClosedUnitId: "9(c) PRIVATE_REPLY" }, undefined],
      [{ previousClosedUnitId: "9(c)\n" }, undefined],
      [{ previousClosedUnitId: "9".repeat(33) }, undefined],
    ];
    for (const [changes, expected] of cases) {
      const { caller, fetch } = harness(sse(delta('{}') + done()));
      await caller.call(target, input(changes));
      const parts = JSON.parse(fetch.mock.calls[0]![1]!.body as string).input[0].content;
      expect(JSON.parse(parts[0].text).previousClosedUnitId).toEqual(expected);
      expect(parts[0].text).not.toContain("PRIVATE_REPLY");
    }
  });
  it.each([
    [429,"subscription_sharing_usage_limit_exceeded","plan_allowance",false],
    [429,"subscription_sharing_workplace_individual_usage_limit_exceeded","plan_allowance",false],
    [429,"rate_limit_exceeded","rate_limited",true],
    [403,"subscription_sharing_user_not_eligible","plan_entitlement",false],
    [401,"invalid_api_key","unauthorized",false],
    [404,"model_not_found","missing_model",false],
    [400,"subscription_sharing_unsupported_capability","plan_unsupported",false],
    [503,"server_error","server_error",true],
  ] as const)("classifies HTTP %s %s without hidden retry or fallback",async (status,code,expected,retryable)=>{
    const {caller,fetch,resolveKey} = harness(Response.json({error:{code,message:"synthetic-plan-token"}},{status,headers:{"retry-after":"2"}}));
    const result = await caller.call(target,input());
    const failure = classifyModelFailure({...result,thrown:null,aborted:false});
    expect(result.stopReason).toBe("error");
    expect(result.text).toBe("");
    expect(failure).toMatchObject({code:expected,retryable,status});
    expect(JSON.stringify(result)).not.toContain("synthetic-plan-token");
    if (expected==="rate_limited") expect(result.retryAfterMs).toBe(2000);
    if (expected==="plan_allowance") expect(result.retryAfterMs).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(resolveKey).not.toHaveBeenCalled();
  });
  it.each([delta("{}"),delta("{}")+ev("response.incomplete",{response:{status:"incomplete"}}),
    delta("{}")+ev("response.failed",{response:{error:{code:"unknown",message:"synthetic-plan-token"}}})])(
    "does not return a valid-looking partial response", async text => {
      const {caller,fetch} = harness(sse(text));
      const result = await caller.call(target,input());
      expect(result).toMatchObject({text:"",stopReason:"error",planFailure:"bad_response",usage:null});
      expect(classifyModelFailure({...result,thrown:null,aborted:false})).toMatchObject({code:"malformed_output",retryable:true,
        message:expect.stringContaining("Retry the failed page")});
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  it("rejects explicitly configured unsupported settings before invoking the gateway",async()=>{
    const {caller,dispatch,fetch,resolveKey} = harness(sse(delta("{}")+done()));
    for (const changed of [{temperature:0},{maxOutputTokens:1000}]) {
      const result = await caller.call({...target,...changed},input());
      expect(result.planFailure).toBe("unsupported");
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(resolveKey).not.toHaveBeenCalled();
  });
  it("does not fall back when the plan gateway is missing or rejects a disconnected account", async()=>{
    const resolveKey=key();
    const missing = await createPageModelCaller(resolveKey).call(target,input());
    expect(missing.planFailure).toBe("permission");
    const dispatch=vi.fn<PlanPageDispatch>().mockRejectedValue(new PlanTransportFault("permission"));
    const disconnected = await createPageModelCaller(resolveKey,dispatch).call(target,input());
    expect(disconnected.planFailure).toBe("permission");
    expect(resolveKey).not.toHaveBeenCalled();
  });
  it("warns while waiting, then aborts a stalled stream at the hard deadline",async()=>{
    const cancel=vi.fn();
    const response=new Response(new ReadableStream<Uint8Array>({
      start(c){c.enqueue(new TextEncoder().encode(delta("partial")));},cancel,
    }),{headers:{"content-type":"text/event-stream"}});
    const {caller,fetch}=harness(response);
    const warn=vi.fn();
    const result=await caller.call(target,input({timeoutMs:100,slowWarnMs:10,onSlow:warn}));
    expect(result).toMatchObject({timedOut:true,planFailure:"timeout",text:""});
    expect(warn).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("distinguishes task cancellation from timeout and blocks pre-aborted calls",async()=>{
    const abort=new AbortController();
    const cancel=vi.fn();
    const response=new Response(new ReadableStream<Uint8Array>({cancel}),{headers:{"content-type":"text/event-stream"}});
    const {caller,dispatch,fetch}=harness(response);
    const pending=caller.call(target,input({signal:abort.signal}));
    await new Promise(resolve=>setImmediate(resolve));
    abort.abort();
    expect(await pending).toMatchObject({timedOut:false,planFailure:"interrupted",text:""});
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(await caller.call(target,input({signal:abort.signal}))).toMatchObject({timedOut:false,planFailure:"interrupted"});
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
