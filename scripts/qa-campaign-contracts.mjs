// Offline evidence, admission and no-replay checks. No campaign runner.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, open, rename, unlink, realpath, lstat, readdir } from "node:fs/promises";
import { resolve, join, dirname, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const pairs = [
  ["putrajaya", "KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf", "PERATURAN PERMARKAHAN K2 2026 put.pdf", 28, 19],
  ["mrsm", "SPMRSM_2026_Kimia_K2_Soalan.pdf", "SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf", 42, 28],
  ["pahang", "SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf", "SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf", 24, 15],
  ["selangor", "SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf", "SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf", 23, 18],
  ["johor", "k2 joh.pdf", "joh SKEMA P2.pdf", 23, 17],
];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const json = path => readFile(path, "utf8").then(JSON.parse);
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safeCode = value => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,100}$/.test(value) ? value : "unknown";
// Fixed stages and error classes only; raw assertion messages, CDP exceptions,
// provider responses, user paths and input content are never logged.
const diagnosticStages = new Set(["checkpoint","ledger_preflight","app_connect","session_preflight","session_open","analysis_state","question_readiness","page_ranges","analysis_estimate","budget_admission","analysis_start","analysis_settle","extraction_evidence","grading_preflight","fixture_admission","answer_save","grade_dispatch","grade_evidence","session_close","app_close","final_checkpoint"]);
export function stageDiagnostic(stage,paper,error) {
  const e=error??{};
  const code=safeCode(e.code);
  const message=typeof e.message==="string"?e.message:"";
  const ipc=/^([a-zA-Z]+:[a-zA-Z-]+):([A-Za-z0-9_.:-]{1,100})$/.exec(message);
  const fixedTimeout=/^Timed out: (?:question page readiness|paper open|session close|paper closed|renderer ready|CDP page startup)$/.test(message);
  const fixedCodes={"Incomplete extraction; retain evidence and stop":"incomplete_extraction","Analysis deadline":"analysis_deadline","Main budget stop latch":"budget_stop_latch","Budget deadline":"budget_deadline","Budget exhausted":"budget_exhausted","Interrupted":"interrupted","Electron failed to close; do not resume":"app_close_timeout"};
  const fixed=Object.hasOwn(fixedCodes,message)?fixedCodes[message]:null;
  return {stage:diagnosticStages.has(stage)?stage:"unknown_stage",paper:pairs.some(p=>p[0]===paper)?paper:null,kind:code==="ERR_ASSERTION"?"assertion":fixedTimeout?"timeout":ipc?"ipc":fixed||code!=="unknown"?"coded":"error",code:ipc?ipc[2]:code==="ERR_ASSERTION"?"assertion_failed":fixedTimeout?"timeout":fixed??code};
}
export async function questionPagesReady(page,expected) {
  assert.ok(Number.isSafeInteger(expected)&&expected>0);
  return await page.evaluate("document.querySelectorAll('.question-pane .pdf-page').length")===expected;
}
const pageKey = (slot, n) => (slot === "question" ? "q:" : "s:") + String(n).padStart(2,"0");

// Persist before every action with an unknown outcome; fsync data and parent directory.
export async function durableJson(path, value) {
  const temp = path + "." + randomUUID() + ".tmp";
  const fd = await open(temp, "wx", 0o600);
  try { await fd.writeFile(JSON.stringify(value,null,2)+"\n"); await fd.sync(); }
  finally { await fd.close(); }
  await rename(temp,path);
  const dir = await open(dirname(path),"r");
  try { await dir.sync(); } finally { await dir.close(); }
}

export function assertResumable(journal, fingerprint) {
  assert.equal(journal.version,3,"Unsupported checkpoint");
  assert.equal(journal.fingerprint,fingerprint,"Campaign inputs changed");
  assert.ok(!journal.stopReason,"Prior campaign stopped: explicit reconciliation required");
  for (const item of Object.values(journal.papers)) {
    assert.ok(!["inflight","blocked"].includes(item.analysis?.state),"Analysis admission uncertain; no automatic replay");
    for (const record of Object.values(item.cases??{}))
      assert.ok(!["inflight","blocked"].includes(record.state),"Grade admission uncertain; no automatic replay");
  }
  assertGradeUncertaintyBudget(journal);
}
// Grade launch must never admit a fresh extraction or race a paper still
// being processed by the extraction phase. Check every paper up front.
export function gradePaperDisposition(analysis) {
  assert.equal(analysis?.state,"terminal","Final extraction evidence required before grading");
  if(analysis.complete===true)return "complete";
  assert.equal(analysis.complete,false);
  assert.equal(analysis.terminalEvidence?.status,"complete_with_failures","Missing settled partial evidence");
  return analysis.inheritedFrom?"excluded_inherited":"partial";
}
export function gradeCaseDisposition(c,record) {
  if(!record||record.state==="not_admitted")return "evaluate";
  assert.equal(record.state,"terminal","Grade admission uncertain; no automatic replay");
  assert.equal(c.admission,"exact","Completed case review changed");
  assert.equal(c.evidenceSha256,record.receipt?.evidenceSha256,"Completed case evidence changed");
  assert.equal(c.caseId,record.receipt?.caseId);
  assert.equal(c.unitId,record.receipt?.unitId);
  assert.equal(c.runId,record.receipt?.runId);
  return "retain";
}

