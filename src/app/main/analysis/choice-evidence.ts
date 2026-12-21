import { CHOICES, isChoice, type Choice, type ChoiceEvidence, type GradableUnit } from "@shared/gradable-unit.js";
import type { StoredPageObservation } from "@shared/analysis.js";
import type { StructureSnapshot } from "./paper-structure-types.js";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** An uncertain key must never cost the learner an otherwise usable question. */
export function choiceEvidence(snapshot: StructureSnapshot, raw: unknown, prompt: string[], scheme: string[]): ChoiceEvidence | undefined {
  if (snapshot.input.paperType === "subjective") return;
  const fallback = snapshot.input.paperType === "objective" ? { options: [] } : undefined;
  if (!object(raw) || Object.keys(raw).some(k => k !== "options" && k !== "key") ||
      !Array.isArray(raw.options) || !raw.options.length || raw.options.length > CHOICES.length) return fallback;
  const options: ChoiceEvidence["options"] = [];
  for (const option of raw.options) {
    if (!object(option) || Object.keys(option).length !== 2 || !isChoice(option.id) ||
        options.some(o => o.id === option.id) || !Array.isArray(option.sources) ||
        !option.sources.length || option.sources.length > 32 ||
        !option.sources.every(s => typeof s === "string" && prompt.includes(s))) return fallback;
    const sources = option.sources.map(s => snapshot.sources.get(s)!.observation);
    const label = new RegExp("(?:^|[^\\p{L}\\p{N}])" + option.id + "(?![\\p{L}\\p{N}])", "u");
    if (!sources.some(s => label.test(s.printedLabel ?? "") || label.test(s.markdown))) return fallback;
    options.push({ id: option.id, sources: [...new Set(sources.map(s => s.fragmentId))] });
  }
  options.sort((a, b) => a.id.localeCompare(b.id));
  const key = raw.key;
  if (!object(key) || Object.keys(key).length !== 2 || !isChoice(key.id) || !options.some(o => o.id === key.id) ||
      typeof key.source !== "string" || !scheme.includes(key.source)) return { options };
  return { options, key: { id: key.id, source: snapshot.sources.get(key.source)!.observation.fragmentId } };
}

/** Validate previously committed practice scores without assigning new ones. */
export function objectiveScore(unit: GradableUnit, hasMarkEvidence: boolean): void {
  const { marks, rubric } = unit;
  if (marks?.source !== "practice" || !rubric) return;
  const eligible = !!unit.choice?.key && !unit.structureReview && !unit.manualScheme && !unit.manualQuestion &&
    rubric.completeness === "complete" && !hasMarkEvidence && !unit.schemeMaximumConflict &&
    marks.questionMaximum === null && marks.schemeMaximum === null && marks.childrenMaximum === null;
  // Older projections did not distinguish an absent allocation from an
  // unreadable one. Only the former may receive correctness-only feedback.
  if (hasMarkEvidence) unit.maximumRequired = true;
  if (eligible && marks.maximum === 1 && marks.status === "resolved") return;
  const resolution = { status: "unknown", source: "unknown", maximum: null } as const;
  unit.marks = { ...marks, ...resolution };
  unit.rubric = { ...rubric, marks: { ...rubric.marks, ...resolution } };
}

const clean = (s: string) => s.trim().replace(/[*_\x60]/g, "").replace(/[.:)]$/, "").replace(/^\(/, "").trim();
export const printedLabel = (s: string) => clean(s).toLowerCase();

const unreadableCell = (cell: string) => /^\[unreadable\]$/i.test(cell);
const struckOutToken = (token: string) =>
  /^~~(?:[A-E]|\[unreadable\])~~$/.test(token.replace(/\[unreadable\]/i, "[unreadable]"));
export const correctedPair = (line: string): readonly [string, string, Choice] | null => {
  const m = line.trim().replace(/^\||\|$/g, "").trim()
    .match(/^(\d+)[.:)]?(?:\s*\|\s*|\s+)(~~[^\s]+~~)\s+([A-E])$/);
  return m && struckOutToken(m[2]!) && isChoice(m[3]) ? [m[0], m[1]!, m[3]] as const : null;
};

type KeyEntry = { label: string; id: Choice | null };
const slashAlternatives = (cell: string) => /^[A-E](?:\s*\/\s*[A-E])+$/.test(cell);
const labelCell = (cell: string) => /^[a-zA-Z]*\d+[a-zA-Z]*(?:\([a-zA-Z0-9]+\))*$/.test(cell);
const answerCell = (cell: string) => !cell || isChoice(cell) || slashAlternatives(cell) || unreadableCell(cell);

function splitKeyCells(line: string): string[] {
  return line.includes("|") ? line.trim().replace(/^\||\x7c$/g, "").split("|").map(clean)
    : line.trim()
      .replace(/\s*\/\s*/g, "/")
      .replace(/\[unreadable\]/gi, "[UNREADABLE]")
      .replace(/([A-E]|\[UNREADABLE\])\s*[,;]\s*(?=\d)/g, "$1 ")
      .replace(/(\d)\s*[-–]\s*(?=(?:[A-E]\b|\[UNREADABLE\]))/g, "$1 ")
      .split(/\s+|(?<=\d)[.:)](?=(?:[A-E]\b|\[UNREADABLE\]))/).map(clean);
}

