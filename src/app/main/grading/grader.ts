import { createHash } from "node:crypto";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { StoredAnswer } from "@shared/voice.js";
import type { Box, Criterion, GradeEvidence, GradingRoute } from "@shared/analysis.js";
import { E, type GradeCode } from "@shared/errors.js";
import { ANALYSIS_CONFIG } from "../analysis/analysis-config.js";
import { inlineFigureIds } from "../analysis/figure-links.js";
import { resolveLabelledCount } from "../analysis/labelled-count.js";
import { loadRolePrompt } from "../analysis/role-prompt.js";
import { readSchema } from "../schema-service.js";
import { parseSchemaText, type GradingPolicy, type ParsedSchema } from "../analysis/schema-parser.js";
import { createRoleChatCaller, RoleChatFault, type RoleChatDeps, type FormatterLog } from "../voice/formatter-caller.js";
import type { LengthLimit } from "../voice/language-policy.js";

export type { GradeCode } from "@shared/errors.js";
export class GradeFault extends Error {
  constructor(readonly code: GradeCode) { super(code); }
}
function check(value: unknown, code: GradeCode = E.GRADE_RESPONSE): asserts value {
  if (!value) throw new GradeFault(code);
}
const C = { maxJsonBytes: 128 * 1024, maxCriteria: 200, maxAnchors: 400, maxImages: 8 };
const rubric = (ok: unknown) => check(ok, E.GRADE_RUBRIC);
const record = (x: unknown, keys: readonly string[]) => {
  check(x && typeof x === "object" && !Array.isArray(x));
  const r = x as Record<string, unknown>;
  check(Object.keys(r).length === keys.length && keys.every(k => Object.hasOwn(r, k)));
  return r;
};
function amount(x: unknown): number {
  check(typeof x === "number" && Number.isFinite(x) && x >= 0);
  return x;
}
const equal = (a: number, b: number) => Math.abs(a - b) <= 1e-8;
const canonical = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const plain = (s: string) => s.replace(/<\/?[bu]>/g, "").trim();
const normalize = (s: string, policy: GradingPolicy) => policy.boldUnderline === "required_exact" ? s : canonical(s);
function verbatimSpan(text: string, span: string) {
  const word = /[\p{L}\p{N}\p{M}_]/u;
  for (let i = text.indexOf(span); i >= 0; i = text.indexOf(span, i + 1)) {
    if ((!word.test(span[0]!) || !word.test(text[i - 1] ?? "")) &&
        (!word.test(span.at(-1)!) || !word.test(text[i + span.length] ?? ""))) return true;
  }
  return false;
}
function contains(haystack: string, needle: string, policy: GradingPolicy) {
  const h = normalize(haystack, policy), n = normalize(needle, policy);
  if (!n) return false;
  const word = /[\p{L}\p{N}\p{M}_]/u;
  for (let i = h.indexOf(n); i >= 0; i = h.indexOf(n, i + 1)) {
    if ((!word.test(n[0]!) || !word.test(h[i - 1] ?? "")) &&
        (!word.test(n.at(-1)!) || !word.test(h[i + n.length] ?? ""))) return true;
  }
  return false;
}

type Anchor = { id: string; text: string };
type Option = { text: string; anchors: Anchor[] };
type PreparedCriterion = Criterion & { options: Option[]; group: string | null };
type SectionPolicy = { sectionTag: string; lengthLimit: LengthLimit };
type Selection = { kind: "count"; limit: number; criterionIds?: string[] } | { kind: "marks" | "one_group"; limit: number } | null;
type Deduction = { evidence: string; maxWords: number; marks: number; wordCount: number; applied: number } | null;
export type LinkedDiagram = { figureId: string; pageKey: string; bytes: Uint8Array; mimeType: "image/png" | "image/jpeg" };
export type GradeInput = { subjectId: string; unit: GradableUnit; answer: StoredAnswer; schemaId: string; diagrams?: readonly LinkedDiagram[] };
type Prepared = { unit: GradableUnit; text: string; policy: GradingPolicy; sectionPolicy: SectionPolicy;
  criteria: PreparedCriterion[]; selection: Selection; lengthDeduction: Deduction; schemaBody: string };