export function validateRoutes(bootstrap, routes, subject) {
  assert.ok(plain(routes) && Object.keys(routes).sort().join(",")==="formatter,grader,vision","All three exact routes required by budget");
  assert.ok(plain(subject.settings?.roleOverrides)&&Object.keys(subject.settings.roleOverrides).length===0,"Subject overrides forbidden for this campaign");
  for (const role of ["vision","grader","formatter"]) {
    const expected=routes[role], actual=bootstrap.roleRouting?.[role];
    assert.ok(plain(expected)&&expected.kind==="api-compatible","Main budget does not support native or ChatGPT Plan routes");
    assert.ok(typeof expected.providerId==="string" && expected.providerId && typeof expected.modelId==="string" && expected.modelId,"Exact provider/model required");
    assert.ok(plain(expected.thinking)&&expected.thinking.kind==="preset"&&typeof expected.thinking.level==="string","Explicit preset thinking required");
    assert.ok(expected.temperature===null || Number.isFinite(expected.temperature),"Explicit temperature required");
    assert.ok(expected.maxOutputTokens===null || Number.isSafeInteger(expected.maxOutputTokens)&&expected.maxOutputTokens>0,"Explicit output limit required");
    assert.deepEqual(actual?.model,{providerId:expected.providerId,modelId:expected.modelId},"Configured model changed");
    assert.deepEqual(actual?.thinking,expected.thinking,"Configured thinking changed");
    assert.equal(actual?.temperature,expected.temperature,"Configured temperature changed");
    assert.equal(actual?.maxOutputTokens,expected.maxOutputTokens,"Configured output cap changed");
    const provider=bootstrap.providers?.find(p=>p.id===expected.providerId);
    assert.equal(provider?.kind,expected.kind,"Provider kind changed");
    const model=provider.models?.find(m=>m.id===expected.modelId);
    assert.ok(model,"Exact model not in retained provider catalogue");
    if(role==="vision") assert.ok(model.inputModalities?.includes("image"),"Vision route lacks image support");
    // Grading can include figure crops. Refuse a text-only configured model for full corpus.
    if(role==="grader") assert.ok(model.inputModalities?.includes("image"),"Grader route lacks image support");
    {
      assert.equal(provider.hasKey,true,"API provider has no configured key");
      assert.ok(typeof expected.baseUrl==="string"&&expected.baseUrl,"Exact approved API endpoint required");
      const url=new URL(expected.baseUrl);
      assert.ok(url.protocol==="https:"&&!url.username&&!url.password&&!url.search&&!url.hash,"API endpoint must be credential-free HTTPS");
      assert.equal(provider.baseUrl,expected.baseUrl,"API endpoint changed");
    }
  }
}
// Count settled review outcomes across papers and resumed phases, not just the
// current loop. Unknown dispatches still stop immediately via the inflight /
// blocked checks above. A crash after persisting the third review must not
// permit another request even if the stop latch has not yet been written.
export function assertGradeUncertaintyBudget(journal) {
  const count=Object.values(journal.papers).reduce((n,paper)=>n+Object.values(paper.cases??{}).filter(r=>r.state==="terminal"&&r.outcome==="needs_review").length,0);
  if(count>=3)throw Object.assign(Error("Three uncertain grades; retain evidence and stop"),{code:"grade_uncertainty_limit"});
}

