import { visionSchema } from "../test-support/vision-page.js";
import { describe, expect, it } from "vitest";
import { createPageModelCaller } from "./page-model-caller.js";
import { startFakeEndpoint, targetFor, goodReply, image } from "../test-support/vision-endpoint.js";

describe("the real pi-ai call seam against 127.0.0.1", () => {
  it.each(["question","scheme"] as const)("v4 %s sends only physical target data even with legacy hints supplied", async slot => {
    const endpoint = await startFakeEndpoint(() => ({status:200,text:'{"version":4,"fragments":[],"figures":[]}'}));
    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      extractionVersion:4,promptText:"physical-only prompt",image,slot,pageNumber:2,
      schemaBody:"LEGACY_SCHEMA",previousClosedUnitId:"1(a)",previousOpenUnitId:"1(b)",previousPageFailed:true,
      previousSectionHeading:"LEGACY_SECTION",previousSectionInstruction:"LEGACY_INSTRUCTION",
      failedPageRepair:{neighbors:[{pageNumber:1,image}]},
      validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"},
      signal:AbortSignal.timeout(5000),timeoutMs:60000,slowWarnMs:40000,
    });
    expect(result.stopReason).toBe("stop");
    const messages=endpoint.requests[0]!.body.messages as {role:string;content:string|{type:string;text?:string}[]}[];
    const parts=messages.find(m=>m.role==="user")!.content as {type:string;text?:string}[];
    expect(parts.map(p=>p.type)).toEqual(["text","image_url"]);
    expect(JSON.parse(parts[0]!.text!)).toEqual({version:4,slot,pageNumber:2,
      validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"}});
    expect(JSON.stringify(messages)).not.toContain("LEGACY_");
  });
  it.each(["question","scheme","retry","manual"] as const)("sends escaped schema reference on %s in data content", async mode => {
    const endpoint = await startFakeEndpoint(() => ({status:200,text:goodReply}));
    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const schema = visionSchema();
    const slot = mode === "question" ? "question" : "scheme";
    await caller.call(targetFor(endpoint.baseUrl), {
      promptText:"synthetic prompt",schemaBody:schema.body,image,slot,pageNumber:2,
      ...(mode === "retry" ? {failedPageRepair:{neighbors:[]}} : {}),
      ...(mode === "manual" ? {manualScheme:{unitId:"2",questionText:"Question",pages:[2],images:[image]}} : {}),
      signal:AbortSignal.timeout(5000),timeoutMs:60000,slowWarnMs:40000,
    });
    const messages=endpoint.requests[0]!.body.messages as {role:string;content:string|{type:string;text?:string}[]}[];
    const user=messages.find(m=>m.role==="user")!;
    expect(Array.isArray(user.content)).toBe(true);
    expect(user.content).toContainEqual({type:"text",text:"<exam_schema_context>\nFixture guide &amp; &lt;/exam_schema_context&gt;\n</exam_schema_context>"});
    expect(JSON.stringify(messages.filter(m=>m.role!=="user"))).not.toContain("Fixture guide");
  });
  it("sends failed-page repair with distinct target/context labels, including a locally blank neighbor", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));
    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const contextImage = { ...image, bytes: new Uint8Array([1,2,3]) };
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt", image, slot: "scheme", pageNumber: 2,
      failedPageRepair: { neighbors: [{ pageNumber:1,image:contextImage },{ pageNumber:3,image:null }] },
      signal: AbortSignal.timeout(5000), timeoutMs: 60000, slowWarnMs: 40000,
    });
    expect(result.stopReason).toBe("stop");
    const messages = endpoint.requests[0]!.body.messages as { content: { type: string; text?: string; image_url?: { url:string } }[] }[];
    const parts = messages.at(-1)!.content;
    expect(JSON.parse(parts[0]!.text!)).toMatchObject({ mode:"failed_page_repair",slot:"scheme",targetPageNumber:2,contextPageNumbers:[1,3] });
    expect(parts.slice(1).map(p=>p.type === "text" ? JSON.parse(p.text!) : p.image_url!.url)).toEqual([
      {role:"extraction_target",slot:"scheme",pageNumber:2}, `data:image/png;base64,${Buffer.from(image.bytes).toString("base64")}`,
      {role:"context_only",slot:"scheme",pageNumber:1}, "data:image/png;base64,AQID",
      {role:"context_only",slot:"scheme",pageNumber:3,blank:true},
    ]);
  });
  it("sends the key in an Authorization header and the image as an image part", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.stopReason).toBe("stop");
    expect(result.text).toBe(goodReply);
    expect(endpoint.requests).toHaveLength(1);

    const sent = endpoint.requests[0]!;
    expect(sent.authorization).toBe("Bearer sk-synthetic-dummy-key");
    // The images arrive as an OpenAI `image_url` content part carrying a data URL.
    const messages = sent.body.messages as { content: { type: string; image_url?: { url: string } }[] }[];
    const parts = messages.at(-1)!.content;
    expect(parts.map((part) => part.type)).toEqual(["text", "image_url"]);
    expect(parts[1]!.image_url!.url.startsWith("data:image/png;base64,")).toBe(true);

    // Usage comes from the endpoint's own numbers, and cost stays null because this
    // endpoint reports no pricing.
    expect(result.usage?.inputTokens).toBe(1234);
    expect(result.usage?.outputTokens).toBe(56);
    expect(result.usage?.cost).toBeNull();
    expect(result.status).toBe(200);
  });

  it("classifies a 401 as unauthorized and does not retry it", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 401 }));

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.stopReason).toBe("error");
    expect(result.status).toBe(401);
    expect(result.text).toBe("");
    expect(endpoint.requests).toHaveLength(1);
  });

  it("reports a 429 with its status so the taxonomy can back off", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 429, retryAfter: "1" }));

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.status).toBe(429);
    expect(result.stopReason).toBe("error");
  });

  it("an aborted signal surfaces as a timeout-classified stop, not a success", async () => {
    const endpoint = await startFakeEndpoint(() => "hang");

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(150),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.stopReason).not.toBe("stop");
  });

  it("a missing credential fails the call rather than sending an empty header", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));

    const caller = createPageModelCaller(async () => null);
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    }).catch((error: unknown) => ({ thrown: error }));

    // Either a thrown auth error or an error stop is acceptable; a 200 with the model
    // text would not be. The endpoint must not have been reached with a bad header.
    if ("thrown" in result) {
      expect(result.thrown).toBeDefined();
    } else {
      expect(result.stopReason).not.toBe("stop");
    }
    expect(endpoint.requests.every((r) => r.authorization !== "Bearer ")).toBe(true);
  });
});

