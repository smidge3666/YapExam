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
 * 1. **Admission is sequential and bounded by `concurrency: 1`** (contract §6). The
 *    measured fact that Durable runs admitted tasks in parallel means the host must
 *    enforce order rather than assume it. Here that is a single loop: create page N+1
 *    only after page N settled.
 * 2. **A committed page is never re-admitted.** The check is on the Document that the
 *    commit wrote, so it survives a restart and cannot be fooled by a stale in-memory
 *    counter (contract §3.2, rule 17).
 * 3. **Nothing is written before the run starts.** Counters are committed with the
 *    manifest at start so a crash between start and page 1 resumes with a run that is
 *    visibly in progress rather than `not_started`.
 */

import type { Context } from "@earendil-works/chord/context";
import { createRegistry, type Registry } from "@earendil-works/pi-durable";
import type { ConversationId, Harness } from "@earendil-works/pi-durable";
import { PageAnalysisDoc, RunStateDocToken, AnalysisManifestDoc } from "./analysis-docs.js";
import {
  AnalyzePageTask,
  __resetInvocationCachesForTest,
  recordPageFailure,
  type PageTaskDeps,
} from "./page-task.js";

/** The registered task kind, read from the definition so it cannot drift. */
const PAGE_TASK_KIND = AnalyzePageTask.definition.name;
import { registerPageTaskDeps, unregisterPageTaskDeps } from "./analysis-host.js";
import { pageDocKey, pageKeyFor, type RecordedFingerprint } from "./run-manifest.js";

import type { AnalysisStatus, PaperSlot } from "@shared/analysis.js";
import { log } from "../logger.js";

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
  readonly context: Context;
  /**
   * Keep the run's totals as they are.
   *
   * A single-page retry repairs one page inside the current run; rewriting `pagesTotal` to
   * 1 would make a whole paper look like a one-page run. Set by `retryPage` only.
   */
  readonly preserveRunTotals?: boolean;
}

export interface RunProgress {
  readonly runId: string;
  readonly pagesTotal: number;
  readonly pagesDone: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly status: AnalysisStatus;
  /**
   * The page being worked on right now, or `null` between pages and at the end.
   *
   * Round 1 noted the shipped publishers always sent `null`, so the field could not tell a
   * renderer which page was in flight. The runner knows the answer — it is the page it is
   * admitting — so it reports it rather than leaving the consumer to guess.
   */
  readonly currentPageKey: string | null;
}

export interface AnalysisRunnerOptions {
  /** The open Harness for this session's SQLite file (contract §16b). */
  readonly harness: Harness;
  /** Pushed to the renderer as `analysis:progress` (Gate 3c owns the channel). */
  readonly onProgress?: (progress: RunProgress) => void;
  readonly onSettled?: (progress: RunProgress) => Promise<void>;
}

/**
 * Owns one session's run at a time.
 *
 * A second `start` while one is live is refused, not queued: two runs over one SQLite
 * file would write the same page addresses and the loser's work would be invisible.
 */
export class AnalysisRunner {
  #active: { runId: string; stop: boolean; done: Promise<void> } | null = null;

  constructor(private readonly options: AnalysisRunnerOptions) {}

