import { compatiblePrintedSectionTags, conflictingPrintedSectionTotals, printedSectionTag } from "./schema-context.js";
import type { PageAnalysis, PageUnit, PaperSlot, QuestionRepairRecord } from "@shared/analysis.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { PairingResult } from "@shared/pairing.js";
import { sectionContext } from "./section-context.js";
import { repeatedChildTasks } from "./question-identity.js";
import { resolveMarks } from "./marks.js";
import { pageKeyFor } from "./run-manifest.js";
import { isChildLabel } from "./page-validation.js";

type Fragment = { page: PageAnalysis; part: PageUnit };

/** All applicable evidence must be classified before OR is meaningful. */
export function visualRequirement(flags: readonly (boolean | undefined)[]): boolean | undefined {
  return flags.length && flags.every(flag => typeof flag === 'boolean') ? flags.some(flag => flag === true) : undefined;
}

/** Only a numbered root made exclusively of linked figure placeholders and
 * their exact captions is safely identifiable without an explicit stimulus flag.
 * An unmarked prompt with other wording remains reviewable, not silently hidden. */
function figureOnlyRoot({ page, part }: Fragment): boolean {
  if (!part.figureRefs.length || !part.questionText) return false;
  let text = part.questionText.trim().replace(new RegExp("^" + part.unitId + "(?=\\s|[.:])\\s*[.:]?\\s*"), "");
  for (const id of part.figureRefs) {
    const figure = page.figures.find(f => f.id === id);
    if (!figure || !figure.sharedAcrossUnits) return false;
    const tags = [...text.matchAll(/<figure id="([^"<>]+)"\s*\/>/g)].filter(match => match[1] === id);
    if (!tags.length) return false;
    for (const tag of tags) text = text.replace(tag[0], "");
    if (figure.caption) text = text.replace(figure.caption, "");
  }
  return !text.trim();
}

/** Legacy/model output may give the first answer box the entire shared stem.
 * Trim only a shared figure demonstrably before the printed task, and only
 * when its geometry is contained in the reported box. Never change page
 * evidence or remove the figure from the grading links. */
function taskOverlayBox(page: PageAnalysis, part: PageUnit): PageUnit["box"] {
  const box = part.box;
  const letter = part.unitId.match(/\([a-z]\)$/u)?.[0];
  if (!box || !letter || !part.questionText || part.questionMarks === null) return box;
  const lines = part.questionText.split(/\r?\n/u);
  const task = lines.findIndex(line => {
    const t = line.trimStart();
    return t.startsWith(part.unitId) || t.startsWith(letter);
  });
  if (task <= 0) return box;
  const before = lines.slice(0, task).join("\n");
  const after = lines.slice(task).join("\n");
  // Other text/figures within or after the task are retained. No geometry
  // change unless the earlier figure is explicitly shared and inline.
  const ids = [...before.matchAll(/<figure id="([^"<>]+)"\s*\/>/g)].map(m => m[1]!);
  const [x, y, w, h] = box;
  let top = y;
  for (const id of ids) {
    if (!part.figureRefs.includes(id) || after.includes(`<figure id="${id}"`)) continue;
    const figure = page.figures.find(f => f.id === id && f.sharedAcrossUnits);
    if (!figure) continue;
    const [fx, fy, fw, fh] = figure.box;
    const bottom = fy + fh;
    if (fx >= x - .005 && fx + fw <= x + w + .005 && fy >= y - .005 &&
        bottom > top && bottom < y + h - .02) top = bottom;
  }
  return top > y ? [x, top, w, y + h - top] : box;
}
/** Only selected committed local blanks are transparent. The caller supplies that set. */
function nextContent(page: PageAnalysis, pages: readonly PageAnalysis[]): PageAnalysis | undefined {
  for (let n = page.pageNumber + 1; ; n++) {
    const next = pages.find(p => p.slot === page.slot && p.runId === page.runId && p.pageNumber === n);
    if (!next || next.producer !== "local_blank") return next;
  }
}
const connected = (before: Fragment, after: Fragment, pages: readonly PageAnalysis[]) =>
  nextContent(before.page, pages) === after.page &&
  before.page.openUnitAtPageEnd === before.part.unitId && after.part.isContinuation;

