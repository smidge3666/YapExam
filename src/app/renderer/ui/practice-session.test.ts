import { describe, expect, it } from "vitest";
import { DEFAULT_FSRS_PREFERENCES, scheduleFsrs } from "@shared/fsrs.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { PracticeCard } from "@shared/practice.js";
import {
  createPracticeSession,
  filterPracticeDeck,
  partitionPracticeDeck,
  recordSessionOutcome,
  removeCardFromSession,
  sessionSummaryStats,
  shuffleSessionOrder,
  skipCurrentCard,
  stepSession,
  uniqueSessionCardIds,
} from "./practice-session.js";

function makeCard(id: string, overrides: Partial<PracticeCard> = {}): PracticeCard {
  return {
    id,
    revision: 1,
    assessmentRevision: 1,
    createdAt: 1,
    updatedAt: 1,
    practiceSubjectKey: "bio",
    liveSubjectId: "bio",
    subjectLabel: "Biology",
    settings: { schemaId: null, roleOverrides: {}, customModels: [] },
    schemaDigest: null,
    schemaLanguage: null,
    source: {
      subjectId: "bio",
      sessionId: "s1",
      runId: "r1",
      unitId: id,
      questionSha256: "a".repeat(64),
      schemeSha256: null,
      sessionLabel: "Johor 2026",
      locator: `loc-${id}`,
    },
    unit: { ...emptyUnit(id), printedUnitId: id, questionText: `Question ${id}` },
    stimuli: [],
    assets: [],
    capture: "automatic",
    gradingBlock: null,
    originalGrade: null,
    digest: "b".repeat(64),
    status: "unpractised",
    latest: null,
    attemptCount: 0,
    best: null,
    draft: "",
    ...overrides,
  };
}

