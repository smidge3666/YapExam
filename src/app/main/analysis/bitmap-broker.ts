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
  | "duplicate";

export type BitmapAcceptance =
  | { readonly accepted: true; readonly pageKey: string; readonly bytes: number }
  | { readonly accepted: false; readonly code: BitmapRejectionCode; readonly message: string };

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
}

/** A pending request main is waiting on. */
interface PendingRequest {
  readonly request: BitmapRequest;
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
  /** How long a page request may wait for the renderer before it settles as a failure. */
  readonly requestTimeoutMs: number;
  /** Is this page already committed? Decided by the caller from committed Documents. */
  readonly isCommitted: (runId: string, pageKey: string) => Promise<boolean>;
  /** Is this page inside the run's selected range? */
  readonly isSelected: (runId: string, pageKey: string) => Promise<boolean>;
}

export class BitmapBroker {
  readonly #pending = new Map<string, PendingRequest>();
  readonly #inFlight = new Set<string>();
  /** Rejections recorded for a page so a retried render cannot loop on the same fault. */
  readonly #rejections = new Map<string, BitmapRejectionCode>();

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
    if (await this.options.isCommitted(request.runId, request.pageKey)) {
      throw new BitmapRejected("already_committed", "page is already committed");
    }
    if (!(await this.options.isSelected(request.runId, request.pageKey))) {
      throw new BitmapRejected("page_out_of_range", "page is outside the selected range");
    }
    if (this.#pending.has(request.pageKey) || this.#inFlight.size > 0) {
      throw new BitmapRejected("busy", "another page bitmap is already in flight");
    }

    this.#inFlight.add(request.pageKey);
    try {
      return await new Promise<PageBitmap>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.#pending.delete(request.pageKey);
          this.#inFlight.delete(request.pageKey);
          reject(new BitmapRejected("unknown_page", "the renderer did not supply this page in time"));
        }, this.options.requestTimeoutMs);

        this.#pending.set(request.pageKey, { request, resolve, reject, timer, senderId });
      });
    } catch (error) {
      this.#inFlight.delete(request.pageKey);
      throw error;
    }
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
    if (await this.options.isCommitted(input.runId, input.pageKey)) {
      return this.#reject(input.pageKey, "already_committed", "page is already committed");
    }

    if (input.bytes.byteLength > this.options.imageBytesCap) {
      // Settle any waiting request NOW. The review found the over-cap path returning
      // `too_large` twice and leaving the page to die on a generic request timeout, which
      // made a correct, terminal condition look like a hung renderer.
      const oversized = this.#pending.get(input.pageKey);
      if (oversized) {
        clearTimeout(oversized.timer);
        this.#pending.delete(input.pageKey);
        this.#inFlight.delete(input.pageKey);
        oversized.reject(
          new BitmapRejected(
            "too_large",
            `page image is ${input.bytes.byteLength} B, over the ${this.options.imageBytesCap} B cap`,
          ),
        );
      }
      return this.#reject(
        input.pageKey,
        "too_large",
        `page image is ${input.bytes.byteLength} B, over the ${this.options.imageBytesCap} B cap`,
      );
    }

    const pending = this.#pending.get(input.pageKey);
    if (!pending) {
      const prior = this.#rejections.get(input.pageKey);
      return {
        accepted: false,
        code: prior ?? "unknown_page",
        message: "no outstanding request for this page",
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
  ): boolean {
    const pending = this.#pending.get(pageKey);
    if (!pending) return false;
    // A failure report is bound to the asking renderer for the same reason a bitmap is.
    if (pending.senderId !== null && senderId !== null && pending.senderId !== senderId) return false;
    clearTimeout(pending.timer);
    this.#pending.delete(pageKey);
    this.#inFlight.delete(pageKey);
    this.#rejections.set(pageKey, code);
    pending.reject(new BitmapRejected(code, reason));
    return true;
  }

  /** Abandon every pending request; used when a run stops. */
  abortAll(reason: string): void {
    for (const [pageKey, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new BitmapRejected("unknown_run", reason));
      this.#pending.delete(pageKey);
      this.#inFlight.delete(pageKey);
    }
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
