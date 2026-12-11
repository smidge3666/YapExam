import { examSchemaContext } from "./schema-context.js";
import { createModels, createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import type { Model, TextContent, ImageContent } from "@earendil-works/pi-ai";
import type { ExtractionVersion, UsageRecord } from "@shared/analysis.js";
import { PlanTransportFault, type PlanTransportKind, type PlanOptions, type PlanResponse, type PlanResponseInput } from "../chatgpt-plan-transport.js";
import { qaBudgetEnabled, qaBudgetFetch } from "../qa-budget.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import type { DispatchNative } from "../voice/formatter-caller.js";
import type { ThinkingLevel } from "@shared/types.js";

/** What one page call is given. No cross-slot material exists in this type (contract §16h). */
export interface PageCallInput {
  /** Absent means the historical v3/manual protocol. */
  readonly extractionVersion?: ExtractionVersion;
  /** The vision prompt bytes read for this invocation (contract §16e). */
  readonly promptText: string;
  readonly schemaBody?: string | null;
  /** The page image, PNG bytes plus its pixel size. */
  readonly image: {
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
  };
  /** Explicit manual repair only; ordinary analysis keeps its single-image payload. */
  readonly manualQuestion?: { question: readonly {pageNumber:number;image:PageCallInput["image"]}[]; stimulus: readonly {pageNumber:number;image:PageCallInput["image"]}[] };
  readonly manualScheme?: { unitId: string; printedUnitId?: string | null; questionText: string; pages: readonly number[]; images: readonly PageCallInput["image"][] };
  /** Explicit failed-page retry; neighbors are read-only context, never extraction targets. */
  readonly failedPageRepair?: { neighbors: readonly { pageNumber: number; image: PageCallInput["image"] | null }[] };
  /** Host validation metadata from the immediately preceding failed attempt on this page. */
  readonly validationFeedback?: { readonly checkName: string; readonly fieldPath: string };
  /** Which slot this page belongs to — used for prompt framing only, never for lookup. */
  readonly previousPageFailed?: boolean;
  readonly previousOpenUnitId?: string | null;
  /** Last canonical question unit on a committed adjacent page with no open unit. */
  readonly previousClosedUnitId?: string;
  readonly previousSectionHeading?: string | null;
  readonly previousSectionInstruction?: string | null;
  readonly slot: "question" | "scheme";
  readonly pageNumber: number;
  /**
   * Task cancellation, from Durable (`runtime.signal`). Distinct from the per-call
   * deadline below: this means "the run was stopped", the deadline means "the provider did
   * not answer in time". They are different events and are reported differently.
   */
  readonly signal: AbortSignal;
  /** The configured hard per-call limit (contract §6 `timeoutMs`). */
  readonly timeoutMs: number;
  /** The configured slow-call warning threshold (contract §6 `slowEndpointWarnMs`). */
  readonly slowWarnMs: number;
  /**
   * Called once if the call is still pending at `slowWarnMs`.
   *
   * A warning that only fires after a call *finishes* tells the user nothing while they are
   * waiting, which is when it matters, so this is driven by a live timer rather than by the
   * reply.
   */
  readonly onSlow?: (elapsedMs: number) => void;
}

/** What one call returns. The raw text is validated by `page-validation.ts`. */
export interface PageCallResult {
  /** Model output text. Never logged (contract §16). */
  readonly text: string;
  /** `stop` on a normal finish; otherwise pi-ai's `stopReason`. */
  readonly stopReason: string;
  readonly errorMessage: string | null;
  readonly usage: UsageRecord | null;
  /** Typed safe plan failures take precedence over HTTP status and legacy message heuristics. */
  readonly planFailure?: PlanTransportKind;
  /** Native connection exists but its route has not been approved for dispatch. */
  readonly nativeRouteBlocked?: boolean;
  /** Do not automatically replay an uncertain native transport attempt. */
  readonly nativeTransportFailure?: boolean;
  readonly latencyMs: number;
  /** HTTP status when the transport reported one; for classification/logging only. */
  readonly status: number | null;
  /** `Retry-After` in milliseconds when the server sent one. Never invented. */
  readonly retryAfterMs: number | null;
  /**
   * True when the configured deadline ended this call, as distinct from the run being
   * stopped. The task uses this to classify the failure as `timeout` rather than a
   * user-initiated stop.
   */
  readonly timedOut: boolean;
}

/** The effective, resolved role model. Built by the caller, never hardcoded here. */
interface PageTargetBase {
  readonly providerId: string;
  readonly modelId: string;
  readonly inputModalities: readonly string[];
  readonly contextLength: number | null;
  /** pi-ai thinking level, already resolved from role settings (contract §14). */
  readonly thinking: string;
  readonly maxOutputTokens: number | null;
  readonly temperature: number | null;
}
export type PageModelTarget = PageTargetBase & (
  | { readonly kind?: "api-compatible"; readonly baseUrl: string }
  | { readonly kind: "chatgpt-plan"; readonly baseUrl?: never; readonly planOptions: PlanOptions }
  | { readonly kind: "pi-native"; readonly upstreamId: string; readonly baseUrl?: never }
);

/** A caller: one page in, one reply out. */
export interface PageModelCaller {
  call(target: PageModelTarget, input: PageCallInput): Promise<PageCallResult>;
}

export type ApiKeyResolver = (providerId: string) => Promise<string | null>;
export type PlanPageDispatch = (providerId: string, input: Omit<PlanResponseInput, "accessToken" | "fetch">) => Promise<PlanResponse>;

// Fixed labels emitted by page-validation.ts. Unknown future checks are omitted until
// explicitly supported, so this boundary never serializes arbitrary persisted strings.
const VALIDATION_CHECK_NAMES = new Set([
  "observation size", "observation page", "observation page fields", "observation.version", "observation.fragments",
  "observation.figures", "observation empty nonblank", "observation figure", "observation figure fields",
  "observation.id", "observation.caption", "observation.box", "observation fragment", "observation fragment fields",
  "observation.printedLabel", "observation.markdown", "observation.kind", "observation.requiresVisualGrading",
  "observation marks", "observation marks fields", "observation.text", "observation.amounts", "observation.marks",
  "observation.figureRefs", "observation figure placeholders",
  "JSON syntax", "empty reply", "page object", "pageKind", "figures", "units", "parentTotals",
  "duplicate figure ID", "duplicate unit ID", "pageKind and unit count", "confidence",
  "sectionHeading", "sectionInstruction", "sectionQuestionCount", "openUnitAtPageEnd",
  "scheme page fields", "scheme unit fields", "parent total fields", "parent total", "scheme continuation identity", "scheme open unit is not last unit", "question unit fields",
  "question continuation without parent", "question open unit is not last unit", "question continuation identity",
  "repeated or reversed question unit", "question number order", "question sibling without parent", "inconsistent Roman fragment scope",
  "figure", "figure.id", "figure.caption", "figure.box", "figure.sharedAcrossUnits",
  "unit", "unit.unitId", "unit.isContinuation", "unit.figureRefs", "unit.figureRefs[]", "unit.questionText", "unit.questionMarks",
  "unit.schemeMaxMarks", "unit.schemeText", "unit.requiresVisualGrading", "parentTotals.unitId", "parentTotals.marks", "unit.box", "unit.stimulusOnly", "unit.questionScope",
  "questionScope.parentMaxMarks", "questionScope.children", "questionScope.child", "questionScope.child.label", "questionScope.child.maxMarks", "questionScope.requirement", "questionScope.instruction",
  "duplicate figure reference", "dangling figure reference", "question promotional footer", "question figure placeholders",
]);
const VALIDATION_PATH_FIELDS = new Set([
  "version", "fragments", "printedLabel", "markdown", "kind", "text", "amounts", "requiresVisualGrading",
  "pageKind", "figures", "units", "parentTotals", "confidence", "sectionHeading", "sectionInstruction", "sectionQuestionCount", "openUnitAtPageEnd",
  "id", "caption", "box", "sharedAcrossUnits", "unitId", "isContinuation", "figureRefs", "questionText", "questionMarks", "schemeMaxMarks", "schemeText",
  "stimulusOnly", "questionScope", "parentMaxMarks", "children", "child", "label", "maxMarks", "requirement", "instruction", "marks",
]);

export function boundedValidationFeedback(feedback: PageCallInput["validationFeedback"]): PageCallInput["validationFeedback"] {
  if (!feedback || !VALIDATION_CHECK_NAMES.has(feedback.checkName) ||
    typeof feedback.fieldPath !== "string" || feedback.fieldPath.length > 160 ||
    !/^(?:\$|[A-Za-z][A-Za-z0-9]*(?:\[\d+\]|\.[A-Za-z][A-Za-z0-9]*)*)$/.test(feedback.fieldPath) ||
    (feedback.fieldPath !== "$" && !feedback.fieldPath.match(/[A-Za-z][A-Za-z0-9]*/g)?.every(field => VALIDATION_PATH_FIELDS.has(field)))) return undefined;
  return { checkName: feedback.checkName, fieldPath: feedback.fieldPath };
}

/** Canonical structural context only; never forward transcription or arbitrary IDs. */
export function canonicalClosedUnitId(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= 32 && /^[1-9]\d*(?:\([a-z]\))?$/.test(value) &&
    value === value.trim() ? value : undefined;
}

/** Preserve the same page-local framing and ordered, explicitly selected repair images on either transport. */
function pageContent(input: PageCallInput): (TextContent | ImageContent)[] {
  const imagePart = (image: PageCallInput["image"]): ImageContent => ({
    type: "image", data: Buffer.from(image.bytes).toString("base64"), mimeType: image.mimeType,
  });
  if (input.extractionVersion === 4 && !input.manualQuestion && !input.manualScheme) {
    const bounded = boundedValidationFeedback(input.validationFeedback);
    const feedback = bounded && (bounded.checkName.startsWith("observation") ||
      ["JSON syntax", "empty reply", "duplicate figure ID", "duplicate figure reference"].includes(bounded.checkName)) &&
      (bounded.fieldPath === "$" || /^(?:fragments|figures)(?:\[\d+\])?(?:\.(?:printedLabel|markdown|box|kind|marks|text|amounts|requiresVisualGrading|figureRefs|id|caption))*$/.test(bounded.fieldPath)) ? bounded : undefined;
    return [
      { type: "text", text: JSON.stringify({ version: 4, slot: input.slot, pageNumber: input.pageNumber,
        ...(feedback ? { validationFeedback: feedback } : {}) }) },
      imagePart(input.image),
    ];
  }
  const contextParts: TextContent[] = input.schemaBody == null ? [] : [{ type: "text", text: examSchemaContext(input.schemaBody) }];
  if (input.manualQuestion) return [
    {type:"text",text:JSON.stringify({slot:"question",mode:"manual_question_repair",...(input.extractionVersion === 4 ? {version:4} : {}),questionPageNumbers:input.manualQuestion.question.map(p=>p.pageNumber),stimulusPageNumbers:input.manualQuestion.stimulus.map(p=>p.pageNumber)})},
    ...contextParts,
    ...(["question","stimulus"] as const).flatMap(role => input.manualQuestion![role].flatMap(({pageNumber,image}): (TextContent | ImageContent)[] => [
      {type:"text",text:JSON.stringify({role,pageNumber})},imagePart(image),
    ])),
  ];
  // Only forward structural labels, never the rejected reply or its value summary.
  const feedback = !input.manualScheme && boundedValidationFeedback(input.validationFeedback);
  const validationContext = feedback ? { validationFeedback: feedback } : {};
  const closedId = !input.manualScheme && !input.previousPageFailed &&
    input.previousOpenUnitId == null ? canonicalClosedUnitId(input.previousClosedUnitId) : undefined;
  const closedContext = closedId ? { previousClosedUnitId: closedId } : {};
  if (input.failedPageRepair && !input.manualScheme) {
    const neighbors = input.failedPageRepair.neighbors;
    return [
      { type: "text", text: JSON.stringify({ slot: input.slot, mode: "failed_page_repair", pageNumber: input.pageNumber,
        previousOpenUnitId: input.previousOpenUnitId ?? null,
        ...closedContext,
        ...(input.previousPageFailed ? { previousPageFailed: true } : {}),
        previousSectionHeading: input.previousSectionHeading ?? null,
        ...(input.slot === "question" && input.previousSectionInstruction !== undefined ? { previousSectionInstruction: input.previousSectionInstruction } : {}),
        targetPageNumber: input.pageNumber, contextPageNumbers: neighbors.map(n => n.pageNumber),
        ...validationContext }) },
      ...contextParts,
      { type: "text", text: JSON.stringify({ role: "extraction_target", slot: input.slot, pageNumber: input.pageNumber }) },
      imagePart(input.image),
      ...neighbors.flatMap(({ pageNumber, image }): (TextContent | ImageContent)[] => [
        { type: "text", text: JSON.stringify({ role: "context_only", slot: input.slot, pageNumber, ...(image === null ? { blank: true } : {}) }) },
        ...(image ? [imagePart(image)] : []),
      ]),
    ];
  }
  return [
    {
      type: "text",
      text: JSON.stringify(input.manualScheme ? { slot: "scheme", mode: "manual_scheme_repair", unitId: input.manualScheme.unitId, ...(input.extractionVersion === 4 ? { version: 4, printedUnitId: input.manualScheme.printedUnitId ?? null } : {}), questionText: input.manualScheme.questionText, pageNumbers: input.manualScheme.pages } : {
        slot: input.slot,
        pageNumber: input.pageNumber,
        previousOpenUnitId: input.previousOpenUnitId ?? null,
        ...closedContext,
        ...(input.previousPageFailed ? { previousPageFailed: true } : {}),
        previousSectionHeading: input.previousSectionHeading ?? null,
        ...(input.slot === "question" && input.previousSectionInstruction !== undefined
          ? { previousSectionInstruction: input.previousSectionInstruction } : {}),
        ...validationContext,
      }),
    },
    ...contextParts,
    ...(input.manualScheme?.images ?? [input.image]).map(imagePart),
  ];
}

/**
 * Build the real caller.
 *
 * The model record is assembled from configuration at call time rather than captured
 * at construction, so a role change takes effect on the next page with no restart
 * (contract §14, spec §22 rule 12).
 */
export function createPageModelCaller(resolveKey: ApiKeyResolver, dispatchPlan?: PlanPageDispatch, dispatchNative?: DispatchNative): PageModelCaller {
  return {
    async call(target: PageModelTarget, input: PageCallInput): Promise<PageCallResult> {
      const started = performance.now();

      if (target.kind === "chatgpt-plan") {
        if (qaBudgetEnabled()) return {
          text: "", stopReason: "error", errorMessage: null, usage: null, planFailure: "route",
          latencyMs: Math.round(performance.now() - started), status: null, retryAfterMs: null, timedOut: false,
        };
        return callPlanPage(target, input, dispatchPlan, started);
      }
      if (target.kind === "pi-native" && target.upstreamId === "openai" && dispatchNative && !qaBudgetEnabled() && target.inputModalities.includes("image")) {
        const deadline = AbortSignal.timeout(input.timeoutMs);
        const signal = AbortSignal.any([input.signal, deadline]);
        const elapsed = () => Math.round(performance.now() - started);
        const slowTimer = input.onSlow ? setTimeout(() => input.onSlow!(elapsed()), input.slowWarnMs) : null;
        try {
          const result = await dispatchNative(target.providerId, { model: target.modelId, instructions: input.promptText,
            content: pageContent(input), thinking: target.thinking as ThinkingLevel, maxOutputTokens: target.maxOutputTokens, temperature: target.temperature,
            signal, maxOutputBytes: input.manualScheme || input.manualQuestion ? 512_000 : 2 * 1024 * 1024 });
          signal.throwIfAborted();
          return { text: result.text, stopReason: "stop", errorMessage: null, usage: result.usage, latencyMs: elapsed(), status: null, retryAfterMs: null, timedOut: false };
        } catch (error) {
          return { text: "", stopReason: "error", errorMessage: null, usage: null, latencyMs: elapsed(), status: error instanceof NativeTransportFault ? error.status ?? null : null, retryAfterMs: null,
            timedOut: deadline.aborted && !input.signal.aborted, nativeTransportFailure: true, nativeRouteBlocked: error instanceof NativeTransportFault && error.kind === "route" };
        } finally { if (slowTimer !== null) clearTimeout(slowTimer); }
      }
      if (target.kind === "pi-native") return {
        text: "", stopReason: "error", errorMessage: null, usage: null,
        nativeRouteBlocked: true, latencyMs: Math.round(performance.now() - started),
        status: null, retryAfterMs: null, timedOut: false,
      };

      const model: Model<"openai-completions"> = {
        id: target.modelId,
        name: target.modelId,
        provider: target.providerId,
        baseUrl: target.baseUrl,
        api: "openai-completions",
        type: "chat",
        // `reasoning` is only asserted when the role asks for a thinking level; the
        // capability itself is not invented here. Gate 1 measured that a temporary
        // model must set `reasoning: true` or pi-ai can clamp `high` off.
        reasoning: target.thinking !== "" && target.thinking !== "off",
        input: target.inputModalities.filter(
          (modality): modality is "text" | "image" => modality === "text" || modality === "image",
        ),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: target.contextLength ?? 128_000,
        maxTokens: target.maxOutputTokens ?? 8_192,
        compat: { maxTokensField: "max_tokens" },
      };

      const models = createModels();
      models.setProvider(
        createProvider({
          id: target.providerId,
          baseUrl: target.baseUrl,
          auth: {
            apiKey: {
              name: target.providerId,
              resolve: async () => {
                const apiKey = await resolveKey(target.providerId);
                if (!apiKey) throw new Error("no credential for provider");
                return { auth: { apiKey }, source: "safeStorage" };
              },
            },
          },
          models: [model],
          api: openAICompletionsApi(),
        }),
      );

      // pi-ai's `onResponse` is NOT invoked for non-2xx replies (measured in this gate:
      // a 401 and a 429 both fired nothing), so the transport hook is where a status is
      // observed. `retryAfterMs` is kept for the 429 backoff the contract asks for.
      let status: number | null = null;
      let retryAfterMs: number | null = null;

      // --- the deadline and the live slow warning --------------------------------
      //
      // The caller is given one signal that aborts when EITHER its own task signal aborts
      // (the run was stopped) or the configured deadline elapses. `timedOut` is what lets
      // the task distinguish the two afterwards, because both otherwise look like "aborted".
      const deadline = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        deadline.abort(new Error("the model call exceeded the configured time limit"));
      }, input.timeoutMs);

      const slowTimer = input.onSlow
        ? setTimeout(
            // Elapsed must be measured on the SAME clock as `started`; mixing
            // `performance.now()` with `Date.now()` here reported an epoch timestamp.
            () => input.onSlow!(Math.round(performance.now() - started)),
            input.slowWarnMs,
          )
        : null;

      const forwardAbort = (): void => deadline.abort(input.signal.reason);
      if (input.signal.aborted) forwardAbort();
      else input.signal.addEventListener("abort", forwardAbort, { once: true });

      try {
        const result = await models.completeSimple(
          model,
          {
            systemPrompt: input.promptText,
            messages: [
              {
                role: "user",
                content: pageContent(input),
                timestamp: Date.now(),
              },
            ],
          },
          {
            maxTokens: model.maxTokens,
            maxRetries: 0,
            signal: deadline.signal,
            // The thinking level comes from the resolved role, never from this module.
            ...(target.thinking === "" || target.thinking === "off"
              ? {}
              : { reasoning: target.thinking as never }),
            ...(target.temperature === null ? {} : { temperature: target.temperature }),
            onResponse: (response) => {
              status = response.status;
            },
            fetch: async (input, init) => {
              const response = await qaBudgetFetch("vision", target.providerId, target.modelId,
                globalThis.fetch, input, { ...init, redirect: "error" });
              status = response.status;
              retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
              return response;
            },
          },
        );

        const text = result.content
          .filter((part): part is { type: "text"; text: string } => part.type === "text")
          .map((part) => part.text)
          .join("");

        return {
          text,
          stopReason: result.stopReason,
          errorMessage: result.errorMessage ?? null,
          usage: {
            inputTokens: result.usage.input,
            outputTokens: result.usage.output,
            reasoningTokens: result.usage.reasoning ?? 0,
            // `totalFromProvider` is pi-ai's own signal that the endpoint reported a
            // price. No Gate 1 call did, so this stays null rather than invented.
            cost: result.usage.cost.totalFromProvider ? result.usage.cost.total : null,
          },
          latencyMs: Math.round(performance.now() - started),
          status,
          retryAfterMs,
          timedOut,
        } as PageCallResult;
      } finally {
        // Timers are cleared on every path: a leaked warning timer would fire into a
        // later page and report a slow call that no longer exists.
        clearTimeout(timer);
        if (slowTimer !== null) clearTimeout(slowTimer);
        input.signal.removeEventListener("abort", forwardAbort);
      }
    },
  };
}