  get isRunning(): boolean {
    return this.#active !== null;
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
    const active = { runId, stop: false, done: Promise.resolve() };
    this.#active = active;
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
  _release(active: { runId: string; stop: boolean; done: Promise<void> }): void {
    if (this.#active === active) this.#active = null;
  }

  /** The registry a Harness must be opened with, so the page task can be admitted. */
  static registry(): Registry {
    const registry = createRegistry();
    registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });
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
    active: { runId: string; stop: boolean; done: Promise<void> },
    input: StartRunInput,
    deps: PageTaskDeps,
  ): Promise<RunProgress> {
    const work = this.#run(input, deps).then(async (progress) => {
      await this.options.onSettled?.(progress);
      this.#publish(progress);
      return progress;
    });
    active.done = work.then(
      () => undefined,
      () => undefined,
    );

    try {
      return await work;
    } finally {
      this.#active = null;
      unregisterPageTaskDeps(String(input.conversationId));
    }
  }

  /** Ask the live run to stop after the page in flight. Committed pages are kept. */
  stop(): void {
    if (this.#active) this.#active.stop = true;
  }

  /** Wait for the live run to finish stopping. Resolves immediately when idle. */
  async waitForIdle(): Promise<void> {
    await this.#active?.done;
  }

  async #run(input: StartRunInput, deps: PageTaskDeps): Promise<RunProgress> {
    const { harness, context } = { harness: this.options.harness, context: input.context };

    registerPageTaskDeps(String(input.conversationId), deps);

    const pages: { pageKey: string; slot: PaperSlot; pageNumber: number }[] = [
      ...input.questionPages.map((pageNumber) => ({
        pageKey: pageKeyFor("question", pageNumber),
        slot: "question" as const,
        pageNumber,
      })),
      ...input.schemePages.map((pageNumber) => ({
        pageKey: pageKeyFor("scheme", pageNumber),
        slot: "scheme" as const,
        pageNumber,
      })),
    ];

    const root = await harness.conversation(input.conversationId, context);
    if (!root) throw new Error("the session conversation is not open");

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
      manifest.runId = input.runId;
      manifest.previous = previous;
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
    });

    let stopped = false;

    for (const page of pages) {
      if (this.#active?.stop) {
        stopped = true;
        break;
      }

      // Rule 17: a page already committed is never re-admitted, on any run.
      // Resume checks this run's OWN address: a page committed by a different run is not
      // this run's work and must not be mistaken for it.
      const committed = await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, page.pageKey), context);
      if (committed && committed.status === "committed") {
        continue;
      }

      // A persisted task for this page that already settled must be joined, not re-created:
      // re-creating it would re-pay for a reply the run already has.
      const progress = await this.#readProgress(harness, input, page.pageKey);
      if (this.#active?.stop) { stopped = true; break; }
      this.#publish(progress);
      const joined = await this.#joinLiveTask(harness, input, page, context);
      if (joined) {
        await this.#persistProgress(harness, input);
        continue;
      }

      await this.#admitAndSettle(harness, input, page);
      await this.#persistProgress(harness, input);
    }

    const final = await this.#finish(harness, input, stopped, pages.length);
    log.info("analysis.run.stop", stopped ? "Analysis run stopped" : "Analysis run finished", {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      runId: input.runId,
      pagesDone: final.pagesDone,
      pagesTotal: final.pagesTotal,
    });
    return final;
  }

  /**
   * Join a **live** persisted task for this page instead of creating a second one.
   *
   * On reopen, Durable's own persistence holds the task it was working on. Creating a fresh
   * task for every uncommitted page — the review's finding — left the old task running while
   * a duplicate was admitted for the same page, so one page could be paid for twice and the
   * completion counter could count it twice.
   *
   * Scope, stated honestly: this joins tasks Durable reports as live (`inspect()`). A task
   * that reached a terminal **faulted** or **aborted** state before the crash left no page
   * committed, and this method cannot enumerate terminal records (the installed `Harness`
   * exposes `inspect()` for live work, not a task scan; `scanTasks` exists only on a
   * transaction). Such a page is re-admitted, which is correct behaviour but *is* a re-pay,
   * and it is logged as `analysis.task.faulted_on_resume` when it is detected.
   */
  async #joinLiveTask(
    harness: Harness,
    input: StartRunInput,
    page: { pageKey: string; slot: PaperSlot; pageNumber: number },
    context: Context,
  ): Promise<boolean> {
    const inspection = await harness.inspect(context);
    const live = inspection.tasks.find((task) => {
      if (task.record.kind !== PAGE_TASK_KIND) return false;
      const taskInput = task.record.input as { runId?: unknown; pageKey?: unknown };
      return taskInput.runId === input.runId && taskInput.pageKey === page.pageKey;
    });
    if (!live) return false;

    // A live task for this page exists. Let Durable run it and wait for that same task
    // rather than admitting a duplicate.
    harness.resume();
    try {
      await harness.waitForTask(live.record.id as never, context);
    } catch (error) {
      // Round 3, finding 2: a failed join used to be swallowed and the run carried on as if the
      // page had been handled, so a page could be reported finished without ever being
      // processed. A join that does not settle is now a VISIBLE, recoverable failure: the page
      // is marked failed (so it can be retried) and the run states it did not complete it.
      await this.#settleJoinedFailure(harness, input, page, error);
      return true;
    }

    // A join can "succeed" without producing a page: the task may terminate faulted or aborted.
    // Check what it actually left behind before treating the page as done.
    const settled = await harness.snapshot(
      PageAnalysisDoc,
      pageDocKey(input.runId, page.pageKey),
      context,
    );
    if (settled?.status !== "committed" && settled?.status !== "failed") {
      await this.#settleJoinedFailure(
        harness,
        input,
        page,
        new Error(`the joined task for ${page.pageKey} settled without recording a page`),
      );
      return true;
    }

    log.info("analysis.task.joined", "Joined a live persisted page task", {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      runId: input.runId,
      pageKey: page.pageKey,
      status: settled.status,
    });
    return true;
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
  ): Promise<void> {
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
    if (existing?.status === "committed") return;

    // `settleFailure` only needs `commit`, so a minimal runtime is passed rather than a fake
    // task invocation. Nothing here can start, retry or signal a task.
    const runtime = {
      commit: (
        update: Parameters<typeof harness.commit>[0],
        commitContext: Context,
      ) => harness.commit(update, commitContext),
    } as unknown as Parameters<typeof recordPageFailure>[0];

    await recordPageFailure(
      runtime,
      input.context,
      {
        phase: "call",
        runId: input.runId,
        pageKey: page.pageKey,
        slot: page.slot,
        pageNumber: page.pageNumber,
        attempt: (existing?.attempts ?? 0) + 1,
        approach: existing?.producer ?? null,
        pageHeightPt: existing?.pageHeightPt ?? 0,
        textRuns: existing?.approachEvidence?.textRuns ?? 0,
      },
      {
        code: "page_failed",
        // Fixed, safe summary: never an arbitrary exception or provider string.
        message: "The page task did not settle; the page can be retried.",
        retryable: true,
        status: null,
      },
      { bitmap: null, reply: null },
      {
        // A real log sink, so the failure is reported instead of throwing into the catch below.
        logEvent: (event) => {
          log.info(event.event, "Page task event", {
            runId: input.runId,
            pageKey: event.pageKey,
            attempt: event.attempt,
            code: event.code,
          });
        },
        now: () => Date.now(),
      },
    ).catch((writeError: unknown) => {
      log.error("analysis.task.join_failed_record", "Could not record the failed page", writeError, {
        runId: input.runId,
        pageKey: page.pageKey,
      });
    });
  }

  async #admitAndSettle(
    harness: Harness,
    input: StartRunInput,
    page: { pageKey: string; slot: PaperSlot; pageNumber: number },
  ): Promise<void> {
    // How many attempts this page already has at this run's address. A repair therefore
    // continues the attempt sequence instead of colliding with attempt 1.
    const existing = await harness.snapshot(
      PageAnalysisDoc,
      pageDocKey(input.runId, page.pageKey),
      input.context,
    );
    const priorAttempts = existing?.attempts ?? 0;

    const id = await harness.commit(
      async (tx) =>
        tx.createTask(
          AnalyzePageTask,
          {
            runId: input.runId,
            pageKey: page.pageKey,
            slot: page.slot,
            pageNumber: page.pageNumber,
            priorAttempts,
          },
          { ownership: { kind: "conversation" }, conversationId: input.conversationId },
        ),
      input.context,
    );

    harness.resume();
    await harness.waitForTask(id as never, input.context);
  }

  /**
   * Persist the derived counters after each page, and publish them.
   *
   * Without this the projection stayed at zero until `#finish`, so `analysis:state` reported a
   * running analysis as having done nothing (found by the kill driver: 6 pages committed, state
   * read 0). Progress must be truthful DURING a run, not only at its end.
   */
  async #persistProgress(harness: Harness, input: StartRunInput): Promise<void> {
    const progress = await this.#readProgress(harness, input);
    await harness.commit(async (tx) => {
      const run = await tx.doc(RunStateDocToken, input.conversationId);
      run.pagesTotal = progress.pagesTotal;
      run.pagesDone = progress.pagesDone;
      run.pagesFailed = progress.pagesFailed;
      run.modelCalls = progress.modelCalls;
      run.status = "running";
    }, input.context).catch(() => undefined);
    this.#publish(progress);
  }

  /**
   * Recompute the run's counters from the committed pages of **this run**.
   *
   * Review round 2, finding 1: counters were incremented by each page settlement, so repairing
   * a failed page incremented `pagesDone` again and the run reported 4 done of 1 total. The
   * projection is now **derived**, which makes it impossible to drift: one page contributes
   * exactly one `pagesDone` no matter how many attempts it took, and `pagesFailed` counts the
   * pages whose CURRENT record is failed.
   *
   * `modelCalls` sums the attempts, which is what the endpoint would have charged.
   */
  async #readProgress(harness: Harness, input: StartRunInput, currentPageKey: string | null = null): Promise<RunProgress> {
    const run = await harness.snapshot(RunStateDocToken, input.conversationId, input.context);
    const totals = await this.#deriveTotals(harness, input);
    return {
      runId: input.runId,
      pagesTotal: totals.pagesTotal,
      pagesDone: totals.pagesDone,
      pagesFailed: totals.pagesFailed,
      modelCalls: totals.modelCalls,
      status: run?.status ?? "running",
      currentPageKey,
    };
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
  ): Promise<{ pagesTotal: number; pagesDone: number; pagesFailed: number; modelCalls: number }> {
    // The RUN's page set, not this call's selection: a one-page retry must still report the
    // whole paper (review round 2, finding 1).
    const runBefore = await harness.snapshot(RunStateDocToken, input.conversationId, input.context);
    const pageKeys =
      runBefore && runBefore.pageKeys.length > 0
        ? runBefore.pageKeys
        : [
            ...input.questionPages.map((pageNumber) => pageKeyFor("question", pageNumber)),
            ...input.schemePages.map((pageNumber) => pageKeyFor("scheme", pageNumber)),
          ];

    let pagesDone = 0;
    let pagesFailed = 0;
    let modelCalls = 0;

    for (const pageKey of pageKeys) {
      const page = await harness.snapshot(
        PageAnalysisDoc,
        pageDocKey(input.runId, pageKey),
        input.context,
      );
      if (!page) continue;
      // `pagesDone` counts pages that have reached a terminal state, which INCLUDES failures
      // (owner §23.1: "one page contributes one pagesDone regardless of attempts"). The UI shows
      // `done - failed` as successes, so a failed page is one processed page and the failure is
      // visible separately. Changing this to committed-only would silently redefine an approved
      // counter; the distinction the round-4 test needed is expressed through `pagesFailed`.
      pagesDone += 1;
      modelCalls += page.attempts;
      if (page.status === "failed") pagesFailed += 1;
    }

    // `pagesTotal` is the run's own recorded selection and never shrinks. A single-page retry
    // must not replace it with the retry's one-page selection — that is how the run came to
    // report "4 done / 1 total" (review round 2, finding 1).
    const run = await harness.snapshot(RunStateDocToken, input.conversationId, input.context);
    const pagesTotal = Math.max(run?.pagesTotal ?? 0, pagesDone);

    return { pagesTotal, pagesDone, pagesFailed, modelCalls };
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
      run.status = status;
      // Never shrink the recorded total: it belongs to the run, not to this call's selection.
      run.pagesTotal = Math.max(run.pagesTotal, totals.pagesTotal, pageCount);
      run.pagesDone = totals.pagesDone;
      run.pagesFailed = totals.pagesFailed;
      run.modelCalls = totals.modelCalls;
      run.finishedAt = Date.now();

      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.status = status;
    }, input.context);

    const final: RunProgress = {
      runId: input.runId,
      pagesTotal: Math.max(totals.pagesTotal, pageCount),
      pagesDone: totals.pagesDone,
      pagesFailed: totals.pagesFailed,
      modelCalls: totals.modelCalls,
      status,
      currentPageKey: null,
    };
    return final;
  }

  #publish(progress: RunProgress): void {
    this.options.onProgress?.(progress);
  }
}

/** Test-only: clear the per-invocation caches so a suite can simulate a restart. */
export const __resetRunnerCachesForTest = __resetInvocationCachesForTest;

/**
 * A synchronously held run slot.
 *
 * Round 6, finding 1: checking `isRunning` and later mutating session state were separate
 * operations with awaits between them, so a losing contender could corrupt the winner's page
 * selection before being refused. Holding a claim means the caller either owns the slot or has
 * changed nothing.
 */
export class RunClaim {
  #active: { runId: string; stop: boolean; done: Promise<void> } | null;

  constructor(
    private readonly runner: AnalysisRunner,
    active: { runId: string; stop: boolean; done: Promise<void> },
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
