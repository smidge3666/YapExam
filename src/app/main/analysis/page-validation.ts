import type {
  Box,
  Figure,
  ValidationDiagnostic,
  PageUnit,
  PaperSlot,
  QuestionScope,
  VisionPage,
  Observation,
  PageObservation,
  PhysicalKind,
  StoredPageObservation,
} from "@shared/analysis.js";

import { createHash } from "node:crypto";
import { isChildLabel, printedParentId, repeatedTask, repeatedChildTasks, scopedRomanContinuation } from "./question-identity.js";
import { inlineFigureIds, orderedFigureIds } from "./figure-links.js";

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
function unit(value: unknown, figures: ReadonlyMap<string, Figure>, family: string | null): PageUnit {
  const u = object(value, "unit");
  check(typeof u.isContinuation === "boolean", "unit.isContinuation");
  check(Array.isArray(u.figureRefs), "unit.figureRefs");
  check(typeof u.requiresVisualGrading === "boolean", "unit.requiresVisualGrading");
  check(Object.keys(u).every(k => ["unitId", "isContinuation", "figureRefs", "questionText", "questionMarks", "box", "questionScope", "stimulusOnly", "requiresVisualGrading"].includes(k)), "question unit fields");
  const figureRefs = u.figureRefs.map((ref) => string(ref, "unit.figureRefs[]"));
  unique(figureRefs, "duplicate figure reference");
  check(figureRefs.every((ref) => figures.has(ref)), "dangling figure reference");
  const questionText = string(u.questionText, "unit.questionText");
  const questionMarks = mark(u.questionMarks, "unit.questionMarks");
    // Match only a standalone invitation plus a handle, not references to social
    // media in legitimate exam questions. Retry rather than silently delete text.
    check(!/(?:^|\r?\n)\s*(?:sertai|join|follow|ikuti)\s+telegram\s+@[\w.]+\s*(?=\r?\n|$)/iu.test(questionText), "question promotional footer");
  check(orderedFigureIds(questionText, figureRefs, figures), "question figure placeholders");
  let unitId = string(u.unitId, "unit.unitId");
  check(u.stimulusOnly === undefined || u.stimulusOnly === false || u.stimulusOnly === true && /^[1-9]\d*$/.test(unitId) && questionMarks === null, "unit.stimulusOnly");
  {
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
    requiresVisualGrading: u.requiresVisualGrading,
    questionText,
    questionMarks,
    schemeMaxMarks: null,
    box: box(u.box, "unit.box"),
    figureRefs,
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
      requiresVisualGrading: prev.requiresVisualGrading === true || row.requiresVisualGrading === true,
      box: [left,top,Math.max(x+w,a+c)-left,Math.max(y+h,b+d)-top],
      ...(first && second ? { questionScope: { ...first, parentMaxMarks: first.parentMaxMarks ?? second.parentMaxMarks,
        instruction: first.instruction ?? second.instruction, children: [...first.children,...second.children] } } : {}),
    };
  }
  return merged;
}

type PageBoundary = { page: Pick<VisionPage, "units" | "openUnitAtPageEnd">; adjacent: boolean };
export type PageNeighbours = { before?: PageBoundary; after?: PageBoundary; singleFailedGap?: boolean };

function exactFields(value: Record<string, unknown>, fields: string[], name: string) {
  check(Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key)), name);
}

function schemeMarks(value: unknown, name: string): number {
  check(typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1000, name);
  return value;
}

