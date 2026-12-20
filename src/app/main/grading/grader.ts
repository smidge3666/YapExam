import { createHash } from "node:crypto";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { correctnessOnly, isDirectScheme, type GradableUnit } from "@shared/gradable-unit.js";
import type { StoredAnswer } from "@shared/voice.js";
import type { Box, MarkItem, GradeEvidence, GradingRoute } from "@shared/analysis.js";
import { E, type GradeCode } from "@shared/errors.js";
import { ANALYSIS_CONFIG } from "../analysis/analysis-config.js";
import { dependencySatisfied } from "../analysis/scheme-rules.js";
import { loadRolePrompt } from "../analysis/role-prompt.js";
import { examSchemaContext } from "../analysis/schema-context.js";
import { loadSchema, type ParsedSchema } from "../analysis/schema-parser.js";
import { createRoleChatCaller, RoleChatFault, type RoleChatDeps, type FormatterLog } from "../voice/formatter-caller.js";
import { log } from "../logger.js";
import type { NativeTransportFault } from "../pi-native-transport.js";
import { decodeHandwritingImage, validateInk } from "../voice/handwriting.js";

export type { GradeCode } from "@shared/errors.js";
/** Host-defined structural checks only. Never include a response value, ID or quotation. */
const GRADE_RESPONSE_CHECKS = [
  "json_syntax", "response_shape", "item_count", "item_shape", "item_id",
  "item_scope", "item_marks", "item_reason", "total_award_format", "total_award_sum_mismatch", "unit_cap",
  "child_cap", "confidence", "dependency", "review_reason",
] as const;
export type GradeResponseCheck = typeof GRADE_RESPONSE_CHECKS[number];
export class GradeFault extends Error {
  constructor(readonly code: GradeCode, readonly validationCheck?: GradeResponseCheck, readonly reviewReason?: string, readonly nativeFault?: NativeTransportFault) { super(nativeFault?.message ?? code); }
}
function check(value: unknown, code: GradeCode = E.GRADE_RESPONSE): asserts value {
  if (!value) throw new GradeFault(code);
}
function responseCheck(value: unknown, reason: GradeResponseCheck): asserts value {
  if (!value) throw new GradeFault(E.GRADE_RESPONSE, reason);
}
function reportResponseRejection(error: unknown) {
  if (error instanceof GradeFault && error.code === E.GRADE_RESPONSE &&
      error.validationCheck && GRADE_RESPONSE_CHECKS.includes(error.validationCheck))
    log.info("grading.validation", "Grader response validation rejected",
      { code: E.GRADE_RESPONSE, validationCheck: error.validationCheck });
}
const C = { maxJsonBytes: 128 * 1024, maxItems: 200, maxImages: 16 };
const record = (x: unknown, keys: readonly string[], reason: GradeResponseCheck) => {
  responseCheck(x && typeof x === "object" && !Array.isArray(x), reason);
  const r = x as Record<string, unknown>;
  responseCheck(Object.keys(r).length === keys.length && keys.every(k => Object.hasOwn(r, k)), reason);
  return r;
};
function amount(x: unknown, reason: GradeResponseCheck): number {
  responseCheck(typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= 1000, reason);
  return x;
}
function boundedText(x: unknown, max: number, reason: GradeResponseCheck): string {
  responseCheck(typeof x === "string" && x.trim() && x.length <= max, reason);
  return x;
}
export type SourceEvidenceKind = "question" | "scheme";
// Reuse the existing ordered bitmap transport, with an explicit evidence role.
export type LinkedDiagram = { figureId: string; pageKey: string; bytes: Uint8Array; mimeType: "image/png" | "image/jpeg"; evidenceKind?: SourceEvidenceKind };
export type GradeInput = { subjectId: string; unit: GradableUnit; answer: StoredAnswer; schemaId: string; diagrams?: readonly LinkedDiagram[]; paperSchemeContext?: string };
type Prepared = { unit: GradableUnit; text: string; schemeText: string; maximum: number; schemaBody: string; handwriting: Buffer | null };

