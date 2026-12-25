import { describe, expect, it } from "vitest";
import type { Box, ManualQuestion, Observation, PageAnalysis, PageUnit, PaperSlot, StoredGrade } from "@shared/analysis.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { hasVisualGradeSources } from "../grading/grader.js";
import { visionPage } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { deriveAnalysis } from "./pairing.js";
import { ankiRegions, captureEvidence, cleanQuestionHeight, cropPixels, originalGradeSeed, stableQuestionLocator } from "./practice-capture.js";
import { bindPageObservation } from "./page-validation.js";

const runId = "capture-test";
function page(n: number, part: Partial<PageUnit>, open: string|null = null): PageAnalysis {
  const pageKey = `q:${String(n).padStart(2,"0")}`;
  return {...initialPage({runId,pageKey,pageNumber:n,slot:"question"},1), ...visionPage("question",part), status:"committed", openUnitAtPageEnd:open,sectionTag:"A"};
}
const fig = {id:"fig_1",caption:null,box:[.1,.2,.3,.4] as [number,number,number,number],sharedAcrossUnits:true};
const root = {...page(2,{unitId:"3",stimulusOnly:true,questionMarks:null,questionText:'Diagram 3. <figure id="fig_1"/>',figureRefs:["fig_1"]}),figures:[fig]};
const child = {...page(3,{unitId:"3(c)",questionText:'Explain the graph. <figure id="fig_1"/>',figureRefs:["fig_1"]},"3(c)"),figures:[fig]};
const tail = page(4,{unitId:"3(c)",isContinuation:true,questionText:"Give one reason.",questionMarks:1});
const pages = [root,child,tail];
const keys = pages.map(p=>p.pageKey);
const unit = deriveAnalysis(runId,{question:keys,scheme:[]},pages,true).units.find(u=>u.unitId==="3(c)")!;

