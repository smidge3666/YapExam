import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { StoredAnswer } from "@shared/voice.js";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { parseSchemaText } from "../analysis/schema-parser.js";
import { createGrader, prepareGrade, validateGrade, type GradeInput } from "./grader.js";
import type { RoleRoutingTable } from "@shared/types.js";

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
});

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });
async function setup() {
  const paths = appPaths(await trackTempDir("spm5a-"));
  const resourcesDir = join(process.cwd(), "resources");
  const requests: Record<string, unknown>[] = [];
  let raw = JSON.stringify(reply(prepareGrade(unit(), answer(), schema), ["LIGHT   ENERGY", "chlorophyll"]));
  let finish = "stop", status = 200;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    requests.push(JSON.parse(body));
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
  return { paths, requests, input, report, invoke: (i = input) => call(i, new AbortController().signal, report),
    setRaw: (s: string) => { raw = s; }, setFinish: (s: string) => { finish = s; },
    setImage: (v: boolean) => { image = v; }, setStatus: (v: number) => { status = v; } };
}
describe("5a single call on a loopback provider", () => {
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
