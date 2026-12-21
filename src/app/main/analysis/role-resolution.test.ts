import { describe, expect, it } from "vitest";
import type { RoleOverride, RoleRouting, RoleRoutingTable, ThinkingSetting } from "@shared/types.js";
import { clearOverride, normaliseOverrideInput, resolveRole, resolvePluginRole } from "./role-resolution.js";

const high: ThinkingSetting = { kind: "preset", level: "high" };
const low: ThinkingSetting = { kind: "preset", level: "low" };

function globalEntry(modelId: string | null, thinking: ThinkingSetting | null = high): RoleRouting {
  return {
    model: modelId ? { providerId: "p1", modelId } : null,
    thinking: thinking as ThinkingSetting,
    temperature: 0.7,
    maxOutputTokens: 4096,
  };
}

describe("resolveRole — role resolution order", () => {
  it("uses the subject model when the override sets one", () => {
    const global: RoleRoutingTable = { vision: globalEntry("global-model") };
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "subject-model" }, thinking: null, temperature: null, maxOutputTokens: null } satisfies RoleOverride,
    };
    const r = resolveRole("vision", global, overrides);
    expect(r.model?.modelId).toBe("subject-model");
    expect(r.origin).toBe("subject");
  });

  it("falls back to global when there is no override", () => {
    const global: RoleRoutingTable = { vision: globalEntry("global-model") };
    const r = resolveRole("vision", global, {});
    expect(r.model?.modelId).toBe("global-model");
    expect(r.origin).toBe("global");
  });

  it("returns unassigned when neither side sets a model — no built-in default", () => {
    const r = resolveRole("vision", {}, {});
    expect(r.model).toBeNull();
    expect(r.origin).toBe("unassigned");
  });

  // --- the finding: field-by-field inheritance -----------------------------

  it("overriding only the model KEEPS the global thinking level", () => {
    const global: RoleRoutingTable = { vision: globalEntry("global-model", high) };
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "subject-model" }, thinking: null, temperature: null, maxOutputTokens: null } satisfies RoleOverride,
    };
    const r = resolveRole("vision", global, overrides);
    expect(r.model?.modelId).toBe("subject-model");
    // The bug was returning `off` here; the contract requires inheritance.
    expect(r.thinking).toEqual(high);
  });

  it("inherits temperature and output limit individually too", () => {
    const global: RoleRoutingTable = { vision: globalEntry("global-model", high) };
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "subject-model" }, thinking: null, temperature: null, maxOutputTokens: null } satisfies RoleOverride,
    };
    const r = resolveRole("vision", global, overrides);
    expect(r.temperature).toBe(0.7);
    expect(r.maxOutputTokens).toBe(4096);
  });

  it("an explicit field in the override WINS over global", () => {
    const global: RoleRoutingTable = { vision: globalEntry("global-model", high) };
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "subject-model" }, thinking: low, temperature: 0.1, maxOutputTokens: 512 } satisfies RoleOverride,
    };
    const r = resolveRole("vision", global, overrides);
    expect(r.thinking).toEqual(low);
    expect(r.temperature).toBe(0.1);
    expect(r.maxOutputTokens).toBe(512);
  });

  it("mixed null and explicit fields inherit per field", () => {
    const global: RoleRoutingTable = { vision: globalEntry("global-model", high) };
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "subject-model" }, thinking: low, temperature: null, maxOutputTokens: null } satisfies RoleOverride,
    };
    const r = resolveRole("vision", global, overrides);
    expect(r.thinking).toEqual(low); // explicit
    expect(r.temperature).toBe(0.7); // inherited
    expect(r.maxOutputTokens).toBe(4096); // inherited
  });

  it("a legacy `{ model: null }` entry reads through to global", () => {
    // A stored file written by the buggy version may still hold this shape.
    const global: RoleRoutingTable = { vision: globalEntry("global-model") };
    const overrides = { vision: { model: null } as RoleOverride };
    const r = resolveRole("vision", global, overrides);
    expect(r.model?.modelId).toBe("global-model");
    expect(r.origin).toBe("global");
  });

  it("resolves roles independently", () => {
    const global: RoleRoutingTable = { vision: globalEntry("g-vision"), grader: globalEntry("g-grader") };
    expect(resolveRole("vision", global, {}).model?.modelId).toBe("g-vision");
    expect(resolveRole("grader", global, {}).model?.modelId).toBe("g-grader");
  });
});