function parseScheme(p: Record<string, unknown>, neighbours: PageNeighbours): VisionPage {
  exactFields(p, ["pageKind", "sectionHeading", "openUnitAtPageEnd", "units", "parentTotals", "confidence"], "scheme page fields");
  check(p.pageKind === "scheme" || p.pageKind === "cover_or_blank", "pageKind");
  check(Array.isArray(p.units), "units");
  check(Array.isArray(p.parentTotals), "parentTotals");
  check(typeof p.confidence === "number" && Number.isFinite(p.confidence) && p.confidence >= 0 && p.confidence <= 1, "confidence");
  const units: PageUnit[] = p.units.map((raw, i) => located(`units[${i}]`, raw, () => {
    const u = object(raw, "unit");
    exactFields(u, ["unitId", "isContinuation", "schemeMaxMarks", "schemeText", "box", "requiresVisualGrading"], "scheme unit fields");
    const unitId = id(u.unitId, "unit.unitId");
    check(unitId.length <= 128, "unit.unitId");
    check(typeof u.isContinuation === "boolean", "unit.isContinuation");
    check(typeof u.requiresVisualGrading === "boolean", "unit.requiresVisualGrading");
    const schemeText = string(u.schemeText, "unit.schemeText");
    check(schemeText.length <= 64000 && Buffer.byteLength(schemeText) <= 256000, "unit.schemeText");
    if (u.isContinuation) {
      const before = neighbours.before;
      check(i === 0 && before?.adjacent && before.page.openUnitAtPageEnd === unitId && before.page.units.at(-1)?.unitId === unitId, "scheme continuation identity");
    }
    return { unitId, isContinuation: u.isContinuation, schemeText, requiresVisualGrading: u.requiresVisualGrading,
      schemeMaxMarks: u.schemeMaxMarks === null ? null : schemeMarks(u.schemeMaxMarks, "unit.schemeMaxMarks"),
      questionText: null, questionMarks: null, box: box(u.box, "unit.box"), figureRefs: [] };
  }));
  unique(units.map(u => u.unitId), "duplicate unit ID");
  const parentTotals = p.parentTotals.map((raw, i) => located(`parentTotals[${i}]`, raw, () => {
    const t = object(raw, "parent total");
    exactFields(t, ["unitId", "marks"], "parent total fields");
    const unitId = id(t.unitId, "parentTotals.unitId");
    check(/^\d+$/.test(unitId) && unitId.length <= 128, "parentTotals.unitId");
    return { unitId, marks: schemeMarks(t.marks, "parentTotals.marks") };
  }));
  check(p.pageKind === "cover_or_blank" ? !units.length && !parentTotals.length : units.length || parentTotals.length, "pageKind and unit count");
  const openUnitAtPageEnd = p.openUnitAtPageEnd === null ? null : id(p.openUnitAtPageEnd, "openUnitAtPageEnd");
  check(openUnitAtPageEnd === null || units.at(-1)?.unitId === openUnitAtPageEnd, "scheme open unit is not last unit");
  const next = neighbours.after;
  if (next?.adjacent && next.page.units[0]?.isContinuation) check(openUnitAtPageEnd === next.page.units[0].unitId, "scheme continuation identity");
  return { pageKind: p.pageKind, sectionHeading: nullable(p.sectionHeading, "sectionHeading"), openUnitAtPageEnd,
    units, parentTotals, confidence: p.confidence, figures: [] };
}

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
    if (slot === "scheme") return { ok: true, value: parseScheme(p, neighbours) };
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
      const parsed = located(`units[${i}]`, rawUnit, () => unit(rawUnit, figuresById, family));
      if (provisional && previous && rootOf(parsed) === rootOf(previous)) parsed.provisionalFamily = true;
      else provisional = false;
      family = rootOf(parsed);
      return parsed;
    });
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

const physicalKinds: readonly PhysicalKind[] = ["text", "table", "figure", "answer_space", "heading", "mark_badge", "other"];
const MAX_OBSERVATION_BYTES = 2 * 1024 * 1024;

function physicalText(value: unknown, field: string, maxBytes: number, allowEmpty = false): string {
  check(typeof value === "string" && (allowEmpty || value.trim()) && Buffer.byteLength(value, "utf8") <= maxBytes, field);
  return value;
}

/** v4 validates only physical evidence. No predecessor, slot-specific grammar,
 * numbering, hierarchy, inferred scope, deduplication or bounding-box union. */
function physicalPage(p: Record<string, unknown>, prefix = ""): PageObservation {
  check(Array.isArray(p.fragments) && p.fragments.length <= 1024, "observation.fragments");
  check(Array.isArray(p.figures) && p.figures.length <= 256, "observation.figures");
  // Only the host's existing white-pixel check can prove a blank. A model
  // returning no fragments for a rendered nonblank target is a failed read.
  check(p.fragments.length > 0, "observation empty nonblank");
  const figures = p.figures.map((raw, i) => located(`${prefix}figures[${i}]`, raw, () => {
    const f = object(raw, "observation figure");
    exactFields(f, ["id", "caption", "box"], "observation figure fields");
    check(typeof f.id === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(f.id), "observation.id");
    return { id: f.id, caption: f.caption === null ? null : physicalText(f.caption, "observation.caption", 16384), box: box(f.box, "observation.box") };
  }));
  unique(figures.map(f => f.id), "duplicate figure ID");
  const figureIds = new Set(figures.map(f => f.id));
  const placed = new Set<string>();
  const fragments: Observation[] = p.fragments.map((raw, i) => located(`${prefix}fragments[${i}]`, raw, () => {
    const f: Record<string, unknown> = { marks: null, ...object(raw, "observation fragment") };
    exactFields(f, ["printedLabel", "markdown", "box", "kind", "marks", "requiresVisualGrading", "figureRefs"], "observation fragment fields");
    const printedLabel = f.printedLabel === null ? null : physicalText(f.printedLabel, "observation.printedLabel", 512);
    const markdown = physicalText(f.markdown, "observation.markdown", 256000, true);
    check(physicalKinds.includes(f.kind as PhysicalKind), "observation.kind");
    const kind = f.kind as PhysicalKind;
    check(typeof f.requiresVisualGrading === "boolean", "observation.requiresVisualGrading");
    const marks = f.marks === null ? null : located(".marks", f.marks, () => {
      const m = object(f.marks, "observation marks");
      exactFields(m, ["text", "amounts"], "observation marks fields");
      const text = physicalText(m.text, "observation.text", 16384);
      check(Array.isArray(m.amounts) && m.amounts.length <= 256 &&
        m.amounts.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER), "observation.amounts");
      return { text, amounts: m.amounts as number[] };
    });
    check((kind !== "text" && kind !== "heading") || markdown.trim() || printedLabel !== null, "observation.markdown");
    check(kind !== "mark_badge" || marks !== null, "observation.marks");
    check(Array.isArray(f.figureRefs) && f.figureRefs.length <= 256 &&
      f.figureRefs.every(r => typeof r === "string" && figureIds.has(r)), "observation.figureRefs");
    const refs = f.figureRefs as string[];
    unique(refs, "duplicate figure reference");
    const inline = inlineFigureIds(markdown);
    check(inline && inline.every(r => refs.includes(r)) && new Set(inline).size === inline.length &&
      inline.every(r => !placed.has(r)), "observation figure placeholders");
    for (const r of inline) placed.add(r);
    return { printedLabel, markdown, box: box(f.box, "observation.box"), kind, marks,
      requiresVisualGrading: f.requiresVisualGrading, figureRefs: refs };
  }));
  return { version: 4, fragments, figures };
}

