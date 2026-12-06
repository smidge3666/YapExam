// Read only: node scripts/benchmark-metrics.mjs manifest.json [manifest.json ...]
// For the deleted SBP profile: node scripts/benchmark-metrics.mjs --archive tmp/p0-p1-evidence
// Optional manifest.transport: { runId, complete:true, events:[{pageKey,attempt,kind}] }.
// kind is 'vision-http' (each transmission) or 'local-block' (an unsent attempt).
// Omit when the run did not have full wire instrumentation: unknown is not zero.
import { pathToFileURL } from 'node:url';
import { archiveReport, transportCounts } from './benchmark-transport.mjs';
// Each manifest: {label, sessionDir, runId, startedAt, finishedAt,
//                 elapsedMs?, expectedPageKeys?}. Timestamps are ms or ISO.
// Use an isolated session per run, after the app has closed and flushed its log.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { applyImmutable } from "@earendil-works/chord/delta";
import { createHash } from "node:crypto";

const kinds = ["page", "pageAttempt", "gradableUnit", "manifest", "runState", "pageAttemptCursor", "grade"];
const num = v => typeof v === "number" && Number.isFinite(v) && v >= 0;
const stamp = v => typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
const sum = values => values.reduce((a,b) => a+b,0);
const tally = values => Object.fromEntries([...new Set(values)].sort().map(v => [v, values.filter(x => x === v).length]));
function stats(values) {
  const nums = values.filter(num).sort((a,b) => a-b);
  const n = nums.length;
  return { n, sum: sum(nums), mean: n ? sum(nums)/n : null,
    min: n ? nums[0] : null,
    p50: n ? (nums[Math.floor((n-1)/2)]+nums[Math.ceil((n-1)/2)])/2 : null,
    p95: n ? nums[Math.ceil(n*.95)-1] : null,
    max: n ? nums[n-1] : null };
}
// Criterion IDs are model-produced arbitrary strings. Preserve short identifier
// tokens only; hash everything else rather than leaking unexpected prose.
const safeId=v=>typeof v!=="string"?null:/^[A-Za-z0-9_().-]{1,40}$/.test(v)?v:
  "hashed:"+createHash("sha256").update(v).digest("hex").slice(0,16);
const mark=v=>num(v)?v:null;
const sumMarks=values=>values.some(num)?sum(values.filter(num)):null;
const childLabel=v=>typeof v==="string"&&/^\([ivxlcdm]+\)$/.test(v)?v:null;
const children=v=>Array.isArray(v)?v.map(c=>({label:childLabel(c.label),maxMarks:mark(c.maxMarks)})):null;
const scope=v=>v?{parentMaxMarks:mark(v.parentMaxMarks),children:children(v.children),
  requirement:["required","optional","unclear"].includes(v.requirement)?v.requirement:null,
  instructionPresent:typeof v.instruction==="string"&&v.instruction.length>0,
  complete:typeof v.complete==="boolean"?v.complete:null,
  conflictingChildren:Array.isArray(v.conflictingChildren)?v.conflictingChildren.map(childLabel).filter(Boolean):null}:null;
const box=v=>Array.isArray(v)&&v.length===4&&v.every(num)&&v[2]>0&&v[3]>0&&v[0]+v[2]<=1&&v[1]+v[3]<=1?v:null;
const anchors=text=>typeof text==="string"?{
  bold:[...text.matchAll(/<b>[^]+?<\/b>/g)].length,
  underline:[...text.matchAll(/<u>[^]+?<\/u>/g)].length}:null;
