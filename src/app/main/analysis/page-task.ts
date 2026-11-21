/**
 * `AnalyzePage` — one checkpointed Durable Task per page (contract §3).
 *
 * The shape is forced by the crash requirement: a paper-level task whose checkpoint is
 * "pages done: 3" must re-derive its position on resume, and any bug in that derivation
 * re-pays for pages. A per-page task cannot, because the committed `PageAnalysis`
 * **is** the record that the page is done. Contract §3.2 measured this: 6 pages cost 7
 * calls across a kill — one re-paid page, never a finished one.
 *
 * Phases: `pick` → `call` → `validate` → `commit`.
 *
 * - `pick` is deterministic; it commits the chosen approach so a resumed page takes the
 *   same path instead of re-routing on different evidence.
 * - `call` is the only phase that spends anything. Its result lives in the invocation,
 *   never the checkpoint: a crash loses the reply, never a half-written page.
 * - `validate` retries a malformed reply inside the task up to the configured cap, then
 *   commits a **visible failure**, never a guess.
 * - `commit` writes the immutable page and the run counters in one commit.
 *
 * Credential lifetime: the task never sees a key. It asks the host for a call and gets
 * one classified reply back (see `page-model-caller.ts`).
 */

import { defineTask } from "@earendil-works/pi-durable";
import type {
  NextTaskState,
  RunningTask,
  TaskRuntime,
} from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { PageFlag, PageStatus } from "@shared/analysis.js";
import {
  PageAnalysisDoc,
  PageAttemptDocFamily,
  toBlockDocs,
  toFigureDocs,
  type PageAttemptDoc,
  type PageDoc,
} from "./analysis-docs.js";
import { decideApproach, type ProducerCapabilities } from "./page-routing.js";
import {
  classifyModelFailure,
  classifyValidationFailure,
  isRetryableCode,
  type ClassifiedFailure,
} from "./page-errors.js";
import {
  countObservations,
  parseReplyText,
  shouldFlagZeroAnchor,
  validateReply,
  type NormalisedPageContent,
} from "./page-validation.js";
import type { PageCallResult, PageModelCaller, PageModelTarget } from "./page-model-caller.js";
import { BitmapRejected, type PageBitmap } from "./bitmap-broker.js";
import { attemptDocKey, pageDocKey } from "./run-manifest.js";
import { pageTaskDeps } from "./analysis-host.js";
import type { RolePrompt } from "./role-prompt.js";

// --- task state -------------------------------------------------------------

/**
 * The durable checkpoint.
 *
 * Field names avoid `key`/`token` (contract §13: the redactor would blank their values).
 * A checkpoint holds only identity and progress — never a bitmap, a prompt body, a raw
 * reply, or a credential.
 */
interface PageTaskCommon {
  readonly runId: string;
  readonly pageKey: string;
  readonly slot: "question" | "scheme";
  readonly pageNumber: number;
  /** 1-based attempt. Incremented only when a retry is actually taken. */
  readonly attempt: number;
  /** The chosen path, recorded so a resumed page does not re-route. */
  readonly approach: "vision" | "digital" | null;
}

/**
 * A **discriminated union** per phase, which is what `defineTask` requires to narrow
 * each handler to its own checkpoint. Declaring one interface with a `phase` union
 * collapses every phase handler's checkpoint to `never`, so the union is load-bearing,
 * not stylistic.
 */
export type PageTaskState =
  | (PageTaskCommon & { readonly phase: "pick" })
  | (PageTaskCommon & { readonly phase: "call" })
  | (PageTaskCommon & { readonly phase: "validate" })
  | (PageTaskCommon & { readonly phase: "commit" });

export interface PageTaskInput {
  readonly runId: string;
  readonly pageKey: string;
  /**
   * How many attempts this page already has in this run, from earlier Tasks.
   *
   * `attempt` restarts at 1 in every Task, so without this a repair's first attempt would
   * write to the same attempt address as the original's first attempt and erase it
   * (review round 2, finding 1). The host supplies the count; the Task offsets from it.
   */
  readonly priorAttempts?: number;
  readonly slot: "question" | "scheme";
  readonly pageNumber: number;
}

