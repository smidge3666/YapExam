import { defaultMarksFor } from "@shared/mark-policy.js";
import { choiceKeySourceComplete, correctedPair, keyMatcher, objectiveScore, printedLabel } from "./choice-evidence.js";
import { PaperStructureDoc, paperStructureKey } from "./paper-structure-task.js";
import { createHash } from "node:crypto";
import type { Harness, Tx } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { Box, PageAnalysis, PaperSlot, StructureState } from "@shared/analysis.js";
import { availableChoices, correctnessOnly, isChoice, isDirectScheme, emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { PairingResult } from "@shared/pairing.js";
import type { ManifestDoc, PageDoc } from "./analysis-docs.js";
import type { AssembledStructure, ReviewRegion } from "./paper-structure-types.js";
import { activeScheme, isFinalAnalysis } from "./manual-scheme.js";
import { activeQuestionRepairs, printedId } from "./manual-question.js";
import { deriveAnalysis } from "./pairing.js";
import { pageKeyFor } from "./run-manifest.js";

/** A run's accepted projection and the admission/finalization state. The old
 * projection may remain here during a retry, but is never current answer
 * evidence until the new snapshot has been settled. */
export type StructureManifest = {
  state: StructureState;
  code: string | null;
  canRetry: boolean;
  inputDigest: string | null;
  promptHash: string | null;
  routeHash: string | null;
  pageCounts: Record<PaperSlot, number>;
  projection: AssembledStructure | null;
};

const anchors = (u: GradableUnit): string[] => {
  const duplicates = new Set(u.duplicateSources?.map(d => d.fragmentId));
  return [...new Set(u.fragments.flatMap(f => f.fragmentId && !duplicates.has(f.fragmentId) ? [f.fragmentId] : []))].sort();
};
const clickableIds = (u: GradableUnit) => u.fragments.flatMap(f => f.fragmentId ? [f.fragmentId] : []);
const drawable = (u: GradableUnit) => [...u.fragments,...u.answerSpaces??[]];
const equals = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id,i) => id === b[i]);
const unique = <T>(v: readonly T[]) => [...new Set(v)];
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const terminal = (m: ManifestDoc) => isFinalAnalysis(m) && (m.structure?.state === "ready" || m.structure?.state === "review");
function exactBox(a: Box,b:Box) { return a.every((n,i)=>n===b[i]); }
function intersects(a:Box,b:Box) {
  return Math.min(a[0]+a[2],b[0]+b[2])>Math.max(a[0],b[0]) &&
    Math.min(a[1]+a[3],b[1]+b[3])>Math.max(a[1],b[1]);
}
function contained(a:Box,b:Box) {
  const eps=1e-9;
  return a[0]>=b[0]-eps && a[1]>=b[1]-eps && a[0]+a[2]<=b[0]+b[2]+eps && a[1]+a[3]<=b[1]+b[3]+eps;
}

/** Keep answer addresses only where the canonical question partition is the
 * same. A new rubric, new stimulus or extra translated alias may change the
 * grade digest, not the answer address. A split/merge/additive task change
 * is NOT proof of the same answer, even when a model reuses the printed label.
 *
 * Preserve every prior conflicted address, including ones without an answer:
 * no answer-store enumeration or automatic migration is needed. Conflicting
 * new regions are review-only, not fresh answer targets.
 */