export function fixtureAdmission(fixture, runId) {
  // Mapping and fidelity decisions are worker5's source adapter, not a second
  // competing mapping implementation. The actual IPC has a narrower ID grammar.
  if(fixture.admission!=="exact") return {eligible:false,reason:fixture.admissionReason??fixture.admission};
  if(typeof fixture.unitId!=="string"||! /^[1-9]\d*(?:\([a-z]\)(?:@[1-9]\d*\.[1-9]\d*)?)?$/.test(fixture.unitId))
    return {eligible:false,reason:"unsupported_ipc_unit_identity"};
  if(fixture.runId!==runId||!/^[0-9a-f]{64}$/.test(fixture.evidenceSha256??""))
    return {eligible:false,reason:"unbound_extraction_evidence"};
  if(!Number.isSafeInteger(fixture.expectedMax)||fixture.expectedMax<1||!Number.isSafeInteger(fixture.expectedAward)||fixture.expectedAward<0||fixture.expectedAward>fixture.expectedMax)
    return {eligible:false,reason:"unsupported_expected_score"};
  if(typeof fixture.answer!=="string"||!fixture.answer.trim())return {eligible:false,reason:"missing_independent_answer"};
  return {eligible:true};
}

// A source-reviewed exact unit in a finalized partial run may be graded only
// when all its own question, stimulus and scheme provenance is committed.
export function partialGradeAdmission(fixture,unit,state) {
  const admission=fixtureAdmission(fixture,state.runId);
  if(!admission.eligible)return admission;
  const deny=reason=>({eligible:false,reason});
  if(state.status!=="complete_with_failures"||state.stale!==false||state.promptChanged!==false||state.schemaContextChanged!==false)return deny("partial_state_not_current");
  if(!unit||unit.unitId!==fixture.unitId||unit.runId!==state.runId)return deny("partial_missing_or_changed_unit");
  if(unit.questionClosed!==true||unit.rubric?.contractVersion!==3||unit.rubric.completeness!=="complete"||!unit.questionText?.trim()||!unit.rubric.schemeText?.trim()||unit.manualScheme||unit.schemeMaximumConflict||unit.driftFlags?.length)return deny("partial_unit_not_complete_closed");
  if(unit.marks?.status!=="resolved"||unit.marks.maximum!==fixture.expectedMax)return deny("partial_maximum_not_resolved");
  const q=unit.fragments??[],stimulus=unit.stimulusSources??[],s=unit.rubric.fragments??[],scheme=unit.schemePages??[];
  if(!q.length||!s.length||!scheme.length)return deny("partial_source_provenance_missing");
  const committed=new Set(state.pageStates.filter(p=>p.status==="committed").map(p=>p.pageKey));
  const qKeys=[...q,...stimulus].map(f=>f.pageKey),sKeys=[...s.map(f=>f.pageKey),...scheme.map(n=>pageKey("scheme",n))];
  if(!qKeys.every(k=>/^q:\d{2,}$/.test(k))||!sKeys.every(k=>/^s:\d{2,}$/.test(k)))return deny("partial_source_identity_invalid");
  // Include intervening pages of a spanning unit, not merely its endpoints.
  for(const [slot,keys] of [["question",qKeys],["scheme",sKeys]]){
    const numbers=keys.map(k=>Number(k.slice(2)));
    if(numbers.some(n=>!Number.isSafeInteger(n)||n<1))return deny("partial_source_identity_invalid");
    const lo=Math.min(...numbers),hi=Math.max(...numbers);
    if(hi-lo>=state.pageStates.length)return deny("partial_source_identity_invalid");
    for(let n=lo;n<=hi;n++)if(!committed.has(pageKey(slot,n)))return deny("partial_source_page_not_committed");
  }
  return {eligible:true};
}
export function restrictPartialGradeCases(comparison,units,state) {
  const cases=comparison.cases.map(c=>{
    if(c.admission!=="exact")return c;
    const matches=units.filter(u=>u.unitId===c.unitId);
    const a=partialGradeAdmission(c,matches.length===1?matches[0]:null,state);
    return a.eligible?c:{...c,admission:"excluded",admissionReason:a.reason};
  });
  const counts=cases.reduce((o,c)=>(o[c.admission]=(o[c.admission]??0)+1,o),{});
  const sourceExactDenominator=comparison.cases.filter(c=>c.admission==="exact").length;
  return {...comparison,cases,caseCounts:{...comparison.caseCounts,admission:counts},partialGradeAdmission:{referenceDenominator:cases.length,sourceExactDenominator,eligibleDenominator:counts.exact??0,policyExcludedDenominator:counts.excluded??0,excludedDenominator:cases.length-(counts.exact??0),excludedCases:cases.filter(c=>c.admission!=="exact").map(c=>({caseId:c.caseId,admission:c.admission,reason:c.admissionReason??c.admission}))}};
}
// Source fidelity is not a safety approval. Bind the independently screened
// scope to the exact candidate evidence; never send unclassified candidates.
export function restrictSafeGradeCases(comparison,screen) {
  assert.ok(Array.isArray(screen),"Explicit grade safety review required");
  const exact=comparison.cases.filter(c=>c.admission==="exact");
  assert.equal(screen.length,exact.length,"Grade safety review coverage mismatch");
  const byCase=new Map(screen.map(r=>[r.caseId,r]));
  assert.equal(byCase.size,screen.length,"Duplicate grade safety review");
  const cases=comparison.cases.map(c=>{
    if(c.admission!=="exact")return c;
    const r=byCase.get(c.caseId);
    assert.ok(r&&r.unitId===c.unitId&&r.runId===c.runId&&r.evidenceSha256===c.evidenceSha256,"Grade safety evidence mismatch");
    assert.ok(["safe","excluded"].includes(r.disposition)&&typeof r.reason==="string"&&/^[a-z0-9_]{1,100}$/.test(r.reason),"Invalid grade safety disposition");
    return r.disposition==="safe"?c:{...c,admission:"excluded",admissionReason:"safety_"+r.reason};
  });
  const counts=cases.reduce((o,c)=>(o[c.admission]=(o[c.admission]??0)+1,o),{});
  return {...comparison,cases,caseCounts:{...comparison.caseCounts,admission:counts},safetyGradeAdmission:{referenceDenominator:cases.length,screenedDenominator:exact.length,eligibleDenominator:counts.exact??0,safetyExcludedDenominator:screen.filter(r=>r.disposition==="excluded").length}};
}
export function gradeOutcome(fixture,row,revision,routes) {
  if(!row||row.revision!==revision) return {state:"blocked",reason:"missing_current_revision_receipt"};
  if(row.state==="committed"&&row.grade) {
    const grade=row.grade;
    if(grade.route?.providerId!==routes.grader.providerId||grade.route?.model!==routes.grader.modelId)
      return {state:"blocked",reason:"grade_route_mismatch"};
    const maximum=grade.effectiveMaximum;
    return {state:"terminal",outcome:"committed",awarded:grade.finalMarks,maximum:maximum??null};
  }
  if(row.state==="failed"&&row.code==="E_GRADE_REVIEW"&&typeof row.reviewReason==="string"&&row.reviewReason.trim())
    return {state:"terminal",outcome:"needs_review",matched:false};
  return {state:"blocked",reason:"grade_"+safeCode(row.state)+"_"+safeCode(row.code)};
}

