import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { SessionAnalysisService, gradingNoticeTitle, gradingReviewNotice } from "../analysis/session-analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { sessionDir } from "../paths.js";
import { sha256File } from "../fs.js";
import { AnalyzePageTask, initialPage } from "../analysis/page-task.js";
import { bindPageObservation } from "../analysis/page-validation.js";
import { buildStructureSnapshot } from "../analysis/paper-structure-snapshot.js";
import { verifyStructure } from "../analysis/paper-structure-validation.js";
import { assembleStructure } from "../analysis/paper-structure-assembler.js";
import { reconcileStructure } from "../analysis/structure-projection.js";
import type { PageDoc } from "../analysis/analysis-docs.js";
import { ManualSchemeDoc, repairKey, saveScheme } from "../analysis/manual-scheme.js";
import { visionPage } from "../test-support/vision-page.js";
import { GradeDoc, gradeKey, linksFor, linksForVisual } from "./grade-task.js";
import type { VoiceHost } from "../voice/answer-service.js";
import type { Box, ManualQuestion, PageUnit, Observation } from "@shared/analysis.js";
import type { IpcRequest } from "@shared/ipc.js";
import { mkdir, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { answerSheetFragment } from "@shared/ink-regions.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { StoredAnswer } from "@shared/voice.js";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { parseSchemaText } from "../analysis/schema-parser.js";
import { writeSchema } from "../schema-service.js";
import { createGrader, prepareGrade, validateGrade, visualGradeRequired, type GradeInput, type LinkedDiagram } from "./grader.js";
import { addSink } from "../logger.js";
import type { RoleRoutingTable } from "@shared/types.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import type { DispatchNative } from "../voice/formatter-caller.js";

const schemaText = await readFile(join(process.cwd(), "resources/schemas/spm-science-en.md"), "utf8");
const schema = parseSchemaText(schemaText, "spm-science-en", "bundled");
const unit = (override: Partial<GradableUnit> = {}): GradableUnit => ({
  ...emptyUnit("1(a)"), runId: "run", sectionTag: "B", questionText: "Explain.", requiresVisualGrading: false,
  marks: {status:"resolved", maximum:1, source:"agreement", children:[], shared:false, questionMaximum:1, schemeMaximum:1, childrenMaximum:null},
  rubric: {contractVersion:3,unitId:"1(a)",schemeText:"P1: **light energy** [1]\nP2: chlorophyll [1]",fragments:[],completeness:"complete", marks:{status:"resolved", maximum:1, source:"agreement", questionMaximum:1, schemeMaximum:1, childrenMaximum:null}},
  ...override,
});
const answer = (finalText = "LIGHT   ENERGY and chlorophyll"): StoredAnswer => ({
  runId: "run", unitId: "1(a)", revision: 1, finalText, answered: true, submissionId: "submission",
  rawTranscript: "PRIVATE_RAW", normalizedText: "PRIVATE_NORMALIZED", segments: [], formatId: null,
  committedAt: 1, language: { status: "unassessed", basis: "typed_only", policyDigest: "synthetic", language: "en", totalWords: 0, taggedWords: 0, foreignWords: 0, proceeded: false },
});
const resolved = (maximum = 1, children: {label: string; maxMarks: number | null}[] = []) => ({
  status: "resolved" as const, maximum, source: "agreement" as const, children, shared: false,
  questionMaximum: maximum, schemeMaximum: maximum, childrenMaximum: null,
});
const flatUnit = (schemeText = "P1: **light energy** [1]", maximum = 1, children: {label: string; maxMarks: number | null}[] = []) => {
  const marks = resolved(maximum, children);
  return unit({ marks, rubric: { contractVersion: 3, unitId: "1(a)", schemeText, fragments: [], completeness: "complete", marks } });
};
const item = (id: string, awardedMarks = 1, scope: string | null = null, availableMarks = 1) => ({ id, scope, availableMarks, awardedMarks, reason: "Equivalent notation or meaning" });
const flatReply = (items = [item("P1")], totalAward = items.reduce((n, i) => n + i.awardedMarks, 0)) => ({ status: "graded", items, totalAward, confidence: 0.8 });
describe("v4 verified source grading", () => {
  const box = (y: number): Box => [.1, y, .5, .1];
  const fragment = (markdown: string, y: number, figureRefs: string[] = []): Observation => ({
    printedLabel: null, markdown, box: box(y), kind: "text", marks: null,
    requiresVisualGrading: figureRefs.length > 0, figureRefs,
  });
  function page(slot: "question" | "scheme", pageNumber: number, fragments: Observation[], figure = false): PageDoc {
    const pageKey = (slot === "question" ? "q:" : "s:") + String(pageNumber).padStart(2,"0");
    return {...initialPage({slot,runId:"run",pageNumber,pageKey},1), extractionVersion:4, status:"committed",
      observation:bindPageObservation({version:4,fragments,
        figures:figure ? [{id:"diagram",caption:null,box:box(.7)}] : []}, {slot,runId:"run",pageNumber,attempt:1})};
  }
  const ref = (p: PageDoc, partIndex: number) => ({ pageKey:p.pageKey, pageNumber:p.pageNumber, partIndex,
    fragmentId:p.observation!.fragments[partIndex]!.fragmentId, box:p.observation!.fragments[partIndex]!.box });
  function fixture() {
    const q1 = page("question",1,[fragment("Shared context",.1),fragment("Explain.",.3,["diagram"])],true);
    const q2 = page("question",2,[fragment("Alternate language",.2),fragment("Give a reason.",.4)]);
    const s1 = page("scheme",1,[fragment("First marking point",.1),fragment("Second marking point",.4)]);
    const s2 = page("scheme",2,[fragment("Third marking point",.2,["diagram"])],true);
    const fragments = [ref(q1,1),ref(q2,0),ref(q2,1)], schemeRegions = [ref(s1,0),ref(s1,1),ref(s2,0)];
    const u = unit({printedUnitId:"Opaque label",structureRevision:"revision",questionText:"Shared context\nExplain.\nGive a reason.",
      fragments, stimulusSources:[ref(q1,0)], schemeRegions, requiresVisualGrading:true,
      duplicateSources:[{...ref(q2,0),canonicalFragmentId:ref(q1,1).fragmentId,slot:"question",reason:"bilingual_alias"}],
      rubric:{...unit().rubric!,contractVersion:4,schemeText:"First marking point\nSecond marking point\nThird marking point",
        fragments:schemeRegions.map(({box: _box,...r})=>r)}});
    return {u,pages:[q1,q2,s1,s2]};
  }
  it("deduplicates verified full pages in physical order, with questions before schemes", () => {
    const {u,pages}=fixture();
    const links=linksForVisual(u,[...pages].reverse());
    expect(links.map(l=>[l.evidenceKind,l.pageKey,l.box])).toEqual([
      ["question","q:01",[0,0,1,1]],["question","q:02",[0,0,1,1]],
      ["scheme","s:01",[0,0,1,1]],["scheme","s:02",[0,0,1,1]]]);
    expect(new Set(links.map(l=>l.figureId)).size).toBe(4);
    expect(linksForVisual(u,pages)).toEqual(links);
    expect(prepareGrade(u,answer(),schema).schemeText).toBe(u.rubric!.schemeText);
    expect(()=>prepareGrade({...u,structureReview:"identity_conflict"},answer(),schema)).toThrow(E.GRADE_REVIEW);
    expect(()=>prepareGrade({...u,marks:{...u.marks!,maximum:1.5}},answer(),schema)).toThrow(E.GRADE_REVIEW);
  });
  it("fails closed on wrong observation ID, index, box, lane and rubric order", () => {
    for (const change of [
      (u:GradableUnit)=>{u.fragments[0]!.fragmentId="wrong"},
      (u:GradableUnit)=>{u.fragments[0]!.partIndex=0},
      (u:GradableUnit)=>{u.stimulusSources![0]!.box=box(.2)},
      (u:GradableUnit)=>{u.fragments[0]!.pageKey="s:01"},
      (u:GradableUnit)=>{u.duplicateSources![0]!.canonicalFragmentId="wrong"},
      (u:GradableUnit)=>{u.schemeRegions![0]!.partIndex=1},
      (u:GradableUnit)=>{u.rubric!.fragments.reverse()},
      (u:GradableUnit)=>{u.questionText="Invented"},
    ]) {
      const {u,pages}=fixture(); change(u);
      expect(()=>linksForVisual(u,pages)).toThrow(E.GRADE_IMAGE);
    }
  });
  it("excludes blank detached regions, retains verified visual answer regions and routes them through vision", () => {
    const {u,pages}=fixture();
    const q3 = page("question",3,[
      {...fragment("Answer:",.1),kind:"answer_space"},
      {...fragment("Printed graph grid",.4),kind:"answer_space",requiresVisualGrading:true},
    ]);
    const q4 = page("question",4,[{...fragment("Blank answer",.1),kind:"answer_space"}]);
    const blank = {...ref(q3,0),requiresVisualGrading:false};
    const grid = {...ref(q3,1),requiresVisualGrading:true};
    u.answerSpaces = [blank,grid,{...ref(q4,0),requiresVisualGrading:false}];
    u.requiresVisualGrading = false;
    expect(visualGradeRequired(u,answer(),schema)).toBe(true);
    const links = linksForVisual(u,[...pages,q3,q4]);
    expect(links.filter(l=>l.evidenceKind==="question").map(l=>[l.pageKey,l.box])).toEqual([
      ["q:01",[0,0,1,1]],["q:02",[0,0,1,1]],["q:03",[0,0,1,1]],
    ]);
    expect(links.some(l=>l.pageKey===q4.pageKey)).toBe(false);
    expect(()=>linksForVisual({...u,answerSpaces:[{...grid,requiresVisualGrading:false}]},[...pages,q3])).toThrow(E.GRADE_IMAGE);
    expect(()=>linksForVisual(u,pages)).toThrow(E.GRADE_IMAGE);
    expect(visualGradeRequired({...u,answerSpaces:[blank]},answer(),schema)).toBe(false);
  });
  it("verifies explicit manual geometry before attaching its full pages", () => {
    const {u,pages}=fixture();
    const region={pageNumber:4,box:box(.1)};
    const manualQuestion:ManualQuestion={revision:"r",unitId:u.unitId,originalUnitId:u.unitId,
      regions:[region],stimulusRegions:[],contextComplete:true,requiresVisualGrading:true,
      content:{printedUnitId:"Opaque label",questionText:"Corrected question",questionMarks:1}};
    const corrected:GradableUnit={...u,manualQuestion,questionText:manualQuestion.content.questionText,
      fragments:[{pageKey:"q:04",box:region.box}],duplicateSources:[],
      manualScheme:{revision:"s",regions:[region],content:{schemeText:"Corrected scheme",schemeMaxMarks:1}},
      schemeRegions:[region],rubric:{...u.rubric!,schemeText:"Corrected scheme",fragments:[]}};
    expect(linksForVisual(corrected,pages).map(l=>[l.pageKey,l.box])).toEqual([
      ["q:01",[0,0,1,1]],["q:04",[0,0,1,1]],["s:04",[0,0,1,1]]]);
    expect(()=>linksForVisual({...corrected,fragments:[{pageKey:"q:04",box:box(.2)}]},pages)).toThrow(E.GRADE_IMAGE);
  });
});
const reply = (_p: ReturnType<typeof prepareGrade>, spans: (string | null)[], points: number[] = spans.map((x,i) => x && i === 0 ? 1 : 0)) => flatReply(points.map((n, i) => item("P" + (i + 1), n)));
describe("contract 3 flat grading", () => {
  it("blocks even text grading when manual question context is incomplete", () => {
    const manualQuestion: ManualQuestion = {revision:"r",unitId:"1(a)",originalUnitId:"1(a)",content:{printedUnitId:"1(a)",questionText:"Explain.",questionMarks:1},regions:[{pageNumber:2,box:[.1,.1,.5,.4]}],stimulusRegions:[],requiresVisualGrading:false,contextComplete:false};
    expect(() => prepareGrade(unit({manualQuestion}), answer(), schema)).toThrow(E.GRADE_REVIEW);
    expect(() => prepareGrade(unit({manualQuestion:{...manualQuestion,contextComplete:true}}), answer(), schema)).not.toThrow();
  });
  const p = (u = flatUnit()) => prepareGrade(u, answer("normalized equivalent"), schema);
  it("accepts equivalent reasoning and candidate points exceeding cap with net awards", () => {
    expect(validateGrade(p(), flatReply([item("P1"), item("P2", 0)]))).toMatchObject({ finalMarks: 1, awardedMarks: 1, schemeMaxMarks: 1 });
    expect(validateGrade(p(), flatReply([item("P1", 0)]))).toMatchObject({ finalMarks: 0 });
  });
  it("ports the Johor Q2(d) retained literal, equivalent-math and final-only probes", () => {
    // Source-backed minimal witness, not a complete transcription of the printed row.
    // Historical diagnostic: tmp/schema-qa/closure/retained-validator.ts.
    const u = flatUnit("M1: 72 / 24 = 3 [1]\nM2: 80 × (1/2)³ = **10 g** [1]\nM2 = 0 if M1 = 0", 2);
    for (const text of ["72/24 = 3; 10 g", "72/24 = 3; 80×(1/2)^3 = 10 g"]) {
      const prepared = prepareGrade(u, answer(text), schema);
      expect(validateGrade(prepared, flatReply([item("M1"), item("M2")])).finalMarks).toBe(2);
    }
    const finalOnly = prepareGrade(u, answer("10 g"), schema);
    expect(validateGrade(finalOnly, flatReply([item("M1",0),item("M2",0)])).finalMarks).toBe(0);
    expect(() => validateGrade(finalOnly, flatReply([item("M1",0),item("M2",1)]))).toThrow(E.GRADE_RESPONSE);
  });
  it("accepts Any 2 of 4 net awards and rejects both overcap representations", () => {
    const prepared = p(flatUnit("P1 [1]\nP2 [1]\nP3 [1]\nP4 [1]\nAny 2 [Max 2]",2));
    const valid = [item("P1"),item("P2"),{...item("P3",0),reason:"Correct; cap reached"},{...item("P4",0),reason:"Correct; cap reached"}];
    expect(validateGrade(prepared,flatReply(valid)).finalMarks).toBe(2);
    const all = [item("P1"),item("P2"),item("P3"),item("P4")];
    for (const total of [2,4]) expect(() => validateGrade(prepared,flatReply(all,total))).toThrow(E.GRADE_RESPONSE);
  });
  it("accepts a mocked anchorless polymer answer and unknown answer, but refuses blank input", () => {
    const u = flatUnit("P1: Recycle / Reuse plastic [1]\nP2: Reduce waste or new polymer production [1]",2);
    expect(validateGrade(prepareGrade(u,answer("Reuse the plastic so less waste goes to landfill."),schema),flatReply([item("P1"),item("P2")])).finalMarks).toBe(2);
    expect(validateGrade(prepareGrade(u,answer("I do not know."),schema),flatReply([item("P1",0),item("P2",0)])).finalMarks).toBe(0);
    expect(() => prepareGrade(u,answer("   "),schema)).toThrow(E.GRADE_STALE);
  });
  it("rejects invalid arithmetic, cap, duplicate IDs, fractional marks and extra keys", () => {
    for (const r of [flatReply([item("P1"), item("P2")]), flatReply([item("P1")], 0), flatReply([item("P1", 2)]), flatReply([item("P1", .5)]), flatReply([item("P1"), item("P1", 0)]), {...flatReply(), confidence: NaN}, {...flatReply(), deduction: 0}])
      expect(() => validateGrade(p(), r)).toThrow(E.GRADE_RESPONSE);
  });
  it("distinguishes total format from arithmetic mismatch without relaxing cap or dependency checks", () => {
    const prepared = p(flatUnit("M1: working [1]\nM2: result [1]\nM2 = 0 if M1 = 0", 2));
    const items = [item("M1"),item("M2")];
    expect(validateGrade(prepared,flatReply(items,2)).finalMarks).toBe(2);
    for (const totalAward of ["2",null,1.5,-1,1001,NaN])
      expect(() => validateGrade(prepared,{...flatReply(items),totalAward})).toThrow(expect.objectContaining({code:E.GRADE_RESPONSE,validationCheck:"total_award_format"}));
    for (const total of [0,1,3])
      expect(() => validateGrade(prepared,flatReply(items,total))).toThrow(expect.objectContaining({code:E.GRADE_RESPONSE,validationCheck:"total_award_sum_mismatch"}));
    expect(() => validateGrade(p(),flatReply(items))).toThrow(expect.objectContaining({validationCheck:"unit_cap"}));
    expect(() => validateGrade(p(flatUnit("P1 [2]",2,[{label:"(i)",maxMarks:1}])),flatReply([item("P1",2,"(i)",2)]))).toThrow(expect.objectContaining({validationCheck:"child_cap"}));
    expect(() => validateGrade(prepared,flatReply([item("M1",0),item("M2")]))).toThrow(expect.objectContaining({validationCheck:"dependency"}));
  });
  it("enforces independently known child caps and rejects unknown or empty scope", () => {
    const scoped = p(flatUnit("P1; P2", 3, [{label: "(i)", maxMarks: 1}, {label: "(ii)", maxMarks: 2}]));
    expect(validateGrade(scoped, flatReply([item("P1", 1, "(i)"), item("P2", 1, "(ii)")])).childSubtotals).toEqual([{label:"(i)",marks:1},{label:"(ii)",marks:1}]);
    for (const items of [[item("P1", 1, "")], [item("P1", 1, "(iii)")], [item("P1", 2, "(i)", 2)], [item("P1", 1, null)]]) expect(() => validateGrade(scoped, flatReply(items))).toThrow(E.GRADE_RESPONSE);
  });
  it("checks only clean literal mark dependencies", () => {
    const source = "M1: working [1]\nM2: result [1]\nM2 = 0 if M1 = 0";
    const dep = p(flatUnit(source, 2));
    for (const [m1,m2] of [[0,0],[1,0],[1,1]]) expect(validateGrade(dep, flatReply([item("M1",m1),item("M2",m2)])).finalMarks).toBe(m1!+m2!);
    expect(() => validateGrade(dep, flatReply([item("M1",0),item("M2")]))).toThrow(E.GRADE_RESPONSE);
    expect(validateGrade(p(flatUnit(source + "\nM2: another method", 2)), flatReply([item("M1",0),item("M2")])).finalMarks).toBe(1);
    expect(validateGrade(dep, flatReply([item("Method 1 M2")])).finalMarks).toBe(1);
  });
  it("blocks incomplete and unresolved schemes and handles explicit review", () => {
    const u = flatUnit();
    expect(() => p({...u, rubric: {...u.rubric!, completeness: "incomplete"}})).toThrow(E.GRADE_RUBRIC);
    expect(() => p({...u, marks: {...u.marks!, status: "conflict", maximum: null}})).toThrow(E.GRADE_MAXIMUM);
    expect(() => validateGrade(p(), {status:"needs_review",reason:"Source unreadable"})).toThrow(E.GRADE_REVIEW);
    expect(() => validateGrade(p(), {status:"needs_review",reason:""})).toThrow(E.GRADE_RESPONSE);
  });
});

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });
async function setup() {
  const paths = appPaths(await trackTempDir("spm5a-"));
  const resourcesDir = join(process.cwd(), "resources");
  const requests: Record<string, unknown>[] = [];
  let raw = JSON.stringify(reply(prepareGrade(unit(), answer(), schema), ["LIGHT   ENERGY", "chlorophyll"]));
  let finish = "stop", status = 200;
  let gate: Promise<void> | undefined;
  let gateAfter = 0;
  const server = createServer(async (req, res) => {
    let body = "";
    req.setEncoding("utf8");
    for await (const c of req) body += c;
    requests.push(JSON.parse(body));
    if (requests.length > gateAfter) await gate;
    if (res.destroyed) return;
    if (status !== 200) { res.writeHead(status); res.end("PRIVATE_PROVIDER_ERROR"); return; }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const prefix = { id: "test", object: "chat.completion.chunk", created: 1, model: "grader" };
    res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: { role: "assistant", content: raw }, finish_reason: null }] }) + "\n\n");
    res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 4, completion_tokens: 2 } }) + "\n\n");
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const url = "http://127.0.0.1:" + (server.address() as { port: number }).port + "/v1";
  let image = true;
  const routing: RoleRoutingTable = { grader: { model: { providerId: "local", modelId: "grader" }, thinking: { kind: "preset", level: "low" }, temperature: 0.2, maxOutputTokens: 512 }, vision: { model: { providerId: "local", modelId: "visual" }, thinking: { kind: "preset", level: "low" }, temperature: 0.1, maxOutputTokens: 512 } };
  const call = createGrader({ paths, resourcesDir, global: () => routing, subject: async () => ({ roleOverrides: {
    grader: { model: { providerId: "local", modelId: "override" }, thinking: null, temperature: null, maxOutputTokens: null },
  } }), provider: () => ({ id: "local", baseUrl: url, thinkingLevelMap: { low: "medium" }, models: [
    { id: "override", contextLength: 4096, inputModalities: image ? ["text", "image"] : ["text"] },
    { id: "visual", contextLength: 4096, inputModalities: image ? ["text", "image"] : ["text"] },
  ] }), credential: async () => "PRIVATE_KEY", timeoutMs: 1000, fetch: (input, init) => {
    if (!String(input instanceof Request ? input.url : input).startsWith(url + "/")) throw new Error("external fetch forbidden");
    return fetch(input, init);
  } });
  const input: GradeInput = { subjectId: "subject", unit: unit(), answer: answer(), schemaId: "spm-science-en" };
  const report = vi.fn();
  return { paths, requests, input, report, call, url, resourcesDir, invoke: (i = input) => call(i, new AbortController().signal, report),
    setRaw: (s: string) => { raw = s; }, setFinish: (s: string) => { finish = s; },
    setImage: (v: boolean) => { image = v; }, hold: (after = 0) => { gateAfter = after; let release!: () => void; gate = new Promise<void>(resolve => { release = resolve; }); return () => { release(); gate = undefined; }; }, setStatus: (v: number) => { status = v; } };
}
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
    const input: GradeInput = { subjectId: "subject", unit: unit(), answer: answer(), schemaId: "spm-science-en" };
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