export interface PageTaskResultValue {
  readonly pageKey: string;
  readonly status: PageStatus;
  readonly attempts: number;
  readonly flagCount: number;
}

// --- injected dependencies --------------------------------------------------

/** The only log events the page task emits; the sink projects them onto approved fields. */
export interface PageLogEvent {
  readonly event:
    | "analysis.task.start"
    | "analysis.task.retry"
    | "analysis.task.commit"
    | "analysis.page.zero_anchor"
    | "analysis.model.slow"
    | "analysis.page.low_confidence";
  readonly pageKey: string;
  readonly runId: string;
  readonly attempt: number;
  readonly code?: string;
  readonly ms?: number;
  readonly model?: string;
  readonly thinking?: string;
  readonly imageBytes?: number;
  readonly backoffMs?: number;
  readonly markCount?: number;
  readonly anchorCount?: number;
}

/** What the host resolves for the vision role, already merged from role settings. */
export interface ResolvedVisionTarget {
  readonly target: PageModelTarget;
  readonly modelId: string;
  readonly providerId: string;
  readonly thinking: string;
  readonly maxOutputTokens: number | null;
  readonly temperature: number | null;
}

/**
 * Everything the task needs from the host, and nothing else.
 *
 * Narrow on purpose: tests substitute this object, so retry, timeout, range and
 * fallback rules are exercised without a network or a real clock.
 */
export interface PageTaskDeps {
  readonly config: {
    readonly renderLongEdgePx: number;
    /** Hard per-call limit (contract §6). Enforced by the model caller's own deadline. */
    readonly timeoutMs: number;
    /** The threshold at which a still-pending call warns (contract §6). */
    readonly slowEndpointWarnMs: number;
    readonly retryCap: number;
    readonly backoffBaseMs: number;
    readonly backoffMaxMs: number;
    readonly lowConfidenceThreshold: number;
    readonly digitalTextRunMin: number;
  };
  readonly producers: ProducerCapabilities;
  /** Read the prompt fresh per invocation (contract §16e). */
  readonly loadPrompt: () => Promise<RolePrompt>;
  /** Resolve the effective vision target from role settings (contract §14). */
  readonly resolveTarget: () => Promise<ResolvedVisionTarget>;
  readonly caller: PageModelCaller;
  /** Obtain the page image; the host enforces the cap and the single fallback re-render. */
  readonly requestBitmap: (input: {
    readonly runId: string;
    readonly pageKey: string;
    readonly slot: "question" | "scheme";
    readonly pageNumber: number;
    readonly longEdgePx: number;
    readonly reason: "initial" | "fallback_after_cap";
  }) => Promise<PageBitmap>;
  /** Resolve a printed heading to a schema section id, else `"unspecified"`. */
  readonly resolveSectionTag: (rawHeading: string | null) => Promise<string>;
  /** Structured log line. Fixed messages only (contract §20). */
  readonly logEvent: (event: PageLogEvent) => void;
  /** Sleep, injectable so tests never wait out real backoff. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Clock, injectable so commit timestamps are deterministic in tests. */
  readonly now?: () => number;
}


/** Durable's runtime for this task's definition. */
type PageRuntime = TaskRuntime<PageTaskInput, PageTaskState, PageTaskResultValue, object>;
/** A live invocation of this task, at any phase. */
type PageRunningTask = RunningTask<PageTaskInput, PageTaskState, PageTaskResultValue>;

// --- per-invocation caches --------------------------------------------------

/**
 * Bitmaps and replies are megabytes of image data and raw model output. Neither may be
 * persisted (contract §20.2), so they live in the invocation and are keyed by task id.
 * If a restart empties them the task re-enters `call` **and says so**, which is what
 * keeps the at-most-one-page re-payment bound honest (rule 17).
 */
