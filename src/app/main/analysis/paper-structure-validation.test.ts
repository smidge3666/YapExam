import { describe, expect, it } from "vitest";
import type { Box, Observation, PageObservation, PaperSlot } from "@shared/analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type PageDoc } from "./analysis-docs.js";
import { bindPageObservation } from "./page-validation.js";
import { pageKeyFor } from "./run-manifest.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import { verifyStructure } from "./paper-structure-validation.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import type { StructureOutput, StructureSnapshot, StructureUnit } from "./paper-structure-types.js";

const runId="test-paper",promptHash="e".repeat(64);
const obs=(label:string|null,text:string,box:Box,amount:number|null=1,changes:Partial<Observation>={}):Observation=>({
  printedLabel:label,markdown:text,box,kind:"text",marks:amount===null?null:{text:"["+amount+"]",amounts:[amount]},
  requiresVisualGrading:false,figureRefs:[],...changes,
});
const box=(i:number):Box=>[.123456,.02+i*.105,.765432,.09];
const page=(slot:PaperSlot,pageNumber:number,fragments:Observation[]|null,figures:PageObservation["figures"]=[]):PageDoc=>{
  const pageKey=pageKeyFor(slot,pageNumber),blank=fragments!==null&&!fragments.length;
  return {...PageAnalysisDoc.definition.initial(pageKey),runId,slot,pageNumber,pageKey,extractionVersion:4,attempts:1,
    committedAt:100,status:fragments===null?"failed":"committed",producer:blank?"local_blank":"vision",
    pageKind:fragments===null||blank?"cover_or_blank":slot,
    observation:fragments===null?null:bindPageObservation({version:4,fragments,figures},{runId,slot,pageNumber,attempt:1}),
    error:fragments===null?{code:"page_failed",message:"Synthetic failure."}:null};
};
function snapshot(pages:PageDoc[],counts?:{question:number;scheme:number}):StructureSnapshot{
  const numbers=(slot:PaperSlot)=>pages.filter(p=>p.slot===slot).map(p=>p.pageNumber).sort((a,b)=>a-b);
  const range=(slot:PaperSlot)=>numbers(slot).join(",");
  return buildStructureSnapshot({manifest:{...AnalysisManifestDoc.definition.initial(),runId,extractionVersion:4,
    questionSha256:"a".repeat(64),schemeSha256:"b".repeat(64),status:"running",
    pageKeys:pages.map(p=>p.pageKey),pageRanges:{question:range("question"),scheme:range("scheme")}},
    pages,pageCounts:counts??{question:Math.max(...numbers("question")),scheme:Math.max(...numbers("scheme"))},promptHash});
}
const out=(s:StructureSnapshot,units:StructureUnit[]):StructureOutput=>
  ({version:5,inputDigest:s.input.inputDigest,units});
const verify=(s:StructureSnapshot,p:unknown)=>verifyStructure(s,JSON.stringify(p));
const id=(s:StructureSnapshot,a:string)=>s.sources.get(a)!.observation.fragmentId;
function simple(){
  const s=snapshot([page("question",1,[obs("A","A State the colour.",box(0)),obs("B","B Name the shape.",box(2),2)]),
    page("scheme",1,[obs("A","Blue.",box(0)),obs("B","Round shape.",box(2),2)])]);
  const p=out(s,[{label:"A",question:["Q1.1"],scheme:["S1.1"],marks:1},
    {label:"B",question:["Q1.2"],scheme:["S1.2"],marks:2}]);
  return {s,p};
}

