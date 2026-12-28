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
  const { rows, updateSession } = useSessions(subjects, open);
  return <>{rows.map(({ session }) => <button key={session.subjectId + session.id}
    onClick={() => updateSession({ ...session, done: true })}>{session.name}{session.done && " done"}</button>)}</>;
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
