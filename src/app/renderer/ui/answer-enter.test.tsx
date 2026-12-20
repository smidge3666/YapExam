// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import { AnswerPanel, type GradingView } from "./AnswerPanel.js";
import { focusAnswerOnEnter } from "./QuestionPaper.js";

const address = { subjectId: "subject", sessionId: "session", runId: "run", unitId: "1(a)" };
const unit = emptyUnit(address.unitId);
const grading: GradingView = {
  instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: false, state: null, error: null,
  running: false, stopping: false, started: false, clearing: false, refresh: vi.fn(),
  run: async () => {}, runUnit: async () => null, stop: async () => {}, clear: async () => {},
};
const host = document.createElement("main");
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.mobile;
  vi.unstubAllGlobals();
});

async function mount(mobile = false) {
  if (mobile) document.documentElement.dataset.mobile = "true";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const send = vi.fn(async () => {
    await pending;
    return { ok: true, value: { revision: 1 } };
  });
  vi.stubGlobal("harness", {
    "answer:get": async () => ({ ok: true, value: { answer: null } }),
    "answer:review": async () => ({ ok: true, value: { draftId: "draft", reviewId: "review",
      assessment: { basis: "typed", status: "unassessed" } } }),
    "answer:send": send,
  });
  root = createRoot(document.body.appendChild(host));
  const render = (onAdvance: () => void) => act(async () => {
    root.render(<AnswerPanel address={address} unit={unit} hasFormatter={false} visionBlocksNormalize={false}
      policyLanguage={null} policyKey="" close={vi.fn()} grading={grading} onAdvance={onAdvance} />);
  });
  const advance = vi.fn();
  await render(advance);
  const editor = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "typed answer");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return { editor, send, advance, render, finish: () => act(async () => { finish(); }) };
}

async function enter(target: HTMLElement, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", ...modifiers });
  await act(async () => { target.dispatchEvent(event); });
  return event.defaultPrevented;
}

it("focuses the desktop editor and uses the latest advance callback after send resolves", async () => {
  const { editor, send, advance, render, finish } = await mount();
  document.body.addEventListener("keydown", event => focusAnswerOnEnter(event, host), { once: true });
  expect(await enter(document.body)).toBe(true);
  expect(document.activeElement).toBe(editor);
  expect(await enter(editor)).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  const latest = vi.fn();
  await render(latest);
  expect(latest).not.toHaveBeenCalled();
  await finish();
  expect(advance).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledTimes(1);
});

it.each(["ctrlKey", "metaKey"])("desktop Enter with %s saves in place", async modifier => {
  const { editor, send, advance, finish } = await mount();
  expect(await enter(editor, { [modifier]: true })).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  await finish();
  expect(editor.value).toBe("typed answer");
  expect(host.querySelector<HTMLButtonElement>(".answer-send")?.disabled).toBe(true);
  expect(advance).not.toHaveBeenCalled();
});

it("leaves plain Enter to mobile on the paper and inside the editor", async () => {
  const { editor, send, advance, finish } = await mount(true);
  document.body.addEventListener("keydown", event => focusAnswerOnEnter(event, host), { once: true });
  expect(await enter(document.body)).toBe(false);
  expect(document.activeElement).not.toBe(editor);
  editor.focus();
  expect(await enter(editor)).toBe(false);
  await finish();
  expect(send).not.toHaveBeenCalled();
  expect(advance).not.toHaveBeenCalled();
});

it("leaves composition alone and consumes Escape before the full-screen handler", async () => {
  const { editor, send } = await mount();
  editor.focus();
  expect(await enter(editor, { isComposing: true })).toBe(false);
  expect(await enter(editor, { key: "Escape", isComposing: true })).toBe(false);
  expect(document.activeElement).toBe(editor);
  expect(await enter(editor, { key: "Escape" })).toBe(true);
  expect(document.activeElement).toBe(document.body);
  expect(send).not.toHaveBeenCalled();
});

it("shows saved wording without a draft, locks only the graded revision and restores edits on clear", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const text = "light energy and heat";
  vi.stubGlobal("harness", {
    "answer:get": async () => ({ ok: true, value: { answer: { revision: 2, finalText: text } } }),
  });
  root = createRoot(document.body.appendChild(host));
  const render = (revision?: number) => act(async () => {
    const view: GradingView = { ...grading, enabled: true, state: { running: false, rows: revision ? [{
      unitId: address.unitId, revision, state: "committed", code: null, grade: {
        gradingInputDigest: "test", committedAt: 1, route: { providerId: null, model: null, thinking: null },
        schemeMaxMarks: 2, awardedMarks: 1, finalMarks: 1, confidence: null,
        items: ["light energy", "heat", undefined].map((answerQuote, i) => ({
          id: String(i), scope: null, availableMarks: 1, awardedMarks: i ? 0 : 1, reason: "reason", answerQuote,
        })),
      },
    }] : [] } };
    root.render(<AnswerPanel address={address} unit={unit} hasFormatter={false} visionBlocksNormalize={false}
      policyLanguage={null} policyKey="" close={vi.fn()} grading={view} />);
  });
  await render(1);
  const editor = host.querySelector("textarea")!;
  expect(editor.value).toBe(text);
  expect(document.activeElement).not.toBe(editor);
  expect(host.querySelector<HTMLButtonElement>(".answer-send")?.disabled).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(editor.value).toBe("");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "my new draft");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await render(2);
  expect(host.querySelector("textarea, .answer-send, .hold-to-talk")).toBeNull();
  expect(host.querySelector(".graded-text")?.textContent).toBe(text);
  expect(host.querySelector("mark[data-grade=full]")?.textContent).toBe("light energy");
  expect(host.querySelector("mark[data-grade=zero]")?.textContent).toBe("heat");
  await act(async () => host.querySelector<HTMLButtonElement>(".scheme-toggle")!.click());
  expect(host.querySelector(".graded-answer")?.textContent).toContain("unavailable");
  await render();
  expect(host.querySelector("textarea")?.value).toBe("my new draft");
});
