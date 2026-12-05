import type {
  Box,
  Criterion,
  Figure,
  PageUnit,
  PaperSlot,
  QuestionScope,
  ScoringRule,
  VisionPage,
} from "@shared/analysis.js";

import { orderedFigureIds } from "./figure-links.js";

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
/** Canonical printed Roman child, rather than an arbitrary point code or full unit ID. */
export function isChildLabel(value: unknown): value is string {
  return typeof value === "string" && /^\((?=[ivxlcdm]+\))m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})\)$/.test(value);
}
export function isCriterionScope(value: unknown): value is string | null {
  return value === null || value === "parent" || isChildLabel(value);
}
function questionScope(value: unknown): QuestionScope {
  const scope = object(value, "unit.questionScope");
  const parentMaxMarks = mark(scope.parentMaxMarks, "questionScope.parentMaxMarks");
  check(Array.isArray(scope.children), "questionScope.children");
  const children = scope.children.map((raw) => {
    const child = object(raw, "questionScope.child");
    check(isChildLabel(child.label), "questionScope.child.label");
    return { label: child.label, maxMarks: mark(child.maxMarks, "questionScope.child.maxMarks") };
  });
  check(scope.requirement === "required" || scope.requirement === "optional" || scope.requirement === "unclear", "questionScope.requirement");
  return { parentMaxMarks, children, requirement: scope.requirement, instruction: nullable(scope.instruction, "questionScope.instruction") };
}
function criterion(value: unknown): Criterion {
  const c = object(value, "criterion"),
    marks = mark(c.marks, "criterion.marks");
  if (marks === null) throw new Invalid("null_mark_value", "criterion.marks");
  check(c.scope === undefined || isCriterionScope(c.scope), "criterion.scope");
  return { id: string(c.id, "criterion.id"), text: string(c.text, "criterion.text"), marks,
    ...(c.scope === undefined ? {} : { scope: c.scope }) };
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
function unit(value: unknown, slot: PaperSlot, figures: ReadonlyMap<string, Figure>, family: string | null): PageUnit {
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
    check(questionText !== null, "question slot: questionText");
    check(schemeMaxMarks === null, "question slot: schemeMaxMarks");
    check(trailingParentTotal === null, "question slot: trailingParentTotal");
    check(!criteria.length, "question slot: criteria");
    check(scoringRule === "unknown", "question slot: scoringRule");
    check(selectionInstruction === null, "question slot: selectionInstruction");
    check(u.continuedCriterionText === undefined, "question slot: continuedCriterionText");
    check(orderedFigureIds(questionText, figureRefs, figures), "question figure placeholders");
  } else {
    check(questionText === null, "scheme questionText must be null");
    check(u.box === null, "scheme box must be null");
    check(questionMarks === null, "scheme questionMarks must be null");
    check(u.questionScope === undefined, "scheme questionScope must be absent");
    // A choice is printed evidence, not permission to infer a maximum by adding criteria.
    if (scoringRule === "any_k_of_n") check(selectionInstruction !== null, "any_k_of_n requires selectionInstruction");
  }
  let unitId = string(u.unitId, "unit.unitId");
  if (slot === "question") {
    // Older prompts can supply a guessed full ID. Prefer an actual leading sibling
    // label in the transcription, but not ambiguous single Roman children (i/v/x).
    const leadingLetter = questionText?.trimStart().match(/^\(([a-z])\)/)?.[1];
    const sibling = /^\([a-z]\)$/.test(unitId) ? unitId
      : leadingLetter && !"ivx".includes(leadingLetter) ? `(${leadingLetter})` : null;
    if (sibling) {
      check(family, "question sibling without parent");
      unitId = family + sibling;
    }
  }
  return {
    unitId: id(unitId, "unit.unitId"),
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
    ...(u.continuedCriterionText == null ? {} : { continuedCriterionText: string(u.continuedCriterionText, "unit.continuedCriterionText") }),
    ...(u.questionScope === undefined ? {} : { questionScope: questionScope(u.questionScope) }),
  };
}
type PageBoundary = { page: Pick<VisionPage, "units" | "openUnitAtPageEnd">; adjacent: boolean };
export type PageNeighbours = { before?: PageBoundary; after?: PageBoundary };

function rootOf(unit: PageUnit) { return unit.unitId.split("(")[0]!; }