/** An obvious printed child heading missing from the allocation record is not
 * proof that the child has no marks. This is only a completeness veto, never a
 * second extraction path or a source of invented allocations. */
function coversVisibleHeadings(part: PageUnit, labels: ReadonlySet<string>) {
  const lines = (part.questionText ?? "").split(/\r?\n/u);
  const sibling = part.unitId.match(/\([a-z]\)$/u)?.[0];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!.trimStart();
    if (i === 0 && line.startsWith(part.unitId)) line = line.slice(part.unitId.length).trimStart();
    else if (i === 0 && !part.isContinuation && sibling && line.startsWith(sibling)) line = line.slice(sibling.length).trimStart();
    const label = /^\([ivxlcdm]+\)/iu.exec(line)?.[0]?.toLowerCase();
    if (isChildLabel(label) && !labels.has(label)) return false;
  }
  return true;
}

/** Merge only observed allocations. A gap, legacy fragment or open tail cannot prove a child sum. */
function mergeQuestionScope(fragments: Fragment[], questionPages: PageAnalysis[]): GradableUnit["questionScope"] {
  const scoped = fragments.flatMap(f => f.part.questionScope ? [f.part.questionScope] : []);
  if (!scoped.length) return undefined;
  const parent = new Set(scoped.flatMap(s => s.parentMaxMarks === null ? [] : [s.parentMaxMarks]));
  const children = new Map<string, Set<number>>();
  for (const s of scoped) for (const c of s.children) {
    const values = children.get(c.label) ?? new Set<number>();
    children.set(c.label, values);
    if (c.maxMarks !== null) values.add(c.maxMarks);
  }
  const conflictingChildren = [...children].filter(([, values]) => values.size > 1).map(([label]) => label);
  const first = fragments[0]!, last = fragments.at(-1)!;
  const instructions = [...new Set(scoped.flatMap(s => s.instruction ? [s.instruction] : []))];
  // An earlier printed section instruction is available only along contiguous committed
  // question pages in the same section; an unselected/failed page is a boundary.
  if (!instructions.length && first.page.sectionHeading !== null) {
    for (let n = first.page.pageNumber; n >= 1; n--) {
      const page = questionPages.find(p => p.pageNumber === n);
      if (!page || printedSectionTag(page.sectionHeading) !== printedSectionTag(first.page.sectionHeading)) break;
      if (page.sectionInstruction) { instructions.push(page.sectionInstruction); break; }
      if (page.sectionInstruction === null) break;
    }
  }
  const next = nextContent(last.page, questionPages)?.units[0];
  const closed = last.page.openUnitAtPageEnd !== last.part.unitId ||
    (!!next && !next.isContinuation && next.unitId !== last.part.unitId);
  const complete = scoped.length === fragments.length && !first.part.isContinuation &&
    closed &&
    fragments.slice(1).every((f, i) => {
      const prior = fragments[i]!;
      return connected(prior, f, questionPages) || (f.part.identityEvidence === "roman_fragment" &&
        (f.page === prior.page || nextContent(prior.page, questionPages) === f.page));
    }) &&
    fragments.every(f => coversVisibleHeadings(f.part, new Set(children.keys()))) &&
    parent.size <= 1 && !conflictingChildren.length;
  // An allocation-free introductory fragment may be neutral, but only when
  // the entire scope is closed and explicitly connected, and instructions agree.
  const firstAllocated = fragments.findIndex(({part}) => part.questionMarks !== null ||
    part.questionScope?.parentMaxMarks != null || !!part.questionScope?.children.length);
  const instructionEvidence = new Set([...instructions, ...fragments.flatMap(({page}) => page.sectionInstruction ? [page.sectionInstruction] : [])]);
  const neutralLeadIn = complete && firstAllocated > 0 && instructionEvidence.size === 1 &&
    fragments.slice(1).every((f,i) => connected(fragments[i]!, f, questionPages)) &&
    fragments.slice(0,firstAllocated).every(({part}) => part.questionScope?.requirement === "unclear" && !part.questionScope.instruction) &&
    fragments.slice(firstAllocated).every(({part}) => part.questionScope?.requirement === "required");
  const requirement = scoped.some(s => s.requirement === "optional") ? "optional"
    : (scoped.every(s => s.requirement === "required") || neutralLeadIn) && instructions.length ? "required" : "unclear";
  return {
    parentMaxMarks: parent.size === 1 ? [...parent][0]! : null,
    children: [...children].map(([label, values]) => ({ label, maxMarks: values.size === 1 ? [...values][0]! : null })),
    requirement, instruction: instructions.length ? instructions.join("\n") : null, complete,
    ...(conflictingChildren.length ? { conflictingChildren } : {}),
    ...(parent.size > 1 ? { conflictingParentMaxima: [...parent] } : {}),
  };
}

