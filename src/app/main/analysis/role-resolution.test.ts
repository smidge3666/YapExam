import { describe, expect, it } from "vitest";
import type { RoleRouting, RoleRoutingTable, ThinkingSetting } from "@shared/types.js";
import { clearOverride, resolveRole } from "./role-resolution.js";

const preset: ThinkingSetting = { kind: "preset", level: "high" };

function routing(modelId: string | null): RoleRouting {
  return { model: modelId ? { providerId: "p1", modelId } : null, thinking: preset, temperature: null, maxOutputTokens: null };
}

describe("resolveRole — subject override, else global (decisions §7)", () => {
  it("uses the subject override when set", () => {
    const global: RoleRoutingTable = { vision: routing("global-model") };
    const overrides = { vision: routing("subject-model") };
    const resolved = resolveRole("vision", global, overrides);
    expect(resolved.routing.model?.modelId).toBe("subject-model");
    expect(resolved.origin).toBe("subject");
  });

  it("falls back to global when no override exists", () => {
    const global: RoleRoutingTable = { vision: routing("global-model") };
    const resolved = resolveRole("vision", global, {});
    expect(resolved.routing.model?.modelId).toBe("global-model");
    expect(resolved.origin).toBe("global");
  });

  it("falls back to global when overrides is undefined", () => {
    const global: RoleRoutingTable = { vision: routing("global-model") };
    expect(resolveRole("vision", global, undefined).origin).toBe("global");
  });

  it("reports unassigned when neither is set — never a default model", () => {
    const resolved = resolveRole("vision", {}, {});
    expect(resolved.routing.model).toBeNull();
    expect(resolved.origin).toBe("unassigned");
  });

  it("an explicit subject null does not silently resurrect the global assignment", () => {
    const global: RoleRoutingTable = { vision: routing("global-model") };
    const overrides = { vision: routing(null) };
    const resolved = resolveRole("vision", global, overrides);
    expect(resolved.routing.model).toBeNull();
    expect(resolved.origin).toBe("unassigned");
  });

  it("a global null model reports unassigned, not global", () => {
    const global: RoleRoutingTable = { vision: routing(null) };
    expect(resolveRole("vision", global, {}).origin).toBe("unassigned");
  });

  it("resolves roles independently", () => {
    const global: RoleRoutingTable = { vision: routing("g-vision"), grader: routing("g-grader") };
    expect(resolveRole("vision", global, {}).routing.model?.modelId).toBe("g-vision");
    expect(resolveRole("grader", global, {}).routing.model?.modelId).toBe("g-grader");
  });
});

describe("clearOverride — 'Use global (default)' clears, never copies", () => {
  it("removes the key so global flows through again", () => {
    const overrides = { vision: routing("subject-model"), grader: routing("g") };
    const cleared = clearOverride(overrides, "vision");
    expect("vision" in cleared).toBe(false);
    expect("grader" in cleared).toBe(true);
  });

  it("does not mutate the input", () => {
    const overrides = { vision: routing("subject-model") };
    clearOverride(overrides, "vision");
    expect("vision" in overrides).toBe(true);
  });

  it("is a no-op when the key is absent", () => {
    const overrides = { grader: routing("g") };
    const cleared = clearOverride(overrides, "vision");
    expect("vision" in cleared).toBe(false);
    expect("grader" in cleared).toBe(true);
  });

  it("handles undefined overrides", () => {
    expect(clearOverride(undefined, "vision")).toEqual({});
  });

  it("after clearing, resolution returns the global assignment", () => {
    const global: RoleRoutingTable = { vision: routing("global-model") };
    const overrides = { vision: routing("subject-model") };
    const cleared = clearOverride(overrides, "vision");
    const resolved = resolveRole("vision", global, cleared);
    expect(resolved.routing.model?.modelId).toBe("global-model");
    expect(resolved.origin).toBe("global");
  });
});
