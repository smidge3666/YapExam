import { describe, expect, it } from "vitest";
import type { Box, Observation, PageObservation, PaperSlot } from "@shared/analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type PageDoc } from "./analysis-docs.js";
import { bindPageObservation } from "./page-validation.js";
import { pageKeyFor } from "./run-manifest.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import { verifyStructure } from "./paper-structure-validation.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import type { Allocation, Disposition, StructureGroup, StructureOutput, StructureSnapshot, StructureUnit } from "./paper-structure-types.js";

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
const unknown:Allocation={maximum:null,basis:"unknown",sources:[]};
const total=(maximum:number,...sources:string[]):Allocation=>({maximum,basis:"printed_total",sources});
const sum=(maximum:number,...sources:string[]):Allocation=>({maximum,basis:"required_sum",sources});
const leaf=(key:string,label:string,allocation:Allocation,parent:string|null=null):StructureUnit=>
  ({key,displayLabel:label,parent,complete:true,uncertain:false,allocation});
const group=(key:string,label:string,parent:string|null=null,changes:Partial<StructureGroup>={}):StructureGroup=>
  ({key,displayLabel:label,parent,requirement:"all",instructionRefs:[],allocation:unknown,...changes});
const task=(id:string,unit:string):Disposition=>({id,kind:"task",unit});
const rubric=(id:string,unit:string):Disposition=>({id,kind:"rubric",unit});
const out=(s:StructureSnapshot,units:StructureUnit[],dispositions:Disposition[],groups:StructureGroup[]=[]):StructureOutput=>
  ({version:4,inputDigest:s.input.inputDigest,units,groups,dispositions});
const verify=(s:StructureSnapshot,p:unknown)=>verifyStructure(s,JSON.stringify(p));
const id=(s:StructureSnapshot,a:string)=>s.sources.get(a)!.observation.fragmentId;
function conserved(s:StructureSnapshot,v:ReturnType<typeof verifyStructure>){
  expect(v.verified.proposal.dispositions.map(d=>d.id).sort()).toEqual([...s.aliases.keys()].sort());
  expect(new Set(v.verified.proposal.dispositions.map(d=>d.id)).size).toBe(s.sources.size);
}
function good(s:StructureSnapshot,p:StructureOutput){
  const v=verify(s,p); expect(v.errors).toEqual([]);conserved(s,v);
  expect(v.verified.readyKeys).toHaveLength(p.units.length);
  return assembleStructure(s,v.verified);
}
function simple(){
  const s=snapshot([page("question",1,[obs("A","A State the colour.",box(0)),obs("B","B Name the shape.",box(2),2)]),
    page("scheme",1,[obs("A","Blue.",box(0)),obs("B","Round shape.",box(2),2)])]);
  const p=out(s,[leaf("a","A",total(1,"Q1.1","S1.1")),leaf("b","B",total(2,"Q1.2","S1.2"))],
    [task("Q1.1","a"),task("Q1.2","b"),rubric("S1.1","a"),rubric("S1.2","b")]);
  return {s,p};
}

