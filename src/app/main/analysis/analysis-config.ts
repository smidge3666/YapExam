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
  /** Digital producer: how a ruled line is recognised as an underline (contract §4.1). */
  readonly nativeRuleMaxHeightPt: number;
  readonly nativeRuleMinWidthPt: number;
  readonly nativeUnderlineBaselineMinPt: number;
  readonly nativeUnderlineBaselineMaxPt: number;
  readonly nativeUnderlineWidthRatioMin: number;
  readonly nativeUnderlineWidthRatioMax: number;
  /** Digital producer: how big a picture must be to be a figure, not an ornament. */
  readonly nativeFigureMinSidePt: number;
  /** Digital structure call: the most items one page may send. */
  readonly structureCallMaxItems: number;
  /** Digital marks: the longest printed label that can still be a mark cell. */
  readonly nativeMarkLabelMaxChars: number;
  /**
   * Digital marks: the words a printed mark cell may carry beside its number.
   *
   * `[2 markah]` and `2 marks` are readable marks, not unreadable ones: the number is
   * printed and the word only says what the number counts. The vocabulary is configuration
   * because it is paper-and-subject wording (Bahasa Melayu `markah`, English `mark`/`marks`),
   * not a rule of the glyphs, and a fourth language would be a config change rather than a
   * code change.
   */
  readonly nativeMarkUnits: readonly string[];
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

  /**
   * 1.5 pt — a path this thin is a rule, not a box. Measured on the digital Biologi
   * scheme (29 pages): every table-cell fill AND every underline in the document is
   * 0.48 pt tall, while every drawn table border is a `stroke` path 1 pt tall. 1.5
   * separates rules from borders with 2x headroom on the rule side.
   */
  nativeRuleMaxHeightPt: 1.5,

  /**
   * 8 pt — below this a rule spans no glyph and cannot be an underline. The digital
   * scheme's underlines are 97–343 pt wide; its cell fills are 100–500 pt. 8 is the
   * "some text must fit on it" floor, not a tuned value.
   */
  nativeRuleMinWidthPt: 8,

  /**
   * 0..5 pt — how far below a glyph baseline a rule may sit and still underline it.
   * Measured: the 13 confirmed body underlines sit 3.16–4.16 pt below their run's
   * baseline (a 12 pt font); the same-measurement decoys sat in the same band, so the
   * band itself is NOT the discriminator — the width ratio is. This band only rejects
   * rules that are nowhere near a baseline.
   */
  nativeUnderlineBaselineMinPt: 0,
  nativeUnderlineBaselineMaxPt: 5,

  /**
   * 0.85–1.20 x — the ruled line must be about as wide as the text run it marks.
   * Measured on the digital scheme: of 130 rule/text overlaps, the 13 genuine
   * underlines fall at 1.03–1.20x their run's width (confirmed by eye on pages 6, 15,
   * 21, 23), while table-cell shading sits at 2–10x (63 overlaps) or 10x+ (27).
   * Pure cell fills that happen to hug one run stay indistinguishable from an
   * underline by any means available in the content stream; the ambiguity is one of
   * the deferred items in the gate report.
   */
  nativeUnderlineWidthRatioMin: 0.85,
  nativeUnderlineWidthRatioMax: 1.2,

  /**
   * 8 pt — below this a picture placement is an ornament (a bullet, a line), not a
   * diagram worth a `<figure>` placeholder. The digital scheme places 3 images and
   * every one is 45x45 or 100x100 pt; the scanned question papers place up to 31.
   */
  nativeFigureMinSidePt: 8,

  /**
   * 400 — the most items one structure call may describe. Measured: the largest page
   * of the digital Biologi scheme carries 106 non-empty items, so 400 is 3.8x the
   * largest observed page. Above it the page is refused as `page_too_complex` rather
   * than truncated: a truncated item list would silently drop printed marks.
   */
  structureCallMaxItems: 400,

  /**
   * 24 — how long a printed mark label may be and still be treated as a mark cell rather
   * than as prose. Measured on the digital scheme, mark cells are **1–3** characters (`1`,
   * `2`, `10`) and the longest printed mark phrase is `[2 markah]` at 10; the shortest
   * scheme answer line is 18. 24 is above every mark label observed and below every
   * answer line, so a printed label whose number cannot be read is still a mark (and
   * settles the page), while prose that happens to contain a digit is not.
   */
  nativeMarkLabelMaxChars: 24,

  /**
   * The mark units the two languages of a Malaysian SPM paper print. Lower-cased and matched
   * case-insensitively; the singular/plural pair is listed rather than stemmed so a
   * near-miss word (`marking`, `marked`) cannot become a unit.
   */
  nativeMarkUnits: Object.freeze(["markah", "mark", "marks"]),
});

/**
 * The config subset the page Task receives, projected from this module.
 *
 * Exported so the SHIPPED projection is a value a test can inspect, not a literal buried
 * inside Electron registration. Review round 3 found `nativeMarkUnits` defined here and
 * passed by **no** production path, so the shipped product silently used a hardcoded
 * fallback list while the config key looked authoritative — a fourth language would have
 * been a code change after all. Every key below is deliberately listed by name rather than
 * spread, so adding a config key can never silently fail to reach the task.
 */
export function pageTaskConfigFrom(config: AnalysisConfig): AnalysisConfigSubset {
  return {
    renderLongEdgePx: config.renderLongEdgePx,
    timeoutMs: config.timeoutMs,
    slowEndpointWarnMs: config.slowEndpointWarnMs,
    retryCap: config.retryCap,
    backoffBaseMs: config.backoffBaseMs,
    backoffMaxMs: config.backoffMaxMs,
    lowConfidenceThreshold: config.lowConfidenceThreshold,
    digitalTextRunMin: config.digitalTextRunMin,
    structureCallMaxItems: config.structureCallMaxItems,
    nativeMarkLabelMaxChars: config.nativeMarkLabelMaxChars,
    nativeMarkUnits: config.nativeMarkUnits,
  };
}

/** The shape `pageTaskConfigFrom` produces; a subset of `AnalysisConfig` by design. */
export type AnalysisConfigSubset = Pick<
  AnalysisConfig,
  | "renderLongEdgePx"
  | "timeoutMs"
  | "slowEndpointWarnMs"
  | "retryCap"
  | "backoffBaseMs"
  | "backoffMaxMs"
  | "lowConfidenceThreshold"
  | "digitalTextRunMin"
  | "structureCallMaxItems"
  | "nativeMarkLabelMaxChars"
  | "nativeMarkUnits"
>;
