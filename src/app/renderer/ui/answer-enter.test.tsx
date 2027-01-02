// @vitest-environment jsdom
import type { StitchedRubric, StoredGrade } from "@shared/analysis.js";
import { SessionVoiceController } from "../voice/session-voice.js";
import { AnswerDrafts } from "./answer-drafts.js";
import { FloatingAudioOrb } from "./FloatingAudioOrb.js";
import { HandwritingController, answerSheetFragment } from "./handwriting.js";
import { GradedAnswer } from "./GradedAnswer.js";
import { useWindowFullScreen, WindowChrome } from "./WindowChrome.js";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import { AnswerPanel, type PanelHandle, type GradingView } from "./AnswerPanel.js";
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

it("blocks Answer sheet strokes until a failed saved-answer read succeeds on retry", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const handwriting = new HandwritingController();
  handwriting.setEnabled(true);
  const draw = () => handwriting.begin(answerSheetFragment(address.unitId), { x: .2, y: .3 });
  let failRead!: () => void;
  const pending = new Promise<void>(resolve => { failRead = resolve; });
  vi.stubGlobal("harness", {
    "answer:get": vi.fn().mockImplementationOnce(async () => {
      await pending;
      return { ok: false };
    }).mockResolvedValue({ ok: true, value: { answer: { revision: 1, finalText: "saved" } } }),
  });
  root = createRoot(document.body.appendChild(host));
  await act(async () => root.render(<AnswerPanel address={address} unit={unit} hasFormatter={false}
    visionBlocksNormalize={false} policyLanguage={null} policyKey="" close={vi.fn()}
    grading={grading} handwriting={handwriting} />));
  expect(draw()).toBeNull();
  await act(async () => failRead());
  expect(draw()).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>(".answer-read-error button")!.click());
  await act(async () => draw()!.finish());
  expect(handwriting.draftStrokes(address.unitId)).toHaveLength(1);
});

it("shows saved wording without a draft, locks only the graded revision and restores edits on clear", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const handwriting = new HandwritingController();
  handwriting.setEnabled(true);
  const draw = () => handwriting.begin(answerSheetFragment(address.unitId), { x: .2, y: .3 });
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
          id: String(i), scope: i === 0 ? "1(a)" : null, availableMarks: 1, awardedMarks: i ? 0 : 1, reason: "reason", answerQuote,
        })),
      },
    }] : [] } };
    root.render(<AnswerPanel address={address} unit={unit} hasFormatter={false} visionBlocksNormalize={false}
      policyLanguage={null} policyKey="" close={vi.fn()} grading={view} handwriting={handwriting} />);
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
  expect(draw()).toBeNull();
  expect([...host.querySelectorAll(".graded-reason strong")].map(node => node.textContent))
    .toEqual(["0 · 1(a) · 1/1", "1 · 0/1", "2 · 0/1"]);
  expect([...host.querySelectorAll("mark")].map(mark => mark.title))
    .toEqual(["0 · 1(a) · 1/1 · reason", "1 · 0/1 · reason"]);
  expect(host.querySelector("textarea, .answer-send, .hold-to-talk")).toBeNull();
  expect(host.querySelector(".graded-text")?.textContent).toBe(text);
  expect(host.querySelector("mark[data-grade=full]")?.textContent).toBe("light energy");
  expect(host.querySelector("mark[data-grade=zero]")?.textContent).toBe("heat");
  await act(async () => host.querySelector<HTMLButtonElement>(".scheme-toggle")!.click());
  expect(host.querySelector(".graded-answer")?.textContent).toContain("unavailable");
  await render();
  expect(host.querySelector("textarea")?.value).toBe("my new draft");
  await act(async () => draw()!.finish());
  expect(handwriting.draftStrokes(address.unitId)).toHaveLength(1);
});

const grade: StoredGrade = {
  gradingInputDigest: "test", committedAt: 1, route: { providerId: null, model: null, thinking: null },
  schemeMaxMarks: 2, awardedMarks: 1, finalMarks: 1, confidence: null, items: [],
};

