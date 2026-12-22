import { printedSectionTag } from "./schema-context.js";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { Tx } from "@earendil-works/pi-durable";
import { loadDefinitionHelpers } from "../durable.js";
import type { ExtractionVersion, ValidationDiagnostic, PageApproach, PageFlag, PageStatus, PaperSlot, UsageRecord } from "@shared/analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily, PageAttemptCursorDoc, type PageDoc } from "./analysis-docs.js";
import { pageTaskDeps, pageTaskDepartureSignal } from "./analysis-host.js";
import type { AnalysisConfig } from "./analysis-config.js";
import { BitmapRejected, type BitmapRequest, type PageBitmap } from "./bitmap-broker.js";
import {
  classify,
  classifyModelFailure,
  classifyValidationFailure,
  keepsScanEncoding,
  type ClassifiedFailure,
} from "./page-errors.js";
import { boundedValidationFeedback, canonicalClosedUnitId, type PageCallInput, type PageCallResult, type PageModelCaller, type PageModelTarget } from "./page-model-caller.js";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/types.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import { bindPageObservation, parsePageObservation, parseVisionPage, type PageNeighbours } from "./page-validation.js";
import type { RolePrompt } from "./role-prompt.js";
import { attemptDocKey, extractionVersionOf, pageDocKey, pageKeyFor, parsePageKey, usesObjectiveSchemePrompt } from "./run-manifest.js";

export interface PageTaskInput {
  runId: string;
  /** A v4 task must bind to a matching v4 manifest; old task inputs remain v3. */
  extractionVersion?: ExtractionVersion;
  pageKey: string;
  slot: PaperSlot;
  pageNumber: number;
  failedPageRepair?: boolean;
  priorAttempts?: number;
  priorModelCalls?: number;
}
export type PageTaskState = {
  phase: "call";
  attempt: number;
  modelCalls?: number;
  /** Sticky once lossless fallback starts. Older retry checkpoints omit this and stay PNG. */
  forcePng?: boolean;
};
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
  rasterMs?: number;
  firstDispatchMs?: number;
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
  loadPrompt(version?: ExtractionVersion, objectiveScheme?: boolean, batched?: boolean): Promise<RolePrompt>;
  resolveTarget(): Promise<ResolvedVisionTarget>;
  caller: PageModelCaller;
  /** Run-owned latch; not persisted and not used by ordinary Stop. */
  departureSignal?: AbortSignal;
  requestBitmap(request: BitmapRequest, signal?: AbortSignal): Promise<PageBitmap | { kind: "blank"; pageKey: string; pixelWidth: number; pixelHeight: number; longEdgePx: number }>;
  logEvent(event: PageLogEvent): void;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  now?(): number;
}

