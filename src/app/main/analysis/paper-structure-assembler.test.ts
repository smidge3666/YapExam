import { describe, expect, it } from "vitest";
import type { Box, Observation, PaperSlot } from "@shared/analysis.js";
import { bindPageObservation, parsePageObservation } from "./page-validation.js";
import { keyEntries } from "./choice-evidence.js";
import { verifyStructure } from "./paper-structure-validation.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import type { SourceFragment, StructureSnapshot, StructureOutput, VerifiedStructure } from "./paper-structure-types.js";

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
function proposal(units: StructureOutput["units"]): StructureOutput {
  return { version: 5, inputDigest: "digest", units };
}
const leaf = (label: string, question: SourceFragment[], scheme: SourceFragment[]) =>
  ({ label, question: question.map(id), scheme: scheme.map(id), marks: 2 });
const verified = (p: StructureOutput): VerifiedStructure => ({ proposal: p, reviewRegions: [] });

describe("MCQ grounding", () => {
  it.each([
    ["A  B\n\nC  D", true], ["", false], ["A–D", false],
  ] as const)("checks grouped diagram labels %j and a three-option sibling against one key table", (labels, grounded) => {
    const stem = source("question", 1, 0, "1. Which diagram?");
    const grid = source("question", 1, 1, [labels, '<figure id="grid"/>'].filter(Boolean).join("\n"),
      { kind: "figure", figureRefs: ["grid"] });
    const three = source("question", 1, 2, "2. Choose one. A red B green C blue");
    const table = source("scheme", 2, 0, Array.from({length:40}, (_, i) =>
      "| " + (i+1) + " | " + (i === 0 ? "B" : "C") + " |").join("\n"), {kind:"table"});
    const snap = snapshot([stem, grid, three, table]);
    snap.input.paperType = "objective";
    const units = [grid, three].map((options, i) => ({
      label: String(i+1), question: i ? [three.alias] : [stem.alias, grid.alias], scheme: [table.alias], marks: 1,
      choice: { options: [...(i ? "ABC" : "ABCD")].map(id => ({id, sources:[options.alias]})),
        key: {id: i ? "C" : "B", source: table.alias} },
    }));
    const result = verifyStructure(snap, JSON.stringify({version:5, inputDigest:"digest", units}));
    expect(result.errors).toEqual([]);
    const paper = assembleStructure(snap, result.verified);
    const evidence = (letters: string, fragment: SourceFragment, key: string) => ({
      options: [...letters].map(letter => ({id:letter, sources:[id(fragment)]})), key:{id:key, source:id(table)},
    });
    expect(paper.units.map(u => u.choice)).toEqual([
      grounded ? evidence("ABCD", grid, "B") : {options:[]}, evidence("ABC", three, "C"),
    ]);
    expect(paper.pairing).toBe(grounded ? "paired" : "suspicious");
    if (grounded) expect(paper.units.map(u => u.rubric?.completeness)).toEqual(["complete","complete"]);
  });

  function project(table: string, paperType: "auto" | "objective" | "subjective" = "auto", extra = "", firstLabel = "1", heading = "") {
    const a = source("question",1,0,heading + "1. Choose one: A 0 B 1 C 2 D 3");
    const b = source("question",1,1,"2. Choose one: A red B green C yellow D blue");
    const c = source("question",1,2,"3. Explain.");
    const scheme = source("scheme",1,0,table);
    const snap = snapshot([a,b,c,scheme,...(extra ? [source("scheme",2,0,extra)] : [])]);
    snap.input.paperType = paperType;
    const rows = [a,b,c].map((q,i) => ({ label: i === 0 ? firstLabel : String(i+1), marks: 1, question: [q.alias], scheme: [scheme.alias],
      choice: { options: ["A","B","C","D"].map(id => ({ id, sources: [q.alias] })),
        key: { source: scheme.alias, id: i ? "C" : "B" } } }));
    const result = verifyStructure(snap, JSON.stringify({version:5, inputDigest:"digest", units:rows}));
    expect(result.errors).toEqual([]);
    return assembleStructure(snap, result.verified).units.map(u=>u.choice);
  }
  it.each(["| 1 | B | 2 | C |", "1.B 2.C", "| Q | 1 | 2 |\n|---|---|---|\n| Answer | B | C |", "1 B\n2 C"])("grounds each shared cell independently in %s", table => {
    const choices = project(table);
    expect(choices.map(c=>c?.key?.id)).toEqual(["B","C",undefined]);
    expect(choices[0]?.options[0]).toEqual({id:"A",sources:["full:Q1.1"]});
    expect(choices[2]).toBeUndefined();
  });
  it.each(["1)B", "1) B", "1 - B", "1 – B"])("matches %s to a headed question", table => {
    expect(keyEntries(table, null)).toEqual([{ label: "1", id: "B" }]);
    expect(project(table, "auto", "", "1", "### ")[0]?.key?.id).toBe("B");
  });
  it.each(["1. B, 2. C", "1)B;2)C", "1 - B; 2 – C"])("checks every pair in %s", table => {
    expect(keyEntries(table, null)).toEqual([{ label: "1", id: "B" }, { label: "2", id: "C" }]);
    expect(project(table).map(c => c?.key?.id)).toEqual(["B", "C", undefined]);
  });
  it.each(["1. B or C", "1. B, 2.", "1. B,, 2. C", "|1|2|\n||B|", "|1||2|C|"])("rejects incomplete or ambiguous cells in %s", table => {
    expect(keyEntries(table, null)).toEqual([]);
  });
  it.each([
    "1. A/B",
    "1) A / B",
    "| 1 | **A / B** |",
    "| Q | 1 | 3 |\n|---|---|---|\n| Answer | A/B | C |",
    "| 1 | A | 3 | |",
  ])("withholds a clear key when another row disputes it: %s", dispute => {
    for (const mode of ["auto", "objective"] as const) {
      const check = (choices: ReturnType<typeof project>) => {
        expect(choices.map(c => c?.key?.id)).toEqual([undefined, "C", undefined]);
        expect(choices[0]?.options.map(o => o.id)).toEqual(["A", "B", "C", "D"]);
      };
      check(project("1 B\n2 C", mode, dispute));
      check(project(dispute + "\n1 B\n2 C", mode));
    }
  });
  it.each(["| Q | 1 | 2 |\n|---|---|---|\n| Notes | | |", "| 1 | 2 |\n|---|---|\n| | |", "|1||2||"])
  ("ignores empty answer rows instead of disputing an otherwise verified key: %s", blank => {
    for (const mode of ["auto", "objective"] as const)
      expect(project("1 B\n2 C", mode, blank).map(c=>c?.key?.id)).toEqual(["B","C",undefined]);
  });
  it("recognizes other clear columns without selecting a slash alternative", () => {
    expect(project("| 1 | A/B | 2 | C |").map(c => c?.key?.id)).toEqual([undefined, "C", undefined]);
    expect(project("1 B\n2 C\n1. ~~B~~ A", "auto").map(c => c?.key?.id)).toEqual([undefined, "C", undefined]);
  });
  function shortQuestion(printed: string, proposed: string, key: string, mode: "objective" | "subjective" | "auto") {
    const q = source("question", 1, 0, "1. Select one.");
    const options = source("question", 2, 0, [...printed].join(" | "));
    const scheme = source("scheme", 1, 0, "1. " + key);
    const snap = snapshot([q, options, scheme]);
    snap.input.paperType = mode;
    const row = { label: "1", question: [q.alias, options.alias], scheme: [scheme.alias], marks: 1,
      choice: { options: [...proposed].map(id => ({ id, sources: [options.alias] })), key: { id: key, source: scheme.alias } } };
    const result = verifyStructure(snap, JSON.stringify({ version: 5, inputDigest: "digest", units: [row] }));
    return assembleStructure(snap, result.verified).units[0]!.choice;
  }
  it.each(["A", "AB", "ABC", "ABCD", "ABCDE", "AC"])("keeps the printed set %s across pages", letters => {
    const key = letters.at(-1)!;
    for (const mode of ["auto", "objective"] as const) {
      const choice = shortQuestion(letters, [...letters].reverse().join(""), key, mode);
      expect(choice?.options.map(o => o.id).join("")).toBe(letters);
      expect(choice?.key?.id).toBe(key);
    }
    expect(shortQuestion(letters, letters, key, "subjective")).toBeUndefined();
  });
  it("rejects a key outside the printed set without losing the available choices", () => {
    const choice = shortQuestion("AB", "AB", "C", "objective");
    expect(choice?.options.map(o => o.id)).toEqual(["A", "B"]);
    expect(choice?.key).toBeUndefined();
  });
  it.each(["", "AA", "ABC", "E", "ABCDE", "F"])("rejects unsupported or ungrounded options %s", proposed => {
    expect(shortQuestion("AB", proposed, "A", "auto")).toBeUndefined();
    expect(shortQuestion("AB", proposed, "A", "objective")).toEqual({ options: [] });
  });
  it("honours overrides and never manufactures missing evidence", () => {
    expect(project("1 D", "subjective")).toEqual([undefined,undefined,undefined]);
    expect(project("1 D", "objective")[2]).toEqual({options:[]});
    expect(project("1 D")[0]?.key).toBeUndefined();
    expect(project("7 B", "auto", "", "7")[0]?.key).toBeUndefined();
    expect(project("|1|2|\n||B|")[0]?.key).toBeUndefined();
    expect(project("1 B 2 C", "auto","1 D").map(c=>c?.key?.id)).toEqual([undefined,"C",undefined]);
  });
  it("isolates [UNREADABLE] rows in a shared answer-key table without poisoning verified siblings", () => {
    const run = (table: string, mode: "auto" | "objective" = "objective", extraScheme?: string) => {
      const q1 = source("question", 1, 0, "1. Pick one: A 1 B 2 C 3 D 4");
      const q9 = source("question", 1, 1, "9. Pick one: A 1 B 2 C 3 D 4");
      const q10 = source("question", 1, 2, "10. Pick one: A 1 B 2 C 3 D 4");
      const scheme = source("scheme", 1, 0, table);
      const extra = extraScheme !== undefined ? source("scheme", 1, 1, extraScheme) : null;
      const snap = snapshot([q1, q9, q10, scheme, ...(extra ? [extra] : [])]);
      snap.input.paperType = mode;
      const schemeRefs = extra ? [scheme.alias, extra.alias] : [scheme.alias];
      const rows = [
        { label: "1", q: q1, key: "C" },
        { label: "9", q: q9, key: "B" },
        { label: "10", q: q10, key: "D" },
      ].map(({ label, q, key }) => ({
        label, marks: null, question: [q.alias], scheme: schemeRefs,
        choice: { options: ["A","B","C","D"].map(id => ({ id, sources: [q.alias] })), key: { source: scheme.alias, id: key } },
      }));
      const result = verifyStructure(snap, JSON.stringify({ version: 5, inputDigest: "digest", units: rows }));
      expect(result.errors).toEqual([]);
      return assembleStructure(snap, result.verified);
    };
    for (const table of [
      "1. C\n9. [UNREADABLE]\n10. D",
      "| 1 | C | 9 | [UNREADABLE] |\n| 10 | D |",
      "| Q | 1 | 9 | 10 |\n|---|---|---|---|\n| Answer | C | [UNREADABLE] | D |",
    ]) {
      const assembled = run(table);
      expect(assembled.units.map(u => [u.printedUnitId, u.choice?.key?.id, u.rubric?.completeness])).toEqual([
        ["1", "C", "complete"],
        ["9", undefined, "incomplete"],
        ["10", "D", "complete"],
      ]);
      expect(assembled.pairing).toBe("suspicious");
    }
    // Fail closed when an [UNREADABLE] line is unlabelled or appears in another linked fragment.
    for (const bad of [run("1. C\n[UNREADABLE]\n10. D"), run("1. C\nNote: [UNREADABLE]\n10. D"), run("1. C\n10. D", "objective", "[UNREADABLE]")]) {
      expect(bad.units.every(u => u.rubric?.completeness === "incomplete")).toBe(true);
    }
    // An unreadable entry on another fragment still disputes a conflicting key for that question.
    const disputed = run("1. C\n9. B\n10. D", "objective", "9. [UNREADABLE]");
    expect(disputed.units.map(u => [u.printedUnitId, u.choice?.key?.id])).toEqual([["1", "C"], ["9", undefined], ["10", "D"]]);
    // Obscured struck-out correction matches only in Objective mode and stays complete there.
    for (const line of ["1. C\n9. ~~[UNREADABLE]~~ B\n10. D", "| 1 | C |\n| 9 | ~~[UNREADABLE]~~ B |\n| 10 | D |"]) {
      const obj = run(line, "objective");
      expect(obj.units.map(u => [u.printedUnitId, u.choice?.key?.id, u.rubric?.completeness])).toEqual([
        ["1", "C", "complete"], ["9", "B", "complete"], ["10", "D", "complete"],
      ]);
      expect(obj.pairing).toBe("paired");
      const auto = run(line, "auto");
      expect(auto.units.map(u => [u.printedUnitId, u.choice?.key?.id, u.rubric?.completeness])).toEqual([
        ["1", "C", "complete"], ["9", undefined, "incomplete"], ["10", "D", "complete"],
      ]);
    }
  });
});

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
    const p = proposal([leaf("5(c)(iii)",[e],[s4]),leaf("5(c)(ii)",[d],[s3]),
      leaf("5(c)(i)",[c,a],[s1]),leaf("6",[b],[s2])]);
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

  it("keeps shared notes and bilingual fragments, ignores unrelated material, and derives identity from sorted task IDs", () => {
    const a = source("question", 1, 0, "Canonical A");
    const translation = source("question", 1, 1, "Translated A");
    const b = source("question", 2, 0, "Canonical B");
    const instruction = source("question", 2, 1, "Answer either task.");
    const shared = source("scheme", 1, 0, "Common guidance");
    const aRubric = source("scheme", 1, 1, "Rubric A");
    const bRubric = source("scheme", 2, 0, "Rubric B");
    const snap = snapshot([a,translation,b,instruction,shared,aRubric,bRubric]);
    const p = proposal([leaf("I.A.1",[a,translation],[shared,aRubric]),leaf("I.A.1",[b],[shared,bRubric])]);
    const result = assembleStructure(snap, verified(p));
    const [first, second] = result.units;
    expect(first!.questionText).toBe("Canonical A\nTranslated A");
    expect(first!.fragments.map(f => f.fragmentId)).toEqual([id(a), id(translation)]);
    expect(result.sourceToUnit[id(translation)]).toBe(first!.unitId);
    expect(result.sourceToUnit[id(instruction)]).toBeUndefined();
    expect(first!.duplicateSources).toEqual([]);
    expect(first!.rubric?.schemeText).toBe("Common guidance\nRubric A");
    expect(second!.rubric?.schemeText).toBe("Common guidance\nRubric B");
    for (const u of result.units) {
      expect(u.rubric!.contractVersion).toBe(4);
      expect(u.rubric!.fragments.map(f => f.fragmentId)).toEqual(u.schemeRegions!.map(f => f.fragmentId));
      expect(u.schemeRegions!.map(f => f.box)).toEqual(u.rubric!.fragments.map(f => snap.sources.get(snap.aliases.get(f.fragmentId!)!)!.observation.box));
      expect(u.marks?.maximum).toBe(2);
    }
    expect(first!.unitId).not.toBe(second!.unitId);
    expect(result.groups).toEqual([]);
    const changed = structuredClone(p);
    changed.units[0]!.label = "different label";
    changed.units[0]!.question.reverse();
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
    const p = proposal([{...leaf("1",[q],[s]),stimulus:[id(stem)]}]);
    const review = { fragmentId:id(missing),slot:missing.slot,pageKey:missing.pageKey,box:missing.observation.box,reason:"invalid_unit",candidateUnitIds:[] };
    const result = assembleStructure(snap, { ...verified(p), reviewRegions:[review] });
    expect(result.units[0]!.questionRequiresVisualGrading).toBe(true);
    expect(result.units[0]!.requiresVisualGrading).toBe(true);
    expect(result.units[0]!.figureSources?.map(s => s.fragmentId)).toEqual([id(f)]);
    expect(result.units[0]!.stimulusSources?.map(s => s.fragmentId)).toEqual([id(stem)]);
    expect(result.units[0]!.questionText).toBe("Read figure\nShared stem");
    expect(result.sourceToUnit[id(stem)]).toBeUndefined();
    expect(JSON.parse(JSON.stringify(result)).sourceToUnit).toEqual({ [id(q)]: result.units[0]!.unitId });
    expect(result.units[0]!.fragments.map(s => s.fragmentId)).toEqual([id(q)]);
    expect(result.reviewRegions).toEqual([review]);
    expect(result.sourceToUnit[id(missing)]).toBeUndefined();
    expect(result.pairing).toBe("suspicious");
  });
});

