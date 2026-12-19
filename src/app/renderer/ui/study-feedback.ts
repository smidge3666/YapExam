import type { GradingState, StoredGrade } from "@shared/analysis.js";
import { isLiveAnalysis, type SidebarProgress } from "./session-status.js";
import { savedMaximum } from "./mark-display.js";
import { orbHaptic, type OrbHaptics } from "./orb-haptics.js";
import { playSound, type SoundCue } from "./sound-effects.js";

export function feedback(cue: SoundCue, haptic: keyof OrbHaptics) {
  playSound(cue);
  if (typeof document === "undefined" || !document.hidden) orbHaptic(haptic);
}

export function analysisCompletedSuccessfully(previous: SidebarProgress | undefined, next: SidebarProgress) {
  return previous !== undefined && previous.runId === next.runId && isLiveAnalysis(previous) &&
    !isLiveAnalysis(next) && next.status === "complete" && (!next.structureState || next.structureState === "ready");
}

export function boundaryFeedback(targetCount: number) {
  if (targetCount > 0) feedback("boundary", "boundary");
}

/** Compare the explicit action's result with its starting snapshot, never a passive poll. */
export function newCommittedGrade(before: GradingState | null, after: GradingState, unitId?: string, revision?: number) {
  if (after.running || (!unitId && !before)) return;
  const previous = new Map(before?.rows.map(row => [row.unitId, row]));
  for (const row of after.rows) {
    if (unitId !== undefined && row.unitId !== unitId) continue;
    if (revision !== undefined && row.revision !== revision) continue;
    if (row.state !== "committed" || !row.grade) continue;
    const old = previous.get(row.unitId);
    if (old?.state === "committed" && old.revision === row.revision &&
        old.grade?.committedAt === row.grade.committedAt && old.grade.gradingInputDigest === row.grade.gradingInputDigest) continue;
    return row.grade;
  }
}

export function gradeFeedback(grade: StoredGrade) {
  const { choiceResult, finalMarks } = grade;
  if (choiceResult) {
    if (choiceResult.selected === choiceResult.correct) feedback("correct", "success");
    else feedback("incorrect", "error");
  } else if (finalMarks === 0) feedback("incorrect", "error");
  else if (finalMarks !== null && finalMarks === savedMaximum(grade)) feedback("correct", "success");
  else if (finalMarks !== null) feedback("partial", "tick");
}
