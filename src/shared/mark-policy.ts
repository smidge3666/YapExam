/** Optional YAML scalars. A cleared default is equivalent to an omitted one. */
export type MarkPolicy = {
  requireMaximumMarks?: boolean;
  defaultMarks?: number;
  defaultMcqMarks?: number;
};

export function markSetting(name: unknown, value: unknown): MarkPolicy | null {
  if (name === "requireMaximumMarks" && typeof value === "boolean") return { requireMaximumMarks: value };
  if (name === "defaultMarks" || name === "defaultMcqMarks") {
    if (value === null) return {};
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 1000)
      return { [name]: value };
  }
  return null;
}
