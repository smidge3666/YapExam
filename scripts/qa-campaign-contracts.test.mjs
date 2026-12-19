import assert from "node:assert/strict";
import { test } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { assertResumable, assertGradeUncertaintyBudget, newJournal, validateRoutes, validateCreditBudget, fixtureAdmission, gradeOutcome, receiptLedger, durableJson, inspectMainBuild, questionPagesReady, stageDiagnostic, validatePageEvidence, verifyZeroDispatchPrevious, verifySettledPartialPrevious, validationOnlyFailure, validateCarriedPromptChange, partialGradeAdmission, restrictPartialGradeCases, restrictSafeGradeCases, gradePaperDisposition, gradeCaseDisposition } from "./qa-campaign-contracts.mjs";
test("third settled review stops further grading across papers and on resume",()=>{
  const j=newJournal("hash",[{key:"one"},{key:"two"}]);
  const review={state:"terminal",outcome:"needs_review"};
  j.papers.one.cases.a=review;
  j.papers.one.cases.b={state:"terminal",outcome:"committed"};
  j.papers.two.cases.c=review;
  assertGradeUncertaintyBudget(j);
  assertResumable(j,"hash");
  j.papers.two.cases.d=review;
  assert.throws(()=>assertGradeUncertaintyBudget(j),{code:"grade_uncertainty_limit"});
  assert.throws(()=>assertResumable(j,"hash"),{code:"grade_uncertainty_limit"});
});
test("safety review cannot widen exact source admission or reuse stale evidence",()=>{
  const a={caseId:"a",unitId:"1(a)",runId:"run",evidenceSha256:"a".repeat(64),admission:"exact"};
  const b={...a,caseId:"b",unitId:"2(a)"};
  const c={...a,caseId:"c",admission:"review"};
  const input={cases:[a,b,c],caseCounts:{denominator:3}};
  const rows=[{...a,disposition:"safe",reason:"school_concept"},{...b,disposition:"excluded",reason:"not_suitable"}];
  const result=restrictSafeGradeCases(input,rows);
  assert.deepEqual(result.caseCounts.admission,{exact:1,excluded:1,review:1});
  assert.deepEqual(result.safetyGradeAdmission,{referenceDenominator:3,screenedDenominator:2,eligibleDenominator:1,safetyExcludedDenominator:1});
  assert.equal(result.cases[1].admissionReason,"safety_not_suitable");
  assert.equal(b.admission,"exact");
  for(const bad of [[],[rows[0],rows[0]],[rows[0],{...rows[1],runId:"other"}],[rows[0],{...rows[1],evidenceSha256:"b".repeat(64)}],[rows[0],{...rows[1],caseId:"c"}],[rows[0],{...rows[1],disposition:"unknown"}]])assert.throws(()=>restrictSafeGradeCases(input,bad));
});
test("settled partial successor accepts only exact parser evidence, finite unused cap and zero uncertain cases",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"round3-partial-"));
  const digest=s=>createHash("sha256").update(s).digest("hex");
  try{
    const path=join(dir,"budget.json"),extract=join(dir,"putrajaya","extraction");
    const vision={providerId:"p",modelId:"m"},routes={vision};
    const budget={version:1,mode:"request-count-only",cap:900,deadlineMs:99999,routes:{vision:{}}},raw=JSON.stringify(budget);
    const old={campaignId:"campaign",attemptId:"second",profile:"/fixture",sessions:{},routes,budgetFile:path};
    const next={...old,attemptId:"third",previousAttemptId:"second",previousEvidence:{}};
    const checkpoint={...newJournal("fixture",["putrajaya","mrsm","pahang","selangor","johor"].map(key=>({key}))),stopReason:"explicit_reconciliation_required",dispatchReservations:3,liabilityCredits:null};
    await mkdir(extract,{recursive:true});await mkdir(path+".receipts");
    await writeFile(path,raw);await durableJson(path+".state",{version:1,count:3,liabilityCredits:null,configSha256:digest(raw)});
    for(let i=1;i<=3;i++)await durableJson(join(path+".receipts",String(i).padStart(6,"0")+".json"),{role:"vision",ordinal:i,timestampMs:1,liabilityCredits:null});
    await durableJson(path+".stop",{reason:"parent-paper-stop"});await durableJson(join(dir,"config.json"),old);
    await durableJson(join(dir,"failure.json"),{stage:"extraction_evidence",paper:"putrajaya",code:"incomplete_extraction"});
    const pageStates=[],summaryPages=[];
    let badRecord;
    for(const [slot,n,prefix] of [["question",28,"q"],["scheme",19,"s"]]){
      for(let i=1;i<=n;i++){
        const pageKey=prefix+":"+String(i).padStart(2,"0"),failed=pageKey==="s:01";
        const item={pageKey,slot,pageNumber:i,status:failed?"failed":"committed"};
        const record={...item,runId:"run",producer:failed?"vision":"local_blank",providerId:failed?"p":null,modelId:failed?"m":null,requestSettings:failed?{}:null,prompt:failed?{promptSource:"bundled",promptHash:"a".repeat(64)}:null,modelCalls:failed?3:0,error:failed?{code:"malformed_output",validation:{checkName:"shape",fieldPath:"units",summary:"shape rejected"}}:null};
        if(failed)badRecord=record;
        pageStates.push(item);summaryPages.push({...item,recordPresent:true,issues:[],readError:null});
        await durableJson(join(extract,pageKey.replace(":","-")+".json"),record);
      }
    }
    assert.equal(validationOnlyFailure(badRecord),true);assert.equal(validationOnlyFailure({...badRecord,error:{code:"malformed_output"}}),false);
    const state={runId:"run",status:"complete_with_failures",pagesTotal:47,pagesDone:47,pagesFailed:1,modelCalls:3,stale:false,promptChanged:false,schemaContextChanged:false,activePageKeys:{question:null,scheme:null},pageStates,failedPages:[{pageKey:"s:01",slot:"scheme",pageNumber:1,error:"malformed_output"}]};
    const summary={runId:"run",status:state.status,expectedPages:47,seenPages:47,missingPages:[],issues:[],unitsError:null,unitCount:1,pages:summaryPages,allCommitted:false};
    await durableJson(join(extract,"state.json"),state);await durableJson(join(extract,"summary.json"),summary);await durableJson(join(extract,"units.json"),[{runId:"run",unitId:"1(a)"}]);
    const {readFile}=await import("node:fs/promises");
    const pins={summarySha256:digest(await readFile(join(extract,"summary.json"))),unitsSha256:digest(await readFile(join(extract,"units.json")))};
    next.previousEvidence.putrajaya=pins;
    checkpoint.papers.putrajaya.analysis={state:"terminal",complete:false,runId:"run",before:0,after:3,pages:47,unitsHash:pins.unitsSha256};
    await durableJson(join(dir,"checkpoint.json"),checkpoint);
    const successor={...budget,cap:897};
    const result=await verifySettledPartialPrevious(dir,next,successor);
    assert.equal(result.dispatchReservations,3);assert.equal(result.terminal.putrajaya.evidence.pagesFailed,1);assert.equal(result.pending.length,4);
    // The bundled prompt can have changed before the predecessor captured its
    // terminal state. Persisted true must require the same exact proof as drift
    // discovered at successor startup.
    await durableJson(join(extract,"state.json"),{...state,promptChanged:true});
    await assert.rejects(()=>verifySettledPartialPrevious(dir,next,successor));
    const change={oldSha256:"a".repeat(64),newSha256:"b".repeat(64)};
    const changed={...next,previousPromptChange:change};
    const carried=(await verifySettledPartialPrevious(dir,changed,successor)).terminal.putrajaya.evidence;
    const oldOnly=validateCarriedPromptChange(change,carried,"bundled",change.newSha256);
    assert.deepEqual(oldOnly.oldPages,["s:01"]);assert.equal(oldOnly.newCount,0);
    const mixed={...carried,rawPages:{...carried.rawPages,"q:01":"c".repeat(64)},promptOrigins:[...carried.promptOrigins,{pageKey:"q:01",documentSha256:"c".repeat(64),promptSource:"bundled",promptHash:change.newSha256}]};
    const inventory=validateCarriedPromptChange(change,mixed,"bundled",change.newSha256);
    assert.equal(inventory.oldCount,1);assert.equal(inventory.newCount,1);
    assert.deepEqual(inventory.oldPages,["s:01"]);assert.deepEqual(inventory.newPages,["q:01"]);
    assert.throws(()=>validateCarriedPromptChange(change,{...mixed,promptOrigins:[...carried.promptOrigins,{...mixed.promptOrigins.at(-1),promptHash:"d".repeat(64)}]},"bundled",change.newSha256));
    assert.throws(()=>validateCarriedPromptChange(change,{...mixed,promptOrigins:[...carried.promptOrigins,{...mixed.promptOrigins.at(-1),promptSource:"user"}]},"bundled",change.newSha256));
    assert.throws(()=>validateCarriedPromptChange(change,{...mixed,promptOrigins:[...carried.promptOrigins,{...mixed.promptOrigins.at(-1),documentSha256:"e".repeat(64)}]},"bundled",change.newSha256));
    assert.throws(()=>validateCarriedPromptChange(change,carried,"user",change.newSha256));
    assert.throws(()=>validateCarriedPromptChange(change,carried,"bundled","c".repeat(64)));
    await assert.rejects(()=>verifySettledPartialPrevious(dir,{...changed,previousPromptChange:{...change,oldSha256:"c".repeat(64)}},successor));
    await durableJson(join(extract,"state.json"),state);
    await assert.rejects(()=>verifySettledPartialPrevious(dir,next,{...successor,cap:900}));
    await durableJson(path+".stop",{reason:"provider-status"});await assert.rejects(()=>verifySettledPartialPrevious(dir,next,successor));
    await durableJson(path+".stop",{reason:"parent-paper-stop"});
    await durableJson(join(extract,"s-01.json"),{...badRecord,error:{code:"malformed_output"}});
    await assert.rejects(()=>verifySettledPartialPrevious(dir,next,successor));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test("new attempt accepts only stopped zero-dispatch predecessor with same campaign sessions",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"round3-previous-"));
  try{
    const path=join(dir,"budget.json");
    const budget={version:1,mode:"request-count-only",cap:900,routes:{vision:{}}};
    const raw=JSON.stringify(budget);
    const hash=createHash("sha256").update(raw).digest("hex");
    const old={campaignId:"campaign",profile:"/fixture",sessions:{putrajaya:{sessionId:"fixture"}},budgetFile:path};
    const next={...old,attemptId:"second",previousAttemptId:"campaign"};
    const checkpoint={...newJournal("fixture",["putrajaya","mrsm","pahang","selangor","johor"].map(key=>({key}))),stopReason:"explicit_reconciliation_required",dispatchReservations:0,liabilityCredits:null};
    await writeFile(path,raw);await mkdir(path+".receipts");
    await durableJson(path+".state",{version:1,count:0,liabilityCredits:null,configSha256:hash});
    await durableJson(join(dir,"config.json"),old);await durableJson(join(dir,"checkpoint.json"),checkpoint);
    await assert.rejects(()=>verifyZeroDispatchPrevious(dir,next));
    await writeFile(path+".stop","stopped");
    assert.equal((await verifyZeroDispatchPrevious(dir,next)).dispatchReservations,0);
    await assert.rejects(()=>verifyZeroDispatchPrevious(dir,{...next,sessions:{}}));
    checkpoint.papers.putrajaya.analysis.state="inflight";
    await durableJson(join(dir,"checkpoint.json"),checkpoint);
    await assert.rejects(()=>verifyZeroDispatchPrevious(dir,next));
    checkpoint.papers.putrajaya.analysis.state="pending";
    await durableJson(join(dir,"checkpoint.json"),checkpoint);
    await durableJson(join(path+".receipts","000001.json"),{role:"vision",ordinal:1,timestampMs:1,liabilityCredits:null});
    await durableJson(path+".state",{version:1,count:1,liabilityCredits:null,configSha256:hash});
    await assert.rejects(()=>verifyZeroDispatchPrevious(dir,next));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test("actual PageMapState contract distinguishes local blank, Vision commit, failed and pending",()=>{
  const vision={providerId:"p",modelId:"m"}, item={pageKey:"q:01",slot:"question",pageNumber:1,status:"committed"};
  const base={...item,runId:"run"};
  assert.deepEqual(validatePageEvidence(item,{...base,producer:"local_blank",providerId:null,modelId:null,requestSettings:null},"run",vision),[]);
  const record={...base,producer:"vision",providerId:"p",modelId:"m",modelCalls:1,requestSettings:{thinking:"medium",maxOutputTokens:null,temperature:null}};
  assert.deepEqual(validatePageEvidence(item,record,"run",vision),[]);
  assert.ok(validatePageEvidence(item,{...record,modelId:"other"},"run",vision).includes("vision_route_mismatch"));
  assert.ok(validatePageEvidence(item,{...record,modelCalls:0},"run",vision).includes("vision_model_attempt_missing"));
  assert.ok(validatePageEvidence(item,null,"run",vision).includes("missing_settled_record"));
  assert.deepEqual(validatePageEvidence({...item,status:"pending"},null,"run",vision),[]);
  assert.deepEqual(validatePageEvidence({...item,status:"failed"},{...base,status:"failed",producer:"vision",providerId:null,modelId:null,requestSettings:null,modelCalls:0},"run",vision),[]);
  assert.ok(validatePageEvidence(item,{...record,status:"failed"},"run",vision).includes("page_status_mismatch"));
});
test("page-count readiness awaits actual CDP result; diagnostics omit raw messages",async()=>{
  const page={evaluate:async()=>28};
  assert.equal(await questionPagesReady(page,28),true);
  assert.equal(await questionPagesReady(page,27),false);
  assert.deepEqual(stageDiagnostic("question_readiness","putrajaya",Error("Timed out: question page readiness")),{stage:"question_readiness",paper:"putrajaya",kind:"timeout",code:"timeout"});
  assert.deepEqual(stageDiagnostic("analysis_estimate","mrsm",Error("analysis:estimate:E_INVALID")),{stage:"analysis_estimate",paper:"mrsm",kind:"ipc",code:"E_INVALID"});
  assert.deepEqual(stageDiagnostic("session_preflight","putrajaya",Error("secret content example")), {stage:"session_preflight",paper:"putrajaya",kind:"error",code:"unknown"});
});
const roles=["vision","grader","formatter"];
const mockRoute={kind:"api-compatible",providerId:"fixture",modelId:"fixture-model",baseUrl:"https://fixture.invalid/v1",thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:null,maxCreditsPerSend:100,liabilityBasis:"provider-guaranteed-per-request",liabilityEvidence:"synthetic test only; not a provider guarantee"};
const routes=Object.fromEntries(roles.map(r=>[r,{...mockRoute}]));
const budget={version:1,cap:900,creditCap:80_000_000,deadlineMs:1,routes:Object.fromEntries(roles.map(r=>[r,{providerId:"fixture",modelId:"fixture-model",endpoint:"https://fixture.invalid/v1/chat/completions",maxCreditsPerSend:100,liabilityBasis:"provider-guaranteed-per-request"}]))};
const config={approval:{spendBound:{unit:"credits",amount:80_000_000,basis:"provider-guaranteed-per-request"}},routes};
test("credit guard refuses absent guarantee, wrong basis and cap above 80M",()=>{
  validateCreditBudget(config,budget);
  assert.throws(()=>validateCreditBudget(config,{...budget,creditCap:80_000_001}));
  assert.throws(()=>validateCreditBudget(config,{...budget,routes:{...budget.routes,vision:{...budget.routes.vision,maxCreditsPerSend:null}}}));
  assert.throws(()=>validateCreditBudget({...config,routes:{...routes,vision:{...mockRoute,liabilityEvidence:""}}},budget));
  assert.throws(()=>validateCreditBudget({...config,approval:{spendBound:{...config.approval.spendBound,basis:"wallet-balance"}}},budget));
});
test("request-count-only is separate, explicitly approved and carries no credit ceiling",()=>{
  const countBudget={version:1,mode:"request-count-only",cap:900,deadlineMs:1,routes:Object.fromEntries(roles.map(r=>[r,{providerId:"fixture",modelId:"fixture-model",endpoint:"https://fixture.invalid/v1/chat/completions"}]))};
  const countConfig={approval:{basis:"request-count-only"},routes:Object.fromEntries(roles.map(r=>[r,{kind:"api-compatible",providerId:"fixture",modelId:"fixture-model"}]))};
  validateCreditBudget(countConfig,countBudget);
  assert.throws(()=>validateCreditBudget(countConfig,{...countBudget,creditCap:80_000_000}));
  assert.throws(()=>validateCreditBudget({...countConfig,approval:{basis:"unknown"}},countBudget));
  assert.throws(()=>validateCreditBudget(countConfig,{...countBudget,routes:{...countBudget.routes,vision:{...countBudget.routes.vision,maxCreditsPerSend:100}}}));
});
test("exact route preflight blocks route/model/option drift and Plan",()=>{
  const route={model:{providerId:"fixture",modelId:"fixture-model"},thinking:mockRoute.thinking,temperature:null,maxOutputTokens:null};
  const provider={id:"fixture",kind:"api-compatible",hasKey:true,baseUrl:mockRoute.baseUrl,models:[{id:"fixture-model",inputModalities:["image","text"]}]};
  const boot={providers:[provider],roleRouting:Object.fromEntries(roles.map(r=>[r,route]))},subject={settings:{roleOverrides:{}}};
  validateRoutes(boot,routes,subject);
  assert.throws(()=>validateRoutes(boot,{...routes,vision:{...mockRoute,kind:"chatgpt-plan"}},subject));
  assert.throws(()=>validateRoutes({...boot,roleRouting:{...boot.roleRouting,vision:{...route,temperature:0.5}}},routes,subject));
  assert.throws(()=>validateRoutes(boot,routes,{settings:{roleOverrides:{vision:route}}}));
});
test("inflight or blocked extraction/grade, changed fingerprints and sticky stop never resume",()=>{
  const j=newJournal("hash",[{key:"paper"}]);assertResumable(j,"hash");
  assert.throws(()=>assertResumable(j,"other"));
  j.papers.paper.analysis.state="inflight";assert.throws(()=>assertResumable(j,"hash"));
  j.papers.paper.analysis.state="terminal";j.papers.paper.cases.case={state:"inflight"};assert.throws(()=>assertResumable(j,"hash"));
  j.papers.paper.cases.case.state="blocked";assert.throws(()=>assertResumable(j,"hash"));
  j.papers.paper.cases.case.state="terminal";assertResumable(j,"hash");
  j.stopReason="stop";assert.throws(()=>assertResumable(j,"hash"));
});
test("worker5 admission requires exact digest and current run; uncertain grades are blocked",()=>{
  const c={admission:"exact",unitId:"1(a)",runId:"run",evidenceSha256:"a".repeat(64),expectedMax:2,expectedAward:1,answer:"fixture"};
  assert.equal(fixtureAdmission(c,"run").eligible,true);
  for(const change of [{admission:"review"},{runId:"other"},{unitId:"1(a)(i)"},{expectedAward:3},{evidenceSha256:null}])assert.equal(fixtureAdmission({...c,...change},"run").eligible,false);
  assert.equal(gradeOutcome(c,{revision:1,state:"uncertain"},1,routes).state,"blocked");
  const blocked=gradeOutcome(c,{revision:1,state:"uncertain",code:"E_GRADE_RESPONSE"},1,routes);
  assert.equal(blocked.reason,"grade_uncertain_E_GRADE_RESPONSE");
  assert.equal(stageDiagnostic("grade_evidence","mrsm",Object.assign(Error(blocked.reason),{code:blocked.reason})).code,blocked.reason);
  assert.equal(gradeOutcome(c,{revision:1,state:"failed",code:"E_GRADE_REVIEW",reviewReason:"review"},1,routes).outcome,"needs_review");
  assert.equal(gradeOutcome(c,{revision:1,state:"committed",grade:{route:{providerId:"other",model:"fixture-model"}}},1,routes).state,"blocked");
});
test("ledger validates credit liability, contiguous ordinals, config hash and persisted state",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"round3-ledger-"));
  try{
    const path=join(dir,"budget.json"),hash=createHash("sha256").update(JSON.stringify(budget)).digest("hex");
    await mkdir(path+".receipts");
    await durableJson(path+".state",{version:1,count:0,liabilityCredits:0,configSha256:hash});
    assert.deepEqual(await receiptLedger(path,budget,hash),{count:0,liabilityCredits:0});
    await durableJson(join(path+".receipts","000001.json"),{role:"vision",ordinal:1,timestampMs:1,liabilityCredits:100});
    await durableJson(path+".state",{version:1,count:1,liabilityCredits:100,configSha256:hash});
    assert.deepEqual(await receiptLedger(path,budget,hash),{count:1,liabilityCredits:100});
    await assert.rejects(()=>receiptLedger(path,budget,"b".repeat(64)));
    await durableJson(path+".state",{version:1,count:1,liabilityCredits:99,configSha256:hash});
    await assert.rejects(()=>receiptLedger(path,budget,hash));
    await durableJson(path+".state",{version:1,count:0,liabilityCredits:0,configSha256:hash});
    await assert.rejects(()=>receiptLedger(path,budget,hash));
  }finally{await rm(dir,{recursive:true,force:true});}
},12000);
test("main build pins dynamic chunk and rejects missing credit-aware guard",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"round3-build-"));
  try{
    await mkdir(join(dir,"chunks"));await writeFile(join(dir,"index.mjs"),"entry");
    await assert.rejects(()=>inspectMainBuild(dir));
    const chunk=join(dir,"chunks","ipc-handlers.js");
    await writeFile(chunk,"YAPEXAM_QA_BUDGET_FILE .receipts provider-guaranteed-per-request");
    const a=await inspectMainBuild(dir);
    assert.equal(a.files.find(f=>f.file==="chunks/ipc-handlers.js").guard,true);
    await writeFile(chunk,"YAPEXAM_QA_BUDGET_FILE .receipts provider-guaranteed-per-request changed");
    assert.notEqual((await inspectMainBuild(dir)).sha256,a.sha256);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test("count-only ledger preserves unknown liability as null, refuses zero",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"round3-count-ledger-"));
  try{
    const path=join(dir,"budget.json"),hash="a".repeat(64),b={mode:"request-count-only",cap:3,routes:{vision:{}}};
    await mkdir(path+".receipts");
    await durableJson(path+".state",{version:1,count:1,liabilityCredits:null,configSha256:hash});
    await durableJson(join(path+".receipts","000001.json"),{role:"vision",ordinal:1,timestampMs:1,liabilityCredits:null});
    assert.deepEqual(await receiptLedger(path,b,hash),{count:1,liabilityCredits:null});
    await durableJson(path+".state",{version:1,count:1,liabilityCredits:0,configSha256:hash});
    await assert.rejects(()=>receiptLedger(path,b,hash));
  }finally{await rm(dir,{recursive:true,force:true});}
});

