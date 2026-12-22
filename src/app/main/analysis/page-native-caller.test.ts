import { describe, expect, it, vi } from "vitest";
import { NativeTransportFault } from "../pi-native-transport.js";
import { classifyModelFailure } from "./page-errors.js";
import { createPageModelCaller, type PageCallInput, type PageModelTarget } from "./page-model-caller.js";
import type { DispatchNative } from "../voice/formatter-caller.js";
import { visionSchema } from "../test-support/vision-page.js";

const target: Extract<PageModelTarget, {kind:"pi-native"}> = {
  kind: "pi-native", upstreamId: "openai", providerId: "native-provider", modelId: "listed-model",
  thinking: "high", maxOutputTokens: 512, temperature: .2, contextLength: 128_000, inputModalities: ["text", "image"],
};
const image = (bytes: number[], mimeType = "image/png") => ({ bytes: Uint8Array.from(bytes), mimeType, pixelWidth: 1600, pixelHeight: 1064 });
const input = (changes: Partial<PageCallInput> = {}): PageCallInput => ({
  promptText: "synthetic vision prompt", image: image([1,2,3]), slot: "question", pageNumber: 7,
  signal: new AbortController().signal, timeoutMs: 5000, slowWarnMs: 4000, ...changes,
});
const usage = { inputTokens: 10, outputTokens: 3, reasoningTokens: null, cost: null };
function harness() {
  const resolveKey = vi.fn(async () => { throw new Error("legacy key must not be accessed"); });
  const dispatch = vi.fn<DispatchNative>(async (id) => { expect(id).toBe(target.providerId); return { text: "{}", usage }; });
  return {resolveKey, dispatch, caller:createPageModelCaller(resolveKey,dispatch)};
}
const payload = (h: ReturnType<typeof harness>) => h.dispatch.mock.calls[0]![1];