/** Recognize positions in complete alternating pairs or aligned rows only.
 * Null is evidence of a disputed cell, never a key. Keep blanks in place
 * and withhold incomplete rows rather than shifting the following answers. */
function observedKeys(markdown: string, printed: string | null, objective: boolean): KeyEntry[] {
  const entries: KeyEntry[] = [];
  const addRow = (labels: string[], answers: string[]) => {
    if (!answers.some(Boolean)) return;
    const incomplete = answers.includes("");
    for (const [i, label] of labels.entries()) {
      const answer = answers[i];
      entries.push({ label: printedLabel(label), id: !incomplete && isChoice(answer) ? answer : null });
    }
  };
  let previous: string[] | undefined;
  const text = markdown.trim();
  const cell = clean(text);
  if (printed && (isChoice(cell) || slashAlternatives(cell) || unreadableCell(cell)))
    return [{ label: printedLabel(printed), id: isChoice(cell) ? cell : null }];
  for (const line of text.split(/\r?\n/)) {
    const correction = correctedPair(line);
    if (correction && isChoice(correction[2])) {
      entries.push({ label: correction[1]!, id: objective ? correction[2] : null });
      previous = undefined;
      continue;
    }
    const cells = splitKeyCells(line);
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue;
    if (cells.length >= 2 && cells.length % 2 === 0 && cells.every((c,i) => i % 2 ? answerCell(c) : labelCell(c))) {
      addRow(cells.filter((_,i) => i % 2 === 0), cells.filter((_,i) => i % 2 === 1));
    } else if (previous && previous.length === cells.length && cells.length >= 2) {
      const offset = labelCell(previous[0]!) ? 0 : 1;
      if ((!offset || (!isChoice(cells[0]) && !labelCell(cells[0]!))) &&
          previous.slice(offset).every(labelCell) && cells.slice(offset).every(answerCell))
        addRow(previous.slice(offset), cells.slice(offset));
    }
    previous = cells;
  }
  return entries;
}

/** A shared answer-key fragment stays complete for one verified question when
 * every [UNREADABLE] token belongs strictly to another question's recognized
 * key entry, or to an accepted struck-out correction in Objective mode. */
export function choiceKeySourceComplete(markdown: string, targetLabel: string, objective: boolean): boolean {
  if (!/\[unreadable\]/i.test(markdown)) return true;
  const target = printedLabel(targetLabel);
  let previous: string[] | undefined;
  for (const line of markdown.trim().split(/\r?\n/)) {
    const hasUnreadable = /\[unreadable\]/i.test(line);
    const correction = correctedPair(line);
    if (correction) {
      if (hasUnreadable && !objective && printedLabel(correction[1]) === target) return false;
      previous = undefined;
      continue;
    }
    const cells = splitKeyCells(line);
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue;
    if (hasUnreadable) {
      if (cells.length >= 2 && cells.length % 2 === 0 && cells.every((c, i) => i % 2 ? answerCell(c) : labelCell(c))) {
        if (!cells.every((c, i) => !/\[unreadable\]/i.test(c) || (i % 2 === 1 && printedLabel(cells[i - 1]!) !== target)))
          return false;
      } else if (previous && previous.length === cells.length && cells.length >= 2) {
        const offset = labelCell(previous[0]!) ? 0 : 1;
        const aligned = (!offset || (!isChoice(cells[0]) && !labelCell(cells[0]!) && !/\[unreadable\]/i.test(cells[0]!))) &&
          previous.slice(offset).every(labelCell) && cells.slice(offset).every(answerCell);
        if (!aligned || !cells.slice(offset).every((c, i) => !/\[unreadable\]/i.test(c) || printedLabel(previous![offset + i]!) !== target))
          return false;
      } else {
        return false;
      }
    }
    previous = cells;
  }
  return true;
}

export function keyEntries(markdown: string, printed: string | null, objective = false): { label: string; id: Choice }[] {
  return observedKeys(markdown, printed, objective).filter((entry): entry is { label: string; id: Choice } => entry.id !== null);
}

/** Check the whole selected scheme, including unclaimed tables, once per projection.
 * Duplicated printed labels or competing entries cannot identify a unique cell. */
export function keyMatcher(labels: string[], fragments: StoredPageObservation["fragments"], objective = false) {
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const label of labels.map(printedLabel)) {
    if (seen.has(label)) duplicate.add(label);
    seen.add(label);
  }
  const matches = new Map<string, ChoiceEvidence["key"]>();
  for (const f of fragments) {
    for (const entry of observedKeys(f.markdown, f.printedLabel, objective)) {
      if (entry.id === null || matches.has(entry.label)) duplicate.add(entry.label);
      if (entry.id !== null) matches.set(entry.label, { source: f.fragmentId, id: entry.id });
    }
  }
  return (label: string, key: NonNullable<ChoiceEvidence["key"]>) => {
    const id = printedLabel(label);
    const match = matches.get(id);
    return !duplicate.has(id) && match?.source === key.source && match.id === key.id;
  };
}