interface HeldCall {
  readonly bitmap: PageBitmap;
  readonly prompt: RolePrompt;
  readonly resolved: ResolvedVisionTarget;
  readonly reply: PageCallResult;
}
interface HeldContent {
  readonly content: NormalisedPageContent;
  readonly sectionTag: string;
  readonly flags: readonly PageFlag[];
  readonly held: HeldCall;
}

const invocationBitmaps = new Map<number, PageBitmap>();
const invocationCalls = new Map<number, HeldCall>();
const invocationContents = new Map<number, HeldContent>();

/** Test-only: empty the invocation caches so a suite can simulate a process restart. */
export function __resetInvocationCachesForTest(): void {
  invocationBitmaps.clear();
  invocationCalls.clear();
  invocationContents.clear();
}

// --- deps access ------------------------------------------------------------

function depsOf(runtime: PageRuntime): PageTaskDeps {
  // Host dependencies are registered per conversation by the run that owns the storage
  // (see `analysis-host.ts` for why `HarnessOptions.settings` cannot carry them).
  return pageTaskDeps(String(runtime.conversationId));
}

// --- the task ---------------------------------------------------------------

export const AnalyzePageTask = defineTask<PageTaskInput, PageTaskState, PageTaskResultValue>({
  name: "spm.analysis.page",
  version: 1,
  initial: (input) => ({
    phase: "pick",
    runId: input.runId,
    pageKey: input.pageKey,
    slot: input.slot,
    pageNumber: input.pageNumber,
    // Offset by the attempts already recorded, so evidence accumulates and never collides.
    attempt: (typeof input.priorAttempts === "number" ? input.priorAttempts : 0) + 1,
    approach: null,
  }),
  phases: {
    // --- pick ---------------------------------------------------------------
    pick: async (task, runtime, context) => {
      const deps = depsOf(runtime);
      const checkpoint = task.state.checkpoint;

      let bitmap: PageBitmap;
      try {
        bitmap = await deps.requestBitmap({
          runId: checkpoint.runId,
          pageKey: checkpoint.pageKey,
          slot: checkpoint.slot,
          pageNumber: checkpoint.pageNumber,
          longEdgePx: deps.config.renderLongEdgePx,
          reason: "initial",
        });
      } catch (error) {
        // An absent or oversized bitmap is terminal: re-rendering the same page would
        // produce the same bytes, so a retry would only re-pay.
        const code = error instanceof BitmapRejected && error.code === "too_large"
          ? "image_too_large"
          : "page_failed";
        await settleFailure(runtime, context, checkpoint, {
          code,
          message:
            code === "image_too_large"
              ? "The page image was still too large after one re-render."
              : "The page image could not be obtained.",
          retryable: false,
          status: null,
        }, { bitmap: null, reply: null }, deps);
        return;
      }

      const decision = decideApproach({
        textRuns: bitmap.textRuns,
        digitalTextRunMin: deps.config.digitalTextRunMin,
        producers: deps.producers,
      });

      invocationBitmaps.set(task.id as unknown as number, bitmap);

      await runtime.commit(
        (): NextTaskState<PageTaskState, PageTaskResultValue> => ({
          status: "running",
          checkpoint: { ...checkpoint, phase: "call", approach: decision.approach },
        }),
        context,
      );
    },

    // --- call ---------------------------------------------------------------
    call: async (task, runtime, context) => {
      const deps = depsOf(runtime);
      const checkpoint = task.state.checkpoint;
      const taskId = task.id as unknown as number;
      const bitmap = invocationBitmaps.get(taskId);

      if (!bitmap) {
        // A restart lost the bitmap (it was never persisted). Re-route: a render, never
        // a model call, so the re-payment bound is unaffected.
        await runtime.commit(
          (): NextTaskState<PageTaskState, PageTaskResultValue> => ({
            status: "running",
            checkpoint: { ...checkpoint, phase: "pick" },
          }),
          context,
        );
        return;
      }

      let prompt: RolePrompt;
      try {
        prompt = await deps.loadPrompt();
      } catch {
        await settleFailure(runtime, context, checkpoint, {
          code: "missing_role_prompt",
          message: "The vision role prompt could not be found.",
          retryable: false,
          status: null,
        }, { bitmap, reply: null }, deps);
        return;
      }

      let resolved: ResolvedVisionTarget;
      try {
        resolved = await deps.resolveTarget();
      } catch {
        await settleFailure(runtime, context, checkpoint, {
          code: "missing_model",
          message: "No vision model is assigned.",
          retryable: false,
          status: null,
        }, { bitmap, reply: null }, deps);
        return;
      }

      deps.logEvent({
        event: "analysis.task.start",
        pageKey: checkpoint.pageKey,
        runId: checkpoint.runId,
        attempt: checkpoint.attempt,
        model: resolved.modelId,
        thinking: resolved.thinking,
        imageBytes: bitmap.bytes.byteLength,
      });

      let reply: PageCallResult | null = null;
      let thrown: unknown = null;
      try {
        reply = await deps.caller.call(resolved.target, {
          // Incognito cross-slot material by construction: this input has no field for
          // it, so scheme analysis cannot see question-paper marks (contract §16h).
          promptText: prompt.text,
          image: {
            bytes: bitmap.bytes,
            mimeType: bitmap.mimeType,
            pixelWidth: bitmap.pixelWidth,
            pixelHeight: bitmap.pixelHeight,
          },
          slot: checkpoint.slot,
          pageNumber: checkpoint.pageNumber,
          // Task cancellation and the per-call deadline are different events; the caller
          // owns the deadline so a stalled provider is bounded even if nothing else fires.
          signal: runtime.signal,
          timeoutMs: deps.config.timeoutMs,
          slowWarnMs: deps.config.slowEndpointWarnMs,
          onSlow: (elapsedMs) => {
            // Fires WHILE the call is pending, which is the only time a slow warning is
            // useful; the old code warned only after a call had already finished.
            deps.logEvent({
              event: "analysis.model.slow",
              pageKey: checkpoint.pageKey,
              runId: checkpoint.runId,
              attempt: checkpoint.attempt,
              ms: elapsedMs,
            });
          },
        });
      } catch (error) {
        thrown = error;
      }

      if (reply && reply.status !== null && reply.status >= 400) {
        const failure = classifyModelFailure({
          errorMessage: reply.errorMessage,
          thrown: null,
          aborted: false,
          timedOut: reply.timedOut,
          status: reply.status,
        });
        await advanceOrSettle(task, runtime, context, failure, { bitmap, prompt, resolved, reply }, deps);
        return;
      }

      if (thrown !== null || reply === null || reply.stopReason !== "stop") {
        const failure = classifyModelFailure({
          errorMessage: reply?.errorMessage ?? null,
          thrown,
          // A deadline hit is a timeout; a stopped run is not a timeout. The caller tells
          // us which, because both look like an aborted signal from here.
          aborted: runtime.signal.aborted,
          timedOut: reply?.timedOut ?? false,
          status: reply?.status ?? null,
        });
        await advanceOrSettle(
          task,
          runtime,
          context,
          failure,
          reply === null ? null : { bitmap, prompt, resolved, reply },
          deps,
        );
        return;
      }

      invocationCalls.set(taskId, { bitmap, prompt, resolved, reply });

      await runtime.commit(
        (): NextTaskState<PageTaskState, PageTaskResultValue> => ({
          status: "running",
          checkpoint: { ...checkpoint, phase: "validate" },
        }),
        context,
      );
    },

    // --- validate -----------------------------------------------------------
    validate: async (task, runtime, context) => {
      const deps = depsOf(runtime);
      const checkpoint = task.state.checkpoint;
      const taskId = task.id as unknown as number;
      const held = invocationCalls.get(taskId);

      if (!held) {
        // A restart between `call` and `validate`: the reply was never committed, so it
        // is gone. This is the one page that may be paid for twice (contract §3.2).
        await runtime.commit(
          (): NextTaskState<PageTaskState, PageTaskResultValue> => ({
            status: "running",
            checkpoint: { ...checkpoint, phase: "call" },
          }),
          context,
        );
        return;
      }

      const parsed = parseReplyText(held.reply.text);
      if (!parsed.ok) {
        const failure = classifyValidationFailure(parsed.issue.code);
        await advanceOrSettle(task, runtime, context, failure, held, deps);
        return;
      }

      const validated = validateReply(parsed.value, {
        pageKey: checkpoint.pageKey,
        slot: checkpoint.slot,
      });
      if (!validated.ok) {
        const failure = classifyValidationFailure(validated.issue.code);
        await advanceOrSettle(task, runtime, context, failure, held, deps);
        return;
      }

      const flags: PageFlag[] = [];
      if (shouldFlagZeroAnchor(checkpoint.slot, validated.value)) {
        // Owner guardrail §19.2: commit with a visible warning, never a page error.
        flags.push("zero_anchor_scheme");
        deps.logEvent({
          event: "analysis.page.zero_anchor",
          pageKey: checkpoint.pageKey,
          runId: checkpoint.runId,
          attempt: checkpoint.attempt,
          markCount: countObservations(validated.value.blocks),
          anchorCount: 0,
        });
      }
      if (validated.value.confidence < deps.config.lowConfidenceThreshold) {
        // Warning, not retry (contract §6): below every measured value (0.92–0.99).
        flags.push("low_confidence");
        deps.logEvent({
          event: "analysis.page.low_confidence",
          pageKey: checkpoint.pageKey,
          runId: checkpoint.runId,
          attempt: checkpoint.attempt,
        });
      }

      const sectionTag = await deps.resolveSectionTag(validated.value.sectionHeading);
      invocationContents.set(taskId, {
        content: validated.value,
        sectionTag,
        flags,
        held,
      });

      await runtime.commit(
        (): NextTaskState<PageTaskState, PageTaskResultValue> => ({
          status: "running",
          checkpoint: { ...checkpoint, phase: "commit" },
        }),
        context,
      );
    },

    // --- commit -------------------------------------------------------------
    commit: async (task, runtime, context) => {
      const deps = depsOf(runtime);
      const checkpoint = task.state.checkpoint;
      const taskId = task.id as unknown as number;
      const ready = invocationContents.get(taskId);

      if (!ready) {
        // Validated content is never stored before this commit, so a restart here must
        // re-ask the model. Reported, not hidden: this page may be re-paid once.
        await runtime.commit(
          (): NextTaskState<PageTaskState, PageTaskResultValue> => ({
            status: "running",
            checkpoint: { ...checkpoint, phase: "call" },
          }),
          context,
        );
        return;
      }

      const now = deps.now ? deps.now() : Date.now();
      const page = buildPageDoc({
        runId: checkpoint.runId,
        pageKey: checkpoint.pageKey,
        slot: checkpoint.slot,
        pageNumber: checkpoint.pageNumber,
        approach: checkpoint.approach ?? "vision",
        attempt: checkpoint.attempt,
        content: ready.content,
        sectionTag: ready.sectionTag,
        flags: ready.flags,
        prompt: ready.held.prompt,
        resolved: ready.held.resolved,
        reply: ready.held.reply,
        bitmap: ready.held.bitmap,
        committedAt: now,
      });

      await runtime.commit(
        async (tx) => {
          // Run-scoped address: a later run must not overwrite this evidence.
          const doc = await tx.doc(
            PageAnalysisDoc,
            pageDocKey(checkpoint.runId, checkpoint.pageKey),
            checkpoint.pageKey,
          );
          Object.assign(doc, page);

          // Attempt evidence at an immutable address (review round 2, finding 1). A repair
          // replaces the CURRENT page but can never erase the record that an earlier attempt
          // failed, so both the outcome and its history survive.
          const attemptDoc = await tx.doc(
            PageAttemptDocFamily,
            attemptDocKey(pageDocKey(checkpoint.runId, checkpoint.pageKey), checkpoint.attempt),
            checkpoint.pageKey,
          );
          Object.assign(attemptDoc, {
            pageKey: checkpoint.pageKey,
            runId: checkpoint.runId,
            slot: checkpoint.slot,
            pageNumber: checkpoint.pageNumber,
            attempt: checkpoint.attempt,
            status: page.status,
            errorCode: page.error?.code ?? null,
            modelId: page.modelId,
            latencyMs: page.latencyMs,
            inputTokens: page.usage.inputTokens,
            outputTokens: page.usage.outputTokens,
            committedAt: page.committedAt,
          } satisfies PageAttemptDoc);

          // Counters are NOT incremented here. `RunStateDoc` is a projection recomputed from
          // the committed pages by the runner, so a repaired page cannot be counted twice.

          return {
            status: "terminal" as const,
            outcome: {
              status: "completed" as const,
              result: {
                pageKey: checkpoint.pageKey,
                status: page.status,
                attempts: checkpoint.attempt,
                flagCount: ready.flags.length,
              },
            },
          };
        },
        context,
      );

      deps.logEvent({
        event: "analysis.task.commit",
        pageKey: checkpoint.pageKey,
        runId: checkpoint.runId,
        attempt: checkpoint.attempt,
        ms: ready.held.reply.latencyMs,
      });

      invocationBitmaps.delete(taskId);
      invocationCalls.delete(taskId);
      invocationContents.delete(taskId);
    },
  },

  abort: async (task, runtime, context) => {
    // An aborted page keeps no partial data: nothing was committed, so nothing is kept.
    await runtime.commit(
      (): NextTaskState<PageTaskState, PageTaskResultValue> => ({
        status: "terminal",
        outcome: { status: "aborted" },
      }),
      context,
    );
    invocationBitmaps.delete(task.id as unknown as number);
    invocationCalls.delete(task.id as unknown as number);
    invocationContents.delete(task.id as unknown as number);
  },
});

