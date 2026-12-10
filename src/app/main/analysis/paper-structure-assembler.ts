import { createHash } from "node:crypto";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { Box } from "@shared/analysis.js";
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

/** Projects only the validator's admitted partition. Never interprets printed labels,
 * computes marks, or uses the compact wire rectangles for source geometry. */
export function assembleStructure(snapshot: StructureSnapshot, verified: VerifiedStructure): AssembledStructure {
  const proposal = verified.proposal;
  if (proposal.version !== 4 || proposal.inputDigest !== snapshot.input.inputDigest) throw new Error("structure_snapshot_mismatch");
  const sources = new Map([...snapshot.sources.values()].map(s => [idOf(s), s]));
  const get = (id: string): SourceFragment => {
    const source = sources.get(id);
    if (!source) throw new Error("structure_source_missing");
    return source;
  };
  const dispositions = new Map(proposal.dispositions.map(d => [d.id, d]));
  const ready = new Set(verified.readyKeys);
  const groupsByKey = new Map(proposal.groups.map(g => [g.key, g]));
  const groupMembers = new Map(proposal.groups.map(g => [g.key, [] as string[]]));
  const ancestors = new Map<string, string[]>();
  for (const unit of proposal.units) {
    const chain: string[] = [];
    for (let parent = unit.parent; parent !== null;) {
      const group = groupsByKey.get(parent);
      if (!group || chain.includes(parent)) throw new Error("structure_parent_invalid");
      chain.push(parent);
      groupMembers.get(parent)!.push(unit.key);
      parent = group.parent;
    }
    ancestors.set(unit.key, chain);
  }
  type Bucket = { tasks: SourceFragment[]; rubrics: SourceFragment[]; stimuli: SourceFragment[]; answerSpaces: SourceFragment[] };
  const buckets = new Map(proposal.units.map(u => [u.key, { tasks: [], rubrics: [], stimuli: [], answerSpaces: [] } as Bucket]));
  for (const d of proposal.dispositions) {
    if (d.kind === "task") buckets.get(d.unit)!.tasks.push(get(d.id));
    else if (d.kind === "answer_space") buckets.get(d.unit)!.answerSpaces.push(get(d.id));
    else if (d.kind === "rubric") buckets.get(d.unit)!.rubrics.push(get(d.id));
    else if (d.kind === "stimulus") for (const key of d.units) buckets.get(key)!.stimuli.push(get(d.id));
    else if (d.kind === "shared_rubric") {
      const keys = "units" in d ? d.units : groupMembers.get(d.group)!;
      for (const key of keys) buckets.get(key)!.rubrics.push(get(d.id));
    }
  }
  const unitIds = new Map(proposal.units.filter(u => ready.has(u.key)).map(u => {
    const anchors = unique(buckets.get(u.key)!.tasks).map(idOf);
    if (!anchors.length) throw new Error("structure_task_missing");
    return [u.key, stableId("unit", [snapshot.runId, anchors])];
  }));
  // Group identity is structural metadata. The ordinal distinguishes even
  // otherwise identical nested/sibling groups without persisting model keys.
  const groupIds = new Map(proposal.groups.map((g, ordinal) => [g.key, stableId("group", [snapshot.runId, ordinal,
    groupMembers.get(g.key)!.flatMap(key => buckets.get(key)!.tasks.map(idOf)).sort(), [...g.instructionRefs].sort()])]));
  const duplicateDispositions = proposal.dispositions.filter(d => d.kind === "duplicate");
  const sourceToUnit: Record<string, string> = Object.create(null);
  const units: GradableUnit[] = [];
  for (const proposed of proposal.units) {
    if (!ready.has(proposed.key)) continue;
    const unitId = unitIds.get(proposed.key)!;
    const bucket = buckets.get(proposed.key)!;
    const tasks = unique(bucket.tasks);
    const rubrics = unique(bucket.rubrics);
    const stimuli = unique(bucket.stimuli);
    const answerSpaces = unique(bucket.answerSpaces);
    const marks = verified.marks[proposed.key];
    if (!rubrics.length || !marks) throw new Error("structure_rubric_missing");
    const taskIds = new Set(tasks.map(idOf));
    const canonicalIds = new Set([...tasks, ...rubrics, ...stimuli].map(idOf));
    const duplicates = duplicateDispositions.filter(d => canonicalIds.has(d.of));
    const clickable = unique([...tasks, ...duplicates.filter(d => d.reason === "bilingual_alias" && taskIds.has(d.of))
      .map(d => get(d.id)).filter(s => s.slot === "question")]);
    for (const source of [...clickable, ...answerSpaces]) sourceToUnit[idOf(source)] = unitId;
    // References are page-namespaced in stored observations. A figure-bearing
    // fragment can contribute necessary visual classification without becoming
    // another task region or another scored rubric entry.
    const linkedFigures = (base: SourceFragment[]) => {
      const refs = new Set(base.flatMap(s => s.observation.figureRefs));
      const own = new Set(base.map(idOf));
      return unique([...sources.values()].filter(s => !own.has(idOf(s)) &&
        dispositions.get(idOf(s))?.kind !== "duplicate" &&
        s.observation.figureRefs.some(ref => refs.has(ref) && (s.observation.kind === "figure" ||
          s.observation.markdown.includes(`<figure id="${ref}"`)))));
    };
    const questionContext = unique([...clickable, ...stimuli, ...answerSpaces]);
    const questionFigures = linkedFigures(questionContext);
    const schemeFigures = linkedFigures(rubrics);
    const questionVisual = visual([...questionContext, ...questionFigures]);
    const schemeVisual = visual([...rubrics, ...schemeFigures]);
    const unit: GradableUnit = {
      unitId, runId: snapshot.runId, printedUnitId: proposed.displayLabel, sectionTag: "unspecified",
      questionText: unique([...tasks, ...stimuli]).map(s => s.observation.markdown).join("\n"), box: exactBox(clickable[0]!),
      questionMarks: marks.questionMaximum, questionClosed: true,
      marks: { ...marks, children: [], shared: false }, driftFlags: [],
      fragments: clickable.map(region),
      ...(answerSpaces.length ? { answerSpaces: answerSpaces.map(s => ({ ...region(s), requiresVisualGrading: s.observation.requiresVisualGrading })) } : {}),
      rubric: { contractVersion: 4, unitId, schemeText: rubrics.map(s => s.observation.markdown).join("\n"),
        fragments: rubrics.map(reference), completeness: "complete", marks: { ...marks } },
      schemeRegions: rubrics.map(region), schemePages: [...new Set(rubrics.map(s => s.pageNumber))],
      stimulusSources: stimuli.map(region),
      parentGroupId: proposed.parent === null ? null : groupIds.get(proposed.parent)!,
      structureAllocation: { ...proposed.allocation, sources: [...proposed.allocation.sources] },
      duplicateSources: duplicates.map(d => ({ ...region(get(d.id)), slot: get(d.id).slot, canonicalFragmentId: d.of, reason: d.reason })),
      figureSources: [...questionFigures, ...schemeFigures].map(s => ({ ...region(s), slot: s.slot })),
      ...(questionVisual !== undefined ? { questionRequiresVisualGrading: questionVisual } : {}),
      ...(questionVisual !== undefined && schemeVisual !== undefined ? { requiresVisualGrading: questionVisual || schemeVisual } : {}),
    };
    units.push(unit);
  }
  // Order by physical question source, independently of Formatter unit ordering.
  units.sort((a, b) => byPhysicalOrder(get(a.fragments[0]!.fragmentId!), get(b.fragments[0]!.fragmentId!)));
  const reviewRegions: AssembledStructure["reviewRegions"] = [];
  for (const d of proposal.dispositions) {
    if (d.kind !== "unresolved") continue;
    const source = get(d.id);
    reviewRegions.push({ fragmentId: d.id, slot: source.slot, pageKey: source.pageKey, box: exactBox(source), reason: d.reason,
      candidateUnitIds: d.candidates.flatMap(k => unitIds.has(k) ? [unitIds.get(k)!] : []) });
  }
  reviewRegions.sort((a, b) => a.slot.localeCompare(b.slot) || byPhysicalOrder(get(a.fragmentId), get(b.fragmentId)));
  const groups: AssembledStructure["groups"] = proposal.groups.map(g => ({
    groupId: groupIds.get(g.key)!, printedLabel: g.displayLabel,
    parentGroupId: g.parent === null ? null : groupIds.get(g.parent)!, requirement: g.requirement,
    instructionRefs: [...g.instructionRefs], allocation: { ...g.allocation, sources: [...g.allocation.sources] },
    unitIds: groupMembers.get(g.key)!.flatMap(k => unitIds.has(k) ? [unitIds.get(k)!] : []),
  }));
  const partial = snapshot.input.pages.some(p => p.state === "failed" || p.state === "unselected");
  return { version: 4, inputDigest: proposal.inputDigest, units, groups, reviewRegions, sourceToUnit,
    pairing: partial || !units.length ? "unknown" : reviewRegions.length ? "suspicious" : "paired" };
}
