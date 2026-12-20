import { readFile } from "node:fs/promises";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Observation, PageObservation } from "@shared/analysis.js";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { bindPageObservation, parsePageBatchObservation, parsePageObservation } from "./page-validation.js";
import { loadPagePrompt } from "./analysis-prompt.js";
import { MAX_PROMPT_BYTES, sha256 } from "./role-prompt.js";
import { extractionVersionOf, usesObjectiveSchemePrompt } from "./run-manifest.js";
import { boundedValidationFeedback } from "./page-model-caller.js";

const fragment = (changes: Partial<Observation> = {}): Observation => ({
  printedLabel: null, markdown: "Visible text", box: [.1, .1, .7, .15],
  kind: "text", marks: null, requiresVisualGrading: false, figureRefs: [], ...changes,
});
const wire = (fragments = [fragment()], figures: PageObservation["figures"] = []): PageObservation =>
  ({ version: 4, fragments, figures });
const parse = (value: unknown) => parsePageObservation(JSON.stringify(value));
const address = { runId: "run-v4", slot: "question" as const, pageNumber: 7, attempt: 1 };

describe("v4 physical observations", () => {
  it("normalizes omitted marks but still requires evidence for mark badges", () => {
    const { marks: _, ...plain } = fragment();
    expect(parse({ ...wire(), fragments: [plain] })).toEqual({ ok: true, value: wire() });
    expect(parse({ ...wire(), fragments: [{ ...plain, kind: "mark_badge" }] }).ok).toBe(false);
  });
  it("keeps one coarse question box for text, attached answer space and badge", () => {
    const f = fragment({ printedLabel: "(ii)", markdown: "(ii) State the colour.\n________\n[2 marks]",
      marks: { text: "[2 marks]", amounts: [2] }, box: [.13, .5, .8, .25] });
    expect(parse(wire([f]))).toEqual({ ok: true, value: wire([f]) });
  });

  it("keeps one coarse rubric block, including repeated marks and printed cap, on the scheme lane", () => {
    const f = fragment({ printedLabel: "IV.C", markdown: "IV.C\nP1: Blue [1]\nP2: Round [1]\nMax 2",
      marks: { text: "[1] [1] Max 2", amounts: [1, 1, 2] }, box: [.1, .2, .8, .32], kind: "table" });
    expect(parse(wire([f]))).toEqual({ ok: true, value: wire([f]) });
  });

  it("preserves disjoint rectangles, distinct literal labels and repeated labels in physical order", () => {
    const rows = [
      fragment({ printedLabel: "III → α", box: [.1,.1,.7,.12] }),
      fragment({ printedLabel: "(ii)", box: [.1,.3,.7,.12] }),
      fragment({ printedLabel: "(ii)", box: [.1,.65,.7,.12] }),
      fragment({ printedLabel: " 1.2.1 ", box: [.1,.82,.7,.08] }),
    ];
    const result = parse(wire(rows));
    expect(result).toEqual({ ok: true, value: wire(rows) });
    if (!result.ok) throw Error("expected observation");
    const bound = bindPageObservation(result.value, address);
    expect(bound.fragments.map(f => f.box)).toEqual(rows.map(f => f.box));
    expect(new Set(bound.fragments.map(f => f.fragmentId)).size).toBe(4);
  });

  it("preserves unlabeled top-of-page material and detached badge without inferring ownership", () => {
    const rows = [
      fragment({ markdown: "continued printed sentence", box: [.1,.02,.7,.09] }),
      fragment({ markdown: "", kind: "answer_space", box: [.1,.16,.7,.12] }),
      fragment({ markdown: "", kind: "mark_badge", marks: { text: "[?]", amounts: [] }, box: [.8,.35,.1,.05] }),
    ];
    expect(parse(wire(rows))).toEqual({ ok: true, value: wire(rows) });
  });

  it.each(["question", "scheme"] as const)("preserves bilingual observations independently on %s", slot => {
    const a = fragment({ printedLabel: "B", markdown: "Nyatakan warna.", marks: { text: "[1]", amounts: [1] } });
    const b = fragment({ ...a, markdown: "State the colour.", box: [.1,.4,.7,.15] });
    const bound = bindPageObservation(wire([a,b]), { ...address, slot });
    expect(bound.fragments.map(f => f.markdown)).toEqual([a.markdown,b.markdown]);
    expect(bound.fragments.map(f => f.marks)).toEqual([a.marks,b.marks]);
    expect(bound.fragments[0]!.fragmentId).not.toBe(bound.fragments[1]!.fragmentId);
  });

  it("namespaces figures and placeholders, and binds identity to run, lane, page, attempt and digest", () => {
    const a = fragment({ markdown: 'See <figure id="f1" />.', figureRefs: ["f1"], requiresVisualGrading: true });
    const b = fragment({ markdown: "See same figure.", figureRefs: ["f1"] });
    const value = wire([a,b], [{ id:"f1", caption:null, box:[.15,.2,.3,.3] }]);
    const parsed = parse(value);
    expect(parsed.ok).toBe(true);
    const bound = bindPageObservation(value,address);
    expect(bindPageObservation(value,address)).toEqual(bound);
    expect(bound.figures[0]).toMatchObject({localId:"f1", box:value.figures[0]!.box});
    const id = bound.figures[0]!.id;
    expect(id).not.toBe("f1");
    expect(bound.fragments[0]!.markdown).toBe(`See <figure id="${id}" />.`);
    expect(bound.fragments.map(f => f.figureRefs)).toEqual([[id],[id]]);
    for (const changed of [
      { ...address, runId:"other" }, { ...address, slot:"scheme" as const },
      { ...address, pageNumber:8 }, { ...address, attempt:2 },
    ]) {
      const other = bindPageObservation(value,changed);
      expect(other.pageRecordId).not.toBe(bound.pageRecordId);
      expect(other.figures[0]!.id).not.toBe(id);
      expect(other.observationDigest).toBe(bound.observationDigest);
    }
    const changed = bindPageObservation(wire([{...a,box:[.2,.1,.7,.15]},b],value.figures),address);
    expect(changed.observationDigest).not.toBe(bound.observationDigest);
    expect(changed.fragments[0]!.fragmentId).not.toBe(bound.fragments[0]!.fragmentId);
  });

  it.each([
    ["wrong version", { ...wire(), version:3 }],
    ["semantic page fields", { ...wire(), openUnitAtPageEnd:null }],
    ["semantic fragment fields", wire([{ ...fragment(), stimulusOnly:true } as Observation])],
    ["model fragment ID", wire([{ ...fragment(), fragmentId:"model-id" } as Observation])],
    ["empty nonblank", wire([])],
    ["missing visual flag", wire([{ ...fragment(), requiresVisualGrading:undefined } as unknown as Observation])],
    ["nonboolean visual flag", wire([{ ...fragment(), requiresVisualGrading:"false" } as unknown as Observation])],
    ["out of page", wire([fragment({box:[.8,.1,.3,.2]})])],
    ["zero area", wire([fragment({box:[.1,.1,0,.2]})])],
    ["invalid kind", wire([fragment({kind:"rubric" as Observation["kind"]})])],
    ["negative amount", wire([fragment({marks:{text:"[-1]",amounts:[-1]}})])],
    ["nonnumeric amount", wire([fragment({marks:{text:"[?]",amounts:["?" as unknown as number]}})])],
    ["mark IDs", wire([fragment({marks:{text:"[1]",amounts:[1],markId:"m1"} as Observation["marks"]})])],
    ["empty mark text", wire([fragment({marks:{text:"",amounts:[1]}})])],
    ["detached badge without marks", wire([fragment({kind:"mark_badge"})])],
    ["oversize label", wire([fragment({printedLabel:"a".repeat(513)})])],
    ["oversize fragment array", wire(Array.from({length:1025},()=>fragment()))],
    ["oversize markdown", wire([fragment({markdown:"a".repeat(256001)})])],
    ["unknown figure ref", wire([fragment({figureRefs:["missing"]})])],
    ["duplicate figure IDs", wire([fragment()], [{id:"f1",caption:null,box:[.1,.1,.2,.2]},{id:"f1",caption:null,box:[.3,.3,.2,.2]}])],
    ["duplicate figure refs", wire([fragment({figureRefs:["f1","f1"]})],[{id:"f1",caption:null,box:[.1,.1,.2,.2]}])],
    ["bad placeholder", wire([fragment({markdown:'<figure id="f1">',figureRefs:["f1"]})],[{id:"f1",caption:null,box:[.1,.1,.2,.2]}])],
    ["placeholder not referenced", wire([fragment({markdown:'<figure id="f1"/>'})],[{id:"f1",caption:null,box:[.1,.1,.2,.2]}])],
    ["duplicate physical figure placement", wire([fragment({markdown:'<figure id="f1"/>',figureRefs:["f1"]}),fragment({markdown:'<figure id="f1"/>',figureRefs:["f1"]})],[{id:"f1",caption:null,box:[.1,.1,.2,.2]}])],
  ])("rejects %s", (_name, value) => expect(parse(value).ok).toBe(false));

  it("bounds malformed diagnostics without exposing rejected content", () => {
    const diagnostics: Parameters<NonNullable<Parameters<typeof parsePageObservation>[1]>>[0][] = [];
    const invalid = wire([fragment({box:[.8,.1,.3,.2],markdown:"PRIVATE_SOURCE"})]);
    expect(parsePageObservation(JSON.stringify(invalid), d=>diagnostics.push(d)).ok).toBe(false);
    expect(diagnostics).toEqual([{checkName:"observation.box",fieldPath:"fragments[0].box",summary:"invalid observation"}]);
    expect(boundedValidationFeedback(diagnostics[0])).toEqual({checkName:"observation.box",fieldPath:"fragments[0].box"});
    expect(parsePageObservation("x".repeat(2*1024*1024+1))).toMatchObject({ok:false,checkName:"observation size"});
  });
});

