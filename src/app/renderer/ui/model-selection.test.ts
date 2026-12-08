import { describe, expect, it } from "vitest";
import { ROLES, type RoleRouting, type RoleRoutingTable } from "@shared/types.js";
import { assignModel, commonAssignment } from "./model-selection.js";

const model = { providerId: "fixture", modelId: "image:capable" };
const oldModel = { providerId: "fixture", modelId: "old" };
const entry = (level: "off" | "high" | "low"): RoleRouting => ({ model: oldModel, thinking: { kind: "preset", level }, temperature: 0.5, maxOutputTokens: 100 });

describe("shared model assignment", () => {
  it("distinguishes empty, partially assigned, mixed, and common by exact references", () => {
    expect(commonAssignment({})).toEqual({ kind: "empty" });
    expect(commonAssignment({ vision: entry("off") })).toEqual({ kind: "mixed" });
    expect(commonAssignment({ vision: entry("off"), grader: entry("high"), formatter: entry("low") })).toEqual({ kind: "common", model: oldModel });
    expect(commonAssignment({ vision: entry("off"), grader: entry("high"), formatter: { ...entry("low"), model: { ...oldModel, providerId: "other" } } })).toEqual({ kind: "mixed" });
  });

  it("assigns all roles atomically, retaining supported thinking and other fields", () => {
    const previous: RoleRoutingTable = { vision: entry("off"), grader: entry("high"), formatter: entry("low") };
    const next = assignModel(previous, ROLES, model, () => true, ["off", "high"]);
    expect(next).toEqual({ vision: { ...entry("off"), model }, grader: { ...entry("high"), model }, formatter: { ...entry("off"), model } });
    expect(commonAssignment(next!)).toEqual({ kind: "common", model });
    expect(previous.formatter).toEqual(entry("low"));
  });

  it("rejects the entire update if any role or thinking policy is unavailable", () => {
    const previous = { vision: entry("off") };
    expect(assignModel(previous, ROLES, model, role => role !== "grader", ["off"])).toBeNull();
    expect(assignModel(previous, ROLES, model, () => true, [])).toBeNull();
    expect(previous).toEqual({ vision: entry("off") });
  });

  it("can update exactly one role and chooses a supported level for newly assigned roles", () => {
    const previous = { vision: entry("off"), grader: entry("low"), formatter: entry("high") };
    const next = assignModel(previous, ["grader"], model, () => true, ["high"]);
    expect(next).toEqual({ ...previous, grader: { ...entry("high"), model } });
    expect(commonAssignment(next!)).toEqual({ kind: "mixed" });
    expect(assignModel(previous, ["grader"], model, () => true, ["low", "high"], "high")?.grader?.thinking).toEqual({ kind: "preset", level: "high" });
  });
});