type Reject = (diagnostic: ValidationDiagnostic) => void;
function parseObservation<T>(text: string, validate: (page: Record<string, unknown>) => T, onReject?: Reject):
  { ok: true; value: T } | { ok: false; code: ValidationFailureCode; checkName: string } {
  try {
    check(Buffer.byteLength(text, "utf8") <= MAX_OBSERVATION_BYTES, "observation size");
    const raw: unknown = text.trim() ? JSON.parse(text) : null;
    if (raw === null) throw new Invalid("empty_model_result", "empty reply");
    return { ok: true, value: validate(object(raw, "observation page")) };
  } catch (error) {
    if (!(error instanceof Invalid) && !(error instanceof SyntaxError)) throw error;
    const checkName = error instanceof Invalid ? error.checkName : "JSON syntax";
    onReject?.({ checkName, fieldPath: error instanceof LocatedInvalid ? error.path : "$", summary: "invalid observation" });
    return { ok: false, code: error instanceof Invalid ? error.code : "malformed_output", checkName };
  }
}

export function parsePageObservation(text: string, onReject?: Reject) {
  return parseObservation(text, p => {
    exactFields(p, ["version", "fragments", "figures"], "observation page fields");
    check(p.version === 4, "observation.version");
    return physicalPage(p);
  }, onReject);
}

export function parsePageBatchObservation(text: string, expectedPageNumbers: readonly number[], onReject?: Reject) {
  return parseObservation(text, envelope => {
    if (!Object.keys(envelope).length) throw new Invalid("empty_model_result", "empty reply");
    exactFields(envelope, ["version", "pages"], "observation batch fields");
    check(envelope.version === 4, "observation.version");
    check(Array.isArray(envelope.pages) && envelope.pages.length === expectedPageNumbers.length &&
      expectedPageNumbers.length === 2, "observation.pages");
    const pages = new Map<number, PageObservation>();
    envelope.pages.forEach((raw, index) => located(`pages[${index}]`, raw, () => {
      const page = object(raw, "observation page");
      exactFields(page, ["pageNumber", "fragments", "figures"], "observation page fields");
      const n = page.pageNumber;
      check(typeof n === "number" && Number.isSafeInteger(n) && expectedPageNumbers.includes(n) &&
        !pages.has(n), "observation.pageNumber");
      pages.set(n, physicalPage(page, "."));
    }));
    return pages;
  }, onReject);
}

/** Bind validated wire evidence to this durable attempt. The digest is of the
 * normalized wire payload before namespacing; IDs are stable on reread and
 * different for a different run, slot, page, attempt or observation payload. */
export function bindPageObservation(
  value: PageObservation,
  address: { runId: string; slot: PaperSlot; pageNumber: number; attempt: number },
): StoredPageObservation {
  const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
  const observationDigest = digest(value);
  const pageRecordId = digest([4, address.runId, address.slot, address.pageNumber, address.attempt, observationDigest]);
  const names = new Map(value.figures.map((f, i) => [f.id, `${pageRecordId}:f:${i}`]));
  const figures = value.figures.map(f => ({ ...f, box: [...f.box] as Box, localId: f.id, id: names.get(f.id)! }));
  const fragments = value.fragments.map((f, i) => ({
    ...f,
    box: [...f.box] as Box,
    marks: f.marks === null ? null : { text: f.marks.text, amounts: [...f.marks.amounts] },
    fragmentId: `${pageRecordId}:o:${i}`,
    figureRefs: f.figureRefs.map(r => names.get(r)!),
    markdown: f.markdown.replace(/(<figure id=")([^"<>]+)("\s*\/>)/g, (_match, start, id, end) => start + names.get(id)! + end),
  }));
  return { version: 4, pageRecordId, observationDigest, fragments, figures };
}