function prepareCriterion(c: Criterion, policy: GradingPolicy, group: string | null): PreparedCriterion {
  // Split only explicit, schema-declared standalone alternatives outside markup.
  const pieces = c.text.split(new RegExp("(\\s+(?:" + policy.alternativeSeparators.join("|") + ")\\s+)", "iu"));
  const options: Option[] = [];
  let buffer = "", depth = 0, anchorIndex = 0;
  function finish() {
    const anchors: Anchor[] = [];
    // Accept properly nested b/u markup; collect outermost mandatory phrases.
    const stack: { tag: string; start: number }[] = [];
    for (const m of buffer.matchAll(/<[^>]*>/g)) {
      const tag = /^<(\/?)([bu])>$/.exec(m[0]);
      rubric(tag);
      if (!tag) throw new GradeFault(E.GRADE_RUBRIC);
      if (!tag[1]) stack.push({ tag: tag[2]!, start: m.index! + m[0].length });
      else {
        const top = stack.pop();
        rubric(top?.tag === tag[2]);
        if (!stack.length && top) {
          const text = plain(buffer.slice(top.start, m.index));
          rubric(text);
          anchors.push({ id: String(++anchorIndex), text });
        }
      }
    }
    rubric(!stack.length && plain(buffer));
    options.push({ text: plain(buffer), anchors });
    buffer = "";
  }
  for (const [i, part] of pieces.entries()) {
    if (i % 2 && depth === 0) { finish(); continue; }
    buffer += part;
    for (const tag of part.matchAll(/<(\/?)[bu]>/g)) depth += tag[1] ? -1 : 1;
  }
  finish();
  return { ...c, options, group };
}

function labelledCount(instruction: string, criteria: Criterion[]): Selection {
  const resolved = resolveLabelledCount(instruction, criteria);
  check(resolved, E.GRADE_RUBRIC);
  return { kind: "count", ...resolved };
}

function selectionFor(unit: GradableUnit): { selection: Selection; groups: (string | null)[] } {
  const instruction = unit.selectionInstruction?.trim() ?? "";
  const groups = unit.criteria.map(() => null);
  if (unit.scoringRule === "sum_all") {
    // Unknown selection instructions cannot be silently treated as sum-all.
    rubric(!instruction || /^(?:all|semua)(?:\s+(?:points|criteria|isi))?$/iu.test(instruction) || parseLength(instruction));
    return { selection: null, groups };
  }
  if (unit.scoringRule === "any_k_of_n") {
    const m = /^(any|mana[- ]mana|max(?:imum)?|maks(?:imum)?)(?:\s+)(\d+|one|two|three|four|five|six|seven|eight|nine|ten|satu|dua|tiga|empat|lima|enam|tujuh|lapan|sembilan|sepuluh)(?:\s*[x×]\s*(\d+(?:\.\d+)?))?(?:\s+(?:marks?|markah|points?|isi))?$/iu.exec(instruction);
    if (!m) return { selection: labelledCount(instruction, unit.criteria), groups };
    const words = ["one two three four five six seven eight nine ten", "satu dua tiga empat lima enam tujuh lapan sembilan sepuluh"];
    const count = /^\d+$/.test(m[2]!) ? Number(m[2]) : Math.max(...words.map(w => w.split(" ").indexOf(m[2]!.toLowerCase()) + 1));
    rubric(Number.isSafeInteger(count) && count > 0);
    const kind = /^(?:max|maks)/i.test(m[1]!) ? "marks" : "count";
    if (m[3]) rubric(kind === "count" && unit.criteria.every(c => c.marks === Number(m[3])));
    return { selection: { kind, limit: count }, groups };
  }
  // Only explicit printed group labels permit deterministic branch/band validation.
  if (unit.scoringRule === "alternative_branches" || unit.scoringRule === "banded_rubric") {
    const branch = unit.scoringRule === "alternative_branches";
    const labels = unit.criteria.map(c => (branch ? /^(?:method|kaedah|cara|branch)\s+([\p{L}\d]+)\s*:/iu :
      /^(?:band|level|tahap|aras)\s+(\d+)\s*:/iu).exec(plain(c.text))?.[1]?.toLowerCase() ?? null);
    rubric(labels.every(Boolean) && new Set(labels).size >= 2 && (branch || new Set(labels).size === labels.length));
    rubric(!instruction || /^(?:one (?:method|branch|band|level)|any one|satu (?:kaedah|cara|tahap|aras))$/iu.test(instruction));
    return { selection: { kind: "one_group", limit: 1 }, groups: labels };
  }
  throw new GradeFault(E.GRADE_RUBRIC);
}

