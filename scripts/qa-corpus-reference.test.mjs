import { test } from "vitest";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { normalizeReference, loadCorpusReferences, resolveCorpusReference, compareReference, evidenceDigest, scoreReferenceGrades } from "./qa-corpus-reference.mjs";
import { fileURLToPath } from "node:url";

const dir=fileURLToPath(new URL("../tmp/schema-qa/v3-campaign/continuation/ground-truth/",import.meta.url));
// Synthetic inputs keep ordinary clean-checkout tests independent of the
// ignored campaign artifacts. The corpus integration test uses the real files
// when present and is explicitly skipped otherwise.
const inventory=n=>Array.from({length:n},(_,i)=>({page:i+1,kind:"synthetic"}));
const syntheticLeaf=(id,questionPages,schemePages,max)=>({id,questionPages,schemePages,
  printedQuestionMax:max,printedSchemeMax:max,variants:[{kind:"correct",answer:"Synthetic answer "+id,expectedAward:max}]});
const mrsm=normalizeReference("mrsm",{paper:"synthetic MRSM",questionPages:inventory(42),schemePages:inventory(28),
  units:[syntheticLeaf("3(a)(i)",[6],[6],1),syntheticLeaf("3(a)(ii)",[6],[6],1),syntheticLeaf("3(a)(iii)",[6],[6],2),
    syntheticLeaf("3(b)",[7],[6],2)],parentUnitCases:[{id:"3(a)",questionPages:[6],schemePages:[6],effectiveMaximum:4,
    childAllocations:{i:1,ii:1,iii:2},variants:[{kind:"correct",answer:"Synthetic full parent answer",expectedAward:4,childAwards:{i:1,ii:1,iii:2}}]}]});
const sel=normalizeReference("selangor",{paper:"synthetic Selangor",questionPages:inventory(23),schemePages:inventory(18),
  units:[syntheticLeaf("6(b)(ii)@10",[10],[9],2),{...syntheticLeaf("6(b)(ii)@11",[11],[9],2),status:"identity_conflict"},
    {...syntheticLeaf("4(d)",[7],[7],1),printedSchemeMax:2,status:"maximum_conflict"}]});
function unit(id, qPages, sPages, max, opts={}){
  const {children=[],questionMax=max,schemeMax=max,status="resolved",printedId,flags=[],...rest}=opts;
  return {unitId:id,runId:"run-1",printedUnitId:printedId,questionText:"Captured question",questionClosed:true,
    ...(children.length?{questionScope:{children,complete:true,requirement:"required",parentMaxMarks:questionMax}}:{}),
    fragments:qPages.map(n=>({pageKey:"q:"+String(n).padStart(2,"0"),box:[0,0,1,1]})),schemePages:sPages,
    marks:{maximum:max,questionMaximum:questionMax,schemeMaximum:schemeMax,status,children},
    rubric:{contractVersion:3,completeness:"complete",schemeText:"Captured Markdown",fragments:sPages.map(n=>({pageKey:"s:"+n,pageNumber:n,partIndex:0}))},
    driftFlags:flags,...rest};
}
const review=(r,u,overrides={})=>({unitId:u.unitId,referenceSha256:r.referenceSha256,evidenceSha256:evidenceDigest(r,u),
  reviewer:"test reviewer (synthetic)",sourceLocator:"synthetic PDF Q7/S6",question:"exact",markdown:"exact",notes:"Synthetic review record used solely for testing.",...overrides});
const cFor=(r,id)=>r.cases.find(c=>c.referenceId===id&&c.kind==="correct");
const mFor=(r,id)=>r.mappings.find(m=>m.referenceId===id);
const receipt=(c,award=c.expectedAward,max=c.expectedMax,overrides={})=>({caseId:c.caseId,unitId:c.unitId,runId:c.runId,evidenceSha256:c.evidenceSha256,
  savedAnswer:c.answer,revision:1,row:{unitId:c.unitId,revision:1,state:"committed",grade:{finalMarks:award,effectiveMaximum:max}},...overrides});