export function reconcileStructure(previous: AssembledStructure | null, next: AssembledStructure): AssembledStructure {
  const result=structuredClone(next);
  const prior=previous?.units??[];
  const previousIds=new Map(prior.map(u=>[u.unitId,u]));
  const nextIds=new Map(result.units.map(u=>[u.unitId,u]));
  const oldOwners=new Map<string,Set<string>>();
  const newOwners=new Map<string,Set<string>>();
  function owners(map:Map<string,Set<string>>,u:GradableUnit) {
    for(const id of clickableIds(u)) {
      if(!map.has(id))map.set(id,new Set());
      map.get(id)!.add(u.unitId);
    }
  }
  prior.forEach(u=>owners(oldOwners,u));
  result.units.forEach(u=>owners(newOwners,u));
  const oldToNew=new Map<string,Set<string>>();
  const newToOld=new Map<string,Set<string>>();
  for(const [id,old] of oldOwners)for(const oldId of old)for(const newId of newOwners.get(id)??[]){
    if(!oldToNew.has(oldId))oldToNew.set(oldId,new Set());
    if(!newToOld.has(newId))newToOld.set(newId,new Set());
    oldToNew.get(oldId)!.add(newId);newToOld.get(newId)!.add(oldId);
  }
  // Even when an earlier conflict dropped a proposed new unit, its review
  // regions retain the old candidate IDs. Carry those dependencies forward so
  // a second retry cannot quietly reintroduce the disputed fragment.
  for(const r of previous?.reviewRegions??[])for(const oldId of r.candidateUnitIds) {
    if(r.reason!=="identity_conflict")continue;
    if(!previousIds.has(oldId))continue;
    for(const newId of newOwners.get(r.fragmentId)??[]){
      if(!oldToNew.has(oldId))oldToNew.set(oldId,new Set());
      if(!newToOld.has(newId))newToOld.set(newId,new Set());
      oldToNew.get(oldId)!.add(newId);newToOld.get(newId)!.add(oldId);
    }
  }
  const remap=new Map<string,string>();
  const blockedNew=new Set<string>();
  const blockedOld=new Set<string>();
  const actualConflict=new Set<string>();
  for(const old of prior){
    const matches=[...oldToNew.get(old.unitId)??[]];
    const candidate=matches.length===1?nextIds.get(matches[0]!):undefined;
    const a=anchors(old),b=candidate?anchors(candidate):[];
    if(candidate && old.structureReview!=="identity_conflict" && a.length>0 && equals(a,b) && newToOld.get(candidate.unitId)?.size===1){
      remap.set(candidate.unitId,old.unitId);
    }else{
      blockedOld.add(old.unitId);matches.forEach(id=>blockedNew.add(id));
      if(matches.length || old.structureReview==="identity_conflict")actualConflict.add(old.unitId);
    }
  }
  // Propagate any ambiguous overlaps. Do not retain a remapped result if a
  // distinct old address also depends on one of its new regions.
  for(const id of blockedNew){
    remap.delete(id);
    for(const old of newToOld.get(id)??[]){blockedOld.add(old);actualConflict.add(old);}
  }
  const review=new Map(result.reviewRegions.map(r=>[r.fragmentId,r]));
  const addReview=(r:ReviewRegion,candidates:readonly string[])=>{
    const old=review.get(r.fragmentId);
    review.set(r.fragmentId,{...r,reason:r.reason,candidateUnitIds:unique([...(old?.candidateUnitIds??[]),...candidates])});
  };
  for(const u of result.units.filter(u=>blockedNew.has(u.unitId))){
    const candidates=[...newToOld.get(u.unitId)??[]];
    for(const f of drawable(u))if(f.fragmentId)addReview({fragmentId:f.fragmentId,slot:"question",pageKey:f.pageKey,box:[...f.box],reason:"identity_conflict",candidateUnitIds:[]},candidates);
    // Shared rubric sources still used by another independent unit are not
    // reclassified as exclusively unresolved. Their original evidence remains.
    for(const f of u.schemeRegions??[])if(f.fragmentId && !result.units.some(other=>
      !blockedNew.has(other.unitId)&&other.schemeRegions?.some(x=>x.fragmentId===f.fragmentId)))
      addReview({fragmentId:f.fragmentId,slot:"scheme",pageKey:f.pageKey??pageKeyFor("scheme",f.pageNumber),box:[...f.box],reason:"identity_conflict",candidateUnitIds:[]},candidates);
  }
  for(const old of prior.filter(u=>blockedOld.has(u.unitId))){
    for(const f of drawable(old))if(f.fragmentId)addReview({fragmentId:f.fragmentId,slot:"question",pageKey:f.pageKey,box:[...f.box],reason:actualConflict.has(old.unitId)?"identity_conflict":"source_unverified",candidateUnitIds:[]},[old.unitId]);
  }
  const admitted=result.units.filter(u=>!blockedNew.has(u.unitId)).map(u=>{
    const unitId=remap.get(u.unitId)??u.unitId;
    return {...u,unitId,structureRevision:next.inputDigest,
      ...(u.rubric?{rubric:{...u.rubric,unitId}}:{})};
  });
  // These read-only records retain the answer address and the previous text
  // for inspection. They intentionally have no ready mark or active rubric.
  const retained=prior.filter(u=>blockedOld.has(u.unitId)).map(u=>({
    ...u,structureReview:actualConflict.has(u.unitId)?"identity_conflict":"source_unverified",structureRevision:next.inputDigest,
    questionClosed:false,marks:undefined,rubric:undefined,schemeRegions:undefined,
    requiresVisualGrading:undefined,driftFlags:unique([...u.driftFlags,"identity_collision" as const]),
  }));
  // JSON-safe document payload: undefined cannot be persisted by the durable store.
  result.units=JSON.parse(JSON.stringify([...admitted,...retained])) as GradableUnit[];
  const present=new Set(result.units.map(u=>u.unitId));
  result.sourceToUnit=Object.fromEntries(Object.entries(result.sourceToUnit).filter(([,id])=>!blockedNew.has(id))
    .map(([f,id])=>[f,remap.get(id)??id]));
  result.groups=result.groups.map(g=>({...g,unitIds:g.unitIds.filter(id=>!blockedNew.has(id)).map(id=>remap.get(id)??id)}));
  result.reviewRegions=[...review.values()].map(r=>({...r,candidateUnitIds:unique(r.candidateUnitIds.map(id=>remap.get(id)??id).filter(id=>present.has(id)))}));
  if(blockedNew.size||blockedOld.size)result.pairing="suspicious";
  return result;
}

