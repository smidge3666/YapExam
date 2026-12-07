import type { PageAnalysis, PageUnit, PaperSlot } from "@shared/analysis.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { PairingResult } from "@shared/pairing.js";
import { sectionContext } from "./section-context.js";
import { repeatedChildTasks } from "./question-identity.js";
import { rubricIssue, soleAnyOnePool } from "./rubric-capacity.js";
import { resolveLabelledCount } from "./labelled-count.js";
import { isChildLabel } from "./page-validation.js";

type Fragment = { page: PageAnalysis; part: PageUnit };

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
      if (!page || page.sectionHeading !== first.page.sectionHeading) break;
      if (page.sectionInstruction) { instructions.push(page.sectionInstruction); break; }
      if (page.sectionInstruction === null) break;
    }
  }
  const requirement = scoped.some(s => s.requirement === "optional") ? "optional"
    : scoped.every(s => s.requirement === "required") && instructions.length ? "required" : "unclear";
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
  return {
    parentMaxMarks: parent.size === 1 ? [...parent][0]! : null,
    children: [...children].map(([label, values]) => ({ label, maxMarks: values.size === 1 ? [...values][0]! : null })),
    requirement, instruction: instructions.length ? instructions.join("\n") : null, complete,
    ...(conflictingChildren.length ? { conflictingChildren } : {}),
  };
}

/** Selection rules and their printed instructions are a single piece of evidence.
 * Legacy runs keep their existing projection; scoped continuations must be connected. */
function mergeScopedScheme(unit: GradableUnit, fragments: Fragment[], pages: readonly PageAnalysis[]) {
  if (!unit.questionScope && !fragments.some(f => f.part.criteria.some(c => c.scope !== undefined))) return;
  // Generated numeric row IDs are page-local. Only repair when distinct scoped
  // rows on connected pages prove a collision. A printed point code may also
  // restart across Roman tasks, but never rewrite a selection's family labels.
  if (fragments.length > 1 && !unit.markGroups?.length && !fragments[0]!.part.isContinuation &&
      fragments.slice(1).every((f, i) => connected(fragments[i]!, f, pages))) {
    const ids = new Set(unit.criteria.map(c => c.id));
    for (const id of ids) {
      if (!/^\d+$/u.test(id) && !(/^[a-z]\d+$/iu.test(id) && fragments.every(f =>
        f.part.scoringRule === "sum_all" && f.part.selectionInstruction === null))) continue;
      const rows = unit.criteria.filter(c => c.id === id);
      if (rows.length < 2 || rows.length !== fragments.filter(f => f.part.criteria.some(c => c.id === id)).length ||
          rows.some(c => !c.scope || !isChildLabel(c.scope) || ids.has(`${c.scope}:${id}`)) ||
          new Set(rows.map(c => c.scope)).size !== rows.length) continue;
      unit.criteria = unit.criteria.map(c => c.id === id ? { ...c, id: `${c.scope}:${id}` } : c);
    }
  }
  const explicit = new Set(fragments.flatMap(({ part }) => [part.schemeMaxMarks,
    ...(!part.unitId.includes("(") ? [part.trailingParentTotal] : [])].filter((v): v is number => v !== null)));
  if (explicit.size > 1) unit.schemeMaximumConflict = true;
  const withInstruction = fragments.filter(f => f.part.selectionInstruction !== null);
  if (withInstruction.length) {
    const first = withInstruction[0]!;
    const linked = !fragments[0]!.part.isContinuation && fragments.slice(1).every((f, i) => connected(fragments[i]!, f, pages));
    const instructions = [...new Set(withInstruction.map(f => f.part.selectionInstruction!))];
    const instruction = instructions.join("\n");
    const compatible = withInstruction.every(f => f.part.scoringRule === first.part.scoringRule) &&
      (instructions.length === 1 || first.part.scoringRule === "any_k_of_n" && !!resolveLabelledCount(instruction, unit.criteria)) && fragments.every(f =>
      f.part.scoringRule === "unknown" || f.part.scoringRule === first.part.scoringRule ||
      (f.part.scoringRule === "sum_all" && f.part.selectionInstruction === null));
    unit.scoringRule = linked && compatible ? first.part.scoringRule : "unknown";
    unit.selectionInstruction = instruction;
  }
  // Infer a continuation row's child only from an adjacent open unit and a unique
  // numbered family explicitly restricted by the printed instruction. Never use row order alone.
  if (unit.scoringRule !== "any_k_of_n" || !unit.selectionInstruction) return;
  const selection = resolveLabelledCount(unit.selectionInstruction, unit.criteria);
  if (!selection) return;
  const ids = new Set(selection.criterionIds);
  const belongs = (id: string) => ids.has(id);
  const rows = unit.criteria.filter(c => belongs(c.id));
  const scopes = new Set(rows.flatMap(c => c.scope == null ? [] : [c.scope]));
  if (scopes.size !== 1 || scopes.has("parent") || new Set(rows.map(c => c.id.toUpperCase())).size !== rows.length) return;
  const child = [...scopes][0]!;
  const repaired = new Set<string>();
  for (let i = 1; i < fragments.length; i++) {
    const before = fragments[i - 1]!, after = fragments[i]!;
    if (!connected(before, after, pages) || !before.part.criteria.some(c => belongs(c.id) && (c.scope === child || repaired.has(c.id)))) continue;
    for (const c of after.part.criteria) if (belongs(c.id) && c.scope === null) repaired.add(c.id);
  }
  unit.criteria = unit.criteria.map(c => repaired.has(c.id) ? { ...c, scope: child } : c);
}

