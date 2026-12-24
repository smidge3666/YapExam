/**
 * The explorer's per-session analysis status (Gate 4, contract §10.1).
 *
 * Contract §10.1's matrix decides the state; the rule that shapes this file is the one that
 * sentence keeps half-saying: **never colour alone**. A coloured dot with a `title` is mouse-only
 * and invisible to a screen reader, so every row renders a real control with an accessible name in
 * the user's own language, and the colour is decoration on top of it.
 *
 * The action is deliberately "open the session screen" rather than a menu of analysis commands:
 * the session screen is where scope, confirmation and the Start button live, so a row action that
 * started a run would be a second, unconfirmed path to spending money.
 */

import type { IpcRequest } from "@shared/ipc.js";
import type { DriftFlag } from "@shared/pairing.js";
import type { SessionStatusDot } from "@shared/types.js";
import type { AppStrings } from "../i18n.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";

/**
 * How one status is presented.
 *
 * `tone` is the icon family from contract §10.1: `red` for anything the user should look at, `grey`
 * for a current complete analysis, `busy` for a run in flight (which gets an animated indicator
 * rather than a third colour).
 */
export type StatusTone = "red" | "grey" | "busy" | "done";

/** Cycle order when clicking a sidebar status dot: grey -> red -> done (green) -> grey. */
export function nextStatusDot(tone: Exclude<StatusTone, "busy">): SessionStatusDot {
  switch (tone) {
    case "grey": return "red";
    case "red": return "done";
    case "done": return "grey";
  }
}

export interface StatusPresentation {
  readonly tone: StatusTone;
  /** The visible label. Also the accessible name, so they cannot drift apart. */
  readonly label: string;
  /** A tooltip with the same information in more words, never the only source of it. */
  readonly tooltip: string;
}

/**
 * Present one status.
 *
 * `failed` and `done` are passed separately from `status` because `complete_with_failures` and
 * `stopped` are states whose meaning includes a count. Reading them off the run progress rather
 * than inventing a second status vocabulary keeps one ladder (contract §10.1).
 */
export function presentStatus(input: {
  readonly status: string | null;
  readonly pagesFailed: number;
  readonly pagesDone: number;
  readonly structure?: import("@shared/analysis.js").StructureSummary;
  readonly done?: boolean;
  readonly statusDot?: SessionStatusDot;
  readonly strings?: AppStrings;
}): StatusPresentation {
  // `AppStrings` is a plain object of values; `AppStrings[key]` is the string itself.
  const s: AppStrings = input.strings ?? APP_STRINGS[currentAppLanguage()];
  const isBusy = input.status === "running" || input.status === "stopping" ||
    input.structure?.state === "extracting" || input.structure?.state === "structuring";
  const override: SessionStatusDot | undefined = input.statusDot ?? (input.done ? "done" : undefined);
  if (override && !isBusy) {
    if (override === "done") {
      return { tone: "done", label: s["session.status.done"], tooltip: s["session.status.done"] };
    }
    if (override === "red") {
      return { tone: "red", label: s["session.status.red"], tooltip: s["session.status.red"] };
    }
    return { tone: "grey", label: s["session.status.grey"], tooltip: s["session.status.grey"] };
  }
  if ((input.status === "complete" || input.status === "complete_with_failures") && input.structure) {
    const { state, unitCount, reviewRegions } = input.structure;
    if (state === "extracting" || state === "structuring") return { tone: "busy", label: s["analysis.status.inProgress"], tooltip: s["analysis.status.inProgress"] };
    if (state !== "ready" || unitCount === 0 || reviewRegions.length > 0) {
      return { tone: "red", label: s["analysis.status.needsReview"], tooltip: s["analysis.status.needsReview"] };
    }
  }
  switch (input.status) {
    case null:
    case "not_started":
      return { tone: "red", label: s["analysis.status.notStarted"], tooltip: s["analysis.status.notAnalyzed"] };
    case "running":
    case "stopping":
      return { tone: "busy", label: s["analysis.status.inProgress"], tooltip: s["analysis.status.inProgress"] };
    case "complete":
      return { tone: "grey", label: s["analysis.status.complete"], tooltip: s["analysis.status.complete"] };
    case "complete_with_failures":
      return {
        tone: "red",
        label: s["analysis.status.completeWithFailures"](input.pagesFailed),
        tooltip: s["analysis.failures"](input.pagesFailed, Math.max(input.pagesDone, input.pagesFailed)),
      };
    case "stopped":
      return { tone: "red", label: s["analysis.status.stopped"](input.pagesDone), tooltip: s["analysis.status.stopped"](input.pagesDone) };
    case "stale":
      return { tone: "red", label: s["analysis.status.stale"], tooltip: s["overlay.hiddenStale"] };
    default:
      // An unknown status (a newer main, a corrupted manifest) is shown honestly as not analysed
      // rather than guessed into one of the known states.
      return { tone: "red", label: s["analysis.status.notStarted"], tooltip: s["analysis.status.notAnalyzed"] };
  }
}

