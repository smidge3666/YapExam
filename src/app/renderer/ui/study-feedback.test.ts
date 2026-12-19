import { expect, it } from "vitest";
import type { GradeRow, StoredGrade } from "@shared/analysis.js";
import { newCommittedGrade } from "./study-feedback.js";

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
