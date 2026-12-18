import { defaultMarksFor } from "@shared/mark-policy.js";
import { choiceKeySourceComplete, keyMatcher, printedLabel } from "./choice-evidence.js";
import { createHash } from "node:crypto";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { Box, MaximumResolution } from "@shared/analysis.js";
import type { AssembledStructure, SourceFragment, StructureSnapshot, VerifiedStructure } from "./paper-structure-types.js";

const stableId = (prefix: string, value: unknown) =>
  `${prefix}_${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
const idOf = (source: SourceFragment) => source.observation.fragmentId;
const byPhysicalOrder = (a: SourceFragment, b: SourceFragment) =>
  a.pageNumber - b.pageNumber || a.partIndex - b.partIndex;
const exactBox = (source: SourceFragment): Box => [...source.observation.box];
const reference = (source: SourceFragment) => ({
  fragmentId: idOf(source), pageKey: source.pageKey, pageNumber: source.pageNumber, partIndex: source.partIndex,
});
const region = (source: SourceFragment) => ({ ...reference(source), box: exactBox(source) });
const unique = (sources: SourceFragment[]) => [...new Map(sources.map(s => [idOf(s), s])).values()].sort(byPhysicalOrder);
const visual = (sources: SourceFragment[]): boolean | undefined =>
  sources.length && sources.every(s => typeof s.observation.requiresVisualGrading === "boolean")
    ? sources.some(s => s.observation.requiresVisualGrading) : undefined;

/** Projects grounded units using exact source geometry and verbatim text. */
export function assembleStructure(snapshot: StructureSnapshot, verified: VerifiedStructure): AssembledStructure {
  const proposal = verified.proposal;
  if (proposal.version !== 5 || proposal.inputDigest !== snapshot.input.inputDigest) throw new Error("structure_snapshot_mismatch");
  const sources = new Map([...snapshot.sources.values()].map(s => [idOf(s), s]));
  const get = (id: string): SourceFragment => {
    const source = sources.get(id);
    if (!source) throw new Error("structure_source_missing");
    return source;
  };
  const sourceToUnit: Record<string, string> = Object.create(null);
  const units: GradableUnit[] = [];
  const reviewRegions = verified.reviewRegions.slice();
  const objective = snapshot.input.paperType === "objective";
  const matchesKey = proposal.units.some(u => u.choice?.key) && keyMatcher(
    proposal.units.map(u => u.label), [...sources.values()].filter(s => s.slot === "scheme").map(s => s.observation), objective);
  for (const proposed of proposal.units) {
    const tasks = unique(proposed.question.map(get));
    const rubrics = unique(proposed.scheme.map(get));
    const stimuli = unique((proposed.stimulus ?? []).map(get));
    const answerSpaces = unique((proposed.answerSpace ?? []).map(get));
    const unitId = stableId("unit", [snapshot.runId, tasks.map(idOf).sort()]);
    for (const source of [...tasks, ...answerSpaces]) sourceToUnit[idOf(source)] = unitId;
    const linkedFigures = (base: SourceFragment[]) => {
      const refs = new Set(base.flatMap(s => s.observation.figureRefs));
      const own = new Set(base.map(idOf));
      return unique([...sources.values()].filter(s => !own.has(idOf(s)) &&
        base.some(b => b.slot === s.slot) &&
        s.observation.figureRefs.some(ref => refs.has(ref) && (s.observation.kind === "figure" ||
          s.observation.markdown.includes(`<figure id="${ref}"`)))));
    };
    const questionContext = unique([...tasks, ...stimuli, ...answerSpaces]);
    const questionFigures = linkedFigures(questionContext);
    const schemeFigures = linkedFigures(rubrics);
    const questionVisual = visual([...questionContext, ...questionFigures]);
    const schemeVisual = visual([...rubrics, ...schemeFigures]);
    // The proposal supplies one total, not independent maxima from both lanes.
    // Store it on the scheme side when a scheme is linked, otherwise on the question side.
    const policy = snapshot.markPolicy;
    const observed = [...questionContext, ...rubrics].some(s => s.observation.marks !== null);
    const maximum = proposed.marks ?? (observed ? null : defaultMarksFor(policy, !!proposed.choice));
    const marks: MaximumResolution = {
      status: maximum === null ? "unknown" : "resolved", maximum,
      source: maximum === null ? "unknown" : proposed.marks === null ? "schema" : rubrics.length ? "scheme" : "question",
      questionMaximum: rubrics.length ? null : proposed.marks,
      schemeMaximum: rubrics.length ? proposed.marks : null, childrenMaximum: null,
    };
    const schemeText = rubrics.map(s => s.observation.markdown).join("\n");
    const key = proposed.choice?.key;
    // The model's label alone cannot assign an otherwise valid table cell
    // to a different question. Check the physical task, excluding shared stimuli.
    const verifiedKey = key && matchesKey && matchesKey(proposed.label, key) && proposed.scheme.includes(key.source) &&
      tasks.some(({ observation: f }) => {
        const observed = f.printedLabel || f.markdown.trim().replace(/^#{1,6}\s+/, "").split(/\s+/, 1)[0]!;
        return printedLabel(observed) === printedLabel(proposed.label);
      });
    const rubricComplete = rubrics.length > 0 && !!schemeText.trim() && rubrics.every(s =>
      !/\[unreadable\]/i.test(s.observation.markdown) ||
      (!!verifiedKey && idOf(s) === key!.source &&
        choiceKeySourceComplete(s.observation.markdown, proposed.label, objective)));
    const unit: GradableUnit = {
      ...(proposed.choice ? { choice: { options: proposed.choice.options, ...(verifiedKey ? { key } : {}) } } : {}),
      unitId, runId: snapshot.runId, printedUnitId: proposed.label, sectionTag: "unspecified",
      questionText: unique([...tasks, ...stimuli]).map(s => s.observation.markdown).join("\n"), box: exactBox(tasks[0]!),
      ...(policy?.requireMaximumMarks || (observed && proposed.marks === null) ? { maximumRequired: true } : {}),
      questionMarks: marks.questionMaximum, questionClosed: true,
      marks: { ...marks, children: [], shared: false }, driftFlags: [],
      fragments: tasks.map(region),
      ...(answerSpaces.length ? { answerSpaces: answerSpaces.map(s => ({ ...region(s), requiresVisualGrading: s.observation.requiresVisualGrading })) } : {}),
      rubric: { contractVersion: 4, unitId, schemeText,
        fragments: rubrics.map(reference), completeness: rubricComplete ? "complete" : "incomplete", marks: { ...marks } },
      schemeRegions: rubrics.map(region), schemePages: [...new Set(rubrics.map(s => s.pageNumber))],
      stimulusSources: stimuli.map(region), parentGroupId: null, duplicateSources: [],
      figureSources: [...questionFigures, ...schemeFigures].map(s => ({ ...region(s), slot: s.slot })),
      ...(questionVisual !== undefined ? { questionRequiresVisualGrading: questionVisual } : {}),
      ...(questionVisual !== undefined && schemeVisual !== undefined ? { requiresVisualGrading: questionVisual || schemeVisual } : {}),
    };
    units.push(unit);
  }
  units.sort((a, b) => byPhysicalOrder(get(a.fragments[0]!.fragmentId!), get(b.fragments[0]!.fragmentId!)));
  reviewRegions.sort((a, b) => a.slot.localeCompare(b.slot) || byPhysicalOrder(get(a.fragmentId), get(b.fragmentId)));
  const partial = snapshot.input.pages.some(p => p.state === "failed");
  const incomplete = units.some(u => u.choice && !u.choice.key || u.rubric?.completeness !== "complete");
  return { version: 4, inputDigest: proposal.inputDigest, units, groups: [], reviewRegions, sourceToUnit,
    pairing: partial || !units.length ? "unknown" : reviewRegions.length || incomplete ? "suspicious" : "paired" };
}