export function initialPage({ runId, pageKey, slot, pageNumber, extractionVersion }: PageTaskInput, attempts: number): PageDoc {
  return { ...PageAnalysisDoc.definition.initial(pageKey), runId, pageKey, slot, pageNumber, attempts,
    ...(extractionVersion === 4 ? { extractionVersion: 4, observation: null } : {}) };
}
export async function writeAttempt(tx: Tx, page: PageDoc, modelCalled: boolean, state: "terminal" | "retry" | "interrupted" = "terminal") {
  const address = attemptDocKey(pageDocKey(page.runId, page.pageKey), page.attempts);
  Object.assign(await tx.doc(PageAttemptDocFamily, address, page.pageKey), {
    pageKey: page.pageKey,
    runId: page.runId,
    slot: page.slot,
    pageNumber: page.pageNumber,
    attempt: page.attempts,
    ...(page.extractionVersion === 4 ? { extractionVersion: 4 } : {}),
    status: state === "interrupted" ? "interrupted" : page.status,
    producer: page.producer,
    modelCalled,
    ...(page.providerId === ANTIGRAVITY_PROVIDER_ID ? { providerId: page.providerId } : {}),
    errorCode: page.error?.code ?? null,
    ...(page.error?.validation ? { validation: page.error.validation } : {}),
    modelId: page.modelId,
    latencyMs: page.latencyMs,
    inputTokens: page.usage?.inputTokens ?? null,
    outputTokens: page.usage?.outputTokens ?? null,
    committedAt: page.committedAt,
  });
  if (state !== "terminal") Object.assign(await tx.doc(PageAttemptCursorDoc, pageDocKey(page.runId, page.pageKey), page.pageKey), {
    attempts: page.attempts,
    modelCalls: page.modelCalls ?? page.attempts,
  });
}
export async function writePage(tx: Tx, page: PageDoc, modelCalled = false) {
  const target = await tx.doc(PageAnalysisDoc, pageDocKey(page.runId, page.pageKey), page.pageKey);
  if (page.extractionVersion === 4) {
    const manifest = await tx.doc(AnalysisManifestDoc);
    if (manifest.runId !== page.runId || extractionVersionOf(manifest) !== 4 ||
        !manifest.pageKeys.includes(page.pageKey) || target.status === "committed" ||
        (target.runId && (extractionVersionOf(target) !== 4 || target.attempts >= page.attempts)) ||
        (page.status === "committed" && !page.observation) ||
        (page.status === "failed" && page.observation !== null))
      throw new Error("Invalid v4 page evidence admission.");
  } else if (target.extractionVersion === 4) {
    throw new Error("Cannot replace v4 evidence with a legacy page.");
  }
  await writeAttempt(tx, page, modelCalled);
  Object.assign(target, page);
}

/** Bytes, prompts and raw replies exist only on this invocation's stack. The next attempt
 * number and safe attempt evidence survive a crash. The page result and terminal task state share one transaction. */
const { defineTask } = await loadDefinitionHelpers();