// --- retry / settlement -----------------------------------------------------


/**
 * Take a retry inside the cap, or settle the page as a failure.
 *
 * `retryCap: 2` means at most three attempts total (the first plus two retries), which
 * is the shape the contract priced: 2 s + 4 s of backoff against a 43.8 s median page.
 */
async function advanceOrSettle(
  task: PageRunningTask,
  runtime: PageRuntime,
  context: Context,
  failure: ClassifiedFailure,
  held: HeldCall | null,
  deps: PageTaskDeps,
): Promise<void> {
  const checkpoint = task.state.checkpoint;
  const attemptsUsed = checkpoint.attempt;

  if (!failure.retryable || !isRetryableCode(failure.code) || attemptsUsed > deps.config.retryCap) {
    await settleFailure(runtime, context, checkpoint, failure, {
      bitmap: held?.bitmap ?? null,
      reply: held?.reply ?? null,
    }, deps);
    return;
  }

  // A 429 may ask for a specific wait. Honour it, but never beyond `backoffMaxMs`:
  // an unbounded server hint would stall the run, and the cap is the owner's ceiling
  // for how long one page may be delayed (contract §6).
  const hinted = failure.status === 429 ? held?.reply.retryAfterMs ?? null : null;
  const backoffMs = Math.min(
    hinted ?? deps.config.backoffBaseMs * 2 ** (attemptsUsed - 1),
    deps.config.backoffMaxMs,
  );

  deps.logEvent({
    event: "analysis.task.retry",
    pageKey: checkpoint.pageKey,
    runId: checkpoint.runId,
    attempt: attemptsUsed,
    code: failure.code,
    backoffMs,
  });

  await runtime.commit(
    async (tx) => {
      // Record the FAILED attempt before moving on. Without this only the final attempt left
      // evidence, so "preserve every attempt" was true only for the last one
      // (review round 2, finding 1).
      const attemptDoc = await tx.doc(
        PageAttemptDocFamily,
        attemptDocKey(pageDocKey(checkpoint.runId, checkpoint.pageKey), attemptsUsed),
        checkpoint.pageKey,
      );
      Object.assign(attemptDoc, {
        pageKey: checkpoint.pageKey,
        runId: checkpoint.runId,
        slot: checkpoint.slot,
        pageNumber: checkpoint.pageNumber,
        attempt: attemptsUsed,
        status: "failed" as const,
        errorCode: failure.code,
        modelId: "",
        latencyMs: held?.reply?.latencyMs ?? 0,
        inputTokens: held?.reply?.usage.inputTokens ?? 0,
        outputTokens: held?.reply?.usage.outputTokens ?? 0,
        committedAt: deps.now ? deps.now() : Date.now(),
      } satisfies PageAttemptDoc);

      return {
        status: "running" as const,
        checkpoint: { ...checkpoint, phase: "call", attempt: attemptsUsed + 1 },
      };
    },
    context,
  );

  const sleep = deps.sleep ?? defaultSleep;
  await sleep(backoffMs, runtime.signal);
}

