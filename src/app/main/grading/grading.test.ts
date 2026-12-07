import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { SessionAnalysisService } from "../analysis/session-analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { sessionDir } from "../paths.js";
import { sha256File } from "../fs.js";
import { AnalyzePageTask, initialPage } from "../analysis/page-task.js";
import { saveScheme } from "../analysis/manual-scheme.js";
import { visionPage } from "../test-support/vision-page.js";
import { GradeDoc, gradeKey, linksFor } from "./grade-task.js";
import type { VoiceHost } from "../voice/answer-service.js";
import type { PageUnit } from "@shared/analysis.js";
import type { IpcRequest } from "@shared/ipc.js";
import { mkdir, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { StoredAnswer } from "@shared/voice.js";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { parseSchemaText } from "../analysis/schema-parser.js";
import { editSchemaBody, editSchemaField, inspectSchemaDraft } from "../../renderer/ui/schema-draft.js";
import { writeSchema } from "../schema-service.js";
import { createGrader, prepareGrade, validateGrade, type GradeInput } from "./grader.js";
import { addSink } from "../logger.js";
import type { RoleRoutingTable } from "@shared/types.js";
import { callPlanResponses } from "../chatgpt-plan-transport.js";

const schemaText = await readFile(join(process.cwd(), "resources/schemas/spm-science.md"), "utf8");
const schema = parseSchemaText(schemaText, "spm-science", "bundled");
const unit = (override: Partial<GradableUnit> = {}): GradableUnit => ({
  ...emptyUnit("1(a)"), runId: "run", sectionTag: "B", questionText: "Explain.",
  scoringRule: "sum_all", schemeMaxMarks: 1,
  criteria: [{ id: "P1", text: "<b>light energy</b>", marks: 1 }, { id: "P2", text: "<u>chlorophyll</u>", marks: 1 }],
  ...override,
});
const answer = (finalText = "LIGHT   ENERGY and chlorophyll"): StoredAnswer => ({
  runId: "run", unitId: "1(a)", revision: 1, finalText, answered: true, submissionId: "submission",
  rawTranscript: "PRIVATE_RAW", normalizedText: "PRIVATE_NORMALIZED", segments: [], formatId: null,
  committedAt: 1, language: { status: "unassessed", basis: "typed_only", policyDigest: "synthetic", medium: "DLP", totalWords: 0, taggedWords: 0, exemptWords: 0, foreignWords: 0, proceeded: false },
});
const reply = (p: ReturnType<typeof prepareGrade>, spans: (string | null)[], points: number[] = spans.map(x => x ? 1 : 0)) => ({
  criteria: p.criteria.map((c, i) => ({
    id: c.id, points: points[i], evidence: points[i] ? p.text : null,
    keywords: c.options.flatMap(o => o.anchors).map((a, j) => ({ id: a.id, span: j === 0 ? spans[i] : null })),
  })),
  sectionPolicy: p.sectionPolicy, lengthDeduction: p.lengthDeduction?.applied ?? 0,
  awardedMarks: Math.max(0, points.reduce((a, b) => a + b, 0) - (p.lengthDeduction?.applied ?? 0)),
  confidence: 0.8,
});
describe("5a rubric validation", () => {
  it("uses a printed per-point multiplier but never divides a grouped cap by row count", () => {
    const g = { id: "pool", kind: "capped" as const, scope: "parent", marks: 2, instruction: "Any 2 × 1",
      rows: [1,2,3].map(n => ({ id: "P"+n, text: "Point "+n, marks: null })) };
    const u = unit({ criteria: [], schemeMaxMarks: null, markGroups: [g] });
    const p = prepareGrade(u, answer(), schema);
    expect(validateGrade(p, reply(p, [], [1,0,1]))).toMatchObject({ finalMarks: 2, schemeMaxMarks: null });
    expect(() => validateGrade(p, reply(p, [], [.5,.5,1]))).toThrow(E.GRADE_RESPONSE);
    expect(() => prepareGrade({ ...u, markGroups: [{ ...g, instruction: "Any 2P" }] }, answer(), schema)).toThrow(E.GRADE_GROUP);
  });
  it("enforces independently capped pools, a single alternative and joint credit before final clamping", () => {
    const group = (id: string, kind: "capped" | "alternatives" | "joint") => ({
      id, kind, scope: "parent", marks: 2, instruction: kind === "capped" ? "Max 2" : null,
      rows: [1,2,3].map(n => ({ id: id+n, text: id+" row "+n, marks: kind === "capped" ? 1 : null })),
    });
    const p = prepareGrade(unit({ schemeMaxMarks: null, criteria: [],
      markGroups: [group("low","capped"), group("high","capped"), group("method","alternatives"), group("pair","joint")] }), answer(), schema);
    const grade = (points: number[]) => validateGrade(p, reply(p, [], points));
    expect(grade([1,1,0, 1,1,0, 0,2,0, 2])).toMatchObject({ finalMarks: 8, schemeMaxMarks: null });
    for (const invalid of [[1,1,1,0,0,0,0,0,0,0], [0,0,0,0,0,0,1,1,0,0], [0,0,0,0,0,0,0,0,0,1]])
      expect(() => grade(invalid)).toThrow(E.GRADE_RESPONSE);
  });
  it("enforces a count-only pool without inventing a maximum or counting unrelated rows", () => {
    const g = { id: "range", scope: "parent", kind: "capped" as const, marks: null,
      instruction: "Mana-mana dua daripada F3 – F5", rows: [3,4,5].map(n => ({ id: "F"+n, text: "Row "+n, marks: 1 })) };
    const u = unit({ criteria: [{ id: "P", text: "Other", marks: 1 }], schemeMaxMarks: null, markGroups: [g] });
    const p = prepareGrade(u, answer(), schema);
    expect(validateGrade(p, reply(p, [], [1,1,0,1]))).toMatchObject({ finalMarks: 3, schemeMaxMarks: null });
    expect(() => validateGrade(p, reply(p, [], [0,1,1,1]))).toThrow(E.GRADE_RESPONSE);
    for (const instruction of ["Any two of F2-F4", "Any two of G3-F5", "Any two of F3-F5 unless ...", null])
      expect(() => prepareGrade({ ...u, markGroups: [{ ...g, instruction }] }, answer(), schema)).toThrow(E.GRADE_GROUP);
  });
  it("admits an equivalent unit/group any-one instruction without stacking alternatives", () => {
    const instruction = "(mana-mana satu)\n(any one)";
    const g = { id: "choice", scope: "parent", marks: 1, kind: "alternatives" as const, instruction,
      rows: ["x", "y"].map(id => ({ id, text: id, marks: null })) };
    const u = unit({ scoringRule: "any_k_of_n", selectionInstruction: instruction, criteria: [], markGroups: [g] });
    const p = prepareGrade(u, answer("x and y"), schema);
    expect(validateGrade(p, reply(p, [], [1,0])).finalMarks).toBe(1);
    expect(() => validateGrade(p, reply(p, [], [1,1]))).toThrow(E.GRADE_RESPONSE);
    for (const invalid of [{ ...u, selectionInstruction: "(any one)\nany two" }, { ...u, criteria: unit().criteria }])
      expect(() => prepareGrade(invalid, answer(), schema)).toThrow(E.GRADE_GROUP);
  });
  it("accepts a printed translation once without mistaking it for a hit on another language's anchor", () => {
    const translation = "Hotter (or higher temperature)";
    const row = { id: "x", marks: 1, text: "<b>Lebih panas</b>\n" + translation, translation };
    const p = prepareGrade(unit({ criteria: [row] }), answer("Higher temperature."), schema);
    expect(validateGrade(p, reply(p, [null], [1])).finalMarks).toBe(1);
    expect(() => validateGrade(p, reply(p, ["Higher temperature"], [1]))).toThrow(E.GRADE_RESPONSE);
    const legacy = prepareGrade(unit({ criteria: [{ ...row, translation: undefined }] }), answer("Higher temperature."), schema);
    expect(() => validateGrade(legacy, reply(legacy, [null], [1]))).toThrow(E.GRADE_RESPONSE);
    expect(() => prepareGrade(unit({ criteria: [{ ...row, translation: "Warm" }] }), answer(), schema)).toThrow(E.GRADE_RUBRIC);
  });
  it("preserves uncapped and nullable printed awards, using final text only", () => {
    for (const cap of [1, null]) {
      const p = prepareGrade(unit({ schemeMaxMarks: cap }), answer(), schema);
      expect(validateGrade(p, reply(p, ["LIGHT   ENERGY", "chlorophyll"]))).toMatchObject({
        awardedMarks: 2, finalMarks: cap ?? 2, schemeMaxMarks: cap, confidence: { source: "grader_estimate", value: 0.8 },
      });
    }
  });
  it("rejects semantic substitutes, invented spans, substrings and missing mandatory anchors", () => {
    const p = prepareGrade(unit(), answer("illumination and chlorophyllous"), schema);
    for (const spans of [["illumination", null], ["light energy", null], [null, "chlorophyll"]])
      expect(() => validateGrade(p, reply(p, spans))).toThrow(E.GRADE_RESPONSE);
    expect(() => validateGrade(p, reply(p, [null, null], [1, 0]))).toThrow(E.GRADE_RESPONSE);
    expect(validateGrade(p, reply(p, [null, null])).finalMarks).toBe(0);
  });
  it("allows explicit alternatives but does not award an unlisted synonym", () => {
    const p = prepareGrade(unit({ criteria: [{ id: "P", text: "<b>light</b> or <u>radiation</u>", marks: 1 }] }), answer("radiation"), schema);
    const r = reply(p, [null], [1]);
    r.criteria[0]!.keywords[1]!.span = "radiation";
    expect(validateGrade(p, r).finalMarks).toBe(1);
    r.criteria[0]!.keywords[1]!.span = null;
    expect(() => validateGrade(p, r)).toThrow(E.GRADE_RESPONSE);
  });
  it("enforces exact mode from schema and rejects invalid grading policy", () => {
    const exact = parseSchemaText(schemaText.replace("required_near_exact", "required_exact"), "spm-science", "user");
    const p = prepareGrade(unit(), answer(), exact);
    expect(() => validateGrade(p, reply(p, ["LIGHT   ENERGY", "chlorophyll"]))).toThrow(E.GRADE_RESPONSE);
    expect(() => parseSchemaText(schemaText.replace("no_mark", "guess"), "spm-science", "user")).toThrow();
  });
  it("rejects missing, duplicate, unknown and ambiguous rubric evidence before dispatch", () => {
    for (const u of [unit({ criteria: [] }), unit({ scoringRule: "unknown" }), unit({ scoringRule: "alternative_branches" }),
      unit({ scoringRule: "any_k_of_n", selectionInstruction: "some points" }), unit({ criteria: [...unit().criteria, unit().criteria[0]!] })])
      expect(() => prepareGrade(u, answer(), schema)).toThrow(E.GRADE_RUBRIC);
    expect(() => prepareGrade(unit(), { ...answer(), runId: "other" }, schema)).toThrow(E.GRADE_STALE);
  });
  it("does not exceed a printed selection count or combine branches/bands", () => {
    const p = prepareGrade(unit({ scoringRule: "any_k_of_n", selectionInstruction: "Any one" }), answer(), schema);
    expect(() => validateGrade(p, reply(p, ["LIGHT   ENERGY", "chlorophyll"]))).toThrow(E.GRADE_RESPONSE);
    expect(validateGrade(p, reply(p, ["LIGHT   ENERGY", null])).finalMarks).toBe(1);
    for (const [rule, prefix] of [["alternative_branches", "Method"], ["banded_rubric", "Band"]] as const) {
      const q = prepareGrade(unit({ scoringRule: rule, criteria: unit().criteria.map((c, i) => ({ ...c, text: prefix + " " + (i + 1) + ": " + c.text })) }), answer(), schema);
      expect(() => validateGrade(q, reply(q, ["LIGHT   ENERGY", "chlorophyll"]))).toThrow(E.GRADE_RESPONSE);
      expect(validateGrade(q, reply(q, ["LIGHT   ENERGY", null])).finalMarks).toBe(1);
    }
  });
  it("limits only the numbered family in a bilingual selection, not the separate part (i)", () => {
    const criteria = ["i", "F1", "F2", "F3", "F4"].map(id => ({ id, marks: 1, text: "Criterion " + id }));
    const scoped = (selectionInstruction: string, rows = criteria) => prepareGrade(unit({
      criteria: rows, schemeMaxMarks: null, scoringRule: "any_k_of_n", selectionInstruction,
    }), answer(), schema);
    const p = scoped("Mana-mana 3F\nAny 3F");
    expect(validateGrade(p, reply(p, [], [1, 1, 1, 1, 0]))).toMatchObject({ finalMarks: 4, schemeMaxMarks: null });
    expect(() => validateGrade(p, reply(p, [], [0, 1, 1, 1, 1]))).toThrow(E.GRADE_RESPONSE);
    for (const instruction of ["Any 3P", "Any 5F", "Any 3F\nMana-mana 2F", "Any 3F\nAny 3P", "Any 3F\nother condition"])
      expect(() => scoped(instruction)).toThrow(E.GRADE_RUBRIC);
    expect(() => scoped("Any 3F", [...criteria, { id: "F1a", marks: 1, text: "Unresolved row" }])).toThrow(E.GRADE_RUBRIC);
  });
  it("caps a complete 1+3 child breakdown and validates the continued labelled selection before capping", () => {
    const criteria = ["i", "P1", "P2", "P3", "P4"].map((id, i) => ({ id, marks: 1, text: "Criterion " + id, scope: i === 0 ? "(i)" : "(ii)" }));
    const p = prepareGrade(unit({ criteria, schemeMaxMarks: null, scoringRule: "any_k_of_n", selectionInstruction: "Mana-mana 3P\nAny 3P",
      marks: { maximum: 4, source: "children", children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: 3 }], shared: false, review: null } }), answer(), schema);
    for (const [points, finalMarks] of [[[1, 0, 0, 0, 0], 1], [[0, 1, 1, 0, 1], 3], [[1, 1, 1, 0, 1], 4]] as const) {
      expect(validateGrade(p, reply(p, [], [...points]))).toMatchObject({ finalMarks, effectiveMaximum: 4, maximumSource: "children", schemeMaxMarks: null,
        childSubtotals: [{ label: "(i)", marks: points[0] }, { label: "(ii)", marks: points.slice(1).reduce<number>((a,b)=>a+b,0) }] });
    }
    expect(() => validateGrade(p, reply(p, [], [0, 1, 1, 1, 1]))).toThrow(E.GRADE_RESPONSE);
    expect(() => prepareGrade({ ...p.unit, criteria: criteria.map(c => c.id === "P4" ? { ...c, scope: "(i)" } : c) }, answer(), schema)).toThrow(E.GRADE_SCOPE);
    expect(() => prepareGrade({ ...p.unit, selectionInstruction: "Any 3" }, answer(), schema)).toThrow(E.GRADE_SCOPE);
    expect(() => prepareGrade({ ...p.unit, scoringRule: "alternative_branches", selectionInstruction: null,
      criteria: criteria.map((c, i) => ({ ...c, text: `Method ${i + 1}: ${c.text}` })) }, answer(), schema)).toThrow(E.GRADE_SCOPE);
  });
  it("caps children independently, counts parent points once, then deducts once and clamps the parent", () => {
    const criteria = ["(i)", "(i)", "(ii)", "parent"].map((scope, i) => ({ id: String(i), marks: 1, text: "Row " + i, scope }));
    const p = prepareGrade(unit({ criteria, schemeMaxMarks: 2, sectionTag: "A", selectionInstruction: "Maximum 2 words; deduct 1 mark",
      marks: { maximum: 2, source: "scheme", children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: 3 }], shared: false, review: null } }), answer(), schema);
    expect(validateGrade(p, reply(p, [], [1, 1, 1, 1]))).toMatchObject({ awardedMarks: 3, finalMarks: 2, effectiveMaximum: 2, maximumSource: "scheme", childSubtotals: [{ label: "(i)", marks: 1 }, { label: "(ii)", marks: 1 }] });
    expect(validateGrade(p, reply(p, [], [1, 1, 0, 0])).finalMarks).toBe(0);
    const zero = prepareGrade({ ...p.unit, marks: { ...p.unit.marks!, maximum: 0, source: "question" } }, answer(), schema);
    expect(validateGrade(zero, reply(zero, [], [1, 1, 1, 1])).finalMarks).toBe(0);
  });
  it("preserves unknown totals, zero allocations and legacy evidence shape; rejects review before grading", () => {
    const legacy = prepareGrade(unit({ schemeMaxMarks: null }), answer(), schema);
    expect(validateGrade(legacy, reply(legacy, ["LIGHT   ENERGY", "chlorophyll"]))).not.toHaveProperty("effectiveMaximum");
    const scoped = unit({ schemeMaxMarks: null, criteria: unit().criteria.map((c, i) => ({ ...c, scope: i === 0 ? "(i)" : "(ii)" })),
      marks: { maximum: null, source: "unknown", children: [{ label: "(i)", maxMarks: 0 }, { label: "(ii)", maxMarks: null }], shared: false, review: null } });
    const p = prepareGrade(scoped, answer(), schema);
    expect(validateGrade(p, reply(p, ["LIGHT   ENERGY", "chlorophyll"]))).toMatchObject({ awardedMarks: 2, finalMarks: 1, effectiveMaximum: null, maximumSource: "unknown", childSubtotals: [{ label: "(i)", marks: 0 }, { label: "(ii)", marks: 1 }] });
    for (const [review, code] of [["scope", E.GRADE_SCOPE], ["choice", E.GRADE_CHOICE]] as const)
      expect(() => prepareGrade({ ...scoped, marks: { ...scoped.marks!, review } }, answer(), schema)).toThrow(code);
    expect(() => prepareGrade({ ...scoped, criteria: unit().criteria }, answer(), schema)).toThrow(E.GRADE_SCOPE);
    const unallocated = prepareGrade({ ...scoped, criteria: unit().criteria, marks: { ...scoped.marks!, children: [{ label: "(i)", maxMarks: null }, { label: "(ii)", maxMarks: null }] } }, answer(), schema);
    expect(validateGrade(unallocated, reply(unallocated, ["LIGHT   ENERGY", "chlorophyll"]))).toMatchObject({ finalMarks: 2, effectiveMaximum: null, childSubtotals: [] });
  });
  it("requires printed limit and deduction AND schema permission", () => {
    const instruction = "Maximum 2 words; deduct 1 mark";
    const p = prepareGrade(unit({ sectionTag: "A", selectionInstruction: instruction }), answer(), schema);
    expect(validateGrade(p, reply(p, ["LIGHT   ENERGY", "chlorophyll"]))).toMatchObject({ awardedMarks: 1, lengthDeduction: { applied: 1 } });
    for (const u of [unit({ sectionTag: "A" }), unit({ sectionTag: "B", selectionInstruction: instruction })]) {
      const q = prepareGrade(u, answer(), schema);
      const r = reply(q, ["LIGHT   ENERGY", "chlorophyll"]);
      expect(validateGrade(q, r).lengthDeduction).toBeNull();
      expect(() => validateGrade(q, { ...r, lengthDeduction: 1, awardedMarks: 1 })).toThrow(E.GRADE_RESPONSE);
    }
  });
  it("rejects invalid points, totals, confidence, policy and extra keys", () => {
    const p = prepareGrade(unit(), answer(), schema);
    const good = reply(p, ["LIGHT   ENERGY", "chlorophyll"]);
    for (const r of [{ ...good, awardedMarks: 3 }, { ...good, confidence: 1.1 }, { ...good, confidence: NaN },
      { ...good, sectionPolicy: { ...good.sectionPolicy, lengthLimit: "per_scheme" } }, { ...good, probabilities: [] },
      ...[-1, Infinity, 2].map(points => ({ ...good, criteria: [{ ...good.criteria[0], points }, good.criteria[1]] }))])
      expect(() => validateGrade(p, r)).toThrow(E.GRADE_RESPONSE);
  });
  it("distinguishes strict response checks without leaking rejected text or changing the public code", () => {
    const p = prepareGrade(unit(), answer(), schema);
    const good = reply(p, ["LIGHT   ENERGY", "chlorophyll"]);
    const invalid = [
      ["response_shape", { ...good, PRIVATE_REJECTED_KEY: "PRIVATE_REJECTED_VALUE" }],
      ["criterion_evidence", { ...good, criteria: [{ ...good.criteria[0], evidence: "PRIVATE_REJECTED_VALUE" }, good.criteria[1]] }],
      ["keyword_count", { ...good, criteria: [{ ...good.criteria[0], keywords: [] }, good.criteria[1]] }],
      ["keyword_span", { ...good, criteria: [{ ...good.criteria[0], keywords: [{ id: "1", span: "LIGHT   ENERG" }] }, good.criteria[1]] }],
      ["keyword_match", { ...good, criteria: [{ ...good.criteria[0], keywords: [{ id: "1", span: "chlorophyll" }] }, good.criteria[1]] }],
      ["criterion_option", { ...good, criteria: [{ ...good.criteria[0], evidence: "chlorophyll" }, good.criteria[1]] }],
      ["awarded_marks", { ...good, awardedMarks: 1 }],
    ] as const;
    for (const [validationCheck, value] of invalid) {
      let caught: unknown;
      try { validateGrade(p, value); } catch (error) { caught = error; }
      expect(caught).toMatchObject({ code: E.GRADE_RESPONSE, message: E.GRADE_RESPONSE, validationCheck });
      expect(JSON.stringify(caught)).not.toContain("PRIVATE_REJECTED");
    }
    expect(validateGrade(p, good).finalMarks).toBe(1);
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
  const routing: RoleRoutingTable = { grader: { model: { providerId: "local", modelId: "grader" }, thinking: { kind: "preset", level: "low" }, temperature: 0.2, maxOutputTokens: 512 } };
  const call = createGrader({ paths, resourcesDir, global: () => routing, subject: async () => ({ roleOverrides: {
    grader: { model: { providerId: "local", modelId: "override" }, thinking: null, temperature: null, maxOutputTokens: null },
  } }), provider: () => ({ id: "local", baseUrl: url, thinkingLevelMap: { low: "medium" }, models: [
    { id: "override", contextLength: 4096, inputModalities: image ? ["text", "image"] : ["text"] },
  ] }), credential: async () => "PRIVATE_KEY", timeoutMs: 1000, fetch: (input, init) => {
    if (!String(input instanceof Request ? input.url : input).startsWith(url + "/")) throw new Error("external fetch forbidden");
    return fetch(input, init);
  } });
  const input: GradeInput = { subjectId: "subject", unit: unit(), answer: answer(), schemaId: "spm-science" };
  const report = vi.fn();
  return { paths, requests, input, report, call, url, resourcesDir, invoke: (i = input) => call(i, new AbortController().signal, report),
    setRaw: (s: string) => { raw = s; }, setFinish: (s: string) => { finish = s; },
    setImage: (v: boolean) => { image = v; }, hold: (after = 0) => { gateAfter = after; let release!: () => void; gate = new Promise<void>(resolve => { release = resolve; }); return () => { release(); gate = undefined; }; }, setStatus: (v: number) => { status = v; } };
}
describe("ChatGPT plan grading through Responses", () => {
  it("validates text grades and blocks uncertain diagram capability before dispatch", async () => {
    const paths = appPaths(await trackTempDir("plan-grader-"));
    const routing: RoleRoutingTable = { grader: { model: { providerId: "plan", modelId: "listed" }, thinking: { kind: "preset", level: "low" }, temperature: null, maxOutputTokens: null } };
    let raw = JSON.stringify(reply(prepareGrade(unit(), answer(), schema), ["LIGHT   ENERGY", "chlorophyll"]));
    let complete = true;
    const send = vi.fn(async () => {
      const delta = `data: ${JSON.stringify({ type: "response.output_text.delta", delta: raw })}\n\n`;
      const end = `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}\n\n`;
      return new Response(delta + (complete ? end : ""), { headers: { "content-type": "text/event-stream" } });
    });
    const credential = vi.fn(async () => { throw new Error("API key path must not be used"); });
    const call = createGrader({ paths, resourcesDir: join(process.cwd(), "resources"), global: () => routing,
      subject: async () => ({ roleOverrides: {} }), provider: () => ({ id: "plan", kind: "chatgpt-plan", connectionState: "connected", thinkingLevelMap: {},
        models: [{ id: "listed", contextLength: null, inputModalities: [] }] }), credential,
      dispatchPlan: async (_id, input, beforeSend) => { await beforeSend?.(); return callPlanResponses({ ...input, accessToken: "synthetic-token", fetch: send }); } });
    const input: GradeInput = { subjectId: "subject", unit: unit(), answer: answer(), schemaId: "spm-science" };
    const invoke = (i = input) => call(i, new AbortController().signal, vi.fn());
    expect((await invoke()).finalMarks).toBe(1);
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
    const u = unit({ questionText: 'Explain <figure id="f1"/>', fragments: [{ pageKey: "question:1", box: [0, 0, 1, 1] }] });
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=", "base64");
    await expect(invoke({ ...input, unit: u, diagrams: [{ figureId: "f1", pageKey: "question:1", bytes, mimeType: "image/png" }] })).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    expect(send).toHaveBeenCalledTimes(3);
    expect(credential).not.toHaveBeenCalled();
  });
});

describe("5a single call on a loopback provider", () => {
  it("changes grade identity for scoped caps and row membership and dispatches nothing for review", async () => {
    const f = await setup();
    const legacy = await f.invoke();
    const scoped = unit({ criteria: unit().criteria.map(c => ({ ...c, scope: "(i)" })),
      marks: { maximum: 1, source: "scheme", children: [{ label: "(i)", maxMarks: 1 }], shared: false, review: null } });
    const input = { ...f.input, unit: scoped };
    const first = await f.invoke(input);
    const second = await f.invoke({ ...input, unit: { ...scoped, marks: { ...scoped.marks!, children: [{ label: "(i)", maxMarks: 0 }] } } });
    const third = await f.invoke({ ...input, unit: { ...scoped, criteria: scoped.criteria.map((c, i) => ({ ...c, scope: i === 0 ? "(i)" : "parent" })) } });
    expect(new Set([legacy.gradingInputDigest, first.gradingInputDigest, second.gradingInputDigest, third.gradingInputDigest]).size).toBe(4);
    expect([first.finalMarks, second.finalMarks, third.finalMarks]).toEqual([1, 0, 1]);
    for (const [review, code] of [["scope", E.GRADE_SCOPE], ["choice", E.GRADE_CHOICE]] as const)
      await expect(f.invoke({ ...input, unit: { ...scoped, marks: { ...scoped.marks!, review } } })).rejects.toMatchObject({ code });
    expect(f.requests).toHaveLength(4);
    expect(legacy).not.toHaveProperty("effectiveMaximum");
    expect(await f.invoke()).toMatchObject({ gradingInputDigest: legacy.gradingInputDigest });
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
  it("uses the editor's saved matching choice and Markdown body on the next offline grading call", async () => {
    const f = await setup();
    const marker = "Underlined definitions require the listed keywords.";
    const draft = editSchemaBody(
      editSchemaField(schemaText, ["matching_policy", "bold_underline"], "required_exact"),
      inspectSchemaDraft(schemaText).body + "\n\n## Editor check\n\n- " + marker,
    );
    await writeSchema(f.paths, f.resourcesDir, "spm-science", draft);
    const revised = parseSchemaText(draft, "spm-science", "user");
    const exactAnswer = answer("light energy and chlorophyll");
    f.setRaw(JSON.stringify(reply(prepareGrade(unit(), exactAnswer, revised), ["light energy", "chlorophyll"])));
    await f.invoke({ ...f.input, answer: exactAnswer });
    expect(f.requests).toHaveLength(1);
    const request = JSON.stringify(f.requests[0]);
    expect(request).toContain("required_exact");
    expect(request).toContain(marker);
    expect(await readFile(join(f.resourcesDir, "schemas", "spm-science.md"), "utf8")).toBe(schemaText);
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
      const links = linksFor(u,[...stemPages,page]);
      const plan = await f.call.prepare({...f.input,unit:u,answer:{...f.input.answer,unitId}},links,"fixture");
      await plan.invoke(links.map(l=>({...l,bytes:png,mimeType:"image/png"})),new AbortController().signal,f.report);
      expect(JSON.stringify(f.requests.at(-1)).split(png.toString("base64"))).toHaveLength(4);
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
    const plan = await f.call.prepare({ ...f.input, unit: u }, links, "fixture");
    const diagrams = links.map(l => ({ ...l, bytes: png, mimeType: "image/png" as const }));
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
    expect(JSON.stringify(f.requests[0]).split(png.toString("base64"))).toHaveLength(4);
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
    const u = unit({ questionText: 'Explain <figure id="f1"/>', fragments: [{ pageKey: "question:1", box: [0, 0, 1, 1] }] });
    const input = { ...f.input, unit: u };
    await expect(f.invoke(input)).rejects.toMatchObject({ code: E.GRADE_IMAGE });
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=", "base64");
    const withImage: GradeInput = { ...input, diagrams: [{ figureId: "f1", pageKey: "question:1", bytes, mimeType: "image/png" }] };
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
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=", "base64");
async function seedPaper(service: SessionAnalysisService, paths: ReturnType<typeof appPaths>, address = ids, diagram = false) {
  const dir = sessionDir(paths, address.subjectId, address.sessionId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "question.pdf"), "%PDF-1.4 synthetic question");
  await writeFile(join(dir, "scheme.pdf"), "%PDF-1.4 synthetic scheme");
  await service.ensureOpenForRead(address.subjectId, address.sessionId);
  const harness = await service.harnessForTest(address.subjectId, address.sessionId);
  const [questionSha256, schemeSha256] = await Promise.all([sha256File(join(dir, "question.pdf")), sha256File(join(dir, "scheme.pdf"))]);
  const base = (unitId: string): PageUnit => ({ unitId, isContinuation: false, questionText: null, box: null,
    questionMarks: null, schemeMaxMarks: null, trailingParentTotal: null, scoringRule: "unknown",
    selectionInstruction: null, criteria: [], figureRefs: [] });
  await harness.commit(async tx => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    Object.assign(manifest, { runId: address.runId, status: "complete", questionSha256, schemeSha256, pageKeys: ["q:01", "s:01"] });
    const question = await tx.doc(PageAnalysisDoc, pageDocKey(address.runId, "q:01"), "q:01");
    const scheme = await tx.doc(PageAnalysisDoc, pageDocKey(address.runId, "s:01"), "s:01");
    Object.assign(question, { runId: address.runId, status: "committed", slot: "question", pageKind: "question", pageNumber: 1,
      sectionHeading: "Section B", units: ["1(a)", "1(b)"].map((unitId, i) => ({
        ...base(unitId), questionText: diagram && i === 0 ? 'Explain <figure id="fig1"/>' : "Explain.",
        questionMarks: 1, box: [0.1, 0.1 + i * 0.4, 0.3, 0.2], figureRefs: diagram && i === 0 ? ["fig1"] : [],
      })), figures: diagram ? [{ id: "fig1", caption: null, box: [0.1, 0.1, 0.2, 0.1], sharedAcrossUnits: false }] : [] });
    Object.assign(scheme, { runId: address.runId, status: "committed", slot: "scheme", pageKind: "scheme", pageNumber: 1,
      sectionHeading: "Section B", units: ["1(a)", "1(b)"].map(unitId => ({ ...base(unitId),
        schemeMaxMarks: 1, scoringRule: "sum_all", criteria: unit().criteria })) });
    for (const unitId of ["1(a)", "1(b)"]) {
      const seed = { runId: address.runId, unitId };
      const cell = await tx.doc(AnswerDoc, answerKey(seed), seed);
      cell.current = { ...answer(), ...seed };
    }
  }, ctx);
  return { dir, harness };
}
async function durableSetup(diagram = false) {
  const f = await setup();
  const host = { grader: f.call, schemaId: async () => "spm-science" };
  const voiceHost: VoiceHost = {
    policy: async () => ({ schema, digest: "fixture-policy", medium: "DLP" }),
    acquireCapture: () => { throw new Error("live capture forbidden"); },
    acquireFormat: () => { throw new Error("live formatter forbidden"); },
    credential: async () => { throw new Error("live speech forbidden"); },
    format: async () => { throw new Error("live formatter forbidden"); },
    notify: vi.fn(),
  };
  const make = () => new SessionAnalysisService(f.paths, voiceHost, host);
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
  return { ...f, ...seeded, notify, grading, service: () => service, reopen, make };
}
describe("5b pinned SQLite grading lifecycle", () => {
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
  it("admits no task or grader request for a deficit or ambiguous grouped rubric", async () => {
    const f = await durableSetup();
    await f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      q.units[0]!.questionMarks = 10;
      const s = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "s:01"), "s:01");
      s.units[0]!.criteria = Array.from({ length: 5 }, (_,i) => ({ id: String(i), text: "Aspect/reason " + i, marks: 1 }));
      s.units[0]!.schemeMaxMarks = null;
      s.units[1]!.markGroups = [{ id: "P", kind: "unresolved", marks: 2, instruction: "F + 1P",
        scope: null, rows: [{ id: "P1", text: "Candidate", marks: null }] }];
    }, ctx);
    const rows = (await f.grading().start(ids.runId)).rows;
    expect(rows.map(r => [r.state, r.code, r.grade])).toEqual([["ungraded", E.GRADE_COVERAGE, null], ["ungraded", E.GRADE_GROUP, null]]);
    expect(f.requests).toHaveLength(0);
    expect(f.notify).toHaveBeenCalledTimes(2);
  });
  it("retains the saved legacy grade and digest when a new coverage veto applies", async () => {
    const f = await durableSetup();
    const saved = (await f.grading().start(ids.runId, "1(a)")).rows[0]!;
    expect(saved.state).toBe("committed");
    // Raw legacy question allocation was not a grading-input denominator.
    await f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      q.units[0]!.questionMarks = 3;
    }, ctx);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(saved);
    expect(f.requests).toHaveLength(1);
  });
  it("keeps scope review ungraded without dispatch, lets a corrected printed selection grade, and restores review", async () => {
    const f = await durableSetup();
    const address = { ...ids, unitId: "1(a)" };
    const scope = { parentMaxMarks: null, children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: 1 }], requirement: "required" as const, instruction: "Answer all parts." };
    const criteria = unit().criteria.map((c, i) => ({ ...c, scope: i === 0 ? "(i)" : "(ii)" }));
    await f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      const s = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "s:01"), "s:01");
      q.units[0]!.questionScope = scope;
      s.units[0]!.schemeMaxMarks = null;
      s.units[0]!.criteria = criteria.map((c, i) => ({ ...c, scope: i === 0 ? c.scope : null }));
    }, ctx);
    const blocked = { unitId: address.unitId, revision: 1, state: "ungraded", grade: null, code: E.GRADE_SCOPE };
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(blocked);
    expect(f.notify).not.toHaveBeenCalled();
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(blocked);
    expect(f.notify).not.toHaveBeenCalled();
    expect((await f.grading().start(ids.runId, address.unitId)).rows[0]).toEqual(blocked);
    expect(f.requests).toHaveLength(0);
    expect(f.notify).toHaveBeenCalledTimes(1);
    const first = await f.grading().start(ids.runId);
    expect(first.rows[0]).toEqual(blocked);
    expect(first.rows[1]!.state).toBe("committed");
    expect(f.requests).toHaveLength(1);
    const content = { criteria, scoringRule: "sum_all" as const, selectionInstruction: null, schemeMaxMarks: null };
    const piece = { pageNumber: 1, box: [0, 0, 1, 1] as [number,number,number,number], bytes: Uint8Array.from(png).buffer, pixelWidth: 1, pixelHeight: 1 };
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    const read = vi.fn(async () => JSON.stringify({ unitId: address.unitId, ...content }));
    const preview = await f.service().readSchemeRepair({ ...address, pieces: [piece] }, 9, read);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(blocked);
    await f.service().changeSchemeRepair({ ...address, previewId: preview.previewId, content: preview.content }, 9, false);
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual({ ...blocked, code: null });
    expect(f.requests).toHaveLength(1);
    const result = await f.grading().start(ids.runId);
    expect(result.rows[0]).toMatchObject({ state: "committed", grade: { finalMarks: 2, effectiveMaximum: 2, maximumSource: "children", childSubtotals: [{ label: "(i)", marks: 1 }, { label: "(ii)", marks: 1 }] } });
    expect(result.rows[1]).toEqual(first.rows[1]);
    expect(f.requests).toHaveLength(2);
    await f.reopen();
    expect((await f.grading().state(ids.runId)).rows).toEqual(result.rows);
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    await f.service().changeSchemeRepair(address, 9, true);
    expect((await f.grading().state(ids.runId)).rows[0]).toEqual(blocked);
    expect(f.requests).toHaveLength(2);
  });
  it("manual scheme preview is reversible, durable and invalidates only the affected grade", async () => {
    const f = await durableSetup();
    const before = await f.grading().start(ids.runId);
    const address = { ...ids, unitId: "1(b)" };
    const content = { criteria: unit().criteria, scoringRule: "sum_all" as const, selectionInstruction: null, schemeMaxMarks: 1 };
    const piece = { pageNumber: 1, box: [0, 0, 1, 1] as [number,number,number,number], bytes: Uint8Array.from(png).buffer, pixelWidth: 1, pixelHeight: 1 };
    const request = { ...address, pieces: [piece] };
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    const call = vi.fn(async () => JSON.stringify({ unitId: address.unitId, ...content }));
    await expect(f.service().readSchemeRepair(request, 10, call)).rejects.toMatchObject({code:E.INVALID});
    expect(call).not.toHaveBeenCalled();
    await expect(f.service().readSchemeRepair({...request, pieces:[{...piece,pageNumber:2}]}, 9, call)).rejects.toMatchObject({code:E.INVALID});
    expect(call).not.toHaveBeenCalled();
    const preview = await f.service().readSchemeRepair(request, 9, call);
    expect(call).toHaveBeenCalledTimes(1);
    expect(await f.grading().state(ids.runId)).toEqual(before);
    const edited = { ...preview.content, scoringRule: "any_k_of_n" as const, selectionInstruction: "Mana-mana 3P\nAny 3P",
      schemeMaxMarks: null, criteria: ["i", "P1", "P2", "P3", "P4"].map(id => ({ id, text: "Point " + id, marks: 1 })) };
    await f.service().changeSchemeRepair({...address, previewId:preview.previewId, content:edited}, 9, false);
    const after = await f.grading().state(ids.runId);
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(after.rows[1]).toMatchObject({state:"ungraded",revision:1,grade:null});
    expect(f.requests).toHaveLength(2);
    await f.reopen();
    f.service().beginAgentLogVisit(ids.subjectId, ids.sessionId, 9)();
    expect(await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId)).toMatchObject({schemeMaxMarks:null,manualScheme:{regions:[{pageNumber:1,box:[0,0,1,1]}],content:edited}});
    expect(await f.grading().state(ids.runId)).toEqual(after);
    const prepared = prepareGrade(unit(edited), answer(), schema);
    f.setRaw(JSON.stringify(reply(prepared, [], [1, 1, 1, 1, 0])));
    const regraded = await f.grading().start(ids.runId);
    expect(regraded.rows[1]?.grade?.finalMarks).toBe(4);
    expect(regraded.rows[0]).toEqual(before.rows[0]);
    expect(f.requests).toHaveLength(3);
    await expect(f.service().readSchemeRepair(request, 9, async () => JSON.stringify({unitId:"1(a)",...content}))).rejects.toMatchObject({code:E.INVALID});
    expect(await f.grading().state(ids.runId)).toEqual(regraded);
    await f.service().changeSchemeRepair(address, 9, true);
    expect(await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId)).toMatchObject({schemeMaxMarks:1,schemePages:[1]});
    expect((await f.service().readUnit(ids.subjectId, ids.sessionId, address.unitId))?.manualScheme).toBeUndefined();
    expect(await f.grading().state(ids.runId)).toEqual(before);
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
      if (manual) await saveScheme(tx, m, "1(a)", { criteria: unit().criteria, scoringRule:"sum_all",selectionInstruction:null,schemeMaxMarks:1 }, [{pageNumber:1,box:[0,0,1,1]}]);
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
      expect((await f.harness.snapshot(GradeDoc, gradeKey(i), ctx))?.grade).toMatchObject({ awardedMarks: 2, finalMarks: 1, route: { model: "override" } });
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
  it("rejects late results for changed criterion scopes even when the parent maximum and answer revision stay the same", async () => {
    const f = await durableSetup();
    const scopedCriteria = unit().criteria.map((c, i) => ({ ...c, scope: i === 0 ? "(i)" : "(ii)" }));
    const writeCriteria = async (criteria: typeof scopedCriteria) => f.harness.commit(async tx => {
      const q = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "q:01"), "q:01");
      const s = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, "s:01"), "s:01");
      q.units[0]!.questionScope = { parentMaxMarks: 1, children: [{ label: "(i)", maxMarks: 0 }, { label: "(ii)", maxMarks: 1 }], requirement: "required", instruction: "Answer all parts." };
      s.units[0]!.criteria = criteria;
    }, ctx);
    await writeCriteria(scopedCriteria);
    f.setRaw(JSON.stringify(reply(prepareGrade(unit(), answer(), schema), ["LIGHT   ENERGY", null])));
    const release = f.hold();
    const start = f.grading().start(ids.runId);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    await writeCriteria(scopedCriteria.map(c => ({ ...c, scope: c.scope === "(i)" ? "(ii)" : "(i)" })));
    release();
    const late = await start;
    expect(late.rows.map(r => [r.revision, r.state])).toEqual([[1, "ungraded"], [1, "committed"]]);
    expect(f.requests).toHaveLength(2);
    const retried = await f.grading().start(ids.runId);
    expect(retried.rows[0]).toMatchObject({ state: "committed", grade: { finalMarks: 1, effectiveMaximum: 1, childSubtotals: [{ label: "(i)", marks: 0 }, { label: "(ii)", marks: 1 }] } });
    expect(retried.rows[1]).toEqual(late.rows[1]);
    expect(f.requests).toHaveLength(3);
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
    }, ctx);
    let request: IpcRequest<"analysis:requestPage"> | undefined;
    f.service().setPageRequester(r => { request = r; return 7; });
    const start = f.grading().start(ids.runId, sharedOnly ? "1(b)" : undefined);
    await vi.waitFor(() => expect(request?.requestId).toBeTruthy());
    expect(f.requests).toHaveLength(0);
    const r = request!;
    expect(r.pageKey).toBe("q:01");
    const input = { ...r, kind: "image" as const, mimeType: "image/png", bytes: png, pixelWidth: 1, pixelHeight: 1, senderId: 7,
      sha256: createHash("sha256").update(png).digest("hex") };
    expect((await f.service().submitBitmap({ ...input, requestId: "stale" })).accepted).toBe(false);
    expect((await f.service().submitBitmap({ ...input, senderId: 8 })).accepted).toBe(false);
    expect((await f.service().submitBitmap(input)).accepted).toBe(true);
    expect((await start).rows.map(r => r.state)).toEqual([sharedOnly ? "ungraded" : "committed", "committed"]);
    expect(f.requests).toHaveLength(sharedOnly ? 1 : 2);
    expect(JSON.stringify(f.requests[0])).toContain(png.toString("base64"));
    expect(JSON.stringify(f.requests[0])).toContain("fig1");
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
    const service = new SessionAnalysisService(paths, undefined, { grader, schemaId: async () => "spm-science" });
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
    confidence:{source:"grader_estimate",value:0.8},markCount:2,anchorCount:2,hitCount:2,missCount:0,
  });
  expect(rows.find(r=>r.scope==="grading.settle"&&r.status==="uncertain")?.context.code).toBe(E.GRADE_RESPONSE);
  const disk = await readFile(handle.path,"utf8");
  for (const privateValue of ["PRIVATE_PROVIDER_ERROR","PRIVATE_RAW","PRIVATE_NORMALIZED","PRIVATE_KEY","chlorophyll","LIGHT   ENERGY",f.dir]) expect(disk+JSON.stringify(page)).not.toContain(privateValue);
  expect(rows.some(r=>r.scope==="grading.response"&&r.context.usage?.inputTokens===4)).toBe(true);
});
