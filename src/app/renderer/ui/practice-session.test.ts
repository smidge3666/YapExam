import { describe, expect, it } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { PracticeCard } from "@shared/practice.js";
import {
  createPracticeSession,
  filterPracticeDeck,
  practiceSessionGroups,
  practiceSessionKey,
  recordSessionOutcome,
  removeCardFromSession,
  sessionSummaryStats,
  skipCurrentCard,
  stepSession,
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
  it("groups cards into per-session decks and filters by subject and session", () => {
    const c1 = makeCard("1");
    const c2 = makeCard("2", { status: "needs-practice" });
    const c3 = makeCard("3", {
      source: { ...c1.source, sessionId: "s2", sessionLabel: "MRSM 2026", questionSha256: "c".repeat(64) },
    });
    const groups = practiceSessionGroups([c1, c2, c3], "bio");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ label: "Johor 2026", count: 2, unpractised: 2, needsPractice: 1 });
    expect(groups[1]).toMatchObject({ label: "MRSM 2026", count: 1, unpractised: 1, needsPractice: 0 });
    expect(filterPracticeDeck([c1, c2, c3], "bio", practiceSessionKey(c3), "", "all")).toEqual([c3]);
  });

  it("supports skipping cards, advancing into summary, and removing cards from a session", () => {
    const c1 = makeCard("1");
    const c2 = makeCard("2");
    const c3 = makeCard("3");
    let session = createPracticeSession([c1, c2, c3], {
      label: "Biology",
      subjectKey: "bio",
      sessionKey: "",
      filter: "all",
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
      sessionKey: "",
      filter: "all",
    })!;
    single = recordSessionOutcome(single, "1", "correct");
    expect(removeCardFromSession(single, "1")).toBeNull();
  });
});
