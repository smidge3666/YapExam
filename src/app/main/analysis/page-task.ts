import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { Tx } from "@earendil-works/pi-durable";
import { loadDefinitionHelpers } from "../durable.js";
import type { ValidationDiagnostic, PageApproach, PageFlag, PageStatus, PaperSlot, UsageRecord } from "@shared/analysis.js";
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
import { PlanTransportFault } from "../chatgpt-plan-transport.js";
import { parseVisionPage, zeroAnchors, type PageNeighbours } from "./page-validation.js";
import type { RolePrompt } from "./role-prompt.js";
import { attemptDocKey, pageDocKey, pageKeyFor, parsePageKey } from "./run-manifest.js";

export interface PageTaskInput {
  runId: string;
  pageKey: string;
  slot: PaperSlot;
  pageNumber: number;
  priorAttempts?: number;
}
export type PageTaskState = { phase: "call"; attempt: number; modelCalls?: number };
export interface PageTaskResultValue {
  pageKey: string;
  status: PageStatus;
  attempts: number;
  flagCount: number;
  producer: PageApproach;
  modelCalls: number;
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
  usage?: UsageRecord;
  validationCheck?: string;
  ms?: number;
  model?: string;
  thinking?: string;
  imageBytes?: number;
  imageCount?: number;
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
  requestBitmap(request: BitmapRequest): Promise<PageBitmap | { kind: "blank"; pageKey: string; pixelWidth: number; pixelHeight: number; longEdgePx: number }>;
  resolveSectionTag(heading: string | null): Promise<string>;
  logEvent(event: PageLogEvent): void;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  now?(): number;
}

