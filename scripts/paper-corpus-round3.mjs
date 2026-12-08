// Round 3: actual app IPC, exact source identities and routes, durable no-replay journal.
// Offline planning needs no profile. Live requires the independently implemented main budget gate.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, open, rename, unlink, realpath, lstat, readdir } from "node:fs/promises";
import { resolve, join, dirname, isAbsolute, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connectTestPage, eventually, freePort, openSessionByName } from "./test-electron.mjs";
import { loadCorpusReferences, compareReference, scoreReferenceGrades } from "./qa-corpus-reference.mjs";

const root = resolve("tmp/schema-qa/v3-campaign/round3");
const truthDir = resolve("tmp/schema-qa/v3-campaign/continuation/ground-truth");
const sourceDir = resolve("paper-pdfs");
const pairs = [
  ["putrajaya", "KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf", "PERATURAN PERMARKAHAN K2 2026 put.pdf", 28, 19],
  ["mrsm", "SPMRSM_2026_Kimia_K2_Soalan.pdf", "SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf", 42, 28],
  ["pahang", "SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf", "SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf", 24, 15],
  ["selangor", "SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf", "SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf", 23, 18],
  ["johor", "k2 joh.pdf", "joh SKEMA P2.pdf", 23, 17],
];
// Source PDFs independently audited in the continuation, pinned to avoid
// silently applying reference answers to a same-name replacement.
const sourceHashes = {
  putrajaya:["97eabdef35841a2deb0ddeb47d732e688710003d23fa56b5ae83105c358e390a","bc7f61670fa5b5965e745655b84d9b8df21fa781bf553674a299f734dce097b5"],
  mrsm:["a14f0a89f53475535616cb83c86e02da2a06b5b96a925fc2607a3352b1b7423d","e8f50e1f61bfa245a6eaad6d23634e35c1529bf99465f6f22d94db9621b222e9"],
  pahang:["1e8e9a711a5f57342628cf00152b753654ab4ca7b4cc9aa3a33fb878369e069e","28aac018121bee0de8e0a5d685d3d89f9efb5cac766619eac1577b6c3056608d"],
  selangor:["4a8796fec8636755f6e86b379edfe40e5c0a2c3d1ae798481b8b5f4bc10072a3","76110c1119a6008d8015670d2e8107e320d4c98075910a2cd053b70b8729bd9d"],
  johor:["140eb799ddb560f030acc56f8663baa4f0aeff9a3e8cafa77f1dfd928c061792","fa742d099924e73ccb8945bd3e11d14c4f2eb6d51a28cdfb12731548d7336923"],
};
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const json = path => readFile(path, "utf8").then(JSON.parse);
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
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

async function sourcePlan() {
  const index=await json(join(truthDir,"index.json"));
  const papers=[];
  for(const [key,q,s,qn,sn] of pairs) {
    const record=index.records.find(r=>r.paper===key);
    assert.equal(record?.questionPages,qn);assert.equal(record?.schemePages,sn);
    const truth=await readFile(join(truthDir,key+".json"));
    assert.equal(sha(truth),record.sha256,"Source-reference hash changed: "+key);
    const pdfs={};
    for(const [slot,file,pages] of [["question",q,qn],["scheme",s,sn]]) {
      const bytes=await readFile(join(sourceDir,file));
      const count=Number(execFileSync("pdfinfo",[join(sourceDir,file)],{encoding:"utf8"}).match(/^Pages:\s+(\d+)/m)?.[1]);
      assert.equal(count,pages,"PDF page count changed");
      pdfs[slot]={file,pages,bytes:bytes.length,sha256:sha(bytes)};
      assert.equal(pdfs[slot].sha256,sourceHashes[key][slot==="question"?0:1],"Source PDF hash changed");
    }
    papers.push({key,pdfs,truthHash:record.sha256});
  }
  assert.equal(papers.reduce((n,p)=>n+p.pdfs.question.pages+p.pdfs.scheme.pages,0),237);
  return papers;
}

const invoke = async (page,channel,input) => {
  const res=await page.evaluate("window.harness["+JSON.stringify(channel)+"]("+JSON.stringify(input)+")");
  if(!res?.ok) throw Error(channel+":"+safeCode(res?.error?.code));
  return res.value;
};
async function longInvoke(page,channel,input,check,timeout=180000) {
  const key=JSON.stringify(randomUUID());
  await page.evaluate(`(()=>{window.__qaRound3??={};window.__qaRound3[${key}]={done:false};Promise.resolve(window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)})).then(value=>{window.__qaRound3[${key}]={done:true,value}},()=>{window.__qaRound3[${key}]={done:true,value:null}});return true})()`);
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline) {
    await check();
    const row=await page.evaluate(`window.__qaRound3[${key}]`);
    if(row?.done){
      await page.evaluate(`delete window.__qaRound3[${key}]`);
      if(!row.value?.ok)throw Error(channel+":"+safeCode(row.value?.error?.code));
      return row.value.value;
    }
    await sleep(750);
  }
  throw Error("IPC deadline: "+channel);
}

