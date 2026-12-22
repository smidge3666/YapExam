import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import type { StoredAnswer } from "@shared/voice.js";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { parseSchemaText } from "../analysis/schema-parser.js";
import { writeSchema } from "../schema-service.js";
import { createGrader, prepareGrade, type GradeInput, type LinkedDiagram } from "./grader.js";
import { addSink } from "../logger.js";
import type { RoleRoutingTable } from "@shared/types.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import type { DispatchNative } from "../voice/formatter-caller.js";
import { schemaText, schema, unit, answer, flatUnit, item, flatReply, reply, setup, png } from "../test-support/grading-fixture.js";

describe("Pi native grading", () => {
  it("validates text grades and blocks uncertain diagram capability before dispatch", async () => {
    const paths = appPaths(await trackTempDir("native-grader-"));
    const route = { model: { providerId: "native", modelId: "listed" }, thinking: { kind: "preset" as const, level: "low" as const }, temperature: null, maxOutputTokens: null };
    const routing: RoleRoutingTable = { grader: route, vision: { ...route, model: { providerId: "native", modelId: "visual" } } };
    let raw = JSON.stringify(reply(prepareGrade(unit(), answer(), schema), ["LIGHT   ENERGY", "chlorophyll"]));
    let complete = true;
    let imageCapable = false;
    const send = vi.fn<DispatchNative>(async (_id, input, before) => {
      expect(input.content).toContain("<exam_schema_context>");
      expect(input.instructions).not.toContain(schema.body);
      await before?.();
      if (!complete) throw new NativeTransportFault("response");
      return { text: raw, usage: { inputTokens: 10, outputTokens: 2, reasoningTokens: null, cost: null } };
    });
    const credential = vi.fn(async () => { throw new Error("API key path must not be used"); });
    const call = createGrader({ paths, resourcesDir: join(process.cwd(), "resources"), global: () => routing,
      subject: async () => ({ roleOverrides: {} }), provider: () => ({ id: "native", kind: "pi-native", upstreamId: "openai", connectionState: "connected",
        models: [{ id: "listed", contextLength: 128_000, inputModalities: ["text"], metadataSource: "pi", thinkingLevels: ["low"] },
          { id: "visual", contextLength: 128_000, inputModalities: imageCapable ? ["text", "image"] : ["text"], metadataSource: "pi", thinkingLevels: ["low"] }] }), credential,
      dispatchNative: send });
    const input: GradeInput = { subjectId: "subject", unit: unit(), answer: answer(), schemaId: "general" };
    const invoke = (i = input) => call(i, new AbortController().signal, vi.fn());
    expect((await invoke()).finalMarks).toBe(1);
    expect(send.mock.calls[0]?.[1]).toMatchObject({ model: "listed" });
    complete = false;
    await expect(invoke()).rejects.toMatchObject({ code: E.GRADE_RESPONSE });
    complete = true;
    raw = '{"PRIVATE_REJECTED_KEY":"PRIVATE_REJECTED_VALUE"}';
    const logs: string[] = [];
    const detach = addSink({ write: line => { logs.push(line); } });
    try {
      await expect(invoke()).rejects.toMatchObject({ code: E.GRADE_RESPONSE, validationCheck: "response_shape" });
    } finally { detach(); }
    const diagnostics = logs.map(line => JSON.parse(line)).filter(row => row.scope === "grading.validation");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].context).toEqual({ code: E.GRADE_RESPONSE, validationCheck: "response_shape" });
    expect(JSON.stringify(diagnostics)).not.toMatch(/PRIVATE_REJECTED|chlorophyll|LIGHT/);
    const u = unit({ requiresVisualGrading: true, questionText: 'Explain <figure id="f1"/>', fragments: [{ pageKey: "q:01", box: [.1,.1,.8,.8] }] });
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
    const visual: GradeInput = { ...input, unit: u, diagrams: [{ figureId: "source-q", pageKey: "q:01", bytes, mimeType: "image/png", evidenceKind: "question" }, { figureId: "source-s", pageKey: "s:01", bytes, mimeType: "image/png", evidenceKind: "scheme" }] };
    await expect(invoke(visual)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    expect(send).toHaveBeenCalledTimes(3);
    imageCapable = true;
    raw = JSON.stringify(reply(prepareGrade(unit(), answer(), schema), ["LIGHT   ENERGY", "chlorophyll"]));
    expect((await invoke(visual)).finalMarks).toBe(1);
    expect(send.mock.calls[3]?.[1]).toMatchObject({ model: "visual", images: [{ data: bytes.toString("base64"), mimeType: "image/png" }, { data: bytes.toString("base64"), mimeType: "image/png" }] });
    expect(send.mock.calls[3]?.[1].content).toMatch(/Clean question source[^\n]*\n\[Attached image 1\][\s\S]*Clean scheme source[^\n]*\n\[Attached image 2\]/);
    // Practice uses the same prepared grading invocation and durable admission hook.
    const prepared = await call.prepare(input, [], "synthetic-practice-source");
    const receipt = vi.fn(async () => {});
    expect((await prepared.invoke([], new AbortController().signal, vi.fn(), receipt)).finalMarks).toBe(1);
    expect(receipt).toHaveBeenCalledOnce();
    expect(send.mock.calls[4]?.[1]).toMatchObject({ model: "listed" });
    for (const [kind, code] of [["permission", E.GRADE_ROUTE], ["entitlement", E.GRADE_ROUTE], ["allowance", E.GRADE_RESPONSE], ["rate_limited", E.GRADE_RESPONSE]] as const) {
      const fault = new NativeTransportFault(kind);
      send.mockRejectedValueOnce(fault);
      await expect(invoke()).rejects.toMatchObject({ code, message: fault.message });
    }
    expect(credential).not.toHaveBeenCalled();
  });
});

