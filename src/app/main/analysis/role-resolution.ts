/**
 * Role resolution: subject override, else global (decisions §7, contract §14).
 *
 *   effective(role, subject) =
 *     subject.settings.roleOverrides[role]  if set
 *     global roleRouting[role]              otherwise
 *     unassigned (model: null)              if neither is set
 *
 * This is pure configuration. It never picks a model, never invents a default and
 * never writes back into the global table. "Use global (default)" in the UI
 * **clears** the override key; it does not copy the global value into it, so a
 * later change to global routing still flows through.
 *
 * Resolved in main at task-invocation time, not cached in the renderer: the same
 * subject can be open while global routing changes.
 */

import type {
  Role,
  RoleRouting,
  RoleRoutingTable,
  SubjectSettings,
  ThinkingSetting,
} from "@shared/types.js";

export interface ResolvedRole {
  readonly role: Role;
  readonly routing: RoleRouting;
  /** Where the assignment came from — logged with each page, never guessed. */
  readonly origin: "subject" | "global" | "unassigned";
}

const UNASSIGNED: RoleRouting = Object.freeze({
  model: null,
  thinking: { kind: "preset", level: "off" } satisfies ThinkingSetting,
  temperature: null,
  maxOutputTokens: null,
});

/**
 * Resolve one role for one subject.
 *
 * A subject override with `model: null` is treated as "explicitly unassigned" and
 * does **not** silently fall back to global: the user cleared it for this subject
 * on purpose, and falling through would resurrect an assignment they removed.
 */
export function resolveRole(
  role: Role,
  global: RoleRoutingTable,
  overrides: SubjectSettings["roleOverrides"] | undefined,
): ResolvedRole {
  const override = overrides?.[role];
  if (override) {
    return {
      role,
      routing: override,
      origin: override.model === null ? "unassigned" : "subject",
    };
  }

  const globalEntry = global[role];
  if (globalEntry) {
    return {
      role,
      routing: globalEntry,
      origin: globalEntry.model === null ? "unassigned" : "global",
    };
  }

  return { role, routing: UNASSIGNED, origin: "unassigned" };
}

/**
 * Clear a subject override — the "Use global (default)" action.
 *
 * Returns a new map with the key removed, so the subject falls back to global.
 * Deliberately returns a fresh object and never mutates the input.
 */
export function clearOverride(
  overrides: SubjectSettings["roleOverrides"] | undefined,
  role: Role,
): SubjectSettings["roleOverrides"] {
  if (!overrides || !(role in overrides)) return overrides ?? {};
  const next = { ...overrides };
  delete next[role];
  return next;
}
