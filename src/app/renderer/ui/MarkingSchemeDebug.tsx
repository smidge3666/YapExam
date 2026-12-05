import type { ReactNode } from "react";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { currentAppLanguage, VOICE_STRINGS } from "../i18n.js";

/** Only literal, balanced b/u tags can create React elements. Other text is never interpreted as HTML. */
function criterionText(text: string): ReactNode {
  type Tag = "b" | "u";
  const root: ReactNode[] = [];
  const stack: { tag: Tag; key: number; children: ReactNode[] }[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/<(\/?)([bu])>/g)) {
    const index = match.index;
    const frame = stack.at(-1);
    (frame?.children ?? root).push(text.slice(cursor, index));
    const tag = match[2] as Tag;
    if (!match[1]) {
      if (stack.some(parent => parent.tag === tag)) return text; // At most one active span of each kind.
      stack.push({ tag, key: index, children: [] });
    } else {
      if (frame?.tag !== tag) return text;
      stack.pop();
      (stack.at(-1)?.children ?? root).push(<TagElement key={frame.key} tag={tag}>{frame.children}</TagElement>);
    }
    cursor = index + match[0].length;
  }
  if (stack.length) return text;
  return [...root, text.slice(cursor)];
}

function TagElement({ tag: Tag, children }: { tag: "b" | "u"; children: ReactNode }) {
  return <Tag>{children}</Tag>;
}

export function MarkingSchemeDebug({ unit }: { unit: GradableUnit }) {
  const t = VOICE_STRINGS[currentAppLanguage()];
  const hasCriteria = !unit.driftFlags.includes("question_only") && (unit.criteria.length > 0 || !!unit.markGroups?.length);
  return <details className="answer-debug">
    <summary>{t.debugTitle}</summary>
    <dl>
      <dt>{t.debugUnitId}</dt><dd>{unit.unitId}</dd>
      <dt>{t.debugSectionTag}</dt><dd>{unit.sectionTag}</dd>
      <dt>{t.debugQuestionMarks}</dt><dd>{unit.questionMarks ?? "—"}</dd>
      <dt>{t.debugSchemeMaxMarks}</dt><dd>{unit.schemeMaxMarks ?? "—"}</dd>
      <dt>{t.debugScoringRule}</dt><dd>{unit.scoringRule}</dd>
      {unit.selectionInstruction && <><dt>{t.debugSelection}</dt><dd>{unit.selectionInstruction}</dd></>}
      {unit.driftFlags.length > 0 && <><dt>{t.debugDrift}</dt><dd>{unit.driftFlags.join(", ")}</dd></>}
    </dl>
    {hasCriteria ? <><strong>{t.debugCriteria}</strong><ol>{unit.criteria.map(({ id, text, marks }, index) =>
      <li key={`${index}:${id}`}><code>{id}</code> · {t.debugCriterionMarks(marks)}<div className="criterion-text">{criterionText(text)}</div></li>
    )}{unit.markGroups?.map((group, index) => <li key={`group:${index}`}><code>{group.id}</code> · {group.kind} · {group.marks ?? "—"} {group.instruction}
      <ul>{group.rows.map(row => <li key={row.id}><code>{row.id}</code> · {row.marks ?? "—"} · {criterionText(row.text)}</li>)}</ul></li>)}</ol></> : <p>{t.debugNoCriteria}</p>}
  </details>;
}