describe("versioned Vision prompt", () => {
  it("selects only one contract and hashes the actual bytes dispatched", async () => {
    const paths = appPaths(await trackTempDir("vision-v4-"));
    const resources = join(process.cwd(),"resources");
    const text = await readFile(join(resources,"agents","vision.md"),"utf8");
    const [legacy,physical] = text.split("\n<!-- yapexam:vision-contract-v4 -->\n");
    const v3 = await loadPagePrompt(paths,resources,"vision");
    const v4 = await loadPagePrompt(paths,resources,"vision",4);
    expect(v3).toMatchObject({text:legacy,promptHash:sha256(legacy!)});
    expect(v4).toMatchObject({text:physical,promptHash:sha256(physical!)});
    expect(v3.text).toContain("pageKind");
    const sample = JSON.parse(v4.text.split("```json")[1]!.split("```")[0]!);
    expect(parse(sample)).toEqual({ ok: true, value: sample });
    const stem = fragment({ printedLabel: "1", markdown: "1 Which number is even?" });
    const options = fragment({ markdown: "A 1   B 2   C 3   D 5", box: [.1, .3, .7, .12] });
    const grouped = wire([stem, options]);
    expect(parse(grouped)).toEqual({ ok: true, value: grouped });
    expect(v4.text).not.toContain("pageKind");
    expect(v4.text).not.toContain("previousOpenUnitId");
    expect(v4.text).not.toContain("stimulusOnly");
    expect(extractionVersionOf({})).toBe(3);
    expect(extractionVersionOf({extractionVersion:4})).toBe(4);
    expect(()=>extractionVersionOf({extractionVersion:5 as 4})).toThrow();
  });

  it("adds the MCQ instructions only to explicit v4 Objective scheme pages", async () => {
    const paths = appPaths(await trackTempDir("vision-mcq-"));
    const resources = join(process.cwd(), "resources");
    const extra = await readFile(join(resources, "agents", "vision-mcq.md"), "utf8");
    for (const version of [3, 4] as const) {
      const base = await loadPagePrompt(paths, resources, "vision", version);
      for (const paperType of [undefined, "auto", "subjective", "objective"] as const) {
        for (const slot of ["scheme", "question"] as const) {
          const prompt = await loadPagePrompt(paths, resources, "vision", version,
            usesObjectiveSchemePrompt(version, paperType, slot));
          const expected = version === 4 && paperType === "objective" && slot === "scheme"
            ? base.text + "\n" + extra : base.text;
          expect(prompt.text).toBe(expected);
          expect(prompt.promptHash).toBe(sha256(expected));
        }
      }
    }
  });

  it("keeps user Vision overrides and rejects empty or oversized combined MCQ instructions", async () => {
    const paths = appPaths(await trackTempDir("vision-mcq-user-"));
    const resources = join(process.cwd(), "resources");
    const dir = join(paths.userData, "agents");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "vision.md"), "legacy\n<!-- yapexam:vision-contract-v4 -->\ncustom");
    const load = () => loadPagePrompt(paths, resources, "vision", 4, true);
    expect(await load()).toMatchObject({ source: "user", text: expect.stringMatching(/^custom\n/) });
    for (const invalid of [" ", "x".repeat(MAX_PROMPT_BYTES)]) {
      await writeFile(join(dir, "vision-mcq.md"), invalid);
      await expect(load()).rejects.toThrow("Invalid MCQ prompt");
      expect((await loadPagePrompt(paths, resources, "vision", 4)).text).toBe("custom");
    }
  });

  it("keeps old user prompts usable for v3 and fails closed for unversioned v4 overrides", async () => {
    const paths = appPaths(await trackTempDir("vision-v4-user-"));
    const resources = join(process.cwd(),"resources");
    const dir = join(paths.userData,"agents");
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,"vision.md"),"legacy override");
    expect(await loadPagePrompt(paths,resources,"vision")).toMatchObject({text:"legacy override",source:"user"});
    await expect(loadPagePrompt(paths,resources,"vision",4)).rejects.toThrow("requested extraction contract");
    await writeFile(join(dir,"vision.md"),"legacy override\n<!-- yapexam:vision-contract-v4 -->\nphysical override");
    expect(await loadPagePrompt(paths,resources,"vision",4)).toMatchObject({text:"physical override",source:"user"});
  });
});