function answerImage(answer: StoredAnswer): Buffer | null {
  if (answer.inputBasis !== "handwriting" && answer.handwritingImage === undefined) return null;
  check(answer.inputBasis === "handwriting" && answer.finalText === "", E.GRADE_IMAGE);
  try { return decodeHandwritingImage(answer.handwritingImage); }
  catch { throw new GradeFault(E.GRADE_IMAGE); }
}

/** Old analysis is not silently interpreted as text-only evidence. */
export function visualGradeRequired(unit: GradableUnit, answer: StoredAnswer, schema: ParsedSchema): boolean {
  if (typeof unit.requiresVisualGrading !== "boolean") throw new GradeFault(E.GRADE_REVIEW, undefined,
    "Visual evidence has not been classified for this question. Reanalyse the paper.");
  return schema.visionGrading === true || unit.requiresVisualGrading || !!unit.answerSpaces?.some(s => s.requiresVisualGrading) || answer.inputBasis === "handwriting" || answer.handwritingImage !== undefined;
}

export function assertGradeReview(unit: GradableUnit): void {
  if (unit.structureReview) throw new GradeFault(E.GRADE_REVIEW, undefined,
    "Question structure needs review. Fix the question before grading.");
  check(!unit.driftFlags.includes("identity_collision"), E.GRADE_IDENTITY);
  check(!unit.driftFlags.includes("family_uncertain"), E.GRADE_FAMILY);
  if (unit.manualQuestion && !unit.manualQuestion.contextComplete) throw new GradeFault(E.GRADE_REVIEW, undefined,
    "The manually selected question may be missing required context. Fix the question before grading.");
}
export function prepareGrade(unit: GradableUnit, answer: StoredAnswer, schema: ParsedSchema): Prepared {
  const prepared = prepareGradeEvidence(unit, answer);
  check(prepared.maximum !== null, E.GRADE_MAXIMUM);
  return { ...prepared, maximum: prepared.maximum, schemaBody: schema.body };
}

export function prepareGradeEvidence(unit: GradableUnit, answer: StoredAnswer, allowUnscoredChoice = false) {
  check(answer.answered && answer.runId === unit.runId && answer.unitId === unit.unitId &&
    Number.isSafeInteger(answer.revision) && answer.revision > 0, E.GRADE_STALE);
  const handwriting = answerImage(answer);
  check(handwriting || answer.finalText.trim(), E.GRADE_STALE);
  assertGradeReview(unit);
  const scheme = unit.rubric;
  check(unit.questionText.trim() && (scheme?.contractVersion === 3 || scheme?.contractVersion === 4) && scheme.schemeText.trim() &&
    scheme.completeness === "complete", E.GRADE_RUBRIC);
  const marks = unit.marks;
  if (allowUnscoredChoice && answer.inputBasis === "choice" && correctnessOnly(unit))
    return { unit, text: answer.finalText, schemeText: scheme.schemeText, maximum: null, handwriting };
  if ((scheme.contractVersion === 4 || unit.structureRevision) && marks?.status === "resolved" &&
      typeof marks.maximum === "number" && !Number.isSafeInteger(marks.maximum))
    throw new GradeFault(E.GRADE_REVIEW, undefined, "Fractional maximum marks need review; the grading response currently supports whole marks only.");
  check(marks?.status === "resolved" && typeof marks.maximum === "number" &&
    Number.isSafeInteger(marks.maximum) && marks.maximum >= 0 && marks.maximum <= 1000, E.GRADE_MAXIMUM);
  return { unit, text: answer.finalText, schemeText: scheme.schemeText, maximum: marks.maximum, handwriting };
}

