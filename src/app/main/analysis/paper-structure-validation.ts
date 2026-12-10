import type { MaximumResolution } from "@shared/analysis.js";
import type {
  Alias, Allocation, Disposition, SourceFragment, StructureError, StructureGroup,
  StructureKey, StructureOutput, StructureSnapshot, StructureUnit, StructureVerification, VerifiedStructure,
} from "./paper-structure-types.js";

const MAX_REPLY_BYTES = 2 * 1024 * 1024;
const MAX_ERRORS = 256;
const MAX_ROWS = 16384;
const KEY = /^(?!__proto__$|constructor$|prototype$)[A-Za-z0-9_.:-]{1,64}$/;
const ALIAS = /^[QS][1-9]\d{0,7}\.[1-9]\d{0,5}$/;
type Obj = Record<string, unknown>;

class ShapeFault extends Error {
  constructor(readonly path: string) { super("structure shape"); }
}
function demand(condition: unknown, path: string): asserts condition {
  if (!condition) throw new ShapeFault(path);
}
function fields(value: unknown, path: string, expected: readonly string[]): Obj {
  demand(value !== null && typeof value === "object" && !Array.isArray(value), path);
  const o = value as Obj;
  demand(Object.keys(o).length === expected.length && expected.every(k => Object.hasOwn(o,k)), path);
  return o;
}
function str(value: unknown, path: string, max: number): string {
  demand(typeof value === "string" && !!value.trim() && Buffer.byteLength(value,"utf8") <= max, path);
  return value;
}
function key(value: unknown, path: string): StructureKey {
  const s = str(value,path,64); demand(KEY.test(s),path); return s;
}
function alias(value: unknown, path: string): Alias {
  const s = str(value,path,32); demand(ALIAS.test(s),path); return s;
}
function choice<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  demand(typeof value === "string" && allowed.includes(value as T),path);
  return value as T;
}
function bool(value: unknown,path: string): boolean {
  demand(typeof value === "boolean",path); return value;
}
function array<T>(value: unknown,path: string,parse: (v: unknown,p:string)=>T): T[] {
  demand(Array.isArray(value) && value.length <= MAX_ROWS,path);
  return value.map((v,i)=>parse(v,path+"["+i+"]"));
}
function allocation(value: unknown,path:string): Allocation {
  const a = fields(value,path,["maximum","basis","sources"]);
  const basis = choice(a.basis,path+".basis",["printed_total","required_sum","unknown"]);
  const maximum = a.maximum;
  demand(maximum === null || typeof maximum === "number" && Number.isFinite(maximum) &&
    maximum >= 0 && maximum <= Number.MAX_SAFE_INTEGER,path+".maximum");
  demand((basis === "unknown") === (maximum === null),path+".basis");
  const sources=array(a.sources,path+".sources",alias);
  demand(basis!=="unknown"||sources.length===0,path+".sources");
  return {maximum,basis,sources};
}
function node(value: unknown,path:string,extra: string[]) {
  const n = fields(value,path,["key","displayLabel","parent","allocation",...extra]);
  return {raw:n,key:key(n.key,path+".key"),displayLabel:str(n.displayLabel,path+".displayLabel",512),
    parent:n.parent === null ? null : key(n.parent,path+".parent"),allocation:allocation(n.allocation,path+".allocation")};
}
function unit(value:unknown,path:string):StructureUnit {
  const {raw,...n}=node(value,path,["complete","uncertain"]);
  return {...n,complete:bool(raw.complete,path+".complete"),uncertain:bool(raw.uncertain,path+".uncertain")};
}
function group(value:unknown,path:string):StructureGroup {
  const {raw,...n}=node(value,path,["requirement","instructionRefs"]);
  return {...n,requirement:choice(raw.requirement,path+".requirement",["all","choice","unknown"]),
    instructionRefs:array(raw.instructionRefs,path+".instructionRefs",alias)};
}
function disposition(value:unknown,path:string):Disposition {
  demand(value !== null && typeof value === "object" && !Array.isArray(value),path);
  const raw=value as Obj;
  const id=alias(raw.id,path+".id");
  switch(raw.kind) {
    case "task": case "rubric": case "answer_space":
      fields(raw,path,["id","kind","unit"]); return {id,kind:raw.kind,unit:key(raw.unit,path+".unit")};
    case "stimulus":
      fields(raw,path,["id","kind","units"]); return {id,kind:raw.kind,units:array(raw.units,path+".units",key)};
    case "shared_rubric":
      if(Object.hasOwn(raw,"units")) {
        fields(raw,path,["id","kind","units"]); return {id,kind:raw.kind,units:array(raw.units,path+".units",key)};
      }
      fields(raw,path,["id","kind","group"]); return {id,kind:raw.kind,group:key(raw.group,path+".group")};
    case "duplicate":
      fields(raw,path,["id","kind","of","reason"]);
      return {id,kind:raw.kind,of:alias(raw.of,path+".of"),reason:choice(raw.reason,path+".reason",["bilingual_alias","redundant_copy"])};
    case "non_task":
      fields(raw,path,["id","kind","reason"]);
      return {id,kind:raw.kind,reason:choice(raw.reason,path+".reason",["instruction","reference","rough_work","furniture","other"])};
    case "unresolved":
      fields(raw,path,["id","kind","candidates","reason"]);
      return {id,kind:raw.kind,candidates:array(raw.candidates,path+".candidates",key),reason:str(raw.reason,path+".reason",512)};
    default: throw new ShapeFault(path+".kind");
  }
}
function parse(text:string):StructureOutput {
  demand(Buffer.byteLength(text,"utf8") <= MAX_REPLY_BYTES,"$");
  const p=fields(JSON.parse(text),"$",["version","inputDigest","units","groups","dispositions"]);
  demand(p.version===4,"version");
  demand(typeof p.inputDigest === "string" && /^[a-f0-9]{64}$/.test(p.inputDigest),"inputDigest");
  return {version:4,inputDigest:p.inputDigest,units:array(p.units,"units",unit),groups:array(p.groups,"groups",group),
    dispositions:array(p.dispositions,"dispositions",disposition)};
}
const unique = <T>(values: readonly T[]) => new Set(values).size === values.length;
const equalSet = <T>(a: readonly T[],b:readonly T[]) => a.length===b.length && unique(a) && a.every(v=>b.includes(v));
const sameAmount=(a:number,b:number)=>a===b;
/** Compare decimal evidence exactly, including fractional marks, without a
 * tolerance that could silently turn a different printed maximum into agreement. */
