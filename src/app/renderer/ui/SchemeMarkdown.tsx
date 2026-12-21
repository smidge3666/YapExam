import type { ReactNode } from "react";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { currentAppLanguage, GRADING_STRINGS } from "../i18n.js";

/** Keep the verbatim table for source verification, but reveal just this question. */
export function UnitScheme({ unit, empty }: { unit: GradableUnit; empty: string }) {
  const text = unit.rubric?.schemeText;
  if (!unit.choice || unit.manualScheme || unit.manualQuestion)
    return text ? <SchemeMarkdown source={text} /> : <p>{empty}</p>;
  const label = unit.printedUnitId?.trim().replace(/[.:)]$/, "");
  if (unit.choice.key) return <p>{label && label + ". "}<strong>{unit.choice.key.id}</strong></p>;
  const rows = text?.split(/\r?\n/).filter(line => {
    const row = line.trim().match(/^(\d+)[.:)]?\s+([A-E](?:\s*\/\s*[A-E])+)$/);
    return row && row[1] === label;
  });
  return <p>{rows?.length === 1 && rows[0] + " · "}{GRADING_STRINGS[currentAppLanguage()].needsReview}</p>;
}

/** Deliberately bounded Markdown subset. All source strings are React text nodes. */
function inline(source: string, depth = 0): ReactNode {
  if (depth >= 8) return source;
  const result: ReactNode[] = [];
  const pattern = /\*\*([^\n]+?)\*\*|<u>([^\n]+?)<\/u>|\*([^*\n]+?)\*|`([^`\n]+?)`/g;
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    result.push(source.slice(cursor, match.index));
    const key = match.index;
    if (match[1] !== undefined) result.push(<strong key={key}>{inline(match[1], depth + 1)}</strong>);
    else if (match[2] !== undefined) result.push(<u key={key}>{inline(match[2], depth + 1)}</u>);
    else if (match[3] !== undefined) result.push(<em key={key}>{inline(match[3], depth + 1)}</em>);
    else result.push(<code key={key}>{match[4]}</code>);
    cursor = match.index + match[0].length;
  }
  result.push(source.slice(cursor));
  return result;
}
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
export function SchemeMarkdown({ source }: { source: string }) {
  const lines = source.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const start = i;
    const line = lines[i]!;
    if (line.includes("|") && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1] ?? "")) {
      const header = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) rows.push(cells(lines[i++]!));
      blocks.push(<table key={start}><thead><tr>{header.map((cell, j) => <th key={j}>{inline(cell)}</th>)}</tr></thead><tbody>{rows.map((row, j) => <tr key={j}>{row.map((cell, k) => <td key={k}>{inline(cell)}</td>)}</tr>)}</tbody></table>);
    } else if (/^\s*[-+*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const pattern = ordered ? /^\s*\d+\.\s+/ : /^\s*[-+*]\s+/;
      const items: ReactNode[] = [];
      while (i < lines.length && pattern.test(lines[i]!)) items.push(<li key={i}>{inline(lines[i++]!.replace(pattern, ""))}</li>);
      blocks.push(ordered ? <ol key={start}>{items}</ol> : <ul key={start}>{items}</ul>);
    } else {
      blocks.push(<div className="scheme-markdown-line" key={i++}>{inline(line) || "\u00a0"}</div>);
    }
  }
  return <div className="scheme-markdown">{blocks}</div>;
}
