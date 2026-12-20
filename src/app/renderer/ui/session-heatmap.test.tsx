import { describe, expect, it, afterEach, vi } from "vitest";
import { buildSessionCalendar, createHeatmapStore, DEFAULT_HEATMAP, heatLevel, localDay, resolveHeatmap } from "./session-heatmap.js";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionSummary } from "@shared/types.js";
import { SessionHeatmap, SessionHeatmapSettings } from "./SessionHeatmap.js";

const now = new Date(2026, 11, 8, 12);
const session = (id: string, date: Date, subjectId = "s") => ({ id, subjectId, createdAt: date.toISOString() });
const daysAgo = (days: number, hour = 12, minute = 0) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, hour, minute);

describe("session activity", () => {
  it("counts surviving sessions once per creation day, and removes deleted sessions", () => {
    const first = session("a", new Date(2026, 11, 7, 23, 59));
    const second = session("b", new Date(2026, 11, 7, 0, 1));
    const third = session("a", new Date(2026, 11, 8, 0, 1), "other");
    const rows = [first, second, third, first];
    const calendar = buildSessionCalendar(rows, now, 90, true);
    expect(calendar.total).toBe(3);
    expect(calendar.cells.find(cell => cell.key === "2026-12-07")?.count).toBe(2);
    expect(buildSessionCalendar([second, third], now, 90, true).total).toBe(2);
    expect(buildSessionCalendar([second], now, 90, true).total).toBe(1);
    expect(buildSessionCalendar([], now, 90, true).total).toBe(0);
  });
  it("handles local midnight, leap days, range and weekday alignment", () => {
    const leap = new Date(2024, 1, 29, 23, 59);
    const end = new Date(2024, 2, 1, 12);
    const rows = [session("leap", leap), session("old", new Date(2023, 0, 1)), session("future", new Date(2024, 2, 1, 13)), { id: "bad", subjectId: "s", createdAt: "invalid" }];
    for (const days of [30, 60, 90, 365] as const) {
      for (const mondayFirst of [true, false]) {
        const calendar = buildSessionCalendar(rows, end, days, mondayFirst);
        expect(calendar.cells).toHaveLength(days);
        expect(calendar.total).toBe(1);
        expect(calendar.cells.at(-1)?.key).toBe(localDay(end));
        expect(calendar.cells.find(cell => cell.key === "2024-02-29")?.weekday).toBe(mondayFirst ? 3 : 4);
        expect(calendar.cells.at(-1)?.week).toBe(calendar.weeks - 1);
        if (days === 365) expect(calendar.weeks).toBe(53);
      }
    }
  });
  it("keeps the same overlapping 90 local dates in the annual calendar and excludes both range boundaries", () => {
    const rows = [
      session("89", daysAgo(89, 23, 59)),
      session("90", daysAgo(90, 23, 59)),
      session("364", daysAgo(364, 23, 59)),
      session("365", daysAgo(365, 23, 59)),
      session("today", now),
      session("duplicate", daysAgo(89), "s"),
      session("duplicate", daysAgo(89), "s"),
      session("duplicate", daysAgo(89), "other"),
    ];
    for (const mondayFirst of [true, false]) {
      const recent = buildSessionCalendar(rows, now, 90, mondayFirst);
      const annual = buildSessionCalendar(rows, now, 365, mondayFirst);
      expect(recent.total).toBe(4);
      expect(annual.total).toBe(6);
      expect(annual.weeks).toBe(53);
      expect(annual.cells.slice(-90).map(({ key, count }) => ({ key, count })))
        .toEqual(recent.cells.map(({ key, count }) => ({ key, count })));
      expect(recent.cells[0]?.key).toBe(localDay(daysAgo(89)));
      expect(recent.cells.find(cell => cell.key === localDay(daysAgo(89)))?.count).toBe(3);
      expect(recent.cells.find(cell => cell.key === localDay(daysAgo(90)))).toBeUndefined();
      expect(annual.cells.find(cell => cell.key === localDay(daysAgo(90)))?.count).toBe(1);
      expect(annual.cells.find(cell => cell.key === localDay(daysAgo(364)))?.count).toBe(1);
      expect(annual.cells.find(cell => cell.key === localDay(daysAgo(365)))).toBeUndefined();
      expect(recent.cells.at(-1)?.key).toBe(localDay(now));
    }
  });
  it("uses local calendar dates across midnight and excludes future timestamps", () => {
    const midnight = new Date(2024, 2, 1, 0, 1);
    const rows = [
      session("leap-eve", new Date(2024, 1, 29, 23, 59)),
      session("today", new Date(2024, 2, 1, 0, 0)),
      session("future", new Date(2024, 2, 1, 0, 2)),
    ];
    const calendar = buildSessionCalendar(rows, midnight, 365, true);
    expect(calendar.total).toBe(2);
    expect(calendar.cells.find(cell => cell.key === "2024-02-29")?.count).toBe(1);
    expect(calendar.cells.at(-1)?.key).toBe("2024-03-01");
    expect(calendar.cells.at(-1)?.count).toBe(1);
  });
  it("uses fixed count bands", () => {
    expect([0, 1, 2, 3, 4, 5, 100].map(heatLevel)).toEqual([0, 1, 2, 3, 3, 4, 4]);
  });
  it("validates preferences, persists and resets independently", () => {
    expect(resolveHeatmap({ enabled: "false", days: 4, color: "red", mondayFirst: 0 })).toEqual(DEFAULT_HEATMAP);
    expect(DEFAULT_HEATMAP.days).toBe("auto");
    expect(resolveHeatmap({ enabled: false, days: 90, color: "#123456", mondayFirst: false }))
      .toEqual({ enabled: false, days: 90, color: "#123456", mondayFirst: false });
    for (const days of [180, 365]) {
      expect(resolveHeatmap({ enabled: false, days, color: "#123456", mondayFirst: false }))
        .toEqual({ enabled: false, days: "auto", color: "#123456", mondayFirst: false });
    }
    expect(resolveHeatmap({ days: "auto" })).toEqual(DEFAULT_HEATMAP);
    let stored = "";
    const store = createHeatmapStore(() => DEFAULT_HEATMAP, value => { stored = value; });
    let changes = 0;
    const unsub = store.subscribe(() => changes++);
    for (const days of ["auto", 30, 60, 90] as const) {
      const custom = { enabled: false, days, color: "#123456", mondayFirst: false };
      store.update(custom);
      expect(store.getSnapshot()).toEqual(custom);
      expect(JSON.parse(stored)).toEqual(custom);
      expect(createHeatmapStore(() => JSON.parse(stored), () => {}).getSnapshot()).toEqual(custom);
    }
    store.update(DEFAULT_HEATMAP);
    expect(changes).toBe(5);
    unsub();
    expect(store.getSnapshot()).toEqual(DEFAULT_HEATMAP);
  });
  it("includes exactly the chosen number of local days including today", () => {
    for (const days of [30, 60, 90, 365] as const) {
      const inside = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1, 0, 1);
      const outside = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 23, 59);
      const calendar = buildSessionCalendar([session("inside", inside), session("outside", outside), session("today", now)], now, days, true);
      expect(calendar.total).toBe(2);
      expect(calendar.cells[0]?.key).toBe(localDay(inside));
      expect(calendar.cells.at(-1)?.key).toBe(localDay(now));
      if (days === 365) expect(calendar.weeks).toBe(53);
      else expect(calendar.weeks).toBeLessThanOrEqual(14);
    }
  });
});

describe("session heatmap rendering", () => {
  const session = (id: string, date: Date) => ({ id, subjectId: "subject", createdAt: date.toISOString() }) as SessionSummary;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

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
