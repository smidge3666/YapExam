import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Tx } from "@earendil-works/pi-durable";
import type { PaperSlot, ValidationDiagnostic } from "@shared/analysis.js";
import { loadDefinitionHelpers } from "../durable.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily, type PageDoc } from "./analysis-docs.js";
import { pageTaskDepartureSignal, pageTaskDeps } from "./analysis-host.js";
import { BitmapRejected, type PageBitmap } from "./bitmap-broker.js";
import { classify, classifyModelFailure, classifyValidationFailure, keepsScanEncoding, type ClassifiedFailure } from "./page-errors.js";
import { boundedValidationFeedback, type PageCallResult } from "./page-model-caller.js";
import { initialPage, writeAttempt, writePage, type PageLogEvent, type PageTaskDeps } from "./page-task.js";
import { bindPageObservation, parsePageBatchObservation } from "./page-validation.js";
import { attemptDocKey, extractionVersionOf, pageDocKey, pageKeyFor, usesObjectiveSchemePrompt } from "./run-manifest.js";

export interface PageBatchTaskInput {
  runId: string;
  extractionVersion: 4;
  slot: PaperSlot;
  pages: readonly { pageKey: string; pageNumber: number; priorAttempts?: number; priorModelCalls?: number }[];
}
type State = { phase: "call"; round: number; calls: number; forcePng: boolean };
type Result = { unsettledPageKeys: string[] };
const aborted = { status: "terminal", outcome: { status: "aborted" } } as const;
const { defineTask } = await loadDefinitionHelpers();

export function validPair(input: PageBatchTaskInput) {
  return input.extractionVersion === 4 && (input.slot === "question" || input.slot === "scheme") &&
    Array.isArray(input.pages) && input.pages.length === 2 &&
    input.pages.every(p => p && Number.isSafeInteger(p.pageNumber) && p.pageNumber > 0 &&
      p.pageKey === pageKeyFor(input.slot, p.pageNumber) &&
      [p.priorAttempts, p.priorModelCalls].every(n => n === undefined || (Number.isSafeInteger(n) && n >= 0)) &&
      (p.priorModelCalls ?? 0) <= (p.priorAttempts ?? 0)) && input.pages[0]!.pageNumber < input.pages[1]!.pageNumber;
}

