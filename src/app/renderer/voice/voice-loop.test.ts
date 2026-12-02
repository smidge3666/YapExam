import { expect, it, vi } from "vitest";
import type { AppNotification } from "@shared/types.js";
import { currentToastAction, type AnswerActions } from "../ui/AnswerPanel.js";

it.each(["answer:send", "answer:normalize"] as const)("a late %s failure cannot offer Retry on a switched or deleted paper", operation => {
  const address = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run", unitId: "1(a)" };
  const failure: AppNotification = { id: "fault", title: "Answer", message: "Try again", severity: "warning", count: 1, createdAt: "",
    action: { kind: "retry" }, context: { ...address, operation, draftId: "draft",
      ...(operation === "answer:send" ? { submissionId: "retry-id" } : { requestId: "retry-id" }) } };
  const binding: AnswerActions = { address, draftId: "draft", busy: false, retry: { operation, id: "retry-id" }, invoke: vi.fn() };
  expect(currentToastAction(failure, binding)).toBe(true);
  // Even deliberate collisions in the draft, request, run and unit IDs must not bind the other paper.
  expect(currentToastAction(failure, { ...binding, address: { ...address, sessionId: "c".repeat(32) } })).toBe(false);
  expect(currentToastAction(failure, null)).toBe(false);
  expect(binding.invoke).not.toHaveBeenCalled();
});
