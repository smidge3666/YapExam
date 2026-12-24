import { sameSchema } from "./schema-context.js";
import type { ParsedSchema } from "./schema-parser.js";
/**
 * The run orchestrator: what actually starts, resumes and stops a paper analysis.
 *
 * This is the layer between "the user pressed Start" and "a page Task exists". It owns
 * the things a Task cannot: the run id, the selected page list, the admission order, the
 * counters, and the staleness bookkeeping. It deliberately does **not** own the model
 * call, the rasteriser or the retry policy — those belong to the page Task and the host.
 *
 * Three decisions are visible in the code and worth stating:
 *
 * 1. For v4 runs, Stage 1 pages are independent and admitted through a bounded shared
 *    worker pool across both slots (`visionConcurrency`, 1–8). Legacy v3 runs remain
 *    strictly sequential per slot because each page carries predecessor context.
 * 2. **A committed page is never re-admitted.** The check is on the Document that the
 *    commit wrote, so it survives a restart and cannot be fooled by a stale in-memory
 *    counter (contract §3.2, rule 17).
 * 3. **Nothing is written before the run starts.** Counters are committed with the
 *    manifest at start so a crash between start and page 1 resumes with a run that is
 *    visibly in progress rather than `not_started`.
 */

import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { ConversationId, Harness, Registry, TaskId } from "@earendil-works/pi-durable";
import { loadDefinitionHelpers } from "../durable.js";
import { PageAnalysisDoc, PageAttemptCursorDoc, RunStateDocToken, AnalysisManifestDoc, type PageDoc } from "./analysis-docs.js";
import {
  AnalyzePageTask, createAnalyzePageTask,
  initialPage, writePage,
  type PageTaskDeps, type PageLogEvent, type PageTaskInput,
} from "./page-task.js";

/** The registered task kind, read from the definition so it cannot drift. */
const PAGE_TASK_KIND = AnalyzePageTask.definition.name;
import { AnalyzePageBatchTask, createAnalyzePageBatchTask, validPair, type PageBatchTaskInput } from "./page-batch-task.js";
import { registerPageTaskDeps, unregisterPageTaskDeps } from "./analysis-host.js";
import { extractionVersionOf, pageDocKey, pageKeyFor, parsePageKey, type RecordedFingerprint } from "./run-manifest.js";
import { PaperStructureTask, createPaperStructureTask, type PaperStructureLive, type PaperStructureTaskInput } from "./paper-structure-task.js";
import type { StructureManifest } from "./structure-projection.js";

import type {
  ActivePageKeyLists,
  ActivePageKeys,
  AnalysisEta,
  AnalysisStatus,
  PageStatus,
  PaperSlot,
  RemainingPages,
  SettledPage,
  SlowPageEntry,
  SlowPageKeyLists,
  SlowPageKeys,
  StructureState,
} from "@shared/analysis.js";
import { validVisionConcurrency, validVisionPagesPerCall } from "@shared/analysis-preferences.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { log } from "../logger.js";
import { estimateRemaining } from "./estimate.js";

const { createRegistry } = await loadDefinitionHelpers();

/** What to analyse. Ranges are already validated by `page-range.ts`. */
export interface StartRunInput {
  /** The session this run belongs to. Logged, and the key for the session log. */
  readonly subjectId: string;
  readonly sessionId: string;
  readonly conversationId: ConversationId;
  readonly runId: string;
  readonly questionPages: readonly number[];
  readonly schemePages: readonly number[];
  readonly fingerprint: RecordedFingerprint;
  readonly paperType?: import("@shared/types.js").PaperType;
  readonly schemaSnapshot?: ParsedSchema | null;
  readonly context: Context;
  /**
   * Keep the run's totals as they are.
   *
   * A single-page retry repairs one page inside the current run; rewriting `pagesTotal` to
   * 1 would make a whole paper look like a one-page run. Set by `retryPage` only.
   */
  readonly preserveRunTotals?: boolean;
  readonly extractionVersion?: 3 | 4;
  /** Maximum concurrent Stage 1 Vision page tasks for v4 runs (ignored for legacy v3). */
  readonly visionPagesPerCall?: 1 | 2;
  readonly visionConcurrency?: number;
  readonly structure?: Pick<StructureManifest, "pageCounts" | "promptHash" | "routeHash" | "code">;
  readonly retryStructure?: boolean;
}

export interface RunProgress {
  readonly runId: string;
  readonly pagesTotal: number;
  readonly pagesDone: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly status: AnalysisStatus;
  /** Compatibility projection; use the per-slot keys for concurrent progress. */
  readonly currentPageKey: string | null;
  readonly currentPageKeys: ActivePageKeys;
  readonly activePageKeysBySlot?: ActivePageKeyLists;
  readonly settledPage: SettledPage | null;
  readonly remainingPages: RemainingPages;
  readonly eta: AnalysisEta | null;
  readonly slowPages: SlowPageKeys;
  readonly slowPageKeys?: SlowPageKeyLists;
  readonly structureState?: StructureState;
}

export interface AnalysisRunnerOptions {
  /** The open Harness for this session's SQLite file (contract §16b). */
  readonly harness: Harness;
  /** Pushed to the renderer as `analysis:progress` (Gate 3c owns the channel). */
  readonly onProgress?: (progress: RunProgress) => void;
  readonly onSettled?: (progress: RunProgress, signal: AbortSignal, scansSettledAt?: number) => Promise<RunProgress | void>;
}

type RunPage = { pageKey: string; slot: PaperSlot; pageNumber: number };
type ActiveRun = {
  runId: string; stop: boolean; done: Promise<void>; resolveDone: () => void;
  departure: AbortController;
  interruptOnStop?: boolean;
  tasks: Map<TaskId, Promise<unknown> | null>;
  recordPageEvent?: (event: PageLogEvent) => void;
  scanStartedAt?: number;
  firstDispatchRecorded?: boolean;
  lastProgress?: RunProgress;
};
const SLOTS = ["question", "scheme"] as const;