/** A repaired question keeps an explicitly selected existing identity; an
 * added question starts with no automatic rubric. Never pair by printed
 * label, numeric prefix, or a nearby box. */
function questionOverlay(base: GradableUnit|undefined, record: ReturnType<typeof activeQuestionRepairs>[string],
    manifest: ManifestDoc, inputDigest:string, all:readonly GradableUnit[], unresolvedPrintedMaximum = false):GradableUnit|undefined {
  const runId = manifest.runId!;
  const correction=record.correction;
  if(!correction)return base?{...base,questionRepairRevision:record.revision}:undefined;
  const {content,regions,stimulusRegions}=correction;
  // An omitted selection preserves verified original writing areas; an
  // explicit empty selection clears them. Manual regions have no model IDs.
  const answerSpaces=correction.answerSpaceRegions===undefined?structuredClone(base?.answerSpaces):
    correction.answerSpaceRegions.map(r=>({pageKey:pageKeyFor("question",r.pageNumber),pageNumber:r.pageNumber,box:[...r.box] as Box,
      requiresVisualGrading:base?.answerSpaces?.some(f=>f.pageKey===pageKeyFor("question",r.pageNumber)&&
        intersects(r.box,f.box)&&f.requiresVisualGrading===true)??false}));
  const correctionBoxes=[...regions.map(r=>({pageKey:pageKeyFor("question",r.pageNumber),box:r.box})),...answerSpaces??[]];
  // A correction may retain rubric linkage only if its explicit selected
  // original unit is still verified and the new crops cover all canonical
  // task regions, without borrowing an independent question's geometry.
  const canonical=base?.fragments.filter(f=>!base.duplicateSources?.some(d=>d.fragmentId===f.fragmentId))??[];
  const overlapsOther=all.some(u=>u.unitId!==correction.unitId && !u.structureReview &&
    drawable(u).some(f=>correctionBoxes.some(r=>r.pageKey===f.pageKey && intersects(r.box,f.box))));
  const coversCanonical=canonical.length>0 && canonical.every(f=>regions.some(r=>
    pageKeyFor("question",r.pageNumber)===f.pageKey && contained(f.box,r.box)));
  const retainsRubric=!!base && !base.structureReview && !!base.rubric && correction.originalUnitId===base.unitId &&
    content.printedUnitId===printedId(base) && coversCanonical && !overlapsOther;
  const unresolvedIdentity = base?.structureReview === "identity_conflict" && record.structureInputDigest !== inputDigest;
  const unit:GradableUnit={
    ...emptyUnit(correction.unitId),runId,printedUnitId:content.printedUnitId,questionText:content.questionText,
    // Fix keeps the current answer modality, but the crop does not re-verify
    // original choice sources or a comparison key.
    ...(base?.choice ? { choice: { options: [] } } : {}),
    questionClosed:correction.contextComplete,questionMarks:content.questionMarks,
    box:regions[0]?.box??null,fragments:regions.map(r=>({pageKey:pageKeyFor("question",r.pageNumber),box:[...r.box]})),
    manualQuestion:correction,questionRepairRevision:record.revision,
    ...(answerSpaces!==undefined?{answerSpaces}:{}),
    questionRequiresVisualGrading:correction.requiresVisualGrading||answerSpaces?.some(f=>f.requiresVisualGrading===true)===true,
    structureReview:overlapsOther||unresolvedIdentity?"identity_conflict":!correction.contextComplete?"manual_context_incomplete":"manual_scheme_required",
    ...(base?.parentGroupId!==undefined?{parentGroupId:base.parentGroupId}:{}),
  };
  // Preserve only explicit old stimulus associations; any new selection has
  // its own physical regions and the corrected Markdown is authoritative.
  if(!stimulusRegions.length && retainsRubric && base?.stimulusSources)
    unit.stimulusSources=structuredClone(base.stimulusSources);
  if (base?.maximumRequired || manifest.schemaSnapshot?.requireMaximumMarks) unit.maximumRequired = true;
  if(retainsRubric && correction.contextComplete){
    unit.rubric=structuredClone(base!.rubric!);
    if(base!.schemeRegions)unit.schemeRegions=structuredClone(base!.schemeRegions);
    if(base!.schemePages)unit.schemePages=[...base!.schemePages];
    if(base!.figureSources)unit.figureSources=structuredClone(base!.figureSources.filter(f=>f.slot==="scheme"||!stimulusRegions.length));
    // A changed question maximum must agree with the linked scheme. Manual
    // scheme confirmation can resolve conflicts, not a guessed automatic value.
    const q=content.questionMarks,s=unit.rubric.marks.schemeMaximum;
    const conflict=q!==null&&s!==null&&q!==s;
    const fallback = unresolvedPrintedMaximum ? null : defaultMarksFor(manifest.schemaSnapshot, !!base?.choice || manifest.paperType === "objective");
    const maximum=conflict?null:s??q??fallback;
    const status=conflict?"conflict":maximum===null?"unknown":"resolved";
    const marks={status,maximum,source:status!=="resolved"?"unknown":q!==null&&s!==null?"agreement":s!==null?"scheme":q!==null?"question":"schema",
      questionMaximum:q,schemeMaximum:s,childrenMaximum:null} as const;
    unit.rubric={...unit.rubric,marks};
    unit.marks={...marks,children:[],shared:false};
    unit.requiresVisualGrading=unit.questionRequiresVisualGrading||base!.requiresVisualGrading===true;
    if(status==="resolved" && unit.rubric.completeness==="complete")delete unit.structureReview;
    else if (base!.rubric?.completeness === "incomplete" || base!.marks?.status === "unknown") delete unit.structureReview;
    else unit.structureReview="manual_scheme_required";
  }
  return unit;
}

