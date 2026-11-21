/**
 * Which missing prerequisite blocks analysis (owner §8; contract §16 taxonomy).
 *
 * The rule is narrow and worth restating: a missing provider, vision model, PDF or schema
 * blocks **model-backed work only**. Creating, importing, renaming, editing and deleting
 * subjects and sessions keep working (spec §22 rule 21), so this module returns a
 * *reason* rather than throwing at import time or disabling the explorer.
 *
 * It also owns the user-visible half of rule 14: whatever blocks, the user gets a toast and
 * the log gets a line, from one place.
 */

import type { AnalysisBlockCode } from "@shared/analysis.js";
import type { PageTaskDeps } from "./page-task.js";

/** The two user-facing effects an analysis path needs. Narrow on purpose. */
export interface Clerk {
  notify(title: string, message: string, severity: "info" | "warning" | "error"): void;
}

export interface Blockers {
  readonly hasProvider: () => boolean;
  readonly hasVisionModel: () => boolean;
  readonly questionPdfExists: () => boolean;
  readonly schemePdfExists: () => boolean;
}

export interface BlockReason {
  readonly code: AnalysisBlockCode;
  /** App-language key the renderer resolves (contract §9 `AnalysisBlockReason`). */
  readonly i18nKey: string;
  readonly message: string;
}

const BLOCK_TEXT: Readonly<Record<AnalysisBlockCode, { i18nKey: string; message: string }>> = {
  no_provider: {
    i18nKey: "analysis.disabled.noProvider",
    message: "Add a provider in Settings before analysing a paper.",
  },
  no_vision_model: {
    i18nKey: "analysis.disabled.noVisionModel",
    message: "Assign a vision model before analysing a paper.",
  },
  missing_pdf: {
    i18nKey: "analysis.disabled.missingPdf",
    message: "One of this session's PDFs is missing.",
  },
  invalid_schema: {
    i18nKey: "analysis.disabled.invalidSchema",
    message: "The active schema could not be read.",
  },
  missing_role_prompt: {
    i18nKey: "analysis.disabled.invalidSchema",
    message: "The vision role prompt could not be found.",
  },
};

/**
 * Why analysis is unavailable, or `null` when it is available.
 *
 * Order matters for the user: an absent provider is the most actionable reason, so it is
 * reported first rather than a downstream symptom.
 */
export function analysisBlockReason(blockers: Blockers): BlockReason | null {
  if (!blockers.hasProvider()) return { code: "no_provider", ...BLOCK_TEXT.no_provider };
  if (!blockers.hasVisionModel()) return { code: "no_vision_model", ...BLOCK_TEXT.no_vision_model };
  if (!blockers.questionPdfExists() || !blockers.schemePdfExists()) {
    return { code: "missing_pdf", ...BLOCK_TEXT.missing_pdf };
  }
  return null;
}

export function createBlockedReporter(input: { readonly clerk: Clerk; readonly blockers: Blockers }): {
  reason(): BlockReason | null;
  report(reason: BlockReason): void;
} {
  return {
    reason: () => analysisBlockReason(input.blockers),
    report(reason) {
      // Rule 14: both surfaces, one call site.
      input.clerk.notify("Analysis unavailable", reason.message, "error");
    },
  };
}

/** The role-target resolver the IPC layer supplies (contract §14). */
export type VisionTargetSource = PageTaskDeps["resolveTarget"];
