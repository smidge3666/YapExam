import { setTimeout as delay } from "node:timers/promises";
import type { Tx } from "@earendil-works/pi-durable";
import { loadDefinitionHelpers } from "../durable.js";
import type { PageFlag, PageStatus, PaperSlot } from "@shared/analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily, type PageDoc } from "./analysis-docs.js";
import { pageTaskDeps } from "./analysis-host.js";
import type { AnalysisConfig } from "./analysis-config.js";
import { BitmapRejected, type BitmapRequest, type PageBitmap } from "./bitmap-broker.js";
import {
  classify,
  classifyModelFailure,
  classifyValidationFailure,
  type ClassifiedFailure,
} from "./page-errors.js";
import type { PageCallResult, PageModelCaller, PageModelTarget } from "./page-model-caller.js";
import { parseVisionPage, zeroAnchors, type QuestionNeighbours } from "./page-validation.js";
import type { RolePrompt } from "./role-prompt.js";
import { attemptDocKey, pageDocKey, pageKeyFor, parsePageKey } from "./run-manifest.js";

export interface PageTaskInput {
  runId: string;
  pageKey: string;
  slot: PaperSlot;
  pageNumber: number;
  priorAttempts?: number;
}
export type PageTaskState = { phase: "call"; attempt: number };
export interface PageTaskResultValue {
  pageKey: string;
  status: PageStatus;
  attempts: number;
  flagCount: number;
}
export interface PageLogEvent {
  event:
    | "analysis.task.start"
    | "analysis.task.retry"
    | "analysis.task.commit"
    | "analysis.page.zero_anchor"
    | "analysis.page.low_confidence"
    | "analysis.model.slow";
  pageKey: string;
  runId: string;
  attempt: number;
  code?: string;
  status?: PageStatus;
  usage?: PageDoc["usage"];
  validationCheck?: string;
  ms?: number;
  model?: string;
  thinking?: string;
  imageBytes?: number;
  backoffMs?: number;
  markCount?: number;
  anchorCount?: number;
}
export interface ResolvedVisionTarget {
  target: PageModelTarget;
  modelId: string;
  providerId: string;
  thinking: string;
  maxOutputTokens: number | null;
  temperature: number | null;
}
export interface PageTaskDeps {
  config: Pick<
    AnalysisConfig,
    | "renderLongEdgePx"
    | "timeoutMs"
    | "slowEndpointWarnMs"
    | "retryCap"
    | "backoffBaseMs"
    | "backoffMaxMs"
    | "lowConfidenceThreshold"
  >;
  loadPrompt(): Promise<RolePrompt>;
  resolveTarget(): Promise<ResolvedVisionTarget>;
  caller: PageModelCaller;
  requestBitmap(request: BitmapRequest): Promise<PageBitmap>;
  resolveSectionTag(heading: string | null): Promise<string>;
  logEvent(event: PageLogEvent): void;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  now?(): number;
}

export function initialPage({ runId, pageKey, slot, pageNumber }: PageTaskInput, attempts: number): PageDoc {
  return { ...PageAnalysisDoc.definition.initial(pageKey), runId, pageKey, slot, pageNumber, attempts };
}
async function writeAttempt(tx: Tx, page: PageDoc) {
  const address = attemptDocKey(pageDocKey(page.runId, page.pageKey), page.attempts);
  Object.assign(await tx.doc(PageAttemptDocFamily, address, page.pageKey), {
    pageKey: page.pageKey,
    runId: page.runId,
    slot: page.slot,
    pageNumber: page.pageNumber,
    attempt: page.attempts,
    status: page.status,
    errorCode: page.error?.code ?? null,
    modelId: page.modelId,
    latencyMs: page.latencyMs,
    inputTokens: page.usage.inputTokens,
    outputTokens: page.usage.outputTokens,
    committedAt: page.committedAt,
  });
}
export async function writePage(tx: Tx, page: PageDoc) {
  await writeAttempt(tx, page);
  Object.assign(await tx.doc(PageAnalysisDoc, pageDocKey(page.runId, page.pageKey), page.pageKey), page);
}

