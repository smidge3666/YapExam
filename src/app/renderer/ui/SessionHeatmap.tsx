import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { SessionSummary } from "@shared/types.js";
import { isMobile } from "../mobile-lifecycle.js";
import { buildSessionCalendar, DEFAULT_HEATMAP, heatLevel, localDay, updateHeatmap, useHeatmap, type HeatmapRange } from "./session-heatmap.js";

const levelLabels = ["0", "1", "2", "3–4", "5+"];

export function SessionHeatmap({ sessions }: { sessions: readonly SessionSummary[] }) {
  const preferences = useHeatmap();
  const [, setTick] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const now = new Date();
  const today = localDay(now);
  const calendar = preferences.enabled ? buildSessionCalendar(sessions, now, preferences.days, preferences.mondayFirst) : null;
  useEffect(() => {
    const timer = window.setInterval(() => setTick(tick => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // The calendar runs oldest to newest. Start at the recent end on mobile
  // without moving the page or resetting a manual swipe on hover/timer renders.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (isMobile() && scroll) scroll.scrollLeft = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
  }, [preferences.enabled, preferences.days, preferences.mondayFirst, today, calendar?.total]);
  if (!calendar) return null;
  const monthLabels = new Map<number, string>();
  for (const cell of calendar.cells) {
    if (cell === calendar.cells[0] || cell.date.getDate() === 1) {
      if (!monthLabels.has(cell.week)) monthLabels.set(cell.week, cell.date.toLocaleDateString(undefined, { month: "short" }));
    }
  }
  const weekdays = preferences.mondayFirst ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return <section className="page-section session-heatmap" aria-label="Session activity" style={{ "--heatmap-color": preferences.color ?? "var(--accent)" } as CSSProperties}>
    <div className="section-head"><h2>Session activity</h2><span className="section-note">{calendar.total} session{calendar.total === 1 ? "" : "s"} created · Last {preferences.days} days</span></div>
    <div className="session-heatmap-scroll" ref={scrollRef}>
      <div className="session-heatmap-grid" style={{ "--heatmap-weeks": calendar.weeks } as CSSProperties}>
        {weekdays.map((day, index) => <span className="heatmap-weekday" key={day} style={{ gridRow: index + 2, gridColumn: 1 }}>{index % 2 === 0 ? day : ""}</span>)}
        {[...monthLabels].map(([week, label]) => <span key={week} className="heatmap-month" style={{ gridRow: 1, gridColumn: week + 2 }}>{label}</span>)}
        {calendar.cells.map(cell => {
          const label = cell.date.toLocaleDateString(undefined, { dateStyle: "full" }) + ": " + cell.count + (cell.count === 1 ? " session created" : " sessions created");
          return <span key={cell.key} className="heatmap-tile" data-level={heatLevel(cell.count)} data-date={cell.key} data-today={cell.key === today || undefined}
            style={{ gridRow: cell.weekday + 2, gridColumn: cell.week + 2 }} role="img" aria-label={label} title={label} onFocus={() => setHovered(cell.key)} onBlur={() => setHovered(null)} onMouseEnter={() => setHovered(cell.key)} onMouseLeave={() => setHovered(null)} tabIndex={cell.count > 0 || cell.key === today ? 0 : -1} />;
        })}
      </div>
    </div>
    <div className="heatmap-footer"><span className="heatmap-detail">{(() => { const cell = calendar.cells.find(cell => cell.key === hovered); return cell ? cell.date.toLocaleDateString(undefined, { dateStyle: "medium" }) + ": " + cell.count + (cell.count === 1 ? " session" : " sessions") : ""; })()}</span><div className="heatmap-legend" aria-label="Sessions per day">{levelLabels.map((label, level) => <span key={level}><i className="heatmap-tile" data-level={level} aria-hidden="true" />{label}</span>)}</div></div>
  </section>;
}

export function SessionHeatmapSettings() {
  const preferences = useHeatmap();
  return <div className="heatmap-settings">
    <h3>Session heatmap</h3>
    <label className="field"><span><input type="checkbox" checked={preferences.enabled} onChange={event => updateHeatmap({ ...preferences, enabled: event.target.checked })} /> Show session heatmap on Home</span></label>
    <label className="field">Calendar range<select value={preferences.days} onChange={event => updateHeatmap({ ...preferences, days: Number(event.target.value) as HeatmapRange })}>
      <option value={90}>Last 90 days</option><option value={180}>Last 180 days</option><option value={365}>Last 365 days</option>
    </select></label>
    <label className="field">First day of week<select value={preferences.mondayFirst ? "monday" : "sunday"} onChange={event => updateHeatmap({ ...preferences, mondayFirst: event.target.value === "monday" })}>
      <option value="monday">Monday</option><option value="sunday">Sunday</option>
    </select></label>
    <label className="field"><span><input type="checkbox" checked={preferences.color === null} onChange={event => updateHeatmap({ ...preferences, color: event.target.checked ? null : "#3fa66b" })} /> Follow theme accent</span></label>
    {preferences.color !== null && <label className="color-control">Heatmap color<input type="color" value={preferences.color} onChange={event => updateHeatmap({ ...preferences, color: event.target.value })} /><code>{preferences.color}</code></label>}
    <button type="button" className="secondary-button" onClick={() => updateHeatmap(DEFAULT_HEATMAP)}>Reset heatmap settings</button>
  </div>;
}