/**
 * Store a settled page failure as a committed record.
 *
 * A failure is data, not an exception: it is visible, addressable and individually
 * re-runnable without touching committed pages (decisions §3).
 */
/**
 * Record a page as failed, outside a task.
 *
 * Exported for the runner: when a joined task cannot settle (round 3, finding 2), the page must
 * still get a truthful, retryable record. Reusing this function keeps the document shape in one
 * place, so a runner-written failure cannot drift from a task-written one.
 */
export async function recordPageFailure(
  runtime: PageRuntime,
  context: Context,
  checkpoint: PageTaskState,
  failure: ClassifiedFailure,
  held: { bitmap: PageBitmap | null; reply: PageCallResult | null },
  /**
   * Only the two facilities `settleFailure` actually uses.
   *
   * The previous signature demanded a full `PageTaskDeps`, so the runner had to cast a partial
   * object into it — and `settleFailure` then called the missing `logEvent`, threw, and had its
   * error swallowed by a `.catch`. Naming the real dependency removes both the cast and the
   * silent failure (review round 4).
   */
  deps: {
    readonly logEvent: PageTaskDeps["logEvent"];
    readonly now?: PageTaskDeps["now"];
  },
): Promise<void> {
  // `settleFailure` reads only these fields, so this is the whole dependency surface.
  return settleFailure(runtime, context, checkpoint, failure, held, deps as PageTaskDeps);
}