export type CommittedProjection = {
  units: GradableUnit[];
  pairing: PairingResult;
  parentTotalMarks: Record<string,number>;
  parentMaximumConflicts: ManifestDoc["parentMaximumConflicts"];
};
const emptyPairing=(manifest:ManifestDoc):PairingResult=>({
  status:"unknown",reasons:[],coverage:"none",missingPageKeys:[...manifest.pageKeys],
});

/** One pure read projection for session, grading and Practice. No provider or
 * scheduler calls, no writes (manual overlays are read from their own docs).
 * Legacy runs retain their historical derivation unchanged. */
export async function projectCommittedUnits(manifest:ManifestDoc,pages:readonly PageAnalysis[],harness:Harness,context:Context,tx?:Tx):Promise<CommittedProjection> {
  const runId=manifest.runId??"";
  if(manifest.extractionVersion!==4){
    const selected={question:manifest.pageKeys.filter(k=>k.startsWith("q:")),scheme:manifest.pageKeys.filter(k=>k.startsWith("s:"))};
    const derived=deriveAnalysis(runId,selected,pages,isFinalAnalysis(manifest)||manifest.status==="stopped",
      manifest.removedUnitIds,activeQuestionRepairs(manifest));
    return {...derived,units:await Promise.all(derived.units.map(u=>activeScheme(u,manifest,harness,context,tx)))};
  }
  const structure=manifest.structure,projection=structure?.projection;
  if(!runId||!terminal(manifest)||!projection||projection.version!==4||projection.inputDigest!==structure!.inputDigest)
    return {units:[],pairing:emptyPairing(manifest),parentTotalMarks:{},parentMaximumConflicts:{}};
  // The durable finalization transaction binds the complete page revision set.
  // Additionally verify each active automatic source against immutable v4
  // records so a stale/missing/corrupt source fails closed on every read.
  const pageMap=new Map(pages.filter(p=>p.runId===runId&&p.status==="committed").map(p=>[p.pageKey,p as PageDoc]));
  const checkSource=(ref:{pageKey:string;partIndex?:number;fragmentId?:string;box?:Box},slot:PaperSlot)=>{
    const page=pageMap.get(ref.pageKey);
    const f=ref.partIndex===undefined?undefined:page?.observation?.fragments[ref.partIndex];
    return !!page&&page.extractionVersion===4&&page.slot===slot&&!!f&&f.fragmentId===ref.fragmentId&&(!ref.box||exactBox(ref.box,f.box));
  };
  const checkAnswerSpace=(ref:NonNullable<GradableUnit["answerSpaces"]>[number])=>{
    const page=pageMap.get(ref.pageKey);
    const f=ref.partIndex===undefined?undefined:page?.observation?.fragments[ref.partIndex];
    return checkSource(ref,"question")&&!!f&&f.kind==="answer_space"&&ref.pageNumber===page?.pageNumber&&
      ref.requiresVisualGrading===f.requiresVisualGrading;
  };
  const removed=new Set(manifest.removedUnitIds??[]);
  // Durable transaction documents are mutable proxies, not structured-cloneable.
  // Detach the JSON-safe projection before editing or returning units.
  const automatic=projection.units.filter(u=>!removed.has(u.unitId)).map(u=>JSON.parse(JSON.stringify(u)) as GradableUnit);
  const objective = manifest.paperType === "objective";
  // Older projections discarded the key for a struck-out answer even when the
  // Formatter correctly identified its replacement. Recover only that original
  // proposal for the exact run, digest and question, then recheck it below.
  const corrections = objective ? automatic.filter(u => u.choice?.options.length && !u.choice.key &&
    !u.structureReview && u.rubric?.schemeText.split(/\r?\n/).some(line =>
      correctedPair(line)?.[1] === printedLabel(u.printedUnitId ?? ""))) : [];
  const legacyScores = automatic.some(unit => unit.marks?.source === "practice");
  const observed = corrections.length || legacyScores ? [...pageMap.values()].flatMap(p => p.observation?.fragments ?? []) : [];
  const byId = new Map(observed.map(f => [f.fragmentId, f]));
  if (corrections.length) {
    const seed = { runId, inputDigest: projection.inputDigest };
    const key = paperStructureKey(seed);
    const record = tx ? await tx.doc(PaperStructureDoc, key, seed) : await harness.snapshot(PaperStructureDoc, key, context);
    const proposal = record?.verified?.proposal;
    if (record?.runId === runId && record.inputDigest === seed.inputDigest && proposal?.inputDigest === seed.inputDigest) {
      for (const u of corrections) {
        const label = printedLabel(u.printedUnitId ?? "");
        if (!/^\d+$/.test(label)) continue;
        const match = proposal.units.find(p => printedLabel(p.label) === label && equals([...p.question].sort(), anchors(u)));
        const candidate = match?.choice?.key;
        if (!match || !candidate || !match.scheme.includes(candidate.source)) continue;
        const row = byId.get(candidate.source)?.markdown.split(/\r?\n/).some(line => {
          const pair = correctedPair(line);
          return pair?.[1] === label && pair[2] === candidate.id;
        });
        if (row && u.fragments.some(ref => {
          const f = byId.get(ref.fragmentId ?? "");
          return f && printedLabel(f.printedLabel || f.markdown.trim().split(/\s+/, 1)[0]!) === label;
        })) u.choice!.key = { id: candidate.id, source: candidate.source };
      }
    }
  }
  const matchesKey = automatic.some(u => u.choice?.key) && keyMatcher(
    projection.units.map(u => u.printedUnitId ?? ""),
    [...pageMap.values()].flatMap(p => p.slot === "scheme" ? p.observation?.fragments ?? [] : []), objective);
  const records=activeQuestionRepairs(manifest);
  const units:GradableUnit[]=[];
  const unresolvedMaxima = new Set<string>();
  for(const base of automatic){
    if (base.choice?.key) {
      const { key, options } = base.choice;
      const ids = new Set([...base.fragments, ...base.stimulusSources ?? []].map(f => f.fragmentId));
      if (!options.some(o => o.id === key.id) || !matchesKey || !matchesKey(base.printedUnitId ?? "", key) ||
          !base.schemeRegions?.some(r => r.fragmentId === key.source) ||
          !options.every(o => o.sources.every(id => ids.has(id)))) base.choice = { options };
    }
    if (base.marks?.source === "practice") {
      const refs = [...base.fragments, ...base.stimulusSources ?? [], ...base.answerSpaces ?? [], ...base.schemeRegions ?? []];
      objectiveScore(base, refs.some(r => byId.get(r.fragmentId ?? "")?.marks !== null));
    }
    const original=base;
    const invalidAnswerSpace=base.answerSpaces?.some(f=>!checkAnswerSpace(f))===true;
    if(!base.structureReview && (base.runId!==runId||!base.fragments.length||
      !base.fragments.every(f=>checkSource(f,"question"))||
      !base.stimulusSources?.every(f=>checkSource(f,"question"))&&!!base.stimulusSources?.length||
      invalidAnswerSpace||
      !base.figureSources?.every(f=>checkSource(f,f.slot))&&!!base.figureSources?.length||
      !base.rubric||base.rubric.contractVersion!==4||base.rubric.fragments.length!==base.schemeRegions?.length||
      !base.rubric.fragments.every((f,i)=>{
        const r=base.schemeRegions![i]!;
        return r.fragmentId===f.fragmentId&&r.pageNumber===f.pageNumber&&checkSource({...f,box:r.box},"scheme");
      }))){
      base.structureReview="stale_source";
      delete base.rubric;delete base.marks;delete base.schemeRegions;
    }
    if(invalidAnswerSpace)delete base.answerSpaces;
    // Older projections marked every MCQ sharing an answer-key table incomplete
    // when another row was [UNREADABLE]. Re-evaluate verified choice keys here.
    if (!base.structureReview && base.choice?.key && base.rubric?.completeness === "incomplete" &&
        base.rubric.schemeText.trim() && base.rubric.fragments.length > 0 &&
        base.rubric.fragments.every(f => {
          const source = pageMap.get(f.pageKey)?.observation?.fragments[f.partIndex!];
          return !!source && (!/\[unreadable\]/i.test(source.markdown) ||
            (source.fragmentId === base.choice!.key!.source &&
              choiceKeySourceComplete(source.markdown, base.printedUnitId ?? "", objective)));
        })) {
      base.rubric.completeness = "complete";
    }
    if (base.marks?.status === "unknown" &&
        [...base.fragments, ...base.stimulusSources ?? [], ...base.answerSpaces ?? [], ...base.schemeRegions ?? []]
          .some(ref => {
            const observed = pageMap.get(ref.pageKey ?? "")?.observation?.fragments[ref.partIndex ?? -1];
            return observed?.fragmentId === ref.fragmentId && observed?.marks != null;
          })) {
      unresolvedMaxima.add(base.unitId);
      base.maximumRequired = true;
    }
    const record=records[base.unitId];
    const effective=record?questionOverlay(base,record,manifest,projection.inputDigest,automatic,unresolvedMaxima.has(base.unitId)):original;
    if(effective)units.push(effective);
  }
  for(const [unitId,record] of Object.entries(records)){
    if(removed.has(unitId)||automatic.some(u=>u.unitId===unitId)||!record.correction)continue;
    const effective=questionOverlay(undefined,record,manifest,projection.inputDigest,automatic);
    if(effective)units.push(effective);
  }
  // A manual addition/fix must not double-own another manual question area.
  for(let i=0;i<units.length;i++)for(let j=i+1;j<units.length;j++){
    const a=units[i]!,b=units[j]!;
    if(!a.manualQuestion&&!b.manualQuestion)continue;
    // A pre-existing repair that conflicts with newly extracted evidence
    // cannot silently lose authority to a newly created answer address.
    // Block both, unless the old address was only an already retained
    // automatic review placeholder (never a live answer target).
    if(a.structureReview&&!a.manualQuestion||b.structureReview&&!b.manualQuestion)continue;
    if(drawable(a).some(f=>drawable(b).some(g=>g.pageKey===f.pageKey&&intersects(g.box,f.box)))){
      if(a.manualQuestion&&b.manualQuestion){a.structureReview="identity_conflict";b.structureReview="identity_conflict";}
      else {
        const manual=a.manualQuestion?a:b,automaticUnit=a.manualQuestion?b:a;
        manual.structureReview="identity_conflict";
        const binding=records[manual.unitId]?.structureInputDigest;
        if(binding!==projection.inputDigest)automaticUnit.structureReview="identity_conflict";
      }
    }
  }
  const active=await Promise.all(units.map(async unit=>{
    const value=await activeScheme(unit,manifest,harness,context,tx,unresolvedMaxima.has(unit.unitId));
    // Bind all effective evidence, including manual overlays, in the existing
    // grading input digest. A reused answer ID never implies a reused grade.
    if (manifest.paperType === "objective" && !value.choice) value.choice = { options: [] };
    if (value.choice && (value.manualScheme || value.manualQuestion || value.structureReview))
      value.choice = { options: value.manualQuestion ? [] : value.choice.options };
    const manual = value.manualScheme;
    if (manual?.entry === "choice" && value.choice && isDirectScheme(value)) {
      const id = manual.content.schemeText;
      if (isChoice(id) && availableChoices(value.choice).includes(id)) {
        const choice = { options: value.choice.options, key: { id, source: manual.revision } };
        if (value.structureReview === "manual_scheme_required" && value.manualQuestion?.contextComplete &&
            correctnessOnly({ ...value, choice })) delete value.structureReview;
        if (!value.structureReview) value.choice = choice;
      }
    }
    // Any scheme-only edit leaves the learner's choice intact, including a
    // selection saved after a crop. Writes and grades still bind the full revision.
    if (manual && value.choice) {
      const original = unit.manualQuestion ? { options: [] } : unit.choice ?? { options: [] };
      value.choiceAnswerRevision = digest([projection.inputDigest, value.unitId, original,
        unit.questionRepairRevision ?? null, null, unit.structureReview ?? null]);
    }
    return {...value,structureRevision:digest([projection.inputDigest,value.unitId,...(value.choice ? [value.choice] : []),value.questionRepairRevision??null,
      value.manualScheme?.revision??null,value.structureReview??null])};
  }));
  const missing=manifest.pageKeys.filter(k=>!pageMap.has(k));
  const reviewRegions = projectReviewRegions(manifest, active);
  const reasons: PairingResult["reasons"] = [];
  if (projection.pairing !== "unknown" && active.length) {
    if (reviewRegions.length || active.some(u => u.structureReview)) reasons.push("group_unresolved");
    if (active.some(u => !u.structureReview && !u.schemeRegions?.length && !u.manualScheme)) reasons.push("question_only");
    if (active.some(u => !u.structureReview && (u.schemeRegions?.length || u.manualScheme) &&
        (u.rubric?.completeness !== "complete" || (u.choice && !u.choice.key)))) reasons.push("scheme_incomplete");
  }
  const pairing:PairingResult={
    status: projection.pairing === "unknown" || !active.length ? "unknown" : reasons.length ? "suspicious" : "paired",
    reasons,
    coverage:pageMap.size===0?"none":missing.length?"partial":"complete",missingPageKeys:missing,
  };
  // Hierarchical choice caps are metadata only and must not enter the v3
  // parent-sum/child grading logic.
  return {units:active,pairing,parentTotalMarks:{},parentMaximumConflicts:{}};
}