describe("Vision through Pi native dispatch", () => {
  it.each(["question","scheme"] as const)("v4 %s contains exactly the target image and no legacy context", async slot => {
    const h=harness();
    const result=await h.caller.call(target,input({extractionVersion:4,slot,promptText:"physical-only prompt",
      schemaBody:"LEGACY_SCHEMA",previousOpenUnitId:"5(c)",previousClosedUnitId:"5(b)",
      previousSectionHeading:"LEGACY_SECTION",previousSectionInstruction:"LEGACY_INSTRUCTION",
      failedPageRepair:{neighbors:[{pageNumber:6,image:image([4,5,6])}]},
      validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"}}));
    expect(result).toMatchObject({text:"{}",stopReason:"stop",usage});
    expect(h.resolveKey).not.toHaveBeenCalled();
    expect(h.dispatch).toHaveBeenCalledOnce();
    expect(payload(h)).toMatchObject({model:target.modelId,instructions:"physical-only prompt",thinking:"high",maxOutputTokens:512,temperature:.2,
      content:JSON.stringify({version:4,slot,pageNumber:7,validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"}})+"\n[Attached image 1]",
      images:[{data:"AQID",mimeType:"image/png"}]});
  });
  it("preserves escaped schema context and ordered manual scheme crops", async () => {
    const h=harness();
    const result=await h.caller.call(target,input({slot:"scheme",pageNumber:9,schemaBody:visionSchema().body,
      validationFeedback:{checkName:"JSON syntax",fieldPath:"$"},
      manualScheme:{unitId:"2",questionText:"synthetic question",pages:[9,10],images:[image([4,5,6]),image([7,8,9])]}}));
    expect(result.stopReason).toBe("stop");
    const p=payload(h);
    expect(p.instructions).toBe("synthetic vision prompt");
    expect(p.content).toContain("<exam_schema_context>\nFixture guide &amp; &lt;/exam_schema_context&gt;\n</exam_schema_context>");
    expect(JSON.parse(p.content.split("\n")[0]!)).toEqual({slot:"scheme",mode:"manual_scheme_repair",unitId:"2",questionText:"synthetic question",pageNumbers:[9,10]});
    expect(p.images).toEqual([{data:"BAUG",mimeType:"image/png"},{data:"BwgJ",mimeType:"image/png"}]);
    expect(h.resolveKey).not.toHaveBeenCalled();
  });
  it("preserves ordered manual question and stimulus labels and images", async () => {
    const h=harness();
    await h.caller.call(target,input({manualQuestion:{question:[{pageNumber:7,image:image([4,5,6])}],stimulus:[{pageNumber:6,image:image([7,8,9])}]}}));
    const p=payload(h);
    expect(p.content).toContain('{"role":"question","pageNumber":7}\n[Attached image 1]\n{"role":"stimulus","pageNumber":6}\n[Attached image 2]');
    expect(p.images).toEqual([{data:"BAUG",mimeType:"image/png"},{data:"BwgJ",mimeType:"image/png"}]);
  });
  it("labels failed-page target and context-only neighbors without sending blank images", async () => {
    const h=harness();
    await h.caller.call(target,input({failedPageRepair:{neighbors:[{pageNumber:6,image:null},{pageNumber:8,image:image([7,8,9],"image/webp")}]}}));
    const p=payload(h);
    expect(p.content).toContain('{"role":"extraction_target","slot":"question","pageNumber":7}\n[Attached image 1]');
    expect(p.content).toContain('{"role":"context_only","slot":"question","pageNumber":6,"blank":true}');
    expect(p.content).toContain('{"role":"context_only","slot":"question","pageNumber":8}\n[Attached image 2]');
    expect(p.images).toEqual([{data:"AQID",mimeType:"image/png"},{data:"BwgJ",mimeType:"image/webp"}]);
  });
  it.each([
    ["permission","unauthorized",false], ["entitlement","plan_entitlement",false], ["allowance","plan_allowance",false],
    ["unsupported","plan_unsupported",false], ["model","missing_model",false], ["route","missing_model",false],
    ["interrupted","plan_interrupted",false], ["timeout","timeout",true], ["network","network",true],
    ["server","server_error",true], ["rate_limited","rate_limited",true], ["response","malformed_output",true],
  ] as const)("maps native %s to safe %s",async(kind,code,retryable)=>{
    const h=harness(); h.dispatch.mockRejectedValue(new NativeTransportFault(kind));
    const result=await h.caller.call(target,input());
    expect(result).toMatchObject({stopReason:"error",nativeFailure:kind,text:"",usage:null});
    expect(classifyModelFailure({...result,thrown:null,aborted:false})).toMatchObject({code,retryable});
    expect(h.dispatch).toHaveBeenCalledOnce(); expect(h.resolveKey).not.toHaveBeenCalled();
  });
  it("blocks missing dispatch and text-only models",async()=>{
    const h=harness();
    expect((await createPageModelCaller(h.resolveKey).call(target,input())).nativeFailure).toBe("permission");
    expect((await h.caller.call({...target,inputModalities:["text"]},input())).nativeFailure).toBe("unsupported");
    expect(h.dispatch).not.toHaveBeenCalled(); expect(h.resolveKey).not.toHaveBeenCalled();
  });
  it("warns while waiting and distinguishes deadline from cancellation",async()=>{
    const h=harness(), warn=vi.fn();
    h.dispatch.mockImplementation(async (_id,p) => new Promise((_resolve,reject)=>{
      p.signal.addEventListener("abort",()=>reject(p.signal.reason),{once:true});
    }));
    expect(await h.caller.call(target,input({timeoutMs:60,slowWarnMs:10,onSlow:warn}))).toMatchObject({timedOut:true,nativeFailure:"timeout"});
    expect(warn).toHaveBeenCalledOnce();
    const abort=new AbortController(); const pending=h.caller.call(target,input({signal:abort.signal})); abort.abort();
    expect(await pending).toMatchObject({timedOut:false,nativeFailure:"interrupted"});
    expect(await h.caller.call(target,input({signal:abort.signal}))).toMatchObject({timedOut:false,nativeFailure:"interrupted"});
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });
});

it("places ordered native attachments after their v4 page labels", async () => {
  const h = harness();
  const validationFeedback = {checkName:"observation.pageNumber",fieldPath:"pages[1].pageNumber"};
  await h.caller.call(target, input({extractionVersion:4, validationFeedback,
    batchPages:[{pageNumber:7,image:image([1,2,3])},{pageNumber:9,image:image([4,5,6])}]}));
  const slot = "question";
  expect(payload(h).content.split("\n")).toEqual([
    JSON.stringify({version:4,mode:"page_batch",slot,pageNumbers:[7,9],validationFeedback}),
    JSON.stringify({slot,pageNumber:7}), "[Attached image 1]", JSON.stringify({slot,pageNumber:9}), "[Attached image 2]",
  ]);
  expect(payload(h).images).toEqual([{data:"AQID",mimeType:"image/png"},{data:"BAUG",mimeType:"image/png"}]);
});

it("sends attested ACP Vision labels and images in order; no key, fallback, or fabricated usage", async () => {
  const acpTarget = { ...target, kind: "antigravity-acp", thinking: "off", maxOutputTokens: null, temperature: null } as const;
  const { resolveKey, dispatch } = harness();
  const acp = vi.fn<import("../voice/formatter-caller.js").DispatchAcp>(async (data, before) => {
    await before?.();
    expect(data.instructions).toBe("synthetic vision prompt");
    expect(data.content.map(p => p.type)).toEqual(["text", "text", "image", "text", "image"]);
    expect(data.content.filter(p => p.type === "image").map(p => p.data)).toEqual(["AQID", "BAUG"]);
    return "{}";
  });
  const caller = createPageModelCaller(resolveKey, dispatch, acp);
  const before = vi.fn(async () => {});
  const args = input({ extractionVersion: 4, beforeAcpPrompt: before, batchPages: [
    { pageNumber: 7, image: image([1,2,3]) }, { pageNumber: 9, image: image([4,5,6]) }] });
  expect(await caller.call(acpTarget, args)).toMatchObject({ text: "{}", usage: null, status: null, stopReason: "stop" });
  for (const t of [{ ...acpTarget, temperature: 1 }, { ...acpTarget, inputModalities: ["text"] }])
    expect((await caller.call(t, args)).nativeFailure).toBe("unsupported");
  expect(before).toHaveBeenCalledOnce(); expect(acp).toHaveBeenCalledOnce();
  expect(dispatch).not.toHaveBeenCalled(); expect(resolveKey).not.toHaveBeenCalled();
});
