import { createHash, randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ConversationId, Harness, Tx } from "@earendil-works/pi-durable";
import { E } from "@shared/errors.js";
import type { Box, PageAnalysis, PaperSlot, StoredGrade, GradeAttemptState, GradeRow, GradingState } from "@shared/analysis.js";
import type { StoredAnswer } from "@shared/voice.js";
import { availableChoices, choiceAnswerRevision, isDirectChoiceKey, isDirectScheme, isChoice, isUnitKey, type GradableUnit } from "@shared/gradable-unit.js";
import { loadDefinitionHelpers } from "../durable.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type ManifestDoc, type PageDoc } from "../analysis/analysis-docs.js";
import { pageDocKey, pageKeyFor } from "../analysis/run-manifest.js";
import { isFinalAnalysis } from "../analysis/manual-scheme.js";
import { projectCommittedUnits } from "../analysis/structure-projection.js";
import { orderedFigureIds } from "../analysis/figure-links.js";
import { AnalyzePageBatchTask } from "../analysis/page-batch-task.js";
import { AnalyzePageTask } from "../analysis/page-task.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { FormatterTask } from "../voice/formatter-task.js";
import { log } from "../logger.js";
import { assertGradeReview, prepareGrade, prepareGradeEvidence, visualGradeRequired, GradeFault, type GradeCode, type Grader, type PreparedGrading, type DiagramLink, type LinkedDiagram } from "./grader.js";

const { defineDocFamily, defineTask } = await loadDefinitionHelpers();
export type GradeIdentity = { runId: string; unitId: string; answerRevision: number; gradingInputDigest: string };
export type GradeAttempt = GradeIdentity & { epoch: string; attemptId: string };
type AttemptState = GradeAttemptState | "ungraded";
type GradeCell = GradeIdentity & { attempt: GradeAttempt | null; state: AttemptState; code: GradeCode | null; grade: StoredGrade | null; clearGeneration?: number; reviewReason?: string | null };
export const gradeKey = (i: GradeIdentity) => JSON.stringify([i.runId, i.unitId, i.answerRevision, i.gradingInputDigest]);
const identity = (a: GradeIdentity): GradeIdentity => ({ runId: a.runId, unitId: a.unitId, answerRevision: a.answerRevision, gradingInputDigest: a.gradingInputDigest });
export const GradeDoc = defineDocFamily<GradeCell, GradeIdentity>({
  kind: "spm.grading.grade", version: 2, scope: "session", family: true,
  initial: seed => ({ ...seed, attempt: null, state: "admitted", code: null, grade: null }), checkpointWhen: () => true,
});
type ClearAddress = Pick<GradeIdentity, "runId" | "unitId" | "answerRevision">;
const clearKey = (i: ClearAddress) => JSON.stringify([i.runId, i.unitId, i.answerRevision]);
// Legacy grade cells have generation zero. A clear advances the generation for
// the entire answer revision, so restoring an older input digest cannot revive it.
const GradeClearDoc = defineDocFamily<{ generation: number; lastCommittedAt: number }, ClearAddress>({
  kind: "spm.grading.clear", version: 1, scope: "session", family: true,
  initial: () => ({ generation: 0, lastCommittedAt: 0 }), checkpointWhen: () => true,
});
const visibleGrade = (cell: GradeCell | null | undefined, generation: number) =>
  cell?.state === "committed" && (cell.clearGeneration ?? 0) === generation ? cell.grade : null;
type GradeResult = { status: "committed" | "failed" | "uncertain"; code: GradeCode | null };
const sameAttempt = (cell: GradeCell, a: GradeAttempt) => cell.attempt?.attemptId === a.attemptId && cell.attempt.epoch === a.epoch;
const failure = (error: unknown): GradeCode => error instanceof GradeFault ? error.code : E.GRADE_RESPONSE;
function requireGrade(ok: unknown, code: GradeCode = E.GRADE_STALE): asserts ok {
  if (!ok) throw new GradeFault(code);
}
async function settleFailure(tx: Tx, input: GradeAttempt, code: GradeCode, reviewReason?: string): Promise<GradeResult> {
  const cell = await tx.doc(GradeDoc, gradeKey(input), identity(input));
  if (!sameAttempt(cell, input) || cell.grade) return { status: "failed", code: E.GRADE_STALE };
  const uncertain = cell.state === "dispatched" && (code === E.GRADE_INTERRUPTED || code === E.GRADE_TIMEOUT || code === E.GRADE_RESPONSE);
  cell.state = uncertain ? "uncertain" : code === E.GRADE_INTERRUPTED && cell.state === "admitted" ? "admitted" : "failed";
  cell.code = code;
  cell.reviewReason = code === E.GRADE_REVIEW ? reviewReason ?? null : null;
  return { status: uncertain ? "uncertain" : "failed", code };
}
const MISSING_CHOICE_KEY = "No unique, verified answer key for this question.";

type Candidate = { identity: GradeIdentity; links: DiagramLink[]; pageKeys: string[] } &
  ({ plan: PreparedGrading; local?: never } | { local: Omit<StoredGrade, "committedAt">; plan?: never });
type Live = {
  candidate: Candidate;
  controller: AbortController;
  verify(tx: Tx): Promise<void>;
  resolve(signal: AbortSignal): Promise<LinkedDiagram[]>;
  report(phase: string, meta?: Record<string, unknown>): void;
};
export function createGraderTask(live?: (input: GradeAttempt) => Live | undefined) {
  return defineTask<GradeAttempt, { phase: "grade" }, GradeResult>({
    name: "spm.grading.grade", version: 2, initial: () => ({ phase: "grade" }),
    phases: {
      grade: async ({ input }, runtime, context) => {
        const active = live?.(input);
        let result: StoredGrade | undefined;
        let code: GradeCode = E.GRADE_INTERRUPTED;
        let reviewReason: string | undefined;
        if (active && !runtime.signal.aborted) {
          const signal = AbortSignal.any([runtime.signal, active.controller.signal]);
          try {
            const diagrams = await active.resolve(signal);
            signal.throwIfAborted();
            requireGrade(active.candidate.plan);
            const grade = await active.candidate.plan.invoke(diagrams, signal, (phase, meta) => active.report(phase, meta), async () => {
              await runtime.commit(async tx => {
                await active.verify(tx);
                const cell = await tx.doc(GradeDoc, gradeKey(input), identity(input));
                requireGrade(sameAttempt(cell, input) && cell.state === "admitted" && !cell.grade && !signal.aborted);
                cell.state = "dispatched";
                return undefined;
              }, context);
              signal.throwIfAborted();
              active.report("dispatch");
            });
            signal.throwIfAborted();
            result = { ...grade, committedAt: Date.now() };
          } catch (error) {
            code = signal.aborted ? E.GRADE_INTERRUPTED : failure(error);
            if (code === E.GRADE_REVIEW && error instanceof GradeFault) reviewReason = error.reviewReason;
          }
        }
        if (runtime.signal.aborted) return;
        await runtime.commit(async tx => {
          if (result && active) {
            try {
              await active.verify(tx);
              const cell = await tx.doc(GradeDoc, gradeKey(input), identity(input));
              requireGrade(sameAttempt(cell, input) && cell.state === "dispatched" && !cell.grade && !active.controller.signal.aborted);
              requireGrade(result.gradingInputDigest === input.gradingInputDigest);
              const marker = await tx.doc(GradeClearDoc, clearKey(input), input);
              requireGrade((cell.clearGeneration ?? 0) === marker.generation);
              // Keep the IPC's commit-time guard distinct even for an immediate
              // regrade or a wall clock that has moved backward.
              const committedAt = Math.max(Date.now(), marker.lastCommittedAt + 1);
              marker.lastCommittedAt = committedAt;
              cell.grade = { ...result, committedAt };
              cell.state = "committed";
              cell.code = null;
              cell.reviewReason = null;
              return { status: "terminal", outcome: { status: "completed", result: { status: "committed", code: null } } };
            } catch (error) { code = failure(error); }
          }
          return { status: "terminal", outcome: { status: "completed", result: await settleFailure(tx, input, code, reviewReason) } };
        }, context);
      },
    },
    abort: ({ input }, runtime, context) => runtime.commit(async tx => {
      await settleFailure(tx, input, E.GRADE_INTERRUPTED);
      return { status: "terminal", outcome: { status: "aborted" } };
    }, context),
  });
}
export const GraderTask = createGraderTask();
export type GradeHost = { grader: Grader; schemaId(subjectId: string): Promise<string | null> };
type Job = { runId: string; retryUnitId?: string; expectedAnswerRevision?: number; choiceOnly: boolean; explicitRetry: boolean; controller: AbortController; stopped: boolean; done: Promise<GradingState> };
type Paper = { manifest: ManifestDoc; pages: PageAnalysis[]; units: GradableUnit[]; schemaId: string | null; loaded: Awaited<ReturnType<Grader["load"]>> | null; schemaCurrent: boolean };