// Keep the same caller deadlines for page extraction and explicit repair. The
// main-owned gateway additionally binds the request to the connection generation.
async function callPlanPage(
  target: Extract<PageModelTarget, { kind: "chatgpt-plan" }>, input: PageCallInput,
  dispatch: PlanPageDispatch | undefined, started: number,
): Promise<PageCallResult> {
  const deadline = AbortSignal.timeout(input.timeoutMs);
  const signal = AbortSignal.any([input.signal, deadline]);
  const slowTimer = input.onSlow ? setTimeout(() => input.onSlow!(Math.round(performance.now() - started)), input.slowWarnMs) : null;
  const elapsed = () => Math.round(performance.now() - started);
  try {
    if (signal.aborted) throw new PlanTransportFault(deadline.aborted ? "timeout" : "interrupted");
    if (!dispatch) throw new PlanTransportFault("permission");
    // Even a wrongly assembled target must not silently drop an explicitly set limit.
    if (target.temperature !== null || target.maxOutputTokens !== null) throw new PlanTransportFault("unsupported");
    const result = await dispatch(target.providerId, {
      model: target.modelId, instructions: input.promptText, content: pageContent(input),
      options: target.planOptions, signal,
      maxOutputBytes: input.manualScheme || input.manualQuestion ? 512_000 : 2 * 1024 * 1024,
    });
    if (signal.aborted) throw new PlanTransportFault(deadline.aborted ? "timeout" : "interrupted");
    return { text: result.text, stopReason: "stop", errorMessage: null, usage: result.usage,
      latencyMs: elapsed(), status: null, retryAfterMs: null, timedOut: false };
  } catch (cause) {
    const fault = deadline.aborted ? new PlanTransportFault("timeout") :
      input.signal.aborted ? new PlanTransportFault("interrupted") :
      cause instanceof PlanTransportFault ? cause : new PlanTransportFault("network");
    return { text: "", stopReason: "error", errorMessage: fault.message, usage: null,
      planFailure: fault.kind, latencyMs: elapsed(), status: fault.status ?? null,
      retryAfterMs: fault.retryAfterMs ?? null, timedOut: fault.kind === "timeout" };
  } finally {
    if (slowTimer !== null) clearTimeout(slowTimer);
  }
}

