import { useState, type ReactNode } from "react";
import type { StoredGrade } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { currentAppLanguage, VOICE_STRINGS } from "../i18n.js";
import { UnitScheme } from "./SchemeMarkdown.js";
import { savedScore, structuredGradingNeedsReview } from "./mark-display.js";

function itemLabel(item: StoredGrade["items"][number]) {
  return `${item.id}${item.scope !== null ? ` · ${item.scope}` : ""} · ${item.awardedMarks}/${item.availableMarks}`;
}

function highlightedAnswer(text: string, items: StoredGrade["items"]) {
  const spans = items.flatMap(item => {
    const quote = item.answerQuote;
    if (!quote || !item.availableMarks) return [];
    const start = text.indexOf(quote);
    if (start < 0 || start !== text.lastIndexOf(quote)) return [];
    return [{ start, end: start + quote.length, item }];
  }).sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const span of spans) {
    // Conflicting anchors have no reliable single colour. Keep both reasons below.
    if (spans.some(other => other !== span && other.start < span.end && other.end > span.start)) continue;
    const { start, end, item } = span;
    const tone = !item.awardedMarks ? "zero" : item.awardedMarks === item.availableMarks ? "full" : "partial";
    parts.push(text.slice(cursor, start), <mark key={start} data-grade={tone}
      title={itemLabel(item) + " · " + item.reason}>{text.slice(start, end)}</mark>);
    cursor = end;
  }
  return [...parts, text.slice(cursor)];
}

export function GradedAnswer({ unit, grade, text, close }: {
  unit: GradableUnit; grade: StoredGrade; text: string; close(): void;
}) {
  const [scheme, setScheme] = useState(false);
  const language = currentAppLanguage();
  const ms = language === "ms";
  const t = VOICE_STRINGS[language];
  const label = ms ? "Skema pemarkahan" : "Marking scheme";
  const empty = ms ? "Skema belum tersedia atau perlu disemak." : "The scheme is unavailable or needs review.";
  return <div className="answer-composer">
    <div className="composer-row">
      <div key={String(scheme)} className="graded-answer" tabIndex={0} role="region" aria-label={scheme ? label : t.saved}>
        <strong>{scheme ? label : t.saved + " · " + savedScore(grade, language)}</strong>
        {scheme ? !structuredGradingNeedsReview(unit) && unit.rubric?.completeness === "complete" && unit.rubric.schemeText.trim()
          ? <UnitScheme unit={unit} empty={empty} /> : <p>{empty}</p>
          : <>
            <div className="graded-text">{highlightedAnswer(text, grade.items)}</div>
            {grade.items.map(item => <div className="graded-reason" key={item.id}>
              <strong>{itemLabel(item)}</strong> {item.reason}
            </div>)}
            <small>{ms ? "Padam markah dalam Pemarkahan untuk mengedit." : "Clear the grade in Grading to edit."}</small>
          </>}
      </div>
      <button type="button" className="composer-icon scheme-toggle" aria-label={label} aria-pressed={scheme}
        title={scheme ? t.saved : label} onClick={() => setScheme(value => !value)}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h6"/></svg>
      </button>
      <button type="button" className="composer-icon answer-close" title={t.close} aria-label={t.close} onClick={close}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
    </div>
  </div>;
}
