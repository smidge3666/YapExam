/**
 * Model-reply validation and the shared host normaliser (contract §5, §16h, §19).
 *
 * Two jobs, deliberately in one file because they must agree on one shape:
 *
 * 1. **Validation** is strict and ordered; the first failure decides the outcome.
 *    Structural problems are retryable, but three cases are *not* a retry:
 *      - an empty / `null` / vacuous body is `empty_model_result` (owner §19.3);
 *      - a printed mark whose value cannot be read is `null_mark_value` (owner §3);
 *      - a scheme page with marks but zero anchors is a non-blocking flag (§19.2).
 *
 * 2. **Normalisation** turns either producer's raw reply into one `PageAnalysis`
 *    shape. The vision path is built in 3b-i; the digital path in 3b-ii feeds the
 *    same function (decisions §1). Boxes arrive normalised 0–1 and stay that way
 *    here — the page-point conversion is the overlay's job (contract §12).
 *
 * Nothing here knows what a section is called, what a mark policy is, or which exam
 * board printed the page (spec §22 rules 3–4).
 */

import { MARK_ROLES, type MarkObservation, type MarkRole } from "@shared/analysis.js";

/** Raw shapes accepted from a model reply, before normalisation. */
export interface RawReplyRoot {
  readonly sectionHeading?: unknown;
  readonly confidence?: unknown;
  readonly transcript?: unknown;
  readonly blocks?: unknown;
  readonly figures?: unknown;
}

export type ValidationFailureCode =
  | "empty_model_result"
  | "malformed_output"
  | "null_mark_value";

export interface ValidationIssue {
  readonly code: ValidationFailureCode;
  /** Fixed, safe text. Never echoes model output (contract §16, decisions §20.8). */
  readonly message: string;
  /** True when re-asking could plausibly fix it. */
  readonly retryable: boolean;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issue: ValidationIssue };

const RETRYABLE_MALFORMED: ValidationIssue = {
  code: "malformed_output",
  message: "The model reply did not match the required page shape.",
  retryable: true,
};

function malformed(message: string): ValidationResult<never> {
  return { ok: false, issue: { ...RETRYABLE_MALFORMED, message } };
}

function emptyResult(message: string): ValidationResult<never> {
  return { ok: false, issue: { code: "empty_model_result", message, retryable: false } };
}

function nullMark(message: string): ValidationResult<never> {
  return { ok: false, issue: { code: "null_mark_value", message, retryable: true } };
}

/**
 * Parse the model's text as JSON, distinguishing the three failure classes.
 *
 * The distinction matters and is owner-decided: `""`, `"null"` and `"{}"` are
 * delivery failures that must not be retried as if they were a badly formatted
 * page (they would re-pay for a broken endpoint), while `{...invalid...}` is a
 * retryable structural problem.
 */
export function parseReplyText(text: string): ValidationResult<RawReplyRoot> {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return emptyResult("The model returned an empty body.");
  }
  if (trimmed === "null") {
    return emptyResult("The model returned JSON null instead of a page.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return malformed("The model reply was not valid JSON.");
  }

  if (parsed === null) return emptyResult("The model returned JSON null instead of a page.");
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    return malformed("The model reply was not a JSON object.");
  }

  const root = parsed as RawReplyRoot;
  if (Object.keys(root).length === 0) {
    return emptyResult("The model returned an empty JSON object.");
  }
  return { ok: true, value: root };
}

/** A normalised box in the 0–1 space the model reports. */
export interface NormalisedBoxValue {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const BOX_TOLERANCE = 0.001;

function readBox(value: unknown): NormalisedBoxValue | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const x = raw["x"];
  const y = raw["y"];
  const width = raw["width"];
  const height = raw["height"];
  if (
    typeof x !== "number" || !Number.isFinite(x) ||
    typeof y !== "number" || !Number.isFinite(y) ||
    typeof width !== "number" || !Number.isFinite(width) ||
    typeof height !== "number" || !Number.isFinite(height)
  ) {
    return null;
  }
  if (x < 0 || y < 0 || width <= 0 || height <= 0) return null;
  if (x + width > 1 + BOX_TOLERANCE || y + height > 1 + BOX_TOLERANCE) return null;
  return { x, y, width, height };
}

/** A validated block, before page-level provenance is attached. */
export interface NormalisedBlock {
  readonly number: string;
  readonly box: NormalisedBoxValue;
  readonly children: readonly string[];
  readonly observations: readonly MarkObservation[];
  readonly stimulusRefs: readonly string[];
  readonly figureRefs: readonly string[];
}

