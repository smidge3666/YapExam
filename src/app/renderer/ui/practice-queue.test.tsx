// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { PracticeCard, PracticeDetail } from "@shared/practice.js";
import type { SessionSummary, Subject } from "@shared/types.js";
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
      fragments: [{ pageKey: "q:01", fragmentId: `f-${id}`, box: [0.1, 0.1, 0.8, 0.2] }],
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

function mockHarness(cards: Map<string, PracticeCard>, sourceSession?: SessionSummary) {
  return {
    "practice:list": vi.fn(async () => ({ ok: true as const, value: [...cards.values()] })),
    "practice:detail": vi.fn(async ({ id }: { id: string }) => {
      const card = cards.get(id);
      return { ok: true as const, value: card ? { ...card, images: [] } as PracticeDetail : null };
    }),
    "practice:source": vi.fn(async () => ({
      ok: true as const,
      value: sourceSession ? { subjectId: sourceSession.subjectId, sessionId: sourceSession.id } : null,
    })),
    "session:list": vi.fn(async () => ({
      ok: true as const,
      value: sourceSession ? [sourceSession] : [],
    })),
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

describe("Practice subject lobby, collapsible browser, showcase modal, and sessions", () => {
  it("opens on centered subject pills with a single Start session button, collapsed browser, click-to-preview showcase, Skip, and summary removal", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const bioId = "a".repeat(32);
    const chemId = "c".repeat(32);
    const first = mcqCard("c1", "1", "C", { subjectId: bioId, subjectLabel: "Biology", sessionLabel: "MRSM 2026" });
    const second = mcqCard("c2", "2", "B", { subjectId: bioId, subjectLabel: "Biology", sessionLabel: "SBP 2026" });
    const third = mcqCard("c3", "3", "D", { subjectId: chemId, subjectLabel: "Chemistry", sessionLabel: "Chem 2026" });
    const cards = new Map<string, PracticeCard>([[first.id, first], [second.id, second], [third.id, third]]);
    const liveSource: SessionSummary = {
      id: "b".repeat(32),
      subjectId: bioId,
      name: "MRSM 2026",
      createdAt: "2026-01-01T00:00:00Z",
      questionPdf: { fileName: "q.pdf", bytes: 100, sha256: "e".repeat(64) },
      schemePdf: null,
      pairing: "paired",
      pairingNote: null,
      paperType: "auto",
      done: false,
    };
    const harness = mockHarness(cards, liveSource);
    Object.defineProperty(window, "harness", { value: harness, configurable: true });

    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const subjects: Subject[] = [
      { id: bioId, name: "Biology", createdAt: "2026-01-01T00:00:00Z", settings: { schemaId: null, roleOverrides: {}, customModels: [] }, sessionCount: 2 },
      { id: chemId, name: "Chemistry", createdAt: "2026-01-01T00:00:00Z", settings: { schemaId: null, roleOverrides: {}, customModels: [] }, sessionCount: 1 },
    ];
    const departure = { current: null };

    try {
      await act(async () => {
        root.render(<Practice subjects={subjects} openSource={vi.fn()} departure={departure} />);
      });
      await act(async () => { await Promise.resolve(); });

      // Single Start session button, no Sessions grid, no Unpractised tab, collapsed browser, no showcase modal
      const startButtons = [...el.querySelectorAll("button")].filter(b => b.textContent?.includes("Start session"));
      expect(startButtons).toHaveLength(1);
      expect(startButtons[0]!.textContent).toContain("(3)");
      expect(el.querySelector(".practice-session-card")).toBeNull();
      expect(el.querySelector('[role="tab"]')).toBeNull();
      expect(el.querySelector(".practice-browser-row")).toBeNull();
      expect(el.querySelector(".practice-showcase-modal")).toBeNull();
      expect(harness["practice:detail"]).not.toHaveBeenCalled();

      // Select Biology subject chip -> updates single Start session CTA to (2)
      const bioChip = [...el.querySelectorAll("button.practice-folder-chip")].find(b => b.textContent?.includes("Biology")) as HTMLButtonElement;
      expect(bioChip).toBeTruthy();
      await act(async () => { bioChip.click(); });
      expect(startButtons[0]!.textContent).toContain("(2)");

      // Expand collapsed Browse cards section -> lists Biology's 2 cards, still no showcase modal
      const browseToggle = el.querySelector("button.practice-browser-toggle") as HTMLButtonElement;
      expect(browseToggle.getAttribute("aria-expanded")).toBe("false");
      await act(async () => { browseToggle.click(); });
      expect(browseToggle.getAttribute("aria-expanded")).toBe("true");
      expect(el.querySelectorAll(".practice-browser-row")).toHaveLength(2);
      expect(el.querySelector(".practice-showcase-modal")).toBeNull();

      // Click Question 1 row -> opens Question Showcase modal in Text view by default with Page view toggle
      const rowOpen = el.querySelector(".practice-browser-row-open") as HTMLButtonElement;
      await act(async () => { rowOpen.click(); });
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      const modal = el.querySelector(".practice-showcase-modal");
      expect(modal).toBeTruthy();
      expect(modal?.textContent).toContain("Question 1");
      expect(modal?.querySelector(".practice-pdf-sheet")).toBeNull();
      expect([...modal!.querySelectorAll("button")].some(b => b.textContent?.trim() === "Page view")).toBe(true);

      // Click outside on backdrop -> closes showcase modal completely
      const backdrop = el.querySelector(".practice-showcase-backdrop") as HTMLElement;
      await act(async () => { backdrop.click(); });
      expect(el.querySelector(".practice-showcase-modal")).toBeNull();

      // Reopen showcase modal and press Escape -> closes showcase modal
      await act(async () => { rowOpen.click(); });
      await act(async () => { await Promise.resolve(); });
      expect(el.querySelector(".practice-showcase-modal")).toBeTruthy();
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(el.querySelector(".practice-showcase-modal")).toBeNull();

      // Click the single Start session button -> active session opens in Text view by default
      await act(async () => { startButtons[0]!.click(); });
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });

      expect(el.textContent).toContain("Question 1");
      expect(el.querySelector(".practice-pdf-sheet")).toBeNull();
      const choiceC = el.querySelector('button[data-choice="C"]') as HTMLButtonElement;
      expect(choiceC).toBeTruthy();
      await act(async () => { choiceC.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("Correct");
      expect(el.textContent).toContain("Key C");

      // Advance to Question 2 and Skip -> enters Session complete summary
      const nextBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Next")) as HTMLButtonElement;
      await act(async () => { nextBtn.click(); });
      await act(async () => { await Promise.resolve(); });
      expect(el.textContent).toContain("Question 2");

      const skipBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Skip") as HTMLButtonElement;
      await act(async () => { skipBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("Session complete");
      expect(el.textContent).toContain("Skipped");

      // Remove Question 1 right from the post-session summary
      const removeBtn = el.querySelector('button[aria-label="Remove saved question Q1"]') as HTMLButtonElement;
      await act(async () => { removeBtn.click(); });
      const confirmBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Confirm remove") as HTMLButtonElement;
      await act(async () => { confirmBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(harness["practice:remove"]).toHaveBeenCalledWith({ id: "c1", revision: 1 });
      expect(el.querySelectorAll(".practice-summary-row")).toHaveLength(1);
    } finally {
      await act(async () => { root.unmount(); });
    }
  });

  it("supports selecting and batch-deleting cards in the collapsible browser, retaining partial removals on error", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const first = mcqCard("c1", "1", "C");
    const second = mcqCard("c2", "2", "B");
    const cards = new Map<string, PracticeCard>([[first.id, first], [second.id, second]]);
    const harness = mockHarness(cards);
    let removeCalls = 0;
    harness["practice:remove"] = vi.fn(async ({ id }: { id: string; revision: number }) => {
      removeCalls++;
      if (removeCalls === 2) throw new Error("disk failure");
      cards.delete(id);
      return { ok: true as const, value: undefined };
    });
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

      const browseToggle = el.querySelector("button.practice-browser-toggle") as HTMLButtonElement;
      await act(async () => { browseToggle.click(); });

      const selectAll = el.querySelector('input[aria-label="Select all"]') as HTMLInputElement;
      await act(async () => { selectAll.click(); });

      const deleteSelected = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Delete selected")) as HTMLButtonElement;
      await act(async () => { deleteSelected.click(); });

      const confirmDelete = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Confirm delete")) as HTMLButtonElement;
      await act(async () => { confirmDelete.click(); });
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });

      expect(el.querySelectorAll(".practice-browser-row")).toHaveLength(1);
      expect(el.querySelector('[role="alert"]')?.textContent).toContain("Practice operation failed.");
      expect([...el.querySelectorAll("button")].find(b => b.textContent?.includes("Confirm delete"))).toBeUndefined();
    } finally {
      await act(async () => { root.unmount(); });
    }
  });

  it("resets revealed state and hides prior MCQ answers when restarting or retrying missed cards", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const first = mcqCard("c1", "1", "C");
    const cards = new Map<string, PracticeCard>([[first.id, first]]);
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

      const startBtn = el.querySelector("button.practice-start-cta") as HTMLButtonElement;
      await act(async () => { startBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      // Answer incorrectly -> shows Incorrect, Key C, and reveals scheme
      const choiceA = el.querySelector('button[data-choice="A"]') as HTMLButtonElement;
      await act(async () => { choiceA.click(); });
      await act(async () => { await Promise.resolve(); });
      expect(el.querySelector(".practice-choice-feedback")?.textContent).toContain("Key C");
      expect(el.querySelector(".practice-rubric")).not.toBeNull();

      // Exit to lobby and start a fresh session on the same card -> must NOT stay revealed or spoil Key C
      const backBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Back to Practice")) as HTMLButtonElement;
      await act(async () => { backBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      const restartBtn = el.querySelector("button.practice-start-cta") as HTMLButtonElement;
      await act(async () => { restartBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.querySelector(".practice-rubric")).toBeNull();
      expect(el.querySelector(".practice-choice-feedback")).toBeNull();
      expect(el.querySelector('button[data-choice="A"]')?.getAttribute("aria-pressed")).toBe("false");

      // Finish session -> Retry missed & skipped -> still must NOT spoil Key C before answering
      const finishBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Finish session") as HTMLButtonElement;
      await act(async () => { finishBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      const retryBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Retry missed & skipped")) as HTMLButtonElement;
      expect(retryBtn).toBeTruthy();
      await act(async () => { retryBtn.click(); });
      await act(async () => { await Promise.resolve(); });

      expect(el.querySelector(".practice-rubric")).toBeNull();
      expect(el.querySelector(".practice-choice-feedback")).toBeNull();
      expect(el.querySelector('button[data-choice="A"]')?.getAttribute("aria-pressed")).toBe("false");

      // Answering C now reveals fresh Correct feedback
      const choiceC = el.querySelector('button[data-choice="C"]') as HTMLButtonElement;
      await act(async () => { choiceC.click(); });
      await act(async () => { await Promise.resolve(); });
      expect(el.querySelector(".practice-choice-feedback")?.textContent).toContain("Correct");
      expect(el.querySelector(".practice-choice-feedback")?.textContent).toContain("Key C");
    } finally {
      await act(async () => { root.unmount(); });
    }
  });

  it("shows All caught up with Practice all when no cards are due, and re-queues missed FSRS MCQs cleanly", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const now = Date.now();
    const bioId = "a".repeat(32);
    const scheduledCard: PracticeCard = {
      ...mcqCard("sched1", "1", "B", { subjectId: bioId }),
      status: "correct",
      attemptCount: 1,
      fsrs: {
        state: "review",
        step: 0,
        due: now + 3 * 86_400_000,
        stability: 3.17,
        difficulty: 5,
        elapsedDays: 0,
        scheduledDays: 3,
        reps: 1,
        lapses: 0,
        lastReview: now - 60_000,
        firstReviewAt: now - 60_000,
      },
    };
    const cards = new Map<string, PracticeCard>([[scheduledCard.id, scheduledCard]]);
    const harness = mockHarness(cards);
    Object.defineProperty(window, "harness", { value: harness, configurable: true });

    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const subjects: Subject[] = [
      { id: bioId, name: "Biology", createdAt: "2026-01-01T00:00:00Z", settings: { schemaId: null, roleOverrides: {}, customModels: [] }, sessionCount: 1 },
    ];
    try {
      await act(async () => {
        root.render(<Practice subjects={subjects} openSource={vi.fn()} departure={{ current: null }} />);
      });
      await act(async () => { await Promise.resolve(); });

      expect(el.textContent).toContain("All caught up");
      expect(el.textContent).toContain("Next review in 3d");
      const practiceAllBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Practice all")) as HTMLButtonElement;
      expect(practiceAllBtn).toBeTruthy();
      expect(practiceAllBtn.textContent).toContain("(1)");
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});