function decimalParts(n:number):{coefficient:bigint;scale:number}{
  const [mantissa,exponent="0"]=String(n).split("e");
  const [whole,fraction=""]=mantissa!.split(".");
  return {coefficient:BigInt(whole!+fraction),scale:fraction.length-Number(exponent)};
}
function sumAmounts(amounts:readonly number[]):number|null{
  const parts=amounts.map(decimalParts),scale=Math.max(0,...parts.map(p=>p.scale));
  const exact=parts.reduce((n,p)=>n+p.coefficient*10n**BigInt(scale-p.scale),0n);
  const value=Number(String(exact)+"e-"+scale);
  if(!Number.isFinite(value)||value>Number.MAX_SAFE_INTEGER)return null;
  const result=decimalParts(value),common=Math.max(scale,result.scale);
  return result.coefficient*10n**BigInt(common-result.scale)===exact*10n**BigInt(common-scale)?value:null;
}
const normal=(s:string)=>s.normalize("NFC").replace(/\s+/gu," ").trim();
const labelForm=(s:string)=>s.normalize("NFC").replace(/\s+/gu,"");
const overlap=(a:SourceFragment,b:SourceFragment)=>{
  if(a.pageKey!==b.pageKey)return false;
  const [x,y,w,h]=a.observation.box,[X,Y,W,H]=b.observation.box;
  return Math.min(x+w,X+W)-Math.max(x,X)>1e-7 && Math.min(y+h,Y+H)-Math.max(y,Y)>1e-7;
};

/** Mark evidence, not a question-label parser. A multiamount block is not
 * additive. Recognise only unambiguous printed total cues and simple badges;
 * unsupported notation stays unresolved, never guessed from a rubric tick. */
