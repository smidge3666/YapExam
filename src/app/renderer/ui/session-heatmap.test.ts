import { describe, expect, it } from "vitest";
import { buildSessionCalendar, createHeatmapStore, DEFAULT_HEATMAP, heatLevel, localDay, resolveHeatmap } from "./session-heatmap.js";

const now = new Date(2026, 11, 8, 12);
const session = (id: string, date: Date, subjectId = "s") => ({ id, subjectId, createdAt: date.toISOString() });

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
    for (const days of [30, 60, 90] as const) {
      for (const mondayFirst of [true, false]) {
        const calendar = buildSessionCalendar(rows, end, days, mondayFirst);
        expect(calendar.cells).toHaveLength(days);
        expect(calendar.total).toBe(1);
        expect(calendar.cells.at(-1)?.key).toBe(localDay(end));
        expect(calendar.cells.find(cell => cell.key === "2024-02-29")?.weekday).toBe(mondayFirst ? 3 : 4);
        expect(calendar.cells.at(-1)?.week).toBe(calendar.weeks - 1);
      }
    }
  });
  it("uses fixed count bands", () => {
    expect([0, 1, 2, 3, 4, 5, 100].map(heatLevel)).toEqual([0, 1, 2, 3, 3, 4, 4]);
  });
  it("validates preferences, persists and resets independently", () => {
    expect(resolveHeatmap({ enabled: "false", days: 4, color: "red", mondayFirst: 0 })).toEqual(DEFAULT_HEATMAP);
    expect(DEFAULT_HEATMAP.days).toBe(90);
    for (const days of [180, 365]) {
      expect(resolveHeatmap({ enabled: false, days, color: "#123456", mondayFirst: false }))
        .toEqual({ enabled: false, days: 90, color: "#123456", mondayFirst: false });
    }
    let stored = "";
    const store = createHeatmapStore(() => DEFAULT_HEATMAP, value => { stored = value; });
    const custom = { enabled: false, days: 60, color: "#123456", mondayFirst: false } as const;
    let changes = 0;
    const unsub = store.subscribe(() => changes++);
    store.update(custom);
    expect(store.getSnapshot()).toEqual(custom);
    expect(JSON.parse(stored)).toEqual(custom);
    expect(createHeatmapStore(() => JSON.parse(stored), () => {}).getSnapshot()).toEqual(custom);
    store.update(DEFAULT_HEATMAP);
    expect(changes).toBe(2);
    unsub();
    expect(store.getSnapshot()).toEqual(DEFAULT_HEATMAP);
  });
  it("includes exactly the chosen number of local days including today", () => {
    for (const days of [30, 60, 90] as const) {
      const inside = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1, 0, 1);
      const outside = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 23, 59);
      const calendar = buildSessionCalendar([session("inside", inside), session("outside", outside), session("today", now)], now, days, true);
      expect(calendar.total).toBe(2);
      expect(calendar.cells[0]?.key).toBe(localDay(inside));
      expect(calendar.cells.at(-1)?.key).toBe(localDay(now));
      expect(calendar.weeks).toBeLessThanOrEqual(14);
    }
  });
});