describe("clearOverride — 'Use global (default)'", () => {
  it("removes the key so the global model flows through again", () => {
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "s" }, thinking: null, temperature: null, maxOutputTokens: null } satisfies RoleOverride,
    };
    expect("vision" in clearOverride(overrides, "vision")).toBe(false);
  });

  it("does not mutate the input", () => {
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "s" }, thinking: null, temperature: null, maxOutputTokens: null } satisfies RoleOverride,
    };
    clearOverride(overrides, "vision");
    expect("vision" in overrides).toBe(true);
  });

  it("a LATER global change flows through after clearing", () => {
    const overrides = {
      vision: { model: { providerId: "p1", modelId: "s" }, thinking: null, temperature: null, maxOutputTokens: null } satisfies RoleOverride,
    };
    const cleared = clearOverride(overrides, "vision");
    const before = resolveRole("vision", { vision: globalEntry("global-1") }, cleared);
    const after = resolveRole("vision", { vision: globalEntry("global-2") }, cleared);
    expect(before.model?.modelId).toBe("global-1");
    expect(after.model?.modelId).toBe("global-2");
  });

  it("handles undefined overrides", () => {
    expect(clearOverride(undefined, "vision")).toEqual({});
  });
});

describe("normaliseOverrideInput — the store never keeps two 'use global' forms", () => {
  it("model: null normalises to absent, not to a stored null", () => {
    expect(normaliseOverrideInput({ model: null })).toBeUndefined();
  });

  it("absent model normalises to absent", () => {
    expect(normaliseOverrideInput({})).toBeUndefined();
  });

  it("a real model normalises with nullable fields", () => {
    const out = normaliseOverrideInput({ model: { providerId: "p", modelId: "m" } });
    expect(out).toEqual({
      model: { providerId: "p", modelId: "m" },
      thinking: null,
      temperature: null,
      maxOutputTokens: null,
    });
  });

  it("absent thinking becomes null (inherit), never an 'off' preset", () => {
    const out = normaliseOverrideInput({ model: { providerId: "p", modelId: "m" } });
    expect(out && "thinking" in out ? out.thinking : "x").toBeNull();
  });

  it("drops a malformed model ref", () => {
    expect(normaliseOverrideInput({ model: { providerId: "p" } })).toBeUndefined();
    expect(normaliseOverrideInput({ model: "nope" })).toBeUndefined();
    expect(normaliseOverrideInput("nope")).toBeUndefined();
  });

  it("keeps an explicit thinking setting", () => {
    const out = normaliseOverrideInput({
      model: { providerId: "p", modelId: "m" },
      thinking: { kind: "preset", level: "high" },
      temperature: 0.2,
    });
    expect(out && "thinking" in out ? out.thinking : null).toEqual({
      kind: "preset",
      level: "high",
    });
    expect(out && "temperature" in out ? out.temperature : null).toBe(0.2);
  });
});

it("inherits each field only from the matching qualified plugin role", () => {
  const key = "plugin:tools:vision";
  expect(resolvePluginRole(key, { vision: globalEntry("core") }).origin).toBe("unassigned");
  expect(resolvePluginRole(key, { [key]: globalEntry("global") }, {
    [key]: { model: { providerId: "p2", modelId: "local" }, thinking: null, temperature: 0, maxOutputTokens: null },
  })).toEqual({ role: key, origin: "subject", model: { providerId: "p2", modelId: "local" },
    thinking: high, temperature: 0, maxOutputTokens: 4096 });
});
