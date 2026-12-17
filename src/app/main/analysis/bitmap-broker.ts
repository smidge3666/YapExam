/**
 * The bitmap handoff between the renderer and main (contract §8, §9).
 *
 * Main cannot rasterise (owner §4: renderer-side, separate PDF.js instance, one page at
 * a time), so each page's PNG bytes arrive **per page**, keyed by run and page. This
 * broker is deliberately strict, because it is the one place a renderer-supplied buffer
 * becomes main-process work:
 *
 * - A bitmap is **rejected for a page that is already committed**. A duplicated render
 *   therefore cannot cause a second model call — the check is on committed state, not
 *   on a caller's promise to behave.
 * - Size is checked against `imageBytesCap` **here** and again after the one fallback
 *   re-render; `image_too_large` is terminal (owner §15b.6).
 * - One pending analysis page per slot of the same run; grading remains exclusive.
 *   The renderer bridge serializes the actual raster work across both slots.
 *
 * No credential, prompt or model output crosses this seam in either direction.
 */

import { createHash } from "node:crypto";
import { matchesBitmapHeader } from "./bitmap-header.js";
import type { AnalysisEncodingProfile } from "./analysis-config.js";

export type BitmapRejectionCode =
  | "encode_format"
  | "already_committed"
  | "too_large"
  | "unknown_run"
  | "unknown_page"
  | "page_out_of_range"
  | "busy"
  | "duplicate";

export type BitmapAcceptance =
  | { readonly accepted: true; readonly pageKey: string; readonly bytes: number }
  | {
      readonly accepted: false;
      readonly code: BitmapRejectionCode;
      readonly message: string;
      /**
       * Set only when the request stays OUTSTANDING and the renderer must re-render at this
       * long edge. The first over-cap submission is not terminal: the same pending request is
       * kept alive for exactly one smaller render (owner §15b.6).
       */
      readonly retryLongEdgePx?: number;
    };

/** What main asks the renderer for: one page, one attempt, at one long edge. */
export interface BitmapRequest {
  readonly runId: string;
  readonly pageKey: string;
  readonly slot: "question" | "scheme";
  readonly pageNumber: number;
  readonly longEdgePx: number;
  readonly reason: "initial" | "fallback_after_cap";
  readonly purpose: "analysis" | "grading";
  /** Main-owned authorization for a retry's context-only bitmap; never sent over IPC. */
  readonly contextForPageKey?: string;
  /** Main-internal hint: use sticky lossless fallback rather than the session's scan format. */
  readonly forcePng?: boolean;
  /** Unique main-issued correlation for this acquisition, including its fallback. */
  readonly requestId: string;
  readonly encoding?: Pick<AnalysisEncodingProfile, "mimeType" | "quality">;
  readonly imageBytesCap?: number;
}

/** A validated page bitmap inside main. */
export interface PageBitmap {
  readonly pageKey: string;
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly longEdgePx: number;
}

export interface BlankBitmap {
  readonly kind: "blank";
  readonly pageKey: string;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly longEdgePx: number;
}
export type BitmapResult = PageBitmap | BlankBitmap;

