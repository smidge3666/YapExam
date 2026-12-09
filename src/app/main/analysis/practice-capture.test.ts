import { describe, expect, it } from "vitest";
import type { ManualQuestion, PageAnalysis, PageUnit, StoredGrade } from "@shared/analysis.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { visionPage } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { deriveAnalysis } from "./pairing.js";
import { captureEvidence, cleanQuestionHeight, cropPixels, originalGradeSeed, stableQuestionLocator } from "./practice-capture.js";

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
});
