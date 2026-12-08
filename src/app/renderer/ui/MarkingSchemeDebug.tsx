import type { GradableUnit } from "@shared/gradable-unit.js";
import { currentAppLanguage, VOICE_STRINGS } from "../i18n.js";
import { allocationLine } from "./mark-display.js";
import { SchemeMarkdown } from "./SchemeMarkdown.js";

export function MarkingSchemeDebug({ unit }: { unit: GradableUnit }) {
  const language = currentAppLanguage();
  const t = VOICE_STRINGS[language];
  const rubric = unit.rubric;
  return <details className="answer-debug">
    <summary>{t.debugTitle}</summary>
    <dl>
      <dt>{t.debugUnitId}</dt><dd>{unit.unitId}</dd>
      <dt>{t.debugSectionTag}</dt><dd>{unit.sectionTag}</dd>
      <dt>{t.debugQuestionMarks}</dt><dd>{unit.marks?.questionMaximum ?? "—"}</dd>
      <dt>{t.debugSchemeMaxMarks}</dt><dd>{unit.marks?.schemeMaximum ?? "—"}</dd>
      {unit.marks && <><dt>{t.debugMaximum}</dt><dd>{allocationLine(unit.marks, language)} · {unit.marks.source}</dd></>}
      {rubric && <><dt>{t.debugProvenance}</dt><dd>{rubric.completeness} · {rubric.fragments.map(f => `${f.pageKey}:${f.partIndex}`).join(", ") || "—"}</dd></>}
      {unit.driftFlags.length > 0 && <><dt>{t.debugDrift}</dt><dd>{unit.driftFlags.join(", ")}</dd></>}
    </dl>
    {rubric?.schemeText ? <SchemeMarkdown source={rubric.schemeText} /> : <p>{t.debugNoCriteria}</p>}
  </details>;
}
