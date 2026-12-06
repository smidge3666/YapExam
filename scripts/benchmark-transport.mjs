// A caller entry (even modelCalled=true) does not prove an HTTP transmission.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const attemptKey = e => `${e.pageKey}#${e.attempt}`;
export function transportCounts(runId, witness) {
  if (!witness || witness.complete !== true) return { transmitted: null, locallyBlockedAttempts: null, locallyBlockedRetries: null };
  if (witness.runId !== runId || !Array.isArray(witness.events)) throw Error('Transport witness/run mismatch');
  const blocked = new Set(), sent = new Set();
  let transmitted = 0, locallyBlockedRetries = 0;
  for (const e of witness.events) {
    if (!/^[qs]:\d{2,}$/.test(e.pageKey) || !Number.isSafeInteger(e.attempt) || e.attempt < 1) throw Error('Unaddressed transport witness');
    const key = attemptKey(e);
    if (e.kind === 'vision-http' && !blocked.has(key)) { transmitted++; sent.add(key); }
    else if (e.kind === 'local-block' && !blocked.has(key) && !sent.has(key)) { blocked.add(key); if (e.attempt > 1) locallyBlockedRetries++; }
    else throw Error('Ambiguous transport witness');
  }
  return { transmitted, locallyBlockedAttempts: blocked.size, locallyBlockedRetries };
}

/** Import the retained stop receipt. This is NOT a replacement SQLite snapshot.
 * Require agreement between the complete sweep guard, wire boundary, terminal
 * events and IPC projection rather than inheriting the legacy zero-row query. */
export function archiveReport(dir) {
  const read = file => JSON.parse(readFileSync(join(dir,file),'utf8'));
  const sweep = read('e2e-paper-p0-p1-run-status.json');
  const paper = read('p0-p1-chemistry-sbp.json');
  const rows = read('p0-p1-chemistry-sbp-events.json');
  const mirror = read('p0-p1-chemistry-sbp-units.json');
  const grading = read('sbp-grading.json');
  const receipt = paper.metrics.wire;
  const guard = sweep.guards.find(g => g.paper === paper.id && g.scope === 'sweep');
  const select = scope => rows.filter(e=>e.scope===scope);
  const finish = select('analysis.run.finished');
  const starts = select('analysis.task.start').map(e=>e.context);
  const commits = select('analysis.task.commit').map(e=>e.context);
  const retries = select('analysis.task.retry').map(e=>e.context);
  const runId = paper.metrics.runId;
  if (!sweep.final || sweep.failures.length || !guard || guard.reason !== read('guard.json').reason ||
      paper.status !== 'stopped' || receipt?.length !== 1 || receipt[0].kind !== 'auth-refresh-blocked' ||
      receipt[0].at > Date.parse(guard.at) || !paper.uiClosed || finish.length !== 1 || finish[0].context.status !== 'stopped') throw Error('Incomplete archived stop evidence');
  const last = finish[0].context, failed = commits.filter(c=>c.status==='failed').length;
  const selected = sweep.inventory.find(p=>p.id===paper.id)?.initialCalls;
  const addresses = new Set(starts.map(attemptKey));
  const settled = new Set([...retries,...commits].map(attemptKey));
  if (last.pagesTotal !== selected || last.pagesDone !== commits.length || last.pagesFailed !== failed || failed !== commits.length ||
      commits.some(c=>c.code!=='network') || retries.some(c=>c.code!=='network') || addresses.size !== starts.length ||
      settled.size !== retries.length+commits.length || new Set(commits.map(c=>c.pageKey)).size !== commits.length ||
      addresses.size !== settled.size || [...settled].some(k=>!addresses.has(k)) ||
      mirror.pairing !== paper.metrics.sessionPairing || mirror.units.length !== paper.metrics.derivedUnits.length || grading.status !== sweep.grading.status)
    throw Error('Archived terminal counts disagree');
  return {source:'archived_guard_log_and_ipc_only',runId,status:paper.status,elapsedMs:paper.elapsedMs,
    coverage:{expectedPages:selected,settled:commits.length,committed:commits.length-failed,failed,unprocessed:selected-commits.length},
    calls:{loggedDispatches:starts.length,loggedRetries:retries.length,...transportCounts(runId,{runId,complete:true,events:starts.map(c=>({...c,kind:'local-block'}))})},
    terminalFailures:commits.map(c=>({pageKey:c.pageKey,attempt:c.attempt,code:c.code})),
    pairing:mirror.pairing,gradableUnits:mirror.units.length,recoveredMarks:null,modelLatencyMs:null,tokens:null,grading:grading.status};
}
