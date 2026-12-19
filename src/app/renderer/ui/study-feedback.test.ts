import { expect, it, vi } from "vitest";
import type { GradeRow, StoredGrade } from "@shared/analysis.js";
import { orbHaptic } from "./orb-haptics.js";
import { playSound } from "./sound-effects.js";
import type { SidebarProgress } from "./session-status.js";
import { analysisCompletedSuccessfully, boundaryFeedback, gradeFeedback, newCommittedGrade } from "./study-feedback.js";

const grade = { committedAt: 10, gradingInputDigest: "first" } as StoredGrade;
const row: GradeRow = { unitId: "a", revision: 1, grade, state: "committed", code: null };
const initial = { running: false, rows: [row] };
const updated = { ...row, revision: 2, grade: { ...grade, committedAt: 11 } };

it("ignores hydration, unchanged commits, unfinished batches and failures", () => {
  expect(newCommittedGrade(null, initial)).toBeUndefined();
  expect(newCommittedGrade(initial, structuredClone(initial))).toBeUndefined();
  expect(newCommittedGrade(initial, { running: true, rows: [updated] })).toBeUndefined();
  expect(newCommittedGrade(initial, { running: false, rows: [{ ...updated, state: "failed" }] })).toBeUndefined();
  expect(newCommittedGrade(initial, { running: false, rows: [updated] })).toBe(updated.grade);
});

it("requires the exact requested unit and revision and rejects an old grade", () => {
  const result = { running: false, rows: [updated] };
  expect(newCommittedGrade(initial, result, "b", 2)).toBeUndefined();
  expect(newCommittedGrade(initial, result, "a", 1)).toBeUndefined();
  expect(newCommittedGrade(initial, initial, "a", 1)).toBeUndefined();
  expect(newCommittedGrade(initial, result, "a", 2)).toBe(updated.grade);
});

vi.mock("./sound-effects.js", () => ({ playSound: vi.fn() }));
vi.mock("./orb-haptics.js", () => ({ orbHaptic: vi.fn() }));

const live: SidebarProgress = { runId: "A", seq: 1, status: "running", structureState: "structuring",
  pagesDone: 2, pagesTotal: 2, pagesFailed: 0 };

it.each([
  ["complete", "ready", true],
  ["complete", "review", false],
  ["complete", "interrupted", false],
  ["complete_with_failures", "ready", false],
  ["complete", undefined, true],
  ["complete", "structuring", false],
] as const)("checks analysis settlement for %s with structure %s", (status, structureState, expected) => {
  expect(analysisCompletedSuccessfully(live, { ...live, seq: 2, status, structureState })).toBe(expected);
});

it("ignores initial, repeated and different-run completion events", () => {
  const done: SidebarProgress = { ...live, seq: 2, status: "complete", structureState: "ready" };
  expect(analysisCompletedSuccessfully(undefined, done)).toBe(false);
  expect(analysisCompletedSuccessfully(done, done)).toBe(false);
  expect(analysisCompletedSuccessfully({ ...live, runId: "B" }, done)).toBe(false);
});

it("only signals a question boundary when there are navigation targets", () => {
  vi.clearAllMocks();
  boundaryFeedback(0);
  expect(playSound).not.toHaveBeenCalled();
  expect(orbHaptic).not.toHaveBeenCalled();
  boundaryFeedback(1);
  expect(playSound).toHaveBeenCalledWith("boundary");
  expect(orbHaptic).toHaveBeenCalledWith("boundary");
});

it.each([
  [{ choiceResult: { selected: "B", correct: "B" }, finalMarks: null }, "correct", "success"],
  [{ choiceResult: { selected: "A", correct: "B" }, finalMarks: null }, "incorrect", "error"],
  [{ finalMarks: 0, effectiveMaximum: 2 }, "incorrect", "error"],
  [{ finalMarks: 2, effectiveMaximum: 2 }, "correct", "success"],
  [{ finalMarks: 1, effectiveMaximum: 2 }, "partial", "tick"],
  [{ finalMarks: 2, effectiveMaximum: null, schemeMaxMarks: 2 }, "partial", "tick"],
] as const)("maps %j to %s and %s", (result, cue, haptic) => {
  vi.clearAllMocks();
  gradeFeedback({ ...grade, ...result });
  expect(playSound).toHaveBeenCalledExactlyOnceWith(cue);
  expect(orbHaptic).toHaveBeenCalledExactlyOnceWith(haptic);
});