describe("Practice session state", () => {
  it("filters cards by subject and search query", () => {
    const c1 = makeCard("1");
    const c2 = makeCard("2", { unit: { ...emptyUnit("2"), printedUnitId: "2", questionText: "Describe mitosis" } });
    const c3 = makeCard("3", { practiceSubjectKey: "chem", liveSubjectId: "chem", subjectLabel: "Chemistry" });
    expect(filterPracticeDeck([c1, c2, c3], "bio", "")).toEqual([c1, c2]);
    expect(filterPracticeDeck([c1, c2, c3], "bio", "MITOSIS")).toEqual([c2]);
    expect(filterPracticeDeck([c1, c2, c3], "", "chem")).toEqual([c3]);
  });

  it("supports skipping cards, advancing into summary, and removing cards from a session", () => {
    const c1 = makeCard("1");
    const c2 = makeCard("2");
    const c3 = makeCard("3");
    let session = createPracticeSession([c1, c2, c3], {
      label: "Biology",
      subjectKey: "bio",
    })!;
    expect(session.phase).toBe("active");
    expect(session.index).toBe(0);

    // Skip card 1 -> advances to card 2 and records skipped
    session = skipCurrentCard(session);
    expect(session.index).toBe(1);
    expect(session.outcomes["1"]).toBe("skipped");

    // Answer card 2 -> outcome recorded, does not overwrite on skip
    session = recordSessionOutcome(session, "2", "correct");
    session = stepSession(session, 1);
    expect(session.index).toBe(2);

    // Skip final card 3 -> transitions to summary
    session = skipCurrentCard(session);
    expect(session.phase).toBe("summary");
    expect(sessionSummaryStats(session)).toEqual({
      total: 3,
      reviewed: 1,
      known: 1,
      needsPractice: 0,
      skipped: 2,
    });

    // Removing card 2 from summary updates queue and stats
    const afterRemove = removeCardFromSession(session, "2")!;
    expect(afterRemove.phase).toBe("summary");
    expect(afterRemove.queue).toEqual(["1", "3"]);
    expect(sessionSummaryStats(afterRemove)).toEqual({
      total: 2,
      reviewed: 0,
      known: 0,
      needsPractice: 0,
      skipped: 2,
    });

    // Removing the only card from an active session returns null even after an outcome
    let single = createPracticeSession([c1], {
      label: "Biology",
      subjectKey: "bio",
    })!;
    single = recordSessionOutcome(single, "1", "correct");
    expect(removeCardFromSession(single, "1")).toBeNull();
  });

  it("partitions cards into due learning, due review, capped new cards, and upcoming", () => {
    const now = Date.UTC(2026, 4, 10, 12, 0, 0);
    const day = 86_400_000;
    const dueLearn = makeCard("learn", {
      fsrs: { state: "learning", step: 0, due: now - 60_000, stability: 0.4, difficulty: 7, elapsedDays: 0, scheduledDays: 0, reps: 1, lapses: 0, lastReview: now - 660_000, firstReviewAt: now - day },
    });
    const dueReviewOld = makeCard("rev-old", {
      fsrs: { state: "review", step: 0, due: now - 2 * day, stability: 3, difficulty: 5, elapsedDays: 0, scheduledDays: 3, reps: 1, lapses: 0, lastReview: now - 5 * day, firstReviewAt: now - 5 * day },
    });
    const dueReviewNewer = makeCard("rev-new", {
      fsrs: { state: "review", step: 0, due: now - 1000, stability: 3, difficulty: 5, elapsedDays: 0, scheduledDays: 3, reps: 1, lapses: 0, lastReview: now - 3 * day, firstReviewAt: now - 3 * day },
    });
    const introducedToday = makeCard("today-done", {
      fsrs: { state: "review", step: 0, due: now + 3 * day, stability: 3.17, difficulty: 5, elapsedDays: 0, scheduledDays: 3, reps: 1, lapses: 0, lastReview: now - 60_000, firstReviewAt: now - 60_000 },
    });
    const fresh1 = makeCard("new-1");
    const fresh2 = makeCard("new-2");

    const part = partitionPracticeDeck(
      [dueReviewNewer, fresh1, introducedToday, dueLearn, dueReviewOld, fresh2],
      now,
      { ...DEFAULT_FSRS_PREFERENCES, dailyNewLimit: 2 },
    );
    expect(part.newStudiedToday).toBe(1);
    expect(part.remainingNewLimit).toBe(1);
    expect(part.dueCards.map(c => c.id)).toEqual(["learn", "rev-old", "rev-new", "new-1"]);
    expect(part.upcomingCount).toBe(1);
    expect(part.nextDueAt).toBe(now + 3 * day);
  });

  it("includes intraday learning cards due within the 20-minute learn-ahead window after other due cards", () => {
    const now = Date.UTC(2026, 4, 10, 12, 0, 0);
    const soonLearn = makeCard("learn-soon", {
      fsrs: { state: "learning", step: 0, due: now + 4 * 60_000, stability: 0.4, difficulty: 7, elapsedDays: 0, scheduledDays: 0, reps: 1, lapses: 0, lastReview: now - 6 * 60_000, firstReviewAt: now - 6 * 60_000 },
    });
    const laterLearn = makeCard("learn-later", {
      fsrs: { state: "relearning", step: 0, due: now + 45 * 60_000, stability: 0.4, difficulty: 7, elapsedDays: 0, scheduledDays: 0, reps: 2, lapses: 1, lastReview: now - 60_000, firstReviewAt: now - 86_400_000 },
    });
    const fresh = makeCard("new-1");

    const part = partitionPracticeDeck([soonLearn, laterLearn, fresh], now, DEFAULT_FSRS_PREFERENCES);
    expect(part.learningCards.map(c => c.id)).toEqual(["learn-soon", "learn-later"]);
    expect(part.learnAheadLearning.map(c => c.id)).toEqual(["learn-soon"]);
    expect(part.dueCards.map(c => c.id)).toEqual(["new-1", "learn-soon"]);
    expect(part.upcomingCount).toBe(1);
    expect(part.nextDueAt).toBe(now + 45 * 60_000);
  });

  it("re-queues intraday learning cards in FSRS sessions and deduplicates summary stats", () => {
    const now = Date.UTC(2026, 4, 10, 12, 0, 0);
    const c1 = makeCard("1");
    const c2 = makeCard("2");
    let session = createPracticeSession([c1, c2], { label: "Biology", subjectKey: "bio", mode: "fsrs" })!;

    // Miss card 1 -> enters learning -> re-queued at end of session
    const missedFsrs = scheduleFsrs(undefined, "again", now);
    session = recordSessionOutcome(session, "1", "again", missedFsrs);
    expect(session.queue).toEqual(["1", "2", "1"]);
    expect(session.stepOutcomes[0]).toBe("again");
    expect(session.stepOutcomes[2]).toBeUndefined();

    // Advance to card 2 and pass it -> graduates, not re-queued
    session = stepSession(session, 1);
    const passed2 = scheduleFsrs(undefined, "good", now);
    session = recordSessionOutcome(session, "2", "known", passed2);
    expect(session.queue).toEqual(["1", "2", "1"]);

    // Advance to re-queued card 1 -> stepOutcomes[2] is fresh; passing graduates it
    session = stepSession(session, 1);
    expect(session.index).toBe(2);
    expect(session.stepOutcomes[2]).toBeUndefined();
    const graduated1 = scheduleFsrs(missedFsrs, "good", now + 60_000);
    session = recordSessionOutcome(session, "1", "known", graduated1);
    expect(session.queue).toEqual(["1", "2", "1"]);

    // Advance to summary -> unique cards counted once with final outcome
    session = stepSession(session, 1);
    expect(session.phase).toBe("summary");
    expect(uniqueSessionCardIds(session)).toEqual(["1", "2"]);
    expect(sessionSummaryStats(session)).toEqual({
      total: 2,
      reviewed: 2,
      known: 2,
      needsPractice: 0,
      skipped: 0,
    });
  });

  it("prunes stale re-queued copies when a card graduates on immediate correction and keeps Shuffle safe with answered/re-queued steps", () => {
    const now = Date.UTC(2026, 4, 10, 12, 0, 0);
    const c1 = makeCard("1");
    const c2 = makeCard("2");
    const c3 = makeCard("3");

    // Miss c1 at index 0 -> re-queued at end; immediately graduate c1 at index 0 -> stale re-queue pruned
    let session = createPracticeSession([c1, c2], { label: "Biology", subjectKey: "bio", mode: "fsrs" })!;
    const missed = scheduleFsrs(undefined, "again", now);
    session = recordSessionOutcome(session, "1", "again", missed);
    expect(session.queue).toEqual(["1", "2", "1"]);

    const graduated = scheduleFsrs(missed, "good", now + 5_000);
    session = recordSessionOutcome(session, "1", "known", graduated);
    expect(session.queue).toEqual(["1", "2"]);
    expect(session.stepOutcomes[0]).toBe("known");

    // Single unique card re-queued -> Shuffle is a no-op and preserves stepOutcomes
    let single = createPracticeSession([c1], { label: "Biology", subjectKey: "bio", mode: "fsrs" })!;
    single = recordSessionOutcome(single, "1", "again", missed);
    expect(single.queue).toEqual(["1", "1"]);
    const afterSingleShuffle = shuffleSessionOrder(single);
    expect(afterSingleShuffle).toEqual(single);
    expect(afterSingleShuffle.stepOutcomes[0]).toBe("again");

    // Multi-card session where index 0 is answered & re-queued -> Shuffle preserves step 0 and avoids repeating c1 immediately
    let multi = createPracticeSession([c1, c2, c3], { label: "Biology", subjectKey: "bio", mode: "fsrs" })!;
    multi = recordSessionOutcome(multi, "1", "again", missed);
    expect(multi.queue).toEqual(["1", "2", "3", "1"]);
    const shuffled = shuffleSessionOrder(multi);
    expect(shuffled.stepOutcomes[0]).toBe("again");
    expect(shuffled.queue[0]).toBe("1");
    expect(shuffled.index).toBe(1);
    expect(shuffled.queue[1]).not.toBe("1");
    expect(shuffled.queue.filter(id => id === "1")).toHaveLength(2);
  });
});