it("validates complete page sets and keeps evidence and diagnostics page-local", () => {
  const page = { pageNumber: 2, fragments: [fragment()], figures: [] };
  const other = { ...page, pageNumber: 7 };
  const batch = (pages: unknown[]) => parsePageBatchObservation(JSON.stringify({version:4, pages}), [2, 7]);
  expect(batch([other, page])).toEqual({ ok: true, value: new Map([[2, wire()], [7, wire()]]) });
  expect(batch([page]).ok).toBe(false);
  for (const invalid of [page, {...other, pageNumber: 3}, {...other, pageNumber: "7"},
    {...other, extra: true}, {...other, fragments: []},
    {...other, fragments: [fragment({box: [0,0,2,1]})]},
    {...other, fragments: [fragment({figureRefs:["unknown"]})]}]) expect(batch([page, invalid]).ok).toBe(false);
  for (const text of ["", "null", "{}"]) expect(parsePageBatchObservation(text, [2,7])).toMatchObject({code:"empty_model_result"});
  expect(parsePageBatchObservation(JSON.stringify({version:4, pages:[page,other], extra:true}), [2,7]).ok).toBe(false);
  expect(parsePageBatchObservation(" ".repeat(2097153), [2,7])).toMatchObject({checkName:"observation size"});
  expect(boundedValidationFeedback({checkName:"observation.box",fieldPath:"pages[0].secret"})).toBeUndefined();
});

it("appends batch instructions after Objective guidance and hashes overrides", async () => {
  const paths = appPaths(await trackTempDir("vision-batch-"));
  const resources = join(process.cwd(), "resources");
  const base = await loadPagePrompt(paths, resources, "vision", 4, true);
  const extra = await readFile(join(resources, "agents", "vision-batch.md"), "utf8");
  const load = () => loadPagePrompt(paths, resources, "vision", 4, true, true);
  expect(await load()).toMatchObject({text: base.text + "\n" + extra, promptHash: sha256(base.text + "\n" + extra)});
  const dir = join(paths.userData, "agents");
  await mkdir(dir, {recursive:true});
  await writeFile(join(dir, "vision-batch.md"), "custom");
  expect(await load()).toMatchObject({source:"user", promptHash:sha256(base.text + "\ncustom")});
  await writeFile(join(dir, "vision-batch.md"), "x".repeat(MAX_PROMPT_BYTES));
  await expect(load()).rejects.toThrow();
  expect(await loadPagePrompt(paths, resources, "vision", 4, true)).toEqual(base);
});