/** A stopped slot is closed for a family only when its entire selection is
 * committed, or a later independently printed root closes it in a contiguous
 * committed prefix. A sibling, a continuation or a page boundary alone is
 * insufficient: another selected page can still add text, marks or criteria. */
function closedSlot(paper: Paper, unit: GradableUnit, slot: PaperSlot): boolean {
  const root = (id: string) => id.split("(")[0]!;
  const target = root(unit.printedUnitId ?? unit.unitId);
  const prefix = slot === "question" ? "q:" : "s:";
  const keys = paper.manifest.pageKeys.filter(k => k.startsWith(prefix))
    .sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  const byKey = new Map(paper.pages.filter(p => p.slot === slot).map(p => [p.pageKey, p]));
  const sources = slot === "question"
    ? [...unit.fragments, ...(unit.stimulusSources ?? [])].map(f => f.pageKey)
    : (unit.schemePages ?? []).map(n => prefix + String(n).padStart(2, "0"));
  if (!/^\d+$/.test(target) || !sources.length || !sources.every(k => byKey.has(k) && keys.includes(k))) return false;
  if (keys.every(k => byKey.has(k))) return true;

  // Include all observed family evidence, including sibling rows, shared stems
  // and parent totals, even when it is not part of this particular answer box.
  let lastFamilyPage = -1;
  let lastFamilyPart = -1;
  let previousPage = 0;
  for (const [i, key] of keys.entries()) {
    const page = byKey.get(key);
    if (!page) continue;
    if (sources.includes(key)) lastFamilyPage = i;
    for (const [j, part] of page.units.entries()) {
      if (root(part.unitId) === target) {
        lastFamilyPage = i;
        lastFamilyPart = j;
      }
    }
    if (page.openUnitAtPageEnd && root(page.openUnitAtPageEnd) === target) {
      lastFamilyPage = i;
      lastFamilyPart = page.units.length;
    }
  }
  let started = false;
  for (const [i, key] of keys.entries()) {
    const page = byKey.get(key);
    if (!page || (i > 0 && page.pageNumber !== previousPage + 1)) return false;
    previousPage = page.pageNumber;
    for (const [j, part] of page.units.entries()) {
      const family = root(part.unitId);
      if (family === target && !part.isContinuation && !part.provisionalFamily) started = true;
      if (started && (i > lastFamilyPage || i === lastFamilyPage && j > lastFamilyPart) &&
          /^\d+$/.test(family) && family !== target && !part.isContinuation && !part.provisionalFamily) return true;
    }
  }
  return false;
}

