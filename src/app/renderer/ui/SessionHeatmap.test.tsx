import { useLayoutEffect, useRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionSummary } from "@shared/types.js";
import { SessionHeatmap } from "./SessionHeatmap.js";

// The offline test environment has no DOM layout. Capture the actual
// component's layout effect and supply the scroller's measured geometry.
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useLayoutEffect: vi.fn(),
  useRef: vi.fn(),
}));

const render = (sessions: SessionSummary[] = []) => {
  renderToStaticMarkup(<SessionHeatmap sessions={sessions} />);
  const [effect, deps] = vi.mocked(useLayoutEffect).mock.lastCall!;
  return { effect, deps };
};

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("session activity mobile viewport", () => {
  it.each([true, false])("positions only the mobile scroller at the most recent dates (mobile=%s)", mobile => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: String(mobile) } } });
    const scroll = { scrollWidth: 740, clientWidth: 360, scrollLeft: 24 };
    vi.mocked(useRef).mockReturnValue({ current: scroll });
    render().effect();
    expect(scroll.scrollLeft).toBe(mobile ? 380 : 24);
    if (mobile) {
      scroll.clientWidth = 800;
      render().effect();
      expect(scroll.scrollLeft).toBe(0);
    }
  });

  it("refreshes on activity or day changes without interrupting manual scrolling on unrelated renders", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 12, 12));
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    const scroll = { scrollWidth: 740, clientWidth: 360, scrollLeft: 0 };
    vi.mocked(useRef).mockReturnValue({ current: scroll });
    const initial = render();
    initial.effect();
    expect(scroll.scrollLeft).toBe(380);
    scroll.scrollLeft = 50;
    vi.advanceTimersByTime(60_000);
    // Home creates a new sessions array on each render; its identity alone
    // must not retrigger the effect and undo a swipe back through the year.
    expect(render([]).deps).toEqual(initial.deps);
    expect(scroll.scrollLeft).toBe(50);
    const session = {
      id: "session", subjectId: "subject", createdAt: new Date(2026, 11, 12, 10).toISOString(),
    } as SessionSummary;
    const updated = render([session]);
    expect(updated.deps).not.toEqual(initial.deps);
    updated.effect();
    expect(scroll.scrollLeft).toBe(380);
    vi.setSystemTime(new Date(2026, 11, 13, 0, 1));
    expect(render([session]).deps).not.toEqual(updated.deps);
  });
});