it("leaves overlapping and zero-value evidence plain, highlights partial credit and toggles a complete scheme", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(host));
  const text = "light energy transfer produces heat";
  const items = ["light energy", "energy transfer", "produces", "heat"].map((answerQuote, i) => ({
    id: String(i), scope: null, answerQuote, reason: "Explanation " + i,
    availableMarks: [1, 1, 0, 2][i]!, awardedMarks: i === 3 ? 1 : 0,
  }));
  const rubric: StitchedRubric = {
    contractVersion: 3, unitId: unit.unitId, schemeText: "**Accept** thermal energy", fragments: [],
    completeness: "complete", marks: { status: "resolved", maximum: 2, source: "scheme",
      schemeMaximum: 2, questionMaximum: null, childrenMaximum: null },
  };
  await act(async () => root.render(<GradedAnswer unit={{ ...unit, rubric }} grade={{ ...grade, items }}
    text={text} close={vi.fn()} />));
  expect(host.querySelector(".graded-text")?.textContent).toBe(text);
  expect(host.querySelectorAll("mark")).toHaveLength(1);
  expect(host.querySelector('mark[data-grade="partial"]')?.textContent).toBe("heat");
  for (const item of items) expect(host.textContent).toContain(item.reason);
  const toggle = host.querySelector<HTMLButtonElement>(".scheme-toggle")!;
  await act(async () => toggle.click());
  expect(host.querySelector(".scheme-markdown")?.textContent).toBe("Accept thermal energy");
  expect(host.querySelector(".graded-text")).toBeNull();
  await act(async () => toggle.click());
  expect(host.querySelector(".graded-text")?.textContent).toBe(text);
});

it("blocks new dictation during loading and grading but lets a graded recording stop", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let finishRead!: () => void;
  const pendingRead = new Promise<void>(resolve => { finishRead = resolve; });
  vi.stubGlobal("harness", {
    "answer:get": async () => {
      await pendingRead;
      return { ok: true, value: { answer: { revision: 2, finalText: "saved" } } };
    },
  });
  const drafts = new AnswerDrafts(window.harness);
  vi.spyOn(drafts, "peek").mockReturnValue({ revision: 0, structureRevision: "test", text: "", ink: [] });
  let finishFlush!: (ready: boolean) => void;
  const flush = vi.spyOn(drafts, "flush").mockImplementation(() => new Promise(resolve => { finishFlush = resolve; }));
  const voice = new SessionVoiceController(address, window.harness);
  const start = vi.spyOn(voice, "startStreaming");
  const panel = createRef<PanelHandle>();
  // jsdom clicks are always untrusted. Supply a trusted event to the delegated
  // click listener so the test exercises the same admission path as a mouse.
  const container = document.createElement("div");
  const listeners = vi.spyOn(container, "addEventListener");
  root = createRoot(document.body.appendChild(host).appendChild(container));
  const click = listeners.mock.calls.find(([name, , capture]) => name === "click" && !capture)![1] as EventListener;
  const render = (committed: boolean) => act(async () => {
    const view: GradingView = { ...grading, enabled: true, state: { running: false, rows: committed ? [{
      unitId: unit.unitId, revision: 2, state: "committed", code: null, grade,
    }] : [] } };
    root.render(<AnswerPanel ref={panel} address={address} unit={unit} hasFormatter={false} visionBlocksNormalize={false}
      policyLanguage={null} policyKey="" close={vi.fn()} grading={view} sessionVoice={voice} drafts={drafts} />);
  });
  await render(true);
  const mic = host.querySelector<HTMLButtonElement>(".hold-to-talk")!;
  expect(mic.disabled).toBe(true);
  expect(panel.current?.canStartOrb()).toBe(false);
  await act(async () => finishRead());
  expect(panel.current?.canStartOrb()).toBe(false);
  expect(host.querySelector(".hold-to-talk")).toBeNull();
  await render(false);
  expect(panel.current?.canStartOrb()).toBe(true);
  const target = host.querySelector<HTMLButtonElement>(".hold-to-talk")!;
  await act(async () => click({ type: "click", target, isTrusted: true, button: 0 } as unknown as MouseEvent));
  expect(flush).toHaveBeenCalledTimes(1);
  await render(true);
  await act(async () => finishFlush(true));
  expect(panel.current?.canStartOrb()).toBe(false);
  expect(start).not.toHaveBeenCalled();

  // A grade arriving after capture starts must leave the same toggle usable as Stop.
  const stop = vi.spyOn(voice, "stopStreaming").mockResolvedValue(undefined);
  vi.spyOn(voice, "getSnapshot").mockReturnValue({
    sessionState: "streaming", pipelines: new Map(),
    active: { unitId: unit.unitId, utteranceId: "take", mode: "toggle", fresh: false,
      final: "", interim: "", waveform: [] },
  });
  await render(false);
  const recording = host.querySelector<HTMLButtonElement>(".hold-to-talk")!;
  expect(recording.getAttribute("aria-pressed")).toBe("true");
  await render(true);
  expect(panel.current?.canStartOrb()).toBe(false);
  expect(host.querySelector(".hold-to-talk")).toBe(recording);
  expect(recording.disabled).toBe(false);
  await act(async () => click({ type: "click", target: recording, isTrusted: true, button: 0 } as unknown as MouseEvent));
  expect(stop).toHaveBeenCalledExactlyOnceWith("commit", "release");
  expect(flush).toHaveBeenCalledTimes(1);
  expect(start).not.toHaveBeenCalled();
});

