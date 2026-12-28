// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { SessionSummary } from "@shared/types.js";
import { SessionStatusAction, SessionStatusContext, type StatusRead } from "./SessionStatusAction.js";
import { SubjectSessionCards } from "./SubjectSessionCards.js";
import type { SidebarAnalysisRow } from "./session-status.js";

const session = { subjectId: "history", id: "one", name: "Test paper" } as SessionSummary;

function setup() {
  const read = vi.fn().mockResolvedValue({ ok: true, value: { status: "complete", pagesDone: 1, pagesFailed: 0 } });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("harness", { "analysis:state": read });
  const host = document.createElement("main");
  const root = createRoot(host);
  const onCycleStatus = vi.fn(), onOpen = vi.fn();
  const analysisRows = new Map<string, SidebarAnalysisRow>();
  const statusReads = new Map<string, StatusRead>();
  const context = { analysisRows, statusReads, statusRevisions: new Map<string, number>(), onCycleStatus };
  const cleanup = () => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  };
  return { read, host, root, onOpen, context, cleanup };
}

it("shares background reads and live status with the sidebar, without opening the paper", async () => {
  const { read, host, root, onOpen, context, cleanup } = setup();
  const { analysisRows, onCycleStatus } = context;
  const render = (paused = false) => act(async () => root.render(
    <SessionStatusContext.Provider value={context}>
      <SessionStatusAction session={session} paused={paused} />
      <SubjectSessionCards sessions={[session]} paused={paused} onOpen={onOpen} onRename={vi.fn()} onDelete={vi.fn()} />
    </SessionStatusContext.Provider>
  ));
  try {
    await render(true);
    expect(read).not.toHaveBeenCalled();
    await render();
    expect(read).toHaveBeenCalledExactlyOnceWith({ subjectId: "history", sessionId: "one", background: true });
    expect(host.querySelectorAll(".session-status-action.grey")).toHaveLength(2);
    const dot = host.querySelector<HTMLButtonElement>(".subject-session-card .session-status-action")!;
    expect(dot.getAttribute("aria-label")).toContain("Click to cycle status");
    dot.click();
    expect(onCycleStatus).toHaveBeenCalledWith(session, "red");
    const progress = { runId: "A", seq: 1, status: "running", structureState: "extracting", pagesDone: 0, pagesTotal: 1, pagesFailed: 0 } as const;
    analysisRows.set("history/one", { revision: 0, progress });
    await render();
    expect(host.querySelectorAll(".session-status-action.busy")).toHaveLength(2);
    expect(dot.getAttribute("aria-disabled")).toBe("true");
    dot.click();
    expect(onCycleStatus).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    analysisRows.set("history/one", { revision: 1, progress: { ...progress, seq: 2, status: "complete", structureState: "ready", pagesDone: 1 } });
    await render();
    expect(read).toHaveBeenCalledTimes(2);
    expect(host.querySelectorAll(".session-status-action.grey")).toHaveLength(2);
  } finally {
    cleanup();
  }
});

it("evicts a rejected analysis read and retries on the next mount", async () => {
  const { read, host, root, context, cleanup } = setup();
  read.mockRejectedValueOnce(new Error("Read failed"));
  const mount = () => act(async () => root.render(
    <SessionStatusContext.Provider value={context}><SessionStatusAction session={session} /></SessionStatusContext.Provider>
  ));
  try {
    await mount();
    expect(context.statusReads.has("history/one")).toBe(false);
    act(() => root.render(null));
    await mount();
    expect(read).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".session-status-action.grey")).not.toBeNull();
  } finally {
    cleanup();
  }
});

it("paints the settled sidebar tone on the card's first render and isolates different subjects", async () => {
  const { read, host, root, context, onOpen, cleanup } = setup();
  const cards = (paper: SessionSummary) => <SessionStatusContext.Provider value={context}>
    <SubjectSessionCards sessions={[paper]} paused onOpen={onOpen} onRename={vi.fn()} onDelete={vi.fn()} />
  </SessionStatusContext.Provider>;
  try {
    await act(async () => root.render(
      <SessionStatusContext.Provider value={context}><SessionStatusAction session={session} /></SessionStatusContext.Provider>
    ));
    // Paused cards cannot correct a wrong initial tone with a later effect.
    act(() => root.render(cards(session)));
    expect(host.querySelector(".subject-session-card > .session-status-action.grey")).not.toBeNull();
    expect(host.querySelector(".session-status-action.red, .session-status-action.busy")).toBeNull();
    act(() => root.render(cards({ ...session, subjectId: "physics" })));
    expect(host.querySelector(".session-status-action.red")).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    cleanup();
  }
});