describe("5a single call on a loopback provider", () => {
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
    await writeSchema(f.paths, f.resourcesDir, "spm-science-en", schemaText.replace("language: en", "language: en\nvisionGrading: true"));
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
    await writeSchema(f.paths, f.resourcesDir, "spm-science-en", draft);
    const revised = parseSchemaText(draft, "spm-science-en", "user");
    const revisedAnswer = answer("light energy and chlorophyll");
    f.setRaw(JSON.stringify(reply(prepareGrade(unit(), revisedAnswer, revised), ["light energy", "chlorophyll"])));
    const second = await f.invoke({ ...f.input, answer: revisedAnswer });
    expect(second.gradingInputDigest).not.toBe(first.gradingInputDigest);
    expect(f.requests).toHaveLength(2);
    const request = JSON.stringify(f.requests[1]);
    expect(request).toContain(marker);
    expect(request).toContain("&lt;/exam_schema_context&gt;");
    expect(request).toContain("<exam_schema_context>");
    expect(await readFile(join(f.resourcesDir, "schemas", "spm-science-en.md"), "utf8")).toBe(schemaText);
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
  it("sends SBP apparatus and graph to both child addresses; printed-label collisions authorize no call", async () => {
    const f = await setup();
    const stemPages = [21,22].map(n => {
      const pageKey = "q:"+n;
      const refs = n === 21 ? ["f1","f2"] : ["f1"];
      const page = { ...initialPage({ slot:"question",runId:"run",pageKey,pageNumber:n },1),
        ...visionPage("question",{unitId:"10",questionMarks:null,stimulusOnly:true,figureRefs:refs,
          questionText:refs.map(id => '<figure id="'+id+'"/>').join(" ")}),status:"committed" as const };
      page.figures = refs.map(id => ({ id, box:[.1,.1,.5,.5],caption:null,sharedAcrossUnits:true }));
      return page;
    });
    const tasks = ["10(a)","10(b)"].map(unitId => visionPage("question",{unitId,questionText:"Explain."}).units[0]!);
    const page = { ...initialPage({ slot:"question",runId:"run",pageKey:"q:23",pageNumber:23 },1),
      ...visionPage("question"),units:tasks,status:"committed" as const };
    for (const {unitId} of tasks) {
      const u = unit({unitId,questionText:[...stemPages.map(p=>p.units[0]!.questionText),"Explain."].join("\n"),
        fragments:[{pageKey:"q:23",box:tasks[0]!.box!}],stimulusSources:stemPages.map(p=>({pageKey:p.pageKey,partIndex:0}))});
      const visualUnit = {...u, requiresVisualGrading:true, schemeRegions:[{pageNumber:1,box:[.1,.2,.7,.3] as [number,number,number,number]}]};
      const scheme = { ...initialPage({slot:"scheme",runId:"run",pageKey:"s:01",pageNumber:1},1),
        ...visionPage("scheme",{unitId,box:visualUnit.schemeRegions[0]!.box}),status:"committed" as const };
      const links = linksForVisual(visualUnit,[...stemPages,page,scheme]);
      expect(links.filter(l=>l.evidenceKind === "question").map(l=>l.pageKey)).toEqual(expect.arrayContaining(["q:21","q:22","q:23"]));
      expect(links.at(-1)?.evidenceKind).toBe("scheme");
      const plan = await f.call.prepare({...f.input,unit:visualUnit,answer:{...f.input.answer,unitId}},links,"fixture");
      await plan.invoke(links.map(l=>({...l,bytes:png,mimeType:"image/png"})),new AbortController().signal,f.report);
      expect(JSON.stringify(f.requests.at(-1)).split(png.toString("base64"))).toHaveLength(links.length+1);
    }
    const count = f.requests.length;
    for (const unitId of ["7(b)", "7(b)@16.2", "11(b)", "11(b)@28.1", "9(a)"]) {
      await expect(f.invoke({...f.input, unit:unit({ unitId,driftFlags:["identity_collision"] }), answer:{...f.input.answer,unitId}}))
        .rejects.toMatchObject({code:E.GRADE_IDENTITY});
    }
    expect(f.requests).toHaveLength(count);
  });
  it("binds inline and shared-only attachments by committed fragment, not merged placeholder count", async () => {
    const f = await setup();
    const pages = [1, 2].map(pageNumber => {
      const pageKey = `q:0${pageNumber}`;
      const p = { ...initialPage({ slot: "question", runId: "run", pageNumber, pageKey }, 1),
        ...visionPage("question", { questionText: pageNumber === 1 ? 'See <figure id="own"/>' : 'Refer to the diagram.',
          figureRefs: pageNumber === 1 ? ["shared", "own"] : ["shared"] }), status: "committed" as const };
      p.figures = p.units[0]!.figureRefs.map(id => ({ id, sharedAcrossUnits: id === "shared", box: [0,0,1,1], caption: null }));
      return p;
    });
    const u = unit({ fragments: pages.map(p => ({ pageKey: p.pageKey, box: p.units[0]!.box! })),
      questionText: pages.map(p => p.units[0]!.questionText).join("\n") });
    const links = linksFor(u, pages);
    expect(links.map(l => [l.pageKey, l.figureId])).toEqual([["q:01", "own"], ["q:01", "shared"], ["q:02", "shared"]]);
    const visualUnit = {...u, requiresVisualGrading:true, schemeRegions:[{pageNumber:1,box:[.1,.2,.7,.3] as [number,number,number,number]}]};
    const scheme = { ...initialPage({slot:"scheme",runId:"run",pageKey:"s:01",pageNumber:1},1),
      ...visionPage("scheme",{box:visualUnit.schemeRegions[0]!.box}),status:"committed" as const };
    const visualLinks = linksForVisual(visualUnit,[...pages,scheme]);
    const plan = await f.call.prepare({ ...f.input, unit: visualUnit }, visualLinks, "fixture");
    const diagrams = visualLinks.map(l => ({ ...l, bytes: png, mimeType: "image/png" as const }));
    const invoke = (images: typeof diagrams) => plan.invoke(images, new AbortController().signal, f.report);
    for (const bad of [diagrams.slice(0, 2), [...diagrams].reverse(), [...diagrams, diagrams[0]!],
      diagrams.map(d => ({ ...d, bytes: Buffer.alloc(0) })), diagrams.map(d => ({ ...d, bytes: Buffer.from("not an image") }))]) {
      await expect(invoke(bad)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    }
    f.setImage(false);
    await expect(invoke(diagrams)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    expect(f.requests).toHaveLength(0);
    f.setImage(true);
    await invoke(diagrams);
    expect(f.requests).toHaveLength(1);
    expect(JSON.stringify(f.requests[0]).split(png.toString("base64"))).toHaveLength(visualLinks.length+1);
    const last = pages[1]!;
    expect(() => linksFor(u, pages.slice(0, 1))).toThrow(E.GRADE_IMAGE);
    for (const text of ['See <figure id="missing"/>', 'See <figure id="shared">']) {
      last.units[0]!.questionText = text;
      expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    }
    last.units[0]!.questionText = "See diagram.";
    last.figures[0]!.sharedAcrossUnits = false;
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    last.figures = [];
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
  });
  it("allows a figure-free continuation with no additional question text without weakening figure validation", () => {
    const pages = [1, 2].map(pageNumber => {
      const pageKey = `q:0${pageNumber}`;
      return { ...initialPage({ slot: "question", runId: "run", pageNumber, pageKey }, 1),
        ...visionPage("question", { questionText: pageNumber === 1 ? "Explain." : null,
          isContinuation: pageNumber === 2, figureRefs: [] }), status: "committed" as const };
    });
    const u = unit({ fragments: pages.map(p => ({ pageKey: p.pageKey, box: p.units[0]!.box! })) });
    const last = pages[1]!;
    expect(linksFor(u, pages)).toEqual([]);
    last.figures = [{ id: "shared", sharedAcrossUnits: true, box: [0, 0, 1, 1], caption: null }];
    expect(linksFor(u, pages)).toEqual([]);
    last.units[0]!.figureRefs = ["shared"];
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    last.units[0]!.questionText = "Refer to the diagram.";
    expect(linksFor(u, pages)).toEqual([{ pageKey: "q:02", figureId: "shared", box: [0, 0, 1, 1] }]);
    last.units[0]!.figureRefs = [];
    last.units[0]!.questionText = null;
    last.units[0]!.isContinuation = false;
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
    last.units[0]!.isContinuation = true;
    last.units[0]!.unitId = "2(a)";
    expect(() => linksFor(u, pages)).toThrow(E.GRADE_IMAGE);
  });
  it("attaches the original linked bitmap to the single call, or sends nothing", async () => {
    const f = await setup();
    const u = unit({ requiresVisualGrading: true, questionText: 'Explain <figure id="f1"/>', fragments: [{ pageKey: "q:01", box: [.1,.1,.8,.8] }] });
    const input = { ...f.input, unit: u };
    await expect(f.invoke(input)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
    const withImage: GradeInput = { ...input, diagrams: [{ figureId: "source-q", pageKey: "q:01", bytes, mimeType: "image/png", evidenceKind: "question" }, { figureId: "source-s", pageKey: "s:01", bytes, mimeType: "image/png", evidenceKind: "scheme" }] };
    f.setImage(false);
    await expect(f.invoke(withImage)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    expect(f.requests).toHaveLength(0);
    f.setImage(true);
    await f.invoke(withImage);
    expect(f.requests).toHaveLength(1);
    expect(JSON.stringify(f.requests[0])).toContain(bytes.toString("base64"));
  });
});

const ids = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run" };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
// Full-sized valid synthetic page for the strict raster broker boundary.
function syntheticPagePng(width: number, height: number) {
  const chunk = (kind: string, bytes: Buffer) => {
    const data = Buffer.concat([Buffer.from(kind),bytes]);
    let crc=0xffffffff;
    for (const byte of data) { crc ^= byte; for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0); }
    const header=Buffer.alloc(4), footer=Buffer.alloc(4); header.writeUInt32BE(bytes.length); footer.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([header,data,footer]);
  };
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(Buffer.alloc((1+width*3)*height))),chunk("IEND",Buffer.alloc(0))]);
}
const rawPage = syntheticPagePng(1200,1600);
async function seedPaper(service: SessionAnalysisService, paths: ReturnType<typeof appPaths>, address = ids, diagram = false) {
  const dir = sessionDir(paths, address.subjectId, address.sessionId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "question.pdf"), "%PDF-1.4 synthetic question");
  await writeFile(join(dir, "scheme.pdf"), "%PDF-1.4 synthetic scheme");
  await service.ensureOpenForRead(address.subjectId, address.sessionId);
  const harness = await service.harnessForTest(address.subjectId, address.sessionId);
  const [questionSha256, schemeSha256] = await Promise.all([sha256File(join(dir, "question.pdf")), sha256File(join(dir, "scheme.pdf"))]);
  const base = (unitId: string): PageUnit => ({ unitId, isContinuation: false, questionText: null, box: null,
    questionMarks: null, schemeMaxMarks: null, figureRefs: [], requiresVisualGrading: false });
  await harness.commit(async tx => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    Object.assign(manifest, { runId: address.runId, status: "complete", questionSha256, schemeSha256, pageKeys: ["q:01", "s:01"], schemaSnapshot: schema });
    const question = await tx.doc(PageAnalysisDoc, pageDocKey(address.runId, "q:01"), "q:01");
    const scheme = await tx.doc(PageAnalysisDoc, pageDocKey(address.runId, "s:01"), "s:01");
    Object.assign(question, { runId: address.runId, status: "committed", slot: "question", pageKind: "question", pageNumber: 1,
      sectionHeading: "Section B", units: ["1(a)", "1(b)"].map((unitId, i) => ({
        ...base(unitId), questionText: diagram && i === 0 ? 'Explain <figure id="fig1"/>' : "Explain.",
        questionMarks: 1, box: [0.1, 0.1 + i * 0.4, 0.3, 0.2], figureRefs: diagram && i === 0 ? ["fig1"] : [], requiresVisualGrading: diagram && i === 0,
      })), figures: diagram ? [{ id: "fig1", caption: null, box: [0.1, 0.1, 0.2, 0.1], sharedAcrossUnits: false }] : [] });
    Object.assign(scheme, { runId: address.runId, status: "committed", slot: "scheme", pageKind: "scheme", pageNumber: 1,
      sectionHeading: "Section B", units: ["1(a)", "1(b)"].map((unitId, i) => ({ ...base(unitId),
        box: [0.1, 0.1 + i * 0.4, 0.3, 0.2], schemeMaxMarks: 1, schemeText: unit().rubric!.schemeText })) });
    for (const unitId of ["1(a)", "1(b)"]) {
      const seed = { runId: address.runId, unitId };
      const cell = await tx.doc(AnswerDoc, answerKey(seed), seed);
      cell.current = { ...answer(), ...seed };
    }
  }, ctx);
  return { dir, harness };
}
async function durableSetup(diagram = false, schemaId: string | null = "spm-science-en") {
  const f = await setup();
  const host = { grader: f.call, schemaId: async () => schemaId };
  const voiceHost: VoiceHost = {
    policy: async () => ({ schema, digest: "fixture-policy", language: schema.language, schemaDigest: schema.digest }),
    acquireCapture: () => { throw new Error("live capture forbidden"); },
    acquireFormat: () => { throw new Error("live formatter forbidden"); },
    credential: async () => { throw new Error("live speech forbidden"); },
    format: async () => { throw new Error("live formatter forbidden"); },
    notify: vi.fn(),
  };
  const cropCalls: {box: unknown; trimQuestion: boolean}[] = [];
  const make = () => new SessionAnalysisService(f.paths, voiceHost, host, "png-default", async (bytes, box, trimQuestion) => {
    cropCalls.push({box, trimQuestion});
    const result = box === undefined && !trimQuestion ? bytes : png;
    const checksum = createHash("sha256").update(result).digest("hex");
    return { bytes: new Uint8Array(result), checksum, visualDigest: checksum };
  });
  let service = make();
  const notify = vi.fn();
  service.setNotifier(notify);
  const seeded = await seedPaper(service, f.paths, ids, diagram);
  cleanup.push(async () => { await service.closeAll(); });
  const grading = () => service.grading(ids.subjectId, ids.sessionId);
  const reopen = async () => {
    await service.close(ids.subjectId, ids.sessionId);
    service = make();
    service.setNotifier(notify);
    await service.ensureOpenForRead(ids.subjectId, ids.sessionId);
  };
  return { ...f, ...seeded, host, notify, grading, service: () => service, reopen, make, cropCalls };
}
describe("5b pinned SQLite grading lifecycle", () => {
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
    expect(outcome.rows[1]).toMatchObject({ unitId: "1(b)", revision: 3, state: "ungraded", grade: null });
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
  it("joins duplicate Grade, commits each unit once, reopens paused and skips committed grades", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    const duplicate = f.grading().start(ids.runId);
    expect(duplicate).toBe(start);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    release();
    const result = await start;
    expect(result.rows.map(r => [r.state, r.grade?.finalMarks])).toEqual([["committed", 1], ["committed", 1]]);
    expect(f.requests).toHaveLength(2);
    for (const row of result.rows) {
      const i = { runId: ids.runId, unitId: row.unitId, answerRevision: row.revision, gradingInputDigest: row.grade!.gradingInputDigest };
      expect((await f.harness.snapshot(GradeDoc, gradeKey(i), ctx))?.grade).toMatchObject({ awardedMarks: 1, finalMarks: 1, route: { model: "override" } });
    }
    await f.reopen();
    expect((await (await f.service().harnessForTest(ids.subjectId, ids.sessionId)).inspect(ctx)).scheduling).toBe("paused");
    expect((await f.grading().state(ids.runId)).rows.every(r => r.state === "committed")).toBe(true);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
  });
  it("6a: revised Send and SQLite reopen read only the new revision and the sibling's saved grade", async () => {
    const f = await durableSetup();
    // Seed committed grades under the real keys computed by the read path, without dispatch.
    const prepared = vi.spyOn(f.call, "prepare");
    await f.grading().state(ids.runId);
    const rubric = prepareGrade(unit(), answer(), schema);
    const evidence = validateGrade(rubric, reply(rubric, ["LIGHT   ENERGY", "chlorophyll"]));
    await f.harness.commit(async tx => {
      for (const [i, [input]] of prepared.mock.calls.entries()) {
        const { digest } = await prepared.mock.results[i]!.value;
        const key = { runId: ids.runId, unitId: input.unit.unitId, answerRevision: input.answer.revision, gradingInputDigest: digest };
        const cell = await tx.doc(GradeDoc, gradeKey(key), key);
        cell.state = "committed";
        cell.grade = { ...evidence, gradingInputDigest: digest, route: { providerId: null, model: null, thinking: null }, committedAt: 1 };
      }
    }, ctx);
    prepared.mockRestore();
    const before = await f.grading().state(ids.runId);
    expect(before.rows.map(r => [r.revision, r.state])).toEqual([[1, "committed"], [1, "committed"]]);

    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const addr = { ...ids, unitId: "1(a)" }, finalText = "My revised wording";
    const review = await voice.review(peer, { ...addr, text: finalText, draftId: null });
    expect(await voice.send(peer, { ...addr, draftId: review.draftId, expectedRevision: 1, finalText,
      submissionId: "revised-send", reviewId: review.reviewId, formatId: null, proceedWrong: false })).toMatchObject({ revision: 2 });
    const expected = [{ unitId: addr.unitId, revision: 2, state: "ungraded", grade: null, code: null }, before.rows[1]];
    expect((await f.grading().state(ids.runId)).rows).toEqual(expected);
    await f.reopen();
    expect(await f.grading().state(ids.runId)).toEqual({ running: false, rows: expected });
    expect(f.requests).toHaveLength(0);
  });
  it("rejects a late result for an edited answer revision and preserves independent grades", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const addr = { ...ids, unitId: "1(a)" }, finalText = "LIGHT   ENERGY and chlorophyll edited";
    const review = await voice.review(peer, { ...addr, text: finalText, draftId: null });
    expect(await voice.send(peer, { ...addr, draftId: review.draftId, expectedRevision: 1,
      submissionId: "edit-during-grade", finalText, reviewId: review.reviewId, formatId: null, proceedWrong: false }))
      .toMatchObject({ revision: 2 });
    release();
    const rows = (await start).rows;
    expect(rows.map(r => [r.revision, r.state])).toEqual([[2, "ungraded"], [1, "committed"]]);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(3);
    expect((await f.grading().state(ids.runId)).rows[0]?.grade?.finalMarks).toBe(1);
  });
  it("rejects late results for changed scheme text even when the parent maximum and answer revision stay the same", async () => {
    const f = await durableSetup();
    const scopedSchemeText = "(i) P1: explanation; (ii) P2: detail";
    const writeSchemeText = async (schemeText: string) => f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      const s = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "s:01"), "s:01");
      q.units[0]!.questionScope = { parentMaxMarks: 1, children: [{ label: "(i)", maxMarks: 0 }, { label: "(ii)", maxMarks: 1 }], requirement: "required", instruction: "Answer all parts." };
      s.units[0]!.schemeText = schemeText;
    }, ctx);
    await writeSchemeText(scopedSchemeText);
    f.setRaw(JSON.stringify(flatReply([item("P1",1,"(ii)")])));
    const release = f.hold();
    const start = f.grading().start(ids.runId,"1(a)");
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    await writeSchemeText("(ii) P1: explanation; (i) P2: detail");
    release();
    const late = await start;
    expect(late.rows.map(r => [r.revision, r.state])).toEqual([[1, "ungraded"], [1, "ungraded"]]);
    expect(f.requests).toHaveLength(1);
    f.setRaw(JSON.stringify(flatReply([item("P1",1,"(ii)")])));
    const retried = await f.grading().start(ids.runId,"1(a)");
    expect(retried.rows[0]).toMatchObject({ state: "committed", grade: { finalMarks: 1, effectiveMaximum: 1, childSubtotals: [{ label: "(i)", marks: 0 }, { label: "(ii)", marks: 1 }] } });
    expect(retried.rows[1]).toEqual(late.rows[1]);
    expect(f.requests).toHaveLength(2);
  });
  it("blocks new grading after a schema edit, while retaining an existing pinned grade", async () => {
    const f = await durableSetup();
    await f.grading().startUnit(ids.runId, "1(a)", 1);
    const before = await f.grading().state(ids.runId);
    await writeSchema(f.paths, f.resourcesDir, "spm-science-en", schemaText + "\nChanged schema.");
    const stale = await f.grading().state(ids.runId);
    expect(stale.rows[0]).toEqual(before.rows[0]);
    expect(stale.rows[1]).toMatchObject({ state: "ungraded", grade: null, code: E.GRADE_SCHEMA });
    await expect(f.grading().startUnit(ids.runId, "1(b)", 1)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(1);
  });
  it("rejects an in-flight grade when the pinned schema changes", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const started = f.grading().startUnit(ids.runId, "1(a)", 1);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    await writeSchema(f.paths, f.resourcesDir, "spm-science-en", schemaText + "\nChanged while grading.");
    release();
    await started;
    expect((await f.grading().state(ids.runId)).rows[0]).toMatchObject({ state: "ungraded", grade: null, code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(1);
  });
  it("invalidates an in-flight grade when the prompt changes; old committed grades stay immutable", async () => {
    const f = await durableSetup();
    const initial = await f.grading().start(ids.runId);
    const old = initial.rows[0]!.grade!;
    const oldKey = gradeKey({ runId: ids.runId, unitId: "1(a)", answerRevision: 1, gradingInputDigest: old.gradingInputDigest });
    const shadow = join(f.paths.userData, "agents/grader.md");
    await mkdir(join(shadow, ".."), { recursive: true });
    await writeFile(shadow, "first new prompt");
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["ungraded", "ungraded"]);
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(3));
    await writeFile(shadow, "second new prompt");
    release();
    expect((await start).rows.map(r => r.state)).toEqual(["ungraded", "committed"]);
    expect((await f.harness.snapshot(GradeDoc, oldKey, ctx))?.grade).toEqual(old);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(5);
    expect((await f.grading().state(ids.runId)).rows.every(r => r.state === "committed")).toBe(true);
  });
  it("missing diagram is a failed ungraded unit; Continue does not silently retry it", async () => {
    const f = await durableSetup(true);
    f.service().setPageRequester(() => null);
    const result = await f.grading().start(ids.runId);
    expect(result.rows.map(r => [r.state, r.grade?.finalMarks, r.code])).toEqual([
      ["failed", undefined, E.GRADE_IMAGE], ["committed", 1, null],
    ]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(1);
  });
  it("Stop before admission prevents all outbound calls", async () => {
    const f = await durableSetup();
    const start = f.grading().start(ids.runId);
    f.grading().stop(ids.runId);
    expect((await start).rows.map(r => r.state)).toEqual(["ungraded", "ungraded"]);
    expect(f.requests).toHaveLength(0);
  });
  it("Stop permits the in-flight unit to settle, admits no next unit", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    f.grading().stop(ids.runId);
    release();
    expect((await start).rows.map(r => r.state)).toEqual(["committed", "ungraded"]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
  });
  it("close during dispatch cancels, reopens paused and requires explicit Retry", async () => {
    const f = await durableSetup();
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const close = f.service().withDeparture(ids.subjectId, ids.sessionId, () => f.service().close(ids.subjectId, ids.sessionId));
    await close;
    await start;
    release();
    expect(f.service().isOpen(ids.subjectId, ids.sessionId)).toBe(false);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["uncertain", "ungraded"]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
    expect(f.notify.mock.calls.flat().join(" ")).toContain("may already have been charged");
    await f.grading().start(ids.runId, "1(a)");
    expect(f.requests).toHaveLength(3);
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "committed"]);
  });
  it.each([false, true])("requests committed original diagram through broker, rejects stale replies and attaches once (shared-only=%s)", async sharedOnly => {
    const f = await durableSetup(true);
    if (sharedOnly) await f.harness.commit(async tx => {
      const page = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      page.figures[0]!.sharedAcrossUnits = true;
      page.units[1]!.figureRefs = ["fig1"]; // placed in 1(a), needed to grade 1(b)
      page.units[1]!.requiresVisualGrading = true;
    }, ctx);
    let request: IpcRequest<"analysis:requestPage"> | undefined;
    f.service().setPageRequester(r => { request = r; return 7; });
    const start = f.grading().start(ids.runId, sharedOnly ? "1(b)" : undefined);
    await vi.waitFor(() => expect(request?.requestId).toBeTruthy());
    expect(f.requests).toHaveLength(0);
    const r = request!;
    expect(r.pageKey).toBe("q:01");
    const input = { ...r, kind: "image" as const, mimeType: "image/png", bytes: rawPage, pixelWidth: 1200, pixelHeight: 1600, senderId: 7,
      sha256: createHash("sha256").update(rawPage).digest("hex") };
    expect((await f.service().submitBitmap({ ...input, requestId: "stale" })).accepted).toBe(false);
    expect((await f.service().submitBitmap({ ...input, senderId: 8 })).accepted).toBe(false);
    expect((await f.service().submitBitmap(input)).accepted).toBe(true);
    await vi.waitFor(() => expect(request?.pageKey).toBe("s:01"));
    expect(f.requests).toHaveLength(0);
    expect((await f.service().submitBitmap({ ...input, ...request! })).accepted).toBe(true);
    expect((await start).rows.map(r => r.state)).toEqual([sharedOnly ? "ungraded" : "committed", "committed"]);
    expect(f.cropCalls.map(c=>c.trimQuestion)).toEqual(sharedOnly ? [true,true,false] : [true,false]);
    expect(f.requests).toHaveLength(sharedOnly ? 1 : 2);
    expect(JSON.stringify(f.requests[0])).toContain(png.toString("base64"));
    expect(JSON.stringify(f.requests[0])).toContain("Clean scheme source");
    expect(f.requests[0]).toMatchObject({ model:"visual" });
  });
  async function seedVerifiedUnit(f: Awaited<ReturnType<typeof durableSetup>>, paperType: "subjective" | "objective" | "auto",
      { pinned = true, keyed = false, extraWritten = 0, unallocated = false } = {}) {
    let target = "";
    const labels = Array.from({ length: 1 + extraWritten }, (_, i) => String(i + 1));
    await f.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      const pages: PageDoc[] = [];
      for (const slot of ["question", "scheme"] as const) {
        const pageKey = slot === "question" ? "q:01" : "s:01";
        const p = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId,pageKey),pageKey);
        Object.assign(p,{extractionVersion:4,attempts:1,committedAt:100,units:[],observation:bindPageObservation({version:4,fragments:labels.map((printedLabel, i) => ({
          printedLabel, markdown:keyed && i === 0 ? (slot === "question" ? "1. Choose. A Red B Blue" : "1. B")
            : slot === "question" ? "Explain." : "P1: light energy [1]",
          box:[.1,.1 + .3 * i,.5,.2],kind:"text",marks:unallocated ? null : {text:"[1]",amounts:[1]},requiresVisualGrading:slot === "question",figureRefs:[],
        })),figures:[]},{runId:ids.runId,slot,pageNumber:1,attempt:1})});
        pages.push(JSON.parse(JSON.stringify(p)));
      }
      manifest.extractionVersion = 4;
      manifest.paperType = paperType;
      if (!pinned) manifest.schemaSnapshot = null;
      const promptHash = "a".repeat(64);
      const pageCounts = {question:1,scheme:1};
      const snapshot = buildStructureSnapshot({manifest,pages,pageCounts,promptHash});
      const choice = keyed ? { options: ["A", "B"].map(id => ({ id, sources: ["Q1.1"] })), key: { source: "S1.1", id: "B" } } : undefined;
      const units = labels.map(label => ({ label, question: ["Q1." + label], scheme: ["S1." + label], marks: unallocated ? null : 1,
        choice: label === "1" ? choice : undefined }));
      const verified = verifyStructure(snapshot,JSON.stringify({version:5,inputDigest:snapshot.input.inputDigest,units}));
      expect(verified.errors).toEqual([]);
      const projection = reconcileStructure(null,assembleStructure(snapshot,verified.verified));
      manifest.structure = {state:"ready",code:null,canRetry:false,inputDigest:projection.inputDigest,promptHash,routeHash:"fixture",pageCounts,projection};
      target = projection.units[0]!.unitId;
      for (const { unitId } of projection.units) {
        if (unitId === target && paperType !== "subjective") continue;
        const seed = {runId:ids.runId,unitId};
        const cell = await tx.doc(AnswerDoc,answerKey(seed),seed);
        cell.current = {...answer(),...seed};
      }
    },ctx);
    return target;
  }
  it("captures a partial paper without persisting missing pages, schemes or answers", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f,"auto",{keyed:true});
    const address = { runId:ids.runId, unitId };
    const page = pageDocKey(ids.runId,"q:02");
    await f.harness.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.pageKeys = [...m.pageKeys,"q:02"];
    },ctx);
    const grading = f.grading();
    const deps = (grading as unknown as { deps: { stale(): Promise<boolean> } }).deps;
    vi.spyOn(deps,"stale").mockResolvedValueOnce(true);
    await expect(grading.start(ids.runId)).rejects.toMatchObject({code:E.GRADE_STALE});
    expect(await f.harness.snapshot(PageAnalysisDoc,page,ctx)).toBeUndefined();
    expect(await f.harness.snapshot(ManualSchemeDoc,repairKey(ids.runId,unitId),ctx)).toBeUndefined();
    expect(await f.harness.snapshot(AnswerDoc,answerKey(address),ctx)).toBeUndefined();
    expect(f.requests).toHaveLength(0);
  });

  it.each([
    { paperType: "subjective", pinned: false, schemaId: null },
    { paperType: "objective", pinned: true, schemaId: null },
    { paperType: "objective", pinned: false, schemaId: "spm-science-en" },
    { paperType: "objective", pinned: true, schemaId: "missing-schema" },
  ] as const)("keeps schema checks for $paperType with pinned=$pinned and current=$schemaId", async ({ paperType, pinned, schemaId }) => {
    const f = await durableSetup(false, schemaId);
    const unitId = await seedVerifiedUnit(f, paperType, { pinned, keyed: paperType === "objective" });
    await expect(f.grading().startUnit(ids.runId, unitId, 1, paperType === "objective"))
      .rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(0);
  });
  async function saveKeyedChoice(f: Awaited<ReturnType<typeof durableSetup>>, unitId: string) {
    const [unit] = await f.service().readUnits(ids.subjectId, ids.sessionId);
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    await voice.saveChoice({ identity: {}, live: () => true, send: vi.fn() },
      { ...ids, unitId, choice: "B", structureRevision: unit!.structureRevision!, expectedRevision: 0, submissionId: "mcq-save" });
  }
  it.each([1, 2])("grades only the MCQ and warns once for %i written answers without a schema", async extraWritten => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "auto", { pinned: false, keyed: true, extraWritten });
    await saveKeyedChoice(f, unitId);
    const written = (await f.service().readUnits(ids.subjectId, ids.sessionId)).filter(u => !u.choice);
    expect(written).toHaveLength(extraWritten);
    await expect(f.grading().startUnit(ids.runId, written[0]!.unitId, 1)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(f.requests).toHaveLength(0);

    f.notify.mockClear();
    const result = await f.grading().start(ids.runId);
    expect(result.rows).toMatchObject([
      { unitId, state: "committed", grade: { finalMarks: 1, route: { providerId: null } } },
      ...written.map(u => ({ unitId: u.unitId, state: "ungraded", grade: null, code: E.GRADE_SCHEMA })),
    ]);
    expect(f.notify).toHaveBeenCalledExactlyOnceWith("Grading incomplete", expect.stringMatching(/choose.*schema.*reanalyse/i), "warning");
    expect(f.requests).toHaveLength(0);
  });
  it("skips schema warnings for a targeted choice or an unanswered written question", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "auto", { pinned: false, keyed: true, extraWritten: 1 });
    await saveKeyedChoice(f, unitId);
    f.notify.mockClear();
    const result = await f.grading().startUnit(ids.runId, unitId, 1);
    expect(result.rows[0]?.state).toBe("committed");
    const written = result.rows[1]!;
    await f.harness.commit(async tx => {
      const seed = { runId: ids.runId, unitId: written.unitId };
      (await tx.doc(AnswerDoc, answerKey(seed), seed)).current = null;
    }, ctx);
    expect((await f.grading().start(ids.runId)).rows).toEqual([result.rows[0]]);
    expect(f.notify).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
  });
  it("keeps a local grade readable and clearable after adding a schema but blocks new grades without touching saved evidence", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed: true });
    await saveKeyedChoice(f, unitId);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    const row = result.rows[0]!;
    expect(row.state).toBe("committed");
    f.host.schemaId = async () => "spm-science-en";
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    const cleared = await f.grading().clear(ids.runId, unitId, row.revision, row.grade!.gradingInputDigest, row.grade!.committedAt);
    expect(cleared.rows).toMatchObject([{ unitId, state: "ungraded", grade: null, code: E.GRADE_SCHEMA }]);
    const address = {runId:ids.runId,unitId};
    const answerBefore = await f.harness.snapshot(AnswerDoc,answerKey(address),ctx);
    await expect(f.grading().startUnit(ids.runId, unitId, 1, true)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    await expect(f.grading().start(ids.runId)).rejects.toMatchObject({ code: E.GRADE_SCHEMA });
    expect(await f.harness.snapshot(AnswerDoc,answerKey(address),ctx)).toEqual(answerBefore);
    expect(f.requests).toHaveLength(0);
  });
  it.each([true, false])("binds a direct key to the same saved answer, with existing options=%s", async keyed => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed });
    const address = { ...ids, unitId };
    await saveKeyedChoice(f, unitId);
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    const unit = await f.service().readUnit(ids.subjectId, ids.sessionId, unitId);
    const apply = (schemeText: string, entry: "choice" | "text" = "choice") => f.service().changeSchemeRepair({
      ...address, entry, structureRevision: unit!.structureRevision!, content: { schemeText, schemeMaxMarks: 1 },
    }, 9, false);
    await expect(apply("A", "text")).rejects.toThrow(/changed/);
    await expect(apply(keyed ? "C" : "A/B")).rejects.toThrow(/valid answer key/);
    await apply("A");
    await expect(apply("B")).rejects.toThrow(/changed/);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(result.rows[0]?.grade).toMatchObject({ choiceResult: { selected: "B", correct: "A" }, finalMarks: 0 });
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    await f.service().changeSchemeRepair(address, 9, true);
    expect((await f.grading().state(ids.runId)).rows[0]?.grade).toBeNull();
    if (keyed) expect((await f.grading().startUnit(ids.runId, unitId, 1)).rows[0]?.grade?.finalMarks).toBe(1);
    expect(f.requests).toHaveLength(0);
  });
  it("keeps an unscored choice saved under a crop when a direct key replaces it", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed: true, unallocated: true });
    await f.harness.commit(async tx => {
      await saveScheme(tx, await tx.doc(AnalysisManifestDoc), unitId, { schemeText: "B", schemeMaxMarks: null },
        [{ pageNumber: 1, box: [0, 0, 1, 1] }], false, false);
    }, ctx);
    await saveKeyedChoice(f, unitId);
    expect((await f.grading().state(ids.runId)).rows[0]?.grade).toBeNull();
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    const setKey = async (schemeText: string) => {
      const current = await f.service().readUnit(ids.subjectId, ids.sessionId, unitId);
      await f.service().changeSchemeRepair({ ...ids, unitId, entry: "choice",
        structureRevision: current!.structureRevision!, content: { schemeText, schemeMaxMarks: null } }, 9, false);
    };
    await setKey("A");
    const wrong = await f.grading().startUnit(ids.runId, unitId, 1);
    expect(wrong.rows[0]).toMatchObject({ revision: 1, grade: { choiceResult: { selected: "B", correct: "A" },
      finalMarks: null, effectiveMaximum: null, items: [] } });
    await setKey("B");
    expect((await f.grading().state(ids.runId)).rows[0]?.grade).toBeNull();
    const correct = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(correct.rows[0]).toMatchObject({ revision: 1, grade: { choiceResult: { selected: "B", correct: "B" },
      finalMarks: null, effectiveMaximum: null, items: [] } });
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(correct.rows);
    expect(f.requests).toHaveLength(0);
  });
  it("scores a verified choice instantly and reopens the grade without a subject schema", async () => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, "objective", { pinned: false, keyed: true });
    await saveKeyedChoice(f, unitId);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(result.rows).toMatchObject([{ unitId, state: "committed", grade: { finalMarks: 1, route: { providerId: null } } }]);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    expect(f.requests).toHaveLength(0);
  });
  it.each(["auto", "objective"] as const)("persists local correctness without a numeric score for %s", async mode => {
    const f = await durableSetup(false, null);
    const unitId = await seedVerifiedUnit(f, mode, { pinned: false, keyed: true, unallocated: true });
    await saveKeyedChoice(f, unitId);
    const result = await f.grading().startUnit(ids.runId, unitId, 1, true);
    expect(result.rows[0]).toMatchObject({ state: "committed", grade: { finalMarks: null, awardedMarks: null,
      effectiveMaximum: null, items: [], choiceResult: { selected: "B", correct: "B" } } });
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    expect(f.requests).toHaveLength(0);
  });

  it("rejects text and ink draft saves for an MCQ even with the current structure revision", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f, "objective");
    const address = { ...ids, unitId };
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    const peer = { identity: {}, live: () => true, send: vi.fn() };
    const before = await voice.draftGet(peer, address);
    const request = { ...address, expectedRevision: before.revision, structureRevision: before.structureRevision };
    await expect(voice.draftSave(peer, { ...request, text: "typed", ink: [] })).rejects.toMatchObject({ code: E.ANSWER_STALE });
    await expect(voice.draftSave(peer, { ...request, text: "", ink: [{
      fragment: answerSheetFragment(unitId), color: "#111111", points: [{ x: 0.2, y: 0.3 }],
    }] })).rejects.toMatchObject({ code: E.ANSWER_STALE });
    expect(await voice.draftGet(peer, address)).toEqual(before);
  });
  it("notifies on an unkeyed MCQ GradeFault during batch grading only", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f, "objective");
    const [choice] = await f.service().readUnits(ids.subjectId, ids.sessionId);
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    await voice.saveChoice({ identity: {}, live: () => true, send: vi.fn() },
      { ...ids, unitId, choice: "B", structureRevision: choice!.structureRevision!, expectedRevision: 0, submissionId: "mcq-save" });
    f.notify.mockClear();
    expect((await f.grading().state(ids.runId)).rows[0]?.code).toBe(E.GRADE_REVIEW);
    expect(f.notify).not.toHaveBeenCalled();
    const result = await f.grading().start(ids.runId);
    expect(result.rows).toMatchObject([{ unitId, grade: null, code: E.GRADE_REVIEW }]);
    expect(choice!.printedUnitId).toBe("1");
    expect(f.notify).toHaveBeenCalledExactlyOnceWith("Grading incomplete: 1",
      "Your answer is saved. No unique, verified answer key for this question. Open “View / fix answer scheme” to check the key.", "warning");
    expect(f.requests).toHaveLength(0);
  });
  it.each([undefined, null, "   "])("uses a generic title for a missing printed label (%j)", label => {
    expect(gradingNoticeTitle(label)).toBe("Grading incomplete");
    expect(gradingNoticeTitle("  4  ")).toBe("Grading incomplete: 4");
    expect(gradingReviewNotice()).not.toMatch(/grader|check the key/i);
  });

  it("reports a stale MCQ selection without sending the student to repair a verified key", async () => {
    const f = await durableSetup();
    const unitId = await seedVerifiedUnit(f, "objective", { keyed: true });
    const [choice] = await f.service().readUnits(ids.subjectId, ids.sessionId);
    const voice = f.service().voice(ids.subjectId, ids.sessionId);
    await voice.saveChoice({ identity: {}, live: () => true, send: vi.fn() },
      { ...ids, unitId, choice: "B", structureRevision: choice!.structureRevision!, expectedRevision: 0, submissionId: "mcq-stale" });
    await f.harness.commit(async tx => {
      const address = { ...ids, unitId };
      const doc = await tx.doc(AnswerDoc, answerKey(address), address);
      if (!doc.current) throw new Error("Missing fixture answer");
      doc.current = { ...doc.current, choiceRevision: "stale-fixture-revision" };
    }, ctx);
    f.notify.mockClear();
    expect((await f.grading().start(ids.runId)).rows[0]?.grade).toBeNull();
    expect(f.notify).toHaveBeenCalledExactlyOnceWith("Grading incomplete: 1",
      "Your answer is saved. Check your selection against the current question.", "warning");
    expect(f.requests).toHaveLength(0);
  });

  it("passes verified full pages without crop or trim through the raster broker", async () => {
    const f = await durableSetup();
    const target = await seedVerifiedUnit(f, "subjective");
    let request: IpcRequest<"analysis:requestPage"> | undefined;
    f.service().setPageRequester(r => { request = r; return 7; });
    const start = f.grading().start(ids.runId,target);
    for (const pageKey of ["q:01","s:01"]) {
      await vi.waitFor(() => expect(request?.pageKey).toBe(pageKey));
      const input = {...request!,kind:"image" as const,mimeType:"image/png",bytes:rawPage,pixelWidth:1200,pixelHeight:1600,senderId:7,
        sha256:createHash("sha256").update(rawPage).digest("hex")};
      expect((await f.service().submitBitmap(input)).accepted).toBe(true);
    }
    expect((await start).rows.find(r=>r.unitId===target)?.state).toBe("committed");
    expect(f.cropCalls).toEqual([{box:undefined,trimQuestion:false},{box:undefined,trimQuestion:false}]);
    expect(JSON.stringify(f.requests[0])).toContain(rawPage.toString("base64"));
  });
  it("deletion/switch drains bitmap waits without dispatch and rejects late work", async () => {
    const f = await durableSetup(true);
    let request: IpcRequest<"analysis:requestPage"> | undefined;
    f.service().setPageRequester(r => { request = r; return 7; });
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(request?.requestId).toBeTruthy());
    const other = { ...ids, sessionId: "c".repeat(32) };
    await f.service().withDeparture(ids.subjectId, ids.sessionId, async () => {
      await f.service().closeForDeletion(ids.subjectId, ids.sessionId);
      await rm(f.dir, { recursive: true });
    });
    await start;
    expect(f.service().brokerForTest(ids.subjectId, ids.sessionId)).toBeNull();
    expect(f.requests).toHaveLength(0);
    await seedPaper(f.service(), f.paths, other);
    const next = await f.service().grading(other.subjectId, other.sessionId).state(other.runId);
    expect(next.rows.map(r => r.state)).toEqual(["ungraded", "ungraded"]);
    expect(() => f.grading()).toThrow(E.GRADE_STALE);
    await expect(f.service().submitBitmap({ ...request!, kind: "image", mimeType: "image/png", bytes: png, pixelWidth: 1, pixelHeight: 1,
      sha256: createHash("sha256").update(png).digest("hex"), senderId: 7 })).rejects.toThrow();
    await expect(readdir(f.dir)).rejects.toMatchObject({ code: "ENOENT" });
    expect(f.requests).toHaveLength(0);
  });
});