it("keeps full screen on handled Escape and open overlays, then exits on plain Escape", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const toggle = vi.fn(async () => ({ ok: true, value: { fullScreen: true } }));
  vi.stubGlobal("harness", { "window:toggleFullScreen": toggle });
  root = createRoot(document.body.appendChild(host));
  await act(async () => root.render(<WindowChrome collapsed={false} onToggleSidebar={vi.fn()} />));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Toggle full screen"]')!.click());
  host.addEventListener("keydown", event => event.preventDefault(), { once: true });
  expect(await enter(host, { key: "Escape" })).toBe(true);
  const menu = host.appendChild(document.createElement("div"));
  menu.setAttribute("role", "menu");
  await enter(host, { key: "Escape" });
  expect(toggle).toHaveBeenCalledTimes(1);
  menu.remove();
  await enter(host, { key: "Escape" });
  expect(toggle).toHaveBeenCalledTimes(2);
});

it("preserves full-screen state and Escape exit when WindowChrome moves into a paper header", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let fullScreen = false;
  const toggle = vi.fn(async () => {
    fullScreen = !fullScreen;
    return { ok: true, value: { fullScreen } };
  });
  vi.stubGlobal("harness", { "window:toggleFullScreen": toggle });
  function ShellHarness({ inPaper }: { inPaper: boolean }) {
    const state = useWindowFullScreen();
    return inPaper
      ? <div className="question-paper-page">
          <WindowChrome collapsed={true} onToggleSidebar={vi.fn()} fullScreen={state.fullScreen} onToggleFullScreen={state.toggleFullScreen} className="page-bar paper-chrome">
            <div className="page-bar-heading"><h1>Paper 1</h1></div>
          </WindowChrome>
        </div>
      : <WindowChrome collapsed={false} onToggleSidebar={vi.fn()} fullScreen={state.fullScreen} onToggleFullScreen={state.toggleFullScreen} />;
  }
  root = createRoot(document.body.appendChild(host));
  await act(async () => root.render(<ShellHarness inPaper={false} />));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Toggle full screen"]')!.click());
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Toggle full screen"]')!.getAttribute("aria-pressed")).toBe("true");
  await act(async () => root.render(<ShellHarness inPaper={true} />));
  expect(host.querySelector(".window-chrome.page-bar.paper-chrome h1")?.textContent).toBe("Paper 1");
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Toggle full screen"]')!.getAttribute("aria-pressed")).toBe("true");
  await enter(host, { key: "Escape" });
  expect(toggle).toHaveBeenCalledTimes(2);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Toggle full screen"]')!.getAttribute("aria-pressed")).toBe("false");
});

it.each([
  ["hold", "connecting"], ["toggle", "connecting"],
  ["hold", "streaming"], ["toggle", "streaming"],
] as const)("locks idle orb starts but preserves %s release while %s when a grade arrives", async (mode, sessionState) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const voice = new SessionVoiceController(address, window.harness);
  const stop = vi.spyOn(voice, "stopStreaming").mockResolvedValue(undefined);
  const start = vi.fn(async (admit: () => boolean) => admit());
  root = createRoot(document.body.appendChild(host));
  const render = (locked: boolean) => act(async () => {
    root.render(<FloatingAudioOrb controller={voice} disabled={false} locked={locked} start={start}
      navigate={() => null} canReset={() => false} reset={async () => null} />);
  });
  await render(true);
  const button = host.querySelector<HTMLButtonElement>(".audio-orb-button")!;
  button.setPointerCapture = vi.fn();
  const pointer = (type: string) => act(async () => {
    button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0 }));
  });
  expect(button.disabled).toBe(true);
  await pointer("pointerdown");
  expect(start).not.toHaveBeenCalled();
  await render(false);
  if (mode === "hold") {
    await pointer("pointerdown");
    expect(start).toHaveBeenCalledWith(expect.any(Function), "hold");
  }
  vi.spyOn(voice, "getSnapshot").mockReturnValue({
    sessionState, pipelines: new Map(),
    active: { unitId: unit.unitId, utteranceId: "take", mode, fresh: false, final: "", interim: "", waveform: [] },
  });
  await render(false);
  await render(true);
  expect(host.querySelector(".audio-orb-button")).toBe(button);
  expect(button.disabled).toBe(false);
  expect(stop).not.toHaveBeenCalled();
  await pointer(mode === "hold" ? "pointerup" : "pointerdown");
  await act(async () => root.render(null));
  expect(stop.mock.calls).toEqual([["commit", "release"]]);
});
