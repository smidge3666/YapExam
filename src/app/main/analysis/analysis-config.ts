/**
 * THE analysis config module (contract §6).
 *
 * Every tunable number in Phase 3 lives here and nowhere else. No other module
 * may hold a literal for any of these; a magic number outside this file is a
 * review finding (spec §22 rule 12 / decisions §16).
 *
 * Each value cites the measurement it came from. Values that came from an owner
 * decision say so and point at `docs/handoff/decisions.md`; values that came from
 * a measurement cite the number, not an adjective.
 *
 * Deliberately absent: model id, thinking level, temperature, and the schema.
 * Those come from role routing and the schema file at run time — never from code
 * (brief: "the default must come from the role setting, not from code").
 */

export interface AnalysisConfig {
  readonly renderLongEdgePx: number;
  /** How long main waits for the renderer to supply one page's bitmap. */
  readonly bitmapRequestTimeoutMs: number;
  readonly pagesPerCall: number;
  readonly concurrency: number;
  readonly timeoutMs: number;
  readonly slowEndpointWarnMs: number;
  readonly retryCap: number;
  readonly backoffBaseMs: number;
  readonly backoffMaxMs: number;
  readonly lowConfidenceThreshold: number;
  readonly imageBytesCap: number;
  readonly imageBytesFallbackLongEdgePx: number;
  readonly digitalTextRunMin: number;
  readonly restartsBeforePageError: number;
}

export const ANALYSIS_CONFIG: AnalysisConfig = Object.freeze({
  /**
   * 1600 — Gate 1 measured 1024 / 1600 / 2048 on the same page at
   * 36.608 s / 34.051 s / 41.938 s. 1600 was fastest and tied 2048 on every
   * criterion; 2048 costs +23% time and 1.48x bytes on the same page for no
   * measured gain. 1024 produced `value: null` on an earlier prompt revision.
   */
  renderLongEdgePx: 1600,

  /**
   * 120 000 — a render must not be cut off by a short timer (a 29-page scanned paper
   * renders tens of MB), but a renderer that died must not hang the run forever. Two
   * minutes is above every measured render and far below a user's patience for a stuck
   * page; a timeout here is a retryable page failure, not a lost run.
   */
  bitmapRequestTimeoutMs: 120_000,

  /** 1 — every Gate 1 call sent exactly one image. No 2-per-call measurement exists. */
  pagesPerCall: 1,

  /**
   * 1 — owner decision: rasterise one page at a time (decisions.md §4). Durable
   * runs concurrently-created tasks in parallel, so this must be enforced by the
   * host, not assumed from the runtime.
   */
  concurrency: 1,

  /**
   * 60 000 — owner decision §15b.1. In the n=31 Gate 1 image calls, 18 (58%)
   * exceed 40 s and 9 (29%) exceed 60 s, all at `high`. NOT proven safe at
   * `medium`: the medium/low evidence is 3 calls and one is 40.943 s. Validated
   * at Gate 5, not here.
   */
  timeoutMs: 60_000,

  /** 40 000 — owner decision §15b.1: emit `analysis.model.slow` without aborting. */
  slowEndpointWarnMs: 40_000,

  /**
   * 2 — Gate 1 had one prompt-revision-dependent null failure that resolved on
   * re-run and 0 failures across the final 10/10 round. 2 retries tolerates that
   * transient class without turning a broken prompt into 3x spend per page.
   */
  retryCap: 2,

  /** 2 000 — two retries span 2 s + 4 s = 6 s, which is 14% of a page at p50 43.8 s. */
  backoffBaseMs: 2_000,

  /** 30 000 — cap for 429/5xx where `Retry-After` may ask for a long wait; below p50. */
  backoffMaxMs: 30_000,

  /**
   * 0.80 — Gate 1 measured page confidence 0.92–0.99 and block confidence
   * 0.90–1.00 (n=31 pages, 135 blocks). Gates a warning, NOT a retry: below this
   * the page commits but is flagged and logged. The correctness gate is the null
   * mark rule, not this threshold.
   */
  lowConfidenceThreshold: 0.8,

  /**
   * 3 000 000 — owner decision §15b.6. Measured real-page max at 1600 px is
   * 875 208 B (3.43x headroom); a heavily scanned page reaches 1 742 334 B
   * (1.72x headroom). Over the cap: one re-render at the fallback edge, then the
   * visible `image_too_large` page error. No provider per-image limit is
   * discoverable, so this local cap is the only enforced one.
   */
  imageBytesCap: 3_000_000,

  /** 1024 — owner decision §15b.6 requires one lower re-render; lowest measured edge. */
  imageBytesFallbackLongEdgePx: 1024,

  /**
   * 20 — `showText` operator count measured on every page of all four papers
   * (95 pages). Digital pages span 72–290 runs; scanned pages span 0–2. 20 sits
   * in an empty band of 70. A char-count test misclassifies 4 pages (watermark
   * text with 42 chars but only 2 text runs).
   */
  digitalTextRunMin: 20,

  /**
   * 3 — a page that crashes the process three times settles as a visible page
   * error instead of blocking the run forever. Page Tasks set this limit
   * explicitly rather than inheriting `HarnessSettings.restartLimit`.
   */
  restartsBeforePageError: 3,
});
