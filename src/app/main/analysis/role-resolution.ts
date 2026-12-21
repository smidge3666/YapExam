/**
 * Role resolution: subject override, else global (decisions §7, contract §14).
 *
 * The contract's rule, restated because the first implementation got it wrong:
 *
 *   effective(role).model = overrides[role]?.model ?? global[role].model ?? null
 *
 * and, crucially, **field by field for the rest**:
 *
 *   thinking / temperature / maxOutputTokens inside an override, when `null`,
 *   fall back to the *global* role entry — overriding a model must not silently
 *   drop the global thinking level.
 *
 * `model: null` never means "use the global model inside this override". In the
 * stored settings it means "the override is absent" (the store normalises it away,
 * contract §14), and in the resolution rule the `??` chain reads straight through
 * to global. There is no built-in default model anywhere.
 *
 * This module is pure: no file access, no logging, no model selection.
 */

import type {
  Role,
  RoleOverride,
  RoleRouting,
  RoleRoutingTable, PluginRoleRoutingTable,
  SubjectSettings,
  ThinkingSetting,
} from "@shared/types.js";

export interface ResolvedRole {
  readonly role: Role;
  readonly model: RoleRouting["model"];
  readonly thinking: ThinkingSetting;
  readonly temperature: number | null;
  readonly maxOutputTokens: number | null;
  /** Where the *model* came from — logged with each page, never guessed. */
  readonly origin: "subject" | "global" | "unassigned";
}

/** A role entry's non-model fields, all nullable so a field can fall through. */
type OverrideFields = {
  readonly thinking: ThinkingSetting | null;
  readonly temperature: number | null;
  readonly maxOutputTokens: number | null;
};

/**
 * Resolve one role for one subject.
 *
 * Non-model fields inherit **individually**: an override that sets only the model
 * keeps the global thinking level, temperature and output limit.
 */
export function resolveRole(
  role: Role,
  global: RoleRoutingTable,
  overrides: SubjectSettings["roleOverrides"] | undefined,
): ResolvedRole {
  return { role, ...resolveRoleEntry(global[role], overrides?.[role]) };
}

export function resolvePluginRole(role: string, global: PluginRoleRoutingTable | undefined,
  overrides?: SubjectSettings["pluginRoleOverrides"]) {
  return { role, ...resolveRoleEntry(global?.[role], overrides?.[role]) };
}

export function resolveRoleEntry(globalEntry: RoleRouting | undefined, override: RoleOverride | undefined) {

  // Contract §14's exact chain. `??` deliberately treats a null override model as
  // "fall through to global", which is what "Use global (default)" means.
  const model = override?.model ?? globalEntry?.model ?? null;

  const overrideFields = toOverrideFields(override);
  const globalFields = toOverrideFields(globalEntry);

  const origin: ResolvedRole["origin"] =
    override?.model != null ? "subject" : globalEntry?.model != null ? "global" : "unassigned";

  return {
    model,
    thinking: overrideFields.thinking ?? globalFields.thinking ?? DEFAULT_THINKING,
    temperature: overrideFields.temperature ?? globalFields.temperature ?? null,
    maxOutputTokens: overrideFields.maxOutputTokens ?? globalFields.maxOutputTokens ?? null,
    origin,
  };
}

/**
 * Reading a role entry's non-model fields defensively.
 *
 * Accepts both a global `RoleRouting` (all fields present) and a subject
 * `RoleOverride` (fields nullable, or absent entirely for `{ model: null }`), so
 * the same inheritance code serves both sides of the `??` chain.
 */
function toOverrideFields(entry: RoleRouting | RoleOverride | undefined): OverrideFields {
  if (!entry || !("thinking" in entry)) {
    // `{ model: null }` carries no fields at all: everything inherits.
    return { thinking: null, temperature: null, maxOutputTokens: null };
  }
  return {
    thinking: entry.thinking ?? null,
    temperature: entry.temperature ?? null,
    maxOutputTokens: entry.maxOutputTokens ?? null,
  };
}

/**
 * The last resort for a thinking setting when neither source supplies one.
 *
 * This is **not** a model default — it is the "no reasoning requested" setting, and
 * it is only reachable when both the override and the global entry are silent.
 */
const DEFAULT_THINKING: ThinkingSetting = Object.freeze({
  kind: "preset",
  level: "off",
} as const);

/**
 * Clear a subject override — the "Use global (default)" action.
 *
 * Returns a new map with the key removed. The renderer may send `{ model: null }`
 * as the wire form of this action (contract §14); `normaliseOverrideInput` converts
 * it before it reaches storage, so the store never holds two representations of
 * "use global".
 */
export function clearOverride(
  overrides: SubjectSettings["roleOverrides"] | undefined,
  role: Role,
): SubjectSettings["roleOverrides"] {
  if (!overrides || !(role in overrides)) return overrides ?? {};
  const next: SubjectSettings["roleOverrides"] = { ...overrides };
  delete next[role];
  return next;
}

/**
 * Normalise one role's override for storage (contract §14: "a `model: null` entry
 * normalised to 'override absent'").
 *
 * Returns `undefined` when the override should be removed. Applied by the store, so
 * a subject file never contains `{ model: null }`.
 */
export function normaliseOverrideInput(value: unknown): RoleOverride | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entry = value as Record<string, unknown>;

  const model = entry["model"];
  if (model === null || model === undefined) return undefined; // "use global"

  if (typeof model !== "object" || Array.isArray(model)) return undefined;
  const ref = model as Record<string, unknown>;
  if (typeof ref["providerId"] !== "string" || typeof ref["modelId"] !== "string") {
    return undefined;
  }

  const thinking = entry["thinking"];
  return {
    model: { providerId: ref["providerId"], modelId: ref["modelId"] },
    thinking:
      thinking && typeof thinking === "object" && !Array.isArray(thinking)
        ? (thinking as ThinkingSetting)
        : null,
    temperature: typeof entry["temperature"] === "number" ? entry["temperature"] : null,
    maxOutputTokens:
      typeof entry["maxOutputTokens"] === "number" ? entry["maxOutputTokens"] : null,
  };
}
