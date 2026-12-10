import type { Harness } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ManualQuestion, ManualScheme, MaximumResolution } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { describe, expect, it, vi } from "vitest";
import type { ManifestDoc } from "./analysis-docs.js";
import { checkQuestionCollision, normalizePrintedId, parseQuestionReply, sameQuestionScope, validateAnswerSpaceRegions } from "./manual-question.js";
import { activeScheme, isFinalAnalysis, validateSchemeContent } from "./manual-scheme.js";

const maximum: MaximumResolution = { status: "resolved", maximum: 3, source: "scheme", questionMaximum: null, schemeMaximum: 3, childrenMaximum: null };
const unitId = "unit_" + "a".repeat(64);
const unit: GradableUnit = {
  unitId, runId: "run", printedUnitId: "Ⅱ. (甲) / i", sectionTag: "unspecified", questionText: "Question", questionMarks: null,
  box: [0,0,1,.2], fragments: [{pageKey:"q:01",box:[0,0,1,.2],fragmentId:"q:1",partIndex:0}], driftFlags: [],
  rubric: {contractVersion:4,unitId,schemeText:"Original",completeness:"complete",marks:maximum,fragments:[{pageKey:"s:01",pageNumber:1,partIndex:0,fragmentId:"s:1"}]},
  marks: {...maximum,children:[],shared:false}, schemeRegions:[{pageNumber:1,box:[0,0,1,.2],fragmentId:"s:1"}], questionRequiresVisualGrading:false,
};
const correction: ManualQuestion = { revision:"q-repair",unitId,originalUnitId:unitId,content:{printedUnitId:unit.printedUnitId!,questionText:"Reviewed question",questionMarks:3},
  regions:[{pageNumber:1,box:[0,0,1,.2]}],stimulusRegions:[],requiresVisualGrading:false,contextComplete:true };
const scheme: ManualScheme = {revision:"s-repair",content:{schemeText:"Reviewed rubric",schemeMaxMarks:3},regions:[{pageNumber:2,box:[0,0,1,.2]}],requiresVisualGrading:true};
const manifest = { extractionVersion:4,runId:"run",questionSha256:"q",schemeSha256:"s" } as ManifestDoc;
function harnessFor(manualScheme: ManualScheme | null) {
  return {snapshot:vi.fn(async()=>({correction:manualScheme,questionSha256:"q",schemeSha256:"s"}))} as unknown as Harness;
}