/** A verified explicit manual replacement may hide a covered review region,
 * but it does not mutate or erase its raw observation/disposition. Only
 * completed, unambiguous repairs count; partial overlap does not. */
export function projectReviewRegions(manifest:ManifestDoc,units:readonly GradableUnit[]):ReviewRegion[]{
  if(!terminal(manifest))return [];
  const ready=units.filter(u=>!u.structureReview && (u.marks?.status==="resolved" || correctnessOnly(u)));
  const review=new Map((manifest.structure?.projection?.reviewRegions??[]).map(r=>[r.fragmentId,structuredClone(r)]));
  // Effective manual conflicts can add blocked automatic source regions
  // without modifying the immutable automatic proposal.
  for(const u of units.filter(u=>u.structureReview))for(const f of drawable(u)){
    if(!f.fragmentId)continue;
    const existing=review.get(f.fragmentId);
    const candidates=unique([...(existing?.candidateUnitIds??[]),u.unitId]);
    review.set(f.fragmentId,{fragmentId:f.fragmentId,slot:"question",pageKey:f.pageKey,box:[...f.box],
      reason:u.structureReview!,candidateUnitIds:candidates});
  }
  return [...review.values()].filter(r=>!ready.some(u=>{
    // A disputed old address can only be resolved by an explicit correction
    // to that address (not by covering it with an unrelated new question).
    if(r.candidateUnitIds.length && !r.candidateUnitIds.includes(u.unitId))return false;
    const pieces=r.slot==="question"?u.manualQuestion&&[...u.manualQuestion.regions,...u.manualQuestion.answerSpaceRegions??[]]:u.manualScheme?.regions;
    return !!pieces?.some(piece=>pageKeyFor(r.slot,piece.pageNumber)===r.pageKey&&contained(r.box,piece.box));
  })).map(r=>structuredClone(r));
}