export function createAnalyzePageTask(host: (conversationId: string) => PageTaskDeps) {
  // abort() runs only after the run invocation has joined. Capture its exact local
  // dispatch count rather than guessing from a retry checkpoint or writing a failed page.
  // The abort transaction records the attempt and receipt together before Close releases storage.
  const inFlight = new Map<string, () => { page: PageDoc; modelCalled: boolean }>();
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
        const departure = pageTaskDepartureSignal(String(runtime.conversationId)) ?? deps.departureSignal;
        const signal = departure ? AbortSignal.any([runtime.signal, departure]) : runtime.signal;
        const captureKey = `${runtime.conversationId}:${task.id}`;
        const event = (name: PageLogEvent["event"], fields: Partial<PageLogEvent> = {}) => {
          // A genuine terminal commit still gets its log, even if Close arrives just after it.
          if (!signal.aborted || name === "analysis.task.commit") deps.logEvent({ event: name, runId, pageKey, attempt, ...fields });
        };
        const manifest = await runtime.snapshot(AnalysisManifestDoc, context);
        const version = extractionVersionOf(task.input);
        const physical = version === 4;
        if ((manifest?.runId === runId && extractionVersionOf(manifest) !== version) ||
            (physical && (manifest?.runId !== runId || !manifest.pageKeys.includes(pageKey) || pageKeyFor(slot, pageNumber) !== pageKey)))
          throw new Error("Invalid v4 page task address.");
        const pinnedSchema = manifest?.runId === runId ? manifest.schemaSnapshot : null;
        const selected = manifest?.runId === runId ? new Set(manifest.pageKeys) : new Set<string>();
        const snapshot = async (n: number) => {
          const key = pageKeyFor(slot, n);
          if (n < 1 || !selected.has(key)) return undefined;
          const found = await runtime.snapshot(PageAnalysisDoc, pageDocKey(runId, key), context);
          return found?.runId === runId && found.slot === slot && found.pageNumber === n ? found : undefined;
        };
        const previous = physical ? undefined : await snapshot(pageNumber - 1);
        const lastPreviousUnit = previous?.units.at(-1);
        const previousClosedUnitId = previous?.status === "committed" &&
          previous.pageKey === pageKeyFor(slot, pageNumber - 1) &&
          previous.openUnitAtPageEnd === null && lastPreviousUnit && !lastPreviousUnit.provisionalFamily &&
          !lastPreviousUnit.stimulusOnly ? canonicalClosedUnitId(lastPreviousUnit.unitId) : undefined;
        const prior = priorAttempts > 0 ? await snapshot(pageNumber) : undefined;
        if (physical) {
          const existing = priorAttempts > 0 ? prior : await snapshot(pageNumber);
          if (existing && (existing.status === "committed" || extractionVersionOf(existing) !== 4 || existing.attempts >= attempt))
            throw new Error("Cannot re-extract a committed or legacy page in v4.");
        }
        // Read only the immediately preceding durable attempt for this same page,
        // including the terminal failure when an explicit failed-page retry starts.
        const previousAttempt = attempt > 1
          ? await runtime.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, pageKey), attempt - 1), context)
          : undefined;
        const feedback = previousAttempt?.runId === runId && previousAttempt.pageKey === pageKey &&
          previousAttempt.slot === slot && previousAttempt.pageNumber === pageNumber &&
          (!physical || previousAttempt.extractionVersion === 4) &&
          previousAttempt.attempt === attempt - 1 && previousAttempt.modelCalled && previousAttempt.status === "failed" &&
          (previousAttempt.errorCode === "malformed_output" || previousAttempt.errorCode === "empty_model_result")
          ? boundedValidationFeedback(previousAttempt.validation) : undefined;
        const priorCalls = task.state.checkpoint.modelCalls ?? (task.input.priorModelCalls ?? prior?.modelCalls ?? priorAttempts) + (attempt - priorAttempts - 1);
        let page = { ...initialPage(task.input, attempt), modelCalls: priorCalls } as PageDoc;
        const reserved = await runtime.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, pageKey), attempt), context);
        let modelCalled = reserved?.providerId === ANTIGRAVITY_PROVIDER_ID && reserved.modelCalled === true;
        let noTransportRetry = modelCalled;
        if (modelCalled && reserved) {
          if (reserved.runId !== runId || reserved.pageKey !== pageKey || reserved.slot !== slot ||
              reserved.pageNumber !== pageNumber || reserved.attempt !== attempt || reserved.status !== "interrupted")
            throw new Error("Conflicting ACP page attempt.");
          page = { ...page, modelCalls: priorCalls + 1, modelId: reserved.modelId, providerId: ANTIGRAVITY_PROVIDER_ID, usage: null };
        }
        let settled = false;
        // A task cancelled before its phase starts has no attempt to account for.
        const abortOutcome = { status: "terminal", outcome: { status: "aborted" } } as const;
        if (signal.aborted) {
          if (!runtime.signal.aborted) await runtime.commit(() => abortOutcome, context);
          return;
        }
        inFlight.set(captureKey, () => ({ page, modelCalled }));
        const interrupt = async (tx: Tx) => {
          await writeAttempt(tx, { ...page, committedAt: (deps.now ?? Date.now)() }, modelCalled, "interrupted");
          return abortOutcome;
        };
        const finishInterruption = async () => {
          // If Durable already marked the task, its fresh abort invocation owns the commit.
          if (!runtime.signal.aborted) {
            await runtime.commit(interrupt, context);
            settled = true;
          }
        };
        try {
          let retryAfterMs: number | null = null;
          let rasterMs: number | undefined;
          let callMs: number | undefined;
          let reportedUsage = false;
          let validation: ValidationDiagnostic | undefined;
          let validationCheck: string | undefined;
          let forcePng = task.input.failedPageRepair === true || (attempt > 1 && task.state.checkpoint.forcePng !== false);
          const extract = async (): Promise<ClassifiedFailure | null> => {
            if (modelCalled) return classify("plan_interrupted");
            let bitmap: Awaited<ReturnType<PageTaskDeps["requestBitmap"]>>;
            const rasterAt = performance.now();
            try {
              bitmap = await deps.requestBitmap({
                runId,
                pageKey,
                slot,
                pageNumber,
                longEdgePx: config.renderLongEdgePx,
                reason: "initial",
                purpose: "analysis",
                ...(forcePng ? { forcePng: true } : {}),
                requestId: randomUUID(),
              }, signal);
            } catch (error) {
              if (error instanceof BitmapRejected && error.code === "encode_format") {
                validationCheck = "encode_format";
                const retryWithPng = !forcePng && error.mimeType === "image/webp";
                return { ...classify("page_failed"), message: "The requested image format could not be encoded.", retryable: retryWithPng };
              }
              const failure = classify(
                error instanceof BitmapRejected && error.code === "too_large"
                  ? "image_too_large"
                  : "page_failed",
              );
              return { ...failure, retryable: false };
            } finally { rasterMs = performance.now() - rasterAt; }
            if (signal.aborted) return null;
            if (!("bytes" in bitmap)) {
              const predecessor = previous?.status === "committed" ? previous : undefined;
              page = {
                ...page,
                producer: "local_blank",
                status: "committed",
                pageKind: "cover_or_blank",
                sectionHeading: predecessor?.sectionHeading ?? null,
                sectionTag: printedSectionTag(predecessor?.sectionHeading ?? null),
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
                ...(physical ? { observation: bindPageObservation({ version: 4, fragments: [], figures: [] }, { runId, slot, pageNumber, attempt }) } : {}),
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
            const contextImages: NonNullable<PageCallInput["failedPageRepair"]>["neighbors"][number][] = [];
            if (task.input.failedPageRepair && !physical) {
              for (const neighborNumber of [pageNumber - 1, pageNumber + 1]) {
                if (neighborNumber < 1) continue;
                const neighborKey = pageKeyFor(slot, neighborNumber);
                if (!selected.has(neighborKey)) continue;
                if (signal.aborted) return null;
                try {
                  const neighbor = await deps.requestBitmap({ runId, pageKey: neighborKey, slot,
                    pageNumber: neighborNumber, longEdgePx: config.renderLongEdgePx,
                    reason: "initial", purpose: "analysis", forcePng: true, requestId: randomUUID(), contextForPageKey: pageKey }, signal);
                  contextImages.push({ pageNumber: neighborNumber, image: "bytes" in neighbor ? neighbor : null });
                } catch (error) {
                  // Never silently omit a required selected neighbor and spend a paid call on
                  // incomplete repair context. This failure belongs only to the retry target.
                  if (signal.aborted) return null;
                  validationCheck = "repair_context_bitmap";
                  return { ...classify(error instanceof BitmapRejected && error.code === "too_large" ? "image_too_large" : "page_failed"),
                    message: "A selected neighboring page could not be rendered for repair context.", retryable: false };
                }
              }
            }
            let prompt: RolePrompt, resolved: ResolvedVisionTarget;
            try {
              prompt = await deps.loadPrompt(version, usesObjectiveSchemePrompt(version, manifest?.paperType, slot));
            } catch {
              return classify("missing_role_prompt");
            }
            page = { ...page, prompt: { promptHash: prompt.promptHash, promptSource: prompt.source },
              schemaId: pinnedSchema?.schemaId ?? null, schemaDigest: pinnedSchema?.digest ?? null };
            try {
              resolved = await deps.resolveTarget();
            } catch (cause) {
              if (cause instanceof NativeTransportFault) return classifyModelFailure({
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

            if (signal.aborted) return null;
            event("analysis.task.start", { model: modelId, thinking,
              imageBytes: bitmap.bytes.byteLength + contextImages.reduce((n, c) => n + (c.image?.bytes.byteLength ?? 0), 0),
              ...(task.input.failedPageRepair ? { imageCount: 1 + contextImages.filter(c => c.image !== null).length } : {}) });
            forcePng ||= bitmap.mimeType === "image/png";
            const withWebpFallback = (classified: ClassifiedFailure): ClassifiedFailure =>
              !forcePng && bitmap.mimeType === "image/webp" &&
              classified.code === "plan_unsupported" && (classified.status === 400 || classified.status === 422)
                ? { ...classified, retryable: true }
                : classified;
            let reply: PageCallResult;
            const callAt = performance.now();
            try {
              noTransportRetry = resolved.target.kind === "antigravity-acp";
              const reserveAcp = async () => {
                signal.throwIfAborted();
                if (modelCalled) throw new Error("Page turn already reserved.");
                const next = { ...page, modelCalls: priorCalls + 1, usage: null };
                await runtime.commit(async tx => {
                  await writeAttempt(tx, { ...next, committedAt: (deps.now ?? Date.now)() }, true, "interrupted");
                  return undefined;
                }, context);
                modelCalled = true;
                page = next;
              };
              if (!noTransportRetry) { modelCalled = true; page = { ...page, modelCalls: priorCalls + 1 }; }
              reply = await deps.caller.call(resolved.target, {
                promptText: prompt.text, ...(noTransportRetry ? { beforeAcpPrompt: reserveAcp } : {}),
                ...(physical ? { extractionVersion: 4 as const } : { schemaBody: pinnedSchema?.body ?? null }),
                slot,
                pageNumber,
                ...(!physical ? {
                  ...(slot === "question" && previous?.status === "failed" ? { previousPageFailed: true } : {}),
                  previousOpenUnitId: previous?.status === "committed" ? previous.openUnitAtPageEnd : null,
                  ...(previousClosedUnitId ? { previousClosedUnitId } : {}),
                  previousSectionHeading: previous?.status === "committed" ? previous.sectionHeading : null,
                  ...(slot === "question" && previous?.status === "committed" && previous.sectionInstruction !== undefined
                    ? { previousSectionInstruction: previous.sectionInstruction } : {}),
                } : {}),
                image: {
                  bytes: bitmap.bytes,
                  mimeType: bitmap.mimeType,
                  pixelWidth: bitmap.pixelWidth,
                  pixelHeight: bitmap.pixelHeight,
                },
                ...(task.input.failedPageRepair && !physical ? { failedPageRepair: { neighbors: contextImages } } : {}),
                ...(feedback ? { validationFeedback: feedback } : {}),
                signal,
                timeoutMs: config.timeoutMs,
                slowWarnMs: config.slowEndpointWarnMs,
                onSlow: (ms) => event("analysis.model.slow", { ms }),
              });
            } catch (thrown) {
              return withWebpFallback(classifyModelFailure({
                thrown,
                errorMessage: null,
                status: null,
                timedOut: false,
                aborted: runtime.signal.aborted,
              }));
            } finally { callMs = performance.now() - callAt; }
            page = { ...page, usage: reply.usage, latencyMs: reply.latencyMs };
            reportedUsage = true;
            if (signal.aborted) return null;
            if (reply.stopReason !== "stop" || (reply.status ?? 0) >= 400) {
              retryAfterMs = reply.status === 429 || reply.nativeFailure === "rate_limited" ? reply.retryAfterMs : null;
              return withWebpFallback(classifyModelFailure({ ...reply, thrown: null, aborted: runtime.signal.aborted }));
            }
            if (physical) {
              const parsed = parsePageObservation(reply.text, diagnostic => { validation = diagnostic; });
              if (!parsed.ok) {
                validationCheck = parsed.checkName;
                return classifyValidationFailure(parsed.code);
              }
              const observation = bindPageObservation(parsed.value, { runId, slot, pageNumber, attempt });
              page = { ...page, status: "committed", pageKind: slot, confidence: null,
                observation, transcript: observation.fragments.map(f => f.markdown).join("\n") };
              return null;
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
            if (content.confidence < config.lowConfidenceThreshold) {
              flags.push("low_confidence");
              event("analysis.page.low_confidence");
            }
            page = {
              ...page,
              ...content,
              flags,
              status: "committed",
              sectionTag: printedSectionTag(content.sectionHeading),
              transcript: content.units
                .map((u) => u.questionText ?? u.schemeText ?? "")
                .join("\n"),
            };
            return null;
          };
          const failure = await extract();
          if (signal.aborted) { await finishInterruption(); return; }
          page = {
            ...page,
            committedAt: (deps.now ?? Date.now)(),
            error: failure && { code: failure.code, message: failure.message, ...(validation ? { validation } : {}) },
          };
          if (!noTransportRetry && failure?.retryable && attempt - priorAttempts <= config.retryCap) {
            const baseBackoff = Math.min(config.backoffMaxMs, retryAfterMs ?? config.backoffBaseMs * 2 ** (attempt - priorAttempts - 1));
            // Add positive-only jitter on live runs (including Retry-After) so concurrent
            // workers recovering from a shared 429/5xx do not retry in lockstep, while never
            // sleeping less than the clamped base/Retry-After delay or exceeding backoffMaxMs.
            const jitter = !deps.sleep ? Math.round(baseBackoff * Math.random() * 0.25) : 0;
            const backoffMs = Math.min(config.backoffMaxMs, baseBackoff + jitter);
            event("analysis.task.retry", { code: failure.code, backoffMs, validationCheck,
              ...(rasterMs === undefined ? {} : { rasterMs }),
              ...(callMs === undefined ? {} : { ms: callMs }) });
            try {
              if (deps.sleep) await deps.sleep(backoffMs, signal);
              else await delay(backoffMs, undefined, { signal });
            } catch (error) {
              if (!signal.aborted) throw error;
            }
            if (signal.aborted) { await finishInterruption(); return; }
            const nextForcePng = forcePng || !keepsScanEncoding(failure.code);
            await runtime.commit(async (tx) => {
              if (signal.aborted) return interrupt(tx);
              await writeAttempt(tx, page, modelCalled, "retry");
              return { status: "running", checkpoint: { phase: "call", attempt: attempt + 1, modelCalls: page.modelCalls, forcePng: nextForcePng } };
            }, context);
            settled = true;
            return;
          }
          let interrupted = false;
          await runtime.commit(async (tx) => {
            if (signal.aborted) { interrupted = true; return interrupt(tx); }
            await writePage(tx, page, modelCalled);
            return {
              status: "terminal",
              outcome: {
                status: "completed",
                result: { pageKey, status: page.status, attempts: attempt, flagCount: page.flags.length, producer: page.producer, modelCalls: page.modelCalls ?? 0 },
              },
            };
          }, context);
          settled = true;
          if (interrupted) return;
          event("analysis.task.commit", {
            status: page.status,
            ...(rasterMs === undefined ? {} : { rasterMs }),
            ...(callMs === undefined ? {} : { ms: callMs }),
            ...(reportedUsage && page.usage ? { usage: page.usage } : {}),
            ...(page.modelId && page.requestSettings ? { model: page.modelId, thinking: page.requestSettings.thinking } : {}),
            ...(page.producer === "local_blank" ? { imageCount: 0 } : {}),
            ...(failure ? { code: failure.code, validationCheck } : {}),
          });
        } finally {
          if (settled || !signal.aborted) inFlight.delete(captureKey);
        }
      },
    },
    abort: async (task, runtime, context) => {
      const key = `${runtime.conversationId}:${task.id}`;
      const capture = inFlight.get(key)?.();
      try {
        await runtime.commit(async (tx) => {
          if (capture) await writeAttempt(tx, { ...capture.page, committedAt: Date.now() }, capture.modelCalled, "interrupted");
          return { status: "terminal", outcome: { status: "aborted" } };
        }, context);
      } finally {
        inFlight.delete(key);
      }
    },
  });
}
export const AnalyzePageTask = createAnalyzePageTask(pageTaskDeps);