async function connect(profile,env,fn,onFault) {
  const port=await freePort();
  const headless=process.env.YAPEXAM_TEST_HEADLESS==="1";
  const child=spawn("node_modules/electron/dist/electron",["out/main/index.mjs","--user-data-dir="+profile,"--remote-debugging-port="+port,"--remote-debugging-address=127.0.0.1","--disable-background-networking",...(headless?["--ozone-platform=headless","--disable-gpu","--ozone-override-screen-size=1920,1080"]:[])],{stdio:"ignore",env:{...process.env,...env,NODE_ENV:"production"}});
  const ended=new Promise(r=>child.once("close",r));child.on("error",()=>{});
  let page,primaryError;
  try {
    page=await connectTestPage(port,child);
    await eventually(()=>page.evaluate("Boolean(window.harness && document.querySelector('button[title=Settings]'))"),"renderer ready",30000);
    return await fn(page);
  } catch(error) {
    primaryError=error;
    try{await onFault();}catch{console.error(JSON.stringify({stage:"app_close",kind:"cleanup",code:"stop_latch_write_failed"}));}
    throw error;
  } finally {
    if(page){ await invoke(page,"window:close").catch(()=>{});page.close(); }
    await Promise.race([ended,sleep(30000,undefined,{ref:false})]);
    if(child.exitCode===null&&child.signalCode===null){
      console.error(JSON.stringify({stage:"app_close",kind:"cleanup",code:"app_close_timeout"}));
      if(!primaryError)throw Error("Electron failed to close; do not resume");
    }
  }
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
async function captureEvidence(page,addr,state,plan,path,routes) {
  await mkdir(path,{recursive:true,mode:0o700});
  const wanted=new Map(["question","scheme"].flatMap(slot=>Array.from({length:plan.pdfs[slot].pages},(_,i)=>[pageKey(slot,i+1),{slot,pageNumber:i+1}])));
  const seen=new Set(), pages=[], issues=[];
  await durableJson(join(path,"state.json"),state);
  for(const item of state.pageStates??[]) {
    const expected=wanted.get(item.pageKey);
    if(!expected||seen.has(item.pageKey)){issues.push("unexpected_or_duplicate_page_state");continue;}
    seen.add(item.pageKey);
    let record=null,readError=null;
    try{record=await invoke(page,"analysis:page",{...addr,pageKey:item.pageKey});}
    catch(error){readError=stageDiagnostic("extraction_evidence",plan.key,error);}
    if(record)
      await durableJson(join(path,item.pageKey.replace(":","-")+".json"),record);
    const checks=validatePageEvidence(item,record,state.runId,routes.vision);
    if(item.slot!==expected.slot||item.pageNumber!==expected.pageNumber||!["committed","failed","pending"].includes(item.status))checks.push("invalid_page_projection");
    if(readError)checks.push("page_read_failed");
    issues.push(...checks);
    pages.push({...item,recordPresent:!!record,producer:record?.producer??null,providerId:record?.providerId??null,modelId:record?.modelId??null,requestSettings:record?.requestSettings??null,modelCalls:record?.modelCalls??null,usage:record?.usage??null,issues:checks,readError});
  }
  // An absent projection is missing coverage, not a successfully visited page.
  const missingPages=[...wanted.keys()].filter(k=>!seen.has(k));
  let units=[],unitsError=null;
  try{units=await invoke(page,"analysis:units",addr);if(!Array.isArray(units))throw Error("Invalid unit projection");}
  catch(error){units=[];unitsError=stageDiagnostic("extraction_evidence",plan.key,error);issues.push("unit_projection_failed");}
  await durableJson(join(path,"units.json"),units);
  const allCommitted=missingPages.length===0&&issues.length===0&&pages.every(p=>p.status==="committed"&&p.recordPresent)&&state.pagesTotal===wanted.size&&state.pagesDone===wanted.size&&state.pagesFailed===0&&!state.stale&&!state.promptChanged&&!state.schemaContextChanged;
  // Full source transcriptions and stitched Markdown are retained verbatim in page/unit JSON.
  await durableJson(join(path,"summary.json"),{runId:state.runId,status:state.status,expectedPages:wanted.size,seenPages:seen.size,missingPages,pages,issues,unitCount:units.length,unitsError,allCommitted,cropEvidence:"No actual provider crop-byte read IPC; raw page figures, boxes and linked provenance retained. Do not infer submitted crop fidelity."});
  return {units,allCommitted,pages,issues};
}

async function openPaper(page,session) {
  await page.evaluate("document.querySelector('button[title=\\\"Show sidebar\\\"]')?.click()");
  assert.ok((await page.evaluate(openSessionByName(session.name)))?.clicked,"Open session");
  await eventually(()=>page.evaluate("document.querySelector('.question-paper-page .page-bar h1')?.textContent === "+JSON.stringify(session.name)),"paper open",30000);
}
async function closePaper(page) {
  await eventually(()=>page.evaluate("(()=>{const b=[...document.querySelectorAll('.page-bar button')].find(b=>b.textContent.trim()==='Close'&&!b.disabled);if(!b)return false;b.click();return true})()"),"close session",30000);
  await eventually(()=>page.evaluate("!document.querySelector('.question-paper-page')"),"paper closed",30000);
}

function within(parent,path) {
  const rel=relative(parent,path);return rel!==""&&!rel.startsWith("..")&&!isAbsolute(rel);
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
async function loadConfig(argv) {
  const flags=new Map(argv.filter(a=>a.startsWith("--")&&a.includes("=")).map(a=>[a.slice(0,a.indexOf("=")),a.slice(a.indexOf("=")+1)]));
  assert.equal(argv.length,new Set(argv).size,"Duplicate flags");
  assert.equal(flags.size,argv.filter(a=>a.includes("=")).length,"Duplicate option names");
  assert.ok(argv.includes("--round3")&&argv.includes("--execute-approved"),"Live execution requires explicit owner approval and --execute-approved");
  assert.ok(argv.every(a=>["--round3","--execute-approved"].includes(a)||/^--(?:config|phase|reviews|safe-cases)=/.test(a)),"Unknown round3 flag");
  assert.ok(["extract","grade"].includes(flags.get("--phase")),"Explicit phase required");
  const configPath=flags.get("--config");
  assert.ok(configPath&&isAbsolute(configPath),"Absolute campaign config required");
  const bytes=await readFile(configPath),config=JSON.parse(bytes);
  assert.equal(config.version,3);
  assert.ok(/^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/.test(config.campaignId??""),"Invalid campaign identity");
  const attemptId=config.attemptId??config.campaignId;
  assert.ok(/^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/.test(attemptId),"Invalid attempt identity");
  const dir=join(root,"live",attemptId);
  let previousAttempt=null;
  if(attemptId!==config.campaignId){
    assert.ok(typeof config.previousAttemptId==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/.test(config.previousAttemptId)&&config.previousAttemptId!==attemptId,"Explicit previous attempt required");
    assert.ok(config.approval?.zeroDispatchRestart===true||config.approval?.settledPartialContinuation===true,"Explicit restart/continuation approval required");
    assert.ok(!(config.approval?.zeroDispatchRestart===true&&config.approval?.settledPartialContinuation===true),"Choose one continuation mode");
    const previousDir=join(root,"live",config.previousAttemptId);
    assert.equal(await realpath(previousDir),previousDir,"Symlinked previous attempt forbidden");
    if(config.approval.settledPartialContinuation!==true)previousAttempt=await verifyZeroDispatchPrevious(previousDir,config);
  }else assert.ok(!config.previousAttemptId,"Initial attempt must not reference a predecessor");
  assert.equal(resolve(configPath),join(dir,"config.json"),"Config must belong to the campaign evidence directory");
  assert.equal(await realpath(configPath),resolve(configPath),"Symlinked config forbidden");
  assert.ok(isAbsolute(config.profile)&&await realpath(config.profile)===config.profile,"Exact existing dedicated v3 profile required");
  assert.ok(config.dedicatedProfile===true||config.exclusiveCampaignWorkspace===true,"Explicit exclusive workspace confirmation required");
  assert.ok(plain(config.approval)&&typeof config.approval.reference==="string"&&config.approval.reference.trim(),"Owner approval reference required");
  assert.equal(config.budgetFile,join(dir,"budget.json"));
  assert.equal(await realpath(config.budgetFile),config.budgetFile,"Symlinked budget forbidden");
  const budgetBytes=await readFile(config.budgetFile),budget=JSON.parse(budgetBytes);
  assert.equal(budget.version,1);
  assert.ok(Number.isSafeInteger(budget.cap)&&budget.cap>0&&budget.cap<=999999);
  assert.ok(Number.isSafeInteger(budget.deadlineMs)&&budget.deadlineMs>Date.now(),"Budget deadline expired");
  assert.equal(config.approval.maxDispatches,budget.cap);
  assert.equal(config.approval.deadlineMs,budget.deadlineMs);
  validateCreditBudget(config,budget);
  if(config.approval.settledPartialContinuation===true){
    assert.ok(attemptId!==config.campaignId,"Partial continuation needs separate attempt directory");
    previousAttempt=await verifySettledPartialPrevious(join(root,"live",config.previousAttemptId),config,budget);
  }
  assert.ok(plain(config.routes)&&Object.keys(config.routes).sort().join(",")==="formatter,grader,vision");
  assert.ok(plain(budget.routes)&&Object.keys(budget.routes).sort().join(",")==="formatter,grader,vision");
  for(const role of ["vision","grader","formatter"]){
    const r=config.routes[role], b=budget.routes[role];
    assert.equal(r.kind,"api-compatible","Budgeted Plan/native transport unsupported; no launch");
    assert.equal(b.providerId,r.providerId);assert.equal(b.modelId,r.modelId);
    const endpoint=new URL(r.baseUrl.replace(/\/+$/,"")+"/chat/completions");
    assert.ok(endpoint.protocol==="https:"&&!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash);
    assert.equal(b.endpoint,endpoint.href,"Budget endpoint does not match exact API route");
  }
  assert.ok(plain(config.sessions)&&Object.keys(config.sessions).sort().join(",")===pairs.map(p=>p[0]).sort().join(","),"All five imported test sessions required");
  for(const [key,a] of Object.entries(config.sessions)){
    assert.ok(validId(a.subjectId)&&validId(a.sessionId)&&typeof a.name==="string"&&a.name.startsWith("E2E round3 "+config.campaignId+" "),"Explicit round3 test session required: "+key);
    assert.equal(a.schemaId,"spm-science-en","Expected bundled English science schema");
  }
  assert.equal(new Set(Object.values(config.sessions).map(a=>a.sessionId)).size,pairs.length,"Duplicate test session");
  const build=await inspectMainBuild();
  assert.equal(build.sha256,config.mainBuildSha256,"Main entry or dynamic chunk differs from approved build");
  if(budget.mode==="request-count-only")assert.ok(build.files.some(f=>f.guard&&f.requestCountOnly),"Request-count-only guard absent from approved build");
  // Normal profile version marker only. No direct provider/auth/settings files.
  assert.equal(await readFile(join(config.profile,"workspace-version"),"utf8"),"3\n","Legacy or uninitialized workspace forbidden");
  const phase=flags.get("--phase"),reviewPath=flags.get("--reviews"),safetyPath=flags.get("--safe-cases");
  if(phase==="grade"){
    assert.ok(reviewPath&&isAbsolute(reviewPath)&&within(dir,reviewPath),"Review JSON must be inside campaign evidence");
    assert.equal(await realpath(reviewPath),reviewPath,"Symlinked review forbidden");
    assert.ok(safetyPath&&isAbsolute(safetyPath)&&within(dir,safetyPath),"Safety review must be inside campaign evidence");
    assert.equal(await realpath(safetyPath),safetyPath,"Symlinked safety review forbidden");
  }else assert.ok(!reviewPath&&!safetyPath,"Extraction does not consume reviews");
  const reviews=reviewPath?await json(reviewPath):{};
  assert.ok(plain(reviews)&&Object.keys(reviews).every(k=>pairs.some(p=>p[0]===k))&&Object.values(reviews).every(Array.isArray),"Expected paper-keyed reviewer arrays");
  const safetyReviews=safetyPath?await json(safetyPath):{};
  assert.ok(plain(safetyReviews)&&Object.keys(safetyReviews).every(k=>pairs.some(p=>p[0]===k))&&Object.values(safetyReviews).every(Array.isArray),"Expected paper-keyed safety arrays");
  return {config,budget,budgetHash:sha(budgetBytes),configHash:sha(bytes),dir,phase,reviews,safetyReviews,attemptId,previousAttempt};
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
async function stopBudget(path,reason) {
  let fd;
  try{fd=await open(path+".stop","wx",0o600);await fd.writeFile(JSON.stringify({reason,timestampMs:Date.now()})+"\n");await fd.sync();}
  catch(e){if(e.code!=="EEXIST")throw e;}
  finally{await fd?.close();}
  const dir=await open(dirname(path),"r");try{await dir.sync();}finally{await dir.close();}
}

// Only the dedicated normal app launch; no copied grants, credential reads,
// provider refresh/test, custom authentication, or fallback.
async function verifySessions(page,config,papers) {
  const bootstrap=await invoke(page,"app:bootstrap");
  assert.equal(bootstrap.workspace?.readOnly,false);
  for(const p of papers){
    const a=config.sessions[p.key],subject=bootstrap.subjects.find(x=>x.id===a.subjectId);
    assert.ok(subject,"Missing approved test subject");
    assert.equal(subject.settings.schemaId,a.schemaId);
    validateRoutes(bootstrap,config.routes,subject);
    const sessions=await invoke(page,"session:list",{subjectId:a.subjectId});
    const session=sessions.find(x=>x.id===a.sessionId);
    assert.equal(session?.name,a.name);assert.equal(session?.subjectId,a.subjectId);
    for(const [slot,f] of Object.entries(p.pdfs)){
      assert.equal(session[slot+"Pdf"]?.sha256,f.sha256,"Imported source hash mismatch");
      assert.equal(session[slot+"Pdf"]?.bytes,f.bytes,"Imported source size mismatch");
      const range=session.pageRanges?.[slot]??null;
      assert.ok(range===null||range==="1-"+f.pages,"Select all physical pages in app before campaign");
    }
    p.address={subjectId:a.subjectId,sessionId:a.sessionId};p.session=session;
  }
}
async function waitAnalysis(page,addr,runId,guard,deadline) {
  const startupDeadline=Math.min(deadline,Date.now()+15000);
  let observed=false;
  while(Date.now()<deadline){
    await guard();
    const state=await longInvoke(page,"analysis:state",addr,guard,60000);
    // analysis:start returns before asynchronous manifest persistence. Only
    // an initial null run can be tolerated; a different run is never adopted.
    if(!observed&&state.runId===null&&Date.now()<startupDeadline){await sleep(250);continue;}
    assert.equal(state.runId,runId,"Analysis run identity changed");observed=true;
    if(!["running","stopping"].includes(state.status))return state;
    await sleep(1000);
  }
  throw Error("Analysis deadline");
}

export function newJournal(fingerprint,papers) {
  return {version:3,fingerprint,stopReason:null,papers:Object.fromEntries(papers.map(p=>[p.key,{analysis:{state:"pending"},cases:{}}]))};
}

async function executeRound3(argv,papers,references) {
  const run=await loadConfig(argv),{config,budget,dir,phase,reviews,safetyReviews}=run;
  const fingerprint=sha(JSON.stringify({configHash:run.configHash,budgetHash:run.budgetHash,papers}));
  const journalPath=join(dir,"checkpoint.json");
  const lockPath=join(dir,"campaign.lock");
  const lock=await open(lockPath,"wx",0o600);
  await lock.writeFile(JSON.stringify({pid:process.pid,timestampMs:Date.now()})+"\n");await lock.sync();
  let journal,current=null,currentPage=null,interrupt=false,stage="checkpoint",paperKey=null;
  let latestLedger=null;
  const persist=()=>durableJson(journalPath,journal);
  const markStage=async(next,paper=paperKey)=>{
    assert.ok(diagnosticStages.has(next));
    stage=next;paperKey=paper;
    const progress={stage,paper:paperKey,timestampMs:Date.now()};
    await durableJson(join(dir,"progress.json"),progress);
    console.log(JSON.stringify(progress));
  };
  const guard=async({admit=false,role=null}={})=>{
    if(interrupt)throw Error("Interrupted");
    if(Date.now()>=budget.deadlineMs)throw Error("Budget deadline");
    if(await exists(config.budgetFile+".stop"))throw Error("Main budget stop latch");
    assert.equal(sha(await readFile(config.budgetFile)),run.budgetHash,"Budget config changed");
    latestLedger=await receiptLedger(config.budgetFile,budget,run.budgetHash);
    const count=latestLedger.count;
    if(admit&&count>=budget.cap)throw Error("Budget exhausted");
    if(admit){
      assert.ok(role&&budget.routes[role],"Explicit admission role required");
      if(budget.mode!=="request-count-only")assert.ok(latestLedger.liabilityCredits+budget.routes[role].maxCreditsPerSend<=budget.creditCap,"Credit liability exhausted");
    }
    return count;
  };
  // Signals latch immediately; the main transport checks the same sticky file.
  const interruptHandler=()=>{interrupt=true;void stopBudget(config.budgetFile,"parent-interrupt").catch(()=>{});};
  process.on("SIGINT",interruptHandler);process.on("SIGTERM",interruptHandler);
  try{
    assert.ok(process.env.YAPEXAM_TEST_HEADLESS==="1"||process.env.DISPLAY&&process.env.DISPLAY!==":0","Dedicated isolated display or explicit headless mode required");
    const prior=await exists(journalPath);
    if(prior){
      journal=await json(journalPath);assertResumable(journal,fingerprint);
      assert.deepEqual(Object.keys(journal.papers).sort(),papers.map(p=>p.key).sort());
      if(run.previousAttempt?.terminal){
        assert.deepEqual(journal.previousAttempt,run.previousAttempt,"Predecessor proof changed");
        assert.equal(journal.priorReservations,run.previousAttempt.dispatchReservations);
        for(const [key,entry] of Object.entries(run.previousAttempt.terminal))
          assert.deepEqual(journal.papers[key].analysis,{...entry.analysis,inheritedFrom:run.previousAttempt.previousAttemptId,terminalEvidence:entry.evidence},"Inherited terminal checkpoint changed");
      }
      const ledger=await receiptLedger(config.budgetFile,budget,run.budgetHash);
      assert.equal(ledger.count,journal.dispatchReservations,"Budget ledger changed since checkpoint");
      assert.equal(ledger.liabilityCredits,journal.liabilityCredits,"Credit ledger changed since checkpoint");
      if(phase==="grade")for(const record of Object.values(journal.papers))gradePaperDisposition(record.analysis);
    }else{
      assert.equal(phase,"extract","Extraction checkpoint required");
      const ledger=await receiptLedger(config.budgetFile,budget,run.budgetHash);
      const initialLiability=budget.mode==="request-count-only"?null:0;
      assert.equal(ledger.count,0,"New campaign requires empty budget ledger");assert.equal(ledger.liabilityCredits,initialLiability);
      journal={...newJournal(fingerprint,papers),campaignId:config.campaignId,attemptId:run.attemptId,previousAttempt:run.previousAttempt,priorReservations:run.previousAttempt?.dispatchReservations??0,cumulativeReservations:run.previousAttempt?.dispatchReservations??0,dispatchReservations:0,liabilityCredits:initialLiability};
      for(const [key,entry] of Object.entries(run.previousAttempt?.terminal??{})){
        journal.papers[key].analysis={...entry.analysis,inheritedFrom:run.previousAttempt.previousAttemptId,terminalEvidence:entry.evidence};
      }
      await persist();
    }
    await markStage("ledger_preflight");
    await guard();
    await durableJson(join(dir,"source-plan.json"),{papers,questionPages:140,schemePages:97,totalPages:237,referenceDenominator:[...references.values()].reduce((n,r)=>n+r.cases.length,0)});
    await markStage("app_connect");
    await connect(config.profile,{YAPEXAM_QA_BUDGET_FILE:config.budgetFile},async page=>{
      currentPage=page;
      await markStage("session_preflight");
      await verifySessions(page,config,papers);
      // Before any new admission, verify every carried run and every pending
      // session against normal read-only main IPC. Never restart a carried run.
      for(const p of papers){
        const carried=run.previousAttempt?.terminal?.[p.key];
        if(!carried)continue;
        paperKey=p.key;
        await markStage("session_open");await openPaper(page,p.session);
        await markStage("analysis_state");
        const state=await invoke(page,"analysis:state",p.address);
        const oldPath=join(root,"live",run.previousAttempt.previousAttemptId,p.key,"extraction");
        const oldState=await json(join(oldPath,"state.json"));
        for(const field of ["runId","status","pagesTotal","pagesDone","pagesFailed","modelCalls","stale","schemaContextChanged","pageStates","failedPages","activePageKeys"])
          assert.deepEqual(state[field],oldState[field],"Carried run state changed");
        if(state.promptChanged||oldState.promptChanged){
          assert.equal(state.promptChanged,true,"Previously recorded prompt drift disappeared");
          const change=config.previousPromptChange;
          assert.ok(change,"Undocumented prompt drift");
          const source=(await invoke(page,"agent:list")).find(a=>a.id==="vision")?.source;
          const currentHash=sha(await invoke(page,"agent:read",{id:"vision"}));
          const inventory=validateCarriedPromptChange(change,carried.evidence,source,currentHash);
          if(carried.evidence.promptInventory)assert.deepEqual(inventory,carried.evidence.promptInventory);
          await durableJson(join(dir,p.key+"-inherited-prompt-change.json"),{...inventory,source,runId:state.runId,gradingExcluded:true,promptOrigins:carried.evidence.promptOrigins});
        }
        assert.deepEqual(await invoke(page,"analysis:units",p.address),await json(join(oldPath,"units.json")),"Carried units changed");
        for(const [key,hash] of Object.entries(carried.evidence.rawPages)){
          const bytes=await readFile(join(oldPath,key.replace(":","-")+".json"));
          assert.equal(sha(bytes),hash,"Carried raw page changed");
          assert.deepEqual(await invoke(page,"analysis:page",{...p.address,pageKey:key}),JSON.parse(bytes),"Carried raw page differs from app");
        }
        await markStage("session_close");await closePaper(page);
        await guard();
      }
      if(phase==="extract"){
        for(const p of papers){
          if(journal.papers[p.key].analysis.state!=="pending")continue;
          const state=await invoke(page,"analysis:state",{...p.address,background:true});
          assert.equal(state.status,"not_started","Pending paper already has analysis; no replay");
          assert.equal(state.runId,null);
        }
      }
      for(const p of papers){
        paperKey=p.key;
        const record=journal.papers[p.key],addr=p.address;
        current={addr,record,runId:record.analysis.runId??null};
        await guard();
        if(phase==="extract"&&record.analysis.state==="terminal")continue;
        const disposition=phase==="grade"?gradePaperDisposition(record.analysis):null;
        const partialGrade=disposition==="partial";
        if(disposition==="excluded_inherited"){
          const referenceDenominator=references.get(p.key).cases.length;
          await durableJson(join(dir,p.key+"-grading-excluded.json"),{reason:"inherited_settled_partial",runId:record.analysis.runId,referenceDenominator,eligibleDenominator:0,excludedDenominator:referenceDenominator,scoredDenominator:0});
          continue;
        }
        assert.ok(phase==="extract"||record.analysis.state==="terminal"&&(record.analysis.complete||partialGrade),"Final extraction evidence required before grading");
        await markStage("session_open");
        await openPaper(page,p.session);
        try{
          await markStage("analysis_state");
          const fresh=await invoke(page,"analysis:state",addr);
          const path=record.analysis.inheritedFrom?join(root,"live",record.analysis.inheritedFrom,p.key,"extraction"):join(dir,p.key,"extraction");
          if(phase==="extract"){
            assert.equal(record.analysis.state,"pending");
            assert.equal(fresh.status,"not_started","Existing analysis is not part of this checkpoint; no replay");
            const q=p.pdfs.question.pages,s=p.pdfs.scheme.pages;
            await markStage("question_readiness");
            await eventually(()=>questionPagesReady(page,q),"question page readiness",30000);
            const selection={...addr,questionPageRange:"1-"+q,schemePageRange:"1-"+s};
            await markStage("page_ranges");
            await invoke(page,"session:setPageRanges",{...addr,question:selection.questionPageRange,scheme:selection.schemePageRange});
            // Estimate is a cancellable UI preview, superseded by renderer
            // requests. It is not an admission oracle. Confirm persisted
            // selection and let analysis:start verify physical PDF counts.
            const sessions=await invoke(page,"session:list",{subjectId:addr.subjectId});
            const selected=sessions.find(x=>x.id===addr.sessionId);
            assert.equal(selected?.pageRanges?.question,selection.questionPageRange);
            assert.equal(selected?.pageRanges?.scheme,selection.schemePageRange);
            await markStage("budget_admission");
            const before=await guard({admit:true,role:"vision"});
            // Conservative admission: sufficient budget for every initial selected page.
            assert.ok(budget.cap-before>=q+s,"Remaining call cap cannot cover initial physical-page plan");
            if(budget.mode!=="request-count-only")assert.ok(budget.creditCap-latestLedger.liabilityCredits>=(q+s)*budget.routes.vision.maxCreditsPerSend,"Credit cap cannot cover initial physical-page plan");
            record.analysis={state:"inflight",admittedAt:Date.now(),before};
            await persist();
            await markStage("analysis_start");
            const started=await longInvoke(page,"analysis:start",{...selection,questionPageCount:q,schemePageCount:s,fresh:false},guard,120000);
            current.runId=started.runId;record.analysis.runId=started.runId;
            assert.equal(started.pagesTotal,q+s);await persist();
            await markStage("analysis_settle");
            const settled=await waitAnalysis(page,addr,started.runId,guard,budget.deadlineMs);
            await markStage("extraction_evidence");
            const evidence=await captureEvidence(page,addr,settled,p,path,config.routes);
            const comparison=compareReference(references.get(p.key),evidence.units,{pages:evidence.pages,reviews:[]});
            await durableJson(join(path,"comparison-unreviewed.json"),comparison);
            const after=await guard();
            record.analysis={state:"terminal",runId:started.runId,complete:settled.status==="complete"&&evidence.allCommitted,before,after,pages:evidence.pages.length,unitsHash:sha(await readFile(join(path,"units.json")))};
            journal.dispatchReservations=after;journal.cumulativeReservations=(journal.priorReservations??0)+after;journal.liabilityCredits=latestLedger.liabilityCredits;await persist();
            if(!record.analysis.complete){
              if(budget.mode!=="request-count-only"||settled.status!=="complete_with_failures")throw Error("Incomplete extraction; retain evidence and stop");
              // Only settled parser rejection with complete coverage, exact
              // reservations and raw provenance permits proceeding to a new paper.
              try{
                record.analysis.terminalEvidence=await validateTerminalEvidence(path,record.analysis,p,config.routes.vision,{summarySha256:sha(await readFile(join(path,"summary.json"))),unitsSha256:record.analysis.unitsHash});
                for(let ordinal=before+1;ordinal<=after;ordinal++)
                  assert.equal((await json(join(config.budgetFile+".receipts",String(ordinal).padStart(6,"0")+".json"))).role,"vision","Non-Vision reservation during extraction");
              }catch{throw Error("Incomplete extraction; retain evidence and stop");}
              await persist();
              console.log(JSON.stringify({paper:p.key,stage:"extraction_evidence",outcome:"settled_validation_partial",failedPages:settled.pagesFailed,complete:false}));
            }
            await markStage("session_close");
            await closePaper(page);
            continue;
          }
          await markStage("grading_preflight");
          assert.equal(fresh.runId,record.analysis.runId);assert.equal(fresh.status,partialGrade?"complete_with_failures":"complete");assert.equal(fresh.stale,false);assert.equal(fresh.promptChanged,false);
          assert.equal(fresh.schemaContextChanged,false,"Schema changed after extraction");
          if(partialGrade){
            const proof=record.analysis.terminalEvidence;
            const verified=await validateTerminalEvidence(path,record.analysis,p,config.routes.vision,{summarySha256:proof.summarySha256,unitsSha256:proof.unitsSha256});
            assert.deepEqual(verified,proof,"Settled partial proof changed");
            const oldState=await json(join(path,"state.json"));
            for(const field of ["runId","status","pagesTotal","pagesDone","pagesFailed","modelCalls","stale","promptChanged","schemaContextChanged","pageStates","failedPages","activePageKeys"])
              assert.deepEqual(fresh[field],oldState[field],"Partial run state changed");
            for(const [key,hash] of Object.entries(proof.rawPages)){
              const bytes=await readFile(join(path,key.replace(":","-")+".json"));
              assert.equal(sha(bytes),hash,"Partial raw page changed");
              assert.deepEqual(await invoke(page,"analysis:page",{...addr,pageKey:key}),JSON.parse(bytes),"Partial page differs from app");
            }
          }
          const units=await invoke(page,"analysis:units",addr);
          const retained=await readFile(join(path,"units.json"));
          assert.equal(sha(retained),record.analysis.unitsHash,"Stored unit evidence changed");
          assert.deepEqual(units,JSON.parse(retained),"Actual units changed after extraction");
          const reviewedComparison=compareReference(references.get(p.key),units,{pages:fresh.pageStates,reviews:reviews[p.key]??[]});
          const policyComparison=partialGrade?restrictPartialGradeCases(reviewedComparison,units,fresh):reviewedComparison;
          const comparison=restrictSafeGradeCases(policyComparison,safetyReviews[p.key]??[]);
          await durableJson(join(dir,p.key,"comparison-reviewed.json"),comparison);
          if(partialGrade)await durableJson(join(dir,p.key,"partial-grade-admission.json"),comparison.partialGradeAdmission);
          await durableJson(join(dir,p.key,"safety-grade-admission.json"),comparison.safetyGradeAdmission);
          const receipts=[];
          for(const c of comparison.cases){
            const r=record.cases[c.caseId];
            if(gradeCaseDisposition(c,r)==="retain"){
              receipts.push(r.receipt);continue;
            }
            const admission=fixtureAdmission(c,fresh.runId);
            if(!admission.eligible){
              record.cases[c.caseId]={state:"not_admitted",reason:admission.reason};
              continue;
            }
            await markStage("fixture_admission");
            assertGradeUncertaintyBudget(journal);
            await guard({admit:true,role:"grader"});
            const target={...addr,runId:fresh.runId,unitId:c.unitId};
            const old=(await invoke(page,"answer:get",target)).answer;
            const last=Object.values(record.cases).filter(x=>x.state==="terminal"&&x.receipt.unitId===c.unitId).sort((a,b)=>a.receipt.revision-b.receipt.revision).at(-1);
            if(last){assert.equal(old?.revision,last.receipt.revision,"Saved answer changed after checkpoint");assert.equal(old?.finalText,last.receipt.savedAnswer);}
            else assert.equal(old,null,"Uncheckpointed existing answer; no replay");
            const before=await guard({admit:true,role:"grader"});
            record.cases[c.caseId]={state:"inflight",before,admittedAt:Date.now(),unitId:c.unitId};
            await persist();
            await markStage("answer_save");
            const reviewed=await invoke(page,"answer:review",{...target,draftId:null,text:c.answer});
            const sent=await invoke(page,"answer:send",{...target,draftId:reviewed.draftId,submissionId:randomUUID(),expectedRevision:old?.revision??0,reviewId:reviewed.reviewId,finalText:c.answer,formatId:null,proceedWrong:true});
            const saved=(await invoke(page,"answer:get",target)).answer;
            assert.equal(saved?.revision,sent.revision);assert.equal(saved?.finalText,c.answer);
            const beforeGrade=await guard({admit:true,role:"grader"});assert.equal(beforeGrade,before,"Unexpected dispatch before explicit grade");
            if(partialGrade){
              const preflight=await invoke(page,"grading:state",{...addr,runId:fresh.runId});
              const rows=preflight.rows.filter(r=>r.unitId===c.unitId),row=rows[0];
              assert.equal(await guard(),before,"Grade-state read dispatched unexpectedly");
              if(preflight.running!==false||rows.length!==1||row.revision!==saved.revision||row.state!=="ungraded"||row.code!==null||row.grade!==null){
                const receipt={caseId:c.caseId,unitId:c.unitId,runId:fresh.runId,evidenceSha256:c.evidenceSha256,savedAnswer:saved.finalText,revision:saved.revision,row:row??null,code:row?.code??null,dispatched:false};
                const receiptPath=join(dir,p.key,"grade-receipts");
                await mkdir(receiptPath,{recursive:true,mode:0o700});await durableJson(join(receiptPath,sha(c.caseId)+".json"),receipt);
                record.cases[c.caseId]={state:"blocked",reason:"partial_grade_preflight_refused",before,after:before,receipt};await persist();
                receipts.push(receipt);
                await durableJson(join(dir,p.key,"grade-score.json"),scoreReferenceGrades(comparison,receipts));
                throw Object.assign(Error("partial_grade_preflight_refused"),{code:"partial_grade_preflight_refused"});
              }
            }
            await markStage("grade_dispatch");
            const grade=await longInvoke(page,"grading:startUnit",{...target,expectedAnswerRevision:saved.revision},guard,180000);
            await markStage("grade_evidence");
            const row=grade.rows.find(x=>x.unitId===c.unitId),after=await guard();
            const outcome=gradeOutcome(c,row,saved.revision,config.routes);
            assert.equal(after-before,1,"Grade dispatch reservation count not exactly one");
            const receipt={caseId:c.caseId,unitId:c.unitId,runId:fresh.runId,evidenceSha256:c.evidenceSha256,savedAnswer:saved.finalText,revision:saved.revision,row,dispatched:true,budgetOrdinal:after};
            const receiptPath=join(dir,p.key,"grade-receipts");
            await mkdir(receiptPath,{recursive:true,mode:0o700});
            await durableJson(join(receiptPath,sha(c.caseId)+".json"),receipt);
            record.cases[c.caseId]={...outcome,before,after,receipt};
            journal.dispatchReservations=after;journal.cumulativeReservations=(journal.priorReservations??0)+after;journal.liabilityCredits=latestLedger.liabilityCredits;await persist();
            receipts.push(receipt);
            await durableJson(join(dir,p.key,"grade-score.json"),scoreReferenceGrades(comparison,receipts));
            if(outcome.state==="blocked")throw Object.assign(Error(outcome.reason),{code:outcome.reason});
            assertGradeUncertaintyBudget(journal);
          }
          await persist();
          await durableJson(join(dir,p.key,"grade-score.json"),scoreReferenceGrades(comparison,receipts));
        }catch(error){
          const diagnostic=stageDiagnostic(stage,paperKey,error);
          await durableJson(join(dir,"failure.json"),diagnostic);
          console.error(JSON.stringify(diagnostic));
          // Sticky stop is established before either stop IPC or session/window
          // close. Preserve partial durable evidence without dispatching again.
          await stopBudget(config.budgetFile,"parent-paper-stop");
          if(current.runId)await invoke(page,"grading:stop",{...addr,runId:current.runId}).catch(()=>{});
          await invoke(page,"analysis:stop",addr).catch(()=>{});
          try{
            const stopped=await invoke(page,"analysis:state",addr);
            if(stopped.runId){
              await captureEvidence(page,addr,stopped,p,join(dir,p.key,"stopped-extraction"),config.routes);
              const rows=await invoke(page,"grading:state",{...addr,runId:stopped.runId});
              await durableJson(join(dir,p.key,"stopped-grading-state.json"),rows);
            }
          }catch{/* original error and in-flight checkpoint remain authoritative */}
          try{await closePaper(page);}catch{/* preserve original failure stage */}
          throw error;
        }
        await markStage("session_close");
        await closePaper(page);
      }
      current=null;
      await markStage("app_close",null);
    },()=>stopBudget(config.budgetFile,"parent-app-stop"));
    currentPage=null;
    await markStage("final_checkpoint",null);
    await guard();
    const finalLedger=await receiptLedger(config.budgetFile,budget,run.budgetHash);
    journal.dispatchReservations=finalLedger.count;journal.cumulativeReservations=(journal.priorReservations??0)+finalLedger.count;journal.liabilityCredits=finalLedger.liabilityCredits;
    await persist();
    const extractionOutcomes=Object.fromEntries(Object.entries(journal.papers).map(([key,p])=>[key,p.analysis.state==="terminal"?p.analysis.complete?"complete":"settled_validation_partial":"pending"]));
    const complete=Object.values(extractionOutcomes).every(s=>s==="complete");
    await durableJson(join(dir,"phase-outcome-"+phase+".json"),{phase,extractionOutcome:complete?"complete":"complete_with_validation_failures",extractionComplete:complete,papers:extractionOutcomes,priorReservations:journal.priorReservations??0,attemptReservations:finalLedger.count,cumulativeReservations:journal.cumulativeReservations});
  }catch(e){
    const diagnostic=stageDiagnostic(stage,paperKey,e);
    if(!await exists(join(dir,"failure.json")))await durableJson(join(dir,"failure.json"),diagnostic);
    console.error(JSON.stringify(diagnostic));
    // The stop file is sticky, and precedes IPC stop/close. No uncertainty replay.
    await stopBudget(config.budgetFile,"parent-campaign-stop");
    if(journal){journal.stopReason="explicit_reconciliation_required";await persist();}
    if(currentPage&&current){
      if(current.runId)await invoke(currentPage,"grading:stop",{...current.addr,runId:current.runId}).catch(()=>{});
      await invoke(currentPage,"analysis:stop",current.addr).catch(()=>{});
    }
    throw Error("Round3 stopped; preserve checkpoint, receipts and stop latch. "+diagnostic.stage+":"+diagnostic.kind+":"+diagnostic.code);
  }finally{
    process.removeListener("SIGINT",interruptHandler);process.removeListener("SIGTERM",interruptHandler);
    await lock.close();await unlink(lockPath);
  }
}

// Kept separate from planning: no credentials/profile reads or model dispatch from --round3-plan.
export async function runRound3(argv) {
  const papers=await sourcePlan();
  const references=await loadCorpusReferences(truthDir);
  const planOnly=argv.includes("--round3-plan");
  if(planOnly) {
    assert.deepEqual(argv,["--round3-plan"],"Planning accepts no live options");
    const build=await inspectMainBuild().catch(()=>null);
    console.log(JSON.stringify({mode:"offline_plan",papers,questionPages:140,schemePages:97,totalPages:237,referenceCases:[...references.values()].map(r=>({paper:r.slug,cases:r.cases.length})),mainBuild:build,actualDispatches:0},null,2));
    return;
  }
  await executeRound3(argv,papers,references);
}