describe("Single call on a loopback provider", () => {
  function requestBody(request: Record<string, unknown>) {
    const messages = request.messages as {role: string; content: string | {type:string;text?:string}[]}[];
    const content = messages.find(m=>m.role==="user")!.content;
    const text = typeof content === "string" ? content : content.find(c=>c.type==="text")!.text!;
    return {text,body:JSON.parse(text.split("\n")[0]!)};
  }
  it("sends the printed question label and full scheme context independently of the target rubric, and hashes both", async () => {
    const f = await setup();
    const context = "General marking note: accept equivalent expressions.\n2(b) Neighboring rubric";
    const u = unit({printedUnitId:"5(c)(ii)"});
    const input = {...f.input,unit:u,paperSchemeContext:context};
    const first = await f.invoke(input);
    expect(requestBody(f.requests[0]!).body).toMatchObject({
      unitId:u.unitId,printedUnitId:"5(c)(ii)",paperSchemeContext:context,schemeText:u.rubric!.schemeText,
      questionText:u.questionText,studentAnswer:input.answer.finalText,effectiveMaxMarks:1,childAllocations:[],
    });
    const changedLabel = await f.invoke({...input,unit:{...u,printedUnitId:"5(c)(iii)"}});
    const changedContext = await f.invoke({...input,paperSchemeContext:context+"\nReject inconsistent units."});
    expect(new Set([first.gradingInputDigest,changedLabel.gradingInputDigest,changedContext.gradingInputDigest]).size).toBe(3);
    expect((await f.invoke(input)).gradingInputDigest).toBe(first.gradingInputDigest);
    expect(requestBody(f.requests[3]!).body).toEqual(requestBody(f.requests[0]!).body);
  });
  it("bounds optional context by escaped UTF-8 request bytes, preserving core and image metadata", async () => {
    const f = await setup();
    const diagrams:LinkedDiagram[] = [
      {pageKey:"q:01",figureId:"source-page-q:01",evidenceKind:"question",bytes:png,mimeType:"image/png"},
      {pageKey:"s:01",figureId:"source-page-s:01",evidenceKind:"scheme",bytes:png,mimeType:"image/png"},
    ];
    const u = unit({printedUnitId:"3(a)",requiresVisualGrading:true});
    const context = '猫🙂"\\\n'.repeat(30000);
    const input = {...f.input,unit:u,diagrams,paperSchemeContext:context};
    const first = await f.invoke(input);
    const {text,body} = requestBody(f.requests[0]!);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(128*1024);
    expect(body.paperSchemeContext.length).toBeGreaterThan(0);
    expect(body.paperSchemeContext.length).toBeLessThan(context.length);
    expect(context.startsWith(body.paperSchemeContext)).toBe(true);
    expect(body.paperSchemeContext).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(body).toMatchObject({printedUnitId:"3(a)",questionText:u.questionText,schemeText:u.rubric!.schemeText,
      studentAnswer:input.answer.finalText,effectiveMaxMarks:1,childAllocations:[]});
    expect(text).toContain("Clean source evidence in attachment order:");
    expect(JSON.stringify(f.requests[0])).toContain("Clean question source, q:01, page 1:");
    expect(JSON.stringify(f.requests[0])).toContain("Clean scheme source, s:01, page 2:");
    expect(text).toContain("<exam_schema_context>");
    const changed = await f.invoke({...input,paperSchemeContext:context+"different unseen tail"});
    expect(requestBody(f.requests[1]!).body).toEqual(body);
    expect(changed.gradingInputDigest).not.toBe(first.gradingInputDigest);
    const oversize = {...input,unit:{...u,questionText:"Q".repeat(128*1024),requiresVisualGrading:false}};
    await expect(f.call.prepare(oversize,[],"test-source")).rejects.toMatchObject({code:E.GRADE_RUBRIC});
    expect(f.requests).toHaveLength(2);
  });
  it("omits optional context when the core exactly fills the text budget", async () => {
    const f = await setup();
    await f.invoke();
    const baseline = requestBody(f.requests[0]!);
    const questionText = f.input.unit.questionText + "Q".repeat(128*1024-Buffer.byteLength(baseline.text));
    const input = {...f.input,unit:{...f.input.unit,questionText},paperSchemeContext:"General note"};
    await f.invoke(input);
    const {text,body} = requestBody(f.requests[1]!);
    expect(Buffer.byteLength(text)).toBe(128*1024);
    expect(body).toEqual({...baseline.body,questionText});
    expect(body).not.toHaveProperty("paperSchemeContext");
    expect(f.requests).toHaveLength(2);
  });
  it("admits up to sixteen total images, counting the submitted handwritten answer", async () => {
    const f = await setup();
    const diagrams: LinkedDiagram[] = Array.from({length:16},(_,i)=>({
      pageKey:i===15 ? "s:01" : "q:01",figureId:`region-${i}`,
      evidenceKind:i===15 ? "scheme" : "question",bytes:png,mimeType:"image/png",
    }));
    const input = {...f.input,unit:unit({requiresVisualGrading:true}),diagrams};
    await expect(f.invoke(input)).resolves.toMatchObject({finalMarks:1});
    expect(f.requests).toHaveLength(1);
    await expect(f.invoke({...input,diagrams:[...diagrams,{...diagrams[0]!,figureId:"extra"}]})).rejects.toMatchObject({code:E.GRADE_IMAGE});
    const handwritten:StoredAnswer = {...answer(""),inputBasis:"handwriting",handwritingImage:{
      pngBase64:png.toString("base64"),sha256:createHash("sha256").update(png).digest("hex"),
    }};
    await expect(f.invoke({...input,answer:handwritten})).rejects.toMatchObject({code:E.GRADE_IMAGE});
    await expect(f.invoke({...input,answer:handwritten,diagrams:diagrams.slice(1)})).resolves.toMatchObject({finalMarks:1});
    expect(f.requests).toHaveLength(2);
  });
  it("forces visual grading for typed answers and refuses unclassified legacy units", async () => {
    const f = await setup();
    const baseline = await f.invoke();
    const diagrams: LinkedDiagram[] = [
      { pageKey: "q:01", figureId: "q", evidenceKind: "question", bytes: png, mimeType: "image/png" },
      { pageKey: "s:01", figureId: "s", evidenceKind: "scheme", bytes: png, mimeType: "image/png" },
    ];
    await writeSchema(f.paths, f.resourcesDir, "general", schemaText.replace("language: en", "language: en\nvisionGrading: true"));
    await expect(f.invoke()).rejects.toMatchObject({code:E.GRADE_IMAGE});
    await expect(f.invoke({...f.input, unit:unit({requiresVisualGrading:undefined}), diagrams})).rejects.toMatchObject({code:E.GRADE_REVIEW});
    const forced = await f.invoke({...f.input, diagrams});
    expect(forced.gradingInputDigest).not.toBe(baseline.gradingInputDigest);
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]).toMatchObject({model:"visual"});
    expect(JSON.stringify(f.requests[1]).split(png.toString("base64"))).toHaveLength(3);
    f.setImage(false);
    await expect(f.invoke({...f.input, diagrams})).rejects.toMatchObject({code:E.GRADE_IMAGE});
    expect(f.requests).toHaveLength(2);
  });
  it("sends the saved image as the sole answer, separately from both clean sources", async () => {
    const f = await setup();
    const diagrams: LinkedDiagram[] = [
      { pageKey: "q:01", figureId: "q", evidenceKind: "question", bytes: png, mimeType: "image/png" },
      { pageKey: "s:01", figureId: "s", evidenceKind: "scheme", bytes: png, mimeType: "image/png" },
    ];
    const ink = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgZGIGAAAOAAfXb+R4AAAAAElFTkSuQmCC", "base64");
    const image = (bytes:Buffer):StoredAnswer => ({...answer(""), inputBasis:"handwriting", handwritingImage:{pngBase64:bytes.toString("base64"),sha256:createHash("sha256").update(bytes).digest("hex")}});
    const submitted = image(ink);
    const first = await f.invoke({...f.input, answer:submitted, diagrams});
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]).toMatchObject({model:"visual"});
    const request = JSON.stringify(f.requests[0]);
    expect(request.split(ink.toString("base64"))).toHaveLength(2);
    expect(request.split(png.toString("base64"))).toHaveLength(3);
    expect(request).toContain('Submitted student answer (composited paper and ink)');
    expect(request).toContain('Clean question source');
    expect(request).toContain('Clean scheme source');
    expect(request).not.toMatch(/PRIVATE_RAW|PRIVATE_NORMALIZED/);
    const second = await f.invoke({...f.input, answer:image(png), diagrams});
    expect(second.gradingInputDigest).not.toBe(first.gradingInputDigest);
    await expect(f.invoke({...f.input, answer:{...submitted, handwritingImage:undefined}, diagrams})).rejects.toMatchObject({code:E.GRADE_IMAGE});
    await expect(f.invoke({...f.input, answer:{...submitted, handwritingImage:{...submitted.handwritingImage!,sha256:"0".repeat(64)}}, diagrams})).rejects.toMatchObject({code:E.GRADE_IMAGE});
    await expect(f.invoke({...f.input, answer:submitted, diagrams:diagrams.slice(0,1)})).rejects.toMatchObject({code:E.GRADE_IMAGE});
    expect(f.requests).toHaveLength(2);
  });
  it("changes grade identity for child allocations and scheme text; blocks unresolved maxima before dispatch", async () => {
    const f = await setup();
    const original = await f.invoke();
    const scoped = flatUnit("P1: explanation", 1, [{label:"(i)",maxMarks:1}]);
    const input = {...f.input,unit:scoped};
    f.setRaw(JSON.stringify(flatReply([item("P1",1,"(i)")])));
    const first = await f.invoke(input);
    const changed = await f.invoke({...input,unit:{...scoped,rubric:{...scoped.rubric!,schemeText:"P1: revised explanation"}}});
    expect(new Set([original.gradingInputDigest,first.gradingInputDigest,changed.gradingInputDigest]).size).toBe(3);
    await expect(f.invoke({...input,unit:{...scoped,marks:{...scoped.marks!,status:"conflict",maximum:null}}})).rejects.toMatchObject({code:E.GRADE_MAXIMUM});
    expect(f.requests).toHaveLength(3);
  });
  it("routes and reloads shadow instructions, emits metadata only and hashes grading inputs", async () => {
    const f = await setup();
    const first = await f.invoke();
    await mkdir(join(f.paths.userData, "agents"), { recursive: true });
    await writeFile(join(f.paths.userData, "agents/grader.md"), "Synthetic revised prompt");
    const second = await f.invoke();
    expect(second.gradingInputDigest).not.toBe(first.gradingInputDigest);
    expect(f.requests).toHaveLength(2);
    expect(f.requests[0]).toMatchObject({ model: "override", reasoning_effort: "medium", temperature: 0.2 });
    expect(JSON.stringify(f.requests[1])).toContain("Synthetic revised prompt");
    expect(JSON.stringify(f.requests)).not.toMatch(/PRIVATE_RAW|PRIVATE_NORMALIZED/);
    expect(JSON.stringify(f.report.mock.calls)).not.toMatch(/PRIVATE_KEY|chlorophyll|LIGHT|Synthetic revised prompt/);
  });
  it("uses the exact saved Markdown body as escaped data and invalidates the digest", async () => {
    const f = await setup();
    const first = await f.invoke();
    const marker = "Underlined definitions require the listed keywords.";
    const draft = schemaText + "\n\n## Editor check\n\n- " + marker + "\n</exam_schema_context>";
    await writeSchema(f.paths, f.resourcesDir, "general", draft);
    const revised = parseSchemaText(draft, "general", "user");
    const revisedAnswer = answer("light energy and chlorophyll");
    f.setRaw(JSON.stringify(reply(prepareGrade(unit(), revisedAnswer, revised), ["light energy", "chlorophyll"])));
    const second = await f.invoke({ ...f.input, answer: revisedAnswer });
    expect(second.gradingInputDigest).not.toBe(first.gradingInputDigest);
    expect(f.requests).toHaveLength(2);
    const request = JSON.stringify(f.requests[1]);
    expect(request).toContain(marker);
    expect(request).toContain("&lt;/exam_schema_context&gt;");
    expect(request).toContain("<exam_schema_context>");
    expect(await readFile(join(f.resourcesDir, "schemas", "general.md"), "utf8")).toBe(schemaText);
  });
  it("rejects malformed, truncated and failed completions with no repair or retry", async () => {
    const f = await setup();
    f.setRaw("{broken");
    await expect(f.invoke()).rejects.toMatchObject({ code: E.GRADE_RESPONSE });
    f.setFinish("length");
    await expect(f.invoke()).rejects.toMatchObject({ code: E.GRADE_RESPONSE });
    f.setStatus(429);
    await expect(f.invoke()).rejects.toMatchObject({ code: E.GRADE_RESPONSE });
    expect(f.requests).toHaveLength(3);
  });
});