test.skipIf(!existsSync(dir+"index.json"))("all five indexed source digests and exact denominators, empty extraction does not pass",async()=>{
  const refs=await loadCorpusReferences(dir);
  assert.equal(refs.size,5);
  const all=[...refs.values()];
  assert.equal(all.reduce((n,r)=>n+r.cases.length,0),468);
  assert.equal(all.reduce((n,r)=>n+r.leaves.length,0),273);
  assert.equal(all.reduce((n,r)=>n+r.questionPages.length+r.schemePages.length,0),237);
  assert.deepEqual(all.map(r=>r.cases.length),[75,145,49,46,153]);
  const status={};for(const r of all)for(const c of r.cases)status[c.status]=(status[c.status]??0)+1;
  assert.deepEqual(status,{exact:443,non_executable:7,blocked:8,review:10});
  assert.equal(resolveCorpusReference(refs,"Selangor Set 2 Chemistry"),refs.get("selangor"));
  assert.equal(resolveCorpusReference(refs,"Unknown"),null);
  const cmp=compareReference(refs.get("mrsm"),[]);assert.equal(cmp.leaves.counts.missing,54);
  assert.equal(cmp.pages.counts.missing,70);assert.equal(cmp.leafReviewMetrics.markdown.counts.unmapped,54);
  assert.equal(scoreReferenceGrades(cmp).scoredDenominator,0);
});
test("direct source identity/marks/pages are separate from actual Markdown and question fidelity",()=>{
  const u=unit("3(b)",[7],[6],2), cmp=compareReference(mrsm,[u]);
  assert.equal(mFor(cmp,"3(b)").status,"exact");
  assert.equal(cmp.reviewMetrics.markdown.counts.unreviewed,1);
  assert.equal(cmp.cases.find(c=>c.caseId===cFor(mrsm,"3(b)").caseId).admission,"review");
  const verified=compareReference(mrsm,[u],{reviews:[review(mrsm,u)]});
  assert.equal(verified.reviewMetrics.markdown.counts.exact,1);
  assert.equal(verified.cases.find(c=>c.caseId===cFor(mrsm,"3(b)").caseId).admission,"exact");
  for(const reviews of [[review(mrsm,u,{markdown:"mismatch"})],[review(mrsm,u,{reviewer:""})],[review(mrsm,u,{referenceSha256:"old"})],[review(mrsm,u),review(mrsm,u)]]){
    assert.equal(compareReference(mrsm,[u],{reviews}).cases.find(c=>c.caseId===cFor(mrsm,"3(b)").caseId).admission,"review");
  }
  assert.equal(compareReference(mrsm,[{...u,rubric:{...u.rubric,schemeText:"changed"}}],{reviews:[review(mrsm,u)]}).reviewMetrics.markdown.counts.unreviewed,1);
});
test("wrong page, mismatch maximum, missing printed maximum, manual repair, incomplete Markdown block exact admission",()=>{
  const variants=[unit("3(b)",[6],[6],2),unit("3(b)",[7],[7],2),unit("3(b)",[7],[6],1),
    unit("3(b)",[7],[6],2,{questionMax:null}),unit("3(b)",[7],[6],2,{manualScheme:{}}),
    unit("3(b)",[7],[6],2,{rubric:{contractVersion:3,completeness:"incomplete",schemeText:"partial"}})];
  for(const u of variants){
    const cmp=compareReference(mrsm,[u],{reviews:[review(mrsm,u)]});
    assert.equal(mFor(cmp,"3(b)").status,"review");
    assert.equal(cmp.cases.find(c=>c.caseId===cFor(mrsm,"3(b)").caseId).admission,"review");
  }
});
test("scoped Roman leaves map to exact child labels but only explicit parent case can grade",()=>{
  const children=[{label:"(i)",maxMarks:1},{label:"(ii)",maxMarks:1},{label:"(iii)",maxMarks:2}];
  const u=unit("3(a)",[6],[6],4,{children,questionMax:null});
  const cmp=compareReference(mrsm,[u],{reviews:[review(mrsm,u)]});
  assert.equal(mFor(cmp,"3(a)(i)").scope,"(i)");
  assert.equal(mFor(cmp,"3(a)(i)").status,"scoped");
  assert.equal(mFor(cmp,"3(a)(i)").checks.sMax,"unverified");
  assert.ok(cmp.cases.filter(c=>c.referenceId.startsWith("3(a)(")).every(c=>c.admission==="review"));
  const parent=cmp.cases.find(c=>c.parent&&c.kind==="correct");
  assert.equal(parent.admission,"exact");
  const r=receipt(parent,4,4);
  r.row.grade.childSubtotals=children.map(c=>({label:c.label,marks:c.maxMarks}));
  assert.equal(scoreReferenceGrades(cmp,[r]).exactAwards,1);
  r.row.grade.childSubtotals=[{label:"(i)",marks:2},{label:"(ii)",marks:0},{label:"(iii)",marks:2}];
  assert.equal(scoreReferenceGrades(cmp,[r]).exactAwards,0);
  const extra=unit("3(a)",[6],[6],4,{children:[...children,{label:"(iv)",maxMarks:0}]});
  const x=compareReference(mrsm,[extra],{reviews:[review(mrsm,extra)]});
  assert.equal(x.extraScopes.length,1);assert.equal(x.cases.find(c=>c.parent).admission,"review");
});
test("direct plus scoped occurrence and duplicate IDs are ambiguous, not fuzzy-selected",()=>{
  const parent=unit("3(a)",[6],[6],4,{children:[{label:"(i)",maxMarks:1}]});
  const direct=unit("3(a)(i)",[6],[6],1);
  assert.equal(mFor(compareReference(mrsm,[parent,direct]),"3(a)(i)").status,"ambiguous");
  assert.equal(mFor(compareReference(mrsm,[direct,direct]),"3(a)(i)").status,"ambiguous");
  const a=unit("6(b)(ii)@10.1",[10],[9],2,{printedId:"6(b)(ii)",flags:["identity_collision"]});
  const b=unit("6(b)(ii)@11.1",[11],[9],2,{printedId:"6(b)(ii)",flags:["identity_collision"]});
  const cmp=compareReference(sel,[a,b]);
  assert.equal(mFor(cmp,"6(b)(ii)@10").unitId,a.unitId);assert.equal(mFor(cmp,"6(b)(ii)@11").unitId,b.unitId);
  assert.equal(mFor(cmp,"6(b)(ii)@11").status,"review");
});
test("physical page denominator and unexpected units remain visible",()=>{
  const cmp=compareReference(mrsm,[unit("99(a)",[7],[6],2)],{pages:[
    {pageKey:"q:01",status:"committed"},{pageKey:"q:02",status:"failed"},
    {pageKey:"s:01",status:"committed"},{pageKey:"s:01",status:"committed"},{pageKey:"q:99",status:"committed"}
  ]});
  assert.deepEqual(cmp.pages.counts,{ambiguous:1,committed:1,failed:1,missing:67});
  assert.deepEqual(cmp.pages.extra,["q:99"]);assert.deepEqual(cmp.extra,["99(a)"]);
});
test("independent score requires real bound row, persisted exact answer, current revision, and reviewed extraction",()=>{
  const u=unit("3(b)",[7],[6],2), cmp=compareReference(mrsm,[u],{reviews:[review(mrsm,u)]});
  const c=cmp.cases.find(c=>c.caseId===cFor(mrsm,"3(b)").caseId);
  assert.equal(c.admission,"exact");
  const r=receipt(c);
  assert.equal(scoreReferenceGrades(cmp,[r]).scoredDenominator,1);
  assert.equal(scoreReferenceGrades(cmp,[r]).exactAwards,1);
  assert.equal(scoreReferenceGrades(cmp,[receipt(c,1)]).eligibleOutcomes.incorrect,1);
  for(const bad of [receipt(c,2,3),receipt(c,3,2),{...r,savedAnswer:"different"},{...r,revision:2},{...r,runId:"other"}]){
    assert.equal(scoreReferenceGrades(cmp,[bad]).scoredDenominator,0);
  }
  assert.equal(scoreReferenceGrades(cmp,[r,r]).eligibleOutcomes.invalid_receipt,1);
  const rr={...r,row:{unitId:c.unitId,revision:1,state:"failed",code:"E_GRADE_REVIEW"}};
  assert.equal(scoreReferenceGrades(cmp,[rr]).eligibleOutcomes.needs_review,1);
  const uncertain={...r,row:{unitId:c.unitId,revision:1,state:"uncertain",code:"E_GRADE_RESPONSE",grade:null}};
  const failedScore=scoreReferenceGrades(cmp,[uncertain]);
  assert.equal(failedScore.scoredDenominator,0);
  assert.equal(failedScore.eligibleOutcomes.uncertain,1);
  assert.equal(failedScore.outcomes.find(o=>o.caseId===c.caseId).outcome,"uncertain");
  assert.equal(scoreReferenceGrades(compareReference(mrsm,[u]),[r]).allOutcomes.not_eligible_receipt,1);
});
test("known source maximum conflict is counted separately and never a score",()=>{
  const u=unit("4(d)",[7],[7],null,{questionMax:1,schemeMax:2,status:"conflict",flags:["mark_mismatch"]});
  const cmp=compareReference(sel,[u]);const c=cmp.cases.find(c=>c.referenceId==="4(d)");
  assert.equal(c.admission,"blocked");assert.equal(mFor(cmp,"4(d)").sourceBlockedConfirmed,true);
  const r={caseId:c.caseId,unitId:u.unitId,runId:u.runId,evidenceSha256:evidenceDigest(sel,u),savedAnswer:c.answer,dispatched:false,code:"E_GRADE_MAXIMUM"};
  const s=scoreReferenceGrades(cmp,[r]);assert.equal(s.blockedOutcomes.blocked_confirmed,1);assert.equal(s.scoredDenominator,0);
  assert.equal(scoreReferenceGrades(cmp,[{...r,dispatched:true}]).blockedOutcomes.blocked_unverified_or_violation,1);
});

