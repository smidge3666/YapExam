import { listenLoopback, requestGate, streamChat } from "../test-support/loopback.js";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { SessionAnalysisService } from "../analysis/session-analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { sessionDir } from "../paths.js";
import { sha256File } from "../fs.js";
import { bindPageObservation } from "../analysis/page-validation.js";
import { buildStructureSnapshot } from "../analysis/paper-structure-snapshot.js";
import { verifyStructure } from "../analysis/paper-structure-validation.js";
import { assembleStructure } from "../analysis/paper-structure-assembler.js";
import { reconcileStructure } from "../analysis/structure-projection.js";
import type { PageDoc } from "../analysis/analysis-docs.js";
import type { VoiceHost } from "../voice/answer-service.js";
import type { PageUnit } from "@shared/analysis.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, vi } from "vitest";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { StoredAnswer } from "@shared/voice.js";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { parseSchemaText } from "../analysis/schema-parser.js";
import { createGrader, prepareGrade, type GradeInput } from "../grading/grader.js";
import type { RoleRoutingTable } from "@shared/types.js";

export const schemaText = await readFile(join(process.cwd(), "resources/schemas/general.md"), "utf8");
export const schema = parseSchemaText(schemaText, "general", "bundled");
export const unit = (override: Partial<GradableUnit> = {}): GradableUnit => ({
  ...emptyUnit("1(a)"), runId: "run", sectionTag: "B", questionText: "Explain.", requiresVisualGrading: false,
  marks: {status:"resolved", maximum:1, source:"agreement", children:[], shared:false, questionMaximum:1, schemeMaximum:1, childrenMaximum:null},
  rubric: {contractVersion:3,unitId:"1(a)",schemeText:"P1: **light energy** [1]\nP2: chlorophyll [1]",fragments:[],completeness:"complete", marks:{status:"resolved", maximum:1, source:"agreement", questionMaximum:1, schemeMaximum:1, childrenMaximum:null}},
  ...override,
});
export const answer = (finalText = "LIGHT   ENERGY and chlorophyll"): StoredAnswer => ({
  runId: "run", unitId: "1(a)", revision: 1, finalText, answered: true, submissionId: "submission",
  rawTranscript: "PRIVATE_RAW", normalizedText: "PRIVATE_NORMALIZED", segments: [], formatId: null,
  committedAt: 1, language: { status: "unassessed", basis: "typed_only", policyDigest: "synthetic", language: "en", totalWords: 0, taggedWords: 0, foreignWords: 0, proceeded: false },
});
export const resolved = (maximum = 1, children: {label: string; maxMarks: number | null}[] = []) => ({
  status: "resolved" as const, maximum, source: "agreement" as const, children, shared: false,
  questionMaximum: maximum, schemeMaximum: maximum, childrenMaximum: null,
});
export const flatUnit = (schemeText = "P1: **light energy** [1]", maximum = 1, children: {label: string; maxMarks: number | null}[] = []) => {
  const marks = resolved(maximum, children);
  return unit({ marks, rubric: { contractVersion: 3, unitId: "1(a)", schemeText, fragments: [], completeness: "complete", marks } });
};
export const item = (id: string, awardedMarks = 1, scope: string | null = null, availableMarks = 1) => ({ id, scope, availableMarks, awardedMarks, reason: "Equivalent notation or meaning" });
export const flatReply = (items = [item("P1")], totalAward = items.reduce((n, i) => n + i.awardedMarks, 0)) => ({ status: "graded", items, totalAward, confidence: 0.8 });

export const reply = (_p: ReturnType<typeof prepareGrade>, spans: (string | null)[], points: number[] = spans.map((x,i) => x && i === 0 ? 1 : 0)) => flatReply(points.map((n, i) => item("P" + (i + 1), n)));

