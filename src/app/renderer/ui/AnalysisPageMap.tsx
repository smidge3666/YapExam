import type { CSSProperties } from "react";
import type { PdfSlot, SessionSummary } from "@shared/types.js";
import { APP_STRINGS, PAGE_MAP_STRINGS, currentAppLanguage } from "../i18n.js";
import { overlayBadgeInk } from "./overlay-palette.js";
import { PAGE_MAP_STATES, usePageMapColors } from "./page-map-palette.js";
import { projectPageMap } from "./page-map-state.js";
import { isMobile } from "../mobile-lifecycle.js";
import type { SessionAnalysisView } from "./use-session-analysis.js";
import "./analysis-page-map.css";

export interface AnalysisPageMapProps {
  session: SessionSummary;
  analysis: SessionAnalysisView;
  pageCounts?: Partial<Record<PdfSlot, number>>;
  onNavigate?: (slot: PdfSlot, pageNumber: number) => void;
}

/** The estimate may follow a draft range, but its PDF count still describes the same file. */
function estimatedCounts(session: SessionSummary, estimate: SessionAnalysisView["estimate"]) {
  try {
    const key = JSON.parse(estimate?.key ?? "null");
    if (Array.isArray(key) && key[0] === session.subjectId && key[1] === session.id &&
      key[2] === (session.questionPdf?.sha256 ?? null) && key[3] === (session.schemePdf?.sha256 ?? null)) {
      return estimate?.value;
    }
  } catch { /* Invalid binding is not evidence of a page count. */ }
  return null;
}
function colorStyle(color: string): CSSProperties {
  return { "--page-map-fill": color, "--page-map-ink": overlayBadgeInk(color) } as CSSProperties;
}

export function AnalysisPageMap({ session, analysis, pageCounts, onNavigate }: AnalysisPageMapProps) {
  const { colors } = usePageMapColors();
  const mobile = isMobile();
  const language = currentAppLanguage();
  const t = PAGE_MAP_STRINGS[language];
  const labels = APP_STRINGS[language];
  const estimate = estimatedCounts(session, analysis.estimate);
  return <section className="analysis-page-map" aria-label={t.title} data-testid="analysis-page-map">
    <h3>{t.title}</h3>
    {(["question", "scheme"] as const).map(slot => {
      const pdf = slot === "question" ? session.questionPdf : session.schemePdf;
      if (!pdf) return null;
      const count = pageCounts?.[slot] || estimate?.[slot].pagesTotal || 0;
      const cells = projectPageMap(slot, count, session.pageRanges?.[slot] ?? null, analysis.state, analysis.progress, analysis.units);
      const label = labels[`session.slot.${slot}`];
      return <div key={slot} className="page-map-slot" aria-label={label}>
        <h4>{label}</h4>
        {cells.length ? <div className="page-map-grid">
          {cells.map(cell => {
            const name = t.page(label, cell.pageNumber, t.states[cell.status]);
            const props = { className: "page-map-cell", "data-status": cell.status,
              "data-page": cell.pageNumber, title: name, "aria-label": name, style: colorStyle(colors[cell.status]) };
            return onNavigate ? <button type="button" key={cell.pageNumber} {...props}
              onClick={() => onNavigate(slot, cell.pageNumber)}>{mobile && <span aria-hidden="true">{cell.pageNumber}</span>}</button>
              : <span key={cell.pageNumber} {...props} />;
          })}
        </div> : <p className="page-map-empty">{t.unavailable}</p>}
      </div>;
    })}
    <div className="page-map-legend" aria-label={t.legend}>
      {PAGE_MAP_STATES.map(status => <span key={status} className="page-map-legend-item">
        <span className="page-map-swatch" data-status={status} style={colorStyle(colors[status])} aria-hidden="true" />
        {t.states[status]}
      </span>)}
    </div>
  </section>;
}

export function PageMapColorSettings() {
  const { colors, change, reset } = usePageMapColors();
  const t = PAGE_MAP_STRINGS[currentAppLanguage()];
  return <section className="page-map-settings" data-testid="page-map-settings">
    <div className="section-head"><h2>{t.colors}</h2>
      <button type="button" className="secondary-button" onClick={reset}>{t.reset}</button>
    </div>
    {PAGE_MAP_STATES.map(status => <label key={status} className="page-map-setting-row">
      <span>{t.states[status]}</span>
      <input type="color" value={colors[status]} data-testid={`page-map-color-${status}`}
        onChange={event => change(status, event.target.value)} />
    </label>)}
  </section>;
}