describe("v4 whole-paper verification and assembly acceptance",()=>{
  it.each([
    {labels:["1","(i)","(a)"],display:"1(i)(a)"},
    {labels:["I","A","1"],display:"I.A.1"},
    {labels:["1.1","1.2","1.2.1"],display:"1.2.1"},
  ])("accepts arbitrary observed hierarchy $display, without a numbering grammar",({labels,display})=>{
    const s=snapshot([page("question",1,[
      obs(labels[0]!,"Heading "+labels[0],box(0),null,{kind:"heading"}),
      obs(labels[1]!,"Heading "+labels[1],box(1),null,{kind:"heading"}),
      obs(labels[2]!,"Describe the shape.",box(2),2),
    ]),page("scheme",1,[obs(display,"Round.",box(0),2)])]);
    const p=out(s,[leaf("u",display,total(2,"Q1.3","S1.1"),"inner")],
      [{id:"Q1.1",kind:"non_task",reason:"instruction"},{id:"Q1.2",kind:"non_task",reason:"instruction"},
        task("Q1.3","u"),rubric("S1.1","u")],
      [group("outer",labels[0]!,null,{instructionRefs:["Q1.1"]}),group("inner",labels[1]!,"outer",{instructionRefs:["Q1.2"]})]);
    const result=good(s,p);
    expect(result.units[0]?.printedUnitId).toBe(display);
    expect(result.units[0]?.unitId).toMatch(/^unit_[a-f0-9]{64}$/);
    expect(result.groups[1]?.parentGroupId).toBe(result.groups[0]?.groupId);
    expect(result.units[0]?.parentGroupId).toBe(result.groups[1]?.groupId);
    expect(result.groups[0]?.instructionRefs).toEqual([id(s,"Q1.1")]);
  });

  it.each([["(h)","(i)","(j)"],["(i)","(ii)","(iii)"]])("leaves the supplied scheme-aligned siblings independent: %j",(...labels)=>{
    const s=snapshot([page("question",1,labels.map((l,i)=>obs(l,"Prompt "+i,box(i)))),
      page("scheme",1,labels.map((l,i)=>obs(l,"Answer "+i,box(i))))]);
    const p=out(s,labels.map((l,i)=>leaf("u"+i,l,total(1,"Q1."+(i+1),"S1."+(i+1)),"parent")),
      labels.flatMap((_,i)=>[task("Q1."+(i+1),"u"+i),rubric("S1."+(i+1),"u"+i)]),
      [group("parent","Observed parent")]);
    const result=good(s,p);
    expect(result.units.map(u=>u.printedUnitId)).toEqual(labels);
    expect(new Set(result.units.map(u=>u.unitId)).size).toBe(3);
  });

  it("keeps unlabeled top-of-page continuations, nonblank interveners and exact physical order",()=>{
    const f1=obs("A","A Compare the values.",[.12345,.72,.76543,.11],null);
    const f2=obs(null,"Continuation: use the values.",[.13333,.02345,.73333,.15],2);
    const f3=obs(null,"Reference table",[.1,.2,.8,.3],null,{kind:"table"});
    const s=snapshot([page("question",1,[f1]),page("question",2,[f3]),page("question",3,[f2]),
      page("scheme",1,[obs("A","Two correct values.",box(0),2)])]);
    const p=out(s,[leaf("a","A",total(2,"Q3.1","S1.1"))],
      [task("Q1.1","a"),{id:"Q2.1",kind:"non_task",reason:"reference"},task("Q3.1","a"),rubric("S1.1","a")]);
    const result=good(s,p);
    expect(result.units[0]!.fragments.map(f=>[f.pageKey,f.box])).toEqual([["q:01",f1.box],["q:03",f2.box]]);
    expect(result.units[0]?.questionText).toBe(f1.markdown+"\n"+f2.markdown);
    expect(s.input.pages[1]?.state).toBe("observed");
    expect(result.sourceToUnit[id(s,"Q2.1")]).toBeUndefined();
  });

  it("keeps bilingual question aliases clickable, redundant copies non-clickable and scheme crops canonical",()=>{
    const q=obs("A","State the colour.",box(0),2);
    const qs=[q,obs("A","Nyatakan warna.",box(1),2),{...q,box:box(2)},obs("B","Name the shape.",box(3),1),
      obs(null,"Answer either task.",box(4),null,{kind:"heading"})];
    const canonical=obs("A","Blue. [2]",box(1),2,{requiresVisualGrading:true});
    const s=snapshot([page("question",1,qs),page("scheme",1,[
      obs(null,"General guidance.",box(0),null),canonical,obs("A","Biru. [2]",box(2),2,{requiresVisualGrading:true}),
      obs("B","Round. [1]",box(3),1),obs(null,"Apply the guidance.",box(4),null),
    ])]);
    const p=out(s,[leaf("a","A",total(2,"Q1.1","S1.2"),"g"),leaf("b","B",total(1,"Q1.4","S1.4"),"g")],[
      task("Q1.1","a"),{id:"Q1.2",kind:"duplicate",of:"Q1.1",reason:"bilingual_alias"},
      {id:"Q1.3",kind:"duplicate",of:"Q1.1",reason:"redundant_copy"},task("Q1.4","b"),
      {id:"Q1.5",kind:"non_task",reason:"instruction"},
      {id:"S1.1",kind:"shared_rubric",group:"g"},rubric("S1.2","a"),
      {id:"S1.3",kind:"duplicate",of:"S1.2",reason:"bilingual_alias"},rubric("S1.4","b"),
      {id:"S1.5",kind:"shared_rubric",units:["a","b"]},
    ],[group("g","Choose one",null,{requirement:"choice",instructionRefs:["Q1.5"]})]);
    const result=good(s,p),[a,b]=result.units;
    expect(a!.fragments.map(f=>f.fragmentId)).toEqual([id(s,"Q1.1"),id(s,"Q1.2")]);
    expect(result.sourceToUnit[id(s,"Q1.2")]).toBe(a!.unitId);
    expect(result.sourceToUnit[id(s,"Q1.3")]).toBeUndefined();
    expect(a!.schemeRegions!.map(r=>r.fragmentId)).toEqual(["S1.1","S1.2","S1.5"].map(x=>id(s,x)));
    expect(a!.rubric!.fragments.map(r=>r.fragmentId)).toEqual(a!.schemeRegions!.map(r=>r.fragmentId));
    expect(a!.schemeRegions!.map(r=>r.box)).toEqual(["S1.1","S1.2","S1.5"].map(x=>s.sources.get(x)!.observation.box));
    expect(a!.rubric!.schemeText).not.toContain("Biru");
    expect(a!.duplicateSources?.some(d=>d.fragmentId===id(s,"S1.3"))).toBe(true);
    expect(a!.marks?.maximum).toBe(2);expect(b!.marks?.maximum).toBe(1);
    expect(a!.requiresVisualGrading).toBe(true);
    expect(result.groups[0]?.requirement).toBe("choice");
  });

  it("uses a joint rubric as one unit, with corroborated distinct local question allocations",()=>{
    const s=snapshot([page("question",1,[obs("(a)","First prompt.",box(0),1),obs("(b)","Second prompt.",box(2),2)]),
      page("scheme",1,[obs("1","Joint assessment.",box(0),3)])]);
    const p=out(s,[leaf("joint","1",sum(3,"Q1.1","Q1.2"))],
      [task("Q1.1","joint"),task("Q1.2","joint"),rubric("S1.1","joint")]);
    const result=good(s,p);
    expect(result.units).toHaveLength(1);
    expect(result.units[0]?.marks).toMatchObject({maximum:3,questionMaximum:3,schemeMaximum:3,source:"agreement"});
    expect(result.units[0]?.fragments).toHaveLength(2);
    expect(result.units[0]?.schemeRegions).toHaveLength(1);
    const v=verify(s,p);expect(v.verified.proposal.units[0]?.allocation.sources).toEqual([id(s,"Q1.1"),id(s,"Q1.2")]);
  });

  it("attaches detached answer space without making its header a task or mark source",()=>{
    const writing=obs(null,"Answer:",box(0),null,{kind:"answer_space",requiresVisualGrading:true});
    const s=snapshot([page("question",1,[obs("(a)","First prompt.",box(0),2),obs("(b)","Second prompt.",box(2),3)]),
      page("question",2,[writing]),page("scheme",1,[obs("(a)","First rubric.",box(0),2),obs("(b)","Second rubric.",box(2),3)])]);
    const p=out(s,[leaf("joint","(a)(b)",sum(5,"Q1.1","Q1.2"))],
      [task("Q1.1","joint"),task("Q1.2","joint"),{id:"Q2.1",kind:"answer_space",unit:"joint"},rubric("S1.1","joint"),rubric("S1.2","joint")]);
    const result=good(s,p),unit=result.units[0]!;
    expect(unit.marks).toMatchObject({maximum:5,questionMaximum:5,schemeMaximum:5,source:"agreement"});
    expect(unit.questionText).toBe("First prompt.\nSecond prompt.");
    expect(unit.fragments).toHaveLength(2);
    expect(unit.answerSpaces).toEqual([{fragmentId:id(s,"Q2.1"),pageKey:"q:02",pageNumber:2,partIndex:0,box:writing.box,requiresVisualGrading:true}]);
    expect(unit.requiresVisualGrading).toBe(true);
    expect(result.sourceToUnit[id(s,"Q2.1")]).toBe(unit.unitId);
    const without=structuredClone(p);
    without.dispositions[2]={id:"Q2.1",kind:"non_task",reason:"rough_work"};
    expect(good(s,without).units[0]!.unitId).toBe(unit.unitId);
    p.units[0]!.allocation=sum(5,"Q1.1","Q2.1");
    expect(verify(s,p).errors.some(e=>e.code==="allocation_scope")).toBe(true);
  });

  it.each(["redundant_copy","bilingual_alias"] as const)("rejects %s targeting an answer space without losing fragments",reason=>{
    const writing=obs("(a)","Answer:",box(2),null,{kind:"answer_space"});
    const second=obs("(a)",reason==="redundant_copy"?"Answer:":"Answer here.",box(3),null,{kind:"answer_space"});
    const s=snapshot([page("question",1,[obs("(a)","Prompt.",box(0),1),writing,second]),
      page("scheme",1,[obs("(a)","Rubric.",box(0),1)])]);
    const p=out(s,[leaf("a","(a)",total(1,"Q1.1"))],
      [task("Q1.1","a"),{id:"Q1.2",kind:"answer_space",unit:"a"},{id:"Q1.3",kind:"duplicate",of:"Q1.2",reason},rubric("S1.1","a")]);
    const v=verify(s,p);
    expect(v.errors.some(e=>e.code==="invalid_duplicate_target")).toBe(true);
    expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });

  it.each(["question","scheme","both"] as const)("rejects matching sums missing a labelled %s allocation",missing=>{
    const third=(lane:"question"|"scheme")=>missing===lane||missing==="both"?
      [obs("(c)","Third entry.",box(4),null)]:[];
    const s=snapshot([page("question",1,[obs("(a)","First prompt.",box(0),2),obs("(b)","Second prompt.",box(2),3),...third("question")]),
      page("scheme",1,[obs("(a)","First rubric.",box(0),2),obs("(b)","Second rubric.",box(2),3),...third("scheme")])]);
    for(const sources of [["Q1.1","Q1.2"],["S1.1","S1.2"]]){
      const p=out(s,[leaf("joint","(a)(b)",sum(5,...sources))],
        [...Array.from({length:2+third("question").length},(_,i)=>task("Q1."+(i+1),"joint")),
          ...Array.from({length:2+third("scheme").length},(_,i)=>rubric("S1."+(i+1),"joint"))]);
      const v=verify(s,p);
      expect(v.errors.some(e=>e.code==="unsupported_maximum")).toBe(true);
      expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
    }
  });

  it("permits same-label and unlabeled continuations in complete matching sums",()=>{
    const s=snapshot([page("question",1,[obs("(a)","First prompt.",box(0),2),obs("(a)","Continuation.",box(1),null),
      obs("(b)","Second prompt.",box(2),3),obs(null,"Continuation.",box(3),null)]),
      page("scheme",1,[obs("(a)","First rubric.",box(0),2),obs("(b)","Second rubric.",box(2),3),obs(null,"Continuation.",box(3),null)])]);
    const p=out(s,[leaf("joint","(a)(b)",sum(5,"Q1.1","Q1.3"))],
      [task("Q1.1","joint"),task("Q1.2","joint"),task("Q1.3","joint"),task("Q1.4","joint"),
        rubric("S1.1","joint"),rubric("S1.2","joint"),rubric("S1.3","joint")]);
    expect(good(s,p).units[0]?.marks?.maximum).toBe(5);
  });

  it.each(["failed","unselected"] as const)("quarantines a detached answer space across a %s page",state=>{
    const pages=[page("question",1,[obs("A","Prompt.",box(0),1)]),
      page("question",3,[obs(null,"",box(0),null,{kind:"answer_space"})]),page("scheme",1,[obs("A","Rubric.",box(0),1)])];
    if(state==="failed")pages.push(page("question",2,null));
    const s=snapshot(pages),p=out(s,[leaf("a","A",total(1,"Q1.1"))],
      [task("Q1.1","a"),{id:"Q3.1",kind:"answer_space",unit:"a"},rubric("S1.1","a")]);
    const v=verify(s,p);
    expect(v.errors.some(e=>e.code==="unknown_coverage")).toBe(true);
    expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });

  it("rejects scheme-slot answer spaces and quarantines overlap with another unit's prompt",()=>{
    const s=snapshot([page("question",1,[obs("A","Prompt A.",box(0),1),obs("B","Prompt B.",box(2),2),
      obs(null,"",box(2),null,{kind:"answer_space"})]),page("scheme",1,[obs("A","Rubric A.",box(0),1),obs("B","Rubric B.",box(2),2),
      obs(null,"",box(4),null,{kind:"answer_space"})])]);
    const p=out(s,[leaf("a","A",total(1,"Q1.1")),leaf("b","B",total(2,"Q1.2"))],
      [task("Q1.1","a"),task("Q1.2","b"),{id:"Q1.3",kind:"answer_space",unit:"a"},rubric("S1.1","a"),rubric("S1.2","b"),
        {id:"S1.3",kind:"non_task",reason:"rough_work"}]);
    const overlap=verify(s,p);expect(overlap.errors.some(e=>e.code==="overlapping_independent_regions")).toBe(true);
    expect(overlap.verified.readyKeys).toEqual([]);conserved(s,overlap);
    p.dispositions[2]={id:"Q1.3",kind:"non_task",reason:"rough_work"};
    p.dispositions[5]={id:"S1.3",kind:"answer_space",unit:"a"};
    const wrongSlot=verify(s,p);expect(wrongSlot.errors.some(e=>e.code==="slot_role")).toBe(true);
    expect(wrongSlot.verified.readyKeys).toEqual(["b"]);conserved(s,wrongSlot);
  });

  it.each([{amounts:[]},{amounts:[1,1,1]}])("admits a question-side required sum with genuine tick-only scheme (%j)",({amounts})=>{
    const s=snapshot([page("question",1,[obs("(a)","First prompt.",box(0),2),obs("(b)","Second prompt.",box(2),3)]),
      page("scheme",1,[obs("(a)(b)","Joint assessment.",box(0),null,{marks:{text:"K1 N1 M1",amounts}})])]);
    const p=out(s,[leaf("joint","(a)(b)",sum(5,"Q1.1","Q1.2"))],[task("Q1.1","joint"),task("Q1.2","joint"),rubric("S1.1","joint")]);
    expect(good(s,p).units[0]?.marks).toMatchObject({maximum:5,questionMaximum:5,schemeMaximum:null,source:"question"});
  });

  it.each([
    {text:"[6]",amounts:[6]}, {text:"[2] or [3]",amounts:[2,3]}, {text:"2 + 3",amounts:[2,3]},
  ])("rejects a required sum when the scheme is contradictory or not tick-only (%j)",marks=>{
    const s=snapshot([page("question",1,[obs("(a)","First prompt.",box(0),2),obs("(b)","Second prompt.",box(2),3)]),
      page("scheme",1,[obs("(a)(b)","Joint assessment.",box(0),null,{marks})])]);
    const p=out(s,[leaf("joint","(a)(b)",sum(5,"Q1.1","Q1.2"))],[task("Q1.1","joint"),task("Q1.2","joint"),rubric("S1.1","joint")]);
    const v=verify(s,p);expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });

  it("does not use tick-only schemes to admit a sum missing a separately labelled task allocation",()=>{
    const s=snapshot([page("question",1,[obs("(a)","First prompt.",box(0),2),obs("(b)","Second prompt.",box(2),3),
      obs("(c)","Third prompt.",box(4),null)]),page("scheme",1,[obs("(a)(b)(c)","Joint assessment.",box(0),null,{marks:{text:"K1 N1",amounts:[]}})])]);
    const p=out(s,[leaf("joint","(a)(b)(c)",sum(5,"Q1.1","Q1.2"))],
      [task("Q1.1","joint"),task("Q1.2","joint"),task("Q1.3","joint"),rubric("S1.1","joint")]);
    expect(verify(s,p).verified.readyKeys).toEqual([]);
  });

  it("mocked Pahang 5(c): independently marked (i)/(ii) remain separately selectable with the exact recorded question boxes",()=>{
    // Historical Round 8 question geometry only; harmless synthetic transcription and scheme regions.
    const first=obs("(i)","Compare the displayed values.",[.119,.693,.745,.152],2);
    const second=obs("(ii)","State the trend.",[.15,.04,.73,.153],1);
    const s=snapshot([page("question",7,[first]),page("question",8,[second]),
      page("scheme",4,[obs("5(c)(i)","Correct comparison.",[.13,.21,.7,.14],2),
        obs("5(c)(ii)","Correct trend.",[.13,.38,.7,.09],1)])]);
    const p=out(s,[leaf("first","5(c)(i)",total(2,"Q7.1","S4.1"),"parent"),
      leaf("second","5(c)(ii)",total(1,"Q8.1","S4.2"),"parent")],
      [task("Q7.1","first"),task("Q8.1","second"),rubric("S4.1","first"),rubric("S4.2","second")],
      [group("parent","5(c)")]);
    const result=good(s,p);
    expect(result.units.map(u=>u.printedUnitId)).toEqual(["5(c)(i)","5(c)(ii)"]);
    expect(result.units.map(u=>u.marks?.maximum)).toEqual([2,1]);
    expect(result.units.map(u=>u.fragments[0]?.box)).toEqual([first.box,second.box]);
    expect(result.sourceToUnit[id(s,"Q7.1")]).not.toBe(result.sourceToUnit[id(s,"Q8.1")]);
    expect(result.units[0]?.fragments[0]?.box).not.toEqual(s.input.pages[6]?.fragments[0]?.box);
  });

  it("does not union disjoint same-page regions or capture an intervening independent task",()=>{
    const a=obs("A","Start A.",box(0),null),b=obs("B","Task B.",box(2),1),c=obs(null,"Finish A.",box(4),2);
    const s=snapshot([page("question",1,[a,b,c]),page("scheme",1,[obs("A","Answer A.",box(0),2),obs("B","Answer B.",box(2),1)])]);
    const p=out(s,[leaf("a","A",total(2,"Q1.3","S1.1")),leaf("b","B",total(1,"Q1.2","S1.2"))],
      [task("Q1.1","a"),task("Q1.2","b"),task("Q1.3","a"),rubric("S1.1","a"),rubric("S1.2","b")]);
    const result=good(s,p);
    expect(result.units[0]?.fragments.map(f=>f.box)).toEqual([a.box,c.box]);
    expect(result.units[1]?.fragments.map(f=>f.box)).toEqual([b.box]);
    expect(result.sourceToUnit[id(s,"Q1.1")]).toBe(result.sourceToUnit[id(s,"Q1.3")]);
    expect(result.sourceToUnit[id(s,"Q1.2")]).not.toBe(result.sourceToUnit[id(s,"Q1.3")]);
  });

  it("supports explicit multi-amount rubric totals without summing criterion ticks",()=>{
    const s=snapshot([page("question",1,[obs("A","Question A.",box(0),2)]),page("scheme",1,[
      obs("A","P1 [1]\nP2 [1]\nP3 [1]\nMax 2",box(0),null,{marks:{text:"[1] [1] [1] Max 2",amounts:[1,1,1,2]}}),
    ])]);
    const p=out(s,[leaf("a","A",total(2,"S1.1","Q1.1"))],[task("Q1.1","a"),rubric("S1.1","a")]);
    expect(good(s,p).units[0]?.marks).toMatchObject({maximum:2,schemeMaximum:2});
  });

  it("accepts group choice caps as metadata, not additive grade credit",()=>{
    const {s:base}=simple();
    const s=snapshot([page("question",1,[obs("A","Question A.",box(0),1),obs("B","Question B.",box(2),2),
      obs(null,"Answer either. Max 2",box(4),null,{kind:"heading",marks:{text:"Max 2",amounts:[2]}})]),
      page("scheme",1,[obs("A","Answer A.",box(0),1),obs("B","Answer B.",box(2),2)])]);
    const p=out(s,[leaf("a","A",total(1,"Q1.1","S1.1"),"g"),leaf("b","B",total(2,"Q1.2","S1.2"),"g")],
      [task("Q1.1","a"),task("Q1.2","b"),{id:"Q1.3",kind:"non_task",reason:"instruction"},rubric("S1.1","a"),rubric("S1.2","b")],
      [group("g","Choice",null,{requirement:"choice",instructionRefs:["Q1.3"],allocation:total(2,"Q1.3")})]);
    const result=good(s,p);
    expect(result.groups[0]?.allocation.maximum).toBe(2);
    expect(result.units.map(u=>u.marks?.maximum)).toEqual([1,2]);
    expect(base.sources.size).toBe(4);
  });
});

