// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { PracticeCard, PracticeDetail } from "@shared/practice.js";
import type { Subject } from "@shared/types.js";
import { Practice } from "./Practice.js";

function mcqCard(id: string, label: string, keyId: "A" | "B" | "C" | "D"): PracticeCard {
  const unknown = { status: "unknown" as const, maximum: null, source: "unknown" as const, questionMaximum: null, schemeMaximum: null, childrenMaximum: null };
  return {
    id,
    revision: 1,
    assessmentRevision: 1,
    digest: "d".repeat(64),
    practiceSubjectKey: "a".repeat(32),
    liveSubjectId: "a".repeat(32),
    subjectLabel: "Biology",
    settings: { schemaId: null, roleOverrides: {}, customModels: [] },
    source: { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run1", unitId: id, questionSha256: "e".repeat(64), schemeSha256: "f".repeat(64), sessionLabel: "Paper 1", locator: `loc-${id}` },
    unit: {
      ...emptyUnit(id),
      printedUnitId: label,
      questionText: `Question ${label}`,
      marks: { ...unknown, children: [], shared: false },
      rubric: { contractVersion: 4, unitId: id, schemeText: `Key ${keyId}`, fragments: [], completeness: "complete", marks: unknown },
      choice: {
        options: (["A", "B", "C", "D"] as const).map(opt => ({ id: opt, sources: ["f1"] })),
        key: { id: keyId, source: "s1" },
      },
    },
    stimuli: [],
    assets: [],
    capture: "automatic",
    schemaDigest: null,
    schemaLanguage: null,
    gradingBlock: null,
    originalGrade: null,
    status: "unpractised",
    draft: "",
    latest: null,
    best: null,
    attemptCount: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Practice filtered queue retention", () => {
  it("keeps the just-answered MCQ card and its grading feedback visible in Unpractised until the student advances", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const first = mcqCard("c1", "1", "C");
    const second = mcqCard("c2", "2", "B");
    const cards = new Map<string, PracticeCard>([[first.id, first], [second.id, second]]);

    const harness = {
      "practice:list": vi.fn(async () => ({ ok: true as const, value: [...cards.values()] })),
      "practice:detail": vi.fn(async ({ id }: { id: string }) => {
        const card = cards.get(id);
        return { ok: true as const, value: card ? { ...card, images: [] } as PracticeDetail : null };
      }),
      "practice:source": vi.fn(async () => ({ ok: true as const, value: null })),
      onPracticeTranscript: () => () => {},
      onPracticeState: () => () => {},
      "practice:grade": vi.fn(async ({ id, revision, attemptId, answer }: { id: string; revision: number; attemptId: string; answer: string }) => {
        const card = cards.get(id)!;
        const correct = card.unit.choice!.key!.id;
        const updated: PracticeCard = {
          ...card,
          status: answer === correct ? "correct" : "needs-practice",
          attemptCount: card.attemptCount + 1,
          latest: {
            attemptId,
            revision,
            answer,
            at: Date.now(),
            kind: "grade",
            grade: {
              gradingInputDigest: "g".repeat(64),
              route: { providerId: null, model: null, thinking: null },
              confidence: null,
              choiceResult: { selected: answer as "A" | "B" | "C" | "D", correct },
              effectiveMaximum: null,
              maximumSource: "unknown",
              schemeMaxMarks: null,
              finalMarks: null,
              awardedMarks: null,
              items: [],
              committedAt: Date.now(),
            },
          },
        };
        cards.set(id, updated);
        return { ok: true as const, value: updated };
      }),
    };
    Object.defineProperty(window, "harness", { value: harness, configurable: true });

    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const subjects: Subject[] = [{ id: "a".repeat(32), name: "Biology", createdAt: "2026-01-01T00:00:00Z", settings: { schemaId: null, roleOverrides: {}, customModels: [] }, sessionCount: 1 }];
    const departure = { current: null };

    try {
      await act(async () => {
        root.render(<Practice subjects={subjects} openSource={vi.fn()} departure={departure} />);
      });
      await act(async () => { await Promise.resolve(); });

      // Switch to Unpractised filter
      const unpractisedBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Unpractised")) as HTMLButtonElement;
      expect(unpractisedBtn).toBeTruthy();
      await act(async () => { unpractisedBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("Question 1");

      // Answer Question 1 with choice C -> status leaves Unpractised, yet card 1 & feedback MUST stay on screen
      const choiceC = el.querySelector('button[data-choice="C"]') as HTMLButtonElement;
      expect(choiceC).toBeTruthy();
      await act(async () => { choiceC.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("Question 1");
      expect(el.textContent).toContain("Correct");
      expect(el.textContent).toContain("Key C");

      // Clicking Next advances smoothly to the remaining unpractised card (Question 2)
      const nextBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Next")) as HTMLButtonElement;
      expect(nextBtn.disabled).toBe(false);
      await act(async () => { nextBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("Question 2");
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});