/** A scheme never joins across missing pages. Only positively proven local blanks
 * are transparent. Disconnected evidence remains in page documents, not in the rubric. */
function closedFragments(fragments: Fragment[], pages: readonly PageAnalysis[], question = false): boolean {
  if (!fragments.length || fragments[0]!.part.isContinuation) return false;
  const last = fragments.at(-1)!;
  const next = nextContent(last.page, pages)?.units[0];
  return (last.page.openUnitAtPageEnd !== last.part.unitId ||
    (!!next && !next.isContinuation && next.unitId !== last.part.unitId)) &&
    fragments.slice(1).every((f, i) => {
      const prior = fragments[i]!;
      return connected(prior, f, pages) || (question && f.part.identityEvidence === "roman_fragment" &&
        (prior.page === f.page || nextContent(prior.page, pages) === f.page));
    });
}

/** Recover a partition of a closed required unit, not a sum of rubric points.
 * Require independent question allocation, standalone Roman headings and explicit
 * child subtotals. At most one subtotal may come from a single-row page maximum.
 * A repeated final heading is retained verbatim; only the page linkage is repaired. */
function scopedSchemeTotal(unit: GradableUnit, fragments: Fragment[], pages: readonly PageAnalysis[], rootTotals: readonly number[]): number | null {
  const scope = unit.questionScope;
  const marks = resolveMarks(unit).marks;
  const total = marks?.maximum;
  if (fragments.length < 2 || !unit.questionClosed || !scope?.complete || scope.requirement !== "required" ||
      !marks || marks.status !== "resolved" || total == null || scope.children.length < 2 ||
      new Set(scope.children.map(c => c.label)).size !== scope.children.length ||
      rootTotals.some(n => n !== total) || fragments[0]!.part.isContinuation) return null;
  const sibling = unit.unitId.match(/\([a-z]\)$/)?.[0];
  if (!sibling) return null;
  const rows: { label: string; subtotal: number; explicit: boolean; body: string }[] = [];
  const subtotalLine = /^(?:∑\s*)?(?:markah|marks?)\s*[:=]\s*(\d+)$/iu;
  let repairedBoundary = false;
  for (const [i, fragment] of fragments.entries()) {
    const { page, part } = fragment;
    const prior = fragments[i - 1];
    if (prior && (nextContent(prior.page, pages) !== page || prior.page.units.at(-1) !== prior.part ||
        page.units[0] !== part || !compatiblePrintedSectionTags(printedSectionTag(prior.page.sectionHeading), printedSectionTag(page.sectionHeading)))) return null;
    const lines = (part.schemeText ?? "").split(/\r?\n/u).map(l => l.trim()).filter(Boolean);
    if (!lines.length || lines.some(l => /\[UNREADABLE\]/iu.test(l) || /^(?:∑\s*)?(?:total|jumlah)\s*[:=]\s*\d+$/iu.test(l))) return null;
    const headings = lines.flatMap((line, index) => {
      const stripped = line.startsWith(sibling) ? line.slice(sibling.length).trim() : line;
      return isChildLabel(stripped) ? [{ label: stripped, index }] : [];
    });
    if (!headings.length || headings[0]!.index !== 0) return null;
    const anomaly = !!prior && !connected(prior, fragment, pages);
    if (anomaly && (repairedBoundary || i !== fragments.length - 1 || part.isContinuation ||
        prior.page.openUnitAtPageEnd !== null ||
        page.pageNumber !== prior.page.pageNumber + 1 || headings.length !== 1 || rows.length < 2 ||
        headings[0]!.label !== rows.at(-1)!.label || rows.some(r => !r.explicit) ||
        part.schemeText === prior.part.schemeText)) return null;
    for (const [j, heading] of headings.entries()) {
      const expected = scope.children[rows.length];
      if (!expected || (!anomaly && expected.label !== heading.label)) return null;
      const body = lines.slice(heading.index + 1, headings[j + 1]?.index ?? lines.length);
      const footers = body.flatMap(line => {
        const m = subtotalLine.exec(line);
        return m ? [Number(m[1])] : [];
      });
      const content = body.filter(line => !subtotalLine.test(line)).join("\n");
      if (!content || (anomaly && rows.some(r => r.body === content)) || footers.length > 1 ||
          (footers.length && !subtotalLine.test(body.at(-1)!))) return null;
      const subtotal = footers[0] ?? (headings.length === 1 ? part.schemeMaxMarks : null);
      if (subtotal == null || !Number.isSafeInteger(subtotal) || subtotal <= 0 ||
          (expected.maxMarks !== null && subtotal !== expected.maxMarks) ||
          (!footers.length && expected.maxMarks === null && !anomaly)) return null;
      rows.push({ label: heading.label, subtotal, explicit: footers.length === 1, body: content });
    }
    if (part.schemeMaxMarks !== null && part.schemeMaxMarks !== total &&
        !(headings.length === 1 && rows.at(-1)!.subtotal === part.schemeMaxMarks)) return null;
    repairedBoundary ||= anomaly;
  }
  const last = fragments.at(-1)!;
  if (last.page.openUnitAtPageEnd === last.part.unitId || rows.length !== scope.children.length ||
      rows.filter(r => !r.explicit).length > 1 || rows.reduce((sum, r) => sum + r.subtotal, 0) !== total) return null;
  return total;
}