describe("hostile proposals and conservative quarantine",()=>{
  it.each([
    ["missing alias", (p:StructureOutput)=>{p.dispositions.pop();},"missing_disposition"],
    ["unknown alias", (p:StructureOutput)=>{p.dispositions.push({id:"Q99.1",kind:"non_task",reason:"other"});},"unknown_alias"],
    ["stale digest", (p:StructureOutput)=>{p.inputDigest="d".repeat(64);},"stale_digest"],
    ["duplicate unit key", (p:StructureOutput)=>{p.units[1]!.key="a";},"duplicate_key"],
    ["unit parent, not leaf", (p:StructureOutput)=>{p.units[1]!.parent="a";},"invalid_parent"],
    ["hierarchy cycle", (p:StructureOutput)=>{p.groups=[group("g1","I","g2"),group("g2","II","g1")];p.units[0]!.parent="g1";},"hierarchy_cycle"],
    ["duplicate chain/cycle", (p:StructureOutput)=>{p.dispositions[0]={id:"Q1.1",kind:"duplicate",of:"Q1.2",reason:"redundant_copy"};p.dispositions[1]={id:"Q1.2",kind:"duplicate",of:"Q1.1",reason:"redundant_copy"};},"duplicate_chain_or_cycle"],
    ["foreign key", (p:StructureOutput)=>{p.dispositions[0]=task("Q1.1","missing");},"unknown_target"],
    ["unknown allocation alias", (p:StructureOutput)=>{p.units[0]!.allocation.sources=["S99.1"];},"unknown_alias"],
  ] as const)("rejects global %s, preserving every original observation",(_name,mutate,code)=>{
    const {s,p}=simple();mutate(p);const v=verify(s,p);
    expect(v.errors.some(e=>e.code===code)).toBe(true);conserved(s,v);
    expect(v.verified.readyKeys).toEqual([]);
    expect(v.verified.proposal.dispositions.every(d=>d.kind==="unresolved")).toBe(true);
    expect(assembleStructure(s,v.verified).reviewRegions).toHaveLength(4);
  });

  it("rejects malformed exclusive shared_rubric targeting, extra geometry, bad key and nonnumeric maximum",()=>{
    for(const change of [
      (p:any)=>{p.dispositions[2]={id:"S1.1",kind:"shared_rubric",units:["a"],group:"g"};},
      (p:any)=>{p.dispositions[0].box=[0,0,1,1];},
      (p:any)=>{p.units[0].key="__proto__";},
      (p:any)=>{p.units[0].allocation.maximum="2";},
    ]){
      const {s,p}=simple();change(p);const v=verify(s,p);
      expect(v.errors[0]?.code).toBe("shape");expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
    }
  });

  it("isolates a locally double-assigned fragment without choosing the first row",()=>{
    const {s,p}=simple();
    p.dispositions.push(task("Q1.1","a"));
    const v=verify(s,p);
    expect(v.errors.some(e=>e.code==="duplicate_disposition")).toBe(true);
    conserved(s,v);
    const r=assembleStructure(s,v.verified);
    expect(r.units.map(u=>u.printedUnitId)).toEqual(["B"]);
    expect(r.reviewRegions.map(x=>x.fragmentId).sort()).toEqual([id(s,"Q1.1"),id(s,"S1.1")].sort());
    expect(r.sourceToUnit[id(s,"Q1.1")]).toBeUndefined();
  });

  it("quarantines both units when a fragment is assigned across two partitions",()=>{
    const {s,p}=simple();p.dispositions.push(task("Q1.1","b"));
    const v=verify(s,p);expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });

  it.each([
    ["question+scheme double count", (p:StructureOutput)=>{p.units[0]!.allocation=sum(2,"Q1.1","S1.1");}],
    ["subtraction or fabricated total", (p:StructureOutput)=>{p.units[0]!.allocation=total(.5,"Q1.1");}],
    ["same source counted twice", (p:StructureOutput)=>{p.units[0]!.allocation=sum(2,"Q1.1","Q1.1");}],
  ] as const)("quarantines unsupported local allocation: %s",(_name,change)=>{
    const {s,p}=simple();change(p);
    const v=verify(s,p);expect(v.errors.length).toBeGreaterThan(0);conserved(s,v);
    expect(v.verified.readyKeys).toEqual(["b"]);
  });

  it("quarantines every implicated unit for cross-unit mark reuse",()=>{
    const {s,p}=simple();p.units[0]!.allocation=total(2,"S1.2");
    const v=verify(s,p);expect(v.errors.some(e=>e.code==="allocation_scope")).toBe(true);
    expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });

  it("rejects contradictory printed maxima despite selective source citations",()=>{
    const s=snapshot([page("question",1,[obs("A","Question.",box(0),2)]),
      page("scheme",1,[obs("A","Answer.",box(0),3)])]);
    const p=out(s,[leaf("a","A",total(2,"Q1.1"))],[task("Q1.1","a"),rubric("S1.1","a")]);
    const v=verify(s,p);expect(v.errors.some(e=>e.code==="contradictory_marks")).toBe(true);
    expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });

  it("cannot use criterion ticks, unsupported multiamount scope or an unresolved mark as a total",()=>{
    for(const marks of [{text:"[1] [1]",amounts:[1,1]},{text:"P1 [1]",amounts:[1]},{text:"Max ?",amounts:[]},
      {text:"Max 2",amounts:[1]},{text:"Max 1 or 2",amounts:[1,2]}]){
      const s=snapshot([page("question",1,[obs("A","Question.",box(0),null)]),
        page("scheme",1,[obs("A","Answer.",box(0),null,{marks})])]);
      const p=out(s,[leaf("a","A",total(1,"S1.1"))],[task("Q1.1","a"),rubric("S1.1","a")]);
      const v=verify(s,p);expect(v.errors.length).toBeGreaterThan(0);expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
    }
  });

  it("allows rubric ticks as context when the maximum is separately printed on the question",()=>{
    const s=snapshot([page("question",1,[obs("A","Question.",box(0),2)]),page("scheme",1,[
      obs("A","P1 [1]\nP2 [1]\nP3 [1]",box(0),null,{marks:{text:"[1] [1] [1]",amounts:[1,1,1]}}),
    ])]);
    const p=out(s,[leaf("a","A",total(2,"Q1.1"))],[task("Q1.1","a"),rubric("S1.1","a")]);
    expect(good(s,p).units[0]?.marks).toMatchObject({maximum:2,schemeMaximum:null,source:"question"});
  });

  it("rejects uncorroborated required_sum across possible alternative scopes",()=>{
    const s=snapshot([page("question",1,[obs("A","Question A.",box(0)),obs("B","Question B.",box(2))]),
      page("scheme",1,[obs("AB","Combined criteria.",box(0),null)])]);
    const p=out(s,[leaf("a","AB",sum(2,"Q1.1","Q1.2"))],[task("Q1.1","a"),task("Q1.2","a"),rubric("S1.1","a")]);
    expect(verify(s,p).verified.readyKeys).toEqual([]);
  });

  it("quarantines ordinary scoped uncertainty without creating a repair-triggering error",()=>{
    const {s,p}=simple();p.units[0]!.uncertain=true;p.units[0]!.allocation=unknown;
    const v=verify(s,p);expect(v.errors).toEqual([]);conserved(s,v);
    expect(v.verified.readyKeys).toEqual(["b"]);expect(assembleStructure(s,v.verified).reviewRegions).toHaveLength(2);
  });

  it.each(["failed","unselected"] as const)("does not assert complete continuation across a %s gap",state=>{
    const pages=[page("question",1,[obs("A","Start.",box(0),null)]),
      page("question",3,[obs(null,"Finish.",box(0),1)]),page("scheme",1,[obs("A","Answer.",box(0),1)])];
    if(state==="failed")pages.push(page("question",2,null));
    const s=snapshot(pages);
    const p=out(s,[leaf("a","A",total(1,"Q3.1","S1.1"))],[task("Q1.1","a"),task("Q3.1","a"),rubric("S1.1","a")]);
    const v=verify(s,p);expect(v.errors.some(e=>e.code==="unknown_coverage")).toBe(true);expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });

  it("does not deduplicate distinct text just because printed labels match",()=>{
    const s=snapshot([page("question",1,[obs("A","State the colour.",box(0)),obs("A","Name the shape.",box(2))]),
      page("scheme",1,[obs("A","Blue.",box(0)),obs("A","Round.",box(2))])]);
    const p=out(s,[leaf("a","A",total(1,"Q1.1","S1.1")),leaf("b","A",total(1,"Q1.2","S1.2"))],
      [task("Q1.1","a"),task("Q1.2","b"),rubric("S1.1","a"),rubric("S1.2","b")]);
    expect(good(s,p).units).toHaveLength(2);
    p.dispositions[1]={id:"Q1.2",kind:"duplicate",of:"Q1.1",reason:"redundant_copy"};
    expect(verify(s,p).errors.some(e=>e.code==="unsupported_duplicate")).toBe(true);
  });

  it("propagates quarantined figure dependencies and ORs supported visual context",()=>{
    const s=snapshot([page("question",1,[
      obs("A","Use the illustration.",box(0),1,{figureRefs:["local"]}),
      obs(null,'<figure id="local"/>',box(2),null,{kind:"figure",figureRefs:["local"],requiresVisualGrading:true}),
    ],[{id:"local",caption:null,box:box(2)}]),page("scheme",1,[obs("A","Answer.",box(0),1)])]);
    const p=out(s,[leaf("a","A",total(1,"Q1.1","S1.1"))],
      [task("Q1.1","a"),{id:"Q1.2",kind:"stimulus",units:["a"]},rubric("S1.1","a")]);
    expect(good(s,p).units[0]?.requiresVisualGrading).toBe(true);
    p.dispositions[1]={id:"Q1.2",kind:"unresolved",candidates:["a"],reason:"ambiguous figure"};
    const v=verify(s,p);expect(v.errors).toEqual([]);expect(v.verified.readyKeys).toEqual([]);conserved(s,v);
  });
});