async function settleFailure(
  runtime: PageRuntime,
  context: Context,
  checkpoint: PageTaskState,
  failure: ClassifiedFailure,
  held: { bitmap: PageBitmap | null; reply: PageCallResult | null },
  deps: PageTaskDeps,
): Promise<void> {
  const now = deps.now ? deps.now() : Date.now();

  await runtime.commit(
    async (tx) => {
      const doc = await tx.doc(
        PageAnalysisDoc,
        pageDocKey(checkpoint.runId, checkpoint.pageKey),
        checkpoint.pageKey,
      );
      Object.assign(doc, {
        pageKey: checkpoint.pageKey,
        runId: checkpoint.runId,
        slot: checkpoint.slot,
        pageNumber: checkpoint.pageNumber,
        producer: checkpoint.approach ?? "vision",
        status: "failed",
        approachEvidence: { textRuns: held.bitmap?.textRuns ?? 0 },
        transcript: "",
        sectionHeading: null,
        sectionTag: "unspecified",
        blocks: [],
        figures: [],
        confidence: 0,
        prompt: { promptHash: "", promptSource: "bundled" },
        modelId: "",
        providerId: "",
        renderSettings: {
          longEdgePx: held.bitmap?.longEdgePx ?? 0,
          pixelWidth: held.bitmap?.pixelWidth ?? 0,
          pixelHeight: held.bitmap?.pixelHeight ?? 0,
          mimeType: held.bitmap?.mimeType ?? "image/png",
          encodedBytes: held.bitmap?.bytes.byteLength ?? 0,
        },
        requestSettings: { thinking: "", maxOutputTokens: null, temperature: null },
        usage: held.reply?.usage ?? {
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          cost: null,
        },
        latencyMs: held.reply?.latencyMs ?? 0,
        attempts: checkpoint.attempt,
        flags: [],
        error: { code: failure.code, message: failure.message },
        committedAt: now,
      } satisfies PageDoc);

      const attemptDoc = await tx.doc(
        PageAttemptDocFamily,
        attemptDocKey(pageDocKey(checkpoint.runId, checkpoint.pageKey), checkpoint.attempt),
        checkpoint.pageKey,
      );
      Object.assign(attemptDoc, {
        pageKey: checkpoint.pageKey,
        runId: checkpoint.runId,
        slot: checkpoint.slot,
        pageNumber: checkpoint.pageNumber,
        attempt: checkpoint.attempt,
        status: "failed" as const,
        errorCode: failure.code,
        modelId: "",
        latencyMs: held.reply?.latencyMs ?? 0,
        inputTokens: held.reply?.usage.inputTokens ?? 0,
        outputTokens: held.reply?.usage.outputTokens ?? 0,
        committedAt: now,
      } satisfies PageAttemptDoc);

      // Counters are derived by the runner, not incremented here (see the success path).

      return {
        status: "terminal" as const,
        outcome: {
          status: "completed" as const,
          result: {
            pageKey: checkpoint.pageKey,
            status: "failed" as const,
            attempts: checkpoint.attempt,
            flagCount: 0,
          },
        },
      };
    },
    context,
  );

  deps.logEvent({
    event: "analysis.task.commit",
    pageKey: checkpoint.pageKey,
    runId: checkpoint.runId,
    attempt: checkpoint.attempt,
    code: failure.code,
  });
}

