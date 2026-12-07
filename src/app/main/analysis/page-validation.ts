import type {
  Box,
  Criterion,
  Figure,
  MarkGroup,
  ValidationDiagnostic,
  PageUnit,
  PaperSlot,
  QuestionScope,
  ScoringRule,
  VisionPage,
} from "@shared/analysis.js";

import { isChildLabel, printedParentId, repeatedTask, repeatedChildTasks, scopedRomanContinuation } from "./question-identity.js";
import { orderedFigureIds } from "./figure-links.js";

export type ValidationFailureCode = "malformed_output" | "empty_model_result" | "null_mark_value";
class Invalid extends Error {
  constructor(readonly code: ValidationFailureCode, readonly checkName: string) {
    super(code);
  }
}
// Attach a structural location while unwinding. No input IDs, text or dynamic keys.
class LocatedInvalid extends Invalid {
  constructor(error: Invalid, readonly path: string, readonly summary: string) { super(error.code, error.checkName); }
}
function located<T>(path: string, raw: unknown, parse: () => T): T {
  try { return parse(); } catch (error) {
    if (error instanceof LocatedInvalid) throw new LocatedInvalid(error, path + error.path, error.summary);
    if (!(error instanceof Invalid)) throw error;
    const alias: Record<string, string> = {
      "question sibling without parent": "unitId", "question figure placeholders": "questionText",
      "dangling figure reference": "figureRefs", "duplicate figure reference": "figureRefs",
      "duplicate criterion ID in unit": "criteria", "duplicate group row": "rows",
      "duplicate mark group ID": "markGroups", "any_k_of_n requires selectionInstruction": "selectionInstruction",
    };
    const field = alias[error.checkName] ?? error.checkName.match(/^question slot: (\w+)$/)?.[1] ?? error.checkName.split(".").at(-1)!;
    const key = (error.checkName.includes(".") || field !== error.checkName) && /^[A-Za-z]+$/.test(field) && raw !== null && typeof raw === "object";
    const value = key ? (raw as Record<string, unknown>)[field] : raw;
    const summary = value === null ? "null" : value === "unreadable" ? "unreadable" :
      typeof value === "number" ? (Number.isFinite(value) ? String(value) : "nonfinite") :
      Array.isArray(value) ? "array" : typeof value;
    throw new LocatedInvalid(error, path + (key ? "." + field : ""), summary);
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
export { isChildLabel };
export function isCriterionScope(value: unknown): value is string | null {
  return value === null || value === "parent" || isChildLabel(value);
}
function questionScope(value: unknown): QuestionScope {
  const scope = object(value, "unit.questionScope");
  const parentMaxMarks = mark(scope.parentMaxMarks, "questionScope.parentMaxMarks");
  check(Array.isArray(scope.children), "questionScope.children");
  const children = scope.children.map((raw, i) => located(`.children[${i}]`, raw, () => {
    const child = object(raw, "questionScope.child");
    check(isChildLabel(child.label), "questionScope.child.label");
    return { label: child.label, maxMarks: mark(child.maxMarks, "questionScope.child.maxMarks") };
  }));
  check(scope.requirement === "required" || scope.requirement === "optional" || scope.requirement === "unclear", "questionScope.requirement");
  return { parentMaxMarks, children, requirement: scope.requirement, instruction: nullable(scope.instruction, "questionScope.instruction") };
}
function criterion(value: unknown, absentAllowed: boolean) {
  const c = object(value, "criterion"),
    marks = mark(c.marks, "criterion.marks");
  if (marks === null && !absentAllowed) throw new Invalid("null_mark_value", "criterion.marks");
  check(c.scope === undefined || isCriterionScope(c.scope), "criterion.scope");
  const text = string(c.text, "criterion.text");
  if (c.translation !== undefined) check(typeof c.translation === "string" && c.translation.trim() &&
    text.endsWith("\n" + c.translation) && text.slice(0, -c.translation.length - 1).trim(), "criterion.translation");
  return { id: string(c.id, "criterion.id"), text, marks,
    ...(typeof c.translation === "string" ? { translation: c.translation } : {}),
    ...(c.scope === undefined ? {} : { scope: c.scope }) };
}
function markGroup(value: unknown): MarkGroup {
  const g = object(value, "markGroup");
  check(g.kind === "joint" || g.kind === "alternatives" || g.kind === "capped" || g.kind === "unresolved", "markGroup.kind");
  check(isCriterionScope(g.scope), "markGroup.scope");
  check(Array.isArray(g.rows) && g.rows.length, "markGroup.rows");
  const rows = g.rows.map((v, i) => located(`.rows[${i}]`, v, () => {
    const row = object(v, "row");
    return { id: string(row.id, "row.id"), text: string(row.text, "row.text"), marks: mark(row.marks, "row.marks") };
  }));
  unique(rows.map(r => r.id), "duplicate group row");
  return { id: string(g.id, "markGroup.id"), kind: g.kind, scope: g.scope,
    marks: mark(g.marks, "markGroup.marks"), instruction: nullable(g.instruction, "markGroup.instruction"), rows };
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
  const rawCriteria = u.criteria.map((c, i) => located(`.criteria[${i}]`, c, () => criterion(c, slot === "scheme")));
  check(u.markGroups === undefined || slot === "scheme" && Array.isArray(u.markGroups), "unit.markGroups");
  const markGroups = (u.markGroups ?? []).map((g: unknown, i: number) => located(`.markGroups[${i}]`, g, () => markGroup(g)));
  unique(markGroups.map(g => g.id), "duplicate mark group ID");
  check(u.continuedCriterionId === undefined || slot === "scheme" && typeof u.continuedCriterionText === "string", "unit.continuedCriterionId");
  unique(rawCriteria.map(c => c.id), "duplicate criterion ID in unit");
  const criteria: Criterion[] = [];
  for (const row of rawCriteria) {
    if (row.marks !== null) criteria.push({ ...row, marks: row.marks });
    else {
      // Older/shadow prompts can report the absent numeral without a group.
      // Preserve a standalone unresolved row, never guess its pool or score.
      markGroups.push({ id: row.id, scope: row.scope ?? null, kind: "unresolved", marks: null, instruction: null,
        rows: [{ id: row.id, text: row.text, marks: null }] });
    }
  }
  const questionText = nullable(u.questionText, "unit.questionText"),
    questionMarks = mark(u.questionMarks, "unit.questionMarks"),
    schemeMaxMarks = mark(u.schemeMaxMarks, "unit.schemeMaxMarks");
  const trailingParentTotal = mark(u.trailingParentTotal, "unit.trailingParentTotal"),
    selectionInstruction = nullable(u.selectionInstruction, "unit.selectionInstruction");
  const scoringRule = u.scoringRule as ScoringRule;
  check(rules.includes(scoringRule), "unit.scoringRule");
  if (slot === "question") {
    check(questionText !== null, "question slot: questionText");
    // Match only a standalone invitation plus a handle, not references to social
    // media in legitimate exam questions. Retry rather than silently delete text.
    check(!/(?:^|\r?\n)\s*(?:sertai|join|follow|ikuti)\s+telegram\s+@[\w.]+\s*(?=\r?\n|$)/iu.test(questionText), "question promotional footer");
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
  check(u.stimulusOnly === undefined || slot === "question" && u.stimulusOnly === true && /^[1-9]\d*$/.test(unitId) && questionMarks === null, "unit.stimulusOnly");
  if (slot === "question") {
    const printedParent = printedParentId(questionText);
    if (printedParent) {
      // A full printed next-question heading is stronger than a stale inherited
      // family on a first lettered task. Never infer a root from a bare Roman.
      const root = printedParent.split("(")[0]!;
      const letter = printedParent.slice(root.length);
      const compactId = unitId.replace(/^([1-9]\d*)[ \t]+(\([a-z]\))$/, "$1$2");
      const leadingRoman = questionText?.trimStart().match(/^[1-9]\d*[ \t]*\([a-z]\)\s*(\([ivxlcdm]+\))/)?.[1];
      const children = u.questionScope === undefined ? [] : questionScope(u.questionScope).children;
      if (compactId === printedParent ||
          (!u.isContinuation && family && root === String(BigInt(family) + 1n) && letter === "(a)" &&
            (!leadingRoman || leadingRoman === "(i)") && (!children.length || children[0]!.label === "(i)") &&
            (unitId === letter || compactId === family + letter))) unitId = printedParent;
    }
    // Recover a fully qualified Roman-row ID only when its printed lead and its
    // scoped allocation independently agree. The stored address stays the parent.
    const hierarchical = /^([1-9]\d*\([a-z]\))(\([ivxlcdm]+\))$/.exec(unitId);
    if (hierarchical && isChildLabel(hierarchical[2])) {
      const parent = hierarchical[1]!, child = hierarchical[2]!;
      const printed = questionText?.trimStart().replace(/\s+/g,"");
      const scope = u.questionScope === undefined ? undefined : questionScope(u.questionScope);
      if ((printed?.startsWith(parent+child) || (family === parent.split("(")[0] && printed?.startsWith(parent.slice(parent.indexOf("("))+child))) &&
          scope?.children.length === 1 && scope.children[0]!.label === child && questionMarks !== null &&
          scope.children[0]!.maxMarks === questionMarks) unitId = parent;
    }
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
    ...(u.stimulusOnly === true ? { stimulusOnly: true as const } : {}),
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
    ...(markGroups?.length ? { markGroups } : {}),
    ...(u.continuedCriterionId === undefined ? {} : { continuedCriterionId: string(u.continuedCriterionId, "unit.continuedCriterionId") }),
    ...(u.continuedCriterionText == null ? {} : { continuedCriterionText: string(u.continuedCriterionText, "unit.continuedCriterionText") }),
    ...(u.questionScope === undefined ? {} : { questionScope: located(".questionScope", u.questionScope, () => questionScope(u.questionScope)) }),
  };
}
/** A repeated parent heading for successive Roman children on one physical page
 * is one answer region. Compare adjacent raw rows first; only coalesce after all
 * ordering/identity checks, so a repeated printed sibling remains independent. */
function mergeRomanFragments(rows: PageUnit[]): PageUnit[] {
  const merged: PageUnit[] = [];
  for (const row of rows) {
    const prev = merged.at(-1);
    if (!prev || row.identityEvidence !== "roman_fragment" || prev.unitId !== row.unitId) {
      merged.push(row);
      continue;
    }
    const [x,y,w,h] = prev.box!, [a,b,c,d] = row.box!;
    const left = Math.min(x,a), top = Math.min(y,b);
    const first = prev.questionScope, second = row.questionScope;
    check(!!first === !!second && (!first || !second || (first.requirement === second.requirement &&
      !(first.instruction && second.instruction && first.instruction !== second.instruction) &&
      !(first.parentMaxMarks != null && second.parentMaxMarks != null && first.parentMaxMarks !== second.parentMaxMarks))),
      "inconsistent Roman fragment scope");
    merged[merged.length-1] = { ...prev, questionMarks: prev.questionMarks! + row.questionMarks!,
      questionText: prev.questionText + "\n" + row.questionText,
      figureRefs: [...new Set([...prev.figureRefs,...row.figureRefs])],
      box: [left,top,Math.max(x+w,a+c)-left,Math.max(y+h,b+d)-top],
      ...(first && second ? { questionScope: { ...first, parentMaxMarks: first.parentMaxMarks ?? second.parentMaxMarks,
        instruction: first.instruction ?? second.instruction, children: [...first.children,...second.children] } } : {}),
    };
  }
  return merged;
}

type PageBoundary = { page: Pick<VisionPage, "units" | "openUnitAtPageEnd">; adjacent: boolean };
export type PageNeighbours = { before?: PageBoundary; after?: PageBoundary; singleFailedGap?: boolean };

function rootOf(unit: PageUnit) { return unit.unitId.split("(")[0]!; }

/** An equal printed ID needs either normal continuation evidence or separately
 * validated Roman/occurrence evidence. Never relax reversed or skipped numbering. */
function checkQuestionStep(left: PageUnit, right: PageUnit, adjacent: boolean, open: string | null, samePage = false) {
  const from = BigInt(rootOf(left)), to = BigInt(rootOf(right));
  if (adjacent && left.unitId === right.unitId && right.identityEvidence && repeatedTask(left, right, samePage) === right.identityEvidence) {
    if (!samePage && right.identityEvidence === "roman_fragment" && open !== right.unitId)
      check(scopedRomanContinuation(left, right), "question continuation identity");
    return;
  }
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
  onReject?: (diagnostic: ValidationDiagnostic) => void,
): { ok: true; value: VisionPage } | { ok: false; code: ValidationFailureCode; checkName: string } {
  let raw: unknown;
  try {
    raw = text.trim() ? JSON.parse(text) : null;
    if (raw === null) throw new Invalid("empty_model_result", "empty reply");
    const p = object(raw, "page object");
    if (!Object.keys(p).length) throw new Invalid("empty_model_result", "empty reply");
    check(p.pageKind === slot || p.pageKind === "cover_or_blank", "pageKind");
    check(slot === "question" || p.sectionInstruction === undefined, "scheme sectionInstruction must be absent");
    check(Array.isArray(p.figures), "figures");
    check(Array.isArray(p.units), "units");
    const figures = p.figures.map((v, i) => located(`figures[${i}]`, v, () => figure(v))),
      ids = figures.map((f) => f.id);
    unique(ids, "duplicate figure ID");
    const figuresById = new Map(figures.map((f) => [f.id, f]));
    const { before, after } = neighbours;
    const previous = before?.page.units.at(-1);
    let family = before?.adjacent && previous ? rootOf(previous) : null;
    let provisional = !!previous?.provisionalFamily;
    const units = p.units.map((rawUnit, i) => {
      const literalSibling = /^\([a-z]\)$/.test(typeof rawUnit?.unitId === "string" ? rawUnit.unitId : "");
      if (slot === "question" && i === 0 && literalSibling && !rawUnit.isContinuation &&
        neighbours.singleFailedGap && previous && !previous.provisionalFamily && !before?.adjacent &&
        !/^\([ivx]\)$/.test(rawUnit.unitId)) {
        family = rootOf(previous);
        provisional = true;
      }
      const parsed = located(`units[${i}]`, rawUnit, () => unit(rawUnit, slot, figuresById, family));
      if (provisional && previous && rootOf(parsed) === rootOf(previous)) parsed.provisionalFamily = true;
      else provisional = false;
      family = rootOf(parsed);
      return parsed;
    });
    for (const [i, part] of units.entries()) {
      if (part.continuedCriterionText !== undefined) {
        check(i === 0 && part.isContinuation && before?.adjacent && before.page.openUnitAtPageEnd === part.unitId &&
          previous?.unitId === part.unitId && (previous.criteria.length > 0 || !!previous.markGroups?.length), "scheme continued criterion without adjacent row");
      }
    }
    if (slot === "question") for (const [i, part] of units.entries()) {
      const prior = i ? units[i-1] : before?.adjacent ? previous : undefined;
      const evidence = prior && repeatedTask(prior, part, i > 0);
      if (evidence) {
        part.identityEvidence = evidence;
        if (i === 0 && prior && evidence === "roman_fragment" && scopedRomanContinuation(prior, part)) part.isContinuation = true;
      }
      else if (repeatedChildTasks(part)) part.identityEvidence = "roman_collision";
    }
    const seen = new Set<string>();
    for (const [i, part] of units.entries()) {
      if (seen.has(part.unitId) && !(slot === "question" && i && repeatedTask(units[i-1]!, part, true))) throw new LocatedInvalid(new Invalid("malformed_output", "duplicate unit ID"),
        `units[${i}].unitId`, "duplicate string");
      seen.add(part.unitId);
    }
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
      if (first && before && previous) located("units[0].unitId", first.unitId, () => checkQuestionStep(previous, first, before.adjacent, before.page.openUnitAtPageEnd));
      else if (first) check(!first.isContinuation, "question continuation without parent");
      for (let i = 1; i < units.length; i++) located(`units[${i}].unitId`, units[i]!.unitId, () => checkQuestionStep(units[i - 1]!, units[i]!, true, null, true));
      if (openId !== null) {
        check(last && (openId === last.unitId || openId === p.units.at(-1).unitId), "question open unit is not last unit");
        openId = last.unitId;
      }
      const next = after?.page.units[0];
      if (last && after && next) checkQuestionStep(last, next, after.adjacent, openId);
    }
    check(p.sectionQuestionCount === undefined || slot === "question" && Number.isSafeInteger(p.sectionQuestionCount) && Number(p.sectionQuestionCount) > 0 && typeof p.sectionHeading === "string" && typeof p.sectionInstruction === "string" && units.length && !units[0]!.isContinuation, "sectionQuestionCount");
    return {
      ok: true,
      value: {
        pageKind: p.pageKind === "cover_or_blank" ? p.pageKind : slot,
        confidence: p.confidence,
        units: slot === "question" ? mergeRomanFragments(units) : units,
        figures,
        ...(typeof p.sectionQuestionCount === "number" ? { sectionQuestionCount: p.sectionQuestionCount } : {}),
        sectionHeading: nullable(p.sectionHeading, "sectionHeading"),
        ...(p.sectionInstruction === undefined ? {} : { sectionInstruction: nullable(p.sectionInstruction, "sectionInstruction") }),
        openUnitAtPageEnd: openId === null ? null : id(openId, "openUnitAtPageEnd"),
      },
    };
  } catch (e) {
    const rootField = e instanceof Invalid && /^[A-Za-z]+$/.test(e.checkName) ? e.checkName : null;
    const value = rootField && raw && typeof raw === "object" ? (raw as Record<string, unknown>)[rootField] : raw;
    if (e instanceof Invalid || e instanceof SyntaxError) onReject?.({
      checkName: e instanceof Invalid ? e.checkName : "JSON syntax",
      fieldPath: e instanceof LocatedInvalid ? e.path : rootField ?? "$",
      summary: e instanceof LocatedInvalid ? e.summary : e instanceof SyntaxError ? "invalid JSON" : value === null ? "null" : Array.isArray(value) ? "array" : typeof value,
    });
    if (e instanceof Invalid) return { ok: false, code: e.code, checkName: e.checkName };
    if (e instanceof SyntaxError) return { ok: false, code: "malformed_output", checkName: "JSON syntax" };
    throw e;
  }
}
export function zeroAnchors(page: VisionPage) {
  return (
    page.pageKind === "scheme" &&
    page.units.some(
      (u) => u.schemeMaxMarks !== null || u.trailingParentTotal !== null || u.criteria.length || u.markGroups?.length || u.continuedCriterionText,
    ) &&
    !page.units.some((u) => [u.continuedCriterionText ?? "", ...u.criteria.map(c => c.text), ...(u.markGroups ?? []).flatMap(g => g.rows.map(r => r.text))].some(text => /<(b|u)>[^]+?<\/\1>/.test(text)))
  );
}