function confirmedForGrading(paper: Paper, unit: GradableUnit): boolean {
  if (paper.manifest.extractionVersion === 4) return isFinalAnalysis(paper.manifest) &&
    (paper.manifest.structure?.state === "ready" || paper.manifest.structure?.state === "review") &&
    !!unit.structureRevision && !!paper.manifest.structure.inputDigest;
  return isFinalAnalysis(paper.manifest) || (paper.manifest.status === "stopped" &&
    closedSlot(paper, unit, "question") && (!!unit.manualScheme || closedSlot(paper, unit, "scheme")));
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Resolve page-local figure IDs from committed question evidence, in projected text order. */
export function linksFor(unit: GradableUnit, pages: readonly PageAnalysis[]): DiagramLink[] {
  if (isStructured(unit)) return structuredQuestionLinks(unit, pages).figures;
  const links: DiagramLink[] = [];
  const seen = new Set<string>();
  const sources = [
    ...(!unit.manualQuestion?.stimulusRegions.length ? unit.stimulusSources ?? [] : []).map(s => ({ ...s, expected: (unit.printedUnitId ?? unit.unitId).split("(")[0]! })),
    ...(!unit.manualQuestion ? unit.fragments : []).map(f => ({ ...f, expected: unit.printedUnitId ?? unit.unitId })),
  ];
  for (const { pageKey, partIndex, expected } of sources) {
    const page = pages.find(p => p.pageKey === pageKey && p.slot === "question" && p.runId === unit.runId && p.status === "committed");
    const part = partIndex === undefined ? page?.units.find(p => p.unitId === expected) : page?.units[partIndex];
    requireGrade(page && part?.unitId === expected, E.GRADE_IMAGE);
    // A continuation can contribute an answer box or allocation without new text.
    // Only permit missing text when that continuation references no figures.
    requireGrade(part.questionText || (part.isContinuation && part.figureRefs.length === 0), E.GRADE_IMAGE);
    const figures = new Map(page.figures.map(f => [f.id, f]));
    const refs = orderedFigureIds(part.questionText ?? "", part.figureRefs, figures);
    requireGrade(refs && figures.size === page.figures.length, E.GRADE_IMAGE);
    for (const id of refs) {
      const key = JSON.stringify([pageKey,id]);
      if (!seen.has(key)) links.push({ figureId: id, pageKey, box: figures.get(id)!.box });
      seen.add(key);
    }
  }
  return links;
}

const regionValid = (b: Box | null | undefined): b is Box => Array.isArray(b) && b.length === 4 &&
  b.every(x => typeof x === "number" && Number.isFinite(x)) && b[0] >= 0 && b[1] >= 0 &&
  b[2] > 0 && b[3] > 0 && b[0] + b[2] <= 1 && b[1] + b[3] <= 1;
const contains = (outer: Box, inner: Box) => outer[0] <= inner[0] && outer[1] <= inner[1] &&
  outer[0] + outer[2] >= inner[0] + inner[2] && outer[1] + outer[3] >= inner[1] + inner[3];

const isStructured = (unit: GradableUnit) => unit.rubric?.contractVersion === 4 || unit.structureRevision !== undefined;
type StructuredRef = { pageKey?: string; pageNumber?: number; partIndex?: number; fragmentId?: string; box?: Box };
function observedSource(unit: GradableUnit, pages: readonly PageAnalysis[], slot: PaperSlot, ref: StructuredRef) {
  const page = pages.find(p => p.pageKey === ref.pageKey && p.slot === slot &&
    p.runId === unit.runId && p.status === "committed") as PageDoc | undefined;
  requireGrade(page && page.extractionVersion === 4 && page.observation?.version === 4 &&
    page.pageKey === pageKeyFor(slot, page.pageNumber) &&
    (ref.pageNumber === undefined || ref.pageNumber === page.pageNumber) &&
    Number.isSafeInteger(ref.partIndex) && ref.partIndex! >= 0 && !!ref.fragmentId, E.GRADE_IMAGE);
  const fragment = page.observation.fragments[ref.partIndex!];
  requireGrade(fragment && fragment.fragmentId === ref.fragmentId && regionValid(fragment.box) &&
    (ref.box === undefined || JSON.stringify(ref.box) === JSON.stringify(fragment.box)), E.GRADE_IMAGE);
  return { page, fragment, index: ref.partIndex! };
}
type ObservedSource = ReturnType<typeof observedSource>;
const physicalOrder = (a: ObservedSource, b: ObservedSource) => a.page.pageNumber - b.page.pageNumber || a.index - b.index;
function observedFigures(sources: readonly ObservedSource[], slot: PaperSlot): DiagramLink[] {
  const figures = new Map<string, DiagramLink>();
  for (const { page, fragment } of sources) {
    const byId = new Map(page.observation!.figures.map(f => [f.id, f]));
    requireGrade(byId.size === page.observation!.figures.length, E.GRADE_IMAGE);
    for (const id of fragment.figureRefs) {
      const figure = byId.get(id);
      requireGrade(figure && regionValid(figure.box), E.GRADE_IMAGE);
      figures.set(JSON.stringify([page.pageKey, id]), { pageKey: page.pageKey, figureId: id, box: figure.box, evidenceKind: slot });
    }
  }
  return [...figures.values()];
}
function structuredQuestionLinks(unit: GradableUnit, pages: readonly PageAnalysis[]) {
  const source = (ref: StructuredRef) => {
    requireGrade(regionValid(ref.box), E.GRADE_IMAGE);
    return observedSource(unit, pages, "question", ref);
  };
  const manual = unit.manualQuestion;
  const tasks = manual ? [] : unit.fragments.map(source);
  const stimuli = manual?.stimulusRegions.length ? [] : (unit.stimulusSources ?? []).map(source);
  const duplicates = unit.duplicateSources ?? [];
  const aliases = new Set(duplicates.filter(d => d.slot === "question").map(d => d.fragmentId));
  const canonicalIds = new Set([...tasks, ...stimuli].map(s => s.fragment.fragmentId).filter(id => !aliases.has(id)));
  for (const d of duplicates.filter(d => d.slot === "question")) {
    source(d);
    requireGrade(canonicalIds.has(d.canonicalFragmentId) && (!tasks.some(t => t.fragment.fragmentId === d.fragmentId) ||
      d.reason === "bilingual_alias"), E.GRADE_IMAGE);
  }
  const context = [...tasks, ...stimuli].sort(physicalOrder);
  requireGrade(new Set(context.map(s => s.fragment.fragmentId)).size === context.length, E.GRADE_IMAGE);
  const text = context.filter(s => !aliases.has(s.fragment.fragmentId)).map(s => s.fragment.markdown).join("\n");
  if (!manual) requireGrade(tasks.length && text === unit.questionText, E.GRADE_IMAGE);
  const question: DiagramLink[] = context.map(({page,fragment}) => ({
    pageKey: page.pageKey, figureId: `source-question-${fragment.fragmentId}`, box: fragment.box, evidenceKind: "question",
  }));
  if (manual) {
    requireGrade(manual.unitId === unit.unitId && manual.regions.length &&
      manual.content.printedUnitId === (unit.printedUnitId ?? unit.unitId) && manual.contextComplete &&
      manual.content.questionText === unit.questionText && manual.regions.length === unit.fragments.length &&
      manual.regions.every((r,i) => unit.fragments[i]!.pageKey === pageKeyFor("question", r.pageNumber) &&
        JSON.stringify(unit.fragments[i]!.box) === JSON.stringify(r.box)), E.GRADE_IMAGE);
    for (const [kind, regions] of [["stimulus", manual.stimulusRegions], ["question", manual.regions]] as const) {
      for (const [i, r] of regions.entries()) {
        requireGrade(Number.isSafeInteger(r.pageNumber) && r.pageNumber > 0 && regionValid(r.box), E.GRADE_IMAGE);
        question.push({ pageKey: pageKeyFor("question", r.pageNumber), figureId: `manual-${kind}-${i}`, box: r.box, evidenceKind: "question" });
      }
    }
  }
  const figureSources = (unit.figureSources ?? []).filter(f => f.slot === "question").map(source);
  const figures = [...figureSources.map(({page,fragment}): DiagramLink => ({
    pageKey: page.pageKey, figureId: `source-figure-${fragment.fragmentId}`, box: fragment.box, evidenceKind: "question",
  })), ...observedFigures([...context, ...figureSources], "question")];
  for (const f of figures) if (!question.some(q => q.pageKey === f.pageKey && contains(q.box!, f.box!))) question.push(f);
  for (const [i, space] of (unit.answerSpaces ?? []).entries()) {
    if (space.fragmentId !== undefined) {
      const {fragment} = source(space);
      requireGrade(fragment.kind === "answer_space" &&
        fragment.requiresVisualGrading === space.requiresVisualGrading, E.GRADE_IMAGE);
    } else {
      requireGrade(regionValid(space.box) && manual?.answerSpaceRegions?.some(r =>
        space.pageKey === pageKeyFor("question", r.pageNumber) &&
        JSON.stringify(space.box) === JSON.stringify(r.box)), E.GRADE_IMAGE);
    }
    // A saved composite can contain ink on the separate answer sheet instead
    // of this region; it cannot prove that a printed grid/table was included.
    if (space.requiresVisualGrading && !question.some(q => q.pageKey === space.pageKey && contains(q.box!, space.box)))
      question.push({pageKey:space.pageKey,figureId:`source-answer-space-${space.fragmentId ?? i}`,box:space.box,evidenceKind:"question"});
  }
  question.sort((a,b) => Number(a.pageKey.slice(2)) - Number(b.pageKey.slice(2)) || a.box![1] - b.box![1] || a.box![0] - b.box![0]);
  return { question, figures };
}

function structuredSchemeLinks(unit: GradableUnit, pages: readonly PageAnalysis[]): DiagramLink[] {
  const regions = unit.schemeRegions;
  requireGrade(regions?.length, E.GRADE_IMAGE);
  const manual = unit.manualScheme;
  const rubric = unit.rubric;
  if (manual) requireGrade(JSON.stringify(regions) === JSON.stringify(manual.regions) && rubric?.schemeText === manual.content.schemeText, E.GRADE_IMAGE);
  else requireGrade(rubric?.contractVersion === 4 && rubric.fragments.length === regions.length, E.GRADE_IMAGE);
  const sources: ObservedSource[] = [];
  const scheme = regions.map((r, i): DiagramLink => {
    requireGrade(Number.isSafeInteger(r.pageNumber) && r.pageNumber > 0 && regionValid(r.box), E.GRADE_IMAGE);
    if (!manual) {
      const ref = rubric!.fragments[i]!;
      requireGrade(r.pageKey === ref.pageKey && r.pageNumber === ref.pageNumber &&
        r.partIndex === ref.partIndex && r.fragmentId === ref.fragmentId, E.GRADE_IMAGE);
      sources.push(observedSource(unit, pages, "scheme", r));
    }
    return { pageKey: pageKeyFor("scheme", r.pageNumber), figureId: `source-scheme-${i}`, box: r.box, evidenceKind: "scheme" };
  });
  if (!manual) {
    requireGrade(sources.every((s,i) => !i || physicalOrder(sources[i-1]!, s) < 0) &&
      sources.map(s => s.fragment.markdown).join("\n") === rubric!.schemeText, E.GRADE_IMAGE);
    for (const duplicate of (unit.duplicateSources ?? []).filter(d => d.slot === "scheme")) {
      requireGrade(regionValid(duplicate.box) && sources.some(s => s.fragment.fragmentId === duplicate.canonicalFragmentId), E.GRADE_IMAGE);
      observedSource(unit, pages, "scheme", duplicate);
    }
    const figureSources = (unit.figureSources ?? []).filter(f => f.slot === "scheme").map(f => {
      requireGrade(regionValid(f.box), E.GRADE_IMAGE);
      return observedSource(unit, pages, "scheme", f);
    });
    const figures = [...figureSources.map(({page,fragment}): DiagramLink => ({
      pageKey: page.pageKey, figureId: `source-figure-${fragment.fragmentId}`, box: fragment.box, evidenceKind: "scheme",
    })), ...observedFigures([...sources, ...figureSources], "scheme")];
    for (const f of figures) if (!scheme.some(s => s.pageKey === f.pageKey && contains(s.box!, f.box!))) scheme.push(f);
  }
  return scheme;
}

/** Original question PDF evidence, with explicit repairs taking precedence over automatic parts. */
export function questionVisualLinks(unit: GradableUnit, pages: readonly PageAnalysis[]): DiagramLink[] {
  if (isStructured(unit)) return structuredQuestionLinks(unit, pages).question;
  const question: DiagramLink[] = [];
  const seen = new Set<string>();
  const append = (link: DiagramLink) => {
    requireGrade(regionValid(link.box), E.GRADE_IMAGE);
    const id = JSON.stringify([link.pageKey, link.box]);
    if (!seen.has(id)) { question.push(link); seen.add(id); }
  };
  const sources = [
    ...(!unit.manualQuestion?.stimulusRegions.length ? unit.stimulusSources ?? [] : []).map(s => ({ ...s, expected: (unit.printedUnitId ?? unit.unitId).split("(")[0]! })),
    ...(!unit.manualQuestion ? unit.fragments : []).map(f => ({ ...f, expected: unit.printedUnitId ?? unit.unitId })),
  ];
  const sourceText: string[] = [];
  for (const ref of sources) {
    const page = pages.find(p => p.pageKey === ref.pageKey && p.slot === "question" && p.runId === unit.runId && p.status === "committed");
    requireGrade(page, E.GRADE_IMAGE);
    const matching = page.units.map((part, index) => ({part, index})).filter(x => x.part.unitId === ref.expected);
    const found = ref.partIndex === undefined ? (matching.length === 1 ? matching[0] : undefined) : matching.find(x => x.index === ref.partIndex);
    requireGrade(found && !found.part.provisionalFamily && regionValid(found.part.box), E.GRADE_IMAGE);
    append({ pageKey: ref.pageKey, figureId: `source-question-${found.index}`, box: found.part.box, evidenceKind: "question" });
    if (found.part.questionText) sourceText.push(found.part.questionText);
  }
  // Every printed text fragment must have a corresponding admitted crop.
  if (unit.manualQuestion) {
    const manual = unit.manualQuestion;
    const stem = sourceText.join("\n");
    const expectedText = stem && !manual.content.questionText.startsWith(stem) ? `${stem}\n${manual.content.questionText}` : manual.content.questionText;
    requireGrade(manual.unitId === unit.unitId && manual.regions.length > 0 &&
      manual.content.printedUnitId === (unit.printedUnitId ?? unit.unitId) &&
      expectedText === unit.questionText, E.GRADE_IMAGE);
    for (const [kind, regions] of [["stimulus", manual.stimulusRegions], ["question", manual.regions]] as const) {
      for (const [i, r] of regions.entries()) {
        requireGrade(Number.isSafeInteger(r.pageNumber) && r.pageNumber > 0, E.GRADE_IMAGE);
        append({pageKey: pageKeyFor("question", r.pageNumber), figureId: `manual-${kind}-${i}`, box: r.box, evidenceKind: "question"});
      }
    }
  } else requireGrade(sourceText.join("\n") === unit.questionText, E.GRADE_IMAGE);
  // Existing validated figure links may point beyond the tight printed prompt.
  // Keep a separate clean crop only when none of the admitted source boxes
  // already encloses the entire figure. Never silently cut a diagram.
  for (const figure of linksFor(unit, pages)) {
    const box = figure.box;
    requireGrade(regionValid(box), E.GRADE_IMAGE);
    if (!question.some(q => q.pageKey === figure.pageKey && q.box && contains(q.box, box)))
      append({ ...figure, figureId: `source-figure-${figure.figureId}`, evidenceKind: "question" });
  }
  question.sort((a,b) => Number(a.pageKey.slice(2))-Number(b.pageKey.slice(2)) || a.box![1]-b.box![1] || a.box![0]-b.box![0]);
  return question;
}

/** Original PDF evidence for one unit. Structured evidence is verified at region
 * level before projecting it to unique physical pages. */
export function linksForVisual(unit: GradableUnit, pages: readonly PageAnalysis[], scope: "grading" | "anki" = "grading"): DiagramLink[] {
  const question = questionVisualLinks(unit, pages);
  // Shared multiple-choice tables must never leave the paper with one question.
  if (scope === "anki" && (unit.choice || !unit.schemeRegions?.length)) return question;
  if (isStructured(unit)) {
    const scheme = isDirectScheme(unit) ? [] : structuredSchemeLinks(unit, pages);
    if (scope === "anki") return [...question, ...scheme];
    const fullPages = (links: readonly DiagramLink[], evidenceKind: PaperSlot): DiagramLink[] =>
      [...new Set(links.map(l => l.pageKey))]
        .sort((a,b) => Number(a.slice(2)) - Number(b.slice(2)))
        .map(pageKey => ({ pageKey, figureId: `source-page-${pageKey}`, box: [0, 0, 1, 1], evidenceKind }));
    return [...fullPages(question, "question"), ...fullPages(scheme, "scheme")];
  }
  const regions = unit.schemeRegions;
  if (isDirectScheme(unit)) return question;
  requireGrade(question.length && regions?.length, E.GRADE_IMAGE);
  const scheme = regions.map((r, index) => {
    requireGrade(Number.isSafeInteger(r.pageNumber) && r.pageNumber > 0 && regionValid(r.box), E.GRADE_IMAGE);
    const pageKey = pageKeyFor("scheme", r.pageNumber);
    // An explicit manual selection may cover an unanalysed physical page; the
    // revision and original scheme PDF are checked by the repair and raster paths.
    if (!unit.manualScheme) {
      const source = unit.rubric?.fragments[index];
      if (unit.rubric?.fragments.length) requireGrade(source && source.pageKey === pageKey && unit.rubric.fragments.length === regions.length, E.GRADE_IMAGE);
      requireGrade(pages.some(p => p.pageKey === pageKey && p.slot === "scheme" &&
        p.runId === unit.runId && p.status === "committed" && p.units.some((part, partIndex) => part.box &&
          (source ? partIndex === source.partIndex : part.unitId === (unit.printedUnitId ?? unit.unitId)) &&
          JSON.stringify(part.box) === JSON.stringify(r.box))), E.GRADE_IMAGE);
    }
    return { pageKey, figureId: `source-scheme-${index}`, box: r.box, evidenceKind: "scheme" as const };
  });
  requireGrade(scheme.every((r,i) => i === 0 || Number(r.pageKey.slice(2)) >= Number(scheme[i-1]!.pageKey.slice(2))), E.GRADE_IMAGE);
  return [...question, ...scheme];
}

/** Page-level Markdown is supplementary context, never a replacement for the
 * verified unit rubric. The grader bounds it against the complete request budget. */
export function paperSchemeContext(runId: string, pages: readonly PageDoc[]): string {
  return pages.filter(p => p.runId === runId && p.slot === "scheme" && p.status === "committed")
    .sort((a,b) => a.pageNumber - b.pageNumber)
    .flatMap(p => {
      const text = p.observation?.fragments.map(f => f.markdown).join("\n") ?? p.transcript;
      return text?.trim() ? [`## ${p.pageKey}\n${text}`] : [];
    })
    .join("\n\n");
}

/** One live orchestrator per existing Harness. Work is derived from documents, not a queue. */
export class GradeService {
  readonly #epoch = randomUUID();
  #job?: Job;
  #clearing?: Promise<GradingState>;
  #active?: { input: GradeAttempt; live: Live };
  #closing = false;
  #unsafe = false;
  #reads = new Set<Promise<unknown>>();
  constructor(private readonly deps: {
    ids: { subjectId: string; sessionId: string }; harness: Harness; conversationId: ConversationId; host: GradeHost;
    available(): boolean; canStart(): boolean; stale(): Promise<boolean>; sourcesCurrent(manifest: ManifestDoc): Promise<boolean>; resolve(runId: string, links: DiagramLink[], signal: AbortSignal): Promise<LinkedDiagram[]>;
    notify(code: GradeCode, uncertain: boolean, printedLabel?: string | null, localChoiceReview?: string): void;
  }) {}
  #capturing?: Promise<Map<string, number>>;
  get capturingTargets() { return this.#capturing; }
  get busy() { return !!this.#job || !!this.#clearing; }
  get #h() { return this.deps.harness; }
  latchDeparture() { this.#closing = true; if (this.#job) this.#job.stopped = true; }
  cancel() { this.latchDeparture(); this.#job?.controller.abort(); }
  stop(runId: string) { if (this.#job?.runId === runId) this.#job.stopped = true; }
  async drain() {
    await this.#job?.done.catch(() => {});
    await this.#clearing?.catch(() => {});
    await Promise.allSettled([...this.#reads]);
    requireGrade(!this.#unsafe, E.GRADE_INTERRUPTED);
  }
  live(input: GradeAttempt) {
    const a = this.#active;
    return a && a.input.attemptId === input.attemptId && input.epoch === this.#epoch &&
      gradeKey(a.input) === gradeKey(input) && !this.#closing ? a.live : undefined;
  }
  #notice(code: GradeCode, uncertain = false, unit?: GradableUnit, localChoiceReview?: string) {
    log.warn("grading.failure", "Grading did not complete", { ...this.deps.ids, code, status: uncertain ? "uncertain" : "failed" });
    this.deps.notify(code, uncertain, unit?.printedUnitId, localChoiceReview);
  }
  #check() { requireGrade(!this.#closing && !this.#unsafe && this.deps.available()); }
  async #manifest(runId: string, tx?: Tx) {
    const manifest = tx ? await tx.doc(AnalysisManifestDoc) : await this.#h.snapshot(AnalysisManifestDoc, ctx);
    requireGrade(manifest?.runId === runId && (isFinalAnalysis(manifest) || manifest.status === "stopped"));
    if (manifest.extractionVersion === 4) requireGrade(isFinalAnalysis(manifest) &&
      (manifest.structure?.state === "ready" || manifest.structure?.state === "review"), E.GRADE_UNCONFIRMED);
    return manifest;
  }
  async #paperUnits(manifest: ManifestDoc, runId: string, tx?: Tx, knownKeys?: string[]) {
    const pages: PageAnalysis[] = [];
    for (const key of knownKeys ? manifest.pageKeys.filter(key => knownKeys.includes(key)) : manifest.pageKeys) {
      const page = tx ? await tx.doc(PageAnalysisDoc, pageDocKey(runId, key), key) : await this.#h.snapshot(PageAnalysisDoc, pageDocKey(runId, key), ctx);
      if (page?.status === "committed" && page.runId === runId) pages.push(JSON.parse(JSON.stringify(page)) as PageAnalysis);
    }
    const { units } = await projectCommittedUnits(manifest, pages, this.#h, ctx, tx);
    return { pages, units: manifest.extractionVersion === 4 ? units : units.filter(u => u.fragments.length > 0) };
  }
  async #paper(runId: string, tx?: Tx, knownKeys?: string[], allowSchemaMismatch = false): Promise<Paper> {
    this.#check();
    const manifest = await this.#manifest(runId, tx);
    if (manifest.status === "stopped" && !tx) {
      const inspection = await this.#h.inspect(ctx);
      requireGrade(!inspection.tasks.some(t => t.record.kind === AnalyzePageTask.definition.name || t.record.kind === AnalyzePageBatchTask.definition.name || t.record.kind === FormatterTask.definition.name), E.GRADE_BUSY);
    }
    const currentId = await this.deps.host.schemaId(this.deps.ids.subjectId);
    const current = currentId ? await this.deps.host.grader.load(currentId).catch(() => null) : null;
    const pinned = manifest.schemaSnapshot;
    const schemaMatched = !!current && !!pinned && currentId === pinned.schemaId && current.schemaDigest === pinned.digest;
    const mayRunWithoutSchema = currentId === null && pinned === null && manifest.extractionVersion === 4;
    requireGrade(allowSchemaMismatch || schemaMatched || mayRunWithoutSchema, E.GRADE_SCHEMA);
    // A stale schema cannot authorize work; the pinned snapshot can still identify
    // a previously committed grade for read-only display.
    const schemaId = pinned?.schemaId ?? null;
    const loaded = pinned ? { schema: pinned, schemaDigest: pinned.digest } : null;
    const { pages, units } = await this.#paperUnits(manifest, runId, tx, knownKeys);
    const schemaCurrent = schemaMatched || (mayRunWithoutSchema && units.some(unit => unit.choice));
    requireGrade(allowSchemaMismatch || schemaCurrent, E.GRADE_SCHEMA);
    return { manifest: JSON.parse(JSON.stringify(manifest)) as ManifestDoc, pages, units, schemaId, loaded, schemaCurrent };
  }
  #inputs(paper: Paper, unit: GradableUnit, answer: StoredAnswer) {
    requireGrade(paper.schemaId && paper.loaded, E.GRADE_SCHEMA);
    // Keep the existing rubric and maximum review precedence before crop admission.
    prepareGrade(unit, answer, paper.loaded.schema);
    const visual = visualGradeRequired(unit, answer, paper.loaded.schema);
    const verifiedLinks = visual || paper.manifest.extractionVersion === 4 ? linksForVisual(unit, paper.pages) : [];
    const links = visual ? verifiedLinks : [];
    const sourceDigest = hash({ question: paper.manifest.questionSha256, scheme: paper.manifest.schemeSha256,
      ranges: paper.manifest.pageRanges, selected: paper.manifest.pageKeys,
      ...(unit.manualScheme ? { manualSchemeRevision: unit.manualScheme.revision } : {}),
      ...(unit.manualQuestion ? { manualQuestion: unit.manualQuestion } : {}),
      ...(unit.questionRepairRevision ? { questionRepairRevision: unit.questionRepairRevision } : {}),
      ...(unit.structureRevision ? { structureRevision: unit.structureRevision, verifiedLinks } : {}),
      ...(unit.answerSpaces?.some(s => s.requiresVisualGrading) ? { visualAnswerSpaces: unit.answerSpaces.filter(s => s.requiresVisualGrading) } : {}),
      // A crop is a deterministic projection of these original, hashed PDFs
      // and exact rectangles. Bump the contract if rendering/trimming changes.
      cropContract: "clean-source-v1", links });
    const context = paperSchemeContext(unit.runId, paper.pages);
    return [{ subjectId: this.deps.ids.subjectId, schemaId: paper.schemaId, unit, answer,
      ...(context ? { paperSchemeContext: context } : {}) }, links, sourceDigest, paper.loaded] as const;
  }
  async #candidate(paper: Paper, unit: GradableUnit, answer: StoredAnswer): Promise<Candidate> {
    assertGradeReview(unit);
    requireGrade(confirmedForGrading(paper, unit), E.GRADE_UNCONFIRMED);
    if (unit.choice || answer.inputBasis === "choice") {
      const choice = unit.choice;
      if (!choice?.key || !isChoice(choice.key.id) || !availableChoices(choice).includes(choice.key.id) ||
          new Set(choice.options.map(o => o.id)).size !== choice.options.length ||
          !choice.options.every(o => isChoice(o.id) && o.sources.length) ||
          (!isDirectChoiceKey(unit) && (unit.manualScheme || unit.manualQuestion || !choice.options.length ||
            !unit.schemeRegions?.some(r => r.fragmentId === choice.key!.source))))
        throw new GradeFault(E.GRADE_REVIEW, undefined, MISSING_CHOICE_KEY);
      if (answer.inputBasis !== "choice" || answer.choiceRevision !== choiceAnswerRevision(unit) ||
          !isChoice(answer.finalText) || !availableChoices(choice).includes(answer.finalText))
        throw new GradeFault(E.GRADE_REVIEW, undefined, "Check your selection against the current question.");
      const { maximum } = prepareGradeEvidence(unit, answer, true);
      const verified = linksForVisual(unit, paper.pages);
      const selected = answer.finalText, correct = choice.key.id;
      const award = maximum === null ? null : selected === correct ? maximum : 0;
      const gradingInputDigest = hash(["choice-v1", paper.manifest.questionSha256, paper.manifest.schemeSha256,
        paper.manifest.pageRanges, paper.loaded?.schemaDigest ?? null, unit.structureRevision, choice, verified, maximum, selected]);
      return { pageKeys: paper.pages.map(p => p.pageKey), links: [],
        identity: { runId: unit.runId, unitId: unit.unitId, answerRevision: answer.revision, gradingInputDigest },
        local: { gradingInputDigest, route: { providerId: null, model: null, thinking: null }, confidence: null,
          choiceResult: { selected, correct }, effectiveMaximum: maximum,
          maximumSource: unit.marks!.source, schemeMaxMarks: unit.marks!.schemeMaximum,
          finalMarks: award, awardedMarks: award,
          items: maximum === null || award === null ? [] : [{ id: "choice", scope: null, availableMarks: maximum, awardedMarks: award,
            reason: selected === correct ? "Correct" : "Incorrect" }] } };
    }
    const inputs = this.#inputs(paper, unit, answer);
    const links = inputs[1];
    const plan = await this.deps.host.grader.prepare(...inputs);
    return { plan, links, pageKeys: paper.pages.map(p => p.pageKey), identity: { runId: unit.runId, unitId: unit.unitId, answerRevision: answer.revision, gradingInputDigest: plan.digest } };
  }
  async #verify(tx: Tx, candidate: Candidate, signal: AbortSignal) {
    requireGrade(!signal.aborted && !this.#closing);
    const i = candidate.identity;
    const paper = await this.#paper(i.runId, tx, candidate.pageKeys);
    const answer = (await tx.doc(AnswerDoc, answerKey(i), { runId: i.runId, unitId: i.unitId })).current;
    const unit = paper.units.find(u => u.unitId === i.unitId);
    requireGrade(answer?.revision === i.answerRevision && unit && await this.deps.sourcesCurrent(paper.manifest));
    const current = await this.#candidate(paper, unit, JSON.parse(JSON.stringify(answer)) as StoredAnswer);
    requireGrade(gradeKey(current.identity) === gradeKey(i) && !signal.aborted && !this.#closing);
  }
  // Background captures borrow verified evidence without opening foreground grading
  // or reading unrelated answers. Recompute the same identity used by #rows.
  async matchesCapture(manifest: ManifestDoc, pages: PageAnalysis[], unit: GradableUnit, answer: StoredAnswer,
    expected: import("@shared/anki.js").ExpectedGrade) {
    if (this.#closing || this.#unsafe || !answer.answered || answer.revision !== expected.revision) return false;
    const pinned = manifest.schemaSnapshot;
    const paper: Paper = { manifest, pages, units: [unit], schemaId: pinned?.schemaId ?? null,
      loaded: pinned ? { schema: pinned, schemaDigest: pinned.digest } : null, schemaCurrent: false };
    const { identity } = await this.#candidate(paper, unit, answer);
    if (identity.gradingInputDigest !== expected.digest) return false;
    const generation = (await this.#h.snapshot(GradeClearDoc, clearKey(identity), ctx))?.generation ?? 0;
    const grade = visibleGrade(await this.#h.snapshot(GradeDoc, gradeKey(identity), ctx), generation);
    return grade?.gradingInputDigest === expected.digest && grade.committedAt === expected.committedAt;
  }

  async #rows(runId: string): Promise<GradeRow[]> {
    requireGrade(!await this.deps.stale());
    const paper = await this.#paper(runId, undefined, undefined, true);
    const rows: GradeRow[] = [];
    for (const unit of paper.units) {
      const answer = (await this.#h.snapshot(AnswerDoc, answerKey(unit), ctx))?.current;
      if (!answer?.answered) continue;
      const current = { unitId: unit.unitId, revision: answer.revision, inputBasis: answer.inputBasis };
      const generation = (await this.#h.snapshot(GradeClearDoc, clearKey({ runId, unitId: unit.unitId, answerRevision: answer.revision }), ctx))?.generation ?? 0;
      try {
        const candidate = await this.#candidate(paper, unit, answer);
        const cell = await this.#h.snapshot(GradeDoc, gradeKey(candidate.identity), ctx);
        const grade = visibleGrade(cell, generation);
        let state: GradeRow["state"] = cell?.state === "committed" && !grade ? "ungraded" : cell?.state ?? "ungraded";
        if (cell?.attempt?.epoch !== this.#epoch || cell?.attempt?.attemptId !== this.#active?.input.attemptId) {
          if (state === "dispatched") state = "uncertain";
          else if (state === "admitted") state = "ungraded";
        }
        if (!paper.schemaCurrent && !grade) {
          rows.push({ ...current, state: "ungraded", grade: null, code: E.GRADE_SCHEMA });
        } else {
          rows.push({ ...current, state, grade,
            code: state === "uncertain" ? cell?.code ?? E.GRADE_INTERRUPTED : cell?.code ?? null,
            ...(cell?.code === E.GRADE_REVIEW && cell.reviewReason ? { reviewReason: cell.reviewReason } : {}) });
        }
      } catch (error) {
        const code = failure(error);
        rows.push({ ...current, state: "ungraded", grade: null, code: paper.schemaCurrent ? code : E.GRADE_SCHEMA,
          ...(paper.schemaCurrent && error instanceof GradeFault && error.reviewReason ? { reviewReason: error.reviewReason } : {}) });
      }
    }
    return rows;
  }
  state(runId: string): Promise<GradingState> {
    this.#check();
    const work = this.#rows(runId).then(rows => ({ running: this.busy, rows }));
    this.#reads.add(work);
    return work.finally(() => this.#reads.delete(work));
  }
  clear(runId: string, unitId: string, expectedAnswerRevision: number, expectedGradingInputDigest: string, expectedCommittedAt: number): Promise<GradingState> {
    this.#check();
    requireGrade(isUnitKey(unitId) && Number.isSafeInteger(expectedAnswerRevision) && expectedAnswerRevision > 0 &&
      typeof expectedGradingInputDigest === "string" && /^[a-f0-9]{64}$/.test(expectedGradingInputDigest) &&
      Number.isSafeInteger(expectedCommittedAt) && expectedCommittedAt > 0);
    requireGrade(!this.busy && this.deps.canStart(), E.GRADE_BUSY);
    const work = this.#clear(runId, unitId, expectedAnswerRevision, expectedGradingInputDigest, expectedCommittedAt)
      .finally(() => { this.#clearing = undefined; });
    this.#clearing = work;
    return work;
  }
  async #clear(runId: string, unitId: string, expectedAnswerRevision: number, expectedGradingInputDigest: string, expectedCommittedAt: number): Promise<GradingState> {
    requireGrade(!await this.deps.stale());
    const inspection = await this.#h.inspect(ctx);
    requireGrade(!inspection.tasks.some(t => t.record.kind === AnalyzePageTask.definition.name || t.record.kind === AnalyzePageBatchTask.definition.name || t.record.kind === FormatterTask.definition.name), E.GRADE_BUSY);
    const initial = await this.#paper(runId, undefined, undefined, true);
    await this.#h.commit(async tx => {
      const paper = await this.#paper(runId, tx, initial.pages.map(p => p.pageKey), true);
      const unit = paper.units.find(u => u.unitId === unitId);
      requireGrade(unit && await this.deps.sourcesCurrent(paper.manifest));
      const answer = (await tx.doc(AnswerDoc, answerKey(unit), { runId, unitId })).current;
      requireGrade(answer?.revision === expectedAnswerRevision);
      const savedAnswer = JSON.parse(JSON.stringify(answer)) as StoredAnswer;
      const current = (await this.#candidate(paper, unit, savedAnswer)).identity;
      requireGrade(current && current.gradingInputDigest === expectedGradingInputDigest);
      const cell = await tx.doc(GradeDoc, gradeKey(current), current);
      const marker = await tx.doc(GradeClearDoc, clearKey(current), current);
      const grade = visibleGrade(cell, marker.generation);
      requireGrade(grade?.gradingInputDigest === expectedGradingInputDigest &&
        grade.committedAt === expectedCommittedAt && !this.#closing && this.deps.available());
      marker.lastCommittedAt = Math.max(marker.lastCommittedAt, grade.committedAt);
      marker.generation += 1;
      cell.grade = null;
      cell.attempt = null;
      cell.code = null;
      cell.reviewReason = null;
      cell.state = "ungraded";
      cell.clearGeneration = marker.generation;
    }, ctx);
    if (this.#closing) return { running: false, rows: [] };
    return { running: false, rows: await this.#rows(runId) };
  }
  startUnit(runId: string, unitId: string, expectedAnswerRevision: number, choiceOnly = false): Promise<GradingState> {
    requireGrade(isUnitKey(unitId) && Number.isSafeInteger(expectedAnswerRevision) && expectedAnswerRevision > 0);
    return this.start(runId, unitId, expectedAnswerRevision, false, choiceOnly);
  }
  start(runId: string, retryUnitId?: string, expectedAnswerRevision?: number, explicitRetry = !!retryUnitId && expectedAnswerRevision === undefined, choiceOnly = false): Promise<GradingState> {
    this.#check();
    requireGrade(retryUnitId === undefined || isUnitKey(retryUnitId));
    requireGrade(!this.#clearing, E.GRADE_BUSY);
    if (this.#job) {
      requireGrade(this.#job.runId === runId && this.#job.retryUnitId === retryUnitId && this.#job.expectedAnswerRevision === expectedAnswerRevision && this.#job.explicitRetry === explicitRetry && this.#job.choiceOnly === choiceOnly, E.GRADE_BUSY);
      return this.#job.done;
    }
    requireGrade(this.deps.canStart(), E.GRADE_BUSY);
    const job: Job = { runId, retryUnitId, expectedAnswerRevision, choiceOnly, explicitRetry, controller: new AbortController(), stopped: false, done: undefined! };
    this.#job = job;
    job.done = this.#run(runId, job, retryUnitId).catch(error => { this.#notice(failure(error)); throw error; }).finally(() => { this.#job = undefined; });
    return job.done;
  }
  /** Drain queued answer commits, then read without materializing absent documents.
   * Newly queued answer submissions wait on just this capture, not grading. */
  async #captureTargets(job: Job) {
    this.#check();
    await this.#h.commit(async () => {}, ctx);
    const revisions = new Map<string, number>();
    if (job.stopped || job.controller.signal.aborted || this.#closing) return revisions;
    const manifest = await this.#manifest(job.runId);
    const { units } = await this.#paperUnits(manifest, job.runId);
    for (const { unitId } of units) {
      if (job.stopped || job.controller.signal.aborted || this.#closing) break;
      if (job.retryUnitId && unitId !== job.retryUnitId) continue;
      const address = { runId: job.runId, unitId };
      const answer = (await this.#h.snapshot(AnswerDoc, answerKey(address), ctx))?.current;
      // A targeted request still verifies its explicit revision even if
      // that revision is a cleared answer, which itself cannot be graded.
      if (answer && (answer.answered || job.expectedAnswerRevision !== undefined)) revisions.set(unitId, answer.revision);
    }
    return revisions;
  }
  // Resolve every selected letter in a single writer snapshot. A compact table
  // can cover an entire paper, so verify the same PDF pair once for this batch.
  async #compareChoices(first: Paper, job: Job, revisions: ReadonlyMap<string, number>) {
    const ids = new Set(first.units.filter(u => u.choice && revisions.has(u.unitId)).map(u => u.unitId));
    if (!ids.size || job.stopped || this.#closing) return;
    await this.#h.commit(async tx => {
      const paper = await this.#paper(job.runId, tx, first.pages.map(p => p.pageKey));
      requireGrade(paper.manifest.structure?.inputDigest === first.manifest.structure?.inputDigest);
      const pending = [];
      for (const unit of paper.units) {
        if (job.stopped || job.controller.signal.aborted || this.#closing) return;
        if (!ids.has(unit.unitId) || !unit.choice) continue;
        const answer = (await tx.doc(AnswerDoc, answerKey(unit), { runId: job.runId, unitId: unit.unitId })).current;
        if (job.expectedAnswerRevision !== undefined) requireGrade(answer?.revision === job.expectedAnswerRevision);
        if (!answer?.answered || answer.revision !== revisions.get(unit.unitId)) continue;
        let candidate: Candidate;
        try { candidate = await this.#candidate(paper, unit, JSON.parse(JSON.stringify(answer)) as StoredAnswer); }
        catch (error) {
          if (!(error instanceof GradeFault)) throw error;
          if (error.code !== E.GRADE_UNCONFIRMED) {
            // Local MCQ rejection has no grader response. Report its existing
            // deterministic review reason rather than attributing it to a model.
            const reason = error.code === E.GRADE_REVIEW ? error.reviewReason : undefined;
            this.#notice(error.code, false, unit, reason === MISSING_CHOICE_KEY
              ? `${reason} Open “View / fix answer scheme” to check the key.` : reason);
          }
          continue;
        }
        requireGrade(candidate.local);
        const i = candidate.identity;
        const cell = await tx.doc(GradeDoc, gradeKey(i), i);
        const marker = await tx.doc(GradeClearDoc, clearKey(i), i);
        if (visibleGrade(cell, marker.generation)) continue;
        requireGrade(cell.state !== "dispatched" && cell.state !== "uncertain");
        pending.push({ cell, marker, grade: candidate.local });
      }
      if (!pending.length) return;
      requireGrade(await this.deps.sourcesCurrent(paper.manifest));
      if (job.stopped || job.controller.signal.aborted || this.#closing) return;
      for (const { cell, marker, grade } of pending) {
        marker.lastCommittedAt = Math.max(Date.now(), marker.lastCommittedAt + 1);
        cell.clearGeneration = marker.generation;
        cell.attempt = null;
        cell.grade = { ...grade, committedAt: marker.lastCommittedAt };
        cell.state = "committed";
        cell.code = null;
        cell.reviewReason = null;
      }
    }, ctx);
  }
  async #run(runId: string, job: Job, retryUnitId?: string): Promise<GradingState> {
    const capture = this.#capturing = this.#captureTargets(job);
    const captured = await capture.then(revisions => ({ revisions }), (error: unknown) => ({ error }));
    this.#capturing = undefined;
    requireGrade(!await this.deps.stale());
    const inspection = await this.#h.inspect(ctx);
    requireGrade(!inspection.tasks.some(t => t.record.kind === AnalyzePageTask.definition.name || t.record.kind === AnalyzePageBatchTask.definition.name || t.record.kind === FormatterTask.definition.name), E.GRADE_BUSY);
    if ("error" in captured) throw captured.error;
    const { revisions } = captured;
    const first = await this.#paper(runId);
    const target = retryUnitId ? first.units.find(u => u.unitId === retryUnitId) : undefined;
    requireGrade(!retryUnitId || target);
    // The automatic path must never fall through to the provider-backed grader.
    if (job.choiceOnly) requireGrade(target?.choice);
    if (target && !target.choice) requireGrade(first.loaded, E.GRADE_SCHEMA);
    if (target && !job.stopped && job.expectedAnswerRevision !== undefined)
      requireGrade(revisions.get(target.unitId) === job.expectedAnswerRevision);
    await this.#compareChoices(first, job, revisions);
    if (job.choiceOnly || !first.loaded) {
      const rows = this.#closing ? [] : await this.#rows(runId);
      if (!retryUnitId && !job.stopped && !job.controller.signal.aborted && !this.#closing) {
        // Rows already contain only answered units. Warn once for the whole batch.
        if (first.units.some(unit => !unit.choice && revisions.has(unit.unitId))) this.#notice(E.GRADE_SCHEMA, false);
      }
      return { running: false, rows };
    }
    for (const listed of first.units) {
      if (listed.choice) continue;
      if (job.stopped || job.controller.signal.aborted || this.#closing) break;
      const expected = revisions.get(listed.unitId);
      if (expected === undefined) continue;
      const paper = await this.#paper(runId);
      const unit = paper.units.find(u => u.unitId === listed.unitId);
      if (job.expectedAnswerRevision !== undefined) requireGrade(unit);
      if (!unit) continue;
      const answer = (await this.#h.snapshot(AnswerDoc, answerKey(unit), ctx))?.current;
      if (job.expectedAnswerRevision !== undefined) requireGrade(answer?.revision === job.expectedAnswerRevision);
      if (!answer?.answered || answer.revision !== expected) continue;
      let candidate: Candidate;
      try { candidate = await this.#candidate(paper, unit, answer); }
      catch (error) {
        const code = failure(error);
        if (code !== E.GRADE_UNCONFIRMED) this.#notice(code, false, unit);
        continue;
      }
      const i = candidate.identity;
      requireGrade(!candidate.local);
      const input: GradeAttempt = { ...i, epoch: this.#epoch, attemptId: randomUUID() };
      const signal = job.controller.signal;
      const live: Live = { candidate, controller: job.controller,
        verify: tx => this.#verify(tx, candidate, signal),
        resolve: s => this.deps.resolve(runId, candidate.links, s),
        report: (phase, meta) => log.info("grading." + phase, "Grader task metadata", { ...this.deps.ids, runId, taskId: input.attemptId, ...meta }),
      };
      this.#active = { input, live };
      try {
        const admission = await this.#h.commit(async tx => {
          if (job.stopped || signal.aborted) return null;
          if (job.expectedAnswerRevision === undefined) {
            const current = (await tx.doc(AnswerDoc, answerKey(unit), { runId, unitId: unit.unitId })).current;
            if (current?.revision !== expected) return null;
          }
          await live.verify(tx);
          if (job.stopped || signal.aborted) return null;
          const cell = await tx.doc(GradeDoc, gradeKey(i), i);
          const marker = await tx.doc(GradeClearDoc, clearKey(i), i);
          if (visibleGrade(cell, marker.generation)) return null;
          if (cell.state === "committed" && cell.grade) {
            // Explicit Resume may replace a formerly committed, masked grade.
            marker.lastCommittedAt = Math.max(marker.lastCommittedAt, cell.grade.committedAt);
            cell.grade = null;
            cell.attempt = null;
            cell.state = "ungraded";
            cell.code = null;
            cell.reviewReason = null;
          }
          const uncertain = cell.state === "dispatched" || cell.state === "uncertain";
          if (!job.explicitRetry && (uncertain || cell.state === "failed")) return { blocked: true as const, uncertain, code: cell.code ?? E.GRADE_INTERRUPTED };
          cell.attempt = input;
          cell.clearGeneration = marker.generation;
          cell.state = "admitted";
          cell.code = null;
          cell.reviewReason = null;
          const taskId = await tx.createTask(GraderTask, input, { conversationId: this.deps.conversationId, ownership: { kind: "conversation" }, abandonOnRestart: true });
          return { blocked: false as const, taskId };
        }, ctx);
        if (!admission) continue;
        if (admission.blocked) { this.#notice(admission.code, admission.uncertain, unit); continue; }
        const admittedAt = Date.now();
        live.report("admit", { imageCount: candidate.links.length });
        // waitForTask enables scheduling. Only this explicit start path can authorize a live grader.
        let receipt;
        try { receipt = await this.#h.waitForTask(admission.taskId, ctx); }
        catch (error) { this.#unsafe = true; throw error; }
        const outcome = receipt.state.outcome;
        const cell = await this.#h.snapshot(GradeDoc, gradeKey(i), ctx);
        const grade = cell?.grade;
        if (outcome.status === "completed" && outcome.result.status === "committed" && grade) {
          live.report("settle", { status: "committed", ms: Date.now() - admittedAt,
            model: grade.route.model, thinking: grade.route.thinking, confidence: grade.confidence,
            markCount: grade.items.length });
        } else {
          const uncertain = cell?.state === "uncertain" || cell?.state === "dispatched";
          const code = cell?.code ?? E.GRADE_INTERRUPTED;
          live.report("settle", { status: uncertain ? "uncertain" : outcome.status === "aborted" ? "aborted" : "failed", code, ms: Date.now() - admittedAt });
          // Grading a replaced revision is no longer actionable. The new answer
          // stays ungraded; its row is derived without the old receipt.
          const superseded = code === E.GRADE_STALE &&
            (await this.#h.snapshot(AnswerDoc, answerKey(unit), ctx))?.current?.revision !== expected;
          if (!superseded) this.#notice(code, uncertain, unit);
        }
      } finally { this.#active = undefined; }
    }
    if (this.#closing) return { running: false, rows: [] };
    return { running: false, rows: await this.#rows(runId) };
  }
}