export function validateGrade(prepared: Prepared, value: unknown): GradeEvidence {
  const { unit, schemeText, maximum } = prepared;
  if (value && typeof value === "object" && "status" in value && value.status === "needs_review") {
    const review = record(value, ["status", "reason"], "response_shape");
    throw new GradeFault(E.GRADE_REVIEW, undefined, boundedText(review.reason, 2000, "review_reason"));
  }
  const r = record(value, ["status", "items", "totalAward", "confidence"], "response_shape");
  responseCheck(r.status === "graded", "response_shape");
  responseCheck(Array.isArray(r.items) && r.items.length > 0 && r.items.length <= C.maxItems, "item_count");
  const marks = unit.marks!;
  const labels = new Set(marks.children.map(c => c.label));
  const ids = new Set<string>();
  const items: MarkItem[] = r.items.map(value => {
    const keys = ["id", "scope", "availableMarks", "awardedMarks", "reason"];
    if (value && typeof value === "object" && Object.hasOwn(value, "answerQuote")) keys.push("answerQuote");
    const row = record(value, keys, "item_shape");
    const id = boundedText(row.id, 128, "item_id");
    responseCheck(!ids.has(id), "item_id");
    ids.add(id);
    const scope = row.scope;
    responseCheck(scope === null || typeof scope === "string" && scope.length > 0 && scope.length <= 128 && labels.has(scope), "item_scope");
    const availableMarks = amount(row.availableMarks, "item_marks");
    const awardedMarks = amount(row.awardedMarks, "item_marks");
    responseCheck(awardedMarks <= availableMarks, "item_marks");
    const rawQuote = row.answerQuote;
    const quote = rawQuote == null || (typeof rawQuote === "string" && !rawQuote.trim())
      ? undefined : boundedText(rawQuote, 500, "item_shape");
    // An ambiguous or invented quote cannot anchor a highlight or affect the award.
    const anchored = quote && !prepared.handwriting && prepared.text.includes(quote) &&
      prepared.text.indexOf(quote) === prepared.text.lastIndexOf(quote);
    return { id, scope, availableMarks, awardedMarks, ...(anchored ? { answerQuote: quote } : {}), reason: boundedText(row.reason, 2000, "item_reason") };
  });
  const total = amount(r.totalAward, "total_award_format");
  responseCheck(items.reduce((n, item) => n + item.awardedMarks, 0) === total, "total_award_sum_mismatch");
  responseCheck(total <= maximum, "unit_cap");
  const childSubtotals = marks.children.map(child => {
    const subtotal = items.reduce((n, item) => n + (item.scope === child.label ? item.awardedMarks : 0), 0);
    responseCheck(child.maxMarks === null || subtotal <= child.maxMarks, "child_cap");
    return { label: child.label, marks: subtotal };
  });
  if (marks.children.length && marks.children.every(child => child.maxMarks !== null)) {
    const allocated = marks.children.reduce((n, child) => n + child.maxMarks!, 0);
    const unallocated = items.reduce((n, item) => n + (item.scope === null ? item.awardedMarks : 0), 0);
    responseCheck(unallocated <= Math.max(0, maximum - allocated), "child_cap");
  }
  responseCheck(typeof r.confidence === "number" && Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1, "confidence");
  responseCheck(dependencySatisfied(schemeText, items), "dependency");
  return { items, awardedMarks: total, finalMarks: total, schemeMaxMarks: marks.schemeMaximum,
    confidence: { source: "grader_estimate", value: r.confidence }, effectiveMaximum: maximum,
    maximumSource: marks.source, childSubtotals };
}

function sourceContent(diagrams: readonly LinkedDiagram[]): ImageContent[] {
  check(diagrams.length <= C.maxImages, E.GRADE_IMAGE);
  const seen = new Set<string>();
  return diagrams.map(d => {
    const key = JSON.stringify([d.evidenceKind, d.pageKey, d.figureId]);
    check((d.evidenceKind === "question" && d.pageKey.startsWith("q:") || d.evidenceKind === "scheme" && d.pageKey.startsWith("s:")) &&
      !seen.has(key) && d.bytes instanceof Uint8Array && d.bytes.byteLength > 0 &&
      d.bytes.byteLength <= ANALYSIS_CONFIG.imageBytesCap &&
      d.mimeType === "image/png", E.GRADE_IMAGE);
    const b = Buffer.from(d.bytes);
    try { validateInk(Uint8Array.from(b).buffer); } catch { throw new GradeFault(E.GRADE_IMAGE); }
    seen.add(key);
    return { type: "image", data: b.toString("base64"), mimeType: d.mimeType };
  });
}

export type DiagramLink = { figureId: string; pageKey: string; box?: Box; evidenceKind?: SourceEvidenceKind };
const validBox = (box: Box | undefined): box is Box => !!box && box.length === 4 && box.every(x => Number.isFinite(x) && x >= 0 && x <= 1) && box[2] > 0 && box[3] > 0 && box[0] + box[2] <= 1 && box[1] + box[3] <= 1;