// Partial grade admission is stricter than main final-analysis eligibility.
const unit={unitId:'1(a)',runId:'run',questionClosed:true,questionText:'Explain.',rubric:{contractVersion:3,completeness:'complete',schemeText:'P1: explanation [1]',fragments:[{pageKey:'s:01',pageNumber:1,partIndex:0}]},marks:{status:'resolved',maximum:1},driftFlags:[],fragments:[{pageKey:'q:01',partIndex:0}],schemePages:[1]};
const fixture={caseId:'case',admission:'exact',unitId:unit.unitId,runId:'run',evidenceSha256:'a'.repeat(64),expectedMax:1,expectedAward:1,answer:'Explanation.'};
const state={status:'complete_with_failures',runId:'run',stale:false,promptChanged:false,schemaContextChanged:false,pageStates:[{pageKey:'q:01',status:'committed'},{pageKey:'q:02',status:'failed'},{pageKey:'q:03',status:'committed'},{pageKey:'s:01',status:'committed'}]};
test('partial unit exact, closed, current and complete provenance',()=>{
 assert.equal(partialGradeAdmission(fixture,unit,state).eligible,true);
 for(const altered of [{...unit,questionClosed:false},{...unit,marks:{status:'conflict',maximum:null}},{...unit,schemeMaximumConflict:true},{...unit,fragments:[]},{...unit,stimulusSources:[{pageKey:'q:02'}]},{...unit,fragments:[...unit.fragments,{pageKey:'q:03'}]},{...unit,rubric:{...unit.rubric,completeness:'incomplete'}},{...unit,manualScheme:{}},{...unit,driftFlags:['family_uncertain']}])assert.equal(partialGradeAdmission(fixture,altered,state).eligible,false);
 for(const altered of [{...state,stale:true},{...state,promptChanged:true},{...state,schemaContextChanged:true},{...state,status:'running'}])assert.equal(partialGradeAdmission(fixture,unit,altered).eligible,false);
 assert.equal(partialGradeAdmission({...fixture,admission:'review'},unit,state).eligible,false);
});
test('full denominator remains, policy exclusion is separate from source exclusions',()=>{
 const cases=[fixture,{...fixture,caseId:'wrongUnit',unitId:'2(a)'},{...fixture,caseId:'maxConflict',admission:'blocked'},{...fixture,caseId:'missingSource',admission:'review'}];
 const result=restrictPartialGradeCases({cases,caseCounts:{denominator:cases.length}},[unit],state);
 assert.deepEqual(result.caseCounts.admission,{exact:1,excluded:1,blocked:1,review:1});
 assert.equal(result.partialGradeAdmission.referenceDenominator,4);assert.equal(result.partialGradeAdmission.sourceExactDenominator,2);assert.equal(result.partialGradeAdmission.eligibleDenominator,1);assert.equal(result.partialGradeAdmission.policyExcludedDenominator,1);assert.equal(result.partialGradeAdmission.excludedDenominator,3);
});

