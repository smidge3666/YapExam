import { expect, it } from "vitest";
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { report } from "./benchmark-metrics.mjs";
import { archiveReport } from "./benchmark-transport.mjs";
import { trackTempDirSync } from "../src/app/main/test-support/temp-dirs.js";
import { loadCorpusReferences, resolveCorpusReference, compareReference, scoreReferenceGrades } from "./qa-corpus-reference.mjs";
import { fileURLToPath } from "node:url";

const dir=fileURLToPath(new URL("../tmp/schema-qa/v3-campaign/continuation/ground-truth/",import.meta.url));

it('agrees across the actual pre/post-migration rehearsal snapshots',()=>{
  const results=['legacy','candidate'].map(v=>{
    const d=trackTempDirSync('benchmark-migration-');
    copyFileSync(`tmp/pi-legacy-rehearsal/${v}.sqlite`,join(d,'analysis-v5.sqlite'));
    return report({sessionDir:d,runId:'migration-run',startedAt:0,finishedAt:1},'.');
  });
  expect(results[0]).toEqual(results[1]);expect(results[0].coverage.committed).toBe(1);
  expect(results[0].grading.outcomes.map(g=>g.state).sort()).toEqual(['committed','uncertain']);
});
it('reconciles original stop receipt without inventing a durable snapshot',()=>{
  expect(archiveReport('tmp/p0-p1-evidence')).toMatchObject({coverage:{expectedPages:42,committed:0,failed:2,unprocessed:40},calls:{loggedDispatches:6,loggedRetries:4,transmitted:0,locallyBlockedRetries:4},pairing:'unknown',gradableUnits:0,tokens:null,grading:'skipped'});
});

it("all five indexed source digests and exact denominators, empty extraction does not pass",async()=>{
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
