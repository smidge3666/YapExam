import { describe, expect, it } from "vitest";
import {
  DEFAULT_FSRS_PREFERENCES,
  formatFsrsInterval,
  fsrsRatingForAiMarks,
  fsrsRetrievability,
  isValidFsrsPreferences,
  isValidPracticeFsrsState,
  parseFsrsStepsInput,
  resolveFsrsPreferences,
  scheduleFsrs,
} from "./fsrs.js";

const MINUTE = 60_000;
const DAY = 86_400_000;

describe("FSRS-5 scheduler", () => {
  it("graduates new cards on Good/Easy and puts Again/Hard into learning steps", () => {
    const t0 = Date.UTC(2026, 4, 1, 9, 0, 0);

    const good = scheduleFsrs(undefined, "good", t0);
    expect(good.state).toBe("review");
    expect(good.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(good.due).toBe(t0 + good.scheduledDays * DAY);
    expect(good.reps).toBe(1);
    expect(good.lapses).toBe(0);
    expect(good.firstReviewAt).toBe(t0);
    expect(isValidPracticeFsrsState(good)).toBe(true);

    const easy = scheduleFsrs(undefined, "easy", t0);
    expect(easy.state).toBe("review");
    expect(easy.scheduledDays).toBeGreaterThan(good.scheduledDays);

    const again = scheduleFsrs(undefined, "again", t0);
    expect(again.state).toBe("learning");
    expect(again.step).toBe(0);
    expect(again.due).toBe(t0 + 10 * MINUTE);
    expect(again.lapses).toBe(0);

    const hard = scheduleFsrs(undefined, "hard", t0);
    expect(hard.state).toBe("learning");
    expect(hard.step).toBe(0);
    expect(hard.due).toBe(t0 + 15 * MINUTE);
  });

  it("steps through multi-step learning and graduates on Good", () => {
    const t0 = Date.UTC(2026, 4, 1, 9, 0, 0);
    const prefs = { ...DEFAULT_FSRS_PREFERENCES, learningStepsMinutes: [1, 10] };

    const s1 = scheduleFsrs(undefined, "again", t0, prefs);
    expect(s1.state).toBe("learning");
    expect(s1.step).toBe(0);
    expect(s1.due).toBe(t0 + 1 * MINUTE);

    const s2 = scheduleFsrs(s1, "good", t0 + 1 * MINUTE, prefs);
    expect(s2.state).toBe("learning");
    expect(s2.step).toBe(1);
    expect(s2.due).toBe(t0 + 11 * MINUTE);
    expect(s2.firstReviewAt).toBe(t0);

    const s3 = scheduleFsrs(s2, "good", t0 + 11 * MINUTE, prefs);
    expect(s3.state).toBe("review");
    expect(s3.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(s3.reps).toBe(3);
  });

  it("grows review intervals monotonically (hard < good < easy) and enters relearning on lapse", () => {
    const t0 = Date.UTC(2026, 4, 1, 9, 0, 0);
    const first = scheduleFsrs(undefined, "good", t0);
    const t1 = first.due;

    const hard = scheduleFsrs(first, "hard", t1);
    const good = scheduleFsrs(first, "good", t1);
    const easy = scheduleFsrs(first, "easy", t1);
    expect(hard.state).toBe("review");
    expect(good.state).toBe("review");
    expect(easy.state).toBe("review");
    expect(hard.scheduledDays).toBeLessThan(good.scheduledDays);
    expect(good.scheduledDays).toBeLessThan(easy.scheduledDays);
    expect(good.stability).toBeGreaterThan(first.stability);

    const lapsed = scheduleFsrs(good, "again", good.due);
    expect(lapsed.state).toBe("relearning");
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.due).toBe(good.due + 10 * MINUTE);
    expect(lapsed.stability).toBeLessThanOrEqual(good.stability);

    const recovered = scheduleFsrs(lapsed, "good", lapsed.due);
    expect(recovered.state).toBe("review");
    expect(recovered.lapses).toBe(1);
    expect(recovered.scheduledDays).toBeGreaterThanOrEqual(1);
  });

  it("respects desired retention and empty learning/relearning steps", () => {
    const t0 = Date.UTC(2026, 4, 1, 9, 0, 0);
    const lowRet = scheduleFsrs(undefined, "good", t0, { ...DEFAULT_FSRS_PREFERENCES, desiredRetention: 0.8 });
    const highRet = scheduleFsrs(undefined, "good", t0, { ...DEFAULT_FSRS_PREFERENCES, desiredRetention: 0.96 });
    expect(lowRet.scheduledDays).toBeGreaterThan(highRet.scheduledDays);

    const noSteps = { ...DEFAULT_FSRS_PREFERENCES, learningStepsMinutes: [], relearningStepsMinutes: [] };
    const immediate = scheduleFsrs(undefined, "again", t0, noSteps);
    expect(immediate.state).toBe("review");
    expect(immediate.scheduledDays).toBeGreaterThanOrEqual(1);

    const lapsedNoStep = scheduleFsrs(lowRet, "again", lowRet.due, noSteps);
    expect(lapsedNoStep.state).toBe("review");
    expect(lapsedNoStep.lapses).toBe(1);
  });

  it("maps AI-graded marks to configured ratings and validates preferences", () => {
    expect(fsrsRatingForAiMarks(4, 4)).toBe("good");
    expect(fsrsRatingForAiMarks(2, 4)).toBe("hard");
    expect(fsrsRatingForAiMarks(0, 4)).toBe("again");
    expect(fsrsRatingForAiMarks(0, 0)).toBe("again");
    expect(fsrsRatingForAiMarks(0, -1)).toBe("again");

    const custom = { fullMarks: "easy" as const, partialMarks: "again" as const, zeroMarks: "hard" as const };
    expect(fsrsRatingForAiMarks(3, 3, custom)).toBe("easy");
    expect(fsrsRatingForAiMarks(1, 3, custom)).toBe("again");
    expect(fsrsRatingForAiMarks(0, 3, custom)).toBe("hard");

    expect(isValidFsrsPreferences(DEFAULT_FSRS_PREFERENCES)).toBe(true);
    expect(isValidFsrsPreferences({ ...DEFAULT_FSRS_PREFERENCES, desiredRetention: 0.5 })).toBe(false);
    expect(isValidFsrsPreferences({ ...DEFAULT_FSRS_PREFERENCES, dailyNewLimit: -1 })).toBe(false);
    expect(isValidFsrsPreferences({ ...DEFAULT_FSRS_PREFERENCES, learningStepsMinutes: [0] })).toBe(false);

    expect(parseFsrsStepsInput("1, 10, 30")).toEqual([1, 10, 30]);
    expect(parseFsrsStepsInput("")).toEqual([]);
    expect(parseFsrsStepsInput("0, 10")).toBeNull();
    expect(parseFsrsStepsInput("abc")).toBeNull();

    expect(resolveFsrsPreferences("not json")).toEqual(DEFAULT_FSRS_PREFERENCES);
    expect(resolveFsrsPreferences({ desiredRetention: 0.99, dailyNewLimit: 10 })).toMatchObject({
      desiredRetention: 0.97,
      dailyNewLimit: 10,
    });
  });

  it("computes retrievability and formats intervals cleanly in en and ms", () => {
    expect(fsrsRetrievability(0, 5)).toBe(1);
    expect(fsrsRetrievability(5, 5)).toBeCloseTo(0.9, 5);
    expect(formatFsrsInterval(10 * MINUTE, "en")).toBe("10m");
    expect(formatFsrsInterval(12 * 3_600_000, "en")).toBe("12h");
    expect(formatFsrsInterval(12 * 3_600_000, "ms")).toBe("12j");
    expect(formatFsrsInterval(4 * DAY, "en")).toBe("4d");
    expect(formatFsrsInterval(4 * DAY, "ms")).toBe("4h");
    expect(formatFsrsInterval(60 * DAY, "en")).toBe("2mo");
    expect(formatFsrsInterval(400 * DAY, "en")).toBe("1.1y");
  });

  it("caps intervals at FSRS_MAX_INTERVAL_DAYS and keeps stability finite across extreme repeated Easy reviews", () => {
    let state = scheduleFsrs(undefined, "easy", Date.UTC(2026, 0, 1));
    for (let i = 0; i < 40; i++) {
      state = scheduleFsrs(state, "easy", state.due);
      expect(isValidPracticeFsrsState(state)).toBe(true);
      expect(Number.isFinite(state.stability)).toBe(true);
      expect(state.scheduledDays).toBeLessThanOrEqual(36500);
    }
    expect(state.scheduledDays).toBe(36500);
  });
});