/** Repeated roots denote siblings, not new questions. An identical ID is legal only
 * for another physical fragment of the open unit, never a second question start. */
function checkQuestionStep(left: PageUnit, right: PageUnit, adjacent: boolean, open: string | null) {
  const from = BigInt(rootOf(left)), to = BigInt(rootOf(right));
  if (right.isContinuation) {
    check(adjacent && open === right.unitId && left.unitId === right.unitId, "question continuation identity");
  } else if (from === to) {
    check(right.unitId > left.unitId, "repeated or reversed question unit");
  } else {
    check(to > from && (!adjacent || to === from + 1n), "question number order");
  }
}

export function parseVisionPage(
  text: string,
  slot: PaperSlot,
  neighbours: PageNeighbours = {},
): { ok: true; value: VisionPage } | { ok: false; code: ValidationFailureCode; checkName: string } {
  try {
    const raw: unknown = text.trim() ? JSON.parse(text) : null;
    if (raw === null) throw new Invalid("empty_model_result", "empty reply");
    const p = object(raw, "page object");
    if (!Object.keys(p).length) throw new Invalid("empty_model_result", "empty reply");
    check(p.pageKind === slot || p.pageKind === "cover_or_blank", "pageKind");
    check(slot === "question" || p.sectionInstruction === undefined, "scheme sectionInstruction must be absent");
    check(Array.isArray(p.figures), "figures");
    check(Array.isArray(p.units), "units");
    const figures = p.figures.map(figure),
      ids = figures.map((f) => f.id);
    unique(ids, "duplicate figure ID");
    const figuresById = new Map(figures.map((f) => [f.id, f]));
    const { before, after } = neighbours;
    const previous = before?.page.units.at(-1);
    let family = before?.adjacent && previous ? rootOf(previous) : null;
    const units = p.units.map((rawUnit) => {
      const parsed = unit(rawUnit, slot, figuresById, family);
      family = rootOf(parsed);
      return parsed;
    });
    for (const [i, part] of units.entries()) {
      if (part.continuedCriterionText !== undefined) {
        check(i === 0 && part.isContinuation && before?.adjacent && before.page.openUnitAtPageEnd === part.unitId &&
          previous?.unitId === part.unitId && previous.criteria.length > 0, "scheme continued criterion without adjacent row");
      }
    }
    unique(units.map((u) => u.unitId), "duplicate unit ID");
    check((p.pageKind === "cover_or_blank") === (units.length === 0), "pageKind and unit count");
    check(
      typeof p.confidence === "number" &&
        Number.isFinite(p.confidence) &&
        p.confidence >= 0 &&
        p.confidence <= 1,
      "confidence",
    );
    let openId = nullable(p.openUnitAtPageEnd, "openUnitAtPageEnd");
    if (slot === "question") {
      const first = units[0], last = units.at(-1);
      if (first && before && previous) checkQuestionStep(previous, first, before.adjacent, before.page.openUnitAtPageEnd);
      else if (first) check(!first.isContinuation, "question continuation without parent");
      for (let i = 1; i < units.length; i++) checkQuestionStep(units[i - 1]!, units[i]!, true, null);
      if (openId !== null) {
        check(last && (openId === last.unitId || openId === p.units.at(-1).unitId), "question open unit is not last unit");
        openId = last.unitId;
      }
      const next = after?.page.units[0];
      if (last && after && next) checkQuestionStep(last, next, after.adjacent, openId);
    }
    return {
      ok: true,
      value: {
        pageKind: p.pageKind === "cover_or_blank" ? p.pageKind : slot,
        confidence: p.confidence,
        units,
        figures,
        sectionHeading: nullable(p.sectionHeading, "sectionHeading"),
        ...(p.sectionInstruction === undefined ? {} : { sectionInstruction: nullable(p.sectionInstruction, "sectionInstruction") }),
        openUnitAtPageEnd: openId === null ? null : id(openId, "openUnitAtPageEnd"),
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
      (u) => u.schemeMaxMarks !== null || u.trailingParentTotal !== null || u.criteria.length || u.continuedCriterionText,
    ) &&
    !page.units.some((u) => [u.continuedCriterionText ?? "", ...u.criteria.map(c => c.text)].some(text => /<(b|u)>[^]+?<\/\1>/.test(text)))
  );
}