/** A pending request main is waiting on. */
interface PendingRequest {
  readonly request: BitmapRequest;
  /**
   * The long edge main currently expects from the renderer.
   *
   * Starts at the requested size and becomes `fallbackLongEdgePx` once an over-cap submission
   * has been refused non-terminally. Submissions at any other size are refused, so the one
   * fallback cannot be used to smuggle a third render in.
   */
  expectedLongEdgePx: number;
  /** Has the single permitted fallback re-render already been issued? */
  fallbackIssued: boolean;
  /**
   * The renderer that was asked, when main knows it.
   *
   * The review asked for replies to be bound to the requesting renderer: a bitmap from a
   * different `webContents` is refused rather than accepted because it happened to name the
   * right page. `null` means "any sender" and is used only by local tests.
   */
  readonly senderId: number | null;
  readonly resolve: (bitmap: BitmapResult) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface BitmapBrokerOptions {
  /** Hard cap per render (owner §15b.6: 3 000 000 B). */
  readonly imageBytesCap: number;
  /** The one smaller long edge a page may be re-rendered at after an over-cap refusal. */
  readonly fallbackLongEdgePx: number;
  /** How long a page request may wait for the renderer before it settles as a failure. */
  readonly requestTimeoutMs: number;
  /** Is this page already committed? Decided by the caller from committed Documents. */
  readonly isCommitted: (runId: string, pageKey: string) => Promise<boolean>;
  /** Is this page inside the run's selected range? */
  readonly isSelected: (runId: string, pageKey: string) => Promise<boolean>;
  readonly isGradeSelected?: (runId: string, pageKey: string) => Promise<boolean>;
  /** Only an active practice capture can permit an unanalysed physical question page. */
  readonly isPracticeSelected?: (runId: string, pageKey: string) => boolean;
  readonly isRepairContextSelected?: (request: BitmapRequest) => Promise<boolean>;
}

export class BitmapBroker {
  readonly #pending = new Map<string, PendingRequest>();
  /**
   * Set once the broker has been shut down. No request may register after this.
   *
   * Round 7's finding: `request()` awaits `isCommitted` and `isSelected` BEFORE adding the
   * pending entry, so `abortAll()` could run with nothing to clear and the request would then
   * register anyway — a page waiting on a bitmap that a closing session would never cancel,
   * for up to `requestTimeoutMs`. The flag makes "shutdown" a state the request is checked
   * against rather than a single moment.
   */
  #aborted: { reason: string } | null = null;
  #generation = 0;
  constructor(private readonly options: BitmapBrokerOptions) {}

  /** Pages with an unresolved request. Used by the leak/cycle checks. */
  get pendingCount(): number {
    return this.#pending.size;
  }

  /** Unresolved handoffs, including requests queued in the renderer. */
  get inFlightCount(): number {
    return this.#pending.size;
  }

  /** The renderer may respond only to a context request that main actually issued. */
  hasRepairContextRequest(runId: string, pageKey: string, requestId: string): boolean {
    const request = this.#pending.get(this.#key(pageKey, requestId))?.request;
    return !!request?.contextForPageKey && request.runId === runId && request.pageKey === pageKey;
  }