function buildPageDoc(input: {
  runId: string;
  pageKey: string;
  slot: "question" | "scheme";
  pageNumber: number;
  approach: "vision" | "digital";
  attempt: number;
  content: NormalisedPageContent;
  sectionTag: string;
  flags: readonly PageFlag[];
  prompt: RolePrompt;
  resolved: ResolvedVisionTarget;
  reply: PageCallResult;
  bitmap: PageBitmap;
  committedAt: number;
}): PageDoc {
  return {
    pageKey: input.pageKey,
    runId: input.runId,
    slot: input.slot,
    pageNumber: input.pageNumber,
    producer: input.approach,
    status: "committed",
    approachEvidence: { textRuns: input.bitmap.textRuns },
    transcript: input.content.transcript,
    sectionHeading: input.content.sectionHeading,
    sectionTag: input.sectionTag,
    blocks: toBlockDocs(input.content.blocks as unknown as readonly import("@shared/analysis.js").PageBlock[]),
    figures: toFigureDocs(input.content.figures as unknown as readonly import("@shared/analysis.js").FigureRef[]),
    confidence: input.content.confidence,
    prompt: { promptHash: input.prompt.promptHash, promptSource: input.prompt.source },
    modelId: input.resolved.modelId,
    providerId: input.resolved.providerId,
    renderSettings: {
      longEdgePx: input.bitmap.longEdgePx,
      pixelWidth: input.bitmap.pixelWidth,
      pixelHeight: input.bitmap.pixelHeight,
      mimeType: input.bitmap.mimeType,
      encodedBytes: input.bitmap.bytes.byteLength,
    },
    requestSettings: {
      thinking: input.resolved.thinking,
      maxOutputTokens: input.resolved.maxOutputTokens,
      temperature: input.resolved.temperature,
    },
    usage: input.reply.usage,
    latencyMs: input.reply.latencyMs,
    attempts: input.attempt,
    flags: [...input.flags],
    error: null,
    committedAt: input.committedAt,
  };
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}