export const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });
export async function setup(localOnly = false) {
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
    streamChat(res, { id: "test", model: "grader", text: raw, finish, usage: { prompt_tokens: 4, completion_tokens: 2 } });
  });
  const url = localOnly ? "http://127.0.0.1:1" : (await listenLoopback(server)).baseUrl;
  let image = true;
  const routing: RoleRoutingTable = { grader: { model: { providerId: "local", modelId: "grader" }, thinking: { kind: "preset", level: "low" }, temperature: 0.2, maxOutputTokens: 512 }, vision: { model: { providerId: "local", modelId: "visual" }, thinking: { kind: "preset", level: "low" }, temperature: 0.1, maxOutputTokens: 512 } };
  const call = createGrader({ paths, resourcesDir, global: () => routing, subject: async () => ({ roleOverrides: {
    grader: { model: { providerId: "local", modelId: "override" }, thinking: null, temperature: null, maxOutputTokens: null },
  } }), provider: () => ({ id: "local", baseUrl: url, thinkingLevelMap: { low: "medium" }, models: [
    { id: "override", contextLength: 4096, inputModalities: image ? ["text", "image"] : ["text"] },
    { id: "visual", contextLength: 4096, inputModalities: image ? ["text", "image"] : ["text"] },
  ] }), credential: async () => "PRIVATE_KEY", timeoutMs: 1000, fetch: (input, init) => {
    if (localOnly) throw new Error("Local grading must not fetch");
    if (!String(input instanceof Request ? input.url : input).startsWith(url + "/")) throw new Error("external fetch forbidden");
    return fetch(input, init);
  } });
  const input: GradeInput = { subjectId: "subject", unit: unit(), answer: answer(), schemaId: "general" };
  const report = vi.fn();
  return { paths, requests, input, report, call, url, resourcesDir, invoke: (i = input) => call(i, new AbortController().signal, report),
    setRaw: (s: string) => { raw = s; }, setFinish: (s: string) => { finish = s; },
    setImage: (v: boolean) => { image = v; }, hold: (after = 0) => { gateAfter = after; const { pending, release } = requestGate(); gate = pending; return () => { release(); gate = undefined; }; }, setStatus: (v: number) => { status = v; } };
}
export const ids = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run" };
export const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
// Full-sized valid synthetic page for the strict raster broker boundary.
export function syntheticPagePng(width: number, height: number) {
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
export const rawPage = syntheticPagePng(1200,1600);
export async function seedPaper(service: SessionAnalysisService, paths: ReturnType<typeof appPaths>, address = ids, diagram = false) {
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
export async function durableSetup(diagram = false, schemaId: string | null = "general", localOnly = false) {
  const f = await setup(localOnly);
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
export async function seedVerifiedUnit(f: Awaited<ReturnType<typeof durableSetup>>, paperType: "subjective" | "objective" | "auto",
    { pinned = true, keyed = false, extraWritten = 0, unallocated = false, grid = false } = {}) {
  let target = "";
  const labels = Array.from({ length: 1 + extraWritten }, (_, i) => String(i + 1));
  await f.harness.commit(async tx => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    const pages: PageDoc[] = [];
    for (const slot of ["question", "scheme"] as const) {
      const pageKey = slot === "question" ? "q:01" : "s:01";
      const p = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId,pageKey),pageKey);
      const diagram = grid && slot === "question";
      Object.assign(p,{extractionVersion:4,attempts:1,committedAt:100,units:[],observation:bindPageObservation({version:4,fragments:labels.map((printedLabel, i) => ({
        printedLabel, markdown:diagram && i === 0 ? '1. Choose.\nA  B\n\nC  D\n\n<figure id="grid"/>' : keyed && i === 0 ? (slot === "question" ? "1. Choose. A Red B Blue" : "1. B")
          : slot === "question" ? "Explain." : "P1: light energy [1]",
        box:[.1,.1 + .3 * i,.5,.2],kind:diagram && i === 0 ? "figure" : "text",marks:unallocated ? null : {text:"[1]",amounts:[1]},requiresVisualGrading:slot === "question",
        figureRefs:diagram && i === 0 ? ["grid"] : [],
      })),figures:diagram ? [{id:"grid",caption:null,box:[.1,.1,.5,.2]}] : []},{runId:ids.runId,slot,pageNumber:1,attempt:1})});
      pages.push(JSON.parse(JSON.stringify(p)));
    }
    manifest.extractionVersion = 4;
    manifest.paperType = paperType;
    if (!pinned) manifest.schemaSnapshot = null;
    const promptHash = "a".repeat(64);
    const pageCounts = {question:1,scheme:1};
    const snapshot = buildStructureSnapshot({manifest,pages,pageCounts,promptHash});
    const choice = keyed ? { options: (grid ? ["A","B","C","D"] : ["A","B"]).map(id => ({ id, sources: ["Q1.1"] })), key: { source: "S1.1", id: "B" } } : undefined;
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