  /**
   * Ask for one page bitmap and wait for it.
   *
   * Refuses duplicate slots, different runs and overlap with a grading request.
   */
  request(request: BitmapRequest & { purpose: "grading" }, recipient?: number | null | (() => number | null), signal?: AbortSignal): Promise<PageBitmap>;
  request(request: BitmapRequest, recipient?: number | null | (() => number | null), signal?: AbortSignal): Promise<BitmapResult>;
  async request(request: BitmapRequest, recipient: number | null | (() => number | null) = null, signal?: AbortSignal): Promise<BitmapResult> {
    // A fresh request re-opens routing for this page: the previous attempt's verdict must
    // not decide what happens to a retry's image.
    // Refuse immediately if shutdown has already happened. This is the cheap check; the
    // authoritative one is repeated after the awaits below, because shutdown can begin while
    // this request is still being validated.
    const generation = this.#generation;
    const check = () => {
      this.#assertNotAborted(generation);
      if (signal?.aborted) throw new BitmapRejected("unknown_run", "bitmap request interrupted");
    };
    check();

    const committed = await this.options.isCommitted(request.runId, request.pageKey);
    if (request.purpose === "grading" ? !committed && !this.options.isPracticeSelected?.(request.runId,request.pageKey) : committed && !request.contextForPageKey) {
      throw new BitmapRejected("already_committed", "page is already committed");
    }
    // The committed/selected checks are awaited I/O: a close can land in between, so the
    // shutdown state is re-checked on the other side of each one.
    check();

    if (!(await (request.contextForPageKey
      ? request.purpose === "analysis" && this.options.isRepairContextSelected?.(request)
      : request.purpose === "grading" ? this.options.isGradeSelected?.(request.runId, request.pageKey) : this.options.isSelected(request.runId, request.pageKey)))) {
      throw new BitmapRejected("page_out_of_range", "page is outside the selected range");
    }
    check();

    const key = this.#key(request.pageKey, request.requestId);
    if ([...this.#pending.values()].some(({ request: active }) =>
      request.purpose === "grading" || active.purpose === "grading" || active.runId !== request.runId ||
      active.slot === request.slot || active.pageKey === request.pageKey || active.requestId === request.requestId
    )) {
      throw new BitmapRejected("busy", "another page bitmap is already in flight");
    }

    return new Promise<BitmapResult>((resolve, reject) => {
      // Final gate, synchronous with registration: after this point the entry is visible to
      // `abortAll`, so a shutdown either saw it or will see it.
      check();

      const senderId = typeof recipient === "function" ? recipient() : recipient;
      if (typeof recipient === "function" && senderId === null) throw new BitmapRejected("unknown_page", "no renderer is available");
      check();
      const cleanup = () => signal?.removeEventListener("abort", onAbort);
      const onAbort = () => {
        if (this.#pending.get(key) !== pending) return;
        clearTimeout(pending.timer);
        this.#pending.delete(key);
        pending.reject(new BitmapRejected("unknown_run", "bitmap request interrupted"));
      };
      const timer = setTimeout(() => {
        if (this.#pending.get(key) !== pending) return;
        this.#pending.delete(key);
        pending.reject(new BitmapRejected("unknown_page", "the renderer did not supply this page in time"));
      }, this.options.requestTimeoutMs);

      const pending: PendingRequest = {
        request,
        expectedLongEdgePx: request.longEdgePx,
        fallbackIssued: false,
        resolve: bitmap => { cleanup(); resolve(bitmap); },
        reject: error => { cleanup(); reject(error); },
        timer,
        senderId,
      };
      this.#pending.set(key, pending);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
  }

  /** Throw if the broker has been shut down. */
  #assertNotAborted(generation: number): void {
    if (this.#aborted) throw new BitmapRejected("unknown_run", this.#aborted.reason);
    if (generation !== this.#generation) throw new BitmapRejected("unknown_run", "the bitmap request belongs to a closed run");
  }

  #key(pageKey: string, requestId: string): string {
    return `${pageKey.startsWith("q:") ? "question" : "scheme"}:${requestId}`;
  }

  /**
   * Accept bytes from the renderer.
   *
   * Validation order matters: identity first (so a stale buffer for a committed page is
   * refused before its size is even considered), then size, then the request itself.
   */
  async accept(input: {
    readonly runId: string;
    readonly pageKey: string;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
    readonly longEdgePx: number;
    /** The renderer that supplied these bytes, when main knows it. */
    readonly senderId?: number | null;
    readonly requestId: string;
    readonly purpose: BitmapRequest["purpose"];
    readonly reason: BitmapRequest["reason"];
  } & ({ readonly kind?: "image"; readonly bytes: Uint8Array; readonly mimeType: string; readonly sha256?: string } |
    { readonly kind: "blank"; readonly bytes?: never; readonly mimeType?: never; readonly sha256?: never })): Promise<BitmapAcceptance> {
    if (this.#aborted) return { accepted: false, code: "unknown_run", message: this.#aborted.reason };
    const key = this.#key(input.pageKey, input.requestId);
    const pending = this.#pending.get(key);
    if (!pending || pending.request.pageKey !== input.pageKey || pending.request.purpose !== input.purpose) {
      return {
        accepted: false,
        code: "unknown_page",
        message: "no outstanding request for this page",
      };
    }
    if (pending.request.runId !== input.runId) {
      return {
        accepted: false,
        code: "unknown_run",
        message: "this page was requested for a different run",
      };
    }
    // Bind the reply to the renderer that was asked. `null` on either side means the caller
    // is a local test with no renderer, which is not a product path.
    if (pending.senderId !== (input.senderId ?? null)) {
      return {
        accepted: false,
        code: "unknown_page",
        message: "this page was requested from a different renderer",
      };
    }
    const expectedPhase = pending.fallbackIssued ? "fallback_after_cap" : pending.request.reason;
    if (input.reason !== expectedPhase) {
      return { accepted: false, code: "unknown_page", message: "this page was requested for a different render phase" };
    }
    const committed = await this.options.isCommitted(input.runId, input.pageKey);
    // A timeout, close, failure or concurrent reply can settle/advance the entry during I/O.
    if (this.#pending.get(key) !== pending ||
        (pending.fallbackIssued ? "fallback_after_cap" : pending.request.reason) !== expectedPhase) {
      return { accepted: false, code: "unknown_page", message: "the outstanding request has changed" };
    }
    if (input.purpose === "grading" ? !committed && !this.options.isPracticeSelected?.(input.runId,input.pageKey) : committed && !pending.request.contextForPageKey) {
      return { accepted: false, code: "already_committed", message: "page commitment does not match request mode" };
    }
    // The render phase must match what main is waiting for: the initial size, or the one
    // smaller size after a non-terminal over-cap refusal. A third render cannot be smuggled in
    // by naming a different long edge.
    if (input.longEdgePx !== pending.expectedLongEdgePx) {
      return {
        accepted: false,
        code: "too_large",
        message: `this page is expected at ${pending.expectedLongEdgePx} px, not ${input.longEdgePx}`,
      };
    }

    const terminal = (code: BitmapRejectionCode, message: string, mimeType?: string): BitmapAcceptance => {
      clearTimeout(pending.timer);
      this.#pending.delete(key);
      pending.reject(new BitmapRejected(code, message, mimeType));
      return { accepted: false, code, message };
    };
    if (input.kind === "blank") {
      if (input.purpose !== "analysis" || expectedPhase !== "initial" || pending.request.reason !== "initial" ||
          Math.max(input.pixelWidth, input.pixelHeight) !== input.longEdgePx ||
          !Number.isSafeInteger(input.pixelWidth) || !Number.isSafeInteger(input.pixelHeight) || input.pixelWidth < 1 || input.pixelHeight < 1 ||
          input.bytes !== undefined || input.mimeType !== undefined || input.sha256 !== undefined) {
        return terminal("unknown_page", "blank result does not match the outstanding request");
      }
      clearTimeout(pending.timer);
      this.#pending.delete(key);
      pending.resolve({ kind: "blank", pageKey: input.pageKey, pixelWidth: input.pixelWidth, pixelHeight: input.pixelHeight, longEdgePx: input.longEdgePx });
      return { accepted: true, pageKey: input.pageKey, bytes: 0 };
    }
    const encoding = pending.request.purpose === "analysis" ? pending.request.encoding : undefined;
    if (encoding && (input.mimeType !== encoding.mimeType || !matchesBitmapHeader(input.bytes, input.mimeType, input.pixelWidth, input.pixelHeight) ||
        Math.max(input.pixelWidth, input.pixelHeight) !== input.longEdgePx)) {
      return terminal("encode_format", "The requested image format could not be encoded.", encoding.mimeType);
    }
    if (encoding && createHash("sha256").update(input.bytes).digest("hex") !== input.sha256) {
      return terminal("duplicate", "the bitmap did not match its declared digest");
    }
    const cap = pending.request.purpose === "analysis" ? pending.request.imageBytesCap ?? this.options.imageBytesCap : this.options.imageBytesCap;
    if (input.bytes.byteLength > cap) {
      // The FIRST over-cap submission is not terminal: keep the same request outstanding and ask
      // for exactly one smaller render. The second is terminal.
      if (!pending.fallbackIssued) {
        pending.fallbackIssued = true;
        pending.expectedLongEdgePx = this.options.fallbackLongEdgePx;
        return {
          accepted: false,
          code: "too_large",
          message: `page image is ${input.bytes.byteLength} B, over the ${cap} B cap; re-rendering at ${this.options.fallbackLongEdgePx} px`,
          retryLongEdgePx: this.options.fallbackLongEdgePx,
        };
      }

      // Second over-cap render: settle the waiting page NOW as a typed, terminal failure.
      // Round 2's review found the over-cap path leaving the page to die on a generic request
      // timeout; round 3 found the opposite error, settling too early. This is the terminal case.
      clearTimeout(pending.timer);
      this.#pending.delete(key);
      const message = `page image is ${input.bytes.byteLength} B, over the ${cap} B cap after one re-render`;
      pending.reject(new BitmapRejected("too_large", message));
      return { accepted: false, code: "too_large", message };
    }

    clearTimeout(pending.timer);
    this.#pending.delete(key);

    pending.resolve({
      pageKey: input.pageKey,
      bytes: input.bytes,
      mimeType: input.mimeType,
      pixelWidth: input.pixelWidth,
      pixelHeight: input.pixelHeight,
      longEdgePx: input.longEdgePx,
    });

    return { accepted: true, pageKey: input.pageKey, bytes: input.bytes.byteLength };
  }

  /**
   * Settle one pending request as failed, because the renderer could not produce it.
   *
   * Without this the page waits for the broker's request timer and surfaces as a generic
   * timeout, which hides the real cause. The renderer now reports its render failures
   * (`renderer:log` kind `page_render_failure`) and this converts them into an immediate,
   * typed page failure that the user can see and re-run.
   */
  failPage(
    pageKey: string,
    code: BitmapRejectionCode,
    reason: string,
    senderId: number | null = null,
    /**
     * The outstanding request this report is about.
     *
     * Round 4: sender + page was not enough identity. A render can fail late, after the app has
     * moved on to a NEW request for the same page (a retry, or a fallback render), and the old
     * report would then settle the new request. When a caller supplies the run and render
     * phase, both must match the outstanding request or the report is ignored.
     */
    identity: { readonly runId: string; readonly reason: string; readonly requestId: string; readonly purpose: BitmapRequest["purpose"] },
  ): boolean {
    const key = this.#key(pageKey, identity.requestId);
    const pending = this.#pending.get(key);
    if (!pending) return false;
    // A failure report is bound to the asking renderer for the same reason a bitmap is.
    if (pending.senderId !== senderId) return false;

    // Identity is REQUIRED (review round 5, finding 3). Missing fields used to be accepted, so a
    // report that named neither run nor phase could settle whatever request happened to be
    // outstanding for that page.
    if (pending.request.runId !== identity.runId || pending.request.pageKey !== pageKey ||
        pending.request.purpose !== identity.purpose) return false;

    // The phase must match the render main is CURRENTLY waiting for, not the phase the renderer
    // started with. After an over-cap refusal the outstanding render is the fallback, so a
    // failure of the FALLBACK must be reported as `fallback_after_cap`; checking the original
    // `request.reason` would reject the only report that can settle it.
    const outstandingPhase = pending.fallbackIssued ? "fallback_after_cap" : pending.request.reason;
    if (identity.reason !== outstandingPhase) return false;
    clearTimeout(pending.timer);
    this.#pending.delete(key);
    pending.reject(new BitmapRejected(code, reason));
    return true;
  }

  /** Abandon every pending request on session shutdown. */
  abortAll(reason: string): void {
    // Latch shutdown FIRST (round 7, finding 1). Clearing the map alone left the window open:
    // a request still inside its `isCommitted`/`isSelected` awaits would register afterwards and
    // wait out the request timer, because the abort had already happened.
    this.#aborted = { reason };
    this.#generation += 1;

    for (const [pageKey, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new BitmapRejected("unknown_run", reason));
      this.#pending.delete(pageKey);
    }
  }

  /**
   * Re-open the broker for a new run.
   *
   * `abortAll` latches a permanent shutdown for the *current* run's lifetime. Gate 3b-ii and
   * later UI flows start a fresh run on a live session, so the latch has to be clearable at a
   * deliberate boundary rather than being a one-way door.
   */
  reset(): void {
    this.#aborted = null;
  }

  /** Has this broker been shut down? Diagnostic only. */
  get isAborted(): boolean {
    return this.#aborted !== null;
  }

}

/** Thrown when a bitmap cannot be obtained. Carries a code, never a stack trace. */
export class BitmapRejected extends Error {
  constructor(
    readonly code: BitmapRejectionCode,
    message: string,
    readonly mimeType?: string,
  ) {
    super(message);
    this.name = "BitmapRejected";
  }
}
