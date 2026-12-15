import { CHOICES, isChoice, type Choice, type ChoiceEvidence } from "@shared/gradable-unit.js";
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

const clean = (s: string) => s.trim().replace(/[*_\x60]/g, "").replace(/[.:)]$/, "").replace(/^\(/, "").trim();
export const printedLabel = (s: string) => clean(s).toLowerCase();

/** Accept complete alternating pairs or aligned number/letter rows, never a free letter search.
 * Preserve empty cells so a blank cannot shift the next answer into the wrong column. */
export function keyEntries(markdown: string, printed: string | null): { label: string; id: Choice }[] {
  const entries: { label: string; id: Choice }[] = [];
  let previous: string[] | undefined;
  const text = markdown.trim();
  if (printed && isChoice(clean(text))) return [{ label: printedLabel(printed), id: clean(text) as Choice }];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.includes("|") ? line.trim().replace(/^\||\x7c$/g, "").split("|").map(clean)
      : line.trim()
        .replace(/([A-D])\s*[,;]\s*(?=\d)/g, "$1 ")
        .replace(/(\d)\s*[-–]\s*(?=[A-D]\b)/g, "$1 ")
        .split(/\s+|(?<=\d)[.:)](?=[A-D]\b)/).map(clean);
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue;
    const label = (c: string) => /^[a-zA-Z]*\d+[a-zA-Z]*(?:\([a-zA-Z0-9]+\))*$/.test(c);
    if (cells.length >= 2 && cells.length % 2 === 0 && cells.every((c,i) => i % 2 ? isChoice(c) : label(c))) {
      for (let i = 0; i < cells.length; i += 2)
        entries.push({ label: printedLabel(cells[i]!), id: cells[i+1] as Choice });
    } else if (previous && previous.length === cells.length && cells.length >= 2) {
      const offset = label(previous[0]!) ? 0 : 1;
      if ((!offset || (!isChoice(cells[0]) && !label(cells[0]!))) &&
          previous.slice(offset).every(label) && cells.slice(offset).every(isChoice)) {
        for (let i = offset; i < cells.length; i++)
          entries.push({ label: printedLabel(previous[i]!), id: cells[i] as Choice });
      }
    }
    previous = cells;
  }
  return entries;
}

/** Check the whole selected scheme, including unclaimed tables, once per projection.
 * Duplicated printed labels or competing entries cannot identify a unique cell. */
export function keyMatcher(labels: string[], fragments: StoredPageObservation["fragments"]) {
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const label of labels.map(printedLabel)) {
    if (seen.has(label)) duplicate.add(label);
    seen.add(label);
  }
  const matches = new Map<string, ChoiceEvidence["key"]>();
  for (const f of fragments) {
    for (const entry of keyEntries(f.markdown, f.printedLabel)) {
      if (matches.has(entry.label)) duplicate.add(entry.label);
      matches.set(entry.label, { source: f.fragmentId, id: entry.id });
    }
  }
  return (label: string, key: NonNullable<ChoiceEvidence["key"]>) => {
    const id = printedLabel(label);
    const match = matches.get(id);
    return !duplicate.has(id) && match?.source === key.source && match.id === key.id;
  };
}
