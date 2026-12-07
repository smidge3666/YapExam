import { createHash, randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ConversationId, Harness, Tx } from "@earendil-works/pi-durable";
import { E } from "@shared/errors.js";
import type { PageAnalysis, PaperSlot, StoredGrade, GradeAttemptState, GradeRow, GradingState } from "@shared/analysis.js";
import type { StoredAnswer } from "@shared/voice.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { loadDefinitionHelpers } from "../durable.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type ManifestDoc } from "../analysis/analysis-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { deriveAnalysis } from "../analysis/pairing.js";
import { activeScheme, isFinalAnalysis } from "../analysis/manual-scheme.js";
import { orderedFigureIds } from "../analysis/figure-links.js";
import { retagPage } from "../analysis/retag.js";
import { AnalyzePageTask } from "../analysis/page-task.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { FormatterTask } from "../voice/formatter-task.js";
import { log } from "../logger.js";
import { assertGradeReview, GradeFault, type GradeCode, type Grader, type PreparedGrading, type DiagramLink, type LinkedDiagram } from "./grader.js";

const { defineDocFamily, defineTask } = await loadDefinitionHelpers();
export type GradeIdentity = { runId: string; unitId: string; answerRevision: number; gradingInputDigest: string };
export type GradeAttempt = GradeIdentity & { epoch: string; attemptId: string };
type AttemptState = GradeAttemptState;
type GradeCell = GradeIdentity & { attempt: GradeAttempt | null; state: AttemptState; code: GradeCode | null; grade: StoredGrade | null };
export const gradeKey = (i: GradeIdentity) => JSON.stringify([i.runId, i.unitId, i.answerRevision, i.gradingInputDigest]);
const identity = (a: GradeIdentity): GradeIdentity => ({ runId: a.runId, unitId: a.unitId, answerRevision: a.answerRevision, gradingInputDigest: a.gradingInputDigest });
export const GradeDoc = defineDocFamily<GradeCell, GradeIdentity>({
  kind: "spm.grading.grade", version: 1, scope: "session", family: true,
  initial: seed => ({ ...seed, attempt: null, state: "admitted", code: null, grade: null }), checkpointWhen: () => true,
});
type GradeResult = { status: "committed" | "failed" | "uncertain"; code: GradeCode | null };
const sameAttempt = (cell: GradeCell, a: GradeAttempt) => cell.attempt?.attemptId === a.attemptId && cell.attempt.epoch === a.epoch;
const failure = (error: unknown): GradeCode => error instanceof GradeFault ? error.code : E.GRADE_RESPONSE;
function requireGrade(ok: unknown, code: GradeCode = E.GRADE_STALE): asserts ok {
  if (!ok) throw new GradeFault(code);
}
async function settleFailure(tx: Tx, input: GradeAttempt, code: GradeCode): Promise<GradeResult> {
  const cell = await tx.doc(GradeDoc, gradeKey(input), identity(input));
  if (!sameAttempt(cell, input) || cell.grade) return { status: "failed", code: E.GRADE_STALE };
  const uncertain = cell.state === "dispatched" && (code === E.GRADE_INTERRUPTED || code === E.GRADE_TIMEOUT || code === E.GRADE_RESPONSE);
  cell.state = uncertain ? "uncertain" : code === E.GRADE_INTERRUPTED && cell.state === "admitted" ? "admitted" : "failed";
  cell.code = code;
  return { status: uncertain ? "uncertain" : "failed", code };
}
type Candidate = { identity: GradeIdentity; plan: PreparedGrading; links: DiagramLink[]; pageKeys: string[] };
type Live = {
  candidate: Candidate;
  controller: AbortController;
  verify(tx: Tx): Promise<void>;
  resolve(signal: AbortSignal): Promise<LinkedDiagram[]>;
  report(phase: string, meta?: Record<string, unknown>): void;
};
export function createGraderTask(live?: (input: GradeAttempt) => Live | undefined) {
  return defineTask<GradeAttempt, { phase: "grade" }, GradeResult>({
    name: "spm.grading.grade", version: 1, initial: () => ({ phase: "grade" }),
    phases: {
      grade: async ({ input }, runtime, context) => {
        const active = live?.(input);
        let result: StoredGrade | undefined;
        let code: GradeCode = E.GRADE_INTERRUPTED;
        if (active && !runtime.signal.aborted) {
          const signal = AbortSignal.any([runtime.signal, active.controller.signal]);
          try {
            const diagrams = await active.resolve(signal);
            signal.throwIfAborted();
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
          } catch (error) { code = signal.aborted ? E.GRADE_INTERRUPTED : failure(error); }
        }
        if (runtime.signal.aborted) return;
        await runtime.commit(async tx => {
          if (result && active) {
            try {
              await active.verify(tx);
              const cell = await tx.doc(GradeDoc, gradeKey(input), identity(input));
              requireGrade(sameAttempt(cell, input) && cell.state === "dispatched" && !cell.grade && !active.controller.signal.aborted);
              requireGrade(result.gradingInputDigest === input.gradingInputDigest);
              cell.grade = { ...result, committedAt: Date.now() };
              cell.state = "committed";
              cell.code = null;
              return { status: "terminal", outcome: { status: "completed", result: { status: "committed", code: null } } };
            } catch (error) { code = failure(error); }
          }
          return { status: "terminal", outcome: { status: "completed", result: await settleFailure(tx, input, code) } };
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
type Job = { runId: string; retryUnitId?: string; expectedAnswerRevision?: number; controller: AbortController; stopped: boolean; done: Promise<GradingState> };
type Paper = { manifest: ManifestDoc; pages: PageAnalysis[]; units: GradableUnit[]; schemaId: string; loaded: Awaited<ReturnType<Grader["load"]>> };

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
  return isFinalAnalysis(paper.manifest) || (paper.manifest.status === "stopped" &&
    closedSlot(paper, unit, "question") && (!!unit.manualScheme || closedSlot(paper, unit, "scheme")));
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Resolve page-local figure IDs from committed question evidence, in projected text order. */
export function linksFor(unit: GradableUnit, pages: readonly PageAnalysis[]): DiagramLink[] {
  const links: DiagramLink[] = [];
  const seen = new Set<string>();
  const sources = [
    ...(unit.stimulusSources ?? []).map(s => ({ ...s, expected: unit.unitId.split("(")[0]! })),
    ...unit.fragments.map(f => ({ ...f, expected: unit.printedUnitId ?? unit.unitId })),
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

/** One live orchestrator per existing Harness. Work is derived from documents, not a queue. */
export class GradeService {
  readonly #epoch = randomUUID();
  #job?: Job;
  #active?: { input: GradeAttempt; live: Live };
  #closing = false;
  #unsafe = false;
  #reads = new Set<Promise<unknown>>();
  constructor(private readonly deps: {
    ids: { subjectId: string; sessionId: string }; harness: Harness; conversationId: ConversationId; host: GradeHost;
    available(): boolean; canStart(): boolean; stale(): Promise<boolean>; sourcesCurrent(manifest: ManifestDoc): Promise<boolean>; resolve(runId: string, links: DiagramLink[], signal: AbortSignal): Promise<LinkedDiagram[]>;
    notify(code: GradeCode, uncertain: boolean, unitId?: string): void;
  }) {}
  get busy() { return !!this.#job; }
  get #h() { return this.deps.harness; }
  latchDeparture() { this.#closing = true; if (this.#job) this.#job.stopped = true; }
  cancel() { this.latchDeparture(); this.#job?.controller.abort(); }
  stop(runId: string) { if (this.#job?.runId === runId) this.#job.stopped = true; }
  async drain() {
    await this.#job?.done.catch(() => {});
    await Promise.allSettled([...this.#reads]);
    requireGrade(!this.#unsafe, E.GRADE_INTERRUPTED);
  }
  live(input: GradeAttempt) {
    const a = this.#active;
    return a && a.input.attemptId === input.attemptId && input.epoch === this.#epoch &&
      gradeKey(a.input) === gradeKey(input) && !this.#closing ? a.live : undefined;
  }
  #notice(code: GradeCode, uncertain = false, unitId?: string) {
    log.warn("grading.failure", "Grading did not complete", { ...this.deps.ids, code, status: uncertain ? "uncertain" : "failed" });
    this.deps.notify(code, uncertain, unitId);
  }
  #check() { requireGrade(!this.#closing && !this.#unsafe && this.deps.available()); }
  async #paper(runId: string, tx?: Tx, knownKeys?: string[]): Promise<Paper> {
    this.#check();
    const manifest = tx ? await tx.doc(AnalysisManifestDoc) : await this.#h.snapshot(AnalysisManifestDoc, ctx);
    requireGrade(manifest?.runId === runId && (isFinalAnalysis(manifest) || manifest.status === "stopped"));
    if (manifest.status === "stopped" && !tx) {
      const inspection = await this.#h.inspect(ctx);
      requireGrade(!inspection.tasks.some(t => t.record.kind === AnalyzePageTask.definition.name || t.record.kind === FormatterTask.definition.name), E.GRADE_BUSY);
    }
    const schemaId = await this.deps.host.schemaId(this.deps.ids.subjectId);
    requireGrade(schemaId, E.GRADE_SCHEMA);
    const loaded = await this.deps.host.grader.load(schemaId);
    const pages: PageAnalysis[] = [];
    for (const key of manifest.pageKeys) {
      if (tx && !knownKeys?.includes(key)) continue;
      const page = tx ? await tx.doc(PageAnalysisDoc, pageDocKey(runId, key), key) : await this.#h.snapshot(PageAnalysisDoc, pageDocKey(runId, key), ctx);
      if (page?.status === "committed" && page.runId === runId) pages.push(retagPage(JSON.parse(JSON.stringify(page)) as PageAnalysis, loaded.schema));
    }
    const selected = { question: manifest.pageKeys.filter(k => k.startsWith("q:")), scheme: manifest.pageKeys.filter(k => k.startsWith("s:")) };
    const units = await Promise.all(deriveAnalysis(runId, selected, pages, true, manifest.removedUnitIds).units.filter(u => u.fragments.length > 0).map(u => activeScheme(u, manifest, this.#h, ctx, tx)));
    return { manifest: JSON.parse(JSON.stringify(manifest)) as ManifestDoc, pages, units, schemaId, loaded };
  }
  #inputs(paper: Paper, unit: GradableUnit, answer: StoredAnswer) {
    assertGradeReview(unit);
    const links = linksFor(unit, paper.pages);
    const sourceDigest = hash({ question: paper.manifest.questionSha256, scheme: paper.manifest.schemeSha256,
      ranges: paper.manifest.pageRanges, selected: paper.manifest.pageKeys,
      ...(unit.manualScheme ? { manualSchemeRevision: unit.manualScheme.revision } : {}),
      figures: links.map(l => ({ ...l, figure: paper.pages.find(p => p.pageKey === l.pageKey)?.figures.find(f => f.id === l.figureId) })) });
    return [{ subjectId: this.deps.ids.subjectId, schemaId: paper.schemaId, unit, answer }, links, sourceDigest, paper.loaded] as const;
  }
  async #candidate(paper: Paper, unit: GradableUnit, answer: StoredAnswer): Promise<Candidate> {
    requireGrade(confirmedForGrading(paper, unit), E.GRADE_UNCONFIRMED);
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
  async #rows(runId: string): Promise<GradeRow[]> {
    requireGrade(!await this.deps.stale());
    const paper = await this.#paper(runId);
    const rows: GradeRow[] = [];
    for (const unit of paper.units) {
      const answer = (await this.#h.snapshot(AnswerDoc, answerKey(unit), ctx))?.current;
      if (!answer) continue;
      try {
        const candidate = await this.#candidate(paper, unit, answer);
        const cell = await this.#h.snapshot(GradeDoc, gradeKey(candidate.identity), ctx);
        let state: GradeRow["state"] = cell?.state ?? "ungraded";
        if (cell?.attempt?.epoch !== this.#epoch || cell?.attempt?.attemptId !== this.#active?.input.attemptId) {
          if (state === "dispatched") state = "uncertain";
          else if (state === "admitted") state = "ungraded";
        }
        rows.push({ unitId: unit.unitId, revision: answer.revision, state, grade: cell?.grade ?? null,
          code: state === "uncertain" ? cell?.code ?? E.GRADE_INTERRUPTED : cell?.code ?? null });
      } catch (error) {
        const code = failure(error);
        // New admission checks must not hide a grade saved against identical legacy inputs.
        if (code === E.GRADE_COVERAGE && !unit.markGroups?.length) {
          const digest = await this.deps.host.grader.historicalDigest(...this.#inputs(paper, unit, answer)).catch(() => null);
          const cell = digest && await this.#h.snapshot(GradeDoc, gradeKey({ runId, unitId: unit.unitId,
            answerRevision: answer.revision, gradingInputDigest: digest }), ctx);
          if (cell && cell.grade) {
            rows.push({ unitId: unit.unitId, revision: answer.revision, state: "committed", grade: cell.grade, code: null });
            continue;
          }
        }
        rows.push({ unitId: unit.unitId, revision: answer.revision, state: "ungraded", grade: null, code });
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
  startUnit(runId: string, unitId: string, expectedAnswerRevision: number): Promise<GradingState> {
    requireGrade(typeof unitId === "string" && !!unitId && Number.isSafeInteger(expectedAnswerRevision) && expectedAnswerRevision > 0);
    return this.start(runId, unitId, expectedAnswerRevision);
  }
  start(runId: string, retryUnitId?: string, expectedAnswerRevision?: number): Promise<GradingState> {
    this.#check();
    if (this.#job) {
      requireGrade(this.#job.runId === runId && this.#job.retryUnitId === retryUnitId && this.#job.expectedAnswerRevision === expectedAnswerRevision, E.GRADE_BUSY);
      return this.#job.done;
    }
    requireGrade(this.deps.canStart(), E.GRADE_BUSY);
    const job: Job = { runId, retryUnitId, expectedAnswerRevision, controller: new AbortController(), stopped: false, done: undefined! };
    this.#job = job;
    job.done = this.#run(runId, job, retryUnitId).catch(error => { this.#notice(failure(error)); throw error; }).finally(() => { this.#job = undefined; });
    return job.done;
  }
  async #run(runId: string, job: Job, retryUnitId?: string): Promise<GradingState> {
    requireGrade(!await this.deps.stale());
    const inspection = await this.#h.inspect(ctx);
    requireGrade(!inspection.tasks.some(t => t.record.kind === AnalyzePageTask.definition.name || t.record.kind === FormatterTask.definition.name), E.GRADE_BUSY);
    const first = await this.#paper(runId);
    requireGrade(!retryUnitId || first.units.some(u => u.unitId === retryUnitId));
    for (const listed of first.units) {
      if (job.stopped || job.controller.signal.aborted || this.#closing) break;
      if (retryUnitId && listed.unitId !== retryUnitId) continue;
      const paper = await this.#paper(runId);
      const unit = paper.units.find(u => u.unitId === listed.unitId);
      if (job.expectedAnswerRevision !== undefined) requireGrade(unit);
      if (!unit) continue;
      const answer = (await this.#h.snapshot(AnswerDoc, answerKey(unit), ctx))?.current;
      if (job.expectedAnswerRevision !== undefined) requireGrade(answer?.revision === job.expectedAnswerRevision);
      if (!answer) continue;
      let candidate: Candidate;
      try { candidate = await this.#candidate(paper, unit, answer); }
      catch (error) {
        const code = failure(error);
        if (code !== E.GRADE_UNCONFIRMED) this.#notice(code, false, unit.unitId);
        continue;
      }
      const i = candidate.identity;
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
          await live.verify(tx);
          if (job.stopped || signal.aborted) return null;
          const cell = await tx.doc(GradeDoc, gradeKey(i), i);
          if (cell.grade) return null;
          const uncertain = cell.state === "dispatched" || cell.state === "uncertain";
          if ((!retryUnitId || job.expectedAnswerRevision !== undefined) && (uncertain || cell.state === "failed")) return { blocked: true as const, uncertain, code: cell.code ?? E.GRADE_INTERRUPTED };
          cell.attempt = input;
          cell.state = "admitted";
          cell.code = null;
          const taskId = await tx.createTask(GraderTask, input, { conversationId: this.deps.conversationId, ownership: { kind: "conversation" }, abandonOnRestart: true });
          return { blocked: false as const, taskId };
        }, ctx);
        if (!admission) continue;
        if (admission.blocked) { this.#notice(admission.code, admission.uncertain, unit.unitId); continue; }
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
          const keywords = grade.criteria.flatMap(c => c.keywords);
          live.report("settle", { status: "committed", ms: Date.now() - admittedAt,
            model: grade.route.model, thinking: grade.route.thinking, confidence: grade.confidence,
            markCount: grade.criteria.length, anchorCount: keywords.length,
            hitCount: keywords.filter(k => k.span !== null).length, missCount: keywords.filter(k => k.span === null).length });
        } else {
          const uncertain = cell?.state === "uncertain" || cell?.state === "dispatched";
          const code = cell?.code ?? E.GRADE_INTERRUPTED;
          live.report("settle", { status: uncertain ? "uncertain" : outcome.status === "aborted" ? "aborted" : "failed", code, ms: Date.now() - admittedAt });
          this.#notice(code, uncertain, unit.unitId);
        }
      } finally { this.#active = undefined; }
    }
    if (this.#closing) return { running: false, rows: [] };
    return { running: false, rows: await this.#rows(runId) };
  }
}