// Intentionally narrow printed syntax; never infer a deduction from a mark cap or schema hint.
function parseLength(text: string) {
  const m = /^(?:maximum|max)\s+(\d+)\s+words?\s*[;,.]\s*deduct\s+(\d+(?:\.\d+)?)\s+marks?\.?$/iu.exec(text.trim()) ??
    /^maksimum\s+(\d+)\s+(?:patah\s+)?perkataan\s*[;,.]\s*tolak\s+(\d+(?:\.\d+)?)\s+markah\.?$/iu.exec(text.trim());
  if (!m) return null;
  const maxWords = Number(m[1]), marks = Number(m[2]);
  return Number.isSafeInteger(maxWords) && maxWords > 0 && Number.isFinite(marks) && marks > 0 ? { maxWords, marks } : null;
}
function deductionFor(unit: GradableUnit, text: string, lengthLimit: LengthLimit): Deduction {
  if (lengthLimit === "none") return null;
  const evidence = unit.selectionInstruction;
  if (!evidence) return null;
  const printed = parseLength(evidence);
  if (!printed) return null;
  rubric(lengthLimit === "per_scheme" || lengthLimit.maxWords === printed.maxWords);
  const wordCount = text.trim().split(/\s+/u).length;
  return { evidence, ...printed, wordCount, applied: wordCount > printed.maxWords ? printed.marks : 0 };
}
export function assertGradeReview(unit: GradableUnit): void {
  check(unit.marks?.review !== "choice", E.GRADE_CHOICE);
  check(unit.marks?.review !== "scope", E.GRADE_SCOPE);
}
export function prepareGrade(unit: GradableUnit, answer: StoredAnswer, schema: ParsedSchema): Prepared {
  check(answer.answered && answer.runId === unit.runId && answer.unitId === unit.unitId &&
    Number.isSafeInteger(answer.revision) && answer.revision > 0 && answer.finalText.trim(), E.GRADE_STALE);
  assertGradeReview(unit);
  check(schema.grading, E.GRADE_SCHEMA);
  rubric(unit.questionText.trim() && unit.criteria.length > 0 && unit.criteria.length <= C.maxCriteria &&
    unit.criteria.every(c => c.id.trim() && c.text.trim() && Number.isFinite(c.marks) && c.marks >= 0) &&
    new Set(unit.criteria.map(c => c.id)).size === unit.criteria.length &&
    new Set(unit.criteria.map(c => canonical(plain(c.text)))).size === unit.criteria.length &&
    (unit.schemeMaxMarks === null || Number.isFinite(unit.schemeMaxMarks) && unit.schemeMaxMarks >= 0));
  const sectionPolicy = { sectionTag: unit.sectionTag, lengthLimit: schema.sections.find(s => s.id === unit.sectionTag)?.lengthLimit ?? "none" } as const;
  const { selection, groups } = selectionFor(unit);
  // The resolver owns scope evidence; defensively reject unusable membership
  // before any provider call, even if a caller supplies a malformed projection.
  const marks = unit.marks;
  if (marks?.children.some(c => c.maxMarks !== null)) {
    const labels = new Set(marks.children.map(c => c.label));
    check(unit.criteria.every(c => c.scope === "parent" || typeof c.scope === "string" && labels.has(c.scope)), E.GRADE_SCOPE);
    check(marks.children.every(child => child.maxMarks === null || child.maxMarks === 0 || unit.criteria.some(c => c.scope === child.label)), E.GRADE_SCOPE);
    if (selection) {
      const ids = selection.kind === "count" ? selection.criterionIds : undefined;
      const scopes = new Set(unit.criteria.filter(c => !ids || ids.includes(c.id)).map(c => c.scope));
      // A generic selection across differently scoped rows cannot tell us
      // whether the printed rule applies to one child or the whole box.
      check(scopes.size === 1, E.GRADE_SCOPE);
    }
  }
  const criteria = unit.criteria.map((c, i) => prepareCriterion(c, schema.grading!, groups[i]!));
  rubric(criteria.reduce((n, c) => n + c.options.reduce((a, o) => a + o.anchors.length, 0), 0) <= C.maxAnchors);
  return { unit, text: answer.finalText, policy: schema.grading, sectionPolicy, criteria, selection,
    lengthDeduction: deductionFor(unit, answer.finalText, sectionPolicy.lengthLimit), schemaBody: schema.body };
}