it("sends separate ordered images with labels and bounded batch feedback", async () => {
  const endpoint = await startFakeEndpoint(() => ({status:200,text:"{}"}));
  const slot = "scheme";
  const validationFeedback = {checkName:"observation.box",fieldPath:"pages[1].fragments[0].box"};
  await createPageModelCaller(async () => "synthetic").call(targetFor(endpoint.baseUrl), {
    extractionVersion:4,promptText:"fixture",image,slot,pageNumber:2,validationFeedback,
    batchPages:[{pageNumber:2,image},{pageNumber:4,image:{...image,bytes:Uint8Array.of(4,5,6)}}],
    signal:AbortSignal.timeout(5000),timeoutMs:5000,slowWarnMs:4000,
  });
  const messages = endpoint.requests[0]!.body.messages as {content:{type:string;text?:string;image_url?:{url:string}}[]}[];
  expect(messages.at(-1)!.content.map(p => p.text ? JSON.parse(p.text) : p.image_url?.url)).toEqual([
    {version:4,mode:"page_batch",slot,pageNumbers:[2,4],validationFeedback},
    {slot,pageNumber:2},"data:image/png;base64,"+Buffer.from(image.bytes).toString("base64"),
    {slot,pageNumber:4},"data:image/png;base64,BAUG",
  ]);
});

it.each([
  ["observation.pageNumber", "$"],
  ["observation.pages", "$"],
  ["observation batch fields", "$"],
  ["observation.box", "pages[1].fragments[0].box"],
  ["observation.box", "pages[0]"],
])("omits batch-only feedback %s at %s from a single v4 request", async (checkName, fieldPath) => {
  const endpoint = await startFakeEndpoint(() => ({status:200,text:"{}"}));
  await createPageModelCaller(async () => "synthetic").call(targetFor(endpoint.baseUrl), {
    extractionVersion:4, promptText:"fixture", image, slot:"question", pageNumber:2,
    validationFeedback:{checkName,fieldPath}, signal:AbortSignal.timeout(5000), timeoutMs:5000, slowWarnMs:4000,
  });
  const messages = endpoint.requests[0]!.body.messages as {content:{text:string}[]}[];
  expect(JSON.parse(messages.at(-1)!.content[0]!.text)).toEqual({version:4,slot:"question",pageNumber:2});
});