export function initialPage({ runId, pageKey, slot, pageNumber }: PageTaskInput, attempts: number): PageDoc {
  return { ...PageAnalysisDoc.definition.initial(pageKey), runId, pageKey, slot, pageNumber, attempts };
}
async function writeAttempt(tx: Tx, page: PageDoc, modelCalled: boolean) {
  const address = attemptDocKey(pageDocKey(page.runId, page.pageKey), page.attempts);
  Object.assign(await tx.doc(PageAttemptDocFamily, address, page.pageKey), {
    pageKey: page.pageKey,
    runId: page.runId,
    slot: page.slot,
    pageNumber: page.pageNumber,
    attempt: page.attempts,
    status: page.status,
    producer: page.producer,
    modelCalled,
    errorCode: page.error?.code ?? null,
    ...(page.error?.validation ? { validation: page.error.validation } : {}),
    modelId: page.modelId,
    latencyMs: page.latencyMs,
    inputTokens: page.usage?.inputTokens ?? null,
    outputTokens: page.usage?.outputTokens ?? null,
    committedAt: page.committedAt,
  });
}
export async function writePage(tx: Tx, page: PageDoc, modelCalled = false) {
  await writeAttempt(tx, page, modelCalled);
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
        const manifest = await runtime.snapshot(AnalysisManifestDoc, context);
        const selected = manifest?.runId === runId ? new Set(manifest.pageKeys) : new Set<string>();
        const snapshot = async (n: number) => {
          const key = pageKeyFor(slot, n);
          if (n < 1 || !selected.has(key)) return undefined;
          const found = await runtime.snapshot(PageAnalysisDoc, pageDocKey(runId, key), context);
          return found?.runId === runId && found.slot === slot && found.pageNumber === n ? found : undefined;
        };
        const previous = await snapshot(pageNumber - 1);
        const prior = priorAttempts > 0 ? await snapshot(pageNumber) : undefined;
        const priorCalls = task.state.checkpoint.modelCalls ?? (prior?.modelCalls ?? priorAttempts) + (attempt - priorAttempts - 1);
        let page = { ...initialPage(task.input, attempt), modelCalls: priorCalls } as PageDoc;
        let modelCalled = false;
        let retryAfterMs: number | null = null;
        let reportedUsage = false;
        let validation: ValidationDiagnostic | undefined;
        let validationCheck: string | undefined;
        const extract = async (): Promise<ClassifiedFailure | null> => {
          let bitmap: Awaited<ReturnType<PageTaskDeps["requestBitmap"]>>;
          try {
            bitmap = await deps.requestBitmap({
              runId,
              pageKey,
              slot,
              pageNumber,
              longEdgePx: config.renderLongEdgePx,
              reason: "initial",
              purpose: "analysis",
              requestId: randomUUID(),
            });
          } catch (error) {
            if (error instanceof BitmapRejected && error.code === "encode_format") {
              validationCheck = "encode_format";
              return { ...classify("page_failed"), message: "The requested image format could not be encoded.", retryable: false };
            }
            const failure = classify(
              error instanceof BitmapRejected && error.code === "too_large"
                ? "image_too_large"
                : "page_failed",
            );
            return { ...failure, retryable: false };
          }
          if (!("bytes" in bitmap)) {
            const predecessor = previous?.status === "committed" ? previous : undefined;
            page = {
              ...page,
              producer: "local_blank",
              status: "committed",
              pageKind: "cover_or_blank",
              sectionHeading: predecessor?.sectionHeading ?? null,
              sectionTag: predecessor?.sectionTag ?? await deps.resolveSectionTag(null),
              openUnitAtPageEnd: predecessor?.openUnitAtPageEnd ?? null,
              ...(slot === "question" && predecessor?.sectionInstruction !== undefined
                ? { sectionInstruction: predecessor.sectionInstruction } : {}),
              confidence: null,
              prompt: null,
              modelId: null,
              providerId: null,
              renderSettings: null,
              requestSettings: null,
              usage: null,
              latencyMs: null,
            };
            return null;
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
          } catch (cause) {
            if (cause instanceof PlanTransportFault) return classifyModelFailure({
              thrown: cause, errorMessage: null, status: null, aborted: runtime.signal.aborted,
            });
            return classify("missing_model");
          }
          const { modelId, providerId, thinking, maxOutputTokens, temperature } = resolved;
          page = {
            ...page,
            modelId,
            providerId,
            requestSettings: { thinking, maxOutputTokens, temperature },
          };

          event("analysis.task.start", { model: modelId, thinking, imageBytes: bitmap.bytes.byteLength });
          let reply: PageCallResult;
          try {
            modelCalled = true;
            page = { ...page, modelCalls: priorCalls + 1 };
            reply = await deps.caller.call(resolved.target, {
              promptText: prompt.text,
              slot,
              pageNumber,
              ...(slot === "question" && previous?.status === "failed" ? { previousPageFailed: true } : {}),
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
            retryAfterMs = reply.status === 429 || reply.planFailure === "rate_limited" ? reply.retryAfterMs : null;
            return classifyModelFailure({ ...reply, thrown: null, aborted: runtime.signal.aborted });
          }
          // Ordering bounds (unlike model context) survive selection gaps and failures.
          // Check the upper bound too: a retry may fill a hole between committed pages.
          const neighbours: PageNeighbours = {};
          if (slot === "scheme") {
            let bound = previous;
            while (bound?.status === "committed" && bound.producer === "local_blank") bound = await snapshot(bound.pageNumber - 1);
            if (bound?.status === "committed") neighbours.before = { page: bound, adjacent: true };
          } else if (manifest?.runId === runId) {
            const numbers = manifest.pageKeys.map(parsePageKey)
              .flatMap(key => key?.slot === "question" ? [key.pageNumber] : []).sort((a, b) => a - b);
            for (const side of ["before", "after"] as const) {
              const step = side === "before" ? -1 : 1;
              const candidates = side === "before" ? numbers.filter(n => n < pageNumber).reverse() : numbers.filter(n => n > pageNumber);
              let expected = pageNumber + step;
              let adjacent = true;
              for (const n of candidates) {
                const bound = n === pageNumber - 1 ? previous : await snapshot(n);
                adjacent &&= n === expected;
                if (bound?.status === "committed" && bound.units.length) {
                  neighbours[side] = { page: bound, adjacent };
                  if (side === "before" && previous?.status === "failed" && n === pageNumber - 2)
                    neighbours.singleFailedGap = true;
                  break;
                }
                adjacent &&= bound?.status === "committed" && bound.producer === "local_blank";
                expected = n + step;
              }
            }
          }
          const parsed = parseVisionPage(reply.text, slot, neighbours, diagnostic => { validation = diagnostic; });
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
              .map((u) => u.questionText ?? [u.continuedCriterionText, ...u.criteria.map(c => c.text), ...(u.markGroups ?? []).flatMap(g => g.rows.map(r => r.text))].filter(Boolean).join("\n"))
              .join("\n"),
          };
          return null;
        };
        const failure = await extract();
        page = {
          ...page,
          committedAt: (deps.now ?? Date.now)(),
          error: failure && { code: failure.code, message: failure.message, ...(validation ? { validation } : {}) },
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
            await writeAttempt(tx, page, modelCalled);
            return { status: "running", checkpoint: { phase: "call", attempt: attempt + 1, modelCalls: page.modelCalls } };
          }, context);
          return;
        }
        await runtime.commit(async (tx) => {
          await writePage(tx, page, modelCalled);
          return {
            status: "terminal",
            outcome: {
              status: "completed",
              result: { pageKey, status: page.status, attempts: attempt, flagCount: page.flags.length, producer: page.producer, modelCalls: page.modelCalls ?? 0 },
            },
          };
        }, context);
        event("analysis.task.commit", {
          status: page.status,
          ...(reportedUsage && page.latencyMs !== null && page.usage ? { ms: page.latencyMs, usage: page.usage } : {}),
          ...(page.modelId && page.requestSettings ? { model: page.modelId, thinking: page.requestSettings.thinking } : {}),
          ...(page.producer === "local_blank" ? { imageCount: 0 } : {}),
          ...(failure ? { code: failure.code, validationCheck } : {}),
        });
      },
    },
    abort: async (_task, runtime, context) =>
      runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
  });
}
export const AnalyzePageTask = createAnalyzePageTask(pageTaskDeps);