describe("v4 manual repair",()=>{
  it("preserves arbitrary Unicode and repeated labels while retaining historical validation",()=>{
    const content=correction.content;
    const reply=JSON.stringify({units:[{...content,requiresVisualGrading:false,contextComplete:true}]});
    expect(parseQuestionReply(reply,4).content).toEqual(content);
    expect(()=>parseQuestionReply(reply)).toThrow();
    expect(normalizePrintedId(" 1 (B) ")).toBe("1(b)");
    expect(()=>normalizePrintedId("a\u0000b",4)).toThrow();
    expect(()=>normalizePrintedId("x".repeat(513),4)).toThrow();
    expect(()=>checkQuestionCollision([unit],content.printedUnitId,null,4)).not.toThrow();
    expect(()=>checkQuestionCollision([unit],content.printedUnitId,null)).toThrow();
  });
  it("compares actual selected source scope rather than the display label alone",()=>{
    expect(sameQuestionScope(unit,correction)).toBe(true);
    expect(sameQuestionScope(unit,{...correction,regions:[{pageNumber:2,box:[0,0,1,.2]}]})).toBe(false);
    expect(sameQuestionScope(unit,{...correction,stimulusRegions:[{pageNumber:1,box:[0,.2,1,.2]}]})).toBe(false);
    const answerSpaceRegions = [{pageNumber:2,box:[0,0,1,.2] as [number,number,number,number]}];
    expect(sameQuestionScope(unit,{...correction,answerSpaceRegions})).toBe(false);
    const linked = {...unit,answerSpaces:[{pageKey:"q:02",box:answerSpaceRegions[0]!.box}]};
    expect(sameQuestionScope(linked,{...correction,answerSpaceRegions})).toBe(true);
    expect(sameQuestionScope(linked,correction)).toBe(true);
    expect(sameQuestionScope(linked,{...correction,answerSpaceRegions:[]})).toBe(false);
  });
  it("validates metadata-only answer spaces and prevents conflicting ownership",()=>{
    const m = {...manifest,pageKeys:["q:01","q:02","q:03","s:04"]};
    const other = {...unit,unitId:"other",answerSpaces:[{pageKey:"q:02",box:[0,0,1,.2] as [number,number,number,number]}]};
    const validate = (raw: unknown) => validateAnswerSpaceRegions(raw,m,[other],unitId);
    expect(validate([{pageNumber:2,box:[0,.2,1,.8],fragmentId:"forged",pageKey:"s:04"},{pageNumber:3,box:[0,0,1,.2]}]))
      .toEqual([{pageNumber:2,box:[0,.2,1,.8]},{pageNumber:3,box:[0,0,1,.2]}]);
    expect(validate([])).toEqual([]);
    expect(()=>validate([{pageNumber:1,box:[0,.1,1,.1]}])).toThrow(/overlaps/);
    expect(()=>validate([{pageNumber:2,box:[0,.1,1,.2]}])).toThrow(/overlaps/);
    expect(()=>validate([{pageNumber:4,box:[0,0,1,.2]}])).toThrow(/analysed/);
    expect(()=>validate([{pageNumber:2,box:[0,.3,1,.8]}])).toThrow(/analysed/);
    expect(()=>validate([{pageNumber:1,box:[0,.2,1,.2]},{pageNumber:3,box:[0,0,1,.2]}])).toThrow(/analysed/);
    expect(validateAnswerSpaceRegions([{pageNumber:2,box:[0,0,1,.2]}],m,[other],other.unitId)).toHaveLength(1);
  });
  it.each(["identity_conflict","stale_source","source_unverified"])("ignores inactive automatic %s geometry but protects manual corrections",structureReview=>{
    const m={...manifest,pageKeys:["q:01"]};
    const other={...unit,unitId:"other",structureReview};
    const selected=[{pageNumber:1,box:[0,0,1,.2]}];
    expect(validateAnswerSpaceRegions(selected,m,[other],unitId)).toEqual(selected);
    expect(()=>validateAnswerSpaceRegions(selected,m,[{...other,manualQuestion:correction}],unitId)).toThrow(/overlaps/);
  });
  it("does not resolve automatic v4 evidence through the legacy integer resolver",async()=>{
    const inconsistentLegacyFields={...unit,questionMarks:99};
    expect(await activeScheme(inconsistentLegacyFields,manifest,harnessFor(null),ctx)).toEqual(inconsistentLegacyFields);
  });
  it("uses manual regions and explicit conflict confirmation while preserving the original unit",async()=>{
    const source={...unit,marks:{...unit.marks!,questionMaximum:3}};
    const changed={...scheme,content:{...scheme.content,schemeMaxMarks:2}};
    const blocked=await activeScheme(source,manifest,harnessFor(changed),ctx);
    expect(blocked.marks).toMatchObject({status:"conflict",maximum:null});
    const reviewed=await activeScheme(source,manifest,harnessFor({...changed,confirmMaximumConflict:true}),ctx);
    expect(reviewed).toMatchObject({unitId,rubric:{contractVersion:4,fragments:[],marks:{status:"resolved",maximum:2,source:"manual"}},schemeRegions:scheme.regions,requiresVisualGrading:true});
    expect(source.rubric?.schemeText).toBe("Original");
  });
  it("preserves fractional verified evidence and rejects unsupported manual maxima explicitly",async()=>{
    const source={...unit,marks:{...unit.marks!,questionMaximum:2.5}};
    const blocked=await activeScheme(source,manifest,harnessFor(scheme),ctx);
    expect(blocked.marks).toMatchObject({status:"conflict",maximum:null,questionMaximum:2.5,schemeMaximum:3});
    expect(()=>validateSchemeContent({schemeText:"A",schemeMaxMarks:2.5},4)).toThrow(/whole-number/);
  });
  it("only clears review after an explicit complete manual question and scheme",async()=>{
    const pending={...unit,manualQuestion:correction,structureReview:"manual_scheme_required",rubric:undefined,marks:undefined};
    expect((await activeScheme(pending,manifest,harnessFor(scheme),ctx)).structureReview).toBeUndefined();
    expect((await activeScheme({...pending,structureReview:"identity_conflict"},manifest,harnessFor(scheme),ctx)).structureReview).toBe("identity_conflict");
    expect((await activeScheme({...pending,manualQuestion:{...correction,contextComplete:false}},manifest,harnessFor(scheme),ctx)).structureReview).toBe("manual_scheme_required");
    expect((await activeScheme(pending,manifest,harnessFor({...scheme,content:{...scheme.content,schemeText:"[UNREADABLE]"}}),ctx)).structureReview).toBe("manual_scheme_required");
  });
  it("allows historical finalized analysis and v4 review while blocking pending structuring",()=>{
    expect(isFinalAnalysis({status:"complete"})).toBe(true);
    expect(isFinalAnalysis({status:"complete",extractionVersion:4})).toBe(false);
    const structure={state:"review" as const,code:null,canRetry:false,inputDigest:null,promptHash:null,routeHash:null,pageCounts:{question:1,scheme:1},projection:null};
    expect(isFinalAnalysis({status:"complete_with_failures",extractionVersion:4,structure})).toBe(true);
    expect(isFinalAnalysis({status:"running",extractionVersion:4,structure})).toBe(false);
    expect(isFinalAnalysis({status:"complete",extractionVersion:4,structure:{...structure,state:"structuring"}})).toBe(false);
  });
});