export function validatePageEvidence(item,record,runId,vision) {
  if(!record)return item.status==="pending"?[]:["missing_settled_record"];
  const issues=[];
  if(record.runId!==runId||record.pageKey!==item.pageKey||record.slot!==item.slot||record.pageNumber!==item.pageNumber)issues.push("page_identity_mismatch");
  if(record.status!==item.status)issues.push("page_status_mismatch");
  if(record.producer==="local_blank"){
    if(record.status!=="committed"||record.providerId!==null||record.modelId!==null||record.requestSettings!==null)issues.push("local_blank_metadata_mismatch");
  }else if(record.producer==="vision"){
    // Predispatch failure can have no route metadata. A committed Vision page
    // must have a concrete route and a recorded model attempt.
    if(record.status==="committed"||record.modelCalls>0||record.providerId!=null||record.modelId!=null){
      if(record.providerId!==vision.providerId||record.modelId!==vision.modelId)issues.push("vision_route_mismatch");
      if(!record.requestSettings)issues.push("vision_request_settings_missing");
      if(record.status==="committed"&&!(record.modelCalls>0))issues.push("vision_model_attempt_missing");
    }
  }else issues.push("unknown_page_producer");
  return issues;
}
export async function inspectMainBuild(directory=resolve("out/main")) {
  const files=[];
  async function visit(dir){
    for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const path=join(dir,entry.name);
      if(entry.isDirectory())await visit(path);
      else if(entry.isFile()&&/\.(?:mjs|cjs|js)$/.test(entry.name)){
        const bytes=await readFile(path);
        files.push({file:relative(directory,path),sha256:sha(bytes),guard:bytes.includes("YAPEXAM_QA_BUDGET_FILE")&&bytes.includes(".receipts")&&bytes.includes("provider-guaranteed-per-request"),requestCountOnly:bytes.includes("request-count-only")});
      }else if(entry.isSymbolicLink())throw Error("Symlinked main build forbidden");
    }
  }
  await visit(directory);
  assert.ok(files.some(f=>f.file==="index.mjs"),"Main entry missing");
  assert.ok(files.some(f=>f.guard),"Credit-aware main at-send guard missing from build");
  return {files,sha256:sha(JSON.stringify(files))};
}
async function exists(path) {
  try{await lstat(path);return true;}catch(e){if(e.code==="ENOENT")return false;throw e;}
}
export async function verifyZeroDispatchPrevious(previousDir, config) {
  const old=await json(join(previousDir,"config.json"));
  assert.equal(old.campaignId,config.campaignId,"Previous attempt belongs to a different logical campaign");
  assert.equal(old.attemptId??old.campaignId,config.previousAttemptId,"Previous attempt identity mismatch");
  assert.deepEqual(old.sessions,config.sessions,"Previous imported session identities differ");
  assert.equal(old.profile,config.profile,"Previous workspace differs");
  const path=join(previousDir,"budget.json");
  assert.equal(old.budgetFile,path,"Previous budget path mismatch");
  assert.ok(await exists(path+".stop"),"Previous attempt must have a sticky stop");
  assert.ok(!await exists(join(previousDir,"campaign.lock")),"Previous attempt still owns campaign lock");
  const bytes=await readFile(path),budget=JSON.parse(bytes);
  const ledger=await receiptLedger(path,budget,sha(bytes));
  assert.equal(ledger.count,0,"Previous attempt has dispatch reservations; automatic restart forbidden");
  const checkpoint=await json(join(previousDir,"checkpoint.json"));
  assert.equal(checkpoint.version,3);
  assert.equal(checkpoint.stopReason,"explicit_reconciliation_required");
  assert.equal(checkpoint.dispatchReservations,0);
  assert.equal(checkpoint.liabilityCredits,ledger.liabilityCredits);
  assert.deepEqual(Object.keys(checkpoint.papers).sort(),pairs.map(p=>p[0]).sort());
  assert.ok(Object.values(checkpoint.papers).every(p=>p.analysis?.state==="pending"&&Object.keys(p.cases??{}).length===0),"Previous attempt contains admitted work");
  return {previousAttemptId:config.previousAttemptId,dispatchReservations:0,checkpointSha256:sha(await readFile(join(previousDir,"checkpoint.json"))),budgetSha256:sha(bytes)};
}
// A malformed transport response alone is NOT sufficient: the persisted
// parser diagnostic distinguishes a completed reply rejected by validation.
export function validationOnlyFailure(record) {
  const v=record?.error?.validation;
  return record?.status==="failed"&&record.producer==="vision"&&record.modelCalls>0&&
    ["malformed_output","null_mark_value","empty_model_result"].includes(record.error?.code)&&
    typeof v?.checkName==="string"&&!!v.checkName.trim()&&typeof v.fieldPath==="string"&&typeof v.summary==="string"&&!!v.summary.trim();
}
export async function validateTerminalEvidence(path,analysis,paper,vision,pins,previousPromptChange=null) {
  const summaryBytes=await readFile(join(path,"summary.json")),unitBytes=await readFile(join(path,"units.json"));
  assert.equal(sha(summaryBytes),pins.summarySha256,"Prior summary hash mismatch");
  assert.equal(sha(unitBytes),pins.unitsSha256,"Prior units hash mismatch");
  assert.equal(sha(unitBytes),analysis.unitsHash,"Checkpoint units hash mismatch");
  const summary=JSON.parse(summaryBytes),units=JSON.parse(unitBytes),state=await json(join(path,"state.json"));
  assert.ok(Array.isArray(units)&&units.every(u=>u.runId===analysis.runId),"Prior units identity mismatch");
  const wanted=new Map(["question","scheme"].flatMap(slot=>Array.from({length:paper.pdfs[slot].pages},(_,i)=>[pageKey(slot,i+1),{slot,pageNumber:i+1}])));
  assert.equal(summary.runId,analysis.runId);assert.equal(state.runId,analysis.runId);
  assert.equal(summary.status,state.status);assert.ok(["complete","complete_with_failures"].includes(state.status));
  assert.equal(analysis.complete,state.status==="complete");
  assert.equal(summary.allCommitted,analysis.complete);
  assert.equal(summary.expectedPages,wanted.size);assert.equal(summary.seenPages,wanted.size);assert.equal(analysis.pages,wanted.size);
  assert.deepEqual(summary.missingPages,[]);assert.deepEqual(summary.issues,[]);assert.equal(summary.unitsError,null);
  assert.equal(summary.unitCount,units.length);
  assert.equal(state.pagesTotal,wanted.size);assert.equal(state.pagesDone,wanted.size);
  assert.equal(state.stale,false);assert.equal(state.schemaContextChanged,false);
  assert.ok(state.promptChanged===false||state.promptChanged===true&&state.status==="complete_with_failures"&&previousPromptChange,"Undocumented persisted prompt drift");
  assert.deepEqual(state.activePageKeys,{question:null,scheme:null});
  assert.equal(summary.pages.length,wanted.size);assert.equal(state.pageStates.length,wanted.size);
  let calls=0,failed=0;
  const seen=new Set(), rawPages={}, promptOrigins=[];
  for(const item of summary.pages){
    const expected=wanted.get(item.pageKey);
    assert.ok(expected&&!seen.has(item.pageKey));seen.add(item.pageKey);
    assert.equal(item.slot,expected.slot);assert.equal(item.pageNumber,expected.pageNumber);
    assert.ok(["committed","failed"].includes(item.status)&&item.recordPresent&&item.readError===null);
    assert.deepEqual(item.issues,[]);
    assert.deepEqual(state.pageStates.find(p=>p.pageKey===item.pageKey),{pageKey:item.pageKey,...expected,status:item.status});
    const bytes=await readFile(join(path,item.pageKey.replace(":","-")+".json")),record=JSON.parse(bytes);
    assert.deepEqual(validatePageEvidence(item,record,analysis.runId,vision),[]);
    assert.ok(Number.isSafeInteger(record.modelCalls)&&record.modelCalls>=0);
    calls+=record.modelCalls;
    rawPages[item.pageKey]=sha(bytes);
    if(record.producer==="vision"&&record.modelCalls>0)promptOrigins.push({pageKey:item.pageKey,documentSha256:rawPages[item.pageKey],promptSource:record.prompt?.promptSource??null,promptHash:record.prompt?.promptHash??null});
    if(item.status==="failed"){
      assert.ok(validationOnlyFailure(record),"Failure is not a definite parser validation failure");
      assert.equal(state.failedPages.find(p=>p.pageKey===item.pageKey)?.error,record.error.code);
      failed++;
    }
  }
  assert.equal(failed,state.pagesFailed);assert.equal(state.failedPages.length,failed);
  assert.equal(calls,state.modelCalls);assert.equal(calls,analysis.after-analysis.before,"Model attempts/reservations disagree");
  assert.equal(failed===0,analysis.complete);
  const evidence={runId:analysis.runId,status:state.status,pages:state.pageStates,modelCalls:calls,pagesFailed:failed,summarySha256:sha(summaryBytes),unitsSha256:sha(unitBytes),stateSha256:sha(await readFile(join(path,"state.json"))),rawPages,promptOrigins};
  // Disk-only preflight verifies old provenance. The current effective prompt
  // must still be independently checked through normal app IPC before admission.
  if(state.promptChanged)evidence.promptInventory=validateCarriedPromptChange(previousPromptChange,evidence,"bundled",previousPromptChange.newSha256);
  return evidence;
}
export function validateCarriedPromptChange(change,evidence,currentSource,currentHash) {
  assert.ok(change&&/^[a-f0-9]{64}$/.test(change.oldSha256)&&/^[a-f0-9]{64}$/.test(change.newSha256)&&change.oldSha256!==change.newSha256,"Explicit old/new bundled prompt hashes required");
  assert.ok(evidence.status==="complete_with_failures","Prompt change exception limited to inherited partial paper");
  assert.ok(evidence.promptOrigins.length>0&&evidence.promptOrigins.every(p=>p?.promptSource==="bundled"&&[change.oldSha256,change.newSha256].includes(p.promptHash)&&p.documentSha256===evidence.rawPages[p.pageKey]),"Prior prompt provenance differs");
  assert.equal(new Set(evidence.promptOrigins.map(p=>p.pageKey)).size,evidence.promptOrigins.length,"Duplicate Vision prompt evidence");
  const oldPages=evidence.promptOrigins.filter(p=>p.promptHash===change.oldSha256).map(p=>p.pageKey).sort();
  const newPages=evidence.promptOrigins.filter(p=>p.promptHash===change.newSha256).map(p=>p.pageKey).sort();
  assert.ok(oldPages.length>0,"Missing prior bundled prompt provenance");
  assert.equal(currentSource,"bundled","Current Vision prompt is not bundled");
  assert.equal(currentHash,change.newSha256,"Current Vision prompt hash differs");
  return {oldSha256:change.oldSha256,newSha256:change.newSha256,oldCount:oldPages.length,newCount:newPages.length,oldPages,newPages};
}
export async function verifySettledPartialPrevious(previousDir,config,newBudget) {
  const old=await json(join(previousDir,"config.json")),path=join(previousDir,"budget.json");
  assert.equal(old.campaignId,config.campaignId);
  assert.equal(old.attemptId??old.campaignId,config.previousAttemptId);
  assert.deepEqual(old.sessions,config.sessions);assert.equal(old.profile,config.profile);assert.deepEqual(old.routes,config.routes);
  assert.equal(old.budgetFile,path);
  assert.ok(!await exists(join(previousDir,"campaign.lock")),"Previous runner still active");
  assert.equal((await json(path+".stop")).reason,"parent-paper-stop","Provider or uncertain stop cannot continue");
  const failure=await json(join(previousDir,"failure.json"));
  assert.equal(failure.stage,"extraction_evidence");assert.equal(failure.code,"incomplete_extraction");
  const bytes=await readFile(path),budget=JSON.parse(bytes);
  assert.equal(budget.mode,"request-count-only");assert.equal(newBudget.mode,"request-count-only");
  assert.deepEqual(newBudget.routes,budget.routes);
  assert.ok(newBudget.deadlineMs<=budget.deadlineMs,"Continuation must not extend original deadline");
  const ledger=await receiptLedger(path,budget,sha(bytes));
  assert.ok(ledger.count>0);
  assert.equal(newBudget.cap,budget.cap-ledger.count,"New cap must equal unused predecessor cap");
  const checkpoint=await json(join(previousDir,"checkpoint.json"));
  assert.equal(checkpoint.version,3);assert.equal(checkpoint.stopReason,"explicit_reconciliation_required");
  assert.equal(checkpoint.dispatchReservations,ledger.count);assert.equal(checkpoint.liabilityCredits,null);
  assert.deepEqual(Object.keys(checkpoint.papers).sort(),pairs.map(p=>p[0]).sort());
  // Narrow first nonzero continuation. Do not chain a carried checkpoint
  // without recursively validating its entire older evidence tree.
  assert.equal(checkpoint.priorReservations??0,0,"Chained nonzero continuation unsupported");
  const terminal={},pending=[];
  let cursor=0,sawPartial=false;
  for(const [key,,,qn,sn] of pairs){
    const record=checkpoint.papers[key],a=record.analysis;
    assert.deepEqual(record.cases,{},"Grading cases in predecessor are unsupported");
    if(a.state==="pending"){assert.deepEqual(a,{state:"pending"},"Pending paper contains prior admission metadata");pending.push(key);continue;}
    assert.equal(a.state,"terminal");assert.equal(pending.length,0,"Terminal paper after pending paper");
    assert.equal(sawPartial,false,"Unexpected terminal paper after partial stop");
    assert.equal(a.before,cursor);assert.ok(Number.isSafeInteger(a.after)&&a.after>=a.before);cursor=a.after;
    const evidence=await validateTerminalEvidence(join(previousDir,key,"extraction"),a,{pdfs:{question:{pages:qn},scheme:{pages:sn}}},config.routes.vision,config.previousEvidence?.[key]??{},config.previousPromptChange??null);
    if(!a.complete){assert.equal(evidence.status,"complete_with_failures");assert.equal(failure.paper,key);sawPartial=true;}
    terminal[key]={analysis:a,evidence};
  }
  assert.ok(sawPartial&&pending.length>0,"No settled partial with untouched papers");
  assert.equal(cursor,ledger.count,"Prior terminal reservations do not cover ledger");
  assert.deepEqual(Object.keys(config.previousEvidence??{}).sort(),Object.keys(terminal).sort());
  // Every reservation must be Vision, never formatter/grader.
  for(let i=1;i<=ledger.count;i++)assert.equal((await json(join(path+".receipts",String(i).padStart(6,"0")+".json"))).role,"vision");
  return {previousAttemptId:config.previousAttemptId,dispatchReservations:ledger.count,checkpointSha256:sha(await readFile(join(previousDir,"checkpoint.json"))),budgetSha256:sha(bytes),terminal,pending};
}
export function validateCreditBudget(config,budget) {
  if(budget.mode==="request-count-only"){
    assert.equal(config.approval.basis,"request-count-only","Explicit owner-approved request-count-only mode required");
    assert.ok(!Object.hasOwn(budget,"creditCap"),"Request-count mode must not pretend to cap credit liability");
    assert.ok(!Object.hasOwn(config.approval,"spendBound"),"Request-count mode must not assert a spend bound");
    for(const role of ["vision","grader","formatter"]){
      for(const r of [budget.routes?.[role],config.routes?.[role]]){
        assert.ok(r&&!Object.hasOwn(r,"maxCreditsPerSend")&&!Object.hasOwn(r,"liabilityBasis")&&!Object.hasOwn(r,"liabilityEvidence"),"Request-count mode cannot fabricate a liability ceiling");
      }
    }
    return;
  }
  assert.ok(budget.mode===undefined||budget.mode==="credit-bound","Unknown budget mode");
  assert.ok(plain(config.approval.spendBound),"Explicit approved spend bound required");
  assert.ok(Number.isSafeInteger(budget.creditCap)&&budget.creditCap>0&&budget.creditCap<=80_000_000,"Finite owner-approved credit cap required");
  assert.equal(config.approval.spendBound.unit,"credits");
  assert.equal(config.approval.spendBound.amount,budget.creditCap);
  assert.equal(config.approval.spendBound.basis,"provider-guaranteed-per-request");
  // An operator must obtain the guarantee from the provider; neither historical
  // usage nor a wallet balance is evidence of an individual request ceiling.
  for(const role of ["vision","grader","formatter"]){
    const r=budget.routes?.[role],approved=config.routes?.[role];
    assert.ok(Number.isSafeInteger(r?.maxCreditsPerSend)&&r.maxCreditsPerSend>0&&r.maxCreditsPerSend<=budget.creditCap,"Provider per-send ceiling missing");
    assert.equal(r.liabilityBasis,"provider-guaranteed-per-request");
    assert.equal(approved?.maxCreditsPerSend,r.maxCreditsPerSend);
    assert.equal(approved?.liabilityBasis,r.liabilityBasis);
    assert.ok(typeof approved?.liabilityEvidence==="string"&&approved.liabilityEvidence.trim(),"Provider guarantee evidence required; no fabricated guarantee");
  }
}