export function createAnalyzePageBatchTask(host: (conversationId: string) => PageTaskDeps) {
  const inFlight = new Map<string, (tx: Tx) => Promise<typeof aborted>>();
  return defineTask<PageBatchTaskInput, State, Result>({
    name: "spm.analysis.pageBatch",
    version: 1,
    initial: () => ({ phase: "call", round: 1, calls: 0, forcePng: false }),
    phases: {
      call: async (task, runtime, context) => {
        const { runId, slot, pages } = task.input;
        const { round, calls, forcePng } = task.state.checkpoint;
        const manifest = await runtime.snapshot(AnalysisManifestDoc, context);
        if (!validPair(task.input) || manifest?.runId !== runId || extractionVersionOf(manifest) !== 4 ||
            pages.some(p => !manifest.pageKeys.includes(p.pageKey))) throw new Error("Invalid Vision pair.");
        const id = String(runtime.conversationId);
        const deps = host(id);
        const { config } = deps;
        const departure = pageTaskDepartureSignal(id) ?? deps.departureSignal;
        const signal = departure ? AbortSignal.any([runtime.signal, departure]) : runtime.signal;
        const key = id + ":" + task.id;
        const now = deps.now ?? Date.now;
        const records: PageDoc[] = pages.map((p, i) => ({
          ...initialPage({ ...p, runId, slot, extractionVersion: 4 }, (p.priorAttempts ?? 0) + round),
          modelCalls: (p.priorModelCalls ?? 0) + (i === 0 ? calls : 0),
          prompt: null, usage: null, modelId: null, providerId: null, latencyMs: null,
          requestSettings: null, renderSettings: null, confidence: null,
        }));
        let modelCalled = false, noTransportRetry = false;
        for (const page of records) {
          const address = pageDocKey(runId, page.pageKey);
          if (await runtime.snapshot(PageAnalysisDoc, address, context)) throw new Error("Vision pair already settled.");
          // A crash after the dispatch reservation must never repeat that request.
          const receipt = await runtime.snapshot(PageAttemptDocFamily, attemptDocKey(address, page.attempts), context);
          if (receipt) {
            if (receipt.runId !== runId || receipt.pageKey !== page.pageKey || receipt.slot !== slot ||
                receipt.pageNumber !== page.pageNumber || receipt.attempt !== page.attempts || receipt.extractionVersion !== 4 ||
                !receipt.modelCalled || receipt.status !== "interrupted") throw new Error("Conflicting Vision attempt.");
            modelCalled = true;
            Object.assign(page, { modelId: receipt.modelId });
          }
        }
        const lead = records[0]!;
        const reserveCall = () => Object.assign(lead, { modelCalls: lead.modelCalls! + 1 });
        if (modelCalled) reserveCall();
        const event = (page: PageDoc, event: PageLogEvent["event"], fields: Partial<PageLogEvent> = {}) => {
          if (!signal.aborted || event === "analysis.task.commit")
            deps.logEvent({ event, runId, pageKey: page.pageKey, attempt: page.attempts, ...fields });
        };
        const attempts = async (tx: Tx, state: "retry" | "interrupted") => {
          for (const page of records) await writeAttempt(tx, { ...page, committedAt: now() }, modelCalled, state);
        };
        const interrupt = async (tx: Tx) => {
          await attempts(tx, "interrupted");
          return aborted;
        };
        if (signal.aborted) {
          if (!runtime.signal.aborted) await runtime.commit(() => aborted, context);
          return;
        }
        let settled = false;
        inFlight.set(key, interrupt);
        const images: { pageNumber: number; image: PageBitmap }[] = [];
        let validation: ValidationDiagnostic | undefined;
        let retryAfterMs: number | null = null;
        let rasterMs = 0;
        let validationCheck: string | undefined;
        const extract = async (): Promise<ClassifiedFailure | null> => {
          if (modelCalled) return classify("plan_interrupted");
          const started = performance.now();
          for (const page of records) {
            if (signal.aborted) return null;
            const { pageKey, pageNumber, attempts: attempt } = page;
            try {
              const image = await deps.requestBitmap({ runId, slot, pageKey, pageNumber, longEdgePx: config.renderLongEdgePx,
                reason: "initial", purpose: "analysis", requestId: randomUUID(), ...(forcePng ? { forcePng } : {}) }, signal);
              if ("bytes" in image) {
                images.push({ pageNumber, image });
                const { longEdgePx, pixelWidth, pixelHeight, mimeType, bytes } = image;
                Object.assign(page, { renderSettings: { longEdgePx, pixelWidth, pixelHeight, mimeType, encodedBytes: bytes.byteLength } });
              } else {
                Object.assign(page, { status: "committed", producer: "local_blank",
                  observation: bindPageObservation({ version: 4, fragments: [], figures: [] }, { runId, slot, pageNumber, attempt }) });
              }
            } catch (error) {
              if (signal.aborted) return null;
              if (error instanceof BitmapRejected && error.code === "encode_format" && error.mimeType === "image/webp" &&
                  !forcePng && round <= config.retryCap) {
                validationCheck = "encode_format";
                return classify("page_failed");
              }
              const { code, message } = classify(error instanceof BitmapRejected && error.code === "too_large" ? "image_too_large" : "page_failed");
              Object.assign(page, { error: { code, message } });
            }
          }
          rasterMs = performance.now() - started;
          if (images.length !== 2 || signal.aborted) return null;
          let prompt, resolved;
          try {
            prompt = await deps.loadPrompt(4, usesObjectiveSchemePrompt(4, manifest.paperType, slot), true);
          } catch { return classify("missing_role_prompt"); }
          for (const page of records) Object.assign(page, {
            prompt: { promptHash: prompt.promptHash, promptSource: prompt.source },
            schemaId: manifest.schemaSnapshot?.schemaId ?? null, schemaDigest: manifest.schemaSnapshot?.digest ?? null,
          });
          try { resolved = await deps.resolveTarget(); }
          catch (thrown) {
            return thrown instanceof NativeTransportFault
              ? classifyModelFailure({ thrown, errorMessage: null, status: null, aborted: signal.aborted }) : classify("missing_model");
          }
          const { modelId, providerId, thinking, maxOutputTokens, temperature } = resolved;
          for (const page of records) Object.assign(page, { modelId, providerId, requestSettings: { thinking, maxOutputTokens, temperature } });
          const previous = round > 1 ? await runtime.snapshot(PageAttemptDocFamily,
            attemptDocKey(pageDocKey(runId, lead.pageKey), lead.attempts - 1), context) : undefined;
          const feedback = previous?.runId === runId && previous.slot === slot && previous.pageKey === lead.pageKey &&
            previous.pageNumber === lead.pageNumber && previous.attempt === lead.attempts - 1 && previous.extractionVersion === 4 &&
            previous.modelCalled && previous.status === "failed" &&
            (previous.errorCode === "malformed_output" || previous.errorCode === "empty_model_result")
            ? boundedValidationFeedback(previous.validation) : undefined;
          if (signal.aborted) return null;
          // Reserve both attempt addresses before I/O. Normal settlement replaces these
          // provisional receipts atomically. A resumed phase sees an uncertain dispatch.
          const reserve = async () => {
            signal.throwIfAborted();
            if (modelCalled) throw new Error("Vision pair already reserved.");
            modelCalled = true;
            reserveCall();
            await runtime.commit(async tx => { await attempts(tx, "interrupted"); return undefined; }, context);
          };
          noTransportRetry = resolved.target.kind === "antigravity-acp";
          if (!noTransportRetry) {
            await reserve();
            if (signal.aborted) {
              modelCalled = false;
              Object.assign(lead, { modelCalls: lead.modelCalls! - 1 });
              return null;
            }
          }
          const imageBytes = images.reduce((sum, p) => sum + p.image.bytes.byteLength, 0);
          for (const page of records) event(page, "analysis.task.start", { model: modelId, thinking, imageCount: 2, imageBytes });
          let reply: PageCallResult;
          const fallback = (failure: ClassifiedFailure) => !forcePng && images.some(p => p.image.mimeType === "image/webp") &&
            failure.code === "plan_unsupported" && (failure.status === 400 || failure.status === 422)
            ? { ...failure, retryable: true } : failure;
          try {
            reply = await deps.caller.call(resolved.target, {
              promptText: prompt.text, ...(noTransportRetry ? { beforeAcpPrompt: reserve } : {}), extractionVersion: 4, slot, pageNumber: lead.pageNumber,
              image: images[0]!.image, batchPages: images, ...(feedback ? { validationFeedback: feedback } : {}),
              signal, timeoutMs: config.timeoutMs, slowWarnMs: config.slowEndpointWarnMs,
              onSlow: ms => records.forEach(page => event(page, "analysis.model.slow", { ms })),
            });
          } catch (thrown) {
            return fallback(classifyModelFailure({ thrown, errorMessage: null, status: null, aborted: signal.aborted }));
          }
          for (const page of records) Object.assign(page, { latencyMs: reply.latencyMs, usage: page === lead ? reply.usage : null });
          if (signal.aborted) return null;
          if (reply.stopReason !== "stop" || (reply.status ?? 0) >= 400) {
            if (reply.status === 429 || reply.nativeFailure === "rate_limited") retryAfterMs = reply.retryAfterMs;
            return fallback(classifyModelFailure({ ...reply, thrown: null, aborted: false }));
          }
          const parsed = parsePageBatchObservation(reply.text, pages.map(p => p.pageNumber), diagnostic => { validation = diagnostic; });
          if (!parsed.ok) {
            validationCheck = parsed.checkName;
            return classifyValidationFailure(parsed.code);
          }
          for (const page of records) {
            const observation = bindPageObservation(parsed.value.get(page.pageNumber)!,
              { runId, slot, pageNumber: page.pageNumber, attempt: page.attempts });
            Object.assign(page, { status: "committed", pageKind: slot, observation,
              transcript: observation.fragments.map(f => f.markdown).join("\n") });
          }
          return null;
        };
        try {
          const failure = await extract();
          if (!signal.aborted && failure) for (const page of records) Object.assign(page, { status: "failed",
            error: { code: failure.code, message: failure.message, ...(validation ? { validation } : {}) } });
          if (!signal.aborted && !noTransportRetry && failure?.retryable && round <= config.retryCap) {
            const base = Math.min(config.backoffMaxMs, retryAfterMs ?? config.backoffBaseMs * 2 ** (round - 1));
            const backoffMs = Math.min(config.backoffMaxMs, base + (deps.sleep ? 0 : Math.round(base * Math.random() * .25)));
            for (const page of records) event(page, "analysis.task.retry", { code: failure.code, validationCheck, backoffMs, rasterMs });
            try {
              if (deps.sleep) await deps.sleep(backoffMs, signal);
              else await delay(backoffMs, undefined, { signal });
            } catch (error) { if (!signal.aborted) throw error; }
            if (runtime.signal.aborted) return;
            await runtime.commit(async tx => {
              if (signal.aborted) return interrupt(tx);
              await attempts(tx, "retry");
              return { status: "running", checkpoint: { phase: "call", round: round + 1, calls: calls + Number(modelCalled),
                forcePng: forcePng || !keepsScanEncoding(failure.code) } };
            }, context);
            settled = true;
            return;
          }
          if (runtime.signal.aborted) return;
          const survivor = !failure && images.length === 1 ? records.find(p => p.pageNumber === images[0]!.pageNumber) : undefined;
          const settledPages = records.filter(page => page !== survivor);
          let committed = false;
          await runtime.commit(async tx => {
            if (signal.aborted) return interrupt(tx);
            for (const page of settledPages) await writePage(tx, { ...page, committedAt: now() }, modelCalled);
            committed = true;
            return { status: "terminal", outcome: { status: "completed", result: { unsettledPageKeys: survivor ? [survivor.pageKey] : [] } } };
          }, context);
          settled = true;
          if (committed) for (const page of settledPages) event(page, "analysis.task.commit", {
            status: page.status, rasterMs, imageCount: modelCalled ? 2 : 0, ...(page.usage ? { usage: page.usage } : {}),
            ...(page.latencyMs !== null ? { ms: page.latencyMs } : {}),
            ...(page.error ? { code: page.error.code, validationCheck } : {}),
          });
        } finally {
          images.length = 0;
          if (settled || !runtime.signal.aborted) inFlight.delete(key);
        }
      },
    },
    abort: async (task, runtime, context) => {
      const key = runtime.conversationId + ":" + task.id;
      try { await runtime.commit(inFlight.get(key) ?? (() => aborted), context); }
      finally { inFlight.delete(key); }
    },
  });
}
export const AnalyzePageBatchTask = createAnalyzePageBatchTask(pageTaskDeps);
