import type { PaperType } from "@shared/types.js";
import { currentAppLanguage } from "../i18n.js";

export function PaperTypePicker({ value, onChange, disabled }: { value: PaperType; onChange: (type: PaperType) => void; disabled?: boolean }) {
  const ms = currentAppLanguage() === "ms";
  return <label className="field">{ms ? "Jenis kertas" : "Paper type"}
    <select value={value} disabled={disabled} onChange={event => onChange(event.target.value as PaperType)}>
      <option value="auto">Auto</option>
      <option value="objective">{ms ? "Objektif (MCQ)" : "Objective (MCQ)"}</option>
      <option value="subjective">{ms ? "Subjektif" : "Subjective"}</option>
    </select>
  </label>;
}
