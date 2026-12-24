// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { PracticeCard, PracticeDetail } from "@shared/practice.js";
import type { Subject } from "@shared/types.js";
import { Practice } from "./Practice.js";

function mcqCard(
  id: string,
  label: string,
  keyId: "A" | "B" | "C" | "D",
  overrides: { subjectId?: string; subjectLabel?: string; sessionId?: string; sessionLabel?: string; sha?: string } = {},
): PracticeCard {
  const subjectId = overrides.subjectId ?? "a".repeat(32);
  const sessionId = overrides.sessionId ?? "b".repeat(32);
  const sha = overrides.sha ?? "e".repeat(64);
  const unknown = { status: "unknown" as const, maximum: null, source: "unknown" as const, questionMaximum: null, schemeMaximum: null, childrenMaximum: null };
  return {
    id,
    revision: 1,
    assessmentRevision: 1,
    digest: "d".repeat(64),
    practiceSubjectKey: subjectId,
    liveSubjectId: subjectId,
    subjectLabel: overrides.subjectLabel ?? "Biology",
    settings: { schemaId: null, roleOverrides: {}, customModels: [] },
    source: {
      subjectId,
      sessionId,
      runId: "run1",
      unitId: id,
      questionSha256: sha,
      schemeSha256: "f".repeat(64),
      sessionLabel: overrides.sessionLabel ?? "Paper 1",
      locator: `loc-${id}`,
    },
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

function mockHarness(cards: Map<string, PracticeCard>) {
  return {
    "practice:list": vi.fn(async () => ({ ok: true as const, value: [...cards.values()] })),
    "practice:detail": vi.fn(async ({ id }: { id: string }) => {
      const card = cards.get(id);
      return { ok: true as const, value: card ? { ...card, images: [] } as PracticeDetail : null };
    }),
    "practice:source": vi.fn(async () => ({ ok: true as const, value: null })),
    "practice:remove": vi.fn(async ({ id }: { id: string; revision: number }) => {
      cards.delete(id);
      return { ok: true as const, value: undefined };
    }),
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
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Practice deck browser, session skip, and post-session removal", () => {
  it("lands in the deck browser first, then keeps MCQ feedback visible until Next, supports Skip, and allows removing cards after a session", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const first = mcqCard("c1", "1", "C", { sessionId: "s1".repeat(16), sessionLabel: "MRSM 2026", sha: "1".repeat(64) });
    const second = mcqCard("c2", "2", "B", { sessionId: "s1".repeat(16), sessionLabel: "MRSM 2026", sha: "1".repeat(64) });
    const third = mcqCard("c3", "3", "D", { sessionId: "s2".repeat(16), sessionLabel: "SBP 2026", sha: "2".repeat(64) });
    const cards = new Map<string, PracticeCard>([[first.id, first], [second.id, second], [third.id, third]]);
    const harness = mockHarness(cards);
    Object.defineProperty(window, "harness", { value: harness, configurable: true });

    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const subjects: Subject[] = [{ id: "a".repeat(32), name: "Biology", createdAt: "2026-01-01T00:00:00Z", settings: { schemaId: null, roleOverrides: {}, customModels: [] }, sessionCount: 2 }];
    const departure = { current: null };

    try {
      await act(async () => {
        root.render(<Practice subjects={subjects} openSource={vi.fn()} departure={departure} />);
      });
      await act(async () => { await Promise.resolve(); });

      // Lands in lobby/browser — NOT directly in answering mode (no choice buttons yet)
      expect(el.querySelector('button[data-choice="C"]')).toBeNull();
      expect(el.textContent).toContain("MRSM 2026");
      expect(el.textContent).toContain("SBP 2026");

      // Click the MRSM 2026 session card box to scope the browser to its 2 cards
      const mrsmCard = [...el.querySelectorAll("button.practice-session-card")].find(b => b.textContent?.includes("MRSM 2026")) as HTMLButtonElement;
      expect(mrsmCard).toBeTruthy();
      await act(async () => { mrsmCard.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.querySelectorAll(".practice-browser-row")).toHaveLength(2);

      // Switch to Unpractised tab inside the browser
      const unpractisedTab = [...el.querySelectorAll('[role="tab"]')].find(b => b.textContent?.includes("Unpractised")) as HTMLButtonElement;
      expect(unpractisedTab).toBeTruthy();
      await act(async () => { unpractisedTab.click(); });
      await act(async () => { await Promise.resolve(); });

      // Click Start session
      const startBtn = [...el.querySelectorAll("button.primary-button")].find(b => b.textContent?.includes("Start session")) as HTMLButtonElement;
      expect(startBtn).toBeTruthy();
      await act(async () => { startBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      // Now inside active session on Question 1
      expect(el.textContent).toContain("Question 1");
      const choiceC = el.querySelector('button[data-choice="C"]') as HTMLButtonElement;
      expect(choiceC).toBeTruthy();
      await act(async () => { choiceC.click(); });
      await act(async () => { await Promise.resolve(); });

      // Card 1 & feedback stay visible until advancing
      expect(el.textContent).toContain("Question 1");
      expect(el.textContent).toContain("Correct");
      expect(el.textContent).toContain("Key C");

      // Click Next -> advances to Question 2
      const nextBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Next")) as HTMLButtonElement;
      expect(nextBtn.disabled).toBe(false);
      await act(async () => { nextBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("Question 2");

      // Click Skip on Question 2 (last card) -> enters Session complete summary
      const skipBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Skip") as HTMLButtonElement;
      expect(skipBtn).toBeTruthy();
      await act(async () => { skipBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("Session complete");
      expect(el.textContent).toContain("Skipped");

      // Remove Question 1 right from the post-session summary
      const removeBtn = el.querySelector('button[aria-label="Remove saved question Q1"]') as HTMLButtonElement;
      expect(removeBtn).toBeTruthy();
      await act(async () => { removeBtn.click(); });
      const confirmBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Confirm remove") as HTMLButtonElement;
      expect(confirmBtn).toBeTruthy();
      await act(async () => { confirmBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(harness["practice:remove"]).toHaveBeenCalledWith({ id: "c1", revision: 1 });
      expect(el.querySelectorAll(".practice-summary-row")).toHaveLength(1);
    } finally {
      await act(async () => { root.unmount(); });
    }
  });

  it("supports selecting and batch-deleting cards in the pre-session browser", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const first = mcqCard("c1", "1", "C");
    const second = mcqCard("c2", "2", "B");
    const cards = new Map<string, PracticeCard>([[first.id, first], [second.id, second]]);
    const harness = mockHarness(cards);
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

      const selectAll = el.querySelector('input[aria-label="Select all"]') as HTMLInputElement;
      expect(selectAll).toBeTruthy();
      await act(async () => { selectAll.click(); });

      const deleteSelected = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Delete selected")) as HTMLButtonElement;
      expect(deleteSelected).toBeTruthy();
      await act(async () => { deleteSelected.click(); });

      const confirmDelete = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Confirm delete")) as HTMLButtonElement;
      expect(confirmDelete).toBeTruthy();
      await act(async () => { confirmDelete.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(harness["practice:remove"]).toHaveBeenCalledTimes(2);
      expect(cards.size).toBe(0);
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});