describe("multi-column v4 observations and v5 pairing", () => {
  it.each([2, 3])("preserves physical order across %i columns despite reversed scheme and proposal", columns => {
    const labels = ["Ω•", "◇/β", "Z – bis"].slice(0, columns);
    const shared = source("question", 1, 0, "Shared context", {box:[.02,.01,.96,.09]});
    const prompts = labels.map((printedLabel, i) => source("question", 1, i * 2 + 1, printedLabel, {
      printedLabel, box:[(columns - i - 1) / columns + .02, .3, 1 / columns - .04, .6],
    }));
    const tails = prompts.map((_, i) => source("question", i + 1 === columns ? 2 : 1,
      i + 1 === columns ? 0 : i * 2 + 2, "continued", {
        box:[prompts[(i+1) % columns]!.observation.box[0], .12, 1 / columns - .04, .12],
      }));
    const schemes = labels.map((label, i) => source("scheme", 1, columns-i-1, "Key " + label, {printedLabel:label}));
    const sources = [shared, ...prompts.flatMap((p,i) => [p,tails[i]!]), ...[...schemes].reverse()];
    for (const pageKey of new Set(sources.map(s => s.pageKey))) {
      const page = sources.filter(s => s.pageKey === pageKey);
      const fragments = page.map(({observation:{fragmentId, ...physical}}) => physical);
      const parsed = parsePageObservation(JSON.stringify({version:4, fragments, figures:[]}));
      if (!parsed.ok) throw new Error(parsed.checkName);
      const {slot, pageNumber} = page[0]!;
      const stored = bindPageObservation(parsed.value, {runId:"run-a", slot, pageNumber, attempt:1});
      page.forEach((s,i) => { s.observation = stored.fragments[i]!; s.partIndex = i; });
    }
    const snap = snapshot(sources);
    const result = verifyStructure(snap, JSON.stringify(proposal(labels.map((label,i) => ({
      label, question:[prompts[i]!.alias,tails[i]!.alias], stimulus:[shared.alias], scheme:[schemes[i]!.alias], marks:1,
    })).reverse())));
    expect(result.errors).toEqual([]);
    const {units} = assembleStructure(snap, result.verified);
    // The renderer uses the committed part index, independent of visual x/y.
    expect(units.map(u => u.fragments[0]?.partIndex)).toEqual(prompts.map(p => p.partIndex));
    expect(units.map(u => [u.printedUnitId, u.rubric?.schemeText, u.fragments.map(f => f.fragmentId)]))
      .toEqual(labels.map((label,i) => [label, "Key " + label, [id(prompts[i]!), id(tails[i]!)]]));
  });
});
