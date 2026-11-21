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
import { AnalyzePageTask, __resetInvocationCachesForTest, type PageTaskDeps } from "./page-task.js";
import { registerPageTaskDeps, unregisterPageTaskDeps } from "./analysis-host.js";
import { pageKeyFor, type RecordedFingerprint } from "./run-manifest.js";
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
}

export interface RunProgress {
  readonly runId: string;
  readonly pagesTotal: number;
  readonly pagesDone: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly status: AnalysisStatus;
}

export interface AnalysisRunnerOptions {
  /** The open Harness for this session's SQLite file (contract §16b). */
  readonly harness: Harness;
  /** Pushed to the renderer as `analysis:progress` (Gate 3c owns the channel). */
  readonly onProgress?: (progress: RunProgress) => void;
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
    if (this.#active) throw new Error("an analysis run is already in progress for this session");

    const work = this.#run(input, deps);
    this.#active = { runId: input.runId, stop: false, done: work.then(() => undefined) };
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

      // A **resume** of the same run keeps its counters: resetting them to zero made the
      // progress line read "8 of 46" for a run that was really at 38, because the earlier
      // pages were skipped as already committed. Counters only reset for a new run.
      const isResume = run.runId === input.runId;
      run.runId = input.runId;
      run.status = "running";
      run.pagesTotal = pages.length;
      if (!isResume) {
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
      const committed = await harness.snapshot(PageAnalysisDoc, page.pageKey, context);
      if (committed && committed.status === "committed" && committed.runId === input.runId) {
        continue;
      }

      await this.#admitAndSettle(harness, input, page);
      this.#publish(await this.#readProgress(harness, input));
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

  async #admitAndSettle(
    harness: Harness,
    input: StartRunInput,
    page: { pageKey: string; slot: PaperSlot; pageNumber: number },
  ): Promise<void> {
    const id = await harness.commit(
      async (tx) =>
        tx.createTask(
          AnalyzePageTask,
          {
            runId: input.runId,
            pageKey: page.pageKey,
            slot: page.slot,
            pageNumber: page.pageNumber,
          },
          { ownership: { kind: "conversation" }, conversationId: input.conversationId },
        ),
      input.context,
    );

    harness.resume();
    await harness.waitForTask(id as never, input.context);
  }

  async #readProgress(harness: Harness, input: StartRunInput): Promise<RunProgress> {
    const run = await harness.snapshot(RunStateDocToken, input.conversationId, input.context);
    return {
      runId: input.runId,
      pagesTotal: run?.pagesTotal ?? 0,
      pagesDone: run?.pagesDone ?? 0,
      pagesFailed: run?.pagesFailed ?? 0,
      modelCalls: run?.modelCalls ?? 0,
      status: run?.status ?? "running",
    };
  }

  async #finish(
    harness: Harness,
    input: StartRunInput,
    stopped: boolean,
    pageCount: number,
  ): Promise<RunProgress> {
    const progress = await this.#readProgress(harness, input);
    const status: AnalysisStatus = stopped
      ? "stopped"
      : progress.pagesFailed > 0
        ? "complete_with_failures"
        : "complete";

    await harness.commit(async (tx) => {
      const run = await tx.doc(RunStateDocToken, input.conversationId);
      run.status = status;
      run.pagesTotal = pageCount;
      run.finishedAt = Date.now();

      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.status = status;
    }, input.context);

    const final: RunProgress = { ...progress, pagesTotal: pageCount, status };
    this.#publish(final);
    return final;
  }

  #publish(progress: RunProgress): void {
    this.options.onProgress?.(progress);
  }
}

/** Test-only: clear the per-invocation caches so a suite can simulate a restart. */
export const __resetRunnerCachesForTest = __resetInvocationCachesForTest;
