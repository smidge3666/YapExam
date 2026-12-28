// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { deferred } from "../test-support/analysis-bridge.js";
import type { SessionSummary, Subject } from "@shared/types.js";
import { useSessions } from "./App.js";

const subjects = [{ id: "history", name: "History" }, { id: "physics", name: "Physics" }] as Subject[];
const paper = (id: string, subjectId = "history") => ({ id, subjectId, name: id } as SessionSummary);
const ok = (...value: SessionSummary[]) => ({ ok: true, value });
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;

function Library({ open }: { open: string | null }) {
  const { rows, loadedCounts, updateSession, removeSession } = useSessions(subjects, open);
  return <div data-count={loadedCounts.get("history")}>{rows.map(({ session }) => <div key={session.subjectId + session.id}>
    <button onClick={() => updateSession({ ...session, done: true })}>{session.name}{session.done && " done"}</button>
    <button aria-label="Remove" onClick={() => removeSession(session)} />
  </div>)}</div>;
}

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("picks up external imports on subject entry and window focus without losing other subjects or accepting late reads", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const old = deferred<ReturnType<typeof ok>>();
  const list = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(ok(paper("Forces", "physics")))
    .mockResolvedValueOnce(ok(paper("Imported")));
  vi.stubGlobal("harness", { "session:list": list });
  root = createRoot(host);
  await act(async () => root.render(<Library open={null} />));
  await act(async () => root.render(<Library open="history" />));
  expect(list).toHaveBeenLastCalledWith({ subjectId: "history" });
  await act(async () => old.resolve(ok(paper("Obsolete"))));
  expect(host.textContent).toBe("ImportedForces");

  list.mockResolvedValueOnce(ok(paper("Imported"), paper("Another"))).mockResolvedValueOnce({ ok: false });
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(host.textContent).toBe("ImportedAnotherForces");
  const pending = deferred<ReturnType<typeof ok>>();
  list.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(ok());
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  act(() => host.querySelector("button")!.click());
  await act(async () => pending.resolve(ok(paper("Imported"), paper("Another"))));
  expect(host.textContent).toBe("Imported doneAnother");
});

it("removes a paper immediately and ignores an older list that still contains it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const pending = deferred<ReturnType<typeof ok>>();
  const list = vi.fn().mockResolvedValueOnce(ok(paper("Deleted"))).mockResolvedValueOnce(ok(paper("Forces", "physics")))
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal("harness", { "session:list": list });
  root = createRoot(host);
  await act(async () => root.render(<Library open={null} />));
  await act(async () => root.render(<Library open="history" />));
  expect(host.textContent).toBe("DeletedForces");
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Remove"]')!.click());
  expect(host.textContent).toBe("Forces");
  expect(host.firstElementChild?.getAttribute("data-count")).toBe("0");
  await act(async () => pending.resolve(ok(paper("Deleted"))));
  expect(host.textContent).toBe("Forces");
});

it("keeps the last good list after a rejected read and refreshes on the next focus", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const list = vi.fn().mockResolvedValueOnce(ok(paper("Saved"))).mockResolvedValueOnce(ok())
    .mockRejectedValueOnce(new Error("Read failed")).mockResolvedValueOnce(ok(paper("Recovered"))).mockResolvedValueOnce(ok());
  vi.stubGlobal("harness", { "session:list": list });
  root = createRoot(host);
  await act(async () => root.render(<Library open="missing" />));
  expect(list).toHaveBeenCalledTimes(2);
  await act(async () => root.render(<Library open="history" />));
  expect(host.textContent).toBe("Saved");
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(host.textContent).toBe("Recovered");
  expect(host.firstElementChild?.getAttribute("data-count")).toBe("1");
});
