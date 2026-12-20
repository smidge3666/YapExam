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
  expect(editor.value).toBe("");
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