function criterionEvidence(u) {
  if(!Array.isArray(u.criteria))return {criteria:null,criteriaCount:null,criteriaMarkSum:null,anchorCounts:null};
  const criteria=u.criteria.map(c=>({id:safeId(c.id),scope:c.scope===undefined?undefined:c.scope==="parent"?c.scope:childLabel(c.scope),
    marks:mark(c.marks),anchorCounts:anchors(c.text)}));
  return {criteria,criteriaCount:criteria.length,
    criteriaMarkSum:criteria.every(c=>num(c.marks))?sum(criteria.map(c=>c.marks)):null,
    anchorCounts:criteria.every(c=>c.anchorCounts!==null)?{
      bold:sum(criteria.map(c=>c.anchorCounts.bold)),underline:sum(criteria.map(c=>c.anchorCounts.underline)),
      criteriaWithAnchors:criteria.filter(c=>c.anchorCounts.bold+c.anchorCounts.underline>0).length}:null};
}
function unitEvidence(u, sectionTag) {
  const groups = (u.markGroups ?? []).map(g => ({id:safeId(g.id),kind:g.kind,marks:mark(g.marks),
    scope:g.scope==='parent'?'parent':childLabel(g.scope),instructionPresent:!!g.instruction,
    rows:g.rows.map(r=>({id:safeId(r.id),marks:mark(r.marks),anchorCounts:anchors(r.text)}))}));
  return {...criterionEvidence(u),markGroups:groups,stimulusOnly:u.stimulusOnly===true,
    provisionalFamily:u.provisionalFamily===true,identityEvidence:u.identityEvidence??null,sectionTag:safeId(sectionTag),questionScope:scope(u.questionScope),
    scoringRule:["unknown","sum_all","any_k_of_n","alternative_branches","banded_rubric"].includes(u.scoringRule)?u.scoringRule:null,
    selectionInstructionPresent:typeof u.selectionInstruction==="string"&&u.selectionInstruction.length>0,
    trailingParentTotal:mark(u.trailingParentTotal),continuedCriterionTextPresent:typeof u.continuedCriterionText==="string"&&u.continuedCriterionText.trim().length>0,continuedCriterionAnchorCounts:anchors(u.continuedCriterionText),box:box(u.box),hasBox:!!box(u.box),
    figureRefCount:Array.isArray(u.figureRefs)?u.figureRefs.length:null};
}
function uniqueLatest(rows, key) {
  const latest = new Map();
  for (const row of rows) latest.set(key(row),row);
  return [...latest.values()];
}
function loadDocs(folder) {
  const db = new DatabaseSync(join(folder,"analysis-v5.sqlite"), {readOnly:true});
  try {
    const statement = db.prepare(`SELECT d.id AS id, d.key_value AS address, d.kind AS documentKind, r.kind AS revisionKind, r.seq, r.content
      FROM documents d JOIN document_revisions r ON r.document_id=d.id
      WHERE d.kind IN (?,?) AND d.retired_at IS NULL ORDER BY d.id, r.seq`);
    return Object.fromEntries(kinds.map(kind => {
      const docs = new Map();
      const name = kind === 'grade' ? 'spm.grading.grade' : 'spm.analysis.'+kind;
      const addresses = new Map();
      for (const row of statement.all(name, JSON.stringify(name))) {
        addresses.set(row.id,row.documentKind===name ? row.address : JSON.parse(row.address));
        const parsed = JSON.parse(row.content);
        if (row.revisionKind === "base") docs.set(row.id,parsed);
        else if (row.revisionKind === "delta") {
          if (!docs.has(row.id)) throw Error("Document delta without base: "+kind);
          docs.set(row.id,applyImmutable(docs.get(row.id),parsed));
        } else throw Error("Unknown revision kind: "+row.revisionKind);
      }
      return [kind,[...docs].map(([id,value])=>kind==='pageAttemptCursor'?{...value,address:addresses.get(id)}:value)];
    }));
  } finally { db.close(); }
}
function readLog(folder, start, end, runId) {
  let raw;
  try {raw=readFileSync(join(folder,"agent-log.jsonl"),"utf8");}
  catch(e) {if(e.code==="ENOENT") return {rows:[],missing:true,malformed:0}; throw e;}
  const rows=[];
  const sessionId=basename(folder), subjectId=basename(dirname(dirname(folder)));
  let malformed=0;
  // Ignore unterminated tail as production log reader does.
  const lines=raw.split("\n");
  const tail=lines.pop();
  if(tail) malformed++;
  for(const line of lines) {
    if(!line) continue;
    let row;
    try {row=JSON.parse(line);} catch {malformed++; continue;}
    if(!row || typeof row.scope!=='string' || !row.context || typeof row.context!=='object') {malformed++; continue;}
    if((row.sid && /^[a-f0-9]{32}$/.test(sessionId) && row.sid!==sessionId) ||
       (row.sub && /^[a-f0-9]{32}$/.test(subjectId) && row.sub!==subjectId)) continue;
    const at=stamp(row.ts);
    if(at>=start && at<=end && (!row.context?.runId || row.context.runId===runId) &&
        (row.scope?.startsWith('analysis.') || row.scope?.startsWith('grading.'))) rows.push(row);
  }
  return {rows,missing:false,malformed};
}
export function report(m, manifestPath) {
  if(typeof m.sessionDir!=="string" || typeof m.runId!=="string") throw Error("Manifest requires sessionDir and runId");
  const folder=resolve(dirname(manifestPath),m.sessionDir);
  const docs=loadDocs(folder);
  const runId=m.runId;
  const pages=uniqueLatest(docs.page.filter(p=>p.runId===runId),p=>p.pageKey).sort((a,b)=>a.pageKey.localeCompare(b.pageKey,undefined,{numeric:true}));
  const attempts=uniqueLatest(docs.pageAttempt.filter(p=>p.runId===runId),p=>p.pageKey+"#"+p.attempt);
  const units=uniqueLatest(docs.gradableUnit.filter(p=>p.runId===runId),p=>p.unitId);
  const manifest=docs.manifest.find(d=>d.runId===runId);
  const state=docs.runState.find(d=>d.runId===runId);
  const start=stamp(m.startedAt ?? state?.startedAt),end=stamp(m.finishedAt ?? state?.finishedAt);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start) throw Error("Invalid manifest timestamps; provide startedAt/finishedAt");
  if(!manifest && !state && !pages.length && !attempts.length) throw Error('No durable evidence for requested run');
  const log=readLog(folder,start,end,runId);
  // Commit is the task transition, NOT the page verdict. A page can have
  // several terminal events across explicit retries; only the last ordinal
  // corresponds to the replaceable page cell.
  const terminalByPage=new Map();
  const starts=log.rows.filter(r=>r.scope==="analysis.task.start");
  const commits=log.rows.filter(r=>r.scope==="analysis.task.commit");
  for(const r of commits){
    const c=r.context;
    if(!/^[qs]:\d{2,}$/.test(c.pageKey)||!Number.isInteger(c.attempt))continue;
    if((terminalByPage.get(c.pageKey)?.attempt??-1)<=c.attempt) terminalByPage.set(c.pageKey,{
      pageKey:c.pageKey,attempt:c.attempt,status:c.code?'failed':r.status??c.status??'committed'});
  }
  const retries=log.rows.filter(r=>r.scope==="analysis.task.retry");
  const slow=log.rows.filter(r=>r.scope==="analysis.model.slow");
  const zeroAnchorEvents=log.rows.filter(r=>r.scope==="analysis.page.zero_anchor");
  const lowConfidenceEvents=log.rows.filter(r=>r.scope==="analysis.page.low_confidence");
  const committed=pages.filter(p=>p.status==="committed");
  const blank=committed.filter(p=>p.producer==="local_blank");
  const durableCalls=attempts.filter(a=>a.modelCalled===true);
  const attemptKey=a=>a.pageKey+"#"+a.attempt;
  const eventKey=r=>attemptKey(r.context??{});
  const keyed=rows=>new Map(rows.map(r=>[eventKey(r),r]));
  const startByAttempt=keyed(starts),commitByAttempt=keyed(commits),retryByAttempt=keyed(retries);
  const slowByAttempt=keyed(slow);
  // Pre-modelCalled documents are not negative evidence. Only a matching
  // caller event can recover a legacy dispatch for latency/token aggregation.
  const called=attempts.filter(a=>a.modelCalled===true || a.modelCalled===undefined && startByAttempt.has(attemptKey(a)));
  const unknownAttempts=attempts.filter(a=>typeof a.modelCalled!=="boolean");
  const pageCalls=pages.every(p=>num(p.modelCalls))?sum(pages.map(p=>p.modelCalls)):null;
  const expected=m.expectedPageKeys??manifest?.pageKeys??state?.pageKeys??null;
  const missing=expected?.filter(k=>!committed.some(p=>p.pageKey===k))??null;
  const extra=expected?pages.filter(p=>!expected.includes(p.pageKey)).map(p=>p.pageKey):null;
  const anomalies=[];
  if([...terminalByPage.values()].some(c=>!pages.some(p=>p.pageKey===c.pageKey && p.attempts===c.attempt && p.status===c.status))) anomalies.push('latest_logged_terminal_vs_durable_page');
  if(!manifest) anomalies.push("current_manifest_missing_or_different_run");
  if(!state) anomalies.push("run_state_missing_or_different_run");
  if(log.missing) anomalies.push("agent_log_missing");
  if(log.malformed) anomalies.push("agent_log_malformed_or_partial");
  if(log.rows.filter(r=>r.scope==="analysis.run.start").length>2) anomalies.push("multiple_start_events_check_run_isolation");
  if(!unknownAttempts.length && starts.length!==called.length) anomalies.push("logged_starts_vs_durable_model_called_attempts");
  if(startByAttempt.size!==starts.length) anomalies.push("duplicate_logged_attempt_starts");
  if(durableCalls.some(a=>!startByAttempt.has(attemptKey(a)))) anomalies.push("durable_call_without_logged_start");
  if(starts.some(r=>!attempts.some(a=>a.modelCalled!==false && attemptKey(a)===eventKey(r)))) anomalies.push("logged_start_without_durable_call");
  if(retries.some(r=>!attempts.some(a=>attemptKey(a)===eventKey(r)))) anomalies.push("logged_retry_without_durable_attempt");
  if(commits.some(r=>!attempts.some(a=>attemptKey(a)===eventKey(r)))) anomalies.push('logged_commit_without_durable_attempt');
  if(retryByAttempt.size!==retries.length || commitByAttempt.size!==commits.length) anomalies.push('duplicate_logged_attempt_outcomes');
  const wire=transportCounts(runId,m.transport);
  if(wire.transmitted!==null){
    const witnessed=new Set(m.transport.events.map(attemptKey));
    if(called.some(a=>!witnessed.has(attemptKey(a))) || starts.some(r=>!witnessed.has(eventKey(r))) ||
       [...witnessed].some(k=>!startByAttempt.has(k))) anomalies.push('wire_vs_logged_or_durable_attempts');
  }
  const cursors=docs.pageAttemptCursor.filter(c=>c.address.startsWith(runId+'/'));
  const cursorCalls=new Map(cursors.map(c=>[c.address.slice(runId.length+1),c.modelCalls]));
  for(const p of pages) cursorCalls.set(p.pageKey,Math.max(cursorCalls.get(p.pageKey)??0,p.modelCalls??p.attempts));
  const progressCalls=sum([...cursorCalls.values()]);
  if(!unknownAttempts.length && progressCalls!==called.length) anomalies.push('page_or_cursor_model_calls_vs_durable_attempts');
  if(state && state.modelCalls!==progressCalls) anomalies.push('run_state_vs_progress_model_calls');
  if(state && (state.pagesDone!==pages.length || state.pagesFailed!==pages.length-committed.length)) anomalies.push('run_state_vs_terminal_pages');
  if(missing?.length && (manifest?.status??state?.status)==='complete') anomalies.push('complete_run_missing_committed_pages');
  for (const p of pages) {
    const key=attemptKey({pageKey:p.pageKey,attempt:p.attempts});
    const entry=commitByAttempt.get(key);
    if(!entry) anomalies.push('terminal_page_without_log:'+p.pageKey);
    else if((entry.context.code?'failed':entry.status??entry.context.status??'committed')!==p.status) anomalies.push('terminal_status_mismatch:'+p.pageKey);
  }
  if(extra?.length) anomalies.push("unexpected_pages");
  if(unknownAttempts.length) anomalies.push("legacy_attempts_missing_model_called");
  for(const p of pages) {
    const matching=attempts.filter(a=>a.pageKey===p.pageKey);
    if(!matching.some(a=>a.attempt===p.attempts)) anomalies.push("missing_terminal_attempt:"+p.pageKey);
    if(p.producer==="local_blank"&&(p.usage!==null||p.renderSettings!==null||p.prompt!==null)) anomalies.push("local_blank_has_model_evidence:"+p.pageKey);
  }
  // Token counters of thrown calls may contain initial zero values. Require a
  // recorded positive latency or terminal commit usage, and count zero/zero
  // separately because provider reporting can be absent. Never claim billing.
  const commitUsage=new Map(commits.filter(r=>r.context?.usage).map(r=>[r.context.pageKey+"#"+r.context.attempt,r.context.usage]));
  // A thrown call leaves the initial zero latency/counters in the attempt doc.
  // A real return may round to 0 ms; a positive counter or logged commit usage
  // is independent evidence of that return. Do not use start-to-retry wall time
  // as model latency (includes parsing and event scheduling).
  const returned=a=>num(a.latencyMs)&&a.latencyMs>0||a.inputTokens>0||a.outputTokens>0||commitUsage.has(attemptKey(a));
  const latency=a=>{
    const logged=commitByAttempt.get(attemptKey(a))?.context?.ms;
    if(num(a.latencyMs)&&returned(a))return a.latencyMs;
    return num(logged)?logged:null;
  };
  const observed=called.filter(a=>num(a.inputTokens)&&num(a.outputTokens)&&
    returned(a));
  const finalVision=pages.filter(p=>p.producer==="vision"&&called.some(a=>a.pageKey===p.pageKey&&a.attempt===p.attempts));
  const terminalUsage=finalVision.filter(p=>p.usage&&observed.some(a=>a.pageKey===p.pageKey&&a.attempt===p.attempts));
  const positive=observed.filter(a=>a.inputTokens>0||a.outputTokens>0);
  const attemptRows=attempts.sort((a,b)=>a.pageKey.localeCompare(b.pageKey,undefined,{numeric:true})||a.attempt-b.attempt).map(a=>{
    const key=attemptKey(a),start=startByAttempt.get(key),retry=retryByAttempt.get(key),commit=commitByAttempt.get(key);
    return {pageKey:a.pageKey,attempt:a.attempt,modelCalled:a.modelCalled??null,producer:a.producer??null,
      status:a.status,code:a.errorCode??null,validation:a.validation ? {checkName:a.validation.checkName,fieldPath:a.validation.fieldPath,summary:a.validation.summary}:null,latencyMs:called.includes(a)?latency(a):null,
      loggedStart:!!start,loggedRetry:!!retry,loggedCommit:!!commit,slow:slowByAttempt.has(key),
      imageBytes:start?.context?.imageBytes??null,
      inputTokens:observed.includes(a)?a.inputTokens:null,outputTokens:observed.includes(a)?a.outputTokens:null,
      committedAt:a.committedAt??null};
  });
  const flagCounts=tally(committed.flatMap(p=>p.flags??[]));
  const flaggedPages=committed.filter(p=>p.flags?.length).length;
  const flagKeys=(flag)=>committed.filter(p=>p.flags?.includes(flag)).map(p=>p.pageKey+"#"+p.attempts);
  const finalAttempts=new Set(pages.map(p=>attemptKey({pageKey:p.pageKey,attempt:p.attempts})));
  for(const [flag,events] of [["zero_anchor_scheme",zeroAnchorEvents],["low_confidence",lowConfidenceEvents]]) {
    const durable=flagKeys(flag),logged=new Set(events.map(eventKey).filter(k=>finalAttempts.has(k)));
    if(durable.some(k=>!logged.has(k))||[...logged].some(k=>!durable.includes(k))) anomalies.push("flag_log_vs_final_pages:"+flag);
  }
  const distinctIds = slot=>new Set(committed.filter(p=>p.slot===slot).flatMap(p=>(p.units??[]).map(u=>u.unitId)));
  const q=distinctIds("question"),s=distinctIds("scheme");
  // The runner's task-admit event has no production emitter. Keep a common
  // run-start baseline and terminal commit timestamps while the logs exist.
  const runStarts=log.rows.filter(r=>r.scope==="analysis.run.start").map(r=>stamp(r.ts)).filter(Number.isFinite);
  const runFinishes=log.rows.filter(r=>r.scope==="analysis.run.finished").map(r=>stamp(r.ts)).filter(Number.isFinite);
  const terminalTimes=prefix=>commits.filter(r=>!prefix||r.context?.pageKey?.startsWith(prefix))
    .map(r=>stamp(r.ts)).filter(Number.isFinite);
  const last=values=>values.length?Math.max(...values):null;
  const first=values=>values.length?Math.min(...values):null;
  const pageTimes=pages.map(p=>{
    const calls=called.filter(a=>a.pageKey===p.pageKey).sort((a,b)=>a.attempt-b.attempt);
    const dispatch=calls[0]&&startByAttempt.get(attemptKey(calls[0]));
    const terminal=commitByAttempt.get(attemptKey({pageKey:p.pageKey,attempt:p.attempts}));
    const firstDispatchAt=dispatch?stamp(dispatch.ts):null,terminalCommitAt=terminal?stamp(terminal.ts):null;
    const modelCalls=calls.length;
    // A first dispatch and terminal commit must be reconciled to durable rows,
    // with all model calls logged, to avoid underestimating retry-inclusive wall.
    const complete=!!dispatch&&!!terminal&&calls.every(a=>startByAttempt.has(attemptKey(a)))&&
      (!num(p.modelCalls)||modelCalls===p.modelCalls)&&num(firstDispatchAt)&&num(terminalCommitAt)&&terminalCommitAt>=firstDispatchAt;
    return {pageKey:p.pageKey,slot:p.slot,status:p.status,firstDispatchAt,terminalCommitAt,
      elapsedMs:complete?terminalCommitAt-firstDispatchAt:null,modelCalls};
  });
  const pageTimeStats=rows=>stats(rows.map(r=>r.elapsedMs));
  const commonStart=first(runStarts)??(num(state?.startedAt)?state.startedAt:start);
  const slotTimes=Object.fromEntries(["question","scheme"].map(slot=>{
    const terminal=last(terminalTimes(slot==="question"?"q:":"s:"));
    return [slot,{elapsedMs:num(terminal)&&terminal>=commonStart?terminal-commonStart:null,
      startAt:commonStart,terminalCommitAt:terminal,source:runStarts.length?"logged_run_start":num(state?.startedAt)?"durable_run_start":"manifest_start"}];
  }));
  const unitRows=units.map(u=>({unitId:u.unitId,questionMarks:u.questionMarks,schemeMaxMarks:u.schemeMaxMarks,
    printedUnitId:u.printedUnitId??u.unitId,stimulusSources:(u.stimulusSources??[]).map(f=>({pageKey:f.pageKey,partIndex:f.partIndex})),
    childCollisions:(u.childCollisions??[]).map(c=>({pageKey:c.pageKey,label:childLabel(c.label),partIndex:c.partIndex,childIndex:c.childIndex,maxMarks:mark(c.maxMarks)})),
    driftFlags:u.driftFlags,questionPages:[...new Set((u.fragments??[]).map(f=>f.pageKey))],schemePages:[...new Set(u.schemePages??[])],
    ...unitEvidence(u,u.sectionTag),maximumConflict:u.schemeMaximumConflict??false,
    questionFragments:(u.fragments??[]).map(f=>({pageKey:f.pageKey,box:box(f.box)})),
    resolvedMarks:u.marks?{maximum:mark(u.marks.maximum),source:safeId(u.marks.source),review:safeId(u.marks.review),
      children:children(u.marks.children),shared:typeof u.marks.shared==="boolean"?u.marks.shared:null,
      questionMaximum:mark(u.marks.questionMaximum),schemeMaximum:mark(u.marks.schemeMaximum)}:null}));
  return {
    source:'durable_and_log',label:m.label??runId,runId,status:manifest?.status??state?.status??null,
    timing:{startedAt:new Date(start).toISOString(),finishedAt:new Date(end).toISOString(),windowMs:end-start,
      elapsedMs:num(m.elapsedMs)?m.elapsedMs:null,durableWallMs:num(state?.finishedAt)&&num(state?.startedAt)&&state.finishedAt>=state.startedAt?state.finishedAt-state.startedAt:null,
      durableStartedAt:state?.startedAt??null,durableFinishedAt:state?.finishedAt??null,
      loggedRunStartedAt:first(runStarts),loggedRunFinishedAt:last(runFinishes),
      lastTerminalCommitAt:last(terminalTimes()),lastQuestionCommitAt:last(terminalTimes("q:")),lastSchemeCommitAt:last(terminalTimes("s:")),
      pageElapsedMs:pageTimeStats(pageTimes),pageElapsedBySlot:Object.fromEntries(["question","scheme"].map(slot=>[slot,pageTimeStats(pageTimes.filter(p=>p.slot===slot))])),
      pageElapsedMissingDispatched:pageTimes.filter(p=>p.modelCalls>0&&!num(p.elapsedMs)).length,
      pageElapsedRetriedMs:pageTimeStats(pageTimes.filter(p=>p.modelCalls>1)),slotElapsed:slotTimes,
      attemptLatencyMs:stats(called.map(latency)),terminalVisionLatencyMs:stats(finalVision.map(p=>latency(called.find(a=>a.pageKey===p.pageKey&&a.attempt===p.attempts)))),
      attemptsWithoutMeasuredLatency:called.filter(a=>!num(latency(a))).length,slowWarnings:slow.length,slowAttempts:slowByAttempt.size,
      retryLatencyMs:stats(attemptRows.filter(a=>a.loggedRetry).map(a=>a.latencyMs))},
    recoveredMarks:{pageLocalQuestion:sumMarks(committed.filter(p=>p.slot==='question').flatMap(p=>(p.units??[]).map(u=>u.questionMarks))),
      mergedQuestion:sumMarks(units.map(u=>u.questionMarks))},
    grading:{outcomes:docs.grade.filter(g=>g.runId===runId).map(g=>({unitId:g.unitId,answerRevision:g.answerRevision,state:g.state,code:g.code,
      finalMarks:mark(g.grade?.finalMarks),maximum:mark(g.grade?.effectiveMaximum??g.grade?.schemeMaxMarks)})),
      loggedDispatches:log.rows.filter(r=>r.scope==='grading.dispatch').length,
      logEvents:log.rows.filter(r=>r.scope.startsWith('grading.')).map(r=>({scope:r.scope,imageCount:mark(r.context.imageCount),code:r.context.code??null,status:r.status??null,
        latencyMs:mark(r.context.ms),inputTokens:mark(r.context.usage?.inputTokens),outputTokens:mark(r.context.usage?.outputTokens)}))},
    logCoverage:{missing:log.missing,malformed:log.malformed,latestTerminalCounts:tally([...terminalByPage.values()].map(e=>e.status))},
    coverage:{expectedPages:expected?.length??null,settled:pages.length,committed:committed.length,failed:pages.filter(p=>p.status==="failed").length,
      localBlank:blank.length,missingCommitted:missing,extra,bySlot:Object.fromEntries(["question","scheme"].map(slot=>[slot,{
        settled:pages.filter(p=>p.slot===slot).length,committed:committed.filter(p=>p.slot===slot).length,
        localBlank:blank.filter(p=>p.slot===slot).length}]))},
    calls:{...wire,progressModelCalls:progressCalls,loggedDispatches:starts.length,durableAttemptDispatches:durableCalls.length,
      legacyDispatchesRecoveredFromLog:called.length-durableCalls.length,pageModelCalls:pageCalls,runStateModelCalls:state?.modelCalls??null,
      attempts:attempts.length,loggedRetries:retries.length,distinctRetriedAttempts:retryByAttempt.size,loggedTerminalCommits:commits.length,
      loggedSlowWarnings:slow.length,distinctSlowAttempts:slowByAttempt.size,
      failedModelAttemptCodes:tally(called.map(a=>a.errorCode).filter(Boolean)),
      unknownAttemptDispatches:unknownAttempts.length,failedAttemptCodes:tally(attempts.map(a=>a.errorCode).filter(Boolean)),
      loggedImageBytes:stats(starts.map(r=>r.context?.imageBytes)),terminalImageBytes:stats(finalVision.map(p=>p.renderSettings?.encodedBytes)),
      terminalMimeTypes:tally(finalVision.map(p=>p.renderSettings?.mimeType).filter(Boolean))},
    tokens:{attemptsWithCounters:observed.length,positiveCounterAttempts:positive.length,zeroCounterAttempts:observed.length-positive.length,
      callsWithoutObservableCounters:called.length-observed.length,input:observed.length?sum(observed.map(a=>a.inputTokens)):null,
      output:observed.length?sum(observed.map(a=>a.outputTokens)):null,
      terminalCallsWithUsage:terminalUsage.length,terminalReasoning:terminalUsage.some(p=>num(p.usage.reasoningTokens))?sum(terminalUsage.map(p=>p.usage.reasoningTokens).filter(num)):null,
      terminalCallsWithReportedCost:terminalUsage.filter(p=>num(p.usage.cost)).length,
      terminalReportedCost:terminalUsage.some(p=>num(p.usage.cost))?sum(terminalUsage.map(p=>p.usage.cost).filter(num)):null},
    flags:{committedPageCounts:flagCounts,flaggedPages,loggedZeroAnchorEvents:zeroAnchorEvents.length,loggedLowConfidenceEvents:lowConfidenceEvents.length,
      zeroAnchorPages:committed.filter(p=>p.flags?.includes("zero_anchor_scheme")).map(p=>p.pageKey),
      lowConfidencePages:committed.filter(p=>p.flags?.includes("low_confidence")).map(p=>p.pageKey)},
    attemptDetails:attemptRows,
    pageTimings:pageTimes,
    pairing:{status:manifest?.pairing??null,coverage:manifest?.pairingCoverage??null,reasons:manifest?.pairingReasons??null,
      missingPages:manifest?.pairingMissingPages??null,questionIds:[...q].sort(),schemeIds:[...s].sort(),
      observedQuestionOnly:[...q].filter(id=>!s.has(id)).sort(),observedSchemeOnly:[...s].filter(id=>!q.has(id)).sort(),
      driftCounts:tally(unitRows.flatMap(u=>u.driftFlags??[])),units:unitRows,
      parentTotalMarks:manifest?.parentTotalMarks??null},
    pages:pages.map(p=>({pageKey:p.pageKey,producer:p.producer,status:p.status,kind:p.pageKind,confidence:p.confidence,
      flags:p.flags,errorCode:p.error?.code??null,attempts:p.attempts,modelCalls:p.modelCalls??null,
      modelId:p.modelId,thinking:p.requestSettings?.thinking??null,promptHash:p.prompt?.promptHash??null,promptSource:p.prompt?.promptSource??null,
      render:p.renderSettings,latencyMs:p.latencyMs,sectionHeadingPresent:!!p.sectionHeading,sectionInstructionPresent:!!p.sectionInstruction,
      sectionQuestionCount:mark(p.sectionQuestionCount),sectionTag:safeId(p.sectionTag),openUnitAtPageEnd:safeId(p.openUnitAtPageEnd),
      figureCount:Array.isArray(p.figures)?p.figures.length:null,
      figures:Array.isArray(p.figures)?p.figures.map(f=>({box:box(f.box),sharedAcrossUnits:typeof f.sharedAcrossUnits==="boolean"?f.sharedAcrossUnits:null})):null,
      units:(p.units??[]).map(u=>({unitId:u.unitId,continuation:u.isContinuation,
        questionMarks:u.questionMarks,schemeMaxMarks:u.schemeMaxMarks,...unitEvidence(u,p.sectionTag)})),
      committedAt:p.committedAt})),
    anomalies,
    limitations:["Log strips runId; use one fresh isolated session/run and a window enclosing all events, after close/flush.",
      "Dispatch means app caller entry, not provider-confirmed billable request; provider retries/crash windows may differ.",
      "Input/output counters are observed durable attempts only; zero may mean provider usage unavailable. Reasoning and cost are terminal-only, and cost is nullable.",
      "Latency uses returned caller duration from durable attempt documents, with terminal event fallback; thrown calls may have no duration. Median averages middle two values; p95 uses nearest rank. Slow is an observed warning, not inferred from duration.",
      "Page elapsed is first logged model dispatch through reconciled terminal commit, including retries/backoff; local blanks and non-dispatched/missing endpoints excluded. Slot elapsed uses common run start, overlaps by slot, and is partial if pages unsettled.",
      "Criterion sums are raw sums of extracted rows, not resolved marks or graded maxima (alternatives/choice may inflate). Anchor counts count nonempty paired b/u tags in criterion text only, not validated source typography. Text and instructions excluded; arbitrary non-token IDs hashed.",
      "Flags distinguish final committed pages from logged warning events. Raw observed ID differences may include scheme family-summary rows excluded from pairing; unflagged units in partial or unknown pairing are not verified matches.",
      "ID and mark drift is internal consistency, not accuracy against source PDF. Partial coverage cannot establish true missing IDs; compare physical pages and printed marks independently.",
      "Image byte totals are app payload sizes, excluding request JSON/base64 and transport overhead."]
  };
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
const paths=process.argv.slice(2);
if(!paths.length) throw Error('Supply a manifest, or --archive evidenceDir');
if(paths[0]==='--archive') console.log(JSON.stringify(archiveReport(paths[1]),null,2));
else console.log(JSON.stringify(paths.flatMap(path=>{
  const parsed=JSON.parse(readFileSync(path,"utf8"));
  return (Array.isArray(parsed)?parsed:[parsed]).map(m=>report(m,resolve(path)));
}),null,2));
}