export async function receiptLedger(path,budget,budgetHash) {
  const countOnly=budget.mode==="request-count-only";
  const directory=path+".receipts";
  assert.ok((await lstat(directory)).isDirectory()&&await realpath(directory)===directory,"Budget receipt directory unavailable");
  // Main serializes credit reservations behind its own lock. A read during
  // that transaction is retried as a *read* only; persistent/partial state
  // fails closed. Nothing is deleted or refunded.
  const end=Date.now()+2000;
  while(Date.now()<end){
    if(await exists(path+".lock")){await sleep(40);continue;}
    try{
      assert.ok(!await exists(path+".state.next"),"Unsettled budget state");
      const stateBytes=await readFile(path+".state"),state=JSON.parse(stateBytes);
      assert.equal(state.version,1);assert.equal(state.configSha256,budgetHash);
      assert.ok(Number.isSafeInteger(state.count)&&state.count>=0&&state.count<=budget.cap,"Invalid ledger count");
      assert.ok(countOnly?state.liabilityCredits===null:Number.isSafeInteger(state.liabilityCredits)&&state.liabilityCredits>=0&&state.liabilityCredits<=budget.creditCap,"Invalid ledger liability");
      const entries=(await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name));
      assert.ok(entries.length<=budget.cap&&entries.every((e,i)=>e.isFile()&&e.name===String(i+1).padStart(6,"0")+".json"),"Invalid budget receipt sequence");
      let liabilityCredits=countOnly?null:0;
      for(const [i,e] of entries.entries()){
        const r=await json(join(directory,e.name));
        assert.equal(r.ordinal,i+1);
        assert.ok(["vision","grader","formatter"].includes(r.role)&&Number.isSafeInteger(r.timestampMs)&&r.timestampMs>0,"Malformed reservation");
        assert.equal(r.liabilityCredits,countOnly?null:budget.routes[r.role].maxCreditsPerSend);
        if(!countOnly)liabilityCredits+=r.liabilityCredits;
      }
      const second=await readFile(path+".state");
      if(!second.equals(stateBytes)||await exists(path+".lock")){await sleep(40);continue;}
      assert.equal(state.count,entries.length,"Reservation count mismatch");
      assert.equal(state.liabilityCredits,liabilityCredits,"Liability mismatch");
      assert.ok(countOnly?liabilityCredits===null:liabilityCredits<=budget.creditCap);
      return {count:entries.length,liabilityCredits};
    }catch(error){
      // Cross-process writers may have advanced since our read. Only poll
      // briefly; never repair an inconsistent or truncated ledger.
      if(Date.now()+40>=end)throw error;
      await sleep(40);
    }
  }
  throw Error("Budget ledger lock or inconsistent state");
}
export function newJournal(fingerprint,papers) {
  return {version:3,fingerprint,stopReason:null,papers:Object.fromEntries(papers.map(p=>[p.key,{analysis:{state:"pending"},cases:{}}]))};
}