export interface NormalisedFigure {
  readonly figureId: string;
  readonly box: NormalisedBoxValue;
  readonly caption: string | null;
  readonly shared: boolean;
}

/** The validated content of one page, independent of which path produced it. */
export interface NormalisedPageContent {
  readonly transcript: string;
  readonly sectionHeading: string | null;
  readonly confidence: number;
  readonly blocks: readonly NormalisedBlock[];
  readonly figures: readonly NormalisedFigure[];
}

/** Roman-numeral child marker at the end of a printed number: `1(c)(ii)`. */
const ROMAN_CHILD = /\((?=[ivx])[ivx]+\)$/i;

/**
 * Validate a parsed reply into normalised page content.
 *
 * Ordered checks; the first failure wins, so the reported code is the one that
 * actually stopped the page (the audit asked for exactly this ordering).
 */
export function validateReply(
  root: RawReplyRoot,
  options: {
    readonly pageKey: string;
    readonly slot: "question" | "scheme";
  },
): ValidationResult<NormalisedPageContent> {
  const transcript = root.transcript;
  if (typeof transcript !== "string" || transcript.trim().length === 0) {
    return emptyResult("The model returned a page with no transcript.");
  }

  const confidence = root.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
    return malformed("The model reply did not include a numeric confidence.");
  }

  const sectionHeading = root.sectionHeading;
  if (sectionHeading !== null && typeof sectionHeading !== "string") {
    return malformed("The model reply's section heading was neither text nor null.");
  }

  if (!Array.isArray(root.blocks)) {
    return malformed("The model reply did not include a blocks array.");
  }
  if (!Array.isArray(root.figures)) {
    return malformed("The model reply did not include a figures array.");
  }

  const blocks: NormalisedBlock[] = [];
  const seenObservationIds = new Set<string>();
  const figureIdsInTranscript = new Set(
    [...transcript.matchAll(/<figure\s+id="([^"]+)"\s*\/>/g)].map((match) => match[1]!),
  );

  for (const [index, rawBlock] of root.blocks.entries()) {
    if (typeof rawBlock !== "object" || rawBlock === null || Array.isArray(rawBlock)) {
      return malformed(`Block ${index} was not an object.`);
    }
    const block = rawBlock as Record<string, unknown>;

    const number = block["number"];
    if (typeof number !== "string" || number.trim().length === 0) {
      return malformed(`Block ${index} had no printed question number.`);
    }
    // Romans group under their parent (spec §22 rule 9). A reply that emits a roman
    // as an independent unit is structurally wrong, not merely unusual.
    if (ROMAN_CHILD.test(number.trim())) {
      return malformed(`Block ${number} was reported as an independent roman sub-part.`);
    }

    const box = readBox(block["box"]);
    if (!box) return malformed(`Block ${number} had an unusable box.`);

    const children = readStringArray(block["children"], `Block ${number} children`);
    if (children === null) return malformed(`Block ${number} children were not a string list.`);

    const stimulusRefs = readStringArray(block["stimulusRefs"], `Block ${number} stimulusRefs`);
    if (stimulusRefs === null) {
      return malformed(`Block ${number} stimulusRefs were not a string list.`);
    }

    const figureRefs = readStringArray(block["figureRefs"], `Block ${number} figureRefs`);
    if (figureRefs === null) {
      return malformed(`Block ${number} figureRefs were not a string list.`);
    }

    const observations: MarkObservation[] = [];
    const rawMarks = block["observations"];
    if (rawMarks !== undefined) {
      if (!Array.isArray(rawMarks)) {
        return malformed(`Block ${number} observations were not a list.`);
      }
      for (const [markIndex, rawMark] of rawMarks.entries()) {
        if (typeof rawMark !== "object" || rawMark === null || Array.isArray(rawMark)) {
          return malformed(`Block ${number} observation ${markIndex} was not an object.`);
        }
        const mark = rawMark as Record<string, unknown>;

        const role = mark["role"];
        if (typeof role !== "string" || !MARK_ROLES.includes(role as MarkRole)) {
          return malformed(`Block ${number} observation ${markIndex} had an unknown mark role.`);
        }

        const label = mark["label"];
        if (typeof label !== "string" || label.trim().length === 0) {
          return malformed(`Block ${number} observation ${markIndex} had no printed label.`);
        }

        const value = mark["value"];
        if (value === null) {
          // Owner decision §3: a printed label with an unreadable value is never
          // guessed. It is retried, then settles as a failed page.
          return nullMark(
            `A printed mark label on ${options.pageKey} could not be read as a number.`,
          );
        }
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
          return malformed(`Block ${number} observation ${markIndex} had a non-numeric value.`);
        }

        const observationId = `obs:${options.pageKey}:${seenObservationIds.size + 1}`;
        if (seenObservationIds.has(observationId)) {
          return malformed("Two observations on this page shared an identifier.");
        }
        seenObservationIds.add(observationId);

        observations.push({ observationId, role: role as MarkRole, label, value });
      }
    }

    // Every figure a block references must exist on the page, and be present in the
    // transcript as a literal placeholder (§10).
    for (const figureId of figureRefs) {
      if (!figureIdsInTranscript.has(figureId)) {
        return malformed(`Figure ${figureId} was referenced but missing from the transcript.`);
      }
    }

    blocks.push({ number: number.trim(), box, children, observations, stimulusRefs, figureRefs });
  }

  const figures: NormalisedFigure[] = [];
  const seenFigureIds = new Set<string>();
  for (const [index, rawFigure] of root.figures.entries()) {
    if (typeof rawFigure !== "object" || rawFigure === null || Array.isArray(rawFigure)) {
      return malformed(`Figure ${index} was not an object.`);
    }
    const figure = rawFigure as Record<string, unknown>;
    const figureId = figure["figureId"] ?? figure["figure_id"] ?? figure["id"];
    if (typeof figureId !== "string" || figureId.trim().length === 0) {
      return malformed(`Figure ${index} had no identifier.`);
    }
    if (seenFigureIds.has(figureId)) {
      return malformed(`Figure ${figureId} was reported twice.`);
    }
    seenFigureIds.add(figureId);
    const box = readBox(figure["box"]);
    if (!box) return malformed(`Figure ${figureId} had an unusable box.`);
    const caption = figure["caption"];
    if (caption !== null && caption !== undefined && typeof caption !== "string") {
      return malformed(`Figure ${figureId} had a non-text caption.`);
    }
    figures.push({
      figureId,
      box,
      caption: typeof caption === "string" ? caption : null,
      shared: typeof figure["shared"] === "boolean" ? figure["shared"] : false,
    });
  }

  // The figure list and the transcript must agree in BOTH directions (contract §5):
  // a placeholder with no figure cannot be located, and a figure with no placeholder is
  // data the transcript does not show — either would silently disagree with the overlay.
  for (const figureId of figureIdsInTranscript) {
    if (!seenFigureIds.has(figureId)) {
      return malformed(`Transcript placeholder ${figureId} had no matching figure.`);
    }
  }
  for (const figureId of seenFigureIds) {
    if (!figureIdsInTranscript.has(figureId)) {
      return malformed(`Figure ${figureId} was reported but missing from the transcript.`);
    }
  }

  return {
    ok: true,
    value: {
      transcript,
      sectionHeading: typeof sectionHeading === "string" ? sectionHeading : null,
      confidence,
      blocks,
      figures,
    },
  };
}

function readStringArray(value: unknown, what: string): readonly string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    out.push(item);
  }
  return out;
}

// --- page flags -------------------------------------------------------------

/** Count `<b>`/`<u>` anchor spans in a transcript, for the zero-anchor guardrail. */
export function countAnchors(transcript: string): number {
  const bold = transcript.match(/<b>[\s\S]*?<\/b>/g)?.length ?? 0;
  const underline = transcript.match(/<u>[\s\S]*?<\/u>/g)?.length ?? 0;
  return bold + underline;
}

/** Total mark observations on a page. */
export function countObservations(blocks: readonly NormalisedBlock[]): number {
  return blocks.reduce((total, block) => total + block.observations.length, 0);
}

/**
 * Owner guardrail §19.2: a **scheme** page that carries mark observations but no
 * bold/underline anchors commits with a non-blocking warning, not a page error.
 *
 * The rationale is a prompt or rasterisation problem, not a broken page: failing it
 * would force a re-payment for marks that were read correctly.
 */
export function shouldFlagZeroAnchor(
  slot: "question" | "scheme",
  content: NormalisedPageContent,
): boolean {
  if (slot !== "scheme") return false;
  return countObservations(content.blocks) > 0 && countAnchors(content.transcript) === 0;
}