describe("practice capture evidence",()=>{
  it("namespaces newly drawn v4 questions by verified answer identity, not the first label occurrence", () => {
    const make = (unitId: string) => {
      const marks = { status:"unknown" as const, source:"unknown" as const, maximum:null,
        questionMaximum:null, schemeMaximum:null, childrenMaximum:null };
      return { ...emptyUnit(unitId), runId:"manual-run", structureRevision:"a".repeat(64),
        rubric:{ contractVersion:4 as const, unitId, schemeText:"A", completeness:"complete" as const, fragments:[], marks },
        marks:{ ...marks, children:[], shared:false }, requiresVisualGrading:false,
        manualQuestion:{ revision:"repair", unitId, originalUnitId:null, contextComplete:true,
          content:{printedUnitId:"1",questionText:"Second question",questionMarks:null},
          regions:[{pageNumber:1,box:[.1,.6,.6,.1] as Box}],stimulusRegions:[],requiresVisualGrading:false } };
    };
    const a = make("added-a"), b = make("added-b");
    const original = stableQuestionLocator(a,[]);
    expect(original).not.toBe(JSON.stringify(["1",1,1]));
    expect(original).not.toBe(stableQuestionLocator(b,[]));
    expect(() => stableQuestionLocator({...a,runId:" "},[])).toThrow();
    expect(() => stableQuestionLocator({...a,unitId:""},[])).toThrow();
    expect(stableQuestionLocator({...a,manualQuestion:{...a.manualQuestion,revision:"new"}},[])).toBe(original);
  });

  it("captures v4 canonical text, linked figures and only matched full pages for visual grading",()=>{
    const rect: Box = [.1,.1,.6,.2];
    const observation = (markdown:string, patch:Partial<Observation> = {}):Observation =>
      ({printedLabel:null,markdown,box:rect,kind:"text",marks:null,requiresVisualGrading:false,figureRefs:[],...patch});
    const v4Page = (slot:PaperSlot,n:number,fragments:Observation[],figures:{id:string;caption:null;box:Box}[] = []) => {
      const pageKey = `${slot === "question" ? "q" : "s"}:${String(n).padStart(2,"0")}`;
      return {...initialPage({runId,pageKey,slot,pageNumber:n,extractionVersion:4},1),
        status:"committed" as const,pageKind:slot,error:null,observation:bindPageObservation({version:4,fragments,figures},{runId,slot,pageNumber:n,attempt:1})};
    };
    const q1 = v4Page("question",1,[observation("Shared <figure id=\"fig_1\"/>",{figureRefs:["fig_1"],requiresVisualGrading:true}),observation("Explain."),observation("Translation",{box:[.1,.4,.6,.1]})],[{id:"fig_1",caption:null,box:[.1,.6,.3,.2]}]);
    const q2 = v4Page("question",2,[observation("Give a reason.")]);
    const q3 = v4Page("question",3,[
      observation("Answer:",{kind:"answer_space"}),
      observation("Printed graph grid",{kind:"answer_space",box:[.1,.4,.6,.4],requiresVisualGrading:true}),
    ]);
    const s1 = v4Page("scheme",1,[observation("Evidence A")]);
    const s2 = v4Page("scheme",2,[observation("Evidence B")]);
    const s3 = v4Page("scheme",3,[observation("Unrelated scheme note")]);
    const ref = (p:typeof q1,index:number) => ({pageKey:p.pageKey,pageNumber:p.pageNumber,partIndex:index,fragmentId:p.observation.fragments[index]!.fragmentId,box:p.observation.fragments[index]!.box});
    const marks = {status:"resolved" as const,maximum:2,source:"agreement" as const,questionMaximum:2,schemeMaximum:2,childrenMaximum:null};
    const id = "unit_"+"a".repeat(64);
    const u = {...emptyUnit(id),runId,printedUnitId:"5(c)(ii)",structureRevision:"b".repeat(64),requiresVisualGrading:true,
      questionText:[q1.observation.fragments[0]!.markdown,"Explain.","Give a reason."].join("\n"),
      fragments:[ref(q1,1),ref(q1,2),ref(q2,0)],stimulusSources:[ref(q1,0)],
      answerSpaces:[{...ref(q3,0),requiresVisualGrading:false},{...ref(q3,1),requiresVisualGrading:true}],
      duplicateSources:[{...ref(q1,2),slot:"question" as const,canonicalFragmentId:ref(q1,1).fragmentId,reason:"bilingual_alias" as const}],
      marks:{...marks,children:[],shared:false},
      rubric:{contractVersion:4 as const,unitId:id,schemeText:"Evidence A\nEvidence B",fragments:[ref(s1,0),ref(s2,0)],completeness:"complete" as const,marks},
      schemeRegions:[ref(s1,0),ref(s2,0)]};
    const pages = [q1,q2,q3,s1,s2,s3];
    const got = captureEvidence(u,pages,[q1.pageKey,q2.pageKey,q3.pageKey],true);
    const crops = ankiRegions(u, pages);
    expect(crops.map(c => c.pageKey)).toEqual(["q:01", "q:01", "q:01", "q:01", "q:02", "q:03", "s:01", "s:02"]);
    expect(crops[0]?.figureId).toBe("source-question-" + ref(q1,0).fragmentId);
    expect(crops.every(c => c.box[2] < 1)).toBe(true);
    expect(ankiRegions({ ...u, choice: { options: [] } }, pages)).toEqual(crops.slice(0, -2));
    expect(got.gradingBlock).toBeNull();
    const unknown = { status: "unknown" as const, maximum: null, source: "unknown" as const,
      questionMaximum: null, schemeMaximum: null, childrenMaximum: null };
    const review = captureEvidence({ ...u, marks: { ...u.marks, ...unknown }, rubric: { ...u.rubric, marks: unknown } },
      pages, [q1.pageKey,q2.pageKey,q3.pageKey], true);
    expect(review.gradingBlock).toMatch(/maximum/);
    expect(got.locator).toBe('["5(c)(ii)",1,2]');
    expect(got.stimuli.map(s=>s.text).join("\n")).toBe(u.questionText);
    expect(got.assets.some(a=>a.figureId === q1.observation.figures[0]!.id && a.evidenceKind === undefined)).toBe(true);
    expect(got.assets.filter(a=>a.pageKey===q3.pageKey)).toEqual([
      {pageKey:q3.pageKey,figureId:"source-page-q:03",box:[0,0,1,1],evidenceKind:"question"},
    ]);
    expect(got.assets.filter(a=>a.evidenceKind).map(a=>[a.figureId,a.pageKey,a.box])).toEqual(
      [q1,q2,q3,s1,s2].map(p=>[`source-page-${p.pageKey}`,p.pageKey,[0,0,1,1]]));
    expect(JSON.stringify(got)).not.toContain("Unrelated scheme note");
    const direct = {...u,schemeRegions:[],rubric:{...u.rubric,fragments:[]},manualScheme:{entry:"text" as const,revision:"typed",
      regions:[],content:{schemeText:u.rubric.schemeText,schemeMaxMarks:2},requiresVisualGrading:false}};
    const typed = captureEvidence(direct,[q1,q2,q3],[q1.pageKey,q2.pageKey,q3.pageKey],false);
    const evidence = typed.assets.filter(a=>a.evidenceKind);
    expect(evidence.map(a=>a.pageKey)).toEqual(["q:01","q:02","q:03"]);
    expect(hasVisualGradeSources(direct,evidence)).toBe(true);
    expect(hasVisualGradeSources(direct,[])).toBe(false);
    expect(hasVisualGradeSources(u,evidence)).toBe(false);
    expect(()=>captureEvidence({...u,structureReview:"ambiguous"},pages,[q1.pageKey,q2.pageKey],true)).toThrow();
    expect(()=>captureEvidence({...u,structureRevision:undefined},pages,[q1.pageKey,q2.pageKey],true)).toThrow();
    expect(()=>captureEvidence({...u,schemeRegions:[ref(s1,0),{...ref(s2,0),box:[.2,.2,.3,.3]}]},pages,[q1.pageKey,q2.pageKey],true)).toThrow();
    expect(()=>captureEvidence(u,[q1,s1,s2],[q1.pageKey,q2.pageKey],true)).toThrow();
  });
  it("keeps earlier shared stimulus, repeated page-local figure IDs and continuation in exact order",()=>{
    const got = captureEvidence(unit,pages,keys,false);
    expect(got.stimuli.map(s=>s.pageKey)).toEqual(["q:02","q:03","q:04"]);
    expect(got.stimuli.map(s=>s.text).join("\n")).toBe(unit.questionText);
    expect(got.assets.map(a=>[a.pageKey,a.figureId])).toEqual([["q:02","fig_1"],["q:03","fig_1"]]);
    expect(got.locator).toBe(JSON.stringify(["3(c)",3,1]));
    expect(got.gradingBlock).toBeTruthy();
  });
  it("rejects missing source pages or changed fragment text",()=>{
    expect(()=>captureEvidence(unit,pages.slice(1),keys,false)).toThrow();
    expect(()=>captureEvidence({...unit,questionText:"Incomplete"},pages,keys,false)).toThrow();
    expect(()=>captureEvidence(unit,pages.slice(0,2),keys.slice(0,2),false)).toThrow();
    expect(()=>captureEvidence(unit,pages,keys,false,undefined,undefined,true)).toThrow();
    expect(captureEvidence(unit,pages,keys,false,[{pageKey:"q:01",box:[.1,.1,.4,.4]}],4,true).capture).toBe("reviewed");
  });
  it("requires explicit reviewed crops for unresolved figure links and validates any physical source page",()=>{
    const missing = [root,{...child,figures:[]},tail];
    expect(()=>captureEvidence(unit,missing,keys,false)).toThrow();
    const reviewed = captureEvidence(unit,missing,keys,false,[{pageKey:"q:05",box:[.1,.1,.4,.4]}],5);
    expect(reviewed).toMatchObject({capture:"reviewed",gradingBlock:expect.any(String)});
    expect(reviewed.assets.map(a=>[a.pageKey,a.figureId])).toEqual([["q:02","fig_1"],["q:05",null]]);
    expect(()=>captureEvidence(unit,missing,keys,false,[{pageKey:"q:06",box:[.1,.1,.4,.4]}],5)).toThrow();
    expect(()=>captureEvidence(unit,missing,keys,false,[{pageKey:"s:01",box:[.1,.1,.4,.4]}],5)).toThrow();
  });
  it("distinguishes two printed occurrences on the same page without using analysis run IDs",()=>{
    const p = page(2,{unitId:"1(a)"});
    const duplicate = {...p,units:[p.units[0]!,{...p.units[0]!,identityEvidence:"new_occurrence" as const}]};
    const first = {...emptyUnit("1(a)"),runId,fragments:[{pageKey:p.pageKey,box:p.units[0]!.box!,partIndex:0}]};
    const second = {...first,unitId:"1(a)@2.2",printedUnitId:"1(a)",fragments:[{...first.fragments[0]!,partIndex:1}]};
    expect(stableQuestionLocator(first,[duplicate])).toBe('["1(a)",2,1]');
    expect(stableQuestionLocator(second,[duplicate])).toBe('["1(a)",2,2]');
    expect(()=>stableQuestionLocator({...first,fragments:[{pageKey:p.pageKey,box:p.units[0]!.box!}]},[duplicate])).toThrow();
  });
  it("rounds crops outward and rejects whole-page, clipped or degenerate rectangles",()=>{
    expect(cropPixels([.13,.22,.21,.37],101,203)).toEqual({x:13,y:44,width:22,height:76});
    expect(()=>cropPixels([0,0,1,1],100,100)).toThrow();
    expect(()=>cropPixels([.8,.8,.3,.3],100,100)).toThrow();
    expect(()=>cropPixels([.1,.1,.0001,.0001],100,100)).toThrow();
    expect(cropPixels([0,0,1,1],100,100,true)).toEqual({x:0,y:0,width:100,height:100});
  });
  it("trims only a substantial exact-white trailing margin and preserves the last printed pixel",()=>{
    const width = 80, height = 200;
    const pixels = new Uint8Array(width*height*4).fill(255);
    expect(cleanQuestionHeight(pixels,width,height)).toBe(height);
    pixels[40*width*4] = 0;
    expect(cleanQuestionHeight(pixels,width,height)).toBe(65);
    pixels[160*width*4+1] = 254;
    expect(cleanQuestionHeight(pixels,width,height)).toBe(height);
    expect(cleanQuestionHeight(pixels.subarray(1),width,height)).toBe(height);
  });
  it("captures both ordered clean sources for classified or forced visual grading and uses only the active manual region",()=>{
    const q = page(1,{unitId:"1(a)",requiresVisualGrading:true});
    const s = {...initialPage({runId,pageKey:"s:01",pageNumber:1,slot:"scheme"},1),
      ...visionPage("scheme",{unitId:"1(a)",requiresVisualGrading:false}),status:"committed" as const,openUnitAtPageEnd:null,sectionTag:"A"};
    const derived = deriveAnalysis(runId,{question:[q.pageKey],scheme:[s.pageKey]},[q,s],true).units[0]!;
    expect(derived.requiresVisualGrading).toBe(true);
    const expected = [["q:01","question"],["s:01","scheme"]];
    const links = captureEvidence(derived,[q,s],[q.pageKey],true);
    expect(links.gradingBlock).toBeNull();
    expect(links.assets.map(a=>[a.pageKey,a.evidenceKind])).toEqual(expected);
    const forced = captureEvidence({...derived,requiresVisualGrading:false},[q,s],[q.pageKey],true,undefined,undefined,false,true);
    expect(forced.assets.map(a=>[a.pageKey,a.evidenceKind])).toEqual(expected);
    expect(captureEvidence({...derived,requiresVisualGrading:false},[q,s],[q.pageKey],true).assets).toEqual([]);
    const regions = [{pageNumber:1,box:[0,0,1,1] as [number,number,number,number]}];
    const manual = {...derived,schemeRegions:regions,manualScheme:{revision:"manual",regions,content:{schemeText:"Synthetic marking",schemeMaxMarks:2},requiresVisualGrading:true}};
    expect(captureEvidence(manual,[q,s],[q.pageKey],true).assets.at(-1)).toMatchObject({pageKey:"s:01",box:regions[0]!.box,evidenceKind:"scheme"});
    expect(()=>captureEvidence({...derived,schemeRegions:[]},[q,s],[q.pageKey],true)).toThrow();
    const direct = {...derived,schemeRegions:[],manualScheme:{entry:"text" as const,revision:"typed",regions:[],
      content:{schemeText:derived.rubric!.schemeText,schemeMaxMarks:2},requiresVisualGrading:false}};
    const typed = captureEvidence(direct,[q],[q.pageKey],false);
    expect(typed.gradingBlock).toBeNull();
    expect(typed.assets.map(a=>[a.pageKey,a.evidenceKind])).toEqual([["q:01","question"]]);
    expect(()=>captureEvidence(direct,[],[q.pageKey],false)).toThrow();
    expect(()=>captureEvidence({...direct,manualScheme:{...direct.manualScheme,entry:undefined}},[q],[q.pageKey],false)).toThrow();
  });
  it("seeds only a finite valid score with a known positive maximum",()=>{
    const grade = {finalMarks:2,schemeMaxMarks:3} as StoredGrade;
    expect(originalGradeSeed(grade)).toEqual({score:2,max:3});
    expect(originalGradeSeed({...grade,effectiveMaximum:4})).toEqual({score:2,max:4});
    expect(originalGradeSeed({...grade,effectiveMaximum:null})).toBeNull();
    expect(originalGradeSeed({...grade,schemeMaxMarks:null})).toBeNull();
    expect(originalGradeSeed({...grade,finalMarks:4})).toBeNull();
  });
  it("captures manual question and stimulus crops from physical pages, without automatic question evidence",()=>{
    const q = page(1,{unitId:"1(a)",requiresVisualGrading:true});
    const s = {...initialPage({runId,pageKey:"s:01",pageNumber:1,slot:"scheme"},1),
      ...visionPage("scheme",{unitId:"1(a)",requiresVisualGrading:false}),status:"committed" as const,openUnitAtPageEnd:null,sectionTag:"A"};
    const derived = deriveAnalysis(runId,{question:[q.pageKey],scheme:[s.pageKey]},[q,s],true).units[0]!;
    const manualQuestion: ManualQuestion = {revision:"r1",unitId:"1(a)",originalUnitId:"1(a)",content:{printedUnitId:"1(a)",questionText:"Explain the pattern.",questionMarks:derived.questionMarks},regions:[{pageNumber:3,box:[.2,.2,.4,.3]}],stimulusRegions:[{pageNumber:2,box:[.1,.1,.5,.5]}],contextComplete:true,requiresVisualGrading:true};
    const corrected = {...derived,manualQuestion,questionText:manualQuestion.content.questionText};
    const got = captureEvidence(corrected,[s],["q:01","q:02","q:03"],true);
    expect(got.gradingBlock).toBeNull();
    expect(got.assets.map(a=>[a.pageKey,a.evidenceKind,a.figureId])).toEqual([["q:02","question","manual-stimulus-0"],["q:03","question","manual-question-0"],["s:01","scheme","source-scheme-0"]]);
    expect(got.locator).toBe('["1(a)",3,1]');
    const blocked = captureEvidence({...corrected,manualQuestion:{...manualQuestion,contextComplete:false}},[s],["q:01"],true);
    expect(blocked.gradingBlock).toBeTruthy();
    expect(blocked.assets.map(a=>[a.pageKey,a.evidenceKind])).toEqual([["q:02","question"],["q:03","question"]]);
  });

  it("exempts verified visual v4 MCQs (automatic and manual) from full-page AI grading evidence and positive-mark blocks", () => {
    const rect: Box = [.1,.1,.6,.2];
    const observation = (markdown:string, patch:Partial<Observation> = {}):Observation =>
      ({printedLabel:null,markdown,box:rect,kind:"text",marks:null,requiresVisualGrading:false,figureRefs:[],...patch});
    const v4Page = (slot:PaperSlot,n:number,fragments:Observation[],figures:{id:string;caption:null;box:Box}[] = []) => {
      const pageKey = `${slot === "question" ? "q" : "s"}:${String(n).padStart(2,"0")}`;
      return {...initialPage({runId,pageKey,slot,pageNumber:n,extractionVersion:4},1),
        status:"committed" as const,pageKind:slot,error:null,observation:bindPageObservation({version:4,fragments,figures},{runId,slot,pageNumber:n,attempt:1})};
    };
    const q1 = v4Page("question",1,[observation("Identify <figure id=\"fig_1\"/>",{figureRefs:["fig_1"],requiresVisualGrading:true})],[{id:"fig_1",caption:null,box:[.1,.5,.3,.2]}]);
    const s1 = v4Page("scheme",1,[observation("A")]);
    const ref = (p:typeof q1,index:number) => ({pageKey:p.pageKey,pageNumber:p.pageNumber,partIndex:index,fragmentId:p.observation.fragments[index]!.fragmentId,box:p.observation.fragments[index]!.box});
    const unknownMarks = {status:"unknown" as const,maximum:null,source:"unknown" as const,questionMaximum:null,schemeMaximum:null,childrenMaximum:null};
    const choice = {options:(["A","B","C","D"] as const).map(id => ({id,sources:[ref(q1,0).fragmentId]})),key:{id:"A" as const,source:ref(s1,0).fragmentId}};
    const id = "unit_"+"c".repeat(64);
    const autoMcq = {
      ...emptyUnit(id),runId,printedUnitId:"1",structureRevision:"d".repeat(64),requiresVisualGrading:true,
      questionText:q1.observation.fragments[0]!.markdown,fragments:[ref(q1,0)],
      marks:{...unknownMarks,children:[],shared:false},
      rubric:{contractVersion:4 as const,unitId:id,schemeText:"A",fragments:[ref(s1,0)],completeness:"complete" as const,marks:unknownMarks},
      schemeRegions:[ref(s1,0)],choice,
    };
    const autoCaptured = captureEvidence(autoMcq,[q1,s1],[q1.pageKey],true);
    expect(autoCaptured.gradingBlock).toBeNull();
    expect(autoCaptured.assets.some(a => a.evidenceKind)).toBe(false);
    expect(autoCaptured.assets.map(a => a.figureId)).toEqual([q1.observation.figures[0]!.id]);

    const manualMcq = {
      ...autoMcq,
      manualQuestion:{revision:"r2",unitId:id,originalUnitId:null,contextComplete:true,requiresVisualGrading:true,
        content:{printedUnitId:"1",questionText:"Manual diagram MCQ",questionMarks:null},
        regions:[{pageNumber:1,box:rect}],stimulusRegions:[]},
      questionText:"Manual diagram MCQ",
    };
    const manualCaptured = captureEvidence(manualMcq,[q1,s1],[q1.pageKey],true);
    expect(manualCaptured.gradingBlock).toBeNull();
    expect(manualCaptured.assets.some(a => a.evidenceKind === "scheme")).toBe(false);
    expect(manualCaptured.assets.every(a => !a.figureId?.startsWith("source-page-"))).toBe(true);
  });
});
