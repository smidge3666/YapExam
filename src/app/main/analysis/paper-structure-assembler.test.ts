import { describe, expect, it } from "vitest";
import type { Box, MaximumResolution, Observation, PaperSlot } from "@shared/analysis.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import type { SourceFragment, StructureSnapshot, StructureOutput, VerifiedStructure } from "./paper-structure-types.js";

const known: MaximumResolution = { status: "resolved", maximum: 2, source: "agreement", questionMaximum: 2, schemeMaximum: 2, childrenMaximum: null };
const none = { maximum: null, basis: "unknown" as const, sources: [] };
const alloc = (...sources: string[]) => ({ maximum: 2, basis: "printed_total" as const, sources });
const box: Box = [0.123456, 0.234567, 0.345678, 0.078901];
function source(slot: PaperSlot, pageNumber: number, partIndex: number, text: string, patch: Partial<Observation> = {}): SourceFragment {
  const prefix = slot === "question" ? "q" : "s";
  const alias = `${prefix.toUpperCase()}${pageNumber}.${partIndex + 1}`;
  return { alias, slot, pageNumber, pageKey: `${prefix}:${String(pageNumber).padStart(2, "0")}`, partIndex,
    observation: { fragmentId: `full:${alias}`, printedLabel: null, markdown: text, box: [...box], kind: "text",
      marks: null, requiresVisualGrading: false, figureRefs: [], ...patch } };
}
const id = (s: SourceFragment) => s.observation.fragmentId;
function snapshot(sources: SourceFragment[], runId = "run-a"): StructureSnapshot {
  const pages = [...new Set(sources.map(s => s.pageKey))].map(pageKey => {
    const entries = sources.filter(s => s.pageKey === pageKey);
    return { slot: entries[0]!.slot, pageNumber: entries[0]!.pageNumber, state: "observed" as const,
      fragments: entries.map(s => ({ ...s.observation, id: s.alias, box: s.observation.box.map(x => Math.round(x * 1000)) as Box })), figures: [] };
  });
  return { runId, promptHash: "a".repeat(64), input: { version: 4, inputDigest: "digest", schema: null, pages },
    sources: new Map(sources.map(s => [s.alias, s])), aliases: new Map(sources.map(s => [id(s), s.alias])) };
}
function proposal(overrides: Partial<StructureOutput>): StructureOutput {
  return { version: 4, inputDigest: "digest", units: [], groups: [], dispositions: [], ...overrides };
}
const leaf = (key: string, displayLabel: string, parent: string | null, ...sources: string[]) =>
  ({ key, displayLabel, parent, complete: true, uncertain: false, allocation: alloc(...sources) });
const verified = (p: StructureOutput): VerifiedStructure => ({ proposal: p, readyKeys: p.units.map(u => u.key),
  marks: Object.fromEntries(p.units.map(u => [u.key, { ...known }])) });

