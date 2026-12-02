import type {
  Box,
  Criterion,
  Figure,
  PageUnit,
  PaperSlot,
  ScoringRule,
  VisionPage,
} from "@shared/analysis.js";

export type ValidationFailureCode = "malformed_output" | "empty_model_result" | "null_mark_value";
class Invalid extends Error {
  constructor(readonly code: ValidationFailureCode, readonly checkName: string) {
    super(code);
  }
}
// Only caller-supplied schema labels reach logs, never rejected values or JSON parser messages.
function check(condition: unknown, checkName: string): asserts condition {
  if (!condition) throw new Invalid("malformed_output", checkName);
}
function object(value: unknown, field: string): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value), field);
  return value as Record<string, unknown>;
}
function string(value: unknown, field: string): string {
  check(typeof value === "string" && value.trim(), field);
  return value;
}
function nullable(value: unknown, field: string) {
  return value === null ? null : string(value, field);
}
function mark(value: unknown, field: string) {
  if (value === "unreadable") throw new Invalid("null_mark_value", field);
  if (value === null) return null;
  check(typeof value === "number" && Number.isFinite(value) && value >= 0, field);
  return value;
}
function box(value: unknown, field: string): Box {
  check(
    Array.isArray(value) &&
      value.length === 4 &&
      value.every((n) => typeof n === "number" && Number.isFinite(n)),
    field,
  );
  const [x, y, w, h] = value;
  check(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1, field);
  return [x, y, w, h];
}
function id(value: unknown, field: string) {
  const s = string(value, field);
  check(/^[1-9]\d*(?:\([a-z]\))?$/.test(s), field);
  return s;
}
function unique(ids: string[], field: string) {
  check(new Set(ids).size === ids.length, field);
}
function criterion(value: unknown): Criterion {
  const c = object(value, "criterion"),
    marks = mark(c.marks, "criterion.marks");
  if (marks === null) throw new Invalid("null_mark_value", "criterion.marks");
  return { id: string(c.id, "criterion.id"), text: string(c.text, "criterion.text"), marks };
}
function figure(value: unknown): Figure {
  const f = object(value, "figure");
  check(typeof f.sharedAcrossUnits === "boolean", "figure.sharedAcrossUnits");
  return {
    id: string(f.id, "figure.id"),
    caption: nullable(f.caption, "figure.caption"),
    box: box(f.box, "figure.box"),
    sharedAcrossUnits: f.sharedAcrossUnits,
  };
}
const rules: readonly ScoringRule[] = [
  "unknown",
  "sum_all",
  "any_k_of_n",
  "alternative_branches",
  "banded_rubric",
];
function unit(value: unknown, slot: PaperSlot, figures: Set<string>): PageUnit {
  const u = object(value, "unit");
  check(typeof u.isContinuation === "boolean", "unit.isContinuation");
  check(Array.isArray(u.figureRefs), "unit.figureRefs");
  check(Array.isArray(u.criteria), "unit.criteria");
  const figureRefs = u.figureRefs.map((ref) => string(ref, "unit.figureRefs[]"));
  unique(figureRefs, "duplicate figure reference");
  check(figureRefs.every((ref) => figures.has(ref)), "dangling figure reference");
  const criteria = u.criteria.map(criterion);
  unique(criteria.map((c) => c.id), "duplicate criterion ID in unit");
  const questionText = nullable(u.questionText, "unit.questionText"),
    questionMarks = mark(u.questionMarks, "unit.questionMarks"),
    schemeMaxMarks = mark(u.schemeMaxMarks, "unit.schemeMaxMarks");
  const trailingParentTotal = mark(u.trailingParentTotal, "unit.trailingParentTotal"),
    selectionInstruction = nullable(u.selectionInstruction, "unit.selectionInstruction");
  const scoringRule = u.scoringRule as ScoringRule;
  check(rules.includes(scoringRule), "unit.scoringRule");
  if (slot === "question") {
    check(
      questionText !== null &&
        schemeMaxMarks === null &&
        trailingParentTotal === null &&
        !criteria.length &&
        scoringRule === "unknown" &&
        selectionInstruction === null,
      "question slot fields",
    );
    const placeholders = [...questionText.matchAll(/<figure id="([^"<>]+)"\s*\/>/g)].map((m) => m[1]!);
    check(
      placeholders.length === (questionText.match(/<figure\b/g) ?? []).length &&
        placeholders.every((ref) => figureRefs.includes(ref)) &&
        figureRefs.every((ref) => placeholders.includes(ref)),
      "question figure placeholders",
    );
  } else {
    check(questionText === null, "scheme questionText must be null");
    check(u.box === null, "scheme box must be null");
    check(questionMarks === null, "scheme questionMarks must be null");
    // A choice is printed evidence, not permission to infer a maximum by adding criteria.
    if (scoringRule === "any_k_of_n") check(selectionInstruction !== null, "any_k_of_n requires selectionInstruction");
  }
  return {
    unitId: id(u.unitId, "unit.unitId"),
    isContinuation: u.isContinuation,
    questionText,
    questionMarks,
    schemeMaxMarks,
    trailingParentTotal,
    box: slot === "question" ? box(u.box, "unit.box") : null,
    selectionInstruction,
    scoringRule,
    criteria,
    figureRefs,
  };
}
export function parseVisionPage(
  text: string,
  slot: PaperSlot,
): { ok: true; value: VisionPage } | { ok: false; code: ValidationFailureCode; checkName: string } {
  try {
    const raw: unknown = text.trim() ? JSON.parse(text) : null;
    if (raw === null) throw new Invalid("empty_model_result", "empty reply");
    const p = object(raw, "page object");
    if (!Object.keys(p).length) throw new Invalid("empty_model_result", "empty reply");
    check(p.pageKind === slot || p.pageKind === "cover_or_blank", "pageKind");
    check(Array.isArray(p.figures), "figures");
    check(Array.isArray(p.units), "units");
    const figures = p.figures.map(figure),
      ids = figures.map((f) => f.id);
    unique(ids, "duplicate figure ID");
    const figureIds = new Set(ids),
      units = p.units.map((u) => unit(u, slot, figureIds));
    unique(units.map((u) => u.unitId), "duplicate unit ID");
    check((p.pageKind === "cover_or_blank") === (units.length === 0), "pageKind and unit count");
    check(
      typeof p.confidence === "number" &&
        Number.isFinite(p.confidence) &&
        p.confidence >= 0 &&
        p.confidence <= 1,
      "confidence",
    );
    return {
      ok: true,
      value: {
        pageKind: p.pageKind === "cover_or_blank" ? p.pageKind : slot,
        confidence: p.confidence,
        units,
        figures,
        sectionHeading: nullable(p.sectionHeading, "sectionHeading"),
        openUnitAtPageEnd: p.openUnitAtPageEnd === null ? null : id(p.openUnitAtPageEnd, "openUnitAtPageEnd"),
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, code: e.code, checkName: e.checkName };
    if (e instanceof SyntaxError) return { ok: false, code: "malformed_output", checkName: "JSON syntax" };
    throw e;
  }
}
export function zeroAnchors(page: VisionPage) {
  return (
    page.pageKind === "scheme" &&
    page.units.some(
      (u) => u.schemeMaxMarks !== null || u.trailingParentTotal !== null || u.criteria.length,
    ) &&
    !page.units.some((u) => u.criteria.some((c) => /<(b|u)>[^]+?<\/\1>/.test(c.text)))
  );
}
