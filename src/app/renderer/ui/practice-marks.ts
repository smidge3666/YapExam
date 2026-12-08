import type { GradableUnit } from "@shared/gradable-unit.js";

/** Only the resolved v3 projection supplies a display maximum. */
export function practiceMaximum(unit: GradableUnit): number | null {
  return unit.marks?.status === "resolved" ? unit.marks.maximum : null;
}
