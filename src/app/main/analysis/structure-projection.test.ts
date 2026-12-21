import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Harness, Tx } from "@earendil-works/pi-durable";
import type { Observation, PaperSlot, ManualQuestion, ManualScheme } from "@shared/analysis.js";
import { correctnessOnly, type GradableUnit } from "@shared/gradable-unit.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type ManifestDoc, type PageDoc } from "./analysis-docs.js";
import { bindPageObservation } from "./page-validation.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import { verifyStructure } from "./paper-structure-validation.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import { projectCommittedUnits, projectReviewRegions, reconcileStructure } from "./structure-projection.js";
import type { AssembledStructure, StructureOutput } from "./paper-structure-types.js";
import { repairKey } from "./manual-scheme.js";
import { pageKeyFor } from "./run-manifest.js";

const runId="projection-run";
const promptHash="a".repeat(64);
function page(slot:PaperSlot,labels:string[],amounts:number[],extra:Observation[]=[]):PageDoc{
  const pageKey=pageKeyFor(slot,1);
  const fragments:Observation[]=[...labels.map((label,i):Observation=>({
    printedLabel:label,markdown:slot==="question"?"Question "+label:"Rubric "+label,
    box:[.12,.13+i*.2,.7,.1],kind:"text",marks:{text:"["+amounts[i]+"]",amounts:[amounts[i]!]},
    requiresVisualGrading:false,figureRefs:[],
  })),...extra];
  return {...PageAnalysisDoc.definition.initial(pageKey),pageKey,slot,pageNumber:1,runId,attempts:1,
    status:"committed",committedAt:100,producer:"vision",pageKind:slot,extractionVersion:4,error:null,
    observation:bindPageObservation({version:4,fragments,figures:[]},{runId,slot,pageNumber:1,attempt:1})};
}
function fixture(withAnswerSpace=false){
  const pages=[page("question",["A","B"],[1,2],withAnswerSpace?[{
    printedLabel:null,markdown:"Answer:",box:[.12,.6,.7,.3],kind:"answer_space",marks:null,
    requiresVisualGrading:true,figureRefs:[],
  }]:[]),page("scheme",["A","B"],[1,2])];
  const manifest:ManifestDoc={...AnalysisManifestDoc.definition.initial(),runId,status:"complete",extractionVersion:4,
    pageKeys:pages.map(p=>p.pageKey),questionSha256:"qhash",schemeSha256:"shash"};
  const snapshot=buildStructureSnapshot({manifest,pages,pageCounts:{question:1,scheme:1},promptHash});
  const p:StructureOutput={version:5,inputDigest:snapshot.input.inputDigest,units:["A","B"].map((l,i)=>({
    label:l,question:["Q1."+(i+1)],scheme:["S1."+(i+1)],marks:i+1
  }))};
  if(withAnswerSpace)p.units[1]!.answerSpace=["Q1.3"];
  const v=verifyStructure(snapshot,JSON.stringify(p));
  expect(v.errors).toEqual([]);
  const projection=reconcileStructure(null,assembleStructure(snapshot,v.verified));
  const current:ManifestDoc={...manifest,structure:{state:"ready",code:null,canRetry:false,inputDigest:projection.inputDigest,
    promptHash,routeHash:"rhash",pageCounts:{question:1,scheme:1},projection}};
  const manual=new Map<string,{correction:ManualScheme;questionSha256:string;schemeSha256:string}>();
  const snapshotDoc=vi.fn(async (_token:unknown,key:string)=>manual.get(key));
  const harness={snapshot:snapshotDoc} as unknown as Harness;
  return {pages,current,projection,snapshot,p,manual,harness,snapshotDoc};
}
const revised=(p:AssembledStructure,digest="b".repeat(64)):AssembledStructure=>({...structuredClone(p),inputDigest:digest});
const markConflict=(u:GradableUnit)=>({...u,unitId:"merge",fragments:[...u.fragments]});
describe("Objective answer tables", () => {
  function table(paperType: "auto" | "objective" | "subjective" = "objective", {
    questionMarks = null as Observation["marks"], schemeMarks = null as Observation["marks"],
    defaultMcqMarks = null as number | null, required = false, extra = "",
  } = {}) {
    const { current: original, harness, manual } = fixture();
    const observation = (printedLabel: string | null, markdown: string): Observation =>
      ({ printedLabel, markdown, box: [.1,.1,.7,.1], kind: "text", marks: null, requiresVisualGrading: false, figureRefs: [] });
    const pages = [page("question", [], [], ["8.", "10.", "15.", "16."].map((l, i) =>
      ({ ...observation(l, l + " Select A B C"), box: [.1,.1+i*.2,.7,.1] as Observation["box"],
        marks: i === 0 ? questionMarks : null }))),
      page("scheme", [], [], [{ ...observation(null, "8. A\n10. B/A\n15. ~~A~~ B\n16. C" + extra), marks: schemeMarks }])];
    const manifest: ManifestDoc = { ...original, paperType, ...(defaultMcqMarks === null ? {} : {
      schemaSnapshot: { schemaId: "test", digest: "schema-hash", body: "Guide", language: "en",
        source: "bundled", defaultMcqMarks, requireMaximumMarks: required },
    }) };
    const snapshot = buildStructureSnapshot({ manifest, pages, pageCounts: {question:1,scheme:1}, promptHash });
    const units = ["8.", "10.", "15.", "16."].map((label,i) => {
      const question = ["Q1."+(i+1)];
      return { label, question, scheme: ["S1.1"], marks: i===3 ? 2 : null,
        choice: { options: [..."ABC"].map(id=>({id,sources:question})), key: {id:"ABBC"[i],source:"S1.1"} } };
    });
    const { verified } = verifyStructure(snapshot, JSON.stringify({version:5,inputDigest:snapshot.input.inputDigest,units}));
    const projection = assembleStructure(snapshot, verified);
    const current: ManifestDoc = { ...manifest, structure: {
      ...manifest.structure!, inputDigest: projection.inputDigest, projection, state: "review" } };
    return { current, harness, pages, verified, projection, manual };
  }
  function schemeCover() {
    const {current, harness, pages, p, manual} = fixture();
    pages[1] = page("scheme", [], [], [{ printedLabel:null, markdown:"Marking scheme", box:[.1,.1,.5,.1],
      kind:"heading", marks:null, requiresVisualGrading:false, figureRefs:[] }]);
    const snap = buildStructureSnapshot({manifest:current, pages, pageCounts:{question:1,scheme:1}, promptHash});
    const proposal = {...p, inputDigest:snap.input.inputDigest, units:p.units.map(u => ({...u, scheme:[]}))};
    const projection = assembleStructure(snap, verifyStructure(snap, JSON.stringify(proposal)).verified);
    const settled: ManifestDoc = {...current, structure:{...current.structure!, state:"review", inputDigest:projection.inputDigest, projection}};
    return {settled, pages, harness, manual, projection};
  }
  it("clears question-only pairing after manual schemes replace missing cover matches", async () => {
    const {settled, pages, harness, manual} = schemeCover();
    const result = await projectCommittedUnits(settled, pages, harness, ctx);
    expect(result.units.map(u => u.schemeRegions)).toEqual([[],[]]);
    expect(projectReviewRegions(settled, result.units)).toEqual([]);
    expect(result.pairing).toMatchObject({status:"suspicious", reasons:["question_only"]});
    for (const unit of result.units) {
      manual.set(repairKey(runId, unit.unitId), {questionSha256:"qhash", schemeSha256:"shash",
        correction:{revision:"manual", entry:"text", regions:[], requiresVisualGrading:false,
          content:{schemeText:"Manual rubric", schemeMaxMarks:unit.marks!.questionMaximum}}});
    }
    const repaired = await projectCommittedUnits(settled, pages, harness, ctx);
    expect(repaired.pairing).toMatchObject({status:"paired", reasons:[]});
  });
  it("returns unknown after removing every question from a suspicious projection", async () => {
    const {settled, pages, harness, projection} = schemeCover();
    expect(projection.pairing).toBe("suspicious");
    projection.reviewRegions.push({fragmentId:"unassigned", slot:"scheme", pageKey:pageKeyFor("scheme",1),
      box:[.1,.1,.5,.1], reason:"identity_conflict", candidateUnitIds:[]});
    const removedUnitIds = projection.units.map(u => u.unitId);
    const result = await projectCommittedUnits({...settled, removedUnitIds}, pages, harness, ctx);
    expect(result.units).toEqual([]);
    expect(result.pairing).toMatchObject({status:"unknown", reasons:[]});
  });
  it("clears group_unresolved when a manual scheme covers the review region", async () => {
    const {current, pages, projection, harness, manual} = fixture();
    const unit = projection.units[0]!;
    const {box} = unit.schemeRegions![0]!;
    projection.pairing = "suspicious";
    projection.reviewRegions.push({fragmentId:"unassigned", slot:"scheme", pageKey:pageKeyFor("scheme",1), box,
      reason:"identity_conflict", candidateUnitIds:[unit.unitId]});
    const before = await projectCommittedUnits(current, pages, harness, ctx);
    expect(before.pairing).toMatchObject({status:"suspicious", reasons:["group_unresolved"]});
    manual.set(repairKey(runId, unit.unitId), {questionSha256:"qhash", schemeSha256:"shash",
      correction:{revision:"manual", regions:[{pageNumber:1, box}], requiresVisualGrading:false,
        content:{schemeText:"Manual rubric", schemeMaxMarks:1}}});
    const repaired = await projectCommittedUnits(current, pages, harness, ctx);
    expect(repaired.pairing).toMatchObject({status:"paired", reasons:[]});
  });
  it("distinguishes an incomplete linked rubric from an unmatched scheme", async () => {
    const {current, pages, projection, harness} = fixture();
    projection.units[0]!.rubric!.completeness = "incomplete";
    projection.pairing = "suspicious";
    const result = await projectCommittedUnits(current, pages, harness, ctx);
    expect(result.units[0]!.schemeRegions).toHaveLength(1);
    expect(result.pairing).toMatchObject({status:"suspicious", reasons:["scheme_incomplete"]});
  });
  it.each(["region", "unit"])("retains the unresolved reason for a real %s conflict", async kind => {
    const {current, harness, pages, projection} = fixture();
    projection.pairing = "suspicious";
    const u = projection.units[0]!;
    if (kind === "unit") u.structureReview = "identity_conflict";
    else projection.reviewRegions.push({fragmentId:"unassigned", slot:"question", pageKey:"q:01",
      box:[.1,.8,.5,.1], reason:"identity_conflict", candidateUnitIds:[u.unitId]});
    const result = await projectCommittedUnits(current, pages, harness, ctx);
    expect(result.pairing.reasons).toEqual(["group_unresolved"]);
  });
  it("keeps explicit marks, isolates alternatives, and scores an explicit correction", async () => {
    const f = table();
    const result = await projectCommittedUnits(f.current, f.pages, f.harness, ctx);
    expect(result.pairing).toMatchObject({status:"suspicious", reasons:["scheme_incomplete"]});
    expect(result.units.map(u => [u.choice?.key?.id, u.marks?.maximum, u.marks?.source])).toEqual([
      ["A",null,"unknown"], [undefined,null,"unknown"], ["B",null,"unknown"], ["C",2,"scheme"]]);
    expect(result.units[0]!.rubric?.marks.schemeMaximum).toBeNull();
    expect(result.units[0]!.rubric?.schemeText).toContain("16. C");
  });
  it("recovers older runs only with the original correction proposal and matching digest", async () => {
    const f = table();
    const corrected = f.projection.units[2]!;
    delete corrected.choice!.key;
    for (const u of f.projection.units.slice(0,3)) {
      for (const marks of [u.marks!,u.rubric!.marks]) Object.assign(marks,{maximum:null,status:"unknown",source:"unknown"});
    }
    const record = { runId, inputDigest:f.projection.inputDigest, verified:f.verified };
    const read = (inputDigest: string) => {
      const harness = { snapshot: vi.fn().mockResolvedValueOnce({ ...record, inputDigest }) } as unknown as Harness;
      return projectCommittedUnits(f.current, f.pages, harness, ctx);
    };
    const units = (await read(f.projection.inputDigest)).units;
    expect(units[0]!.marks?.source).toBe("unknown");
    expect(units[2]!.choice?.key?.id).toBe("B");
    expect(corrected.choice?.key).toBeUndefined();
    expect((await read("stale")).units[2]!.marks?.maximum).toBeNull();
  });
  it("withholds practice scoring for an observed allocation or a lost source key", async () => {
    const f = table();
    const legacy = f.projection.units[0]!;
    for (const marks of [legacy.marks!, legacy.rubric!.marks]) Object.assign(marks, { maximum: 1, status: "resolved", source: "practice" });
    expect((await projectCommittedUnits(f.current, f.pages, f.harness, ctx)).units[0]!.marks?.source).toBe("practice");
    const question = f.pages[0]!.observation!.fragments[0]!;
    question.marks = { text: "[?]", amounts: [] };
    const first = (await projectCommittedUnits(f.current, f.pages, f.harness, ctx)).units[0]!;
    expect(first.marks?.maximum).toBeNull();
    expect(first.maximumRequired).toBe(true);
    expect(first.choice?.key?.id).toBe("A");
    question.marks = null;
    f.pages[1]!.observation!.fragments[0]!.markdown += "\n8. C";
    const duplicate = (await projectCommittedUnits(f.current, f.pages, f.harness, ctx)).units[0]!;
    expect(duplicate.marks?.maximum).toBeNull();
    expect(duplicate.choice?.key).toBeUndefined();
  });
  it.each(["auto","objective"] as const)("rechecks a now-disputed automatic key on %s reopen", async mode => {
    const f = table(mode, { extra: "\n| 8 | A/C |" });
    const first = f.projection.units[0]!;
    first.choice!.key = { id: "A", source: first.schemeRegions![0]!.fragmentId! }; // persisted by an older version
    const reopened = (await projectCommittedUnits(f.current, f.pages, f.harness, ctx)).units;
    expect(reopened[0]!.choice?.key).toBeUndefined();
    expect(reopened[3]!.choice?.key?.id).toBe("C");
  });
  it("recovers completeness on reopen for verified MCQs sharing a table with an [UNREADABLE] sibling", async () => {
    const f = table("objective", { extra: "\n9. [UNREADABLE]" });
    // Simulate an older persisted projection that marked every row in the shared table incomplete.
    for (const u of f.projection.units) u.rubric!.completeness = "incomplete";
    const reopened = (await projectCommittedUnits(f.current, f.pages, f.harness, ctx)).units;
    expect(reopened.map(u => [u.printedUnitId, u.choice?.key?.id, u.rubric?.completeness])).toEqual([
      ["8.", "A", "complete"],
      ["10.", undefined, "incomplete"],
      ["15.", "B", "complete"],
      ["16.", "C", "complete"],
    ]);
    // Unlabelled [UNREADABLE] in the table still fails closed on reopen.
    f.pages[1]!.observation!.fragments[0]!.markdown += "\n[UNREADABLE]";
    const unlabelled = (await projectCommittedUnits(f.current, f.pages, f.harness, ctx)).units;
    expect(unlabelled.every(u => u.rubric?.completeness === "incomplete")).toBe(true);
  });
  it.each([
    { mode: "auto", questionMarks: { text: "[? marks]", amounts: [] }, schemeMarks: null, expected: null },
    { mode: "objective", questionMarks: null, schemeMarks: { text: "[1 or 3 marks]", amounts: [1, 3] }, expected: null },
    { mode: "auto", questionMarks: null, schemeMarks: null, expected: 2 },
    { mode: "objective", questionMarks: null, schemeMarks: null, expected: 2 },
  ] as const)("keeps %o mark evidence separate when applying a key-only edit", async ({ mode, questionMarks, schemeMarks, expected }) => {
    const f = table(mode, { questionMarks: questionMarks ? structuredClone({ ...questionMarks, amounts: [...questionMarks.amounts] }) : null,
      schemeMarks: schemeMarks ? structuredClone({ ...schemeMarks, amounts: [...schemeMarks.amounts] }) : null, defaultMcqMarks: 2, required: true });
    const read = async () => (await projectCommittedUnits(f.current, f.pages, f.harness, ctx)).units[0]!;
    const first = await read();
    expect(first.marks?.maximum).toBe(expected);
    const content = { schemeText: "B", schemeMaxMarks: null as number | null };
    f.manual.set(repairKey(runId, first.unitId), { questionSha256: "qhash", schemeSha256: "shash",
      correction: { revision: "key-edit", entry: "choice", content, regions: [], requiresVisualGrading: false } });
    const repaired = await read();
    expect(repaired.choice?.key?.id).toBe("B");
    expect(repaired.marks?.maximum).toBe(expected);
    expect(correctnessOnly(repaired)).toBe(false);
    content.schemeMaxMarks = 3;
    expect((await read()).marks?.maximum).toBe(3);
  });
  it.each([false,true])("withholds correctness-only grading for printed uncertainty (old projection: %s)", async legacy => {
    const f = table("auto",{ questionMarks:{text:"[? marks]",amounts:[]}, defaultMcqMarks:2 });
    const unit = f.projection.units[0]!;
    if (legacy) delete unit.maximumRequired;
    f.manual.set(repairKey(runId,unit.unitId),{questionSha256:"qhash",schemeSha256:"shash",
      correction:{revision:"key",entry:"choice",content:{schemeText:"B",schemeMaxMarks:null},regions:[],requiresVisualGrading:false}});
    const repaired = (await projectCommittedUnits(f.current,f.pages,f.harness,ctx)).units[0]!;
    expect(repaired.marks?.maximum).toBeNull();
    expect(correctnessOnly(repaired)).toBe(false);
  });
  it("keeps the Auto composer on a fixed reported MCQ but requires a new key", async () => {
    const f = table("auto", { defaultMcqMarks: 1 });
    const { unitId, fragments } = f.projection.units[0]!;
    const inputDigest = f.projection.inputDigest;
    const record = { runId, questionSha256: "qhash", schemeSha256: "shash", revision: "fix",
      structureInputDigest: inputDigest,
      correction: { revision: "fix", unitId, originalUnitId: unitId, contextComplete: true,
        content: { printedUnitId: "8.", questionText: "Re-read: select A, B or C.", questionMarks: null },
        regions: [{ pageNumber: 1, box: fragments[0]!.box }], stimulusRegions: [], requiresVisualGrading: false } };
    const current = { ...f.current, questionRepairs: { [unitId]: record } };
    const read = async (manifest: ManifestDoc = current) => (await projectCommittedUnits(manifest, f.pages, f.harness, ctx)).units[0]!;
    const fixed = await read();
    expect(fixed.structureReview).toBeUndefined();
    expect(fixed.choice).toEqual({ options: [] });
    f.manual.set(repairKey(runId, unitId), { questionSha256: "qhash", schemeSha256: "shash",
      correction: { revision: "key", entry: "choice", content: { schemeText: "C", schemeMaxMarks: null },
        regions: [], requiresVisualGrading: false } });
    expect((await read()).choice?.key?.id).toBe("C");
    f.manual.clear();
    const restored = await read({ ...current, questionRepairs: { [unitId]: { ...record, revision: "restore", correction: null } } });
    expect(restored.choice?.key?.id).toBe("A");
  });
  it.each(["auto","subjective"] as const)("leaves unallocated %s questions unresolved", async mode => {
    const f = table(mode);
    const result = await projectCommittedUnits(f.current, f.pages, f.harness, ctx);
    expect(result.units[0]!.marks?.maximum).toBeNull();
    expect(result.units[2]!.choice?.key).toBeUndefined();
  });
});