/** Keep the last sequence even after settlement, so duplicate terminal pushes do not refresh a row. */
export type SidebarProgress = Pick<IpcRequest<"analysis:progress">,
  "runId" | "seq" | "status" | "structureState" | "pagesDone" | "pagesTotal" | "pagesFailed">;

export function isLiveAnalysis(progress: SidebarProgress): boolean {
  return progress.status === "running" || progress.status === "stopping" ||
    progress.structureState === "extracting" || progress.structureState === "structuring";
}

export interface SidebarAnalysisRow {
  readonly progress: SidebarProgress;
  readonly revision: number;
}

/** Main publishes only the current run; a new run establishes a fresh sequence baseline. */
export function advanceSidebarProgress(previous: SidebarAnalysisRow | undefined, progress: SidebarProgress): SidebarAnalysisRow | undefined {
  const sameRun = previous?.progress.runId === progress.runId;
  if (sameRun && progress.seq <= previous.progress.seq) return undefined;
  const settled = !isLiveAnalysis(progress) && (!sameRun || isLiveAnalysis(previous.progress));
  return { progress, revision: (previous?.revision ?? 0) + Number(settled) };
}

/** All selected scans are settled, but Formatter and verification still gate readiness. */
export function isStructuringPaper(progress: Pick<SidebarProgress, "status" | "structureState" | "pagesDone" | "pagesTotal">): boolean {
  return progress.structureState === "structuring";
}

export function presentLiveAnalysis(progress: SidebarProgress, strings: AppStrings): StatusPresentation {
  const label = progress.status === "stopping" ? strings["analysis.stopping"]
    : isStructuringPaper(progress) ? strings["analysis.status.structuring"]
    : `${strings["analysis.status.inProgress"]} — ${strings["analysis.progress"](progress.pagesDone, progress.pagesTotal)}`;
  return { tone: "busy", label, tooltip: label };
}

/** A terminal push invalidates the old status until the corresponding read succeeds. */
export function presentSidebarStatus(status: Parameters<typeof presentStatus>[0], loadedRevision: number, revision: number,
  progress: SidebarProgress | undefined, strings: AppStrings): StatusPresentation {
  if (progress && isLiveAnalysis(progress)) return presentLiveAnalysis(progress, strings);
  if (progress && loadedRevision !== revision) {
    const label = strings["analysis.status.settling"];
    return { tone: "busy", label, tooltip: label };
  }
  return presentStatus({ ...status, strings });
}

/**
 * The label for a boxed unit's accessible name.
 *
 * Kept separate from the visual chrome so the overlay's names are composed in one place: a box
 * announced as "Question 1(a), 2 marks" is usable with a screen reader, while one announced as
 * "box" is not.
 */
export function overlayBoxLabel(input: {
  readonly unitId: string;
  readonly marks: number | null;
  readonly strings?: AppStrings;
}): string {
  const s: AppStrings = input.strings ?? APP_STRINGS[currentAppLanguage()];
  const number = input.unitId;
  return input.marks === null ? s["overlay.questionBoxNoMarks"](number) : s["overlay.questionBox"](number, String(input.marks));
}

/** One accessible tooltip, even when more than one discrepancy was recorded. */
export function overlayDriftTooltip({ drift, questionMarks, schemeMaxMarks }: {
  readonly drift: readonly DriftFlag[];
  readonly questionMarks: number | null;
  readonly schemeMaxMarks: number | null;
}, s: AppStrings): string | null {
  const messages: Record<DriftFlag, string> = {
    rubric_undercoverage: s["overlay.rubricUndercoverage"],
    scheme_incomplete: s["overlay.schemeIncomplete"],
    group_unresolved: s["overlay.groupUnresolved"],
    identity_collision: s["overlay.identityCollision"],
    section_uncertain: s["overlay.sectionUncertain"],
    family_uncertain: s["overlay.familyUncertain"],
    mark_mismatch: questionMarks !== null && schemeMaxMarks !== null
      ? s["overlay.markMismatch"](questionMarks, schemeMaxMarks)
      : s["overlay.markMismatchUnknown"],
    question_only: s["overlay.questionOnly"],
    scheme_only: s["overlay.schemeOnly"],
    section_mismatch: s["overlay.sectionMismatch"],
  };
  return drift.length ? drift.map((flag) => messages[flag]).join("; ") : null;
}