// Bundle a disposable entry in memory using the existing Vite toolchain. The child
// is a real Node process with the pinned Pi/Chord packages and native SQLite, not a fake task runner.
let childCode: string | undefined;
async function crashChildCode() {
  if (childCode) return childCode;
  const result = await build({ stdin: { resolveDir: process.cwd(), sourcefile: "spm5b-crash-entry.ts", loader: "ts", contents: `
    import { DatabaseSync } from "node:sqlite";
    import { writeSync } from "node:fs";
    import { join } from "node:path";
    import { appPaths, sessionDir } from "./src/app/main/paths.ts";
    import { SessionAnalysisService } from "./src/app/main/analysis/session-analysis.ts";
    import { createGrader } from "./src/app/main/grading/grader.ts";
    const [userData, url, cut] = process.argv.slice(2);
    const ids = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run" };
    const paths = appPaths(userData);
    const dbPath = join(sessionDir(paths, ids.subjectId, ids.sessionId), "analysis-v5.sqlite");
    if (cut === "post") {
      const exec = DatabaseSync.prototype.exec;
      DatabaseSync.prototype.exec = function (sql) {
        if (sql.trim().toUpperCase() === "COMMIT" && this.location() === dbPath) {
          const row = this.prepare(\`SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
            WHERE d.kind='spm.grading.grade' ORDER BY r.seq DESC LIMIT 1\`).get();
          const cell = JSON.parse(row?.content ?? "null");
          if (cell?.state === "committed" && cell.unitId === "1(a)") {
            exec.call(this, sql);
            writeSync(1, "POST_GRADE_COMMIT_BEFORE_ACK\\n");
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
            process.exit(91);
          }
        }
        return exec.call(this, sql);
      };
    }
    const grader = createGrader({ paths, resourcesDir: join(process.cwd(), "resources"),
      global: () => ({ grader: { model: { providerId: "local", modelId: "override" }, thinking: { kind: "preset", level: "low" }, temperature: 0.2, maxOutputTokens: 512 } }),
      subject: async () => ({ roleOverrides: {} }),
      provider: () => ({ id: "local", baseUrl: url, thinkingLevelMap: { low: "medium" }, models: [{ id: "override", contextLength: 4096, inputModalities: ["text", "image"] }] }),
      credential: async () => "PRIVATE_KEY",
      timeoutMs: 12000, fetch: (input, init) => {
        if (!String(input instanceof Request ? input.url : input).startsWith(url + "/")) throw new Error("external fetch forbidden");
        return fetch(input, init);
      } });
    const service = new SessionAnalysisService(paths, undefined, { grader, schemaId: async () => "spm-science-en" });
    await service.ensureOpenForRead(ids.subjectId, ids.sessionId);
    await service.grading(ids.subjectId, ids.sessionId).start(ids.runId);
    writeSync(1, "UNEXPECTED_GRADE_ACK\\n");
    await service.closeAll();
  ` }, bundle: true, write: false, platform: "node", format: "esm", packages: "external", target: "node22",
    tsconfig: "tsconfig.node.json", logLevel: "silent" });
  childCode = result.outputFiles[0]!.text;
  return childCode;
}
function readGradeCells(dir: string) {
  const db = new DatabaseSync(join(dir, "analysis-v5.sqlite"), { readOnly: true });
  try {
    return db.prepare(`SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
      WHERE d.kind='spm.grading.grade' ORDER BY r.seq DESC`).all().map(row => JSON.parse(String(row.content)));
  } finally { db.close(); }
}
async function startCrashChild(f: Awaited<ReturnType<typeof durableSetup>>, cut: "mid" | "post") {
  const code = await crashChildCode();
  const child = spawn(process.execPath, ["--input-type=module", "-", f.paths.userData, f.url, cut], {
    cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", data => { output += String(data); });
  child.stderr.on("data", data => { output += String(data); });
  child.stdin.on("error", () => {});
  child.stdin.end(code);
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
  const kill = async () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); return exit; };
  cleanup.push(async () => { await kill(); });
  return { kill, output: () => output, child };
}
describe.skipIf(process.platform !== "linux")("5b actual process interruption", () => {
  it("SIGKILL in the second outbound call: committed first survives, no replay before explicit Retry", async () => {
    const f = await durableSetup();
    await f.service().closeAll();
    const release = f.hold(1);
    const p = await startCrashChild(f, "mid");
    try {
      await vi.waitFor(() => {
        if (p.child.exitCode !== null) throw new Error(p.output());
        expect(f.requests).toHaveLength(2);
        const cells = readGradeCells(f.dir);
        expect(cells.some(c => c.unitId === "1(a)" && c.state === "committed")).toBe(true);
        expect(cells.some(c => c.unitId === "1(b)" && c.state === "dispatched")).toBe(true);
      }, { timeout: 9000 });
      expect((await p.kill()).signal).toBe("SIGKILL");
      expect(p.output()).not.toContain("UNEXPECTED_GRADE_ACK");
    } finally { await p.kill(); release(); }
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "uncertain"]);
    const harness = await f.service().harnessForTest(ids.subjectId, ids.sessionId);
    // Simulate another feature enabling the shared scheduler: abandonOnRestart must
    // settle the old task without calling the provider or losing its dispatch marker.
    await harness.waitForIdle(ctx);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
    await f.grading().start(ids.runId, "1(b)");
    expect(f.requests).toHaveLength(3);
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "committed"]);
  }, 20000);
  it("SIGKILL after the atomic SQLite grade COMMIT but before ACK: no duplicate grade or charge", async () => {
    const f = await durableSetup();
    await f.service().closeAll();
    const p = await startCrashChild(f, "post");
    try {
      await vi.waitFor(() => {
        if (p.child.exitCode !== null) throw new Error(p.output());
        expect(p.output()).toContain("POST_GRADE_COMMIT_BEFORE_ACK");
        expect(readGradeCells(f.dir).some(c => c.unitId === "1(a)" && c.state === "committed")).toBe(true);
      }, { timeout: 9000 });
      expect((await p.kill()).signal).toBe("SIGKILL");
      expect(p.output()).not.toContain("UNEXPECTED_GRADE_ACK");
    } finally { await p.kill(); }
    expect(f.requests).toHaveLength(1);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows.map(r => r.state)).toEqual(["committed", "ungraded"]);
    expect(f.requests).toHaveLength(1);
    await f.grading().start(ids.runId);
    expect(f.requests).toHaveLength(2);
    const committed = readGradeCells(f.dir).filter(c => c.unitId === "1(a)" && c.state === "committed");
    expect(new Set(committed.map(c => c.attempt.attemptId)).size).toBe(1);
  }, 20000);
});