function stitchScheme(unit: GradableUnit, fragments: Fragment[], pages: readonly PageAnalysis[], rootTotals: readonly number[]) {
  const scopedTotal = scopedSchemeTotal(unit, fragments, pages, rootTotals);
  const linked: Fragment[] = [];
  let length = 0;
  for (const fragment of fragments) {
    const nextLength = length + (linked.length ? 1 : 0) + (fragment.part.schemeText?.length ?? 0);
    if (nextLength > 128000 || (linked.length && scopedTotal === null && !connected(linked.at(-1)!, fragment, pages))) break;
    linked.push(fragment);
    length = nextLength;
  }
  const schemeText = linked.map(f => f.part.schemeText ?? "").join("\n");
  const maxima = new Set(scopedTotal === null ? [...fragments.flatMap(f => f.part.schemeMaxMarks === null ? [] : [f.part.schemeMaxMarks]), ...rootTotals] : [scopedTotal]);
  const schemeMaximum = maxima.size === 1 ? [...maxima][0]! : null;
  const completeness = (scopedTotal !== null || closedFragments(fragments, pages)) && linked.length === fragments.length &&
    linked.every(f => !!f.part.schemeText?.trim() && !/\[UNREADABLE\]/iu.test(f.part.schemeText)) &&
    schemeText.length <= 128000 ? "complete" : "incomplete";
  if (maxima.size > 1) unit.schemeMaximumConflict = true;
  unit.rubric = { contractVersion: 3, unitId: unit.unitId, schemeText,
    fragments: linked.map(({page,part}) => ({pageKey:page.pageKey,pageNumber:page.pageNumber,partIndex:page.units.indexOf(part)})),
    completeness,
    marks: { status: "unknown", maximum: null, source: "unknown", questionMaximum: null,
      schemeMaximum, childrenMaximum: null } };
  if (linked.length && linked.every(({part}) => part.box !== null && part.box !== undefined))
    unit.schemeRegions = linked.map(({page,part}) => ({pageNumber: page.pageNumber, box: part.box!}));
  if (completeness === "incomplete") unit.driftFlags.push("scheme_incomplete");
}