export function validateGrade(prepared: Prepared, value: unknown): GradeEvidence {
  const { unit, text, policy, criteria, sectionPolicy, selection, lengthDeduction } = prepared;
  const r = record(value, ["criteria", "sectionPolicy", "lengthDeduction", "awardedMarks", "confidence"]);
  const sp = record(r.sectionPolicy, ["sectionTag", "lengthLimit"]);
  check(sp.sectionTag === sectionPolicy.sectionTag);
  if (typeof sectionPolicy.lengthLimit === "object") {
    check(record(sp.lengthLimit, ["maxWords"]).maxWords === sectionPolicy.lengthLimit.maxWords);
  } else check(sp.lengthLimit === sectionPolicy.lengthLimit);
  check(Array.isArray(r.criteria) && r.criteria.length === criteria.length);
  const rows = criteria.map((c, i) => {
    const row = record((r.criteria as unknown[])[i], ["id", "points", "evidence", "keywords"]);
    check(row.id === c.id);
    const points = amount(row.points);
    check(points <= c.marks);
    const evidence = row.evidence;
    check(points > 0 ? typeof evidence === "string" && evidence.trim() && verbatimSpan(text, evidence) : evidence === null);
    const anchors = c.options.flatMap(o => o.anchors);
    check(Array.isArray(row.keywords) && row.keywords.length === anchors.length);
    const keywords = anchors.map((a, j) => {
      const k = record((row.keywords as unknown[])[j], ["id", "span"]);
      check(k.id === a.id);
      const span = k.span;
      check(span === null || typeof span === "string" && span.trim() && verbatimSpan(text, span) && contains(span, a.text, policy));
      return { id: a.id, expected: a.text, span: span as string | null };
    });
    if (points > 0 && (anchors.length || c.options.length > 1)) {
      check(c.options.some(o => o.anchors.length
        ? o.anchors.every(a => {
          const hit = keywords.find(k => k.id === a.id)?.span;
          return !!hit && (evidence as string).includes(hit);
        })
        : contains(evidence as string, o.text, policy)));
    }
    return { id: c.id, points, evidence: evidence as string | null, keywords };
  });
  const sum = rows.reduce((n, c) => n + c.points, 0);
  check(Number.isFinite(sum));
  if (selection?.kind === "count") {
    const scope = selection.criterionIds;
    check(rows.filter(c => c.points > 0 && (!scope || scope.includes(c.id))).length <= selection.limit);
  }
  if (selection?.kind === "marks") check(sum <= selection.limit);
  if (selection?.kind === "one_group") check(new Set(rows.flatMap((c, i) => c.points > 0 ? [criteria[i]!.group] : [])).size <= 1);
  const deduction = lengthDeduction?.applied ?? 0;
  check(equal(amount(r.lengthDeduction), deduction));
  const awardedMarks = Math.max(0, sum - deduction);
  check(equal(amount(r.awardedMarks), awardedMarks));
  const confidence = amount(r.confidence);
  check(confidence <= 1);
  const marks = unit.marks;
  if (marks) {
    const labels = new Set(marks.children.map(c => c.label));
    const scoped = criteria.every(c => c.scope === "parent" || typeof c.scope === "string" && labels.has(c.scope));
    // No known child cap means an otherwise sound rubric can still grade with
    // unresolved row membership. Do not publish misleading partial subtotals.
    const childSubtotals = (scoped ? marks.children : []).map(child => {
      const subtotal = rows.reduce((n, row, i) => n + (criteria[i]!.scope === child.label ? row.points : 0), 0);
      return { label: child.label, marks: child.maxMarks === null ? subtotal : Math.min(subtotal, child.maxMarks) };
    });
    const childLabels = new Set(childSubtotals.map(c => c.label));
    const remaining = rows.reduce((n, row, i) => n + (childLabels.has(criteria[i]!.scope ?? "") ? 0 : row.points), 0);
    const cappedAward = Math.max(0, remaining + childSubtotals.reduce((n, c) => n + c.marks, 0) - deduction);
    return { criteria: rows, sectionPolicy, lengthDeduction, awardedMarks,
      finalMarks: marks.maximum === null ? cappedAward : Math.min(cappedAward, marks.maximum),
      schemeMaxMarks: unit.schemeMaxMarks, confidence: { source: "grader_estimate", value: confidence },
      effectiveMaximum: marks.maximum, maximumSource: marks.source, childSubtotals };
  }
  return { criteria: rows, sectionPolicy, lengthDeduction, awardedMarks,
    finalMarks: unit.schemeMaxMarks === null ? awardedMarks : Math.min(awardedMarks, unit.schemeMaxMarks),
    schemeMaxMarks: unit.schemeMaxMarks, confidence: { source: "grader_estimate", value: confidence } };
}

