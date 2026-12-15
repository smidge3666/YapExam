/**
 * Run identity, staleness and the manifest (contract §2.3, §10.2, §16f).
 *
 * One rule, stated once: an analysis is stale **iff** a PDF was replaced or removed, or
 * the per-slot page range changed (owner §15b.7). Schema and prompt edits are **not**
 * staleness: a schema edit re-tags locally with no model call, and a prompt edit is
 * visible per page through `promptHash`.
 *
 * This module is pure. It decides; the caller writes the manifest and shows the icon.
 */

import type { ExtractionVersion, PaperSlot, StalenessVerdict } from "@shared/analysis.js";
import type { PaperType } from "@shared/types.js";

/** Dispatch and saved prompt comparisons must choose the same variant for each page. */
export function usesObjectiveSchemePrompt(version: ExtractionVersion, paperType: PaperType | undefined, slot: PaperSlot): boolean {
  return version === 4 && paperType === "objective" && slot === "scheme";
}

/** Missing discriminator is the historical protocol, not a migration to v4. */
export function extractionVersionOf(record: { extractionVersion?: ExtractionVersion }): ExtractionVersion {
  const version = record.extractionVersion;
  if (version === undefined || version === 3) return 3;
  if (version === 4) return 4;
  throw new Error("Unsupported page extraction protocol.");
}

/** What the manifest recorded when the run started. */
export interface RecordedFingerprint {
  readonly questionSha256: string | null;
  readonly schemeSha256: string | null;
  readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
}

/** What is true now. */
export interface CurrentFingerprint {
  readonly questionSha256: string | null;
  readonly schemeSha256: string | null;
  readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
}

/**
 * Decide staleness.
 *
 * A PDF that is **present now and absent when recorded** (or the reverse) is a
 * replacement, not a no-op: the recorded hash cannot match a missing file, and a file
 * that appeared after the run was not analysed.
 *
 * **Byte-identical replacement is deliberately treated as NOT stale.** Re-copying the
 * same bytes leaves the same sha256, and calling that stale would hide committed data
 * for no reason the user can act on. This is an assumption, recorded in the gate report.
 */
export function computeStaleness(
  recorded: RecordedFingerprint,
  current: CurrentFingerprint,
  options: { readonly hasRun: boolean },
): StalenessVerdict {
  if (!options.hasRun) return { stale: false, reasons: [] };

  const reasons: StalenessVerdict["reasons"][number][] = [];

  if (recorded.questionSha256 !== current.questionSha256) {
    reasons.push("pdf_replaced_or_removed");
  }
  if (recorded.schemeSha256 !== current.schemeSha256) {
    reasons.push("pdf_replaced_or_removed");
  }
  if (
    recorded.pageRanges.question !== current.pageRanges.question ||
    recorded.pageRanges.scheme !== current.pageRanges.scheme
  ) {
    reasons.push("page_range_changed");
  }

  // De-duplicate while keeping order, so the renderer can show one reason per cause.
  return { stale: reasons.length > 0, reasons: [...new Set(reasons)] };
}

/** A new run id. Timestamp + random suffix, so two runs started in one millisecond differ. */
export function newRunId(now: number, random: () => string): string {
  return `run-${now.toString(36)}-${random()}`;
}

/** Page keys are slot-prefixed and zero-padded to two digits, as §2.1 specifies. */
export function pageKeyFor(slot: "question" | "scheme", pageNumber: number): string {
  const prefix = slot === "question" ? "q" : "s";
  return `${prefix}:${String(pageNumber).padStart(2, "0")}`;
}

/**
 * The household address of one committed page: **run-scoped**.
 *
 * The review found that keying the page family by `pageKey` alone let a new run overwrite
 * the previous run's page, which destroys the very evidence Gate 3c must compare and makes
 * "keep both sources" untrue across runs. The address is therefore `<runId>/<pageKey>`,
 * while `PageDoc.pageKey` stays the slot-page identity a reader asks for.
 *
 * `analysis:page` resolves "the page in the *current* run", so the overlay is unaffected;
 * prior runs remain addressable by their own run id.
 */
export function pageDocKey(runId: string, pageKey: string): string {
  return `${runId}/${pageKey}`;
}

/**
 * The address of one **attempt** at one page.
 *
 * `<runId>/<pageKey>#<attempt>` and never rewritten, so a repair adds evidence instead of
 * replacing it (review round 2, finding 1).
 */
export function attemptDocKey(pageAddress: string, attempt: number): string {
  return `${pageAddress}#${attempt}`;
}

/** Inverse of {@link pageKeyFor}; `null` when the key is not in the expected shape. */
export function parsePageKey(pageKey: string): { slot: "question" | "scheme"; pageNumber: number } | null {
  const match = /^([qs]):(\d{2,})$/.exec(pageKey);
  if (!match) return null;
  const pageNumber = Number(match[2]);
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  return { slot: match[1] === "q" ? "question" : "scheme", pageNumber };
}