/**
 * A caller that never touches the network (owner §21.1: 0 paid calls).
 *
 * Used by tests and by any local verification of the page pipeline. It is production
 * code, not a test double smuggled into `src`: the pipeline takes a `PageModelCaller`,
 * so substituting it is the intended extension point rather than a special case.
 */
export function createFakeModelCaller(
  reply: (input: PageCallInput) => { text: string; latencyMs?: number; failure?: PageCallResult },
): PageModelCaller {
  return {
    async call(_target, input) {
      // The fake honours the same contract as the real caller, so a test of the slow-warning
      // path exercises the product's timing rather than a mock that never warns.
      const produced = reply(input);
      if (input.onSlow && (produced.latencyMs ?? 1) >= input.slowWarnMs) {
        input.onSlow(produced.latencyMs ?? 1);
      }
      if (produced.failure) return produced.failure;
      return {
        text: produced.text,
        stopReason: "stop",
        errorMessage: null,
        usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
        latencyMs: produced.latencyMs ?? 1,
        status: 200,
        retryAfterMs: null,
        timedOut: false,
      };
    },
  };
}

/**
 * Parse a `Retry-After` header into milliseconds.
 *
 * Both documented forms are accepted (delta-seconds and an HTTP date); anything else is
 * `null` rather than a guess, so the configured backoff stays authoritative when the
 * server is vague.
 */
export function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }

  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  const delta = at - Date.now();
  return delta > 0 ? delta : 0;
}