function diagramContent(unit: GradableUnit, diagrams: readonly LinkedDiagram[]): ImageContent[] {
  // invoke checks the ordered (pageKey, figureId) pairs against the prepared links.
  check(diagrams.length <= C.maxImages, E.GRADE_IMAGE);
  const seen = new Set<string>();
  return diagrams.map(d => {
    const key = JSON.stringify([d.pageKey, d.figureId]);
    check(unit.fragments.some(f => f.pageKey === d.pageKey) &&
      !seen.has(key) && d.bytes instanceof Uint8Array && d.bytes.byteLength > 0 &&
      d.bytes.byteLength <= ANALYSIS_CONFIG.imageBytesCap &&
      (d.mimeType === "image/png" || d.mimeType === "image/jpeg"), E.GRADE_IMAGE);
    const b = Buffer.from(d.bytes);
    check(d.mimeType === "image/png" ? b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) :
      b[0] === 255 && b[1] === 216 && b.at(-2) === 255 && b.at(-1) === 217, E.GRADE_IMAGE);
    seen.add(key);
    return { type: "image", data: b.toString("base64"), mimeType: d.mimeType };
  });
}

export type DiagramLink = { figureId: string; pageKey: string; box?: Box };
export function createGrader(deps: RoleChatDeps) {
  const call = createRoleChatCaller(deps, "grader");
  const load = async (schemaId: string) => {
    try {
      const raw = await readSchema(deps.paths, deps.resourcesDir, schemaId);
      return { schema: parseSchemaText(raw, schemaId, "bundled"), schemaDigest: createHash("sha256").update(raw).digest("hex") };
    } catch { throw new GradeFault(E.GRADE_SCHEMA); }
  };
  const prepare = async (input: GradeInput, links: readonly DiagramLink[], sourceDigest: string,
    loaded?: Awaited<ReturnType<typeof load>>) => {
    input = structuredClone(input);
    assertGradeReview(input.unit);
    const { schema, schemaDigest } = loaded ?? await load(input.schemaId);
    const prompt = await loadRolePrompt(deps.paths, deps.resourcesDir, "grader").catch(() => { throw new GradeFault(E.GRADE_PROMPT); });
    check(prompt.text.trim() && Buffer.byteLength(prompt.text) <= C.maxJsonBytes, E.GRADE_PROMPT);
    check(links.length <= C.maxImages, E.GRADE_IMAGE);
    const prepared = prepareGrade(input.unit, input.answer, schema);
    const diagramRefs = links.map(d => ({ pageKey: d.pageKey, figureId: d.figureId, box: d.box ?? null }));
    const body = JSON.stringify({ question: input.unit.questionText, finalText: prepared.text,
      criteria: prepared.criteria, scoringRule: input.unit.scoringRule, selectionInstruction: input.unit.selectionInstruction,
      selection: prepared.selection, sectionPolicy: prepared.sectionPolicy, matchingPolicy: prepared.policy,
      schemaBody: prepared.schemaBody, lengthDeduction: prepared.lengthDeduction?.applied ?? 0,
      diagramRefs });
    check(Buffer.byteLength(body) <= C.maxJsonBytes, E.GRADE_RUBRIC);
    // Durable identity uses immutable PDF/page linkage, not a renderer's variable PNG encoding.
    const digest = createHash("sha256").update(JSON.stringify({ body, cap: input.unit.schemeMaxMarks,
      ...(input.unit.marks ? { marks: input.unit.marks } : {}),
      schemaId: input.schemaId, schemaDigest, prompt: prompt.promptHash, sourceDigest })).digest("hex");
    return { digest, invoke: async (diagrams: readonly LinkedDiagram[], signal: AbortSignal,
      report: (phase: "start" | "response", metadata: FormatterLog) => void,
      beforeDispatch?: (metadata: FormatterLog) => Promise<void>) => {
      check(!signal.aborted, E.GRADE_INTERRUPTED);
      check(diagrams.length === diagramRefs.length && diagramRefs.every((ref, i) =>
        diagrams[i]?.pageKey === ref.pageKey && diagrams[i]?.figureId === ref.figureId), E.GRADE_IMAGE);
      const images = diagramContent(input.unit, diagrams);
      const content: string | (TextContent | ImageContent)[] = images.length ? [{ type: "text", text: body }, ...images] : body;
      let raw: string;
      let route: GradingRoute = { providerId: null, model: null, thinking: null };
      try { raw = await call(input.subjectId, content, signal, (phase, meta) => {
        if (phase === "start") route = { providerId: meta.providerId ?? null, model: meta.model ?? null, thinking: meta.thinking ?? null };
        report(phase, meta);
      }, prompt, beforeDispatch); }
      catch (error) {
        if (error instanceof GradeFault) throw error;
        const kind = error instanceof RoleChatFault ? error.kind : "response";
        throw new GradeFault(kind === "route" ? E.GRADE_ROUTE : kind === "prompt" ? E.GRADE_PROMPT :
          kind === "image" ? E.GRADE_IMAGE : kind === "timeout" ? E.GRADE_TIMEOUT :
          kind === "interrupted" ? E.GRADE_INTERRUPTED : E.GRADE_RESPONSE);
      }
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new GradeFault(E.GRADE_RESPONSE); }
      return { ...validateGrade(prepared, parsed), gradingInputDigest: digest, route };
    }};
  };
  return Object.assign(async (input: GradeInput, signal: AbortSignal, report: (phase: "start" | "response", metadata: FormatterLog) => void) => {
    check(!signal.aborted, E.GRADE_INTERRUPTED);
    const diagrams = input.diagrams ?? [];
    // This standalone entry point has no committed page evidence for a shared-only
    // link. Only the durable prepare path can authorize one, via linksFor().
    const inline = inlineFigureIds(input.unit.questionText);
    check(inline && inline.length === diagrams.length && inline.every((id, i) => id === diagrams[i]?.figureId), E.GRADE_IMAGE);
    const plan = await prepare(input, diagrams, createHash("sha256").update(JSON.stringify(diagrams.map(d => createHash("sha256").update(d.bytes).digest("hex")))).digest("hex"));
    return plan.invoke(diagrams, signal, report);
  }, { load, prepare });
}
export type Grader = ReturnType<typeof createGrader>;
export type PreparedGrading = Awaited<ReturnType<Grader["prepare"]>>;