describe("verified paper structure assembly", () => {
  it("keeps disjoint same-page and cross-page regions separate, preserving exact positions and physical text order", () => {
    const a = source("question", 8, 0, "(i) Compare values.", { box: [0.123456, 0.12, 0.42, 0.04] });
    const b = source("question", 8, 1, "Another independent task.", { box: [0.12, 0.3, 0.55, 0.08] });
    const c = source("question", 8, 2, "Continuation A", { box: [0.13, 0.8, 0.5, 0.1] });
    const d = source("question", 9, 0, "(ii) Explain the result.", { box: [0.143219, 0.02, 0.5, 0.08] });
    const e = source("question", 9, 1, "(iii) Describe the trend.");
    const s1 = source("scheme", 3, 0, "Compare correctly.");
    const s2 = source("scheme", 3, 1, "Independent rubric.");
    const s3 = source("scheme", 4, 0, "Explain the result.");
    const s4 = source("scheme", 4, 1, "Describe trend.");
    const snap = snapshot([a,b,c,d,e,s1,s2,s3,s4]);
    const p = proposal({ units: [leaf("z", "5(c)(iii)", null, id(s4)), leaf("y", "5(c)(ii)", null, id(s3)),
      leaf("x", "5(c)(i)", null, id(s1)), leaf("other", "6", null, id(s2))], dispositions: [
      { id: id(c), kind: "task", unit: "x" }, { id: id(a), kind: "task", unit: "x" },
      { id: id(b), kind: "task", unit: "other" }, { id: id(d), kind: "task", unit: "y" }, { id: id(e), kind: "task", unit: "z" },
      { id: id(s1), kind: "rubric", unit: "x" }, { id: id(s2), kind: "rubric", unit: "other" },
      { id: id(s3), kind: "rubric", unit: "y" }, { id: id(s4), kind: "rubric", unit: "z" },
    ] });
    const result = assembleStructure(snap, verified(p));
    expect(result.units.map(u => u.printedUnitId)).toEqual(["5(c)(i)", "6", "5(c)(ii)", "5(c)(iii)"]);
    expect(result.units[0]!.questionText).toBe("(i) Compare values.\nContinuation A");
    expect(result.units[0]!.fragments.map(f => [f.fragmentId, f.pageKey, f.partIndex, f.box])).toEqual(
      [a,c].map(s => [id(s),s.pageKey,s.partIndex,s.observation.box]));
    expect(result.sourceToUnit[id(a)]).toBe(result.sourceToUnit[id(c)]);
    expect(result.sourceToUnit[id(d)]).not.toBe(result.sourceToUnit[id(e)]);
    expect(result.sourceToUnit[id(a)]).not.toBe(result.sourceToUnit[id(b)]);
    expect(result.units[2]!.box).toEqual(d.observation.box);
    expect(result.units[0]!.fragments[0]!.box).not.toEqual(snap.input.pages[0]!.fragments[0]!.box);
  });

  it("keeps shared notes, arbitrary nested groups, clickable translations and evidence-only copies distinct", () => {
    const a = source("question", 1, 0, "Canonical A");
    const translation = source("question", 1, 1, "Translated A");
    const copy = source("question", 1, 2, "Copied A");
    const b = source("question", 2, 0, "Canonical B");
    const instruction = source("question", 2, 1, "Answer either task.");
    const shared = source("scheme", 1, 0, "Common guidance");
    const aRubric = source("scheme", 1, 1, "Rubric A");
    const bRubric = source("scheme", 2, 0, "Rubric B");
    const direct = source("scheme", 2, 1, "Extra shared note");
    const duplicate = source("scheme", 2, 2, "Translated rubric A");
    const snap = snapshot([a,translation,copy,b,instruction,shared,aRubric,bRubric,direct,duplicate]);
    const p = proposal({ groups: [
      { key: "outer", displayLabel: "Part α", parent: null, requirement: "choice", instructionRefs: [id(instruction)], allocation: none },
      { key: "inner", displayLabel: "1.2.3", parent: "outer", requirement: "all", instructionRefs: [], allocation: none },
    ], units: [leaf("a", "I.A.1", "inner", id(aRubric)), leaf("b", "I.A.1", "inner", id(bRubric))], dispositions: [
      { id: id(a), kind: "task", unit: "a" }, { id: id(b), kind: "task", unit: "b" },
      { id: id(translation), kind: "duplicate", of: id(a), reason: "bilingual_alias" },
      { id: id(copy), kind: "duplicate", of: id(a), reason: "redundant_copy" },
      { id: id(instruction), kind: "non_task", reason: "instruction" },
      { id: id(shared), kind: "shared_rubric", group: "outer" },
      { id: id(aRubric), kind: "rubric", unit: "a" }, { id: id(bRubric), kind: "rubric", unit: "b" },
      { id: id(direct), kind: "shared_rubric", units: ["a", "b"] },
      { id: id(duplicate), kind: "duplicate", of: id(aRubric), reason: "bilingual_alias" },
    ] });
    const result = assembleStructure(snap, verified(p));
    const [first, second] = result.units;
    expect(first!.questionText).toBe("Canonical A");
    expect(first!.fragments.map(f => f.fragmentId)).toEqual([id(a), id(translation)]);
    expect(result.sourceToUnit[id(translation)]).toBe(first!.unitId);
    expect(result.sourceToUnit[id(copy)]).toBeUndefined();
    expect(first!.duplicateSources?.map(f => f.fragmentId)).toEqual([id(translation),id(copy),id(duplicate)]);
    expect(first!.rubric?.schemeText).toBe("Common guidance\nRubric A\nExtra shared note");
    expect(second!.rubric?.schemeText).toBe("Common guidance\nRubric B\nExtra shared note");
    for (const u of result.units) {
      expect(u.rubric!.contractVersion).toBe(4);
      expect(u.rubric!.fragments.map(f => f.fragmentId)).toEqual(u.schemeRegions!.map(f => f.fragmentId));
      expect(u.schemeRegions!.map(f => f.box)).toEqual(u.rubric!.fragments.map(f => snap.sources.get(snap.aliases.get(f.fragmentId!)!)!.observation.box));
      expect(u.marks?.maximum).toBe(2);
    }
    expect(first!.unitId).not.toBe(second!.unitId);
    expect(result.groups[0]!.unitIds).toEqual([first!.unitId,second!.unitId]);
    expect(result.groups[1]!.parentGroupId).toBe(result.groups[0]!.groupId);
    expect(result.groups[0]!.groupId).not.toBe(result.groups[1]!.groupId);
    expect(result.groups[0]!.requirement).toBe("choice");
    expect(first!.parentGroupId).toBe(result.groups[1]!.groupId);
    // Response keys and printed labels do not establish durable answer identity.
    const changed = structuredClone(p);
    changed.units[0]!.key = "fresh";
    changed.units[0]!.displayLabel = "different label";
    for (const d of changed.dispositions) {
      if ("unit" in d && d.unit === "a") d.unit = "fresh";
      if ("units" in d) d.units = d.units.map(k => k === "a" ? "fresh" : k);
    }
    expect(assembleStructure(snap, verified(changed)).units[0]!.unitId).toBe(first!.unitId);
    expect(assembleStructure({ ...snap, runId: "other" }, verified(p)).units[0]!.unitId).not.toBe(first!.unitId);
  });

  it("ORs visual flags through explicit and figure-linked context; quarantined regions never get answer addresses", () => {
    const q = source("question", 1, 0, "Read figure", { figureRefs: ["page:figure"] });
    const f = source("question", 1, 1, '<figure id="page:figure"/>', { kind: "figure", figureRefs: ["page:figure"], requiresVisualGrading: true });
    const stem = source("question", 1, 2, "Shared stem", { requiresVisualGrading: true });
    const missing = source("question", 2, 0, "Ambiguous continuation");
    const s = source("scheme", 1, 0, "Correct answer.");
    const snap = snapshot([q,f,stem,missing,s]);
    const p = proposal({ units: [leaf("a", "1", null, id(s))], dispositions: [
      { id: id(q), kind: "task", unit: "a" }, { id: id(s), kind: "rubric", unit: "a" },
      { id: id(f), kind: "non_task", reason: "reference" }, { id: id(stem), kind: "stimulus", units: ["a"] },
      { id: id(missing), kind: "unresolved", candidates: ["a"], reason: "ambiguous" },
    ] });
    const result = assembleStructure(snap, verified(p));
    expect(result.units[0]!.questionRequiresVisualGrading).toBe(true);
    expect(result.units[0]!.requiresVisualGrading).toBe(true);
    expect(result.units[0]!.figureSources?.map(s => s.fragmentId)).toEqual([id(f)]);
    expect(result.units[0]!.stimulusSources?.map(s => s.fragmentId)).toEqual([id(stem)]);
    expect(result.units[0]!.questionText).toBe("Read figure\nShared stem");
    expect(result.sourceToUnit[id(stem)]).toBeUndefined();
    expect(JSON.parse(JSON.stringify(result)).sourceToUnit).toEqual({ [id(q)]: result.units[0]!.unitId });
    expect(result.units[0]!.fragments.map(s => s.fragmentId)).toEqual([id(q)]);
    expect(result.reviewRegions).toEqual([{ fragmentId: id(missing), slot: "question", pageKey: missing.pageKey,
      box: missing.observation.box, reason: "ambiguous", candidateUnitIds: [result.units[0]!.unitId] }]);
    expect(result.sourceToUnit[id(missing)]).toBeUndefined();
    expect(result.pairing).toBe("suspicious");
    const quarantined = proposal({ dispositions: [q,f,stem,missing,s].map(x => ({ id: id(x), kind: "unresolved", candidates: [], reason: "review" })) });
    const noneReady = assembleStructure(snap, verified(quarantined));
    expect(noneReady.units).toEqual([]);
    expect(noneReady.reviewRegions).toHaveLength(5);
    expect(Object.keys(noneReady.sourceToUnit)).toEqual([]);
  });
});
