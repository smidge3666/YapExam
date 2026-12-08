// Source-only v3 QA reference adapter. No provider, runtime, or profile access.
// Reviewers must inspect the original PDF and the exact extracted evidence;
// summaries in the reference files are NOT a transcription oracle.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

const files = ["putrajaya", "mrsm", "pahang", "selangor", "johor"];
const mark = x => Number.isSafeInteger(x) && x >= 0;
const sha = x => createHash("sha256").update(x).digest("hex");
const present = (o, keys) => { for (const k of keys) if (Object.hasOwn(o, k)) return o[k]; return null; };
const pagesOf = xs => [...new Set((xs ?? []).filter(x => Number.isInteger(x) && x > 0))].sort((a,b) => a-b);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const add = (m,k,v) => { const a=m.get(k)??[]; a.push(v); m.set(k,a); };
const norm = id => String(id??"").replace(/\s+/g,"").toLowerCase();
const base = id => norm(id).replace(/@\d+(?:\.\d+)?$/,"");
const occurrence = id => Number(norm(id).match(/@(\d+)(?:\.\d+)?$/)?.[1]) || null;
const roman = id => base(id).match(/^(\d+\([a-z]\))\(([ivx]+)\)$/);
const pageKey = (slot,n) => (slot==="question"?"q":"s")+":"+n;
const pageFrom = (key,slot) => {
  const m=String(key??"").match(/^([qs]):(\d+)$/);
  return m && m[1]===(slot==="question"?"q":"s") ? Number(m[2]) : null;
};
const tally = (items, key) => Object.fromEntries([...items.reduce((m,x)=>(m.set(key(x),(m.get(key(x))??0)+1),m),new Map())].sort());
function leafStatus(u) {
  const s=String(u.status??u.reviewStatus??"reviewed");
  if (/maximum_conflict/.test(s)) return "blocked";
  if (/drawing|reference_only|source_only/.test(s)) return "non_executable";
  if (/conflict|^review$/.test(s)) return "review";
  return "exact";
}
function leaf(u) {
  const q=present(u,["questionMax","questionPrintedMax","questionMaximum","printedQuestionMax"]);
  const s=present(u,["schemeMax","schemePrintedMax","schemePrintedMaximum","printedSchemeMax"]);
  return {id:norm(u.id),printedId:base(u.id),qPages:pagesOf(u.questionPages??u.qPages),sPages:pagesOf(u.schemePages??u.sPages),
    questionMax:q,schemeMax:s,expectedMax:mark(q)&&q===s?q:null,
    sourceStatus:mark(q)&&mark(s)&&q!==s?"blocked":leafStatus(u),
    sourceDetail:u.status??u.reviewStatus??u.sourceStatus??null,
    children:(u.children??[]).map(c=>({id:norm(c.id),questionMax:present(c,["questionPrintedMax","questionMax"]),schemeMax:present(c,["schemePrintedMax","schemeMax"])})),
    evidence:u.schemeEvidence??u.sourceEvidence??u.sourceSummary??u.summary??null};
}
function pageInventory(raw,slot) {
  const a=raw.pageInventory?.[slot]??raw.pageCoverage?.[slot]??raw.pageMap?.[slot]??raw[slot+"Pages"]??raw[slot+"PageIndex"];
  if (!Array.isArray(a)) throw Error("Missing source page inventory: "+slot);
  const rows=a.map((p,i)=>({page:typeof p==="string"?i+1:p.page, description:typeof p==="string"?p:p.description??p.role??p.kind??p.content??null}));
  if (!same(rows.map(p=>p.page),Array.from({length:rows.length},(_,i)=>i+1))) throw Error("Nonsequential source inventory: "+slot);
  return rows;
}
export function normalizeReference(slug, raw, referenceSha256=sha(JSON.stringify(raw))) {
  if (!files.includes(slug)) throw Error("Unknown source reference "+slug);
  const leaves=raw.units.map(leaf), byId=new Map(leaves.map(l=>[l.id,l]));
  if(byId.size!==leaves.length)throw Error("Duplicate reference IDs "+slug);
  const parents=(raw.parentUnitCases??[]).map(p=>({id:norm(p.id),qPages:pagesOf(p.questionPages),sPages:pagesOf(p.schemePages),expectedMax:p.effectiveMaximum,
    children:Object.entries(p.childAllocations).map(([label,maxMarks])=>({label:"("+label.replace(/[()]/g,"")+")",maxMarks}))}));
  const cases=[];
  function append(id,v,parent=null) {
    id=norm(id);const l=byId.get(id);
    if(!l&&!parent)throw Error("Unknown fixture target "+slug+":"+id);
    const k=v.kind??v.variant;
    const expectedAward=present(v,["expectedAward","expected"]);
    const expectedMax=present(v,["expectedMax","expectedMaximum"])??parent?.expectedMax??l?.expectedMax??null;
    let status="exact",reason=null;
    if(k==="maximum_block"||l?.sourceStatus==="blocked"){status="blocked";reason="source_maximum_conflict";}
    else if(v.executable===false||l?.sourceStatus==="non_executable"||k==="source_only"){status="non_executable";reason=v.reason??l?.sourceDetail??k;}
    else if(k==="review"||k==="ambiguous"||l?.sourceStatus==="review"||!mark(expectedAward)||!mark(expectedMax)||expectedAward>expectedMax||typeof v.answer!=="string"||!v.answer.trim()){
      status="review";reason=v.reason??v.note??l?.sourceDetail??"no_fixed_oracle";
    }
    const childAwards=v.childAwards?Object.fromEntries(Object.entries(v.childAwards).map(([k,n])=>["("+k.replace(/[()]/g,"")+")",n])):null;
    cases.push({caseId:slug+":"+id+":"+String(cases.length+1).padStart(3,"0"),referenceId:id,kind:k,answer:v.answer??null,expectedAward,expectedMax,status,reason,parent:!!parent,childAwards});
  }
  for(const u of raw.units)for(const v of u.variants??u.fixtures??[])append(u.id,v);
  for(const v of raw.fixtures??[])append(v.id,v);
  for(const v of raw.additionalVariants??[])append(v.unit,v);
  for(const p of raw.parentUnitCases??[])for(const v of p.variants)append(p.id,v,parents.find(x=>x.id===norm(p.id)));
  return {slug,paper:raw.paper,referenceSha256,sourceFiles:{question:raw.sourceQuestion??raw.questionFile??raw.question?.file??raw.sourceFiles?.question?.path,
      scheme:raw.sourceScheme??raw.schemeFile??raw.scheme?.file??raw.sourceFiles?.scheme?.path},
    questionPages:pageInventory(raw,"question"),schemePages:pageInventory(raw,"scheme"),leaves,parents,cases};
}
export async function loadCorpusReferences(directory) {
  const index=JSON.parse(await readFile(join(directory,"index.json"),"utf8"));
  const refs=new Map();
  for(const slug of files){
    const entry=index.records.find(r=>r.paper===slug);
    const bytes=await readFile(join(directory,slug+".json")); const digest=sha(bytes);
    if(!entry||entry.sha256!==digest)throw Error("Source reference hash mismatch: "+slug);
    const r=normalizeReference(slug,JSON.parse(bytes),digest);
    if(r.cases.length!==entry.expectationRecords||r.leaves.length!==entry.markedReferenceGroups||r.questionPages.length!==entry.questionPages||r.schemePages.length!==entry.schemePages)throw Error("Source index count mismatch: "+slug);
    refs.set(slug,r);
  }
  if([...refs.values()].reduce((n,r)=>n+r.cases.length,0)!==index.totals.expectationRecords)throw Error("Reference total mismatch");
  return refs;
}
export function resolveCorpusReference(refs,paperLabel){
  const slug=String(paperLabel??"").toLowerCase().split(/\s+/)[0];
  return refs.get(slug)??null;
}
function actualRecord(u) {
  const labels=u.questionScope?.children??u.marks?.children??[];
  const children=labels.map(c=>({label:norm(c.label),maxMarks:c.maxMarks??null})).sort((a,b)=>a.label.localeCompare(b.label));
  const rawQuestionPages=u.fragments?.map(f=>pageFrom(f.pageKey,"question"))??[];
  const qPages=pagesOf(rawQuestionPages),sPages=pagesOf(u.schemePages??u.rubric?.fragments?.map(f=>f.pageNumber));
  const m=u.marks??{};
  return {unitId:String(u.unitId),printedId:base(u.printedUnitId??u.unitId),runId:u.runId??null,qPages,sPages,
    children,questionClosed:u.questionClosed===true,scopeComplete:u.questionScope?.complete===true,requirement:u.questionScope?.requirement??null,
    scopeConflict:!!(u.childCollisions?.length||u.questionScope?.conflictingChildren?.length||u.questionScope?.conflictingParentMaxima?.length),
    questionMax:m.questionMaximum??null,schemeMax:m.schemeMaximum??null,max:m.maximum??null,markStatus:m.status??"unknown",
    schemeMaximumConflict:u.schemeMaximumConflict===true,completeness:u.rubric?.completeness??null,contractVersion:u.rubric?.contractVersion??null,
    questionText:u.questionText??"",schemeText:u.rubric?.schemeText??"",flags:[...(u.driftFlags??[])].sort(),manual:!!u.manualScheme,
    stimulusPages:pagesOf(u.stimulusSources?.map(f=>pageFrom(f.pageKey,"question"))),invalidQuestionPageKey:rawQuestionPages.some(x=>x===null),
    fragments:u.fragments??[],schemeFragments:u.rubric?.fragments??[]};
}
export function evidenceDigest(reference,unit) {
  return sha(JSON.stringify({referenceSha256:reference.referenceSha256,sourceFiles:reference.sourceFiles,actual:actualRecord(unit)}));
}
function reviewerVerdict(reference,a,digest,reviews) {
  const rows=reviews.filter(r=>r.unitId===a.unitId&&r.evidenceSha256===digest&&r.referenceSha256===reference.referenceSha256);
  if(rows.length!==1)return {question:"unreviewed",markdown:"unreviewed",reason:rows.length?"duplicate_review":"missing_or_stale_review"};
  const r=rows[0], verdicts=["exact","mismatch","unreadable","unreviewed"];
  if(typeof r.reviewer!=="string"||!r.reviewer.trim()||typeof r.sourceLocator!=="string"||!r.sourceLocator.trim()||
     !verdicts.includes(r.question)||!verdicts.includes(r.markdown)||typeof r.notes!=="string"||!r.notes.trim())
    return {question:"unreviewed",markdown:"unreviewed",reason:"invalid_review_record"};
  return {question:r.question,markdown:r.markdown,reviewer:r.reviewer,sourceLocator:r.sourceLocator,notes:r.notes};
}
const structuralFlags = new Set(["identity_collision","family_uncertain","section_uncertain","section_mismatch","question_only","scheme_only","mark_mismatch","rubric_undercoverage","group_unresolved","scheme_incomplete"]);
function directCheck(l,a){
  const qPage=same(l.qPages,a.qPages)&&!a.invalidQuestionPageKey,sPage=same(l.sPages,a.sPages);
  const qMax=mark(l.questionMax)?(a.questionMax===l.questionMax?"match":a.questionMax===null?"unverified":"mismatch"):"unverified";
  const sMax=mark(l.schemeMax)?(a.schemeMax===l.schemeMax?"match":"mismatch"):"unverified";
  return {qPage,sPage,qMax,sMax,effective:l.expectedMax===null?(a.markStatus==="conflict"&&a.max===null?"blocked":"unverified"):(a.markStatus==="resolved"&&a.max===l.expectedMax?"match":"mismatch")};
}
function pageCoverage(ref,pages) {
  const wanted=new Set(["question","scheme"].flatMap(s=>ref[s+"Pages"].map(p=>pageKey(s,p.page))));
  const observed=new Map();for(const p of pages){const slot=p.slot??(String(p.pageKey).startsWith("q:")?"question":String(p.pageKey).startsWith("s:")?"scheme":null);
    if(!["question","scheme"].includes(slot))continue;const n=p.pageNumber??pageFrom(p.pageKey,slot);if(Number.isInteger(n)&&n>0)add(observed,pageKey(slot,n),p);}
  const result=[...wanted].map(key=>{const a=observed.get(key)??[];return {key,status:a.length===0?"missing":a.length!==1?"ambiguous":a[0].status==="committed"?"committed":a[0].status==="failed"?"failed":"unverified"};});
  return {denominator:wanted.size,counts:tally(result,x=>x.status),pages:result,extra:[...observed.keys()].filter(k=>!wanted.has(k)).sort()};
}
// reviews: [{unitId,referenceSha256,evidenceSha256,reviewer,sourceLocator,
//            question:"exact"|"mismatch"|"unreadable"|"unreviewed",
//            markdown: same enum, notes: explicit fidelity judgment}]
// "exact" is a human assertion about the actual source + captured extraction,
// never a substring check against paraphrased audit notes.
export function compareReference(reference, actualUnits, {pages=[],reviews=[]}={}) {
  const actual=actualUnits.map(u=>{const a=actualRecord(u);const digest=evidenceDigest(reference,u);return {...a,digest,review:reviewerVerdict(reference,a,digest,reviews)};});
  const byUnit=new Map(), byPrinted=new Map();
  for(const a of actual){add(byUnit,a.unitId,a);add(byPrinted,a.printedId,a);}
  const siblings=new Map();
  for(const l of reference.leaves){const m=roman(l.id);if(m)add(siblings,m[1],l);}
  const mappings=[];
  for(const l of reference.leaves){
    const m=roman(l.id);const direct=(byPrinted.get(l.printedId)??[]).filter(a=>!occurrence(l.id)||same(a.qPages,l.qPages));
    const scoped=m?(byPrinted.get(m[1])??[]).filter(a=>a.children.some(c=>c.label==="("+m[2]+")")):[];
    const candidates=[...direct.map(a=>({a,scope:null})),...scoped.map(a=>({a,scope:"("+m[2]+")"}))];
    if(candidates.length!==1){mappings.push({referenceId:l.id,status:candidates.length?"ambiguous":"missing",sourceStatus:l.sourceStatus,candidates:candidates.map(c=>c.a.unitId)});continue;}
    const {a,scope}=candidates[0];
    if(byUnit.get(a.unitId).length!==1){mappings.push({referenceId:l.id,status:"ambiguous",sourceStatus:l.sourceStatus,candidates:[a.unitId]});continue;}
    let checks;
    if(scope){
      const group=siblings.get(m[1])??[];
      const expectedLabels=group.map(g=>"("+roman(g.id)[2]+")").sort();
      const labels=a.children.map(c=>c.label).sort();
      const c=a.children.filter(c=>c.label===scope);
      const qPages=pagesOf(group.flatMap(g=>g.qPages)),sPages=pagesOf(group.flatMap(g=>g.sPages));
      const qSum=group.every(g=>mark(g.questionMax))?group.reduce((n,g)=>n+g.questionMax,0):null;
      const sSum=group.every(g=>mark(g.schemeMax))?group.reduce((n,g)=>n+g.schemeMax,0):null;
      checks={qPage:same(qPages,a.qPages)&&!a.invalidQuestionPageKey,sPage:same(sPages,a.sPages),
        qMax:c.length===1&&c[0].maxMarks===l.questionMax?"match":"mismatch",
        sMax:"unverified", // v3 Markdown has no structured per-child scheme allocation
        effective:qSum!==null&&qSum===sSum&&a.markStatus==="resolved"&&a.max===qSum&&a.schemeMax===sSum?"match":"unverified",
        scopes:same(expectedLabels,labels)&&a.scopeComplete&&a.requirement==="required"&&!a.scopeConflict};
    }else checks=directCheck(l,a);
    // For grouped children, provenance belongs to the parent, not each
    // individual child. Preserve parent comparison but do not overstate
    // exact per-leaf page provenance across multi-page parents.
    if(scope){
      checks.qGroupPage=checks.qPage;checks.sGroupPage=checks.sPage;
      checks.qPage=checks.qPage&&a.qPages.length===1?true:checks.qPage?"unverified":false;
      checks.sPage=checks.sPage&&a.sPages.length===1?true:checks.sPage?"unverified":false;
    }
    const structural=(scope?checks.qGroupPage&&checks.sGroupPage:checks.qPage===true&&checks.sPage===true)&&checks.qMax==="match"&&checks.effective==="match"&&
      (scope?checks.scopes:checks.sMax==="match")&&a.questionClosed&&a.completeness==="complete"&&a.contractVersion===3&&!a.manual&&
      !a.schemeMaximumConflict&&!a.flags.some(f=>structuralFlags.has(f))&&!!a.questionText.trim()&&!!a.schemeText.trim()&&!a.scopeConflict&&
      (scope||a.children.length===0);
    const sourceBlocked=l.sourceStatus==="blocked";
    const status=sourceBlocked?"blocked":!structural?"review":l.sourceStatus==="review"?"review":scope?"scoped":"exact";
    mappings.push({referenceId:l.id,unitId:a.unitId,scope,status,sourceStatus:l.sourceStatus,checks,structural,
      evidenceSha256:a.digest,runId:a.runId,review:a.review,sourceBlockedConfirmed:sourceBlocked&&!scope&&checks.qPage===true&&checks.sPage===true&&checks.qMax==="match"&&checks.sMax==="match"&&a.markStatus==="conflict"&&a.max===null&&!a.manual});
  }
  // One runtime parent may represent multiple distinct scopes, never two direct printed occurrences.
  for(const a of actual){
    const ms=mappings.filter(m=>m.unitId===a.unitId);
    const keys=ms.map(m=>m.scope??"direct");
    if(new Set(keys).size!==keys.length||keys.includes("direct")&&keys.length>1){
      for(const m of ms){m.status="ambiguous";m.structural=false;m.reason="shared_actual_target_collision";}
    }
  }
  const extra=actual.filter(a=>!mappings.some(m=>m.unitId===a.unitId&&m.status!=="ambiguous")).map(a=>a.unitId);
  const extraScopes=actual.flatMap(a=>{
    if(!mappings.some(m=>m.unitId===a.unitId&&m.scope))return [];
    return a.children.filter(c=>!mappings.some(m=>m.unitId===a.unitId&&m.scope===c.label)).map(c=>({unitId:a.unitId,scope:c.label}));
  });
  const byRef=new Map(mappings.map(m=>[m.referenceId,m]));
  const cases=reference.cases.map(c=>{
    if(c.status!=="exact")return {...c,admission:c.status};
    let ms;
    if(c.parent){
      const p=reference.parents.find(p=>p.id===c.referenceId);
      ms=reference.leaves.filter(l=>roman(l.id)?.[1]===p.id).map(l=>byRef.get(l.id));
      if(ms.length!==p.children.length||ms.some(m=>!m?.scope||m.status!=="scoped")||new Set(ms.map(m=>m.unitId)).size!==1)
        return {...c,admission:"review",admissionReason:"parent_scope_unproven"};
      const a=actual.find(a=>a.unitId===ms[0].unitId);
      if(a.max!==p.expectedMax||a.schemeMax!==p.expectedMax||!same(a.qPages,p.qPages)||!same(a.sPages,p.sPages)||
        !same(a.children,[...p.children].sort((x,y)=>x.label.localeCompare(y.label))))
        return {...c,admission:"review",admissionReason:"parent_allocations_unproven"};
    }else{
      const m=byRef.get(c.referenceId);
      if(!m||m.status!=="exact")return {...c,admission:"review",admissionReason:m?.scope?"leaf_is_only_parent_scope":m?.status??"missing"};
      ms=[m];
    }
    const m=ms[0];
    if(ms.some(m=>m.review.question!=="exact"||m.review.markdown!=="exact"))
      return {...c,unitId:m.unitId,evidenceSha256:m.evidenceSha256,admission:"review",admissionReason:"source_fidelity_review_required"};
    return {...c,unitId:m.unitId,evidenceSha256:m.evidenceSha256,runId:actual.find(a=>a.unitId===m.unitId)?.runId,admission:"exact"};
  });
  const checks=["qPage","sPage","qMax","sMax","effective"];
  const metrics=Object.fromEntries(checks.map(k=>[k,{denominator:mappings.length,counts:tally(mappings,m=>m.checks?.[k]===true?"match":m.checks?.[k]===false?"mismatch":m.checks?.[k]??"unverified")}]));
  const distinctMapped=actual.filter(a=>mappings.some(m=>m.unitId===a.unitId));
  const reviewMetrics=Object.fromEntries(["question","markdown"].map(k=>[k,{denominator:distinctMapped.length,counts:tally(distinctMapped,a=>a.review[k])}]));
  const leafReviewMetrics=Object.fromEntries(["question","markdown"].map(k=>[k,{denominator:mappings.length,counts:tally(mappings,m=>m.status==="ambiguous"||m.status==="missing"?"unmapped":m.review?.[k]??"unreviewed")}]));
  return {paper:reference.slug,referenceSha256:reference.referenceSha256,
    pages:pageCoverage(reference,pages),mappings,extra,extraScopes,actualUnitCount:actual.length,
    leaves:{denominator:reference.leaves.length,counts:tally(mappings,m=>m.status),sourceCounts:tally(reference.leaves,l=>l.sourceStatus)},
    metrics,reviewMetrics,leafReviewMetrics,actualEvidence:actual.map(a=>({unitId:a.unitId,evidenceSha256:a.digest,review:a.review})),
    cases,caseCounts:{denominator:cases.length,source:tally(cases,c=>c.status),admission:tally(cases,c=>c.admission)}};
}
// receipts: one entry per independent case, including actual persisted answer
// and current GradeRow (same revision and run), not expected values copied into a report.
// A blocked receipt may record a host pre-dispatch denial; a provider call is
// never required to check it. Missing, invalid, stale, or duplicate receipts
// do not contribute to the scored denominator.
export function scoreReferenceGrades(comparison, receipts=[]) {
  const byCase=new Map();for(const r of receipts)add(byCase,r.caseId,r);
  const outcomes=comparison.cases.map(c=>{
    const rs=byCase.get(c.caseId)??[];
    if(!rs.length)return {caseId:c.caseId,outcome:"not_attempted",admission:c.admission};
    if(rs.length!==1)return {caseId:c.caseId,outcome:"invalid_receipt",admission:c.admission};
    const r=rs[0], row=r.row??null;
    if(c.admission==="blocked"){
      const m=comparison.mappings.find(m=>m.referenceId===c.referenceId);
      const bound=!!m?.unitId&&!!m.runId&&r.runId===m.runId&&r.unitId===m.unitId&&r.evidenceSha256===m.evidenceSha256&&r.savedAnswer===c.answer;
      return {caseId:c.caseId,admission:c.admission,outcome:bound&&m.sourceBlockedConfirmed&&r.dispatched===false&&r.code==="E_GRADE_MAXIMUM"&&row?.state!=="committed"?"blocked_confirmed":"blocked_unverified_or_violation"};
    }
    if(c.admission!=="exact")return {caseId:c.caseId,admission:c.admission,outcome:"not_eligible_receipt"};
    const valid=r.unitId===c.unitId&&r.runId===c.runId&&!!c.runId&&r.evidenceSha256===c.evidenceSha256&&r.savedAnswer===c.answer&&
      Number.isSafeInteger(r.revision)&&r.revision>0&&row?.revision===r.revision&&row?.unitId===c.unitId;
    if(!valid)return {caseId:c.caseId,admission:c.admission,outcome:"invalid_receipt"};
    if(row.state!=="committed")return {caseId:c.caseId,admission:c.admission,outcome:row.code==="E_GRADE_REVIEW"?"needs_review":row.state??"unknown"};
    const g=row.grade, award=g?.finalMarks, max=g?.effectiveMaximum;
    if(!mark(award)||!mark(max)||award>max||max!==c.expectedMax)return {caseId:c.caseId,admission:c.admission,outcome:"invalid_grade",award:award??null,max:max??null};
    const subtotals=(g.childSubtotals??[]).map(x=>[norm(x.label),x.marks]).sort();
    const childOk=!c.childAwards||subtotals.length===Object.keys(c.childAwards).length&&new Set(subtotals.map(x=>x[0])).size===subtotals.length&&same(Object.fromEntries(Object.entries(c.childAwards).sort()),Object.fromEntries(subtotals));
    return {caseId:c.caseId,admission:c.admission,outcome:award===c.expectedAward&&childOk?"correct":"incorrect",award,max,expected:c.expectedAward,childOk};
  });
  const eligible=outcomes.filter(o=>o.admission==="exact"), scored=eligible.filter(o=>["correct","incorrect"].includes(o.outcome));
  const blocked=outcomes.filter(o=>o.admission==="blocked");
  return {referenceDenominator:outcomes.length,eligibleDenominator:eligible.length,scoredDenominator:scored.length,
    exactAwards:scored.filter(o=>o.outcome==="correct").length,eligibleOutcomes:tally(eligible,o=>o.outcome),
    blockedDenominator:blocked.length,blockedOutcomes:tally(blocked,o=>o.outcome),allOutcomes:tally(outcomes,o=>o.outcome),
    unknownReceiptIds:[...byCase.keys()].filter(k=>!comparison.cases.some(c=>c.caseId===k)),outcomes};
}

