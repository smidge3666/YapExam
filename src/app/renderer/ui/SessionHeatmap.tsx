import { SettingsSelect } from "./SettingsSelect.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { SessionSummary } from "@shared/types.js";
import { buildSessionCalendar, DEFAULT_HEATMAP, heatLevel, localDay, updateHeatmap, useHeatmap } from "./session-heatmap.js";

const levelLabels = ["0", "1", "2", "3–4", "5+"];
const ANNUAL_HEATMAP_MIN_WIDTH = 719;
const monthFormatter = new Intl.DateTimeFormat(undefined, { month: "short" });
const fullDateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
const detailDateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function SessionHeatmap({ sessions }: { sessions: readonly SessionSummary[] }) {
  const preferences = useHeatmap();
  const [minute, setMinute] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [inspected, setInspected] = useState<string | null>(null);
  const [yearFits, setYearFits] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // New sessions can arrive before the next clock tick. Use a fresh cutoff when the data changes.
  const now = useMemo(() => new Date(), [minute, sessions, preferences.enabled]);
  const today = localDay(now);
  const days = preferences.days === "auto" ? (yearFits ? 365 : 90) : preferences.days;
  const calendar = useMemo(() => preferences.enabled ? buildSessionCalendar(sessions, now, days, preferences.mondayFirst) : null,
    [sessions, now, days, preferences.enabled, preferences.mondayFirst]);
  const monthLabels = useMemo(() => calendar?.cells
    .filter((cell, index) => index === 0 || cell.date.getDate() === 1)
    .map(cell => ({ ...cell, label: monthFormatter.format(cell.date) })) ?? [], [calendar]);
  const cellLabels = useMemo(() => calendar?.cells.map(cell => {
    const countLabel = cell.count === 1 ? "session created" : "sessions created";
    return `${fullDateFormatter.format(cell.date)}: ${cell.count} ${countLabel}`;
  }) ?? [], [calendar]);
  useEffect(() => {
    const timer = window.setInterval(() => setMinute(value => value + 1), 60_000);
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
  // Let a short first month borrow the empty space above the weekdays.
  const firstMonthNeedsSpace = (monthLabels[1]?.week ?? Infinity) <= 2;
  const detailCell = calendar.cells.find(cell => cell.key === (hovered ?? inspected));
  const detail = detailCell
    ? `${detailDateFormatter.format(detailCell.date)}: ${detailCell.count} ${detailCell.count === 1 ? "session" : "sessions"}`
    : "";
  const weekdays = preferences.mondayFirst ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return <section className="page-section session-heatmap" aria-label="Session activity" style={{ "--heatmap-color": preferences.color ?? "var(--heatmap-default-color, var(--accent))" } as CSSProperties}>
    <div className="section-head"><h2>Session activity</h2><span className="section-note">{calendar.total} session{calendar.total === 1 ? "" : "s"} created · Last {days} days</span></div>
    <div ref={scrollRef} className="session-heatmap-scroll">
      <div className="session-heatmap-grid" data-annual={days === 365 || undefined} style={{ "--heatmap-weeks": calendar.weeks } as CSSProperties}>
        {weekdays.map((day, index) => <span className="heatmap-weekday" key={day} style={{ gridRow: index + 2, gridColumn: 1 }}>{index % 2 === 0 ? day : ""}</span>)}
        <div className="heatmap-months" data-leading={firstMonthNeedsSpace || undefined}>
          {monthLabels.map((cell, index) => {
            const weeks = (monthLabels[index + 1]?.week ?? calendar.weeks) - cell.week;
            return <span key={cell.key} className="heatmap-month" style={{ "--month-weeks": weeks } as CSSProperties}>{cell.label}</span>;
          })}
        </div>
        {calendar.cells.map((cell, index) => {
          const label = cellLabels[index]!;
          return <span key={cell.key} className="heatmap-tile" data-level={heatLevel(cell.count)} data-date={cell.key} data-today={cell.key === today || undefined}
            style={{ gridRow: cell.weekday + 2, gridColumn: cell.week + 2 }} role="img" aria-label={label} title={label} onFocus={() => setHovered(cell.key)} onBlur={() => setHovered(null)} onMouseEnter={() => setHovered(cell.key)} onMouseLeave={() => setHovered(null)} onClick={() => setInspected(cell.key)} tabIndex={cell.count > 0 || cell.key === today ? 0 : -1} />;
        })}
      </div>
    </div>
    <div className="heatmap-footer"><span className="heatmap-detail">{detail}</span><div className="heatmap-legend" aria-label="Sessions per day">{levelLabels.map((label, level) => <span key={level}><i className="heatmap-tile" data-level={level} aria-hidden="true" />{label}</span>)}</div></div>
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
