// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { AnswerPanel, type GradingView } from "./AnswerPanel.js";

const address = { subjectId: "subject", sessionId: "session", runId: "run", unitId: "1(a)(i)" };
const unit: GradableUnit = {
  ...emptyUnit(address.unitId),
  printedUnitId: "1(a)(i)",
  marks: {
    status: "resolved",
    source: "question",
    maximum: 1,
    questionMaximum: 1,
    schemeMaximum: 1,
    childrenMaximum: null,
    shared: false,
    children: [],
  },
};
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
  vi.stubGlobal("harness", {
    "answer:get": async () => ({ ok: true, value: { answer: null } }),
  });
  root = createRoot(document.body.appendChild(host));
  await act(async () => {
    root.render(<AnswerPanel address={address} unit={unit} hasFormatter={false} visionBlocksNormalize={false}
      policyLanguage={null} policyKey="" close={vi.fn()} grading={grading} />);
  });
}

it("places desktop mark allocation inline inside the empty answer editor and hides it while typing", async () => {
  await mount(false);
  const label = host.querySelector(".answer-editor")!;
  const editor = label.querySelector("textarea")!;
  const badge = host.querySelector('[data-testid="answer-allocation"]')!;
  expect(host.querySelector("p.answer-allocation")).toBeNull();
  expect(label.contains(badge)).toBe(true);
  expect(badge.textContent).toBe("1 mark");
  expect(badge.classList.contains("composer-sr-only")).toBe(false);
  expect(editor.placeholder).toContain("Question 1(a)(i)");
  expect(editor.style.height).toBe("44px");

  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "my answer");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(badge.classList.contains("composer-sr-only")).toBe(true);
});

it("keeps the separate allocation note on mobile", async () => {
  await mount(true);
  const note = host.querySelector('p.answer-allocation[data-testid="answer-allocation"]');
  expect(note?.textContent).toBe("1 mark");
  expect(host.querySelector(".answer-editor .answer-allocation-inline")).toBeNull();
});