/** All inputs belong to one run. Never change a page when projecting a schema edit or retry. */
export function deriveAnalysis(
  runId: string,
  selected: Record<PaperSlot, readonly string[]>,
  pages: readonly PageAnalysis[],
  finalized = true,
  removedUnitIds: readonly string[] = [],
  repairs: Readonly<Record<string, QuestionRepairRecord>> = {},
) {
  const committed = pages
    .filter((p) => p.runId === runId && p.status === "committed" && selected[p.slot].includes(p.pageKey))
    .sort((a, b) => (a.slot === b.slot ? a.pageNumber - b.pageNumber : a.slot === "question" ? -1 : 1));
  const covered = new Set(committed.map((p) => p.pageKey));
  const missingPageKeys = [...selected.question, ...selected.scheme].filter((k) => !covered.has(k));
  const complete = finalized && selected.question.length > 0 && selected.scheme.length > 0 && !missingPageKeys.length;
  // A locally proven white slot supplies coverage, but no extracted evidence from which
  // to judge the paper pair. Preserve ordinary model-read empty-page behavior.
  const canJudgePair = complete && (["question", "scheme"] as const).every(slot =>
    committed.some(p => p.slot === slot && p.producer !== "local_blank"));
  const sections = sectionContext(committed, selected.question);
  const occurrence = new Map<string,string>();
  const collided = new Set<string>();
  const groups = new Map<string, { unit: GradableUnit; tags: Partial<Record<PaperSlot, string>>; question: Fragment[]; scheme: Fragment[] }>();
  const parentTotalMarks: Record<string, number> = {};
  const parentMaximumConflicts: Record<string, { printed: number[]; childrenMaximum: number | null }> = {};
  const parentObservations = new Map<string, Set<number>>();
  for (const p of committed) if (p.slot === "scheme") for (const total of p.parentTotals ?? []) {
    const set = parentObservations.get(total.unitId) ?? new Set<number>();
    set.add(total.marks);
    parentObservations.set(total.unitId, set);
  }
  const families = new Set(committed.flatMap(p => p.units.flatMap(u => u.unitId.includes("(") ? [u.unitId.split("(")[0]!] : [])));
  for (const p of committed)
    for (const [partIndex, part] of p.units.entries()) {
      if (p.slot === "question" && part.identityEvidence === "new_occurrence") {
        collided.add(part.unitId);
        occurrence.set(part.unitId, part.unitId + "@" + p.pageNumber + "." + (partIndex+1));
      }
      const address = (p.slot === "question" && occurrence.get(part.unitId)) || part.unitId;
      const group = groups.get(address) ?? {
        unit: { ...emptyUnit(address), runId },
        tags: {} as Partial<Record<PaperSlot, string>>,
        question: [], scheme: [],
      };
      groups.set(address, group);
      const { unit, tags } = group;
      group[p.slot].push({ page: p, part });
      const section = p.slot === "question" ? sections.get(p.pageKey) : undefined;
      if (!tags[p.slot] || tags[p.slot] === "unspecified") tags[p.slot] = section?.tag ?? printedSectionTag(p.sectionHeading);
      if (section?.uncertain && !unit.driftFlags.includes("section_uncertain")) unit.driftFlags.push("section_uncertain");
      if (p.slot === "question") {
        if ((part.identityEvidence === "roman_collision" || repeatedChildTasks(part)) && !unit.driftFlags.includes("identity_collision")) unit.driftFlags.push("identity_collision");
        if (part.identityEvidence === "roman_collision" || repeatedChildTasks(part)) {
          // Preserve both printed allocations in the review projection. The normal
          // scoped resolver intentionally cannot map two tasks to one Roman cap.
          const children = part.questionScope?.children ?? [];
          for (const [index, child] of children.entries()) if (children.some((other,j) => j !== index && child.label === other.label))
            (unit.childCollisions ??= []).push({ pageKey: p.pageKey, partIndex, childIndex: index, ...child });
        }
        if (part.provisionalFamily && !unit.driftFlags.includes("family_uncertain")) unit.driftFlags.push("family_uncertain");
        if (part.questionText) unit.questionText += (unit.questionText ? "\n" : "") + part.questionText;
        if ((part.isContinuation || part.identityEvidence === "roman_fragment" || part.identityEvidence === "roman_collision") && part.questionMarks !== null) {
          // The page task extracts only newly printed allocations on this fragment.
          unit.questionMarks = (unit.questionMarks ?? 0) + part.questionMarks;
        } else {
          unit.questionMarks ??= part.questionMarks;
        }
        const overlay = taskOverlayBox(p, part);
        if (overlay) {
          unit.box ??= overlay;
          unit.fragments.push({ pageKey: p.pageKey, box: overlay,
            ...(address !== part.unitId || p.units.filter(u => u.unitId === part.unitId).length > 1 ? { partIndex } : {}) });
        }
      } else {
        (unit.schemePages ??= []).push(p.pageNumber);
      }
    }
  // Context is not an answer. Do not hide an unmarked question solely because it has
  // children: every root fragment must have positive stimulus evidence and no score.
  for (const [root, stem] of groups) {
    if (!/^\d+$/.test(root) || !stem.question.length || !stem.question.every(({page,part}) =>
      (part.stimulusOnly || figureOnlyRoot({ page, part })) && part.questionMarks === null && part.questionScope?.parentMaxMarks == null &&
      !part.questionScope?.children.length)) continue;
    const children = [...groups.values()].filter(g => g.question.length && g.unit.unitId.startsWith(root+"("));
    const confirmedChildren = children.some(g => g.question.some(({part}) => part.questionMarks !== null || part.questionScope?.parentMaxMarks != null ||
      part.questionScope?.children.some(c => c.maxMarks !== null)) || g.scheme.length);
    if (!confirmedChildren && !(stem.scheme.length && stem.question.every(({part}) => part.stimulusOnly))) continue;
    for (const child of confirmedChildren ? children : []) {
      child.unit.stimulusSources = stem.question.map(({page,part}) => ({ pageKey: page.pageKey, partIndex: page.units.indexOf(part), ...(part.box ? {box: part.box} : {}) }));
      child.unit.questionText = stem.unit.questionText + "\n" + child.unit.questionText;
    }
    if (stem.scheme.length) {
      // Positive stimulus evidence is not a question counterpart. Keep the
      // scheme as the existing scheme-only review projection, with no task box.
      stem.question = [];
      delete stem.tags.question;
      stem.unit = { ...emptyUnit(root), runId, schemePages: stem.unit.schemePages };
    } else groups.delete(root);
  }
  // Filter after identity stitching and stimulus linkage: removing an occurrence
  // must not renumber the other occurrences or discard shared diagram evidence.
  const removed = new Set(removedUnitIds);
  const sourceUnits = Array.from(groups.values(), ({ unit, tags, question, scheme }) => {
    const label = question[0]?.part.unitId;
    if (label && collided.has(label)) {
      unit.printedUnitId = label;
      if (!unit.driftFlags.includes("identity_collision")) unit.driftFlags.push("identity_collision");
    }
    const scope = mergeQuestionScope(question, committed.filter(p => p.slot === "question"));
    if (scope) unit.questionScope = scope;
    unit.questionClosed = closedFragments(question, committed, true);
    const stimulus = (unit.stimulusSources ?? []).map(({pageKey,partIndex}) => committed.find(p => p.pageKey === pageKey)?.units[partIndex]);
    const linkedFigureParts = question.flatMap(({page,part}) => page.units.filter(other => other !== part &&
      other.figureRefs.some(id => part.figureRefs.includes(id) && page.figures.some(f => f.id === id && f.sharedAcrossUnits) &&
        other.questionText?.includes(`<figure id="${id}"`))));
    const questionFlag = question.length ? visualRequirement([...question.map(f => f.part.requiresVisualGrading),
      ...stimulus.map(part => part?.requiresVisualGrading), ...linkedFigureParts.map(part => part.requiresVisualGrading)]) : undefined;
    if (questionFlag !== undefined) unit.questionRequiresVisualGrading = questionFlag;
    const schemeFlag = visualRequirement(scheme.map(f => f.part.requiresVisualGrading));
    const visual = visualRequirement([questionFlag, schemeFlag]);
    if (visual !== undefined) unit.requiresVisualGrading = visual;
    if (scheme.length) stitchScheme(unit, scheme, committed,
      families.has(unit.unitId) ? [] : [...(parentObservations.get(unit.unitId) ?? [])]);
    const resolved = resolveMarks(unit);
    Object.assign(unit, resolved);
    unit.sectionTag = tags.question ?? tags.scheme ?? "unspecified";
    if (canJudgePair) {
      if (!tags.question) unit.driftFlags.push("scheme_only");
      else if (!tags.scheme) unit.driftFlags.push("question_only");
      else {
        if (tags.question !== "unspecified" && tags.scheme !== "unspecified") {
          // A missing printed total on one side can be compatible, but cannot
          // hide contradictory explicit headings on the unit's other fragments.
          const observed = [...new Set([tags.question, tags.scheme,
            ...question.map(({page}) => sections.get(page.pageKey)?.tag ?? printedSectionTag(page.sectionHeading)),
            ...scheme.map(({page}) => printedSectionTag(page.sectionHeading)),
          ].filter(tag => tag !== "unspecified"))];
          if (conflictingPrintedSectionTotals(observed) || tags.question !== tags.scheme &&
              !observed.every((a,i) => observed.slice(i+1).every(b => compatiblePrintedSectionTags(a,b))))
            unit.driftFlags.push("section_mismatch");
        }
      }
    }
    if (finalized && unit.marks?.status === "conflict" && question.length && scheme.length) unit.driftFlags.push("mark_mismatch");
    return unit;
  });
  const activeRepairs = Object.values(repairs).flatMap(r => r.correction ? [r.correction] : []);
  const label = (u: GradableUnit) => u.printedUnitId ?? u.unitId.split("@")[0]!;
  const units = sourceUnits.filter(unit => !removed.has(unit.unitId) && !activeRepairs.some(r =>
    r.originalUnitId === unit.unitId || r.unitId === unit.unitId || r.content.printedUnitId === label(unit)));
  for (const unit of units) if (repairs[unit.unitId]) unit.questionRepairRevision = repairs[unit.unitId]!.revision;
  for (const repair of activeRepairs) {
    if (removed.has(repair.unitId)) continue;
    const { content, regions, stimulusRegions } = repair;
    const id = content.printedUnitId;
    const original = sourceUnits.find(u => u.unitId === repair.originalUnitId);
    const schemeParts = groups.get(id)?.scheme ?? [];
    const first = regions[0]!;
    const pageKey = pageKeyFor("question", first.pageNumber);
    const section = sections.get(pageKey)?.tag ?? original?.sectionTag ?? "unspecified";
    const unit: GradableUnit = {
      ...emptyUnit(repair.unitId), runId, printedUnitId: id, sectionTag: section,
      questionText: content.questionText, questionMarks: content.questionMarks, questionClosed: true,
      box: first.box, fragments: regions.map(r => ({pageKey: pageKeyFor("question", r.pageNumber), box: r.box})),
      manualQuestion: repair, questionRepairRevision: repair.revision,
    };
    if (repair.answerSpaceRegions !== undefined) unit.answerSpaces = repair.answerSpaceRegions.map(r => ({
      pageKey: pageKeyFor("question", r.pageNumber), pageNumber: r.pageNumber, box: r.box,
    }));
    const root = /^(\d+)\([a-z]\)$/.exec(id)?.[1];
    const siblings = root ? sourceUnits.filter(u => label(u).startsWith(root + "(") && u.stimulusSources?.length && !u.driftFlags.includes("identity_collision")) : [];
    const candidate = siblings[0]?.stimulusSources;
    const verified = !stimulusRegions.length && candidate && siblings.every(u => JSON.stringify(u.stimulusSources) === JSON.stringify(candidate)) &&
      candidate.every(s => {
        const p = committed.find(p => p.pageKey === s.pageKey);
        const part = p?.units[s.partIndex];
        return p && part && part.unitId === root && (part.stimulusOnly || figureOnlyRoot({page:p,part})) && !!s.box;
      }) ? candidate : undefined;
    const inherited = verified?.map(s => committed.find(p => p.pageKey === s.pageKey)!.units[s.partIndex]!) ?? [];
    if (verified) {
      unit.stimulusSources = verified;
      const stem = inherited.map(p => p.questionText ?? "").filter(Boolean).join("\n");
      if (stem && !unit.questionText.startsWith(stem)) unit.questionText = stem + "\n" + unit.questionText;
    }
    const qVisual = visualRequirement([repair.requiresVisualGrading, ...inherited.map(p => p.requiresVisualGrading)]);
    if (qVisual !== undefined) unit.questionRequiresVisualGrading = qVisual;
    const visual = visualRequirement([qVisual, visualRequirement(schemeParts.map(f => f.part.requiresVisualGrading))]);
    if (visual !== undefined) unit.requiresVisualGrading = visual;
    if (schemeParts.length) {
      unit.schemePages = schemeParts.map(f => f.page.pageNumber);
      stitchScheme(unit, schemeParts, committed, families.has(id) ? [] : [...(parentObservations.get(id) ?? [])]);
      const schemeSection = groups.get(id)?.tags.scheme ?? "unspecified";
      if (!compatiblePrintedSectionTags(section, schemeSection) && section !== "unspecified" && schemeSection !== "unspecified") unit.driftFlags.push("section_mismatch");
    } else if (canJudgePair) unit.driftFlags.push("question_only");
    Object.assign(unit, resolveMarks(unit));
    if (unit.marks?.status === "conflict") unit.driftFlags.push("mark_mismatch");
    units.push(unit);
  }
  if (activeRepairs.length) units.sort((a,b) => {
    const x = a.fragments[0], y = b.fragments[0];
    return (x ? Number(x.pageKey.slice(2)) : Infinity) - (y ? Number(y.pageKey.slice(2)) : Infinity) ||
      (x?.box[1] ?? 0) - (y?.box[1] ?? 0) || (x?.box[0] ?? 0) - (y?.box[0] ?? 0) || label(a).localeCompare(label(b), undefined, {numeric:true});
  });
  // Removal hides a unit, but does not erase the printed allocation evidence.
  const parentUnits = activeRepairs.length ? [...units, ...sourceUnits.filter(u => removed.has(u.unitId) && !activeRepairs.some(r => r.originalUnitId === u.unitId || r.unitId === u.unitId || r.content.printedUnitId === label(u)))] : sourceUnits;
  for (const [root, values] of parentObservations) {
    if (!families.has(root)) continue;
    const descendants = parentUnits.filter(u => label(u).startsWith(root + "(") && u.questionClosed);
    const childrenMaximum = complete && descendants.length > 0 &&
      descendants.every(u => u.marks?.status === "resolved") &&
      descendants.length === parentUnits.filter(u => label(u).startsWith(root + "(")).length
      ? descendants.reduce((sum, u) => sum + u.marks!.maximum!, 0) : null;
    const printed = [...values];
    if (printed.length !== 1 || (childrenMaximum !== null && printed[0] !== childrenMaximum))
      parentMaximumConflicts[root] = { printed, childrenMaximum };
    else parentTotalMarks[root] = printed[0]!;
  }
  const reasons = [...new Set(units.flatMap((u) => u.driftFlags))];
  if (Object.keys(parentMaximumConflicts).length && !reasons.includes("mark_mismatch")) reasons.push("mark_mismatch");
  const pairing: PairingResult = {
    status: !canJudgePair ? "unknown" : reasons.length ? "suspicious" : "paired",
    reasons,
    coverage: complete ? "complete" : covered.size ? "partial" : "none",
    missingPageKeys,
  };
  return { units, pairing, parentTotalMarks, parentMaximumConflicts };
}