it("5c projects real committed grader metadata and failed loopback responses without evidence or provider text", async () => {
  const f = await durableSetup();
  const release = f.hold(1);
  const start = f.grading().start(ids.runId);
  await vi.waitFor(()=>expect(f.requests).toHaveLength(2));
  f.setStatus(429);
  release();
  await start;
  const handle = f.service().sessionLogForTest(ids.subjectId,ids.sessionId)!;
  const page = await handle.read();
  const rows = page.rows.filter(r=>r.worker==="grader");
  expect(rows.find(r=>r.scope==="grading.settle"&&r.status==="committed")?.context).toMatchObject({
    confidence:{source:"grader_estimate",value:0.8},markCount:2,
  });
  expect(rows.find(r=>r.scope==="grading.settle"&&r.status==="uncertain")?.context.code).toBe(E.GRADE_RESPONSE);
  const disk = await readFile(handle.path,"utf8");
  for (const privateValue of ["PRIVATE_PROVIDER_ERROR","PRIVATE_RAW","PRIVATE_NORMALIZED","PRIVATE_KEY","chlorophyll","LIGHT   ENERGY",f.dir]) expect(disk+JSON.stringify(page)).not.toContain(privateValue);
  expect(rows.some(r=>r.scope==="grading.response"&&r.context.usage?.inputTokens===4)).toBe(true);
});