/** All inputs belong to one run. Never change a page when projecting a schema edit or retry. */
export function deriveAnalysis(
  runId: string,
  selected: Record<PaperSlot, readonly string[]>,
  pages: readonly PageAnalysis[],
  finalized = true,
  removedUnitIds: readonly string[] = [],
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
  const families = new Set(
    committed.flatMap((p) =>
      p.units.flatMap((u) => (u.unitId.includes("(") ? [u.unitId.split("(")[0]!] : [])),
    ),
  );
  for (const p of committed)
    for (const [partIndex, part] of p.units.entries()) {
      // A separate family-summary row is evidence, not a scheme-only graded question.
      if (
        p.slot === "scheme" &&
        part.trailingParentTotal !== null &&
        families.has(part.unitId) &&
        part.criteria.length === 0 && !part.markGroups?.length &&
        part.schemeMaxMarks === null
      ) {
        parentTotalMarks[part.unitId] = part.trailingParentTotal;
        continue;
      }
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
      if (!tags[p.slot] || tags[p.slot] === "unspecified") tags[p.slot] = section?.tag ?? p.sectionTag;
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
        unit.schemeMaxMarks ??= part.schemeMaxMarks;
        if (part.trailingParentTotal !== null) {
          const root = part.unitId.split("(")[0]!;
          if (root === part.unitId) unit.schemeMaxMarks ??= part.trailingParentTotal;
          else parentTotalMarks[root] = part.trailingParentTotal;
        }
        if (unit.scoringRule === "unknown") unit.scoringRule = part.scoringRule;
        unit.selectionInstruction ??= part.selectionInstruction;
        if (part.continuedCriterionText) {
          const prior = group.scheme.at(-2), row = unit.criteria.at(-1);
          const printedIds = Array.from(part.continuedCriterionText.matchAll(/(?:^|\n)\s*([A-Z]\d+)\s*:/gu), match => match[1]!);
          const target = part.continuedCriterionId ?? printedIds[0];
          if (prior && row && prior.part.criteria.at(-1)?.id === row.id && !prior.part.markGroups?.length &&
            (!target || target === row.id) && printedIds.every(id => id === row.id) && connected(prior, { page: p, part }, committed)) {
            // Copy the row; the original committed page remains verbatim evidence.
            unit.criteria[unit.criteria.length - 1] = { ...row, text: row.text + "\n" + part.continuedCriterionText,
              ...(row.translation ? { translation: row.translation + "\n" + part.continuedCriterionText } : {}) };
          } else {
            // Keep unattached words (including a newly visible P3 label) reviewable.
            (unit.markGroups ??= []).push({ id: p.pageKey, kind: "unresolved", marks: null, scope: null, instruction: null,
              rows: [{ id: target ?? "continuation", text: part.continuedCriterionText, marks: null }] });
            if (!unit.driftFlags.includes("group_unresolved")) unit.driftFlags.push("group_unresolved");
          }
        }
        unit.criteria.push(...part.criteria);
        if (part.markGroups?.length) (unit.markGroups ??= []).push(...part.markGroups);
      }
    }
  // Context is not an answer. Do not hide an unmarked question solely because it has
  // children: every root fragment must have positive stimulus evidence and no score.
  for (const [root, stem] of groups) {
    if (!/^\d+$/.test(root) || stem.scheme.length || !stem.question.length || !stem.question.every(({page,part}) =>
      (part.stimulusOnly || figureOnlyRoot({ page, part })) && part.questionMarks === null && part.questionScope?.parentMaxMarks == null &&
      !part.questionScope?.children.length)) continue;
    const children = [...groups.values()].filter(g => g.question.length && g.unit.unitId.startsWith(root+"("));
    if (!children.some(g => g.question.some(({part}) => part.questionMarks !== null || part.questionScope?.parentMaxMarks != null ||
      part.questionScope?.children.some(c => c.maxMarks !== null)) || g.scheme.length)) continue;
    for (const child of children) {
      child.unit.stimulusSources = stem.question.map(({page,part}) => ({ pageKey: page.pageKey, partIndex: page.units.indexOf(part) }));
      child.unit.questionText = stem.unit.questionText + "\n" + child.unit.questionText;
    }
    groups.delete(root);
  }
  // Filter after identity stitching and stimulus linkage: removing an occurrence
  // must not renumber the other occurrences or discard shared diagram evidence.
  const removed = new Set(removedUnitIds);
  const units = Array.from(groups.values(), ({ unit, tags, question, scheme }) => {
    const label = question[0]?.part.unitId;
    if (label && collided.has(label)) {
      unit.printedUnitId = label;
      if (!unit.driftFlags.includes("identity_collision")) unit.driftFlags.push("identity_collision");
    }
    const scope = mergeQuestionScope(question, committed.filter(p => p.slot === "question"));
    if (scope) unit.questionScope = scope;
    if (scheme.length) mergeScopedScheme(unit, scheme, committed);
    // Group-local instructions cannot override an incompatible unit-wide rule on
    // another fragment. A disconnected fragment is not proof of a complete pool.
    if (unit.markGroups?.length && !unit.driftFlags.includes("group_unresolved") &&
        !(scheme.length === 1 && !scheme[0]!.part.isContinuation && soleAnyOnePool(unit)) &&
        (scheme[0]?.part.isContinuation || scheme.some((f,i) => f.part.scoringRule !== "sum_all" ||
          f.part.selectionInstruction !== null || (i > 0 && !connected(scheme[i-1]!, f, committed))))) {
      unit.driftFlags.push("group_unresolved");
    }
    unit.sectionTag = tags.question ?? tags.scheme ?? "unspecified";
    if (canJudgePair) {
      if (!tags.question) unit.driftFlags.push("scheme_only");
      else if (!tags.scheme) unit.driftFlags.push("question_only");
      else {
        if (
          unit.questionMarks !== null &&
          unit.schemeMaxMarks !== null &&
          unit.questionMarks !== unit.schemeMaxMarks
        )
          unit.driftFlags.push("mark_mismatch");
        if (tags.question !== "unspecified" && tags.scheme !== "unspecified" && tags.question !== tags.scheme)
          unit.driftFlags.push("section_mismatch");
      }
    }
    if (finalized && scheme.length && question.length) {
      const issue = rubricIssue(unit);
      if (issue && !unit.driftFlags.includes(issue)) unit.driftFlags.push(issue);
    }
    return unit;
  }).filter(unit => !removed.has(unit.unitId));
  const reasons = [...new Set(units.flatMap((u) => u.driftFlags))];
  const pairing: PairingResult = {
    status: !canJudgePair ? "unknown" : reasons.length ? "suspicious" : "paired",
    reasons,
    coverage: complete ? "complete" : covered.size ? "partial" : "none",
    missingPageKeys,
  };
  return { units, pairing, parentTotalMarks };
}