test("grade resume excludes inherited partial and retains only exact terminal receipts; rejects unfinished admission",()=>{
 const partial={state:"terminal",complete:false,terminalEvidence:{status:"complete_with_failures"}};
 assert.equal(gradePaperDisposition({...partial,inheritedFrom:"attempt2"}),"excluded_inherited");
 assert.equal(gradePaperDisposition(partial),"partial");
 assert.equal(gradePaperDisposition({state:"terminal",complete:true}),"complete");
 for(const a of [{state:"pending"},{state:"inflight"},{state:"blocked"},{state:"terminal",complete:false}])assert.throws(()=>gradePaperDisposition(a));
 const c={caseId:"case",unitId:"1(a)",runId:"run",admission:"exact",evidenceSha256:"digest"};
 const r={state:"terminal",receipt:{caseId:c.caseId,unitId:c.unitId,runId:c.runId,evidenceSha256:c.evidenceSha256}};
 assert.equal(gradeCaseDisposition(c,r),"retain");
 assert.equal(gradeCaseDisposition(c,undefined),"evaluate");
 assert.equal(gradeCaseDisposition(c,{state:"not_admitted"}),"evaluate");
 for(const state of ["inflight","blocked"])assert.throws(()=>gradeCaseDisposition(c,{...r,state}));
 assert.throws(()=>gradeCaseDisposition({...c,admission:"excluded"},r));
 assert.throws(()=>gradeCaseDisposition({...c,runId:"other"},r));
 assert.throws(()=>gradeCaseDisposition({...c,evidenceSha256:"other"},r));
});