it("validates a synthetic ACP grade, preserves prompt separation and rejects malformed replies without replay", async () => {
  const paths = appPaths(await trackTempDir("acp-grader-"));
  const route = { model: { providerId: "antigravity-acp", modelId: "synthetic" }, thinking: { kind: "preset", level: "off" },
    temperature: null, maxOutputTokens: null } as const;
  let raw = JSON.stringify(reply(prepareGrade(unit(), answer(), schema), ["LIGHT ENERGY", "chlorophyll"]));
  const send = vi.fn<import("../voice/formatter-caller.js").DispatchAcp>(async (input, before) => {
    expect(input.instructions).not.toContain(schema.body);
    expect(JSON.stringify(input.content)).toContain("<exam_schema_context>");
    await before?.();
    return raw;
  });
  const key = vi.fn(async () => { throw Error("must not read credentials"); });
  const call = createGrader({ paths, resourcesDir: join(process.cwd(), "resources"), global: () => ({ grader: route }),
    subject: async () => ({ roleOverrides: {} }), provider: id => ({ kind: "antigravity-acp", id, connectionState: "connected",
      models: [{ id: "synthetic", contextLength: null, inputModalities: ["text"] }] }), credential: key, dispatchAcp: send });
  const args: GradeInput = { subjectId: "subject", unit: unit(), answer: answer(), schemaId: "general" };
  expect((await call(args, new AbortController().signal, vi.fn())).finalMarks).toBe(1);
  raw = "malformed";
  await expect(call(args, new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: E.GRADE_RESPONSE });
  expect(send).toHaveBeenCalledTimes(2); expect(key).not.toHaveBeenCalled();
});
