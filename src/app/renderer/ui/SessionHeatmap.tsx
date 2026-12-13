import { SettingsSelect } from "./SettingsSelect.js";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { SessionSummary } from "@shared/types.js";
import { buildSessionCalendar, DEFAULT_HEATMAP, heatLevel, localDay, updateHeatmap, useHeatmap, type HeatmapRange } from "./session-heatmap.js";

const levelLabels = ["0", "1", "2", "3–4", "5+"];
const ANNUAL_HEATMAP_MIN_WIDTH = 719;

export function SessionHeatmap({ sessions }: { sessions: readonly SessionSummary[] }) {
  const preferences = useHeatmap();
  const [, setTick] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [inspected, setInspected] = useState<string | null>(null);
  const [yearFits, setYearFits] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const now = new Date();
  const today = localDay(now);
  const days = preferences.days === "auto" ? (yearFits ? 365 : 90) : preferences.days;
  const calendar = preferences.enabled ? buildSessionCalendar(sessions, now, days, preferences.mondayFirst) : null;
  useEffect(() => {
    const timer = window.setInterval(() => setTick(tick => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!preferences.enabled || preferences.days !== "auto" || !element) {
      setYearFits(false);
      return;
    }
    const update = (width: number) => {
      const fits = width >= ANNUAL_HEATMAP_MIN_WIDTH;
      setYearFits(previous => previous === fits ? previous : fits);
    };
    const style = window.getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    update(bounds.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth));
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) update(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [preferences.enabled, preferences.days]);
  const firstDate = calendar?.cells[0]?.key;
  const lastDate = calendar?.cells[calendar.cells.length - 1]?.key;
  useEffect(() => {
    const inRange = (date: string | null) => date !== null && firstDate !== undefined && lastDate !== undefined && date >= firstDate && date <= lastDate;
    setHovered(value => inRange(value) ? value : null);
    setInspected(value => inRange(value) ? value : null);
  }, [firstDate, lastDate]);
  if (!calendar) return null;
  // A range can begin only a day or two before a new month. In that
  // case use the empty weekday-header column for the first month label.
  const monthLabels = calendar.cells.filter((cell, index) => index === 0 || cell.date.getDate() === 1);
  const firstMonthNeedsSpace = (monthLabels[1]?.week ?? Infinity) <= 1;
  const weekdays = preferences.mondayFirst ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return <section className="page-section session-heatmap" aria-label="Session activity" style={{ "--heatmap-color": preferences.color ?? "var(--accent)" } as CSSProperties}>
    <div className="section-head"><h2>Session activity</h2><span className="section-note">{calendar.total} session{calendar.total === 1 ? "" : "s"} created · Last {days} days</span></div>
    <div ref={scrollRef} className="session-heatmap-scroll">
      <div className="session-heatmap-grid" data-annual={days === 365 || undefined} style={{ "--heatmap-weeks": calendar.weeks } as CSSProperties}>
        {weekdays.map((day, index) => <span className="heatmap-weekday" key={day} style={{ gridRow: index + 2, gridColumn: 1 }}>{index % 2 === 0 ? day : ""}</span>)}
        {monthLabels.map((cell, index) => <span key={cell.key} className="heatmap-month" data-last-week={cell.week === calendar.weeks - 1 || undefined} style={{ gridRow: 1, gridColumn: index === 0 && firstMonthNeedsSpace ? 1 : cell.week + 2 }}>{cell.date.toLocaleDateString(undefined, { month: "short" })}</span>)}
        {calendar.cells.map(cell => {
          const label = cell.date.toLocaleDateString(undefined, { dateStyle: "full" }) + ": " + cell.count + (cell.count === 1 ? " session created" : " sessions created");
          return <span key={cell.key} className="heatmap-tile" data-level={heatLevel(cell.count)} data-date={cell.key} data-today={cell.key === today || undefined}
            style={{ gridRow: cell.weekday + 2, gridColumn: cell.week + 2 }} role="img" aria-label={label} title={label} onFocus={() => setHovered(cell.key)} onBlur={() => setHovered(null)} onMouseEnter={() => setHovered(cell.key)} onMouseLeave={() => setHovered(null)} onClick={() => setInspected(cell.key)} tabIndex={cell.count > 0 || cell.key === today ? 0 : -1} />;
        })}
      </div>
    </div>
    <div className="heatmap-footer"><span className="heatmap-detail">{(() => { const cell = calendar.cells.find(cell => cell.key === (hovered ?? inspected)); return cell ? cell.date.toLocaleDateString(undefined, { dateStyle: "medium" }) + ": " + cell.count + (cell.count === 1 ? " session" : " sessions") : ""; })()}</span><div className="heatmap-legend" aria-label="Sessions per day">{levelLabels.map((label, level) => <span key={level}><i className="heatmap-tile" data-level={level} aria-hidden="true" />{label}</span>)}</div></div>
  </section>;
}

export function SessionHeatmapSettings() {
  const preferences = useHeatmap();
  return <div className="heatmap-settings">
    <h3>Session heatmap</h3>
    <label className="field"><span><input type="checkbox" checked={preferences.enabled} onChange={event => updateHeatmap({ ...preferences, enabled: event.target.checked })} /> Show session heatmap on Home</span></label>
    <div className="field"><label htmlFor="heatmap-range-setting">Calendar range</label><SettingsSelect id="heatmap-range-setting" label="Calendar range" value={preferences.days} onValueChange={nextValue => updateHeatmap({ ...preferences, days: nextValue === "auto" ? "auto" : Number(nextValue) as 30 | 60 | 90 })}>
      <option value="auto">Automatic</option><option value={30}>Last 30 days</option><option value={60}>Last 60 days</option><option value={90}>Last 90 days</option>
    </SettingsSelect></div>
    <div className="field"><label htmlFor="heatmap-first-day-setting">First day of week</label><SettingsSelect id="heatmap-first-day-setting" label="First day of week" value={preferences.mondayFirst ? "monday" : "sunday"} onValueChange={nextValue => updateHeatmap({ ...preferences, mondayFirst: nextValue === "monday" })}>
      <option value="monday">Monday</option><option value="sunday">Sunday</option>
    </SettingsSelect></div>
    <label className="field"><span><input type="checkbox" checked={preferences.color === null} onChange={event => updateHeatmap({ ...preferences, color: event.target.checked ? null : "#3fa66b" })} /> Follow theme accent</span></label>
    {preferences.color !== null && <label className="color-control">Heatmap color<input type="color" value={preferences.color} onChange={event => updateHeatmap({ ...preferences, color: event.target.value })} /><code>{preferences.color}</code></label>}
    <button type="button" className="secondary-button" onClick={() => updateHeatmap(DEFAULT_HEATMAP)}>Reset heatmap settings</button>
  </div>;
}
