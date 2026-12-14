import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionSummary } from "@shared/types.js";
import { SessionHeatmap, SessionHeatmapSettings } from "./SessionHeatmap.js";
import { localDay } from "./session-heatmap.js";

const session = (id: string, date: Date) => ({ id, subjectId: "subject", createdAt: date.toISOString() }) as SessionSummary;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("session activity", () => {
  it.each([true, false])("renders all 90 local dates with accurate counts on mobile=%s", mobile => {
    vi.useFakeTimers();
    const now = new Date(2026, 11, 12, 12);
    vi.setSystemTime(now);
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: String(mobile) } } });
    const first = new Date(2026, 11, 12 - 89, 12);
    const recent = session("today", now);
    const html = renderToStaticMarkup(<SessionHeatmap sessions={[recent, recent, session("first", first), session("old", new Date(2026, 11, 12 - 90, 12))]} />);
    expect(html.match(/data-date="/g)).toHaveLength(90);
    expect(html).toContain("2 sessions created · Last 90 days");
    expect(html).toContain(`data-date="${localDay(first)}"`);
    expect(html).toContain(`data-date="${localDay(now)}" data-today="true"`);
    expect(html).toContain(": 1 session created");
    expect(html).toContain(": 0 sessions created");
    expect(html.match(/class="heatmap-month"/g)).toHaveLength(4);
  });

  it("keeps both month labels even when a partial first month shares a week with the next", () => {
    vi.useFakeTimers();
    // Last 90 days begins on March 31, Tuesday; April 1 shares its week.
    vi.setSystemTime(new Date(2026, 5, 28, 12));
    const html = renderToStaticMarkup(<SessionHeatmap sessions={[]} />);
    const march = new Date(2026, 2, 31).toLocaleDateString(undefined, { month: "short" });
    const april = new Date(2026, 3, 1).toLocaleDateString(undefined, { month: "short" });
    expect(html).toContain('class="heatmap-months" data-leading="true"');
    expect(html).toContain(`style="--month-weeks:0">${march}</span>`);
    expect(html).toContain(`style="--month-weeks:4">${april}</span>`);
  });

  it("offers Automatic first and retains the three fixed ranges", () => {
    const html = renderToStaticMarkup(<SessionHeatmapSettings />);
    expect(html).toContain('<option value="auto" selected="">Automatic</option>');
    for (const days of [30, 60, 90]) expect(html).toContain(`Last ${days} days</option>`);
    expect(html).not.toMatch(/Last 365 days/);
    expect(html.indexOf('value="auto"')).toBeLessThan(html.indexOf('value="30"'));
  });
});