describe("v5 whole-paper validation",()=>{
  it("accepts the Addmath bilingual/mark-code pattern and selected scope, ignores non-task material",()=>{
    const s=snapshot([
      page("question",8,[
        obs("3","3 Solve the equation. [3 markah]",box(0),3),
        obs("3","Solve the equation. [3 marks]",box(1),3),
        obs(null,"Jawapan / Answer:",box(2),null,{kind:"answer_space",requiresVisualGrading:true}),
        obs(null,"Formula sheet",box(3),null),
      ]),
      page("scheme",3,[
        obs("3","P1",box(0),null),
        obs(null,"K1",box(1),null),
        obs(null,"N1",box(2),null),
        obs(null,"3",box(3),3,{kind:"mark_badge"}),
      ]),
    ],{question:8,scheme:18});
    const p=out(s,[{label:" 3 ",question:["Q8.1","Q8.2","Q8.3","Q8.1"],stimulus:["Q8.1"],
      scheme:["S3.1","S3.2","S3.3","S3.4"],marks:3}]);
    const result=verify(s,p);
    expect(result.errors).toEqual([]);
    const projected=assembleStructure(s,result.verified);
    expect(projected.pairing).toBe("paired");
    expect(projected.reviewRegions).toEqual([]);
    expect(projected.units[0]).toMatchObject({printedUnitId:"3",questionText:"3 Solve the equation. [3 markah]\nSolve the equation. [3 marks]",
      marks:{maximum:3},rubric:{schemeText:"P1\nK1\nN1\n3"},requiresVisualGrading:true,
      stimulusSources:[],answerSpaces:[{fragmentId:id(s,"Q8.3"),requiresVisualGrading:true}]});
    expect(projected.units[0]!.fragments.map(f=>f.fragmentId)).toEqual([id(s,"Q8.1"),id(s,"Q8.2")]);
    expect(projected.sourceToUnit[id(s,"Q8.4")]).toBeUndefined();
  });
  it("normalizes detached regions in either field and reuses shared stimulus/scheme",()=>{
    const s=snapshot([page("question",1,[obs("A","A",box(0)),obs("B","B",box(1)),
      obs(null,"shared stem",box(2),null),obs(null,"Answer A",box(3),null,{kind:"answer_space"})]),
      page("scheme",1,[obs(null,"Shared rubric",box(0),null)])]);
    const p=out(s,[{label:"A",question:["Q1.4"],answerSpace:["Q1.1"],stimulus:["Q1.1","Q1.3"],scheme:["S1.1"],marks:1.5},
      {label:"B",question:["Q1.2"],stimulus:["Q1.3"],scheme:["S1.1"],marks:0}]);
    const v=verify(s,p);expect(v.errors).toEqual([]);
    expect(v.verified.proposal.units[0]).toMatchObject({question:[id(s,"Q1.1")],answerSpace:[id(s,"Q1.4")],stimulus:[id(s,"Q1.3")]});
    expect(assembleStructure(s,v.verified).units.map(u=>u.marks?.maximum)).toEqual([1.5,0]);
  });
  it.each([
    ["unknown alias", {question:["Q1.1","Q99.1"]},"unknown_alias"],
    ["wrong slot", {scheme:["Q1.1"]},"wrong_slot"],
    ["invalid marks", {marks:1001},"invalid_marks"],
    ["missing question", {question:[]},"missing_question"],
    ["empty label", {label:" "},"invalid_label"],
    ["oversized label", {label:"é".repeat(257)},"invalid_label"],
    ["bad note", {note:123},"invalid_note"],
    ["extra fields", {complete:true},"shape"],
  ])("isolates %s without wiping a healthy unit",(_label,patch,code)=>{
    const {s,p}=simple();
    const v=verify(s,{...p,units:[{...p.units[0],...patch},p.units[1]]});
    expect(v.errors).toEqual([expect.objectContaining({code,global:false})]);
    const result=assembleStructure(s,v.verified);
    expect(result.units.map(u=>u.printedUnitId)).toEqual(["B"]);
    expect(result.reviewRegions.every(r=>!result.units[0]!.fragments.some(f=>f.fragmentId===r.fragmentId))).toBe(true);
  });
  it("isolates both claimants of question or detached answer ownership, retaining independent healthy units",()=>{
    const {s,p}=simple();
    const v=verify(s,{...p,units:[p.units[0],{...p.units[0],label:"A copy",marks:2},p.units[1]]});
    expect(v.errors.map(e=>e.code)).toEqual(["ownership_conflict","ownership_conflict"]);
    const result=assembleStructure(s,v.verified);
    expect(result.units.map(u=>u.printedUnitId)).toEqual(["B"]);
    expect(result.reviewRegions.map(r=>r.fragmentId).sort()).toEqual([id(s,"Q1.1"),id(s,"S1.1")].sort());
  });
  it("does not overlook ownership claims made by a malformed unit",()=>{
    const {s,p}=simple();
    const v=verify(s,{...p,units:[p.units[0],{...p.units[0],label:"",marks:2},p.units[1]]});
    expect(v.errors.map(e=>e.code)).toContain("ownership_conflict");
    expect(assembleStructure(s,v.verified).units.map(u=>u.printedUnitId)).toEqual(["B"]);
  });
  it("does not quarantine healthy shared scheme references because a different unit is malformed",()=>{
    const {s,p}=simple();
    const v=verify(s,{...p,units:[{...p.units[0],scheme:["S1.2"],marks:-1},p.units[1]]});
    expect(v.verified.reviewRegions.map(r=>r.fragmentId)).toEqual([id(s,"Q1.1")]);
  });
  it("pairs mixed units without marks and only defaults absent allocations", () => {
    const s = snapshot([
      page("question", 1, [obs("1", "1. A B", box(0), null), obs("2", "Explain", box(1), null),
        obs("3", "3. A B", box(2), 4), obs("4", "Show", box(3), null, { marks: { text: "[?]", amounts: [] } })]),
      page("scheme", 1, [obs(null, "1. B\n3. A", box(0), null), obs("2", "Reason", box(1), null), obs("4", "Proof", box(2), null)]),
    ]);
    const mcq = (label: string, id: string) => {
      const question = ["Q1." + label];
      return { label, question, scheme: ["S1.1"], choice: {
        options: ["A", "B"].map(id => ({ id, sources: question })), key: { id, source: "S1.1" },
      } };
    };
    const proposal = { version: 5, inputDigest: s.input.inputDigest, units: [
      mcq("1", "B"), { label: "2", question: ["Q1.2"], scheme: ["S1.2"], marks: null },
      { ...mcq("3", "A"), marks: 4 }, { label: "4", question: ["Q1.4"], scheme: ["S1.3"], marks: null },
    ] };
    const v = verify(s, proposal);
    expect(v.errors).toEqual([]);
    const plain = assembleStructure(s, v.verified);
    expect(plain.pairing).toBe("paired");
    expect(plain.units.map(u => u.marks?.maximum)).toEqual([null, null, 4, null]);
    const configured = assembleStructure({ ...s, markPolicy: { defaultMcqMarks: 1, defaultMarks: 2 } }, v.verified);
    expect(configured.pairing).toBe("paired");
    expect(configured.units.map(u => u.unitId)).toEqual(plain.units.map(u => u.unitId));
    expect(configured.units.map(u => u.marks?.maximum)).toEqual([1, 2, 4, null]);
    expect(configured.units[0]?.rubric?.marks).toMatchObject({ source: "schema", schemeMaximum: null });
    const required = assembleStructure({ ...s, markPolicy: { requireMaximumMarks: true } }, v.verified);
    expect(required.pairing).toBe("paired");
    expect(required.units[0]?.maximumRequired).toBe(true);
    proposal.units[0] = mcq("1", "A");
    expect(assembleStructure(s, verify(s, proposal).verified).pairing).toBe("suspicious");
  });
  it("emits incomplete grounded units without validation-triggered repair",()=>{
    const {s,p}=simple();
    const v=verify(s,{...p,units:[{...p.units[0],scheme:[],note:"Scheme missing"},{...p.units[1],marks:null}]});
    expect(v.errors).toEqual([]);
    const result=assembleStructure(s,v.verified);
    expect(result.pairing).toBe("suspicious");
    expect(result.units).toHaveLength(2);
    expect(result.units[0]!.rubric?.completeness).toBe("incomplete");
    expect(result.units[1]!.marks?.status).toBe("unknown");
    expect(result.units.every(u=>u.questionClosed&&!u.structureReview)).toBe(true);
  });
  it("considers failed selected pages partial, but not unselected pages",()=>{
    const s=snapshot([page("question",1,[obs("A","A",box(0))]),page("scheme",1,[obs("A","A",box(0))]),page("scheme",2,null)],{question:1,scheme:18});
    const v=verify(s,out(s,[{label:"A",question:["Q1.1"],scheme:["S1.1"],marks:1}]));
    expect(assembleStructure(s,v.verified).pairing).toBe("unknown");
  });
  it.each([
    ["invalid JSON", "{"],
    ["oversized", " ".repeat(2*1024*1024+1)],
    ["wrong version", {version:4}],
    ["wrong digest", {inputDigest:"d".repeat(64)}],
    ["obsolete group field", {groups:[]}],
    ["too many units", {units:Array.from({length:1025},()=>null)}],
  ])("quarantines a globally invalid envelope (%s)",(_label,patch)=>{
    const {s,p}=simple();
    const v=verifyStructure(s,typeof patch==="string"?patch:JSON.stringify({...p,...patch}));
    expect(v.errors[0]?.global).toBe(true);
    expect(v.verified.proposal.units).toEqual([]);
    expect(v.verified.reviewRegions).toHaveLength(s.sources.size);
  });
});
