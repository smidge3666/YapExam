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
 * - Only one page may be in flight (`concurrency: 1`, owner §4). A second request while
 *   one is pending is refused rather than queued, so "one at a time" is a property of
 *   the host and not of timing luck.
 *
 * No credential, prompt or model output crosses this seam in either direction.
 */

export type BitmapRejectionCode =
  | "already_committed"
  | "too_large"
  | "unknown_run"
  | "unknown_page"
  | "page_out_of_range"
  | "busy"
  | "duplicate"
  /** The page was routed to the digital path; its image is not used (§4.1). */
  | "digital_page";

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
}

/** A validated page bitmap inside main. */
export interface PageBitmap {
  readonly pageKey: string;
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly longEdgePx: number;
  /** `showText` operators on this page, supplied by the same renderer pass. */
  readonly textRuns: number;
  /**
   * The page's own height in PDF points.
   *
   * Supplied by the same renderer pass and used only to record the page's frame (§3.3);
   * the digital path re-reads it in main, because that is where the page's content is
   * read and two sources for one number would be one too many.
   */
  readonly pageHeightPt?: number;
}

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
  readonly resolve: (bitmap: PageBitmap) => void;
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
  readonly #inFlight = new Set<string>();
  /** Rejections recorded for a page so a retried render cannot loop on the same fault. */
  readonly #rejections = new Map<string, BitmapRejectionCode>();
  /** Pages analysed from their own text layer: no image may be accepted for them (§4.1). */
  readonly #digital = new Set<string>();

  constructor(private readonly options: BitmapBrokerOptions) {}

  /** Pages with an unresolved request. Used by the leak/cycle checks. */
  get pendingCount(): number {
    return this.#pending.size;
  }

  /** Pages currently being rendered (owner §4: at most one). */
  get inFlightCount(): number {
    return this.#inFlight.size;
  }

  /**
   * Ask for one page bitmap and wait for it.
   *
   * Refuses rather than queues when another page is already in flight: a queue would
   * hide the fact that concurrency is 1 by design.
   */
  async request(request: BitmapRequest, senderId: number | null = null): Promise<PageBitmap> {
    // A fresh request re-opens routing for this page: the previous attempt's verdict must
    // not decide what happens to a retry's image.
    this.#digital.delete(request.pageKey);
    // Refuse immediately if shutdown has already happened. This is the cheap check; the
    // authoritative one is repeated after the awaits below, because shutdown can begin while
    // this request is still being validated.
    this.#assertNotAborted();

    if (await this.options.isCommitted(request.runId, request.pageKey)) {
      throw new BitmapRejected("already_committed", "page is already committed");
    }
    // The committed/selected checks are awaited I/O: a close can land in between, so the
    // shutdown state is re-checked on the other side of each one.
    this.#assertNotAborted();

    if (!(await this.options.isSelected(request.runId, request.pageKey))) {
      throw new BitmapRejected("page_out_of_range", "page is outside the selected range");
    }
    this.#assertNotAborted();

    if (this.#pending.has(request.pageKey) || this.#inFlight.size > 0) {
      throw new BitmapRejected("busy", "another page bitmap is already in flight");
    }

    this.#inFlight.add(request.pageKey);
    try {
      return await new Promise<PageBitmap>((resolve, reject) => {
        // Final gate, synchronous with registration: after this point the entry is visible to
        // `abortAll`, so a shutdown either saw it or will see it.
        if (this.#aborted) {
          this.#inFlight.delete(request.pageKey);
          reject(new BitmapRejected("unknown_run", this.#aborted.reason));
          return;
        }

        const timer = setTimeout(() => {
          this.#pending.delete(request.pageKey);
          this.#inFlight.delete(request.pageKey);
          reject(new BitmapRejected("unknown_page", "the renderer did not supply this page in time"));
        }, this.options.requestTimeoutMs);

        this.#pending.set(request.pageKey, {
          request,
          expectedLongEdgePx: request.longEdgePx,
          fallbackIssued: false,
          resolve,
          reject,
          timer,
          senderId,
        });
      });
    } catch (error) {
      this.#inFlight.delete(request.pageKey);
      throw error;
    }
  }

  /** Throw if the broker has been shut down. */
  #assertNotAborted(): void {
    if (this.#aborted) throw new BitmapRejected("unknown_run", this.#aborted.reason);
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
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
    readonly longEdgePx: number;
    readonly textRuns: number;
    /** The renderer that supplied these bytes, when main knows it. */
    readonly senderId?: number | null;
  }): Promise<BitmapAcceptance> {
    // A digital page's image is never wanted: its content is the file's own text, and
    // accepting a bitmap for it would mean a model could be asked to read a page it was
    // never supposed to see (contract §4.1, §16j).
    if (this.#digital.has(input.pageKey)) {
      return {
        accepted: false,
        code: "digital_page",
        message: "this page is analysed from its own text layer, not from an image",
      };
    }

    if (await this.options.isCommitted(input.runId, input.pageKey)) {
      return this.#reject(input.pageKey, "already_committed", "page is already committed");
    }

    // Bind the submission to the outstanding request BEFORE the payload is judged.
    //
    // Round 3, finding 1: the previous order settled the page on the first over-cap render,
    // so the renderer's one fallback had no outstanding request to land on and the shipped
    // fallback could never succeed. Everything below — size included — now applies to a
    // request that has already been established as this run/page/sender/render phase.
    const pending = this.#pending.get(input.pageKey);
    if (!pending) {
      const prior = this.#rejections.get(input.pageKey);
      return {
        accepted: false,
        code: prior ?? "unknown_page",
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
    if (pending.senderId !== null && input.senderId != null && pending.senderId !== input.senderId) {
      return {
        accepted: false,
        code: "unknown_page",
        message: "this page was requested from a different renderer",
      };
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

    if (input.bytes.byteLength > this.options.imageBytesCap) {
      // The FIRST over-cap submission is not terminal: keep the same request outstanding and ask
      // for exactly one smaller render. The second is terminal.
      if (!pending.fallbackIssued) {
        pending.fallbackIssued = true;
        pending.expectedLongEdgePx = this.options.fallbackLongEdgePx;
        return {
          accepted: false,
          code: "too_large",
          message: `page image is ${input.bytes.byteLength} B, over the ${this.options.imageBytesCap} B cap; re-rendering at ${this.options.fallbackLongEdgePx} px`,
          retryLongEdgePx: this.options.fallbackLongEdgePx,
        };
      }

      // Second over-cap render: settle the waiting page NOW as a typed, terminal failure.
      // Round 2's review found the over-cap path leaving the page to die on a generic request
      // timeout; round 3 found the opposite error, settling too early. This is the terminal case.
      clearTimeout(pending.timer);
      this.#pending.delete(input.pageKey);
      this.#inFlight.delete(input.pageKey);
      const message = `page image is ${input.bytes.byteLength} B, over the ${this.options.imageBytesCap} B cap after one re-render`;
      pending.reject(new BitmapRejected("too_large", message));
      return this.#reject(input.pageKey, "too_large", message);
    }

    clearTimeout(pending.timer);
    this.#pending.delete(input.pageKey);
    this.#inFlight.delete(input.pageKey);
    this.#rejections.delete(input.pageKey);

    pending.resolve({
      pageKey: input.pageKey,
      bytes: input.bytes,
      mimeType: input.mimeType,
      pixelWidth: input.pixelWidth,
      pixelHeight: input.pixelHeight,
      longEdgePx: input.longEdgePx,
      textRuns: input.textRuns,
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
    identity: { readonly runId: string; readonly reason: string },
  ): boolean {
    const pending = this.#pending.get(pageKey);
    if (!pending) return false;
    // A failure report is bound to the asking renderer for the same reason a bitmap is.
    if (pending.senderId !== null && senderId !== null && pending.senderId !== senderId) return false;

    // Identity is REQUIRED (review round 5, finding 3). Missing fields used to be accepted, so a
    // report that named neither run nor phase could settle whatever request happened to be
    // outstanding for that page.
    if (pending.request.runId !== identity.runId) return false;

    // The phase must match the render main is CURRENTLY waiting for, not the phase the renderer
    // started with. After an over-cap refusal the outstanding render is the fallback, so a
    // failure of the FALLBACK must be reported as `fallback_after_cap`; checking the original
    // `request.reason` would reject the only report that can settle it.
    const outstandingPhase = pending.fallbackIssued ? "fallback_after_cap" : pending.request.reason;
    if (identity.reason !== outstandingPhase) return false;
    clearTimeout(pending.timer);
    this.#pending.delete(pageKey);
    this.#inFlight.delete(pageKey);
    this.#rejections.set(pageKey, code);
    pending.reject(new BitmapRejected(code, reason));
    return true;
  }

  /**
   * Let the host tell the broker what happened to one page's image (Gate 3b-ii).
   *
   * Two outcomes, one call:
   *
   * - `digital: true` — the page's own text layer was used, so its bitmap is **dropped**
   *   here and never sent anywhere. Nothing was outstanding for it (`pick` resolves the
   *   bitmap before routing), so there is nothing to cancel; the page is recorded as
   *   digital and a late submission for it is refused.
   * - `digital: false` — the vision path will use the bitmap it already holds.
   *
   * The record is per page and cleared when the page is (re)requested, so a retried page
   * is never pre-judged by an earlier attempt's routing.
   */
  markOutcome(input: { readonly pageKey: string; readonly digital: boolean }): void {
    if (input.digital) this.#digital.add(input.pageKey);
    else this.#digital.delete(input.pageKey);
  }

  /** Was this page analysed from its own text layer (so no image may be accepted)? */
  isDigital(pageKey: string): boolean {
    return this.#digital.has(pageKey);
  }

  /** Pages routed to the digital path in this broker's lifetime, for the report/tests. */
  get digitalPages(): readonly string[] {
    return [...this.#digital];
  }

  /** Abandon every pending request; used when a run stops. */
  abortAll(reason: string): void {
    // Latch shutdown FIRST (round 7, finding 1). Clearing the map alone left the window open:
    // a request still inside its `isCommitted`/`isSelected` awaits would register afterwards and
    // wait out the request timer, because the abort had already happened.
    this.#aborted = { reason };

    for (const [pageKey, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new BitmapRejected("unknown_run", reason));
      this.#pending.delete(pageKey);
      this.#inFlight.delete(pageKey);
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

  #reject(pageKey: string, code: BitmapRejectionCode, message: string): BitmapAcceptance {
    this.#rejections.set(pageKey, code);
    return { accepted: false, code, message };
  }
}

/** Thrown when a bitmap cannot be obtained. Carries a code, never a stack trace. */
export class BitmapRejected extends Error {
  constructor(
    readonly code: BitmapRejectionCode,
    message: string,
  ) {
    super(message);
    this.name = "BitmapRejected";
  }
}