/** Bytes, prompts and raw replies exist only on this invocation's stack. Only the next attempt
 * number survives a crash. The page result and terminal task state share one transaction. */
const { defineTask } = await loadDefinitionHelpers();

export function createAnalyzePageTask(host: (conversationId: string) => PageTaskDeps) {
  return defineTask<PageTaskInput, PageTaskState, PageTaskResultValue>({
    name: "spm.analysis.page",
    version: 1,
    initial: (input) => ({ phase: "call", attempt: (input.priorAttempts ?? 0) + 1 }),
    phases: {
      call: async (task, runtime, context) => {
        const { runId, pageKey, slot, pageNumber, priorAttempts = 0 } = task.input;
        const { attempt } = task.state.checkpoint;
        const deps = host(String(runtime.conversationId));
        const { config } = deps;
        const event = (name: PageLogEvent["event"], fields: Partial<PageLogEvent> = {}) =>
          deps.logEvent({ event: name, runId, pageKey, attempt, ...fields });
        let page = initialPage(task.input, attempt);
        let retryAfterMs: number | null = null;
        let reportedUsage = false;
        let validationCheck: string | undefined;
        const extract = async (): Promise<ClassifiedFailure | null> => {
          let bitmap: PageBitmap;
          try {
            bitmap = await deps.requestBitmap({
              runId,
              pageKey,
              slot,
              pageNumber,
              longEdgePx: config.renderLongEdgePx,
              reason: "initial",
            });
          } catch (error) {
            const failure = classify(
              error instanceof BitmapRejected && error.code === "too_large"
                ? "image_too_large"
                : "page_failed",
            );
            return { ...failure, retryable: false };
          }
          page = {
            ...page,
            renderSettings: {
              longEdgePx: bitmap.longEdgePx,
              pixelWidth: bitmap.pixelWidth,
              pixelHeight: bitmap.pixelHeight,
              mimeType: bitmap.mimeType,
              encodedBytes: bitmap.bytes.byteLength,
            },
          };
          let prompt: RolePrompt, resolved: ResolvedVisionTarget;
          try {
            prompt = await deps.loadPrompt();
          } catch {
            return classify("missing_role_prompt");
          }
          page = { ...page, prompt: { promptHash: prompt.promptHash, promptSource: prompt.source } };
          try {
            resolved = await deps.resolveTarget();
          } catch {
            return classify("missing_model");
          }
          const { modelId, providerId, thinking, maxOutputTokens, temperature } = resolved;
          page = {
            ...page,
            modelId,
            providerId,
            requestSettings: { thinking, maxOutputTokens, temperature },
          };

          // Also runs on Continue of an already-admitted task. Never search backwards across a
          // failed or excluded page, nor across runs or slots.
          const manifest = await runtime.snapshot(AnalysisManifestDoc, context);
          const previousKey = pageKeyFor(slot, pageNumber - 1);
          const previous =
            pageNumber > 1 && manifest?.runId === runId && manifest.pageKeys.includes(previousKey)
              ? await runtime.snapshot(PageAnalysisDoc, pageDocKey(runId, previousKey), context)
              : undefined;
          event("analysis.task.start", { model: modelId, thinking, imageBytes: bitmap.bytes.byteLength });
          let reply: PageCallResult;
          try {
            reply = await deps.caller.call(resolved.target, {
              promptText: prompt.text,
              slot,
              pageNumber,
              previousOpenUnitId: previous?.status === "committed" ? previous.openUnitAtPageEnd : null,
              previousSectionHeading: previous?.status === "committed" ? previous.sectionHeading : null,
              ...(slot === "question" && previous?.status === "committed" && previous.sectionInstruction !== undefined
                ? { previousSectionInstruction: previous.sectionInstruction } : {}),
              image: {
                bytes: bitmap.bytes,
                mimeType: bitmap.mimeType,
                pixelWidth: bitmap.pixelWidth,
                pixelHeight: bitmap.pixelHeight,
              },
              signal: runtime.signal,
              timeoutMs: config.timeoutMs,
              slowWarnMs: config.slowEndpointWarnMs,
              onSlow: (ms) => event("analysis.model.slow", { ms }),
            });
          } catch (thrown) {
            return classifyModelFailure({
              thrown,
              errorMessage: null,
              status: null,
              timedOut: false,
              aborted: runtime.signal.aborted,
            });
          }
          page = { ...page, usage: reply.usage, latencyMs: reply.latencyMs };
          reportedUsage = true;
          if (reply.stopReason !== "stop" || (reply.status ?? 0) >= 400) {
            retryAfterMs = reply.status === 429 ? reply.retryAfterMs : null;
            return classifyModelFailure({ ...reply, thrown: null, aborted: runtime.signal.aborted });
          }
          // Ordering bounds (unlike model context) survive selection gaps and failures.
          // Check the upper bound too: a retry may fill a hole between committed pages.
          const neighbours: QuestionNeighbours = {};
          if (slot === "question" && manifest?.runId === runId) {
            const numbers = manifest.pageKeys.map(parsePageKey)
              .flatMap(key => key?.slot === "question" ? [key.pageNumber] : []).sort((a, b) => a - b);
            for (const side of ["before", "after"] as const) {
              const candidates = side === "before" ? numbers.filter(n => n < pageNumber).reverse() : numbers.filter(n => n > pageNumber);
              for (const n of candidates) {
                const bound = n === pageNumber - 1 ? previous : await runtime.snapshot(
                  PageAnalysisDoc, pageDocKey(runId, pageKeyFor(slot, n)), context);
                if (bound?.status === "committed" && bound.units.length) {
                  neighbours[side] = { page: bound, adjacent: Math.abs(n - pageNumber) === 1 };
                  break;
                }
              }
            }
          }
          const parsed = parseVisionPage(reply.text, slot, neighbours);
          if (!parsed.ok) {
            validationCheck = parsed.checkName;
            return classifyValidationFailure(parsed.code);
          }
          const content = parsed.value,
            flags: PageFlag[] = [];
          if (zeroAnchors(content)) {
            flags.push("zero_anchor_scheme");
            event("analysis.page.zero_anchor");
          }
          if (content.confidence < config.lowConfidenceThreshold) {
            flags.push("low_confidence");
            event("analysis.page.low_confidence");
          }
          page = {
            ...page,
            ...content,
            flags,
            status: "committed",
            sectionTag: await deps.resolveSectionTag(content.sectionHeading),
            transcript: content.units
              .map((u) => u.questionText ?? u.criteria.map((c) => c.text).join("\n"))
              .join("\n"),
          };
          return null;
        };
        const failure = await extract();
        page = {
          ...page,
          committedAt: (deps.now ?? Date.now)(),
          error: failure && { code: failure.code, message: failure.message },
        };
        if (failure?.retryable && attempt - priorAttempts <= config.retryCap) {
          const backoffMs = Math.min(
            config.backoffMaxMs,
            retryAfterMs ?? config.backoffBaseMs * 2 ** (attempt - priorAttempts - 1),
          );
          event("analysis.task.retry", { code: failure.code, backoffMs, validationCheck });
          if (deps.sleep) await deps.sleep(backoffMs, runtime.signal);
          else await delay(backoffMs, undefined, { signal: runtime.signal });
          await runtime.commit(async (tx) => {
            await writeAttempt(tx, page);
            return { status: "running", checkpoint: { phase: "call", attempt: attempt + 1 } };
          }, context);
          return;
        }
        await runtime.commit(async (tx) => {
          await writePage(tx, page);
          return {
            status: "terminal",
            outcome: {
              status: "completed",
              result: { pageKey, status: page.status, attempts: attempt, flagCount: page.flags.length },
            },
          };
        }, context);
        event("analysis.task.commit", {
          status: page.status,
          ...(reportedUsage ? { ms: page.latencyMs, usage: page.usage } : {}),
          ...(page.modelId ? { model: page.modelId, thinking: page.requestSettings.thinking } : {}),
          ...(failure ? { code: failure.code, validationCheck } : {}),
        });
      },
    },
    abort: async (_task, runtime, context) =>
      runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
  });
}
export const AnalyzePageTask = createAnalyzePageTask(pageTaskDeps);