/**
 * Owns one session's run at a time.
 *
 * A second `start` while one is live is refused, not queued: two runs over one SQLite
 * file would write the same page addresses and the loser's work would be invisible.
 */
export class AnalysisRunner {
  #active: ActiveRun | null = null;
  #activityRevision = 0;

  /** Monotone across every claim/release, including a complete cycle during a read. */
  get activityRevision(): number { return this.#activityRevision; }

  constructor(private readonly options: AnalysisRunnerOptions) {}

  get isRunning(): boolean {
    return this.#active !== null;
  }

  get isStopping(): boolean { return this.#active?.stop ?? false; }

  publishStructuring(progress: RunProgress): void {
    if (!this.#active) return;
    this.#active.interruptOnStop = true;
    if (this.#active.stop) this.depart();
    this.#publish({ ...progress, status: this.#active.stop ? "stopping" : "running", structureState: "structuring" });
  }

  /**
   * Claim the run slot SYNCHRONOUSLY, or throw.
   *
   * Round 6, finding 1: `retryPage` checked `isRunning`, awaited three snapshots, and only then
   * replaced the session's page selection and called `start`. A second retry could pass the same
   * early check during those awaits, so a REFUSED contender had already corrupted the selection
   * of the run that won — the reviewer reproduced exactly that with a controlled pause.
   *
   * The check and the claim are now one synchronous operation, so a contender either owns the
   * slot (and may then mutate state) or is refused having changed nothing. `begin()` adopts the
   * claim; `abandon()` releases it if the caller fails before starting.
   */
  claim(runId: string): RunClaim {
    if (this.#active) throw new Error("an analysis run is already in progress for this session");
    let resolveDone!: () => void;
    const done = new Promise<void>(resolve => { resolveDone = resolve; });
    const active: ActiveRun = { runId, stop: false, done, resolveDone, departure: new AbortController(), tasks: new Map() };
    this.#active = active;
    this.#activityRevision += 1;
    return new RunClaim(this, active);
  }

  /** Adopt a claim and run. Throws only if the claim was already released. */
  begin(claim: RunClaim, input: StartRunInput, deps: PageTaskDeps): Promise<RunProgress> {
    return claim.begin(input, deps);
  }

  /** Release a claim without running, so a failed preflight cannot wedge the session. */
  abandon(claim: RunClaim): void {
    claim.abandon();
  }

  /** @internal Called by `RunClaim`; keeps the active record in one place. */
  _release(active: ActiveRun): void {
    if (this.#active === active) {
      this.#active = null;
      this.#activityRevision += 1;
      active.resolveDone();
    }
  }

  /** The registry a Harness must be opened with, so the page task can be admitted. */
  static registry(host?: () => PageTaskDeps, structure?: (input: PaperStructureTaskInput) => PaperStructureLive | undefined): Registry {
    const registry = createRegistry();
    registry.install({ name: "spm.analysis", tasks: [
      host ? createAnalyzePageTask(host) : AnalyzePageTask,
      host ? createAnalyzePageBatchTask(host) : AnalyzePageBatchTask,
      structure ? createPaperStructureTask(structure) : PaperStructureTask,
    ] as never });
    return registry;
  }

  /**
   * Start a run. Resolves when every selected page has been admitted and settled, or
   * when the run was stopped. Never rejects for a page failure: a failed page is data.
   */
  async start(input: StartRunInput, deps: PageTaskDeps): Promise<RunProgress> {
    // One path: claim synchronously, then run. The claim is what makes the busy check and the
    // reservation indivisible, so every caller gets the same guarantee.
    const claim = this.claim(input.runId);
    return claim.begin(input, deps);
  }

  /**
   * Run under an already-published active record.
   *
   * The record is created by `claim()` (or by `start` above), before `#run` executes a single
   * statement. `#run` is async, so it yields at its first await, but a `stop()` arriving before
   * the record existed was silently dropped: `stop()` saw no active run and the flag was never
   * raised. Publishing first means a stop is never lost (review round 2, finding 4).
   */
  async _runClaimed(
    active: ActiveRun,
    input: StartRunInput,
    deps: PageTaskDeps,
  ): Promise<RunProgress> {
    // A targeted Retry claims before it discovers the persisted run ID.
    active.runId = input.runId;
    active.interruptOnStop = input.preserveRunTotals === true;
    if (active.stop && active.interruptOnStop) this.depart();
    try {
      const { progress, failure, scansSettledAt } = await this.#run(active, input, deps);
      const settled = await this.options.onSettled?.(progress, active.departure.signal, scansSettledAt) ?? progress;
      this.#publish(settled);
      if (failure) throw failure.error;
      return settled;
    } catch (error) {
      // An unexpected storage/finalization fault may bypass the normal terminal
      // push. End the transient busy state without claiming a durable result.
      const last = active.lastProgress;
      if (last && (last.status === "running" || last.status === "stopping" ||
          last.structureState === "extracting" || last.structureState === "structuring")) {
        try {
          this.#publish({ ...last, status: "stopped",
            ...(last.structureState ? { structureState: "interrupted" } : {}),
            currentPageKey: null, currentPageKeys: { question: null, scheme: null },
            activePageKeysBySlot: { question: [], scheme: [] },
            settledPage: null, eta: null, slowPages: { question: null, scheme: null },
            slowPageKeys: { question: [], scheme: [] } });
        } catch { /* Preserve the original error if the progress sink also fails. */ }
      }
      throw error;
    } finally {
      unregisterPageTaskDeps(String(input.conversationId));
      this._release(active);
    }
  }

  /** Only the current run may publish per-attempt warnings. */
  recordPageEvent(event: PageLogEvent): PageLogEvent {
    const active = this.#active;
    if (active?.runId !== event.runId) return event;
    active.recordPageEvent?.(event);
    if (event.event !== "analysis.task.start" || active.scanStartedAt === undefined || active.firstDispatchRecorded) return event;
    active.firstDispatchRecorded = true;
    return { ...event, firstDispatchMs: performance.now() - active.scanStartedAt };
  }

  /** Latch both lanes; already-admitted work must settle. */
  stop(): void {
    if (this.#active?.interruptOnStop) this.depart();
    else if (this.#active) this.#active.stop = true;
  }

  /** Confirmed departure cancels in-flight Vision tasks; ordinary Stop still drains. */
  depart(): void {
    const active = this.#active;
    if (!active) return;
    active.stop = true;
    active.departure.abort();
    for (const id of active.tasks.keys()) this.#cancelTask(active, id);
  }

  #cancelTask(active: ActiveRun, id: TaskId): void {
    if (active.tasks.get(id)) return;
    // abortTask marks the task and joins the run invocation; waitForTask below also
    // joins its abort handler. Neither wait is tied to the renderer's IPC context.
    const abort = this.options.harness.abortTask(id, BACKGROUND_CONTEXT);
    active.tasks.set(id, abort);
    void abort.catch(() => {}); // observed by the settling lane
  }

  #trackTask(active: ActiveRun, id: TaskId): void {
    active.tasks.set(id, null);
    if (active.departure.signal.aborted) this.#cancelTask(active, id);
  }

  /** Wait for the live run to finish stopping. Resolves immediately when idle. */
  async waitForIdle(): Promise<void> {
    await this.#active?.done;
  }

  async #run(active: ActiveRun, input: StartRunInput, deps: PageTaskDeps): Promise<{ progress: RunProgress; failure?: { error: unknown }; scansSettledAt?: number }> {
    const scanStartedAt = active.scanStartedAt = performance.now();
    const { harness, context } = { harness: this.options.harness, context: input.context };

    registerPageTaskDeps(String(input.conversationId), { ...deps, departureSignal: active.departure.signal, logEvent: event => {
      deps.logEvent(this.recordPageEvent(event));
    } });

    const pages = SLOTS.flatMap(slot =>
      [...new Set(slot === "question" ? input.questionPages : input.schemePages)]
        .sort((a,b) => a-b).map(pageNumber => ({ slot, pageNumber, pageKey: pageKeyFor(slot,pageNumber) })));

    const root = await harness.conversation(input.conversationId, context);
    if (!root) throw new Error("the session conversation is not open");

    // Inspect and reserve while the scheduler is paused, before changing the manifest.
    // A conflicting Vision task is never safe to wake.
    const isV4 = extractionVersionOf(input) === 4;
    const workerCount = isV4
      ? (validVisionConcurrency(input.visionConcurrency) ? input.visionConcurrency : ANALYSIS_CONFIG.visionConcurrency)
      : undefined;
    const recovered = new Map<string, { page: RunPage; id: TaskId }>();
    const recoveredWork = new Map<TaskId, RunPage[]>();
    const recoveredSlots = new Set<PaperSlot>();
    const recoveredStructure: TaskId[] = [];
    const selected = new Map(pages.map(page => [page.pageKey, page]));
    for (const task of (await harness.inspect(context)).tasks) {
      if (task.record.kind === PaperStructureTask.definition.name) {
        // Recovery runs without a live structuring admission, so it can only
        // settle its durable receipt, never dispatch again.
        recoveredStructure.push(task.record.id);
        continue;
      }
      const batch = task.record.kind === AnalyzePageBatchTask.definition.name;
      if (!batch && task.record.kind !== PAGE_TASK_KIND) continue;
      const address = task.record.input as unknown as PageBatchTaskInput | PageTaskInput;
      if (!address || typeof address !== "object" || task.record.conversationId !== input.conversationId || address.runId !== input.runId ||
          extractionVersionOf(address) !== extractionVersionOf(input) ||
          ("pages" in address ? !batch || !isV4 || input.preserveRunTotals || !validPair(address) : batch)) {
        throw new Error("Recovered Vision tasks conflict with the requested analysis; scheduling remains paused.");
      }
      const work: RunPage[] = [];
      for (const entry of "pages" in address ? address.pages : [address]) {
        const page = selected.get(entry.pageKey);
        if (!page || address.slot !== page.slot || entry.pageNumber !== page.pageNumber ||
            recovered.has(page.pageKey) || (!isV4 && recoveredSlots.has(page.slot))) {
          throw new Error("Recovered Vision tasks conflict with the requested analysis; scheduling remains paused.");
        }
        const existing = await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, page.pageKey), context);
        if (existing?.status === "committed" || (existing?.status === "failed" && !input.preserveRunTotals)) {
          throw new Error("Recovered Vision work conflicts with a settled page; scheduling remains paused.");
        }
        recovered.set(page.pageKey, { page, id: task.record.id });
        recoveredSlots.add(page.slot);
        work.push(page);
      }
      recoveredWork.set(task.record.id, work);
    }

    // Publish the run before the first page: a crash from here on resumes as `running`,
    // which is honest, instead of claiming the run never began.
    await harness.commit(async (tx) => {
      const run = await tx.doc(RunStateDocToken, input.conversationId);
      const manifest = await tx.doc(AnalysisManifestDoc);

      // The run's selection is recorded ONCE, when the run starts, and never shrinks. A resume
      // and a single-page retry both keep it (review round 2, finding 1); only a genuinely new
      // run replaces it.
      const isResume = run.runId === input.runId;
      run.runId = input.runId;
      run.status = "running";
      // The run's page set is recorded ONCE, at the start of a run. A resume or a one-page
      // retry keeps it, so counters derived from it describe the whole paper.
      if (!isResume) {
        run.pageKeys = pages.map((page) => page.pageKey);
        run.pagesTotal = pages.length;
      } else {
        // A resume may legitimately cover MORE pages than the stored set (e.g. a wider range
        // after the first run); never fewer.
        run.pageKeys = [...new Set([...run.pageKeys, ...pages.map((page) => page.pageKey)])];
        run.pagesTotal = Math.max(run.pagesTotal, run.pageKeys.length);
      }
      if (!isResume) {
        // Counters are rederived from committed pages after every settlement, so zeroing them
        // here is only the starting point of a new run.
        run.pagesDone = 0;
        run.pagesFailed = 0;
        run.modelCalls = 0;
        run.startedAt = Date.now();
      }
      run.finishedAt = null;

      const previous =
        manifest.runId && manifest.runId !== input.runId
          ? [manifest.runId, ...manifest.previous]
          : manifest.previous;
      if (manifest.runId !== input.runId) {
        manifest.extractionVersion = input.extractionVersion;
        manifest.structure = undefined;
        manifest.removedUnitIds = [];
        manifest.questionRepairs = {};
        manifest.paperType = input.paperType;
        manifest.schemaSnapshot = input.schemaSnapshot ? { ...input.schemaSnapshot } : null;
      } else if (input.paperType !== undefined && input.paperType !== manifest.paperType) {
        throw new Error("The paper type changed. Start a fresh analysis.");
      } else if (!sameSchema(manifest.schemaSnapshot, input.schemaSnapshot ?? null)) {
        throw new Error("The schema context changed. Start a fresh analysis.");
      }
      if (extractionVersionOf(manifest) !== extractionVersionOf(input)) throw new Error("The extraction version changed. Start a fresh analysis.");
      if (input.extractionVersion === 4) {
        if (!input.structure) throw new Error("Paper structure configuration is missing.");
        const prior = manifest.structure;
        if (prior && ((prior.promptHash !== null && prior.promptHash !== input.structure.promptHash) || (!input.retryStructure && !input.preserveRunTotals && prior.state === "ready" && prior.routeHash !== null && prior.routeHash !== input.structure.routeHash) ||
            prior.pageCounts.question !== input.structure.pageCounts.question || prior.pageCounts.scheme !== input.structure.pageCounts.scheme))
          throw new Error("The paper structure configuration changed. Start a fresh analysis.");
        manifest.structure = { ...input.structure, state: input.retryStructure ? "structuring" : "extracting", canRetry: false,
          inputDigest: prior?.inputDigest ?? null, projection: prior?.projection ?? null };
      }
      manifest.runId = input.runId;
      manifest.previous = previous;
      manifest.pageKeys = [...run.pageKeys];
      manifest.pairing = "unknown"; manifest.pairingReasons = []; manifest.pairingCoverage = "partial";
      manifest.status = "running";
      manifest.questionSha256 = input.fingerprint.questionSha256;
      manifest.schemeSha256 = input.fingerprint.schemeSha256;
      manifest.pageRanges = { ...input.fingerprint.pageRanges };
    }, context);

    log.info("analysis.run.start", "Analysis run started", {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      runId: input.runId,
      pagesTotal: pages.length,
      ...(workerCount !== undefined ? { visionConcurrency: workerCount } : {}),
    });

    const activeBySlot: Record<PaperSlot, Set<string>> = { question: new Set(), scheme: new Set() };
    for (const reserved of recovered.values()) activeBySlot[reserved.page.slot].add(reserved.page.pageKey);
    const samples: Record<PaperSlot, number[]> = { question: [], scheme: [] };
    const attempts = new Map<string, number>();
    const slow = new Map<string, SlowPageEntry>();
    const byPageOrder = (a: string, b: string) =>
      (parsePageKey(a)?.pageNumber ?? 0) - (parsePageKey(b)?.pageNumber ?? 0) || a.localeCompare(b);
    const snapshotActive = (): ActivePageKeyLists => ({
      question: [...activeBySlot.question].sort(byPageOrder),
      scheme: [...activeBySlot.scheme].sort(byPageOrder),
    });
    const snapshotSlow = (): SlowPageKeyLists => ({
      question: [...slow.values()].filter(entry => parsePageKey(entry.pageKey)?.slot === "question").sort((a, b) => byPageOrder(a.pageKey, b.pageKey)),
      scheme: [...slow.values()].filter(entry => parsePageKey(entry.pageKey)?.slot === "scheme").sort((a, b) => byPageOrder(a.pageKey, b.pageKey)),
    });
    // Serialize the entire read/persist/publish chain, including slow events.
    let projection = Promise.resolve();
    let projectionError: { error: unknown } | undefined;
    const project = (update?: () => void, settledPage: SettledPage | null = null): Promise<void> => {
      const next = projection.then(async () => {
        update?.();
        await this.#persistProgress(harness, input, active, snapshotActive(), snapshotSlow(), samples, settledPage, workerCount);
      });
      projection = next.catch(error => { active.stop = true; projectionError ??= { error }; });
      return next;
    };
    active.recordPageEvent = event => {
      const slot = parsePageKey(event.pageKey)?.slot;
      if (!slot || !activeBySlot[slot].has(event.pageKey)) return;
      if (event.event === "analysis.task.start") {
        attempts.set(event.pageKey, event.attempt);
        if (slow.delete(event.pageKey)) void project().catch(() => {});
      } else if (attempts.get(event.pageKey) === event.attempt) {
        if (event.event === "analysis.model.slow") {
          slow.set(event.pageKey, { pageKey: event.pageKey, attempt: event.attempt });
          void project().catch(() => {});
        } else if ((event.event === "analysis.task.retry" || event.event === "analysis.task.commit") && slow.delete(event.pageKey)) {
          void project().catch(() => {});
        }
      }
    };

    // All recovered IDs are reserved before the first wake, and all waits are part of the drain.
    // Even a Stop or progress error during Continue cannot abandon recovered work.
    try { await project(); } catch { /* recorded above */ }
    // Reserve recovered IDs before wake; a departure received during preflight must
    // not send them. The synchronous signal is already visible to their phase handlers.
    for (const id of recoveredWork.keys()) this.#trackTask(active, id);
    const resumedAt = performance.now();
    harness.resume();
    await Promise.all(recoveredStructure.map(id => harness.waitForTask(id, BACKGROUND_CONTEXT)));
    const clearActive = (page: RunPage) => {
      activeBySlot[page.slot].delete(page.pageKey);
      attempts.delete(page.pageKey);
      slow.delete(page.pageKey);
    };
    const settle = async (page: RunPage, id: TaskId, recoveredTask: boolean, startedAt: number) => {
      let status: PageStatus | null;
      let elapsed: number;
      let outcome: PageDoc | undefined;
      try {
        try {
          status = await this.#settleTask(harness, input, active, page, id, recoveredTask);
        } finally {
          active.tasks.delete(id);
        }
        elapsed = performance.now() - startedAt;
        outcome = await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, page.pageKey), context);
      } catch (error) {
        clearActive(page);
        throw error;
      }
      await project(() => {
        clearActive(page);
        if (status !== null && outcome?.producer !== "local_blank") samples[page.slot].push(elapsed);
      }, status === null ? null : { slot: page.slot, pageKey: page.pageKey, status });
    };
    const processPage = async (page: RunPage) => {
      const existing = await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, page.pageKey), context);
      if (active.stop) return;
      if (input.preserveRunTotals ? existing?.status !== "failed" : existing?.status === "committed" || existing?.status === "failed") return;
      await project(() => { activeBySlot[page.slot].add(page.pageKey); });
      const startedAt = performance.now();
      let id: TaskId | null;
      try {
        id = await this.#admit(harness, input, active, page);
      } catch (error) {
        clearActive(page);
        throw error;
      }
      if (id !== null) {
        this.#trackTask(active, id);
        await settle(page, id, false, startedAt);
      } else {
        await project(() => { clearActive(page); });
      }
    };
    const settlePair = async (pair: RunPage[], id: TaskId, startedAt: number) => {
      let survivor: RunPage | undefined;
      try {
        let joinError: unknown;
        const receipt = await harness.waitForTask(id, BACKGROUND_CONTEXT).catch(error => { joinError = error; return null; });
        const outcome = receipt?.state.outcome;
        await active.tasks.get(id);
        if (outcome?.status === "aborted" && active.departure.signal.aborted) {
          await project(() => pair.forEach(clearActive));
          return;
        }
        const elapsed = performance.now() - startedAt;
        const result = outcome?.status === "completed" ? outcome.result as { unsettledPageKeys?: string[] } : null;
        const docs = await Promise.all(pair.map(p => harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, p.pageKey), context)));
        const settlements: SettledPage[] = [];
        for (const [i, page] of pair.entries()) {
          const doc = docs[i];
          if (!doc && docs[1 - i] && result?.unsettledPageKeys?.length === 1 && result.unsettledPageKeys[0] === page.pageKey) {
            survivor = page;
            continue;
          }
          const status = doc?.status ?? await this.#settleJoinedFailure(harness, input, page,
            joinError ?? new Error("Vision pair did not settle."));
          settlements.push({ slot: page.slot, pageKey: page.pageKey, status });
        }
        // The two records become visible together. Publish both page-map events
        // with the same active keys and elapsed samples.
        await project(() => {
          pair.forEach(clearActive);
          for (const [i, page] of pair.entries()) {
            if (page !== survivor && docs[i]?.producer !== "local_blank") samples[page.slot].push(elapsed / 2);
          }
        }, settlements[0]!);
        if (settlements[1]) await project(undefined, settlements[1]);
      } finally {
        active.tasks.delete(id);
        pair.forEach(clearActive);
      }
      if (survivor && !active.stop) await processPage(survivor);
    };
    const processPair = async (pair: RunPage[]) => {
      await project(() => pair.forEach(page => activeBySlot[page.slot].add(page.pageKey)));
      const startedAt = performance.now();
      let id: TaskId | null;
      try {
        const addresses: PageBatchTaskInput["pages"][number][] = [];
        for (const { pageKey, pageNumber } of pair) {
          const address = pageDocKey(input.runId, pageKey);
          if (await harness.snapshot(PageAnalysisDoc, address, context)) throw new Error("Vision pair already settled.");
          const cursor = await harness.snapshot(PageAttemptCursorDoc, address, context);
          addresses.push({ pageKey, pageNumber, priorAttempts: cursor?.attempts ?? 0, priorModelCalls: cursor?.modelCalls ?? 0 });
        }
        id = await harness.commit(async tx => active.stop ? null : tx.createTask(AnalyzePageBatchTask,
          { runId: input.runId, extractionVersion: 4, slot: pair[0]!.slot, pages: addresses },
          { ownership: { kind: "conversation" }, conversationId: input.conversationId }), context);
      } catch (error) {
        pair.forEach(clearActive);
        throw error;
      }
      if (id === null) return project(() => pair.forEach(clearActive));
      this.#trackTask(active, id);
      await settlePair(pair, id, startedAt);
    };
    const guarded = async (work: () => Promise<void>) => {
      try { await work(); } catch (error) { active.stop = true; throw error; }
    };
    let outcomes: PromiseSettledResult<void>[];
    if (workerCount !== undefined) {
      // v4 Stage 1 observations are page-local and independent. Drain any recovered
      // tasks first (honoring a pre-wake Stop), then fan out across a shared bounded pool.
      const recoveredOutcomes = await Promise.allSettled(
        [...recoveredWork].map(([id, work]) => guarded(() => work.length === 2
          ? settlePair(work, id, resumedAt) : settle(work[0]!, id, true, resumedAt))),
      );
      const size = input.preserveRunTotals ? 1 : validVisionPagesPerCall(input.visionPagesPerCall)
        ? input.visionPagesPerCall : ANALYSIS_CONFIG.pagesPerCall;
      const bySlot: Record<PaperSlot, RunPage[]> = { question: [], scheme: [] };
      for (const page of pages) {
        if (active.stop) break;
        if (recovered.has(page.pageKey)) continue;
        if (size === 2 && await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, page.pageKey), context)) continue;
        bySlot[page.slot].push(page);
      }
      const queue: RunPage[][] = [];
      const maxLen = Math.max(bySlot.question.length, bySlot.scheme.length);
      for (let i = 0; i < maxLen; i += size) {
        for (const slot of SLOTS) if (i < bySlot[slot].length) queue.push(bySlot[slot].slice(i, i + size));
      }
      let nextIndex = 0;
      const worker = async () => {
        while (!active.stop) {
          const item = queue[nextIndex++];
          if (!item) break;
          if (item.length === 2) await processPair(item);
          else await processPage(item[0]!);
        }
      };
      const workerOutcomes = active.stop || queue.length === 0 || recoveredOutcomes.some(r => r.status === "rejected")
        ? []
        : await Promise.allSettled(Array.from({ length: Math.min(workerCount, queue.length) }, () => guarded(worker)));
      outcomes = [...recoveredOutcomes, ...workerOutcomes];
    } else {
      const recoveredBySlot = new Map<PaperSlot, { page: RunPage; id: TaskId }>();
      for (const reserved of recovered.values()) recoveredBySlot.set(reserved.page.slot, reserved);
      const lane = async (slot: PaperSlot) => {
        const reserved = recoveredBySlot.get(slot);
        if (reserved) await settle(reserved.page, reserved.id, true, resumedAt);
        for (const page of pages.filter(page => page.slot === slot)) {
          if (active.stop) break;
          if (page.pageKey === reserved?.page.pageKey) continue;
          await processPage(page);
        }
      };
      // No fail-fast join: a fault in one lane stops new admissions but cannot close the
      // session underneath the sibling's network call, bitmap wait, or progress write.
      outcomes = await Promise.allSettled(SLOTS.map(slot => guarded(() => lane(slot))));
    }
    const scansSettledAt = performance.now();
    active.recordPageEvent = undefined;
    await projection;
    const rejected = outcomes.find(result => result.status === "rejected");
    const final = await this.#finish(harness, input, active.stop, pages.length);
    if (active.stop || !input.retryStructure) log.info(active.stop ? "analysis.run.stop" : "analysis.scan.settled", active.stop ? "Analysis run stopped" : "Page scans settled", {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      runId: input.runId,
      pagesDone: final.pagesDone,
      pagesTotal: final.pagesTotal,
      status: active.stop ? "stopped" : final.status === "complete" ? "committed" : "failed",
      ms: scansSettledAt - scanStartedAt,
    });
    return { progress: final, scansSettledAt: input.retryStructure ? undefined : scansSettledAt, failure: projectionError ?? (rejected?.status === "rejected" ? { error: rejected.reason } : undefined) };
  }

  /** Require a durable page outcome from both fresh and recovered task IDs. */
  async #settleTask(
    harness: Harness,
    input: StartRunInput,
    active: ActiveRun,
    page: RunPage,
    id: TaskId,
    recovered: boolean,
  ): Promise<PageStatus | null> {
    const context = input.context;
    let outcome: string;
    try {
      // Cancelling a wait does not cancel the task. Drain independently of request context.
      const receipt = await harness.waitForTask(id, BACKGROUND_CONTEXT);
      outcome = receipt.state.outcome.status;
    } catch (error) {
      // Round 3, finding 2: a failed join used to be swallowed and the run carried on as if the
      // page had been handled, so a page could be reported finished without ever being
      // processed. A join that does not settle is now a VISIBLE, recoverable failure: the page
      // is marked failed (so it can be retried) and the run states it did not complete it.
      return this.#settleJoinedFailure(harness, input, page, error);
    }

    // Observe the cancellation request too, but only after the terminal receipt.
    // A real failure in the abort protocol must remain visible.
    const cancellation = active.tasks.get(id);
    active.tasks.delete(id);
    await cancellation;
    if (outcome === "aborted" && active.departure.signal.aborted) return null;
    const completed = outcome === "completed";

    // A join can "succeed" without producing a page: the task may terminate faulted or aborted.
    // Check what it actually left behind before treating the page as done.
    const settled = await harness.snapshot(
      PageAnalysisDoc,
      pageDocKey(input.runId, page.pageKey),
      context,
    );
    if (settled?.status !== "committed" && (!completed || settled?.status !== "failed")) {
      return this.#settleJoinedFailure(
        harness,
        input,
        page,
        new Error(`the joined task for ${page.pageKey} settled without recording a page`),
      );
    }

    if (recovered) log.info("analysis.task.joined", "Joined a live persisted page task", {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      runId: input.runId,
      pageKey: page.pageKey,
      status: settled.status,
    });
    return settled.status;
  }

  /**
   * Record a visible, retryable failure for a page whose live task could not be joined or did
   * not settle into a committed page.
   *
   * Counting such a page as processed is what round 3 flagged: the run reported completion for
   * work it had not done. The failure record is written through the SAME settling path the task
   * uses, so a runner-written failure cannot drift from a task-written one, and the page becomes
   * retryable instead of silently absorbed.
   */
  async #settleJoinedFailure(
    harness: Harness,
    input: StartRunInput,
    page: { pageKey: string; slot: PaperSlot; pageNumber: number },
    error: unknown,
  ): Promise<PageStatus> {
    log.error("analysis.task.join_failed", "A joined page task did not settle", error, {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      runId: input.runId,
      pageKey: page.pageKey,
    });

    // Never overwrite a committed page: this path exists to stop an unfinished page being
    // counted as done, not to discard work that did complete.
    const existing = await harness.snapshot(
      PageAnalysisDoc,
      pageDocKey(input.runId, page.pageKey),
      input.context,
    );
    if (existing?.status === "committed") return "committed";

    const cursor = await harness.snapshot(PageAttemptCursorDoc, pageDocKey(input.runId, page.pageKey), input.context);
    const failed = initialPage({ ...page, runId: input.runId, extractionVersion: input.extractionVersion },
      Math.max(existing?.attempts ?? 0, cursor?.attempts ?? 0) + 1);
    await harness.commit(tx => writePage(tx, { ...failed, modelCalls: Math.max(existing?.modelCalls ?? existing?.attempts ?? 0, cursor?.modelCalls ?? 0), committedAt: Date.now(),
      error: { code: "page_failed", message: "The task did not settle; retry this page." } }), input.context);
    return "failed";
  }

  async #admit(
    harness: Harness,
    input: StartRunInput,
    active: ActiveRun,
    page: RunPage,
  ): Promise<TaskId | null> {
    // How many attempts this page already has at this run's address. A repair therefore
    // continues the attempt sequence instead of colliding with attempt 1.
    const existing = await harness.snapshot(
      PageAnalysisDoc,
      pageDocKey(input.runId, page.pageKey),
      input.context,
    );
    // Recheck at admission, after all projection awaits. Recovered tasks have already
    // been reserved; no other lane can write this address between this read and create.
    if (active.stop || (input.preserveRunTotals ? existing?.status !== "failed" : existing?.status === "committed" || existing?.status === "failed")) return null;
    const cursor = await harness.snapshot(PageAttemptCursorDoc, pageDocKey(input.runId, page.pageKey), input.context);
    const priorAttempts = Math.max(existing?.attempts ?? 0, cursor?.attempts ?? 0);
    const priorModelCalls = Math.max(existing?.modelCalls ?? existing?.attempts ?? 0, cursor?.modelCalls ?? 0);
    return harness.commit(
      async (tx) => active.stop ? null :
        tx.createTask(
          AnalyzePageTask,
          {
            runId: input.runId,
            pageKey: page.pageKey,
            slot: page.slot,
            pageNumber: page.pageNumber,
            priorAttempts,
            priorModelCalls,
            ...(input.extractionVersion === 4 ? { extractionVersion: 4 as const } : {}),
            ...(input.preserveRunTotals ? { failedPageRepair: true } : {}),
          },
          { ownership: { kind: "conversation" }, conversationId: input.conversationId },
        ),
      input.context,
    );

  }

  /**
   * Persist the derived counters after each page, and publish them.
   *
   * Without this the projection stayed at zero until `#finish`, so `analysis:state` reported a
   * running analysis as having done nothing (found by the kill driver: 6 pages committed, state
   * read 0). Progress must be truthful DURING a run, not only at its end.
   */
  async #persistProgress(
    harness: Harness,
    input: StartRunInput,
    active: ActiveRun,
    activeLists: ActivePageKeyLists,
    slowLists: SlowPageKeyLists,
    samples: Readonly<Record<PaperSlot, readonly number[]>>,
    settledPage: SettledPage | null,
    workerCount?: number,
  ): Promise<void> {
    const totals = await this.#deriveTotals(harness, input);
    const status = active.stop ? "stopping" : "running";
    const currentPageKeys: ActivePageKeys = {
      question: activeLists.question[0] ?? null,
      scheme: activeLists.scheme[0] ?? null,
    };
    const slowPages: SlowPageKeys = {
      question: slowLists.question[0] ?? null,
      scheme: slowLists.scheme[0] ?? null,
    };
    const progress: RunProgress = {
      runId: input.runId, ...totals, status,
      currentPageKeys, currentPageKey: currentPageKeys.question ?? currentPageKeys.scheme,
      activePageKeysBySlot: activeLists,
      settledPage, slowPages, slowPageKeys: slowLists, eta: active.stop ? null : estimateRemaining({
        question: totals.remainingPages.question + (input.preserveRunTotals ? activeLists.question.length : 0),
        scheme: totals.remainingPages.scheme + (input.preserveRunTotals ? activeLists.scheme.length : 0),
      }, samples, workerCount),
    };
    await harness.commit(async (tx) => {
      const run = await tx.doc(RunStateDocToken, input.conversationId);
      run.pagesTotal = progress.pagesTotal;
      run.pagesDone = progress.pagesDone;
      run.pagesFailed = progress.pagesFailed;
      run.modelCalls = progress.modelCalls;
      run.status = status;
      (await tx.doc(AnalysisManifestDoc)).status = status;
    }, input.context);
    this.#publish(input.extractionVersion === 4 ? { ...progress, structureState: input.retryStructure ? "structuring" : "extracting" } : progress);
  }

  /**
   * Count this run's committed pages, from the documents rather than from a counter.
   *
   * Reads each selected page's current record. A page with no record at this run's address is
   * not done; a record with `status: "failed"` is done AND failed.
   */
  async #deriveTotals(
    harness: Harness,
    input: StartRunInput,
  ): Promise<{ pagesTotal: number; pagesDone: number; pagesFailed: number; modelCalls: number; remainingPages: RemainingPages }> {
    // The RUN's page set, not this call's selection: a one-page retry must still report the
    // whole paper (review round 2, finding 1).
    const runBefore = await harness.snapshot(RunStateDocToken, input.conversationId, input.context);
    const pageKeys =
      runBefore && runBefore.pageKeys.length > 0
        ? runBefore.pageKeys
        : [
            ...[...new Set(input.questionPages)].sort((a,b) => a-b).map((pageNumber) => pageKeyFor("question", pageNumber)),
            ...[...new Set(input.schemePages)].sort((a,b) => a-b).map((pageNumber) => pageKeyFor("scheme", pageNumber)),
          ];

    let pagesDone = 0;
    let pagesFailed = 0;
    let modelCalls = 0;
    const remainingPages = { question: 0, scheme: 0 };

    for (const pageKey of pageKeys) {
      const page = await harness.snapshot(
        PageAnalysisDoc,
        pageDocKey(input.runId, pageKey),
        input.context,
      );
      // An interrupted attempt has evidence and may have incurred a paid call,
      // but must remain pending (or retain the prior failure when retrying).
      const cursor = page?.status === "committed" ? undefined : await harness.snapshot(
        PageAttemptCursorDoc, pageDocKey(input.runId, pageKey), input.context,
      );
      modelCalls += Math.max(page?.modelCalls ?? page?.attempts ?? 0, cursor?.modelCalls ?? 0);
      if (!page) {
        const slot = parsePageKey(pageKey)?.slot;
        if (slot) remainingPages[slot] += 1;
        continue;
      }
      // `pagesDone` counts pages that have reached a terminal state, which INCLUDES failures
      // (owner §23.1: "one page contributes one pagesDone regardless of attempts"). The UI shows
      // `done - failed` as successes, so a failed page is one processed page and the failure is
      // visible separately. Changing this to committed-only would silently redefine an approved
      // counter; the distinction the round-4 test needed is expressed through `pagesFailed`.
      pagesDone += 1;
      if (page.status === "failed") pagesFailed += 1;
    }

    // `pagesTotal` is the run's own recorded selection and never shrinks. A single-page retry
    // must not replace it with the retry's one-page selection — that is how the run came to
    // report "4 done / 1 total" (review round 2, finding 1).
    const run = await harness.snapshot(RunStateDocToken, input.conversationId, input.context);
    const pagesTotal = Math.max(run?.pagesTotal ?? 0, pagesDone);

    return { pagesTotal, pagesDone, pagesFailed, modelCalls, remainingPages };
  }

  /**
   * Finalise the run: status from the DERIVED totals, never from a stored counter.
   */
  async #finish(
    harness: Harness,
    input: StartRunInput,
    stopped: boolean,
    pageCount: number,
  ): Promise<RunProgress> {
    const totals = await this.#deriveTotals(harness, input);
    const status: AnalysisStatus = stopped
      ? "stopped"
      : totals.pagesFailed > 0
        ? "complete_with_failures"
        : totals.pagesDone >= totals.pagesTotal
          ? "complete"
          : // A page that never settled is not a complete run, even when nothing failed.
            "complete_with_failures";

    await harness.commit(async (tx) => {
      const run = await tx.doc(RunStateDocToken, input.conversationId);
      run.runId = input.runId;
      run.status = input.extractionVersion === 4 && status !== "stopped" ? "running" : status;
      // Never shrink the recorded total: it belongs to the run, not to this call's selection.
      run.pagesTotal = Math.max(run.pagesTotal, totals.pagesTotal, pageCount);
      run.pagesDone = totals.pagesDone;
      run.pagesFailed = totals.pagesFailed;
      run.modelCalls = totals.modelCalls;
      run.finishedAt = Date.now();

      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.status = input.extractionVersion === 4 && status !== "stopped" ? "running" : status;
      if (input.extractionVersion === 4 && manifest.structure && status === "stopped") {
        manifest.structure = { ...manifest.structure, state: "interrupted", code: "interrupted", canRetry: false };
      }
    }, input.context);

    const final: RunProgress = {
      runId: input.runId,
      pagesTotal: Math.max(totals.pagesTotal, pageCount),
      pagesDone: totals.pagesDone,
      pagesFailed: totals.pagesFailed,
      modelCalls: totals.modelCalls,
      status,
      currentPageKey: null,
      currentPageKeys: { question: null, scheme: null },
      activePageKeysBySlot: { question: [], scheme: [] },
      settledPage: null, remainingPages: totals.remainingPages, eta: null,
      slowPages: { question: null, scheme: null },
      slowPageKeys: { question: [], scheme: [] },
    };
    return final;
  }

  #publish(progress: RunProgress): void {
    if (this.#active?.runId === progress.runId) this.#active.lastProgress = progress;
    this.options.onProgress?.(progress);
  }
}


/**
 * A synchronously held run slot.
 *
 * Round 6, finding 1: checking `isRunning` and later mutating session state were separate
 * operations with awaits between them, so a losing contender could corrupt the winner's page
 * selection before being refused. Holding a claim means the caller either owns the slot or has
 * changed nothing.
 */
export class RunClaim {
  #active: ActiveRun | null;

  constructor(
    private readonly runner: AnalysisRunner,
    active: ActiveRun,
  ) {
    this.#active = active;
  }

  /** True while this claim still owns the slot. */
  get isHeld(): boolean {
    return this.#active !== null;
  }

  /** Run under this claim. Returns the run's progress once it settles. */
  begin(input: StartRunInput, deps: PageTaskDeps): Promise<RunProgress> {
    const active = this.#active;
    if (!active) throw new Error("the analysis run slot was already released");
    // The claim is consumed by the run: `_runClaimed` releases the slot in its `finally`.
    this.#active = null;
    return this.runner._runClaimed(active, input, deps);
  }

  /** Release the slot without running (a preflight that failed after claiming). */
  abandon(): void {
    const active = this.#active;
    if (!active) return;
    this.#active = null;
    this.runner._release(active);
  }
}