type MarkEvidence={kind:"none"|"ticks"|"ambiguous"}|{kind:"local"|"total";amount:number};
const totalCue=/(?:^|[^\p{L}\p{N}])(?:max(?:imum)?|total|jumlah|maks(?:imum)?|合計|总分|總分)\s*[:=]?\s*[\[(]?\s*(\d+(?:\.\d+)?)(?![\d.])/giu;
const totalWord=/(?:^|[^\p{L}\p{N}])(?:max(?:imum)?|total|jumlah|maks(?:imum)?|合計|总分|總分)(?=$|[^\p{L}])/iu;
const alternative=/(?:\b(?:or|atau|either|any|alternative)\b|mana-mana|\/|[<>≤≥])/iu;
const codedTicks=/^(?:[\p{L}]+\d+(?:\.\d+)?|[✓✔])(?:[\s,;]+(?:[\p{L}]+\d+(?:\.\d+)?|[✓✔]))*$/u;
const pointTicks=/^(?:[\[(]\s*1\s*[\])])(?:\s+[\[(]\s*1\s*[\])])+$/u;
function markEvidence(f:SourceFragment):MarkEvidence {
  const m=f.observation.marks;
  if(!m)return {kind:"none"};
  const text=normal(m.text);
  if(/\[UNREADABLE\]|\?/iu.test(text) || alternative.test(text))return {kind:"ambiguous"};
  // Literal letter-number point codes or checkmarks are evidence of ticks,
  // never a maximum. Their numeric suffix may or may not be listed by Vision.
  if(f.slot==="scheme" && !totalWord.test(text) && codedTicks.test(text)){
    const codes=[...text.matchAll(/\d+(?:\.\d+)?/gu)].map(m=>Number(m[0]));
    if(!m.amounts.length||m.amounts.length===codes.length&&m.amounts.every((n,i)=>n===codes[i]))
      return {kind:"ticks"};
    return {kind:"ambiguous"};
  }
  if(!m.amounts.length)return {kind:"ambiguous"};
  const numbers=[...text.matchAll(/(?<![\p{L}\p{N}])\d+(?:\.\d+)?(?![\d.])/gu)].map(x=>Number(x[0]));
  const available=[...numbers];
  for(const amount of m.amounts) {
    const i=available.findIndex(n=>sameAmount(n,amount));
    if(i<0)return {kind:"ambiguous"};
    available.splice(i,1);
  }
  if(available.length)return {kind:"ambiguous"};
  const totals=[...text.matchAll(totalCue)].map(x=>Number(x[1]));
  if(totals.length) {
    if(totals.every(n=>sameAmount(n,totals[0]!)) && m.amounts.some(n=>sameAmount(n,totals[0]!)))
      return {kind:"total",amount:totals[0]!};
    return {kind:"ambiguous"};
  }
  if(totalWord.test(text))return {kind:"ambiguous"};
  // One printed badge, not a point-code row or an arithmetic expression.
  if(m.amounts.length===1 && numbers.length===1 &&
      /^\s*[\[(]?\s*\d+(?:\.\d+)?\s*(?:[\p{L}]+)?\s*[\])]?\s*$/u.test(text))
    return {kind:"local",amount:m.amounts[0]!};
  return m.amounts.length>1 || /^\s*(?:[\p{L}]+\d+|[✓✔])\b/u.test(text) ? {kind:"ticks"} : {kind:"ambiguous"};
}
type LaneProof={kind:"absent"|"unknown"|"conflict";sources:Alias[]}|{kind:"total"|"sum";amount:number;sources:Alias[]};
const known=(p:LaneProof):p is Extract<LaneProof,{amount:number}>=>p.kind==="total"||p.kind==="sum";
function laneProof(fs:SourceFragment[],slot:"question"|"scheme"):LaneProof {
  const evidence=fs.map(f=>({f,e:markEvidence(f)})).filter(x=>x.e.kind!=="none");
  if(!evidence.length)return {kind:"absent",sources:[]};
  const credible=evidence.flatMap(({f,e})=>e.kind==="local"||e.kind==="total"?[{f,e}]:[]);
  if(evidence.some(x=>x.e.kind==="ambiguous") || slot==="question"&&evidence.some(x=>x.e.kind==="ticks"))
    return {kind:"conflict",sources:evidence.map(x=>x.f.alias)};
  if(!credible.length)return {kind:"unknown",sources:evidence.map(x=>x.f.alias)};
  // An explicit total can coexist with unallocated rubric ticks; a bare badge
  // among unrelated point rows is not itself established as the total.
  if(evidence.length!==credible.length && credible.some(x=>x.e.kind!=="total"))
    return {kind:"unknown",sources:evidence.map(x=>x.f.alias)};
  const first=credible[0]!;
  if(credible.length===1)return {kind:"total",amount:first.e.amount,sources:[first.f.alias]};
  const labels=credible.map(x=>x.f.observation.printedLabel===null?null:labelForm(x.f.observation.printedLabel));
  // Reprinted explicit same-scope totals corroborate, they never add.
  if(credible.every(x=>x.e.kind==="total"&&sameAmount(x.e.amount,first.e.amount)) &&
      labels.every(l=>l===labels[0]))
    return {kind:"total",amount:first.e.amount,sources:credible.map(x=>x.f.alias)};
  if(labels.every(l=>l!==null) && unique(labels) &&
    // Literal nested labels do not establish independent additive maxima.
    labels.every(l=>labels.every(other=>l===other||!other!.startsWith(l!)||! /^[([{.:-]/u.test(other!.slice(l!.length)))) &&
    credible.every((x,i)=>credible.slice(i+1).every(y=>!overlap(x.f,y.f))) &&
    // Clean local/total rubric badges can corroborate a sum across distinct entries.
    (slot==="question" ? credible.every(x=>x.e.kind==="local") : evidence.length===credible.length)) {
    const amount=sumAmounts(credible.map(x=>x.e.amount));
    if(amount!==null)
      return {kind:"sum",amount,sources:credible.map(x=>x.f.alias)};
  }
  return {kind:"conflict",sources:credible.map(x=>x.f.alias)};
}

export function quarantineStructure(snapshot:StructureSnapshot,reason:string):VerifiedStructure {
  return {proposal:{version:4,inputDigest:snapshot.input.inputDigest,units:[],groups:[],
    dispositions:[...snapshot.sources.values()].map(f=>({id:f.observation.fragmentId,kind:"unresolved",candidates:[],reason}))},
    readyKeys:[],marks:{}};
}

/** Verify the whole proposal, not a chosen subset of its rows. On failure only
 * retain components whose partition, dependencies, allocation and coverage are
 * independently verified. Unknown endpoints/shape/graph/omissions are global. */
export function verifyStructure(snapshot:StructureSnapshot,text:string):StructureVerification {
  const errors:StructureError[]=[];
  let overflow=false;
  const error=(code:string,path:string,aliases:Alias[]=[],keys:StructureKey[]=[],global=false)=>{
    if(errors.length>=MAX_ERRORS){overflow=true;return;}
    errors.push({code,path,aliases:[...new Set(aliases)],keys:[...new Set(keys)],global});
  };
  const finishGlobal=(parsed:StructureOutput|null,reason:string):StructureVerification=>({
    parsed,errors:overflow?[...errors,{code:"error_limit",path:"$",aliases:[],keys:[],global:true}]:errors,
    verified:quarantineStructure(snapshot,reason),
  });
  let p:StructureOutput;
  try{p=parse(text);}catch(e){
    error(e instanceof ShapeFault?"shape":"json",e instanceof ShapeFault?e.path:"$",[],[],true);
    return finishGlobal(null,"invalid_structure");
  }
  if(p.inputDigest!==snapshot.input.inputDigest){
    error("stale_digest","inputDigest",[],[],true);return finishGlobal(p,"stale_digest");
  }
  const allSources=[...snapshot.sources.values()];
  // Bound the verification work as well as the JSON bytes. A forest cannot
  // reasonably have thousands of invented nodes for a handful of observations.
  if(p.units.length+p.groups.length>Math.max(64,allSources.length*4)||
      p.dispositions.length>allSources.length+MAX_ERRORS){
    error("structure_size","$",[],[],true);return finishGlobal(p,"invalid_structure");
  }
  const wireAliases=snapshot.input.pages.flatMap(page=>page.fragments.map(f=>f.id));
  if(!equalSet(wireAliases,[...snapshot.sources.keys()]) || snapshot.aliases.size!==snapshot.sources.size ||
      allSources.some(f=>snapshot.sources.get(f.alias)!==f || snapshot.aliases.get(f.observation.fragmentId)!==f.alias)){
    error("alias_bijection","$",[],[],true);return finishGlobal(p,"invalid_snapshot");
  }

  const nodes=new Map<StructureKey,StructureUnit|StructureGroup>();
  const units=new Map(p.units.map(n=>[n.key,n])),groups=new Map(p.groups.map(n=>[n.key,n]));
  const npath=new Map<StructureKey,string>();
  // Dependency graph contains fragment and node namespaces; never use model keys
  // as object properties or confuse them with immutable source IDs.
  const graph=new Map<string,Set<string>>();
  const fn=(a:Alias)=>"f:"+a,nn=(k:StructureKey)=>"n:"+k;
  const connect=(a:string,b:string)=>{
    if(!graph.has(a))graph.set(a,new Set());
    if(!graph.has(b))graph.set(b,new Set());
    graph.get(a)!.add(b);graph.get(b)!.add(a);
  };
  for(const [kind,rows] of [["units",p.units],["groups",p.groups]] as const) {
    rows.forEach((n,i)=>{
      const path=kind+"["+i+"]";
      if(nodes.has(n.key))error("duplicate_key",path+".key",[],[n.key],true);
      nodes.set(n.key,n);npath.set(n.key,path);
    });
  }
  for(const n of nodes.values()){
    if(n.parent!==null){
      if(!groups.has(n.parent))error("invalid_parent",npath.get(n.key)!+".parent",[],[n.key,n.parent],true);
      else connect(nn(n.key),nn(n.parent));
    }
  }
  // Iterative parent walk: arbitrary depth, no recursive stack blowup.
  const checked=new Set<StructureKey>();
  for(const start of nodes.keys()){
    const chain=new Set<StructureKey>();
    let k:StructureKey|null=start;
    while(k!==null&&!checked.has(k)&&nodes.has(k)){
      if(chain.has(k)){error("hierarchy_cycle",npath.get(k)!+".parent",[],[k],true);break;}
      chain.add(k);k=nodes.get(k)!.parent;
    }
    chain.forEach(k=>checked.add(k));
  }
  if(errors.some(e=>e.global)||overflow)return finishGlobal(p,"invalid_hierarchy");
  const descendants=new Map<StructureKey,StructureKey[]>();
  for(const u of p.units){
    let parent=u.parent;
    while(parent!==null){
      const list=descendants.get(parent)??[];list.push(u.key);descendants.set(parent,list);
      parent=groups.get(parent)!.parent;
    }
  }
  for(const g of p.groups)if(!descendants.get(g.key)?.length)
    error("empty_group",npath.get(g.key)!,[],[g.key],true);
  const ds=new Map<Alias,{d:Disposition;path:string}[]>();
  const source=(a:Alias,path:string,ks:StructureKey[]=[])=>{
    const f=snapshot.sources.get(a);
    if(!f)error("unknown_alias",path,[a],ks,true);
    return f;
  };
  const targets=(ks:StructureKey[],path:string,a:Alias,allowGroup=false)=>{
    if(!ks.length||!unique(ks))error("invalid_targets",path,[a],ks);
    for(const k of ks){
      if(!(allowGroup?nodes:units).has(k))error("unknown_target",path,[a],[k],true);
      else connect(fn(a),nn(k));
    }
  };
  for(const [i,d] of p.dispositions.entries()){
    const path="dispositions["+i+"]";
    const f=source(d.id,path+".id");
    const list=ds.get(d.id)??[];list.push({d,path});ds.set(d.id,list);
    if(d.kind==="task"||d.kind==="rubric"||d.kind==="answer_space"){
      targets([d.unit],path+".unit",d.id);
      if(f&&f.slot!==(d.kind==="rubric"?"scheme":"question"))error("slot_role",path+".kind",[d.id],[d.unit]);
      if(f&&(d.kind==="answer_space"&&f.observation.kind!=="answer_space" || d.kind==="task"&&f.observation.kind==="answer_space"))
        error("physical_role",path+".kind",[d.id],[d.unit]);
    }else if(d.kind==="stimulus"||d.kind==="shared_rubric"){
      if("units" in d)targets(d.units,path+".units",d.id);
      else{
        if(!groups.has(d.group))error("unknown_group",path+".group",[d.id],[d.group],true);
        else connect(fn(d.id),nn(d.group));
      }
      if(f&&f.slot!==(d.kind==="stimulus"?"question":"scheme"))error("slot_role",path+".kind",[d.id]);
    }else if(d.kind==="duplicate"){
      if(source(d.of,path+".of"))connect(fn(d.id),fn(d.of));
      if(d.id===d.of)error("duplicate_cycle",path+".of",[d.id],[],true);
    }else if(d.kind==="unresolved"){
      if(!unique(d.candidates))error("invalid_targets",path+".candidates",[d.id],d.candidates);
      if(d.candidates.length)targets(d.candidates,path+".candidates",d.id,true);
    }
  }
  for(const f of allSources){
    const count=ds.get(f.alias)?.length??0;
    if(count===0)error("missing_disposition","dispositions",[f.alias],[],true);
    else if(count>1)error("duplicate_disposition","dispositions",[f.alias]);
  }
  // Never silently select one competing row. A singleton only is authoritative.
  const get=(a:Alias)=>ds.get(a)?.length===1?ds.get(a)![0]!.d:undefined;
  for(const n of nodes.values()){
    const path=npath.get(n.key)!;
    if(!unique(n.allocation.sources))error("duplicate_allocation_source",path+".allocation.sources",n.allocation.sources,[n.key]);
    for(const a of n.allocation.sources)if(source(a,path+".allocation.sources",[n.key]))connect(fn(a),nn(n.key));
    if("instructionRefs" in n){
      if(!unique(n.instructionRefs))error("duplicate_instruction",path+".instructionRefs",n.instructionRefs,[n.key]);
      for(const a of n.instructionRefs){
        if(source(a,path+".instructionRefs",[n.key]))connect(fn(a),nn(n.key));
        const d=get(a);
        if(!d||!(d.kind==="non_task"&&d.reason==="instruction"||d.kind==="shared_rubric"&&"group" in d&&d.group===n.key))
          error("invalid_instruction_ref",path+".instructionRefs",[a],[n.key]);
      }
    }
  }
  for(const [i,d] of p.dispositions.entries()){
    if(d.kind!=="duplicate")continue;
    const path="dispositions["+i+"]";
    const canonical=get(d.of),a=snapshot.sources.get(d.id),b=snapshot.sources.get(d.of);
    if(canonical?.kind==="duplicate")error("duplicate_chain_or_cycle",path+".of",[d.id,d.of],[],true);
    if(!canonical||!a||!b){error("invalid_duplicate_target",path+".of",[d.id,d.of]);continue;}
    if(a.slot!==b.slot||canonical.kind==="unresolved"||canonical.kind==="answer_space"){
      error("invalid_duplicate_target",path+".of",[d.id,d.of]);continue;
    }
    const x=a.observation,y=b.observation;
    const labelsCompatible=x.printedLabel===null||y.printedLabel===null||labelForm(x.printedLabel)===labelForm(y.printedLabel);
    const marksCompatible=x.marks===null&&y.marks===null||x.marks!==null&&y.marks!==null&&
      x.marks.amounts.length===y.marks.amounts.length&&x.marks.amounts.every((n,j)=>sameAmount(n,y.marks!.amounts[j]!));
    // A repeated label alone is never duplicate evidence. The model proposes a
    // translation; the host checks compatible literal anchors and marks, but
    // cannot prove translation equivalence. Unanchored/remote pairs stay review-only.
    const textA=normal(x.markdown.replace(/<figure id="[^"]+"\s*\/>/g,"<figure/>"));
    const textB=normal(y.markdown.replace(/<figure id="[^"]+"\s*\/>/g,"<figure/>"));
    const anchored=x.printedLabel!==null&&y.printedLabel!==null&&labelsCompatible;
    const near=Math.abs(a.pageNumber-b.pageNumber)<=1;
    const neighboring=a.pageNumber===b.pageNumber?Math.abs(a.partIndex-b.partIndex)===1:
      near&&((a.pageNumber<b.pageNumber&&b.partIndex===0&&snapshot.input.pages.find(pg=>pg.slot===a.slot&&pg.pageNumber===a.pageNumber)?.fragments.length===a.partIndex+1)||
        (b.pageNumber<a.pageNumber&&a.partIndex===0&&snapshot.input.pages.find(pg=>pg.slot===b.slot&&pg.pageNumber===b.pageNumber)?.fragments.length===b.partIndex+1));
    const duplicateProof=d.reason==="redundant_copy" ?
      !!textA&&textA===textB&&labelsCompatible&&near :
      !!textA&&!!textB&&textA!==textB&&anchored&&neighboring;
    if(!duplicateProof||!marksCompatible||(a.slot==="scheme"&&x.requiresVisualGrading&&!y.requiresVisualGrading))
      error("unsupported_duplicate",path,[d.id,d.of]);
  }
  if(errors.some(e=>e.global)||overflow)return finishGlobal(p,"invalid_partition");

  const directQ=new Map<StructureKey,SourceFragment[]>(),directS=new Map<StructureKey,SourceFragment[]>();
  const applicable=new Map<StructureKey,SourceFragment[]>();
  const append=(map:Map<StructureKey,SourceFragment[]>,k:StructureKey,f:SourceFragment)=>{
    const list=map.get(k)??[];list.push(f);map.set(k,list);
  };
  const owners=(d:Disposition):StructureKey[]=>{
    if(d.kind==="task"||d.kind==="rubric"||d.kind==="answer_space")return [d.unit];
    if(d.kind==="shared_rubric"||d.kind==="stimulus")return "units" in d?d.units:descendants.get(d.group)??[];
    return [];
  };
  // All primary rows contribute dependencies; only singleton rows can become
  // sources of verified units. Shared rubric/context never grants credit.
  for(const f of allSources){
    const d=get(f.alias);if(!d)continue;
    if(d.kind==="task")append(directQ,d.unit,f);
    if(d.kind==="rubric")append(directS,d.unit,f);
    for(const k of owners(d))append(applicable,k,f);
    if(d.kind==="duplicate"&&d.reason==="bilingual_alias"){
      const canonical=get(d.of);
      if(canonical)for(const k of owners(canonical))append(applicable,k,f);
    }
  }
  // Figure references form explicit source dependencies. The assembler retains
  // source boxes, not quantized geometry, and ORs classification for linked sources.
  const byFigure=new Map<string,Alias>();
  for(const f of allSources)for(const id of f.observation.figureRefs){
    const prev=byFigure.get(id);if(prev)connect(fn(prev),fn(f.alias));else byFigure.set(id,f.alias);
  }
  // Distinct question hit targets or rubric entries cannot claim overlapping
  // independent physical regions. Shared context and intentional aliases are separate.
  const directByPage=new Map<string,{f:SourceFragment;k:StructureKey}[]>();
  for(const f of allSources){
    const d=get(f.alias);
    const c=d?.kind==="duplicate"&&d.reason==="bilingual_alias"&&f.slot==="question"?get(d.of):d;
    if(c?.kind!=="task"&&c?.kind!=="rubric"&&c?.kind!=="answer_space")continue;
    const list=directByPage.get(f.pageKey)??[];list.push({f,k:c.unit});directByPage.set(f.pageKey,list);
  }
  for(const list of directByPage.values())for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
    const a=list[i]!,b=list[j]!;
    if(a.k!==b.k&&overlap(a.f,b.f)){
      connect(fn(a.f.alias),fn(b.f.alias));
      error("overlapping_independent_regions","dispositions",[a.f.alias,b.f.alias],[a.k,b.k]);
    }
  }

  const blocked=new Set<string>();
  const seed=(a:string)=>blocked.add(a);
  const unitMarks=new Map<StructureKey,MaximumResolution>();
  const unitAllocations=new Map<StructureKey,Allocation>();
  const unknownGap=(fs:SourceFragment[])=>{
    for(const slot of ["question","scheme"] as const){
      const numbers=fs.filter(f=>f.slot===slot).map(f=>f.pageNumber);
      if(!numbers.length)continue;
      const min=Math.min(...numbers),max=Math.max(...numbers);
      if(snapshot.input.pages.some(pg=>pg.slot===slot&&pg.pageNumber>=min&&pg.pageNumber<=max&&
        (pg.state==="failed"||pg.state==="unselected")))return true;
      // An unlabeled first physical fragment immediately after an unknown page
      // cannot establish an independently complete continuation by itself.
      const first=fs.filter(f=>f.slot===slot&&f.pageNumber===min);
      if(min>1&&first.length&&first.every(f=>f.observation.printedLabel===null)&&snapshot.input.pages.some(pg=>
        pg.slot===slot&&pg.pageNumber===min-1&&(pg.state==="failed"||pg.state==="unselected")))return true;
    }
    return false;
  };
  for(const u of p.units){
    const path=npath.get(u.key)!;
    const q=directQ.get(u.key)??[],s=directS.get(u.key)??[];
    const all=applicable.get(u.key)??[];
    const a=u.allocation;
    const direct=new Set([...q,...s].map(f=>f.alias));
    const validSources=a.sources.every(id=>direct.has(id)&&get(id)?.kind!=="duplicate");
    if(!validSources)error("allocation_scope",path+".allocation.sources",a.sources,[u.key]);
    if(!u.complete||u.uncertain||a.basis==="unknown")seed(nn(u.key));
    if(!q.length||!s.length){
      seed(nn(u.key));
      if(u.complete&&!u.uncertain)error("missing_counterpart",path,[...direct],[u.key]);
    }
    const printed=[...q,...s].flatMap(f=>f.observation.printedLabel===null?[]:[labelForm(f.observation.printedLabel)]);
    if(u.complete&&!u.uncertain&&(!printed.length||!printed.some(label=>labelForm(u.displayLabel).includes(label)||label.includes(labelForm(u.displayLabel)))))
      error("unsupported_display_label",path+".displayLabel",[...direct],[u.key]);
    if(u.complete&&!u.uncertain&&unknownGap(all))error("unknown_coverage",path+".complete",all.map(f=>f.alias),[u.key]);
    if(!q.some(f=>f.observation.markdown.trim())||!s.some(f=>f.observation.markdown.trim())||
      all.some(f=>/\[UNREADABLE\]/iu.test(f.observation.markdown))){
      seed(nn(u.key));
      if(u.complete&&!u.uncertain)error("incomplete_transcription",path+".complete",all.map(f=>f.alias),[u.key]);
    }
    const qp=laneProof(q,"question"),sp=laneProof(s,"scheme");
    if(a.basis==="unknown")continue; // explicit unresolved evidence is not a repair trigger
    if(!u.complete||u.uncertain)continue;
    if(qp.kind==="conflict"||sp.kind==="conflict"||
      known(qp)&&known(sp)&&!sameAmount(qp.amount,sp.amount)){
      error("contradictory_marks",path+".allocation",[...qp.sources,...sp.sources],[u.key]);continue;
    }
    const maximum=a.maximum!;
    const supported=(proof:LaneProof)=>known(proof)&&sameAmount(proof.amount,maximum);
    let admitted=false;
    if(a.basis==="printed_total"){
      // Every cited source must be a total, not one element of a larger sum.
      const totals=[qp,sp].filter(proof=>proof.kind==="total"&&supported(proof)).flatMap(proof=>proof.sources);
      admitted=a.sources.length>0&&a.sources.every(id=>totals.includes(id))&&
        (!known(qp)||supported(qp))&&(!known(sp)||supported(sp));
    }else{
      const selected=[qp,sp].find(proof=>proof.kind==="sum"&&supported(proof)&&equalSet(a.sources,proof.sources));
      // Tick-only scheme evidence cannot corroborate numerically, but must not
      // contradict a complete question-side sum. Mixed or absent evidence is
      // not tick-only, and cannot take this exception.
      const tickOnly=sp.kind==="unknown"&&s.some(f=>markEvidence(f).kind==="ticks")&&
        s.every(f=>{
          const e=markEvidence(f),text=normal(f.observation.marks?.text??"");
          return e.kind==="none"||e.kind==="ticks"&&(codedTicks.test(text)||pointTicks.test(text));
        });
      const labelsCovered=(fs:SourceFragment[],proof:LaneProof)=>fs.every(f=>
        f.observation.printedLabel===null||proof.sources.includes(f.alias)||
        fs.some(other=>proof.sources.includes(other.alias)&&other.observation.printedLabel!==null&&
          labelForm(other.observation.printedLabel)===labelForm(f.observation.printedLabel!)));
      // Matching partial sums do not establish a complete maximum.
      const completeSums=qp.kind!=="sum"||sp.kind!=="sum"||
        labelsCovered(q,qp)&&labelsCovered(s,sp);
      admitted=!!selected&&a.sources.length>1&&supported(qp)&&completeSums&&
        (supported(sp)||qp.kind==="sum"&&tickOnly&&labelsCovered(q,qp));
    }
    if(!admitted||!validSources||!unique(a.sources)){
      error("unsupported_maximum",path+".allocation",a.sources,[u.key]);continue;
    }
    const questionMaximum=known(qp)?qp.amount:null,schemeMaximum=known(sp)?sp.amount:null;
    unitMarks.set(u.key,{status:"resolved",maximum,source:questionMaximum!==null&&schemeMaximum!==null?"agreement":
      questionMaximum!==null?"question":"scheme",questionMaximum,schemeMaximum,childrenMaximum:null});
    unitAllocations.set(u.key,a);
  }
  // Group allocations are metadata, never a second grant of marks. A group
  // total is only supported by group-owned shared notes/instructions, or a
  // reproducible all-descendant sum from one lane.
  for(const g of p.groups){
    const path=npath.get(g.key)!+".allocation",a=g.allocation;
    const leaves=descendants.get(g.key)??[];
    const allowed=a.sources.every(id=>{
      const d=get(id);
      return !!d&&(g.instructionRefs.includes(id)||d.kind==="shared_rubric"&&"group" in d&&d.group===g.key||
        d.kind==="task"||d.kind==="rubric") &&
        (d.kind!=="task"&&d.kind!=="rubric"||leaves.includes(d.unit));
    });
    if(!allowed){error("allocation_scope",path+".sources",a.sources,[g.key]);continue;}
    if(a.basis==="unknown")continue;
    let admitted=false;
    if(a.basis==="printed_total"){
      admitted=a.sources.length>0&&a.sources.every(id=>{
        const d=get(id),f=snapshot.sources.get(id)!;
        if(!d||d.kind==="task"||d.kind==="rubric")return false;
        const e=markEvidence(f);return (e.kind==="total"||e.kind==="local")&&sameAmount(e.amount,a.maximum!);
      });
    }else if(g.requirement==="all"&&leaves.every(k=>unitMarks.has(k))){
      const allMax=sumAmounts(leaves.map(k=>unitMarks.get(k)!.maximum!));
      const slots=new Set(a.sources.map(id=>snapshot.sources.get(id)!.slot));
      admitted=slots.size===1&&allMax!==null&&sameAmount(allMax,a.maximum!)&&leaves.every(k=>{
        const sources=a.sources.filter(id=>{const d=get(id);return (d?.kind==="task"||d?.kind==="rubric")&&d.unit===k;});
        const f=sources.map(id=>snapshot.sources.get(id)!);
        const proof=laneProof(f,f[0]?.slot??"question");
        const complete=slots.has("question")?directQ.get(k)??[]:directS.get(k)??[];
        const full=laneProof(complete,f[0]?.slot??"question");
        return known(proof)&&known(full)&&equalSet(sources,full.sources)&&sameAmount(proof.amount,unitMarks.get(k)!.maximum!);
      })&&a.sources.every(id=>{const d=get(id);return d?.kind==="task"||d?.kind==="rubric";});
    }
    if(!admitted)error("unsupported_group_maximum",path,a.sources,[g.key]);
  }

  // Uncertainty is not a validation-triggered retry. Explicitly scoped
  // candidates quarantine their connected component; unscoped unresolved
  // evidence has no proven isolation from the rest of the paper.
  for(const d of p.dispositions)if(d.kind==="unresolved"){
    seed(fn(d.id));
    if(!d.candidates.length)return finishGlobal(p,"unscoped_review");
  }
  if(overflow||errors.some(e=>e.global))return finishGlobal(p,"invalid_structure");
  for(const e of errors){
    e.aliases.forEach(a=>seed(fn(a)));e.keys.forEach(k=>seed(nn(k)));
  }
  const pending=[...blocked];
  for(let i=0;i<pending.length;i++)for(const next of graph.get(pending[i]!)??[]){
    if(!blocked.has(next)){blocked.add(next);pending.push(next);}
  }
  const ready=p.units.filter(u=>!blocked.has(nn(u.key))&&unitMarks.has(u.key));
  const readyKeys=ready.map(u=>u.key);
  const readySet=new Set(readyKeys);
  const keptGroups=p.groups.filter(g=>!blocked.has(nn(g.key))&&(descendants.get(g.key)??[]).some(k=>readySet.has(k)));
  const keptKeys=new Set([...readyKeys,...keptGroups.map(g=>g.key)]);
  const toId=(a:Alias)=>snapshot.sources.get(a)!.observation.fragmentId;
  const fullAllocation=(a:Allocation):Allocation=>({...a,sources:a.sources.map(toId)});
  const finalDispositions:Disposition[]=allSources.map(f=>{
    const d=get(f.alias);
    if(!d||blocked.has(fn(f.alias))||d.kind==="unresolved"){
      const candidates=d?.kind==="unresolved"?d.candidates.filter(k=>readySet.has(k)):[];
      return {id:toId(f.alias),kind:"unresolved",candidates,reason:errors.length?"invalid_partition":"needs_review"};
    }
    const id=toId(d.id);
    if(d.kind==="duplicate")return {...d,id,of:toId(d.of)};
    return {...d,id};
  });
  // Final invariant check: every endpoint remaining in the safe projection is
  // known and conserved. If an omitted dependency slipped through, fail closed.
  const finalMap=new Map(finalDispositions.map(d=>[d.id,d]));
  const projectionValid=finalDispositions.length===allSources.length&&finalMap.size===allSources.length&&
    finalDispositions.every(d=>{
      if(d.kind==="task"||d.kind==="rubric"||d.kind==="answer_space")return readySet.has(d.unit);
      if(d.kind==="stimulus"||d.kind==="shared_rubric")return "units" in d?d.units.every(k=>readySet.has(k)):keptKeys.has(d.group);
      if(d.kind==="duplicate"){const c=finalMap.get(d.of);return !!c&&c.kind!=="duplicate"&&c.kind!=="unresolved";}
      return true;
    });
  if(!projectionValid){error("isolation_unproved","$",[],[],true);return finishGlobal(p,"isolation_unproved");}
  return {parsed:p,errors,verified:{
    proposal:{version:4,inputDigest:p.inputDigest,
      units:ready.map(u=>({...u,allocation:fullAllocation(unitAllocations.get(u.key)!)})),
      groups:keptGroups.map(g=>({...g,instructionRefs:g.instructionRefs.map(toId),allocation:fullAllocation(g.allocation)})),
      dispositions:finalDispositions},
    marks:Object.fromEntries(readyKeys.map(k=>[k,unitMarks.get(k)!])),readyKeys,
  }};
}
