import { ANTIGRAVITY_PROVIDER_ID, ROLES, type ModelRef, type Role, type RoleRouting, type RoleRoutingTable, type ThinkingLevel } from "@shared/types.js";

export type CommonAssignment = { kind: "empty" } | { kind: "mixed" } | { kind: "common"; model: ModelRef };

const sameModel = (left: ModelRef | null | undefined, right: ModelRef) =>
  left?.providerId === right.providerId && left.modelId === right.modelId;

export function commonAssignment(routing: RoleRoutingTable): CommonAssignment {
  const first = ROLES.map(role => routing[role]?.model).find(model => !!model);
  if (!first) return { kind: "empty" };
  return ROLES.every(role => sameModel(routing[role]?.model, first)) ? { kind: "common", model: first } : { kind: "mixed" };
}

/** Construct the entire update before writing anything. A failed role leaves the table untouched. */
export function assignModel(
  routing: RoleRoutingTable,
  roles: readonly Role[],
  model: ModelRef,
  available: (role: Role) => boolean,
  levels: readonly ThinkingLevel[],
  preferred?: ThinkingLevel,
): RoleRoutingTable | null {
  if (!roles.every(available) || !levels.length) return null;
  const next = { ...routing };
  const defaultsOnly = model.providerId === ANTIGRAVITY_PROVIDER_ID;
  for (const role of roles) {
    const previous = routing[role];
    const previousThinking = previous?.thinking;
    // Provider-specific custom JSON must not be transplanted to another model.
    const keepCustom = preferred === undefined && previousThinking?.kind === "custom" && sameModel(previous?.model, model);
    const level = preferred && levels.includes(preferred) ? preferred
      : previousThinking?.kind === "preset" && levels.includes(previousThinking.level) ? previousThinking.level
      : levels.includes("off") ? "off" : levels[0]!;
    const entry: RoleRouting = {
      model,
      thinking: keepCustom && !defaultsOnly ? previousThinking : { kind: "preset", level },
      temperature: defaultsOnly ? null : previous?.temperature ?? null,
      maxOutputTokens: defaultsOnly ? null : previous?.maxOutputTokens ?? null,
    };
    next[role] = entry;
  }
  return next;
}
