import { copyFileSync, mkdtempSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { report } from './benchmark-metrics.mjs';
import { archiveReport, transportCounts } from './benchmark-transport.mjs';

const dirs=[];
afterEach(()=>{for(const d of dirs.splice(0)) rmSync(d,{recursive:true,force:true});});
function fixture(quoted,stopped) {
  const dir=mkdtempSync(join(tmpdir(),'benchmark-db-')); dirs.push(dir);
  const db=new DatabaseSync(join(dir,'analysis-v5.sqlite'));
  db.exec(`CREATE TABLE documents(id INTEGER PRIMARY KEY,kind TEXT,key_value TEXT,retired_at INTEGER);
    CREATE TABLE document_revisions(document_id INTEGER,seq INTEGER,kind TEXT,content TEXT);`);
  const encode=v=>quoted?JSON.stringify(v):v;
  const runId='fixture', pageKey='q:01', pageKeys=stopped?[pageKey,'s:01']:[pageKey];
  const status=stopped?'stopped':'complete';
  const revision=(id,seq,kind,x)=>db.prepare('INSERT INTO document_revisions VALUES (?,?,?,?)').run(id,seq,kind,JSON.stringify(x));
  function doc(kind,key,x){
    const id=db.prepare('INSERT INTO documents(kind,key_value) VALUES (?,?)').run(encode(kind==='grade'?'spm.grading.grade':'spm.analysis.'+kind),encode(key)).lastInsertRowid;
    revision(id,1,'base',x);return id;
  }
  doc('manifest','',{runId,status,pageKeys,pairing:stopped?'unknown':'paired'});
  const state=doc('runState','',{runId,status:'running',pagesDone:1,pagesFailed:0,modelCalls:stopped?3:2});
  revision(state,2,'delta',[['s',['status'],status]]);
  const unit={runId,unitId:'1(a)',rubric:{contractVersion:3,schemeText:'**PRIVATE** <u>hidden</u> [2]',completeness:'complete',fragments:[{pageKey:'s:01',pageNumber:1,partIndex:0}]},questionMarks:2,sectionTag:'A',stimulusSources:[{pageKey,partIndex:0}]};
  doc('gradableUnit','fixture/1(a)',unit);
  doc('page','fixture/'+pageKey,{runId,pageKey,slot:'question',status:'committed',attempts:2,modelCalls:2,producer:'vision',units:[unit]});
  const a={runId,pageKey,modelCalled:true,latencyMs:20,inputTokens:7,outputTokens:4};
  const validation={checkName:'schemeText',fieldPath:'units[0].schemeText',summary:'null'};
  doc('pageAttempt','fixture/q:01#1',{...a,attempt:1,status:'failed',errorCode:'null_mark_value',validation});
  doc('pageAttempt','fixture/q:01#2',{...a,attempt:2,status:'committed'});
  if(stopped){doc('pageAttempt','fixture/s:01#1',{...a,pageKey:'s:01',attempt:1,status:'interrupted',latencyMs:null,inputTokens:null,outputTokens:null});
    doc('pageAttemptCursor','fixture/s:01',{attempts:1,modelCalls:1});}
  doc('grade','grade',{runId,unitId:'1(a)',answerRevision:1,state:'failed',code:'E_GRADE_IMAGE',grade:null});
  doc('grade','old',{runId:'old',state:'committed',grade:{evidence:'PRIVATE'}});
  db.close();
  const event=(scope,context,status)=>({ts:new Date(5000).toISOString(),scope,context,status});
  const start=(attempt,key=pageKey)=>event('analysis.task.start',{pageKey:key,attempt});
  const rows=[start(1),event('analysis.task.retry',{pageKey,attempt:1}),start(2),event('analysis.task.commit',{pageKey,attempt:2},'committed'),
    ...(stopped?[start(1,'s:01')]:[]),event('grading.failure',{code:'E_GRADE_IMAGE'})];
  writeFileSync(join(dir,'agent-log.jsonl'),rows.map(JSON.stringify).join('\n')+'\n');
  return {m:{runId,startedAt:0,finishedAt:10000,sessionDir:dir},validation};
}
for(const quoted of [true,false])for(const stopped of [true,false])it(`replays ${quoted?'legacy':'plain'} addresses + deltas, ${stopped?'interrupted':'complete'}`,()=>{
  const {m,validation}=fixture(quoted,stopped);const r=report(m,'.');
  expect(r.anomalies).toEqual([]);expect(r.coverage.committed).toBe(1);expect(r.status).toBe(stopped?'stopped':'complete');
  expect(r.calls).toMatchObject({durableAttemptDispatches:stopped?3:2,loggedRetries:1,transmitted:null,locallyBlockedRetries:null});
  expect(r.tokens).toMatchObject({input:14,output:8});expect(r.timing.attemptLatencyMs.n).toBe(2);
  expect(r.recoveredMarks.pageLocalQuestion).toBe(2);expect(r.attemptDetails[0].validation).toEqual(validation);
  expect(r.pairing.units[0]).toMatchObject({schemeTextPresent:true,rubricCompleteness:"complete",anchorCounts:{bold:1,underline:1}});
  expect(r.grading.outcomes.map(g=>g.code)).toEqual(['E_GRADE_IMAGE']);expect(JSON.stringify(r)).not.toContain('PRIVATE');
  expect(()=>report({...m,runId:'absent'},'.')).toThrow('No durable evidence');
});
it('requires an explicit complete run-bound wire witness; permits transport-level retries',()=>{
  const e={pageKey:'s:03',attempt:1,kind:'vision-http'};
  expect(transportCounts('run',{runId:'run',complete:true,events:[e,e,{...e,attempt:2,kind:'local-block'}]})).toEqual({transmitted:2,locallyBlockedAttempts:1,locallyBlockedRetries:1});
  expect(()=>transportCounts('other',{runId:'run',complete:true,events:[]})).toThrow();
});
it.skipIf(!['legacy','candidate'].every(v=>existsSync(`tmp/pi-legacy-rehearsal/${v}.sqlite`)))('agrees across the actual pre/post-migration rehearsal snapshots',()=>{
  const results=['legacy','candidate'].map(v=>{
    const d=mkdtempSync(join(tmpdir(),'benchmark-migration-'));dirs.push(d);
    copyFileSync(`tmp/pi-legacy-rehearsal/${v}.sqlite`,join(d,'analysis-v5.sqlite'));
    return report({sessionDir:d,runId:'migration-run',startedAt:0,finishedAt:1},'.');
  });
  expect(results[0]).toEqual(results[1]);expect(results[0].coverage.committed).toBe(1);
  expect(results[0].grading.outcomes.map(g=>g.state).sort()).toEqual(['committed','uncertain']);
});
it.skipIf(!existsSync('tmp/p0-p1-evidence'))('reconciles original stop receipt without inventing a durable snapshot',()=>{
  expect(archiveReport('tmp/p0-p1-evidence')).toMatchObject({coverage:{expectedPages:42,committed:0,failed:2,unprocessed:40},calls:{loggedDispatches:6,loggedRetries:4,transmitted:0,locallyBlockedRetries:4},pairing:'unknown',gradableUnits:0,tokens:null,grading:'skipped'});
});