/** A typed rubric substitutes for scheme images only, never for question evidence. */
export function hasVisualGradeSources(unit: GradableUnit, links: readonly Pick<DiagramLink, "evidenceKind">[]): boolean {
  return links.some(l => l.evidenceKind === "question") &&
    (isDirectScheme(unit) || links.some(l => l.evidenceKind === "scheme"));
}

export function createGrader(deps: RoleChatDeps) {
  const textCall = createRoleChatCaller(deps, "grader");
  const visualCall = createRoleChatCaller(deps, "vision");
  const load = async (schemaId: string) => {
    try {
      const schema = await loadSchema(deps.paths, deps.resourcesDir, schemaId);
      return { schema, schemaDigest: schema.digest };
    } catch { throw new GradeFault(E.GRADE_SCHEMA); }
  };
  const buildPlan = async (input: GradeInput, links: readonly DiagramLink[], sourceDigest: string,
    loaded?: Awaited<ReturnType<typeof load>>) => {
    input = structuredClone(input);
    assertGradeReview(input.unit);
    const { schema, schemaDigest } = loaded ?? await load(input.schemaId);
    check(schema.schemaId === input.schemaId && schema.digest === schemaDigest, E.GRADE_SCHEMA);
    const prompt = await loadRolePrompt(deps.paths, deps.resourcesDir, "grader").catch(() => { throw new GradeFault(E.GRADE_PROMPT); });
    check(prompt.text.trim() && Buffer.byteLength(prompt.text) <= C.maxJsonBytes, E.GRADE_PROMPT);
    const prepared = prepareGrade(input.unit, input.answer, schema);
    const visual = visualGradeRequired(input.unit, input.answer, schema);
    check(links.length + (prepared.handwriting ? 1 : 0) <= C.maxImages, E.GRADE_IMAGE);
    if (visual) {
      check(hasVisualGradeSources(input.unit, links) &&
        links.every(l => (l.evidenceKind === "question" && l.pageKey.startsWith("q:") ||
          l.evidenceKind === "scheme" && l.pageKey.startsWith("s:")) && validBox(l.box)), E.GRADE_IMAGE);
    } else check(links.length === 0, E.GRADE_IMAGE);
    const diagramRefs = links.map(d => ({ pageKey: d.pageKey, figureId: d.figureId, box: d.box ?? null, evidenceKind: d.evidenceKind }));
    const core = { contractVersion: 3, unitId: input.unit.unitId, printedUnitId: input.unit.printedUnitId ?? null,
      questionText: input.unit.questionText, studentAnswer: prepared.handwriting ? null : prepared.text,
      answerKind: prepared.handwriting ? "image" : "text",
      schemeText: prepared.schemeText, effectiveMaxMarks: prepared.maximum,
      childAllocations: input.unit.marks!.children };
    const schemaContext = examSchemaContext(prepared.schemaBody);
    const suffix = (diagramRefs.length ? "\nClean source evidence in attachment order: " + JSON.stringify(diagramRefs) : "") + "\n" + schemaContext;
    const bodyBudget = C.maxJsonBytes - Buffer.byteLength(suffix);
    let body = JSON.stringify(core);
    check(Buffer.byteLength(body) <= bodyBudget, E.GRADE_RUBRIC);
    // Only the optional paper context may be shortened. Measure serialized UTF-8
    // bytes (including JSON escaping), not characters or estimated tokens.
    const context = input.paperSchemeContext;
    if (context) {
      const full = JSON.stringify({ ...core, paperSchemeContext: context });
      if (Buffer.byteLength(full) <= bodyBudget) body = full;
      else {
        const empty = JSON.stringify({ ...core, paperSchemeContext: "" });
        let low = 1, high = Math.min(context.length, bodyBudget - Buffer.byteLength(empty));
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          // Keep a Unicode pair together at the truncation boundary.
          const end = /[\uD800-\uDBFF]/.test(context[mid - 1]!) && /[\uDC00-\uDFFF]/.test(context[mid] ?? "") ? mid - 1 : mid;
          const prefix = context.slice(0, end);
          const candidate = JSON.stringify({ ...core, paperSchemeContext: prefix });
          if (Buffer.byteLength(candidate) <= bodyBudget) {
            if (prefix) body = candidate;
            low = mid + 1;
          } else high = mid - 1;
        }
      }
    }
    const request = body + suffix;
    check(Buffer.byteLength(request) <= C.maxJsonBytes, E.GRADE_RUBRIC);
    const digest = createHash("sha256").update(JSON.stringify({ contractVersion: 3, body,
      schemaContext, marks: input.unit.marks,
      ...(context ? { paperSchemeContextSha256: createHash("sha256").update(context).digest("hex") } : {}),
      diagramRefs, visual, answerImageSha256: prepared.handwriting ? createHash("sha256").update(prepared.handwriting).digest("hex") : null,
      schemaId: input.schemaId, schemaDigest, prompt: prompt.promptHash, sourceDigest,
      ...(input.unit.structureRevision ? { structureRevision: input.unit.structureRevision } : {}) })).digest("hex");
    return { digest, invoke: async (diagrams: readonly LinkedDiagram[], signal: AbortSignal,
      report: (phase: "start" | "response", metadata: FormatterLog) => void,
      beforeDispatch?: (metadata: FormatterLog) => Promise<void>) => {
      check(!signal.aborted, E.GRADE_INTERRUPTED);
      check(diagrams.length === diagramRefs.length && diagramRefs.every((ref, i) =>
        diagrams[i]?.pageKey === ref.pageKey && diagrams[i]?.figureId === ref.figureId && diagrams[i]?.evidenceKind === ref.evidenceKind), E.GRADE_IMAGE);
      const images = sourceContent(diagrams);
      const content: string | (TextContent | ImageContent)[] = visual ? [{ type: "text", text: request },
        ...(prepared.handwriting ? [{ type: "text" as const, text: "Submitted student answer (composited paper and ink):" },
          { type: "image" as const, mimeType: "image/png", data: prepared.handwriting.toString("base64") }] : []),
        ...images.flatMap((image, i): (TextContent | ImageContent)[] => [{ type: "text", text: `Clean ${diagramRefs[i]!.evidenceKind} source, ${diagramRefs[i]!.pageKey}, ${diagramRefs[i]!.figureId === `source-page-${diagramRefs[i]!.pageKey}` ? "page" : "region"} ${i + 1}:` }, image])] : request;
      const call = visual ? visualCall : textCall;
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
          kind === "interrupted" ? E.GRADE_INTERRUPTED : E.GRADE_RESPONSE, undefined, undefined, error instanceof RoleChatFault ? error.nativeFault : undefined);
      }
      try {
        responseCheck(Buffer.byteLength(raw) <= C.maxJsonBytes, "response_shape");
        let parsed: unknown;
        try { parsed = JSON.parse(raw); } catch { throw new GradeFault(E.GRADE_RESPONSE, "json_syntax"); }
        return { ...validateGrade(prepared, parsed), gradingInputDigest: digest, route };
      } catch (error) {
        reportResponseRejection(error);
        throw error;
      }
    }};
  };
  const prepare = (input: GradeInput, links: readonly DiagramLink[], sourceDigest: string, loaded?: Awaited<ReturnType<typeof load>>) =>
    buildPlan(input, links, sourceDigest, loaded);
  return Object.assign(async (input: GradeInput, signal: AbortSignal, report: (phase: "start" | "response", metadata: FormatterLog) => void) => {
    check(!signal.aborted, E.GRADE_INTERRUPTED);
    assertGradeReview(input.unit);
    const diagrams = input.diagrams ?? [];
    // Standalone callers supply the same explicit, ordered source evidence as the
    // durable paper/Practice paths. Full-image rectangle denotes a supplied crop.
    const links = diagrams.map(d => ({ ...d, box: [0, 0, 1, 1] as Box }));
    const plan = await prepare(input, links, createHash("sha256").update(JSON.stringify(diagrams.map(d => createHash("sha256").update(d.bytes).digest("hex")))).digest("hex"));
    return plan.invoke(diagrams, signal, report);
  }, { load, prepare });
}
export type Grader = ReturnType<typeof createGrader>;
export type PreparedGrading = Awaited<ReturnType<Grader["prepare"]>>;