describe("committed v4 projection and answer identity",()=>{
  it.each(["scheme", "marks"] as const)("keeps a grounded question answerable and repairs missing %s", async missing => {
    const f=fixture();
    const proposal=structuredClone(f.p);
    if(missing==="scheme")proposal.units[0]!.scheme=[];
    else proposal.units[0]!.marks=null;
    const result=assembleStructure(f.snapshot,verifyStructure(f.snapshot,JSON.stringify(proposal)).verified);
    const manifest={...f.current,structure:{...f.current.structure!,state:"review" as const,projection:result}};
    const before=await projectCommittedUnits(manifest,f.pages,f.harness,ctx);
    const first=before.units[0]!;
    expect(first.structureReview).toBeUndefined();
    expect(first.unitId).toBe(f.projection.units[0]!.unitId);
    expect(first.questionClosed).toBe(true);
    expect(result.pairing).toBe(missing === "scheme" ? "suspicious" : "paired");
    expect(projectReviewRegions(manifest,before.units)).toEqual([]);
    if(missing==="scheme")expect(first.rubric?.completeness).toBe("incomplete");
    else expect(first.marks?.status).toBe("unknown");
    f.manual.set(repairKey(runId,first.unitId),{questionSha256:"qhash",schemeSha256:"shash",
      correction:{revision:"ms1",content:{schemeText:"Explicit selected rubric.",schemeMaxMarks:1},
        regions:[{pageNumber:1,box:f.projection.units[0]!.schemeRegions![0]!.box}],requiresVisualGrading:false}});
    const repaired=(await projectCommittedUnits(manifest,f.pages,f.harness,ctx)).units[0]!;
    expect(repaired.structureReview).toBeUndefined();
    expect(repaired.rubric?.completeness).toBe("complete");
    expect(repaired.marks?.maximum).toBe(1);
    expect(repaired.requiresVisualGrading).toBe(false);
  });
  it("accepts a direct key on a manually added Objective question without inventing marks", async () => {
    const f = fixture(), unitId = "added";
    const question: ManualQuestion = { revision: "fix", unitId, originalUnitId: null, contextComplete: true,
      content: { printedUnitId: "3", questionText: "Choose A or B", questionMarks: null },
      regions: [{ pageNumber: 1, box: [.12, .65, .7, .1] }], stimulusRegions: [], requiresVisualGrading: false };
    const sources = { questionSha256: "qhash", schemeSha256: "shash" };
    const manifest: ManifestDoc = { ...f.current, paperType: "objective", questionRepairs: {
      [unitId]: { runId, ...sources, revision: question.revision, correction: question, structureInputDigest: f.projection.inputDigest },
    }};
    const added = async (schemaSnapshot = manifest.schemaSnapshot) =>
      (await projectCommittedUnits({ ...manifest, schemaSnapshot }, f.pages, f.harness, ctx)).units.find(u => u.unitId === unitId)!;
    const before = await added();
    expect(before.structureReview).toBe("manual_scheme_required");
    f.manual.set(repairKey(runId, unitId), { ...sources, correction: { revision: "key", entry: "choice",
      content: { schemeText: "B", schemeMaxMarks: null }, regions: [], requiresVisualGrading: false } });
    const repaired = await added();
    expect(repaired.structureReview).toBeUndefined();
    expect(repaired.choice?.key?.id).toBe("B");
    expect(repaired.choiceAnswerRevision).toBe(before.structureRevision);
    expect(correctnessOnly(repaired)).toBe(true);
    const strict = { schemaId: "test", digest: "schema-hash", body: "Guide", language: "en",
      source: "bundled" as const, requireMaximumMarks: true };
    const required = await added(strict);
    expect(required.maximumRequired).toBe(true);
    expect(correctnessOnly(required)).toBe(false);
    expect(required.choice?.key).toBeUndefined();
    const withDefault = await added({ ...strict, defaultMcqMarks: 3 });
    expect(withDefault).toMatchObject({ choice: { key: { id: "B" } }, marks: { source: "schema", maximum: 3 } });
    question.contextComplete = false;
    const incomplete = await added();
    expect(incomplete.structureReview).toBe("manual_context_incomplete");
    expect(incomplete.choice?.key).toBeUndefined();
  });
  it.each(["question", "scheme"] as const)("recovers schema defaults after clearing an incorrect %s allocation", async side => {
    const f = fixture();
    const unit = f.projection.units[0]!;
    const { unitId } = unit;
    const manifest = { ...f.current };
    manifest.schemaSnapshot = { schemaId: "test", digest: "schema-hash", body: "Guide", language: "en",
      source: "bundled", defaultMarks: 3, defaultMcqMarks: 2 };
    if (side === "question") {
      for (const marks of [unit.marks!, unit.rubric!.marks])
        Object.assign(marks, { questionMaximum: 1, schemeMaximum: null, source: "question" });
      manifest.questionRepairs = { [unitId]: { runId, questionSha256: "qhash", schemeSha256: "shash", revision: "fix",
        structureInputDigest: f.projection.inputDigest, correction: { revision: "fix", unitId, originalUnitId: unitId,
          contextComplete: true, content: { printedUnitId: unit.printedUnitId!, questionText: "Revised", questionMarks: null },
          regions: [{ pageNumber: 1, box: unit.fragments[0]!.box }], stimulusRegions: [], requiresVisualGrading: false } } };
    } else {
      manifest.paperType = "objective";
      f.manual.set(repairKey(runId, unitId), { questionSha256: "qhash", schemeSha256: "shash",
        correction: { revision: "fix", content: { schemeText: "Revised", schemeMaxMarks: null },
          regions: [{ pageNumber: 1, box: unit.schemeRegions![0]!.box }], requiresVisualGrading: false } });
    }
    const repaired = (await projectCommittedUnits(manifest, f.pages, f.harness, ctx)).units[0]!;
    const expected = { status: "resolved", source: "schema", maximum: side === "question" ? 3 : 2,
      schemeMaximum: null, questionMaximum: null };
    expect(repaired.marks).toMatchObject(expected);
    expect(repaired.rubric?.marks).toMatchObject(expected);
    expect(repaired.structureReview).toBeUndefined();
  });
  it("keeps exact canonical source association despite new structure/rubric revision; no provider or scheduler needed",async()=>{
    const f=fixture(),before=await projectCommittedUnits(f.current,f.pages,f.harness,ctx);
    const updated=revised(f.projection);
    updated.units[0]!.unitId="new-key-from-proposal";
    updated.units[0]!.rubric!.unitId="new-key-from-proposal";
    updated.sourceToUnit[updated.units[0]!.fragments[0]!.fragmentId!]="new-key-from-proposal";
    const reconciled=reconcileStructure(f.projection,updated);
    expect(reconciled.units.map(u=>u.unitId)).toEqual(f.projection.units.map(u=>u.unitId));
    expect(reconciled.units[0]!.rubric!.unitId).toBe(f.projection.units[0]!.unitId);
    const current={...f.current,structure:{...f.current.structure!,inputDigest:updated.inputDigest,projection:reconciled}};
    const after=await projectCommittedUnits(current,f.pages,f.harness,ctx);
    expect(after.units[0]!.unitId).toBe(before.units[0]!.unitId);
    expect(after.units[0]!.structureRevision).not.toBe(before.units[0]!.structureRevision);
    expect(f.snapshotDoc).toHaveBeenCalledTimes(4);
  });
  it("projects the same writable evidence from a transaction document proxy",async()=>{
    const f=fixture(true);
    const before=await projectCommittedUnits(f.current,f.pages,f.harness,ctx);
    const proxy=<T extends object>(value:T):T=>new Proxy(value,{get(target,key,receiver){
      const child=Reflect.get(target,key,receiver);
      return child!==null&&typeof child==="object"?proxy(child):child;
    }});
    const tx={doc:async()=>undefined} as unknown as Tx;
    const after=await projectCommittedUnits(proxy(f.current),f.pages.map(proxy),f.harness,ctx,tx);
    expect(after).toEqual(before);
  });
  it("keeps old answer IDs on ambiguous merge, prevents any new merged target, and retains review evidence across retries",()=>{
    const {projection}=fixture(),[a,b]=projection.units;
    const joined=markConflict(a!);joined.fragments.push(...b!.fragments);
    const next=revised(projection);next.units=[joined];next.sourceToUnit=Object.fromEntries(joined.fragments.map(f=>[f.fragmentId!,joined.unitId]));
    const result=reconcileStructure(projection,next);
    expect(result.units.map(u=>u.unitId)).toEqual([a!.unitId,b!.unitId]);
    expect(result.units.every(u=>u.structureReview==="identity_conflict"&&!u.rubric)).toBe(true);
    expect(result.sourceToUnit).toEqual({});
    expect(result.reviewRegions.filter(r=>r.slot==="question").map(r=>r.fragmentId).sort()).toEqual(joined.fragments.map(f=>f.fragmentId).sort());
    expect(result.pairing).toBe("suspicious");
    const again=reconcileStructure(result,revised(projection,"c".repeat(64)));
    expect(again.units.every(u=>u.structureReview==="identity_conflict")).toBe(true);
    expect(again.sourceToUnit).toEqual({});
  });
  it("preserves a joint old answer on a split rather than migrating it into either child",()=>{
    const {projection}=fixture(),[a,b]=projection.units;
    const previous=revised(projection,"d".repeat(64));
    const combined={...a!,unitId:"old-joint",fragments:[...a!.fragments,...b!.fragments]};
    previous.units=[combined];previous.sourceToUnit=Object.fromEntries(combined.fragments.map(f=>[f.fragmentId!,combined.unitId]));
    const result=reconcileStructure(previous,revised(projection));
    expect(result.units.map(u=>[u.unitId,u.structureReview])).toEqual([["old-joint","identity_conflict"]]);
    expect(result.sourceToUnit).toEqual({});
    expect(result.reviewRegions.filter(r=>r.slot==="question").every(r=>r.candidateUnitIds.includes("old-joint"))).toBe(true);
  });
  it("does not permanently poison an unchanged answer when a preflight failure temporarily yields only review",()=>{
    const {projection}=fixture();
    const failed=revised(projection);failed.units=[];failed.sourceToUnit={};failed.groups=[];
    const review=reconcileStructure(projection,failed);
    expect(review.units.every(u=>u.structureReview==="source_unverified")).toBe(true);
    const recovered=reconcileStructure(review,revised(projection,"e".repeat(64)));
    expect(recovered.units.map(u=>u.unitId)).toEqual(projection.units.map(u=>u.unitId));
    expect(recovered.units.every(u=>!u.structureReview)).toBe(true);
  });
  it("withholds pending structure and refuses changed exact automatic source geometry on read",async()=>{
    const f=fixture();
    const pending={...f.current,status:"running" as const,structure:{...f.current.structure!,state:"structuring" as const}};
    expect((await projectCommittedUnits(pending,f.pages,f.harness,ctx)).units).toEqual([]);
    expect(f.snapshotDoc).not.toHaveBeenCalled();
    const pages=structuredClone(f.pages);
    pages[0]!.observation!.fragments[0]!.box[0]+=.001;
    const {units}=await projectCommittedUnits(f.current,pages,f.harness,ctx);
    expect(units[0]?.structureReview).toBe("stale_source");expect(units[0]?.rubric).toBeUndefined();
    expect(units[1]?.structureReview).toBeUndefined();
  });
  it("checks automatic answer-space geometry and classification without including it in the answer identity",async()=>{
    const f=fixture(true),b=f.projection.units[1]!;
    const valid=await projectCommittedUnits(f.current,f.pages,f.harness,ctx);
    expect(valid.units[1]?.answerSpaces).toEqual(b.answerSpaces);
    expect(valid.units[1]?.requiresVisualGrading).toBe(true);
    const without=revised(f.projection);delete without.units[1]!.answerSpaces;
    expect(reconcileStructure(f.projection,without).units[1]?.unitId).toBe(b.unitId);
    for(const change of [(p:PageDoc)=>{p.observation!.fragments[2]!.box[0]+=.001;},
      (p:PageDoc)=>{p.observation!.fragments[2]!.requiresVisualGrading=false;}]){
      const pages=structuredClone(f.pages);change(pages[0]!);
      const {units}=await projectCommittedUnits(f.current,pages,f.harness,ctx);
      expect(units[0]?.structureReview).toBeUndefined();
      expect(units[1]?.structureReview).toBe("stale_source");
      expect(units[1]?.answerSpaces).toBeUndefined();expect(units[1]?.rubric).toBeUndefined();
    }
  });
  it("inherits an omitted manual answer space, clears an explicit empty selection, and projects a validated replacement",async()=>{
    const f=fixture(true),b=f.projection.units[1]!;
    const correction:ManualQuestion={revision:"fix1",unitId:b.unitId,originalUnitId:b.unitId,contextComplete:true,
      content:{printedUnitId:b.printedUnitId!,questionText:"Corrected prompt",questionMarks:2},
      regions:[{pageNumber:1,box:b.fragments[0]!.box}],stimulusRegions:[],requiresVisualGrading:false};
    const project=async(answerSpaceRegions:ManualQuestion["answerSpaceRegions"])=>{
      const manifest={...f.current,questionRepairs:{[b.unitId]:{runId,questionSha256:"qhash",schemeSha256:"shash",revision:"fix1",
        correction:{...correction,...(answerSpaceRegions!==undefined?{answerSpaceRegions}:{})},structureInputDigest:f.projection.inputDigest}}};
      return (await projectCommittedUnits(manifest,f.pages,f.harness,ctx)).units[1]!;
    };
    const inherited=await project(undefined);
    expect(inherited.answerSpaces).toEqual(b.answerSpaces);expect(inherited.questionRequiresVisualGrading).toBe(true);
    expect((await project([])).answerSpaces).toEqual([]);
    const replaced=await project([{pageNumber:1,box:[.15,.65,.6,.2]}]);
    expect(replaced.unitId).toBe(b.unitId);
    expect(replaced.answerSpaces).toEqual([{pageKey:"q:01",pageNumber:1,box:[.15,.65,.6,.2],requiresVisualGrading:true}]);
    expect(replaced.structureReview).toBeUndefined();
    const overlap=await project([{pageNumber:1,box:f.projection.units[0]!.fragments[0]!.box}]);
    expect(overlap.structureReview).toBe("identity_conflict");
  });
  it.each(["identity_conflict","stale_source","source_unverified"])("does not let an inactive automatic %s placeholder block a manual answer space",async structureReview=>{
    const f=fixture(),a=f.projection.units[0]!,b=f.projection.units[1]!;
    a.structureReview=structureReview;
    const correction:ManualQuestion={revision:"fix1",unitId:b.unitId,originalUnitId:b.unitId,contextComplete:true,
      content:{printedUnitId:b.printedUnitId!,questionText:"Corrected prompt",questionMarks:2},
      regions:[{pageNumber:1,box:b.fragments[0]!.box}],stimulusRegions:[],requiresVisualGrading:false,
      answerSpaceRegions:[{pageNumber:1,box:a.fragments[0]!.box}]};
    const manifest={...f.current,questionRepairs:{[b.unitId]:{runId,questionSha256:"qhash",schemeSha256:"shash",
      revision:"fix1",correction,structureInputDigest:f.projection.inputDigest}}};
    const {units}=await projectCommittedUnits(manifest,f.pages,f.harness,ctx);
    expect(units[0]?.structureReview).toBe(structureReview);
    expect(units[1]?.structureReview).toBeUndefined();
    expect(units[1]?.answerSpaces?.[0]?.box).toEqual(a.fragments[0]!.box);
  });
  it("keeps explicit manual correction authoritative without matching repeated printed labels",async()=>{
    const f=fixture(),a=f.projection.units[0]!,b=f.projection.units[1]!;
    const correction:ManualQuestion={revision:"fix1",unitId:a.unitId,originalUnitId:a.unitId,contextComplete:true,
      content:{printedUnitId:b.printedUnitId!,questionText:"Edited wording",questionMarks:1},
      regions:[{pageNumber:1,box:a.fragments[0]!.box}],stimulusRegions:[],requiresVisualGrading:false};
    const manifest={...f.current,questionRepairs:{[a.unitId]:{runId,questionSha256:"qhash",schemeSha256:"shash",revision:"fix1",correction,structureInputDigest:f.projection.inputDigest}}};
    const without=await projectCommittedUnits(manifest,f.pages,f.harness,ctx);
    expect(without.units[0]).toMatchObject({unitId:a.unitId,printedUnitId:b.printedUnitId,questionText:"Edited wording",structureReview:"manual_scheme_required"});
    expect(without.units[0]?.rubric).toBeUndefined();expect(without.units[1]?.unitId).toBe(b.unitId);
    f.manual.set(repairKey(runId,a.unitId),{questionSha256:"qhash",schemeSha256:"shash",
      correction:{revision:"ms1",content:{schemeText:"Explicit selected rubric.",schemeMaxMarks:1},
        regions:[{pageNumber:1,box:f.projection.units[0]!.schemeRegions![0]!.box}],requiresVisualGrading:true}});
    const repaired=await projectCommittedUnits(manifest,f.pages,f.harness,ctx);
    expect(repaired.units[0]?.structureReview).toBeUndefined();
    expect(repaired.units[0]?.unitId).toBe(a.unitId);
    expect(repaired.units[0]?.rubric?.schemeText).toBe("Explicit selected rubric.");
    expect(repaired.units[0]?.requiresVisualGrading).toBe(true);
    expect(repaired.units[0]?.structureRevision).not.toBe(without.units[0]?.structureRevision);
    expect(manifest.structure?.projection?.units[0]?.printedUnitId).toBe("A");
  });
  it("leaves an independently overlapping manual question in review even after applying a scheme",async()=>{
    const f=fixture(),a=f.projection.units[0]!,b=f.projection.units[1]!;
    const correction:ManualQuestion={revision:"fix1",unitId:a.unitId,originalUnitId:a.unitId,contextComplete:true,
      content:{printedUnitId:"Different",questionText:"Edited wording",questionMarks:2},
      regions:[{pageNumber:1,box:b.fragments[0]!.box}],stimulusRegions:[],requiresVisualGrading:false};
    f.manual.set(repairKey(runId,a.unitId),{questionSha256:"qhash",schemeSha256:"shash",
      correction:{revision:"ms1",content:{schemeText:"Manual scheme",schemeMaxMarks:2},regions:[{pageNumber:1,box:b.schemeRegions![0]!.box}],requiresVisualGrading:false}});
    const manifest={...f.current,questionRepairs:{[a.unitId]:{runId,questionSha256:"qhash",schemeSha256:"shash",revision:"fix1",correction,structureInputDigest:f.projection.inputDigest}}};
    const {units}=await projectCommittedUnits(manifest,f.pages,f.harness,ctx);
    expect(units[0]?.structureReview).toBe("identity_conflict");expect(units[1]?.structureReview).toBeUndefined();
  });
  it("hides only review regions fully covered by a resolved explicit manual repair",()=>{
    const f=fixture(),unit=f.projection.units[0]!;
    const region={fragmentId:unit.fragments[0]!.fragmentId!,slot:"question" as const,pageKey:"q:01",box:unit.fragments[0]!.box,
      reason:"identity_conflict",candidateUnitIds:[unit.unitId]};
    const manifest={...f.current,structure:{...f.current.structure!,state:"review" as const,
      projection:{...f.projection,reviewRegions:[region]}}};
    expect(projectReviewRegions(manifest,[unit])).toEqual([region]);
    const manualQuestion:ManualQuestion={revision:"fix",unitId:unit.unitId,originalUnitId:unit.unitId,contextComplete:true,
      content:{printedUnitId:"A",questionText:"Fixed",questionMarks:1},regions:[{pageNumber:1,box:region.box}],
      stimulusRegions:[],requiresVisualGrading:false};
    expect(projectReviewRegions(manifest,[{...unit,manualQuestion}])).toEqual([]);
    expect(projectReviewRegions(manifest,[{...unit,manualQuestion,structureReview:"manual_scheme_required"}])).toEqual([{...region,reason:"manual_scheme_required"}]);
    expect(projectReviewRegions(manifest,[{...unit,unitId:"unrelated",manualQuestion}])).toEqual([region]);
  });
  it("blocks a newly verified address that overlaps a previously repaired manual question until the conflict is resolved",async()=>{
    const f=fixture(),a=f.projection.units[0]!;
    const manualId="manual-kept";
    const correction:ManualQuestion={revision:"old-fix",unitId:manualId,originalUnitId:null,contextComplete:true,
      content:{printedUnitId:"A",questionText:"Manually recovered question",questionMarks:1},
      regions:[{pageNumber:1,box:a.fragments[0]!.box}],stimulusRegions:[],requiresVisualGrading:false};
    f.manual.set(repairKey(runId,manualId),{questionSha256:"qhash",schemeSha256:"shash",
      correction:{revision:"ms1",content:{schemeText:"Explicit rubric",schemeMaxMarks:1},
        regions:[{pageNumber:1,box:a.schemeRegions![0]!.box}],requiresVisualGrading:false}});
    const manifest={...f.current,questionRepairs:{[manualId]:{runId,questionSha256:"qhash",schemeSha256:"shash",
      revision:"old-fix",correction,structureInputDigest:"previous-digest"}}};
    const {units}=await projectCommittedUnits(manifest,f.pages,f.harness,ctx);
    expect(units.find(u=>u.unitId===manualId)?.structureReview).toBe("identity_conflict");
    expect(units.find(u=>u.unitId===a.unitId)?.structureReview).toBe("identity_conflict");
    expect(projectReviewRegions(manifest,units).some(r=>r.candidateUnitIds.includes(a.unitId))).toBe(true);
    const resolved=await projectCommittedUnits({...manifest,removedUnitIds:[a.unitId]},f.pages,f.harness,ctx);
    expect(resolved.units.find(u=>u.unitId===manualId)?.structureReview).toBeUndefined();
    expect(resolved.units.find(u=>u.unitId===manualId)?.rubric?.schemeText).toBe("Explicit rubric");
    expect(resolved.units.some(u=>u.unitId===a.unitId)).toBe(false);
  });
});
