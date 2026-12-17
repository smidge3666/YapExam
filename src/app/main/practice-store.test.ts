import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isFullPageEvidence, type PracticeSnapshot, type PracticeSaveRequest } from "@shared/practice.js";
import type { ResolvedMarks, StoredGrade } from "@shared/analysis.js";
import type { Subject } from "@shared/types.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { appPaths, practiceDatabaseFile, subjectDir, subjectFile, type AppPaths } from "./paths.js";
import { PracticeStore, practiceContentDigest } from "./practice-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
const runId = "c".repeat(32);
const unitId = "3(c)";
const settings = { schemaId: "spm-science-en", customModels: [], roleOverrides: {} } as const;
const subject: Subject = { id: subjectId, name: "Biology", createdAt: "", settings, sessionCount: 0 };
const request: PracticeSaveRequest = { subjectId, sessionId, runId, unitId };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYtQAAAAASUVORK5CYII=", "base64");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
function snapshot(): PracticeSnapshot {
  const marks: ResolvedMarks = { status: "resolved", maximum: 2, source: "agreement",
    questionMaximum: 2, schemeMaximum: 2, childrenMaximum: null, children: [], shared: false };
  const { children: _children, shared: _shared, ...resolution } = marks;
  return {
    practiceSubjectKey: subjectId, liveSubjectId: subjectId, subjectLabel: "Biology", settings, schemaDigest: "a".repeat(64), schemaLanguage: "en", schemaVisionGrading:false,
    source: { ...request, questionSha256: "e".repeat(64), schemeSha256: "f".repeat(64), sessionLabel: "Paper", locator: "A/3(c)/q:02/1" },
    unit: { ...emptyUnit(unitId), runId, questionText: "Explain.", questionMarks: 2, marks, requiresVisualGrading:false, rubric: { contractVersion: 3, unitId, schemeText: "**Evidence** [2]", completeness: "complete", fragments: [], marks: resolution } },
    stimuli: [{ pageKey: "q:01", text: "Shared stem" }],
    assets: [{ id: "asset-1", pageKey: "q:01", figureId: "fig1", box: [0.1,0.2,0.3,0.4],
      mimeType: "image/png", bytes: png, checksum: sha(png), visualDigest: sha(png) }],
    capture: "automatic", gradingBlock: null, originalGrade: { score: 1, max: 2 }, digest: "",
  };
}
function grade(score: number): StoredGrade {
  return { items: [{ id: "P1", scope: null, availableMarks: 2, awardedMarks: score, reason: "Synthetic evidence" }],
    awardedMarks: score, finalMarks: score, schemeMaxMarks: 2, confidence: { source: "grader_estimate", value: 1 },
    gradingInputDigest: "x", route: { providerId: null, model: null, thinking: null }, committedAt: 1 };
}

describe("PracticeStore", () => {
  let paths: AppPaths;
  let store: PracticeStore;
  beforeEach(async () => {
    paths = appPaths(await trackTempDir("practice-store-"));
    mkdirSync(subjectDir(paths, subjectId), { recursive: true });
    writeFileSync(subjectFile(paths, subjectId), JSON.stringify({ ...subject, version: 1 }));
    store = await PracticeStore.open(paths);
  });
  afterEach(async () => await store.close());
  async function save() { return (await store.save(snapshot(), request)).card; }
  async function review(id: string, revision: number, attemptId: string, kind: "known" | "again" = "known") {
    return await store.review({ id, revision, attemptId, kind, answer: "answer" });
  }
  function structuredSnapshot(): PracticeSnapshot {
    const s = snapshot();
    s.snapshotVersion = 4;
    s.unit.structureRevision = "a".repeat(64);
    s.unit.requiresVisualGrading = true;
    const box = s.assets[0]!.box;
    const q = {pageKey:"q:01",partIndex:0,fragmentId:"qfragment",box};
    const region = {pageKey:"s:02",pageNumber:2,partIndex:0,fragmentId:"sfragment",box};
    s.unit.fragments = [q];
    s.unit.rubric = {...s.unit.rubric!,contractVersion:4,fragments:[region]};
    s.unit.schemeRegions = [region];
    s.stimuli = [{pageKey:"q:01",text:s.unit.questionText}];
    const base = s.assets[0]!;
    s.assets = [{...base,id:"question",figureId:"source-question-qfragment",evidenceKind:"question"},
      {...base,id:"scheme",figureId:"source-scheme-0",pageKey:"s:02",evidenceKind:"scheme"}];
    s.digest = practiceContentDigest(s);
    return s;
  }
  function fullPages(locator: string) {
    const s = structuredSnapshot();
    s.source.locator = locator;
    s.assets = s.assets.map(a => ({ ...a, figureId: `source-page-${a.pageKey}`, box: [0,0,1,1] }));
    s.digest = practiceContentDigest(s);
    return s;
  }

  function manualCard(id: string, locator: string, originalUnitId: string | null = null) {
    const s = fullPages(locator);
    s.source.unitId = s.unit.unitId = id;
    s.unit.printedUnitId = unitId;
    s.unit.rubric!.unitId = id;
    s.unit.questionText = s.stimuli[0]!.text = "Explain the second occurrence.";
    s.unit.manualQuestion = { revision: "repair", unitId: id, originalUnitId, contextComplete:true,
      content: { printedUnitId:unitId, questionText:s.unit.questionText, questionMarks:2 },
      regions:[{pageNumber:1,box:[.12,.6,.7,.1]}], stimulusRegions:[], requiresVisualGrading:false };
    s.digest = practiceContentDigest(s);
    return s;
  }
  function identity(s: PracticeSnapshot) {
    return { practiceSubjectKey:subjectId, questionSha256:s.source.questionSha256,
      locator:s.source.locator, source:s.source };
  }

  it("allows distinct automatic and added questions with the same printed label and page", async () => {
    const automatic = fullPages(JSON.stringify([unitId, 1, 1]));
    const first = (await store.save(automatic, request)).card;
    const added = manualCard("added", "manual-v4:" + JSON.stringify([runId,"added"]));
    const req = { ...request, unitId:"added" };
    expect(await store.lookup(identity(added))).toBeNull();
    expect(await store.save(added, req)).toMatchObject({ kind:"conflict", candidates:[{id:first.id}] });
    const result = await store.save(added, { ...req, distinct:true });
    expect(result.kind).toBe("saved");
    expect(result.card.id).not.toBe(first.id);
    expect(await store.save(added, { ...req, distinct:true })).toMatchObject({ kind:"unchanged", card:{id:result.card.id} });
    expect(await store.lookup(identity(automatic))).toMatchObject({id:first.id});
    expect(await store.lookup(identity(added))).toMatchObject({id:result.card.id});
  });

  it("doesn't mistake an older saved manual question for the automatic question at its old locator", async () => {
    const automatic = fullPages(JSON.stringify([unitId, 1, 1]));
    const legacy = manualCard("added", automatic.source.locator);
    const legacyReq = { ...request, unitId:"added" };
    const old = (await store.save(legacy, legacyReq)).card;
    await review(old.id,old.assessmentRevision,"early-review","again");
    await store.draft(old.id,old.assessmentRevision,"Keep my draft");
    const before = await store.get(old.id);
    const reCapture = manualCard("added", "manual-v4:" + JSON.stringify([runId,"added"]));
    expect(await store.lookup(identity(reCapture))).toEqual(before);
    expect(await store.save(reCapture, legacyReq)).toMatchObject({kind:"unchanged",card:{id:old.id}});
    expect(await store.lookup(identity(automatic))).toBeNull();
    expect(await store.save(automatic,request)).toMatchObject({kind:"conflict",card:{id:old.id}});
    const result = await store.save(automatic,{...request,distinct:true});
    expect(result.kind).toBe("saved");
    expect(result.card.id).not.toBe(old.id);
    expect(await store.get(old.id)).toEqual(before);
    await store.close();
    store = await PracticeStore.open(paths);
    expect(await store.lookup(identity(automatic))).toMatchObject({id:result.card.id});
    expect(await store.lookup(identity(reCapture))).toEqual(before);
    expect(await store.save(automatic,request)).toMatchObject({kind:"unchanged",card:{id:result.card.id}});
    await store.remove(old.id,old.revision);
    expect(await store.lookup(identity(automatic))).toMatchObject({id:result.card.id});
    expect(await store.save(automatic,request)).toMatchObject({kind:"unchanged",card:{id:result.card.id}});
  });

  it("captures a corrected existing v4 question as an update to its original card", async () => {
    const first = (await store.save(fullPages(JSON.stringify([unitId,1,1])),request)).card;
    const fixed = manualCard(unitId,"manual-v4:"+JSON.stringify([runId,unitId]),unitId);
    expect(await store.lookup(identity(fixed))).toMatchObject({id:first.id});
    expect(await store.save(fixed,request)).toMatchObject({kind:"update",card:{id:first.id}});
    const saved = await store.save(fixed,{...request,expected:{id:first.id,revision:first.revision}});
    expect(saved.card.id).toBe(first.id);
    expect(await store.save(fixed,request)).toMatchObject({kind:"unchanged",card:{id:first.id}});
    expect(await store.list()).toHaveLength(1);
  });

  it.each([false,true])("updates a fix-first card when the automatic locator is occupied: %s", async occupied => {
    const automatic = fullPages(JSON.stringify([unitId,1,1]));
    const fixed = manualCard(unitId,"manual-v4:"+JSON.stringify([runId,unitId]),unitId);
    const first = (await store.save(fixed,request)).card;
    const legacy = manualCard("legacy",automatic.source.locator);
    const old = occupied ? (await store.save(legacy,{...request,unitId:"legacy",distinct:true})).card : null;
    expect(await store.lookup(identity(automatic))).toMatchObject({id:first.id});
    expect(await store.save(automatic,request)).toMatchObject({kind:"update",card:{id:first.id}});
    const result = await store.save(automatic,{...request,expected:{id:first.id,revision:first.revision}});
    expect(result.card.source.locator).toBe(occupied ? fixed.source.locator : automatic.source.locator);
    if (old) expect(await store.get(old.id)).toEqual(old);
    else {
      const recapture = structuredClone(automatic);
      recapture.source.runId = recapture.unit.runId = "new-run";
      expect(await store.lookup(identity(recapture))).toMatchObject({id:first.id});
    }
  });
  it("uses a separate locator when explicitly updating a different conflict candidate", async () => {
    const next = fullPages(JSON.stringify([unitId,1,1]));
    const old = (await store.save(manualCard("legacy",next.source.locator),{...request,unitId:"legacy"})).card;
    const candidate = (await store.save(fullPages("other"),{...request,distinct:true})).card;
    const result = await store.save(next,{...request,expected:{id:candidate.id,revision:candidate.revision}});
    expect(result.card.id).toBe(candidate.id);
    expect(result.card.source.locator).not.toBe(next.source.locator);
    expect(await store.get(old.id)).toEqual(old);
  });
  it("rejects malformed source addresses on Practice lookup", async () => {
    const s = fullPages("test");
    for (const patch of [{sessionId:" "},{runId:"x".repeat(257)},{unitId:""}]) {
      await expect(store.lookup({...identity(s),source:{...s.source,...patch}}))
        .rejects.toThrow("Invalid practice identity.");
    }
  });

  it.each(["update", "conflict"] as const)("sends only visible images on %s and keeps grading evidence", async kind => {
    function illustrated(locator: string, id: string) {
      const s = fullPages(locator);
      s.assets.unshift({ ...snapshot().assets[0]!, id });
      s.unit.questionText = s.stimuli[0]!.text = `Explain ${id}.`;
      s.digest = practiceContentDigest(s);
      return s;
    }
    const original = illustrated("first", "old-figure");
    const card = (await store.save(original, request)).card;
    if (kind === "conflict")
      await store.save(illustrated("second", "other-figure"), { ...request, distinct: true });
    const next = illustrated(kind === "update" ? "first" : "moved", "new-figure");
    const result = await store.save(next, request);
    expect(result.kind).toBe(kind);
    if (!("preview" in result)) throw new Error("Missing comparison");
    if (result.kind === "conflict") expect(result.candidates).toHaveLength(2);
    const old = await store.detail(card.id, "display");
    expect(old?.images.map(a => a.id)).toEqual(["old-figure"]);
    expect(result.preview).toEqual({
      unit: next.unit, stimuli: next.stimuli, schemaDigest: next.schemaDigest,
      schemaLanguage: next.schemaLanguage, gradingBlock: next.gradingBlock, images: [next.assets[0]],
    });
    for (const side of [old!, result.preview]) {
      expect(side.images.filter(isFullPageEvidence).reduce((n, a) => n + a.bytes.byteLength, 0)).toBe(0);
      expect(Buffer.from(side.images[0]!.bytes)).toEqual(png);
    }
    const confirmation = { ...request, expected: { id: card.id, revision: card.revision } };
    const saved = await store.save(next, confirmation);
    expect(saved.kind).toBe("saved");
    await expect(store.save(next, confirmation)).rejects.toMatchObject({ code: "E_CONFLICT" });
    const full = await store.detail(card.id);
    expect(full?.digest).toBe(next.digest);
    expect(full?.images.map(a => [a.id, sha(a.bytes)])).toEqual([
      ["new-figure", sha(png)], ["question", sha(png)], ["scheme", sha(png)],
    ]);
    await store.beginGrade(card.id, saved.card.assessmentRevision, "confirmed-grade");
  });

  it("shows historical question and scheme crops in a comparison", async () => {
    const next = structuredSnapshot();
    await store.save(fullPages(next.source.locator), request);
    const result = await store.save(next, request);
    expect(result).toMatchObject({ kind: "update", preview: { images: next.assets } });
  });

  it("shares exact pages across cards, retaining them through updates and until the last deletion", async () => {
    const a = (await store.save(fullPages("first"), request)).card;
    const b = (await store.save(fullPages("second"), { ...request, distinct: true })).card;
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      expect(db.prepare("SELECT count(*) n FROM page_images").get()?.n).toBe(1);
      expect(db.prepare("SELECT count(*) n FROM page_refs").get()?.n).toBe(4);
      expect((await store.detail(a.id, "display"))?.images).toEqual([]);
      const updated = structuredSnapshot();
      updated.source.locator = "first";
      updated.digest = practiceContentDigest(updated);
      await store.save(updated, { ...request, expected: { id:a.id, revision:a.revision } });
      expect((await store.detail(a.id, "display"))?.images).toHaveLength(2);
      expect((await store.detail(b.id))?.images.map(asset => Buffer.from(asset.bytes))).toEqual([png,png]);
      await store.remove(b.id,b.revision);
      expect(db.prepare("SELECT count(*) n FROM page_images").get()?.n).toBe(0);
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally { db.close(); }
  });

  it("upgrades v4 inline pages without rewriting them and still displays illustrations", async () => {
    const s = fullPages("old");
    s.assets.unshift(snapshot().assets[0]!);
    s.digest = practiceContentDigest(s);
    const card = (await store.save(s, request)).card;
    await store.close();
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      db.exec(`INSERT INTO assets SELECT r.cardId,r.assetId,p.bytes FROM page_refs r JOIN page_images p USING(checksum);
        DROP TABLE page_refs; DROP TABLE page_images; PRAGMA user_version=4;`);
    } finally { db.close(); }
    store = await PracticeStore.open(paths);
    expect((await store.detail(card.id, "display"))?.images.map(a => a.id)).toEqual(["asset-1"]);
    expect((await store.detail(card.id))?.images).toHaveLength(3);
    expect((await store.detail(card.id))?.digest).toBe(s.digest);
  });

  it("rolls back failed page linking and rejects damaged or missing evidence before grading", async () => {
    const a = (await store.save(fullPages("first"), request)).card;
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      db.exec("CREATE TRIGGER fail_link BEFORE INSERT ON page_refs BEGIN SELECT RAISE(ABORT, 'link failure'); END");
      await expect(store.save(fullPages("second"), { ...request, distinct: true })).rejects.toThrow();
      expect(await store.list()).toHaveLength(1);
      expect((await store.detail(a.id))?.images).toHaveLength(2);
      db.exec("UPDATE page_images SET bytes=zeroblob(length(bytes))");
      await expect(store.detail(a.id)).rejects.toThrow(/missing or damaged/);
      db.exec("DROP TRIGGER fail_link");
      const b = (await store.save(fullPages("second"), { ...request, distinct: true })).card;
      expect((await store.detail(b.id))?.images).toHaveLength(2);
      expect((await store.detail(a.id))?.images).toHaveLength(2);
      db.exec("DELETE FROM page_refs");
      await expect(store.detail(a.id, "display")).rejects.toThrow(/missing or damaged/);
    } finally { db.close(); }
  });

  it("removes shared pages on confirmed subject deletion", async () => {
    await store.save(fullPages("first"), request);
    await store.beginSubjectDeletion(subjectId, "delete", 1);
    rmSync(subjectDir(paths,subjectId), {recursive:true});
    await store.finishSubjectDeletion(subjectId);
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try { expect(db.prepare("SELECT count(*) n FROM page_images").get()?.n).toBe(0); }
    finally { db.close(); }
  });

  it("keeps verified v4 cards independently gradeable and archived cards readable with exact v4 digest",async ()=>{
    const s = structuredSnapshot();
    const card = (await store.save(s,request)).card;
    await store.close();
    store = await PracticeStore.open(paths);
    expect((await store.detail(card.id))).toMatchObject({snapshotVersion:4,digest:s.digest,unit:{structureRevision:s.unit.structureRevision}});
    expect((await store.save(structuredSnapshot(),request)).kind).toBe("unchanged");
    await store.beginGrade(card.id,card.assessmentRevision,"v4-grade");
    expect((await store.grade({id:card.id,revision:card.assessmentRevision,attemptId:"v4-grade",answer:"reason"},grade(2),"policy")).status).toBe("correct");
    await store.beginSubjectDeletion(subjectId,"keep",1);
    rmSync(subjectDir(paths,subjectId),{recursive:true});
    await store.finishSubjectDeletion(subjectId);
    await store.close();
    store = await PracticeStore.open(paths);
    expect((await store.detail(card.id))).toMatchObject({liveSubjectId:null,snapshotVersion:4,digest:s.digest});
    await expect(store.beginGrade(card.id,card.assessmentRevision,"archived-grade")).rejects.toThrow();
    expect((await review(card.id,card.assessmentRevision,"local")).attemptCount).toBe(2);
  });
  it("reopens independently gradable full-page snapshots and rejects missing, duplicate or unrelated pages",async ()=>{
    const s = structuredSnapshot();
    const scheme = s.unit.schemeRegions![0]!;
    const second = {...scheme,pageKey:scheme.pageKey!,partIndex:1,fragmentId:"second",box:[.1,.7,.3,.1] as typeof scheme.box};
    s.unit.schemeRegions!.push(second);
    s.unit.rubric!.fragments.push(second);
    s.unit.rubric!.schemeText += "\nSecond marking point";
    s.assets = s.assets.map(a=>({...a,figureId:`source-page-${a.pageKey}`,box:[0,0,1,1]}));
    s.digest = practiceContentDigest(s);
    const valid = (await store.save(s,request)).card;
    await store.close();
    store = await PracticeStore.open(paths);
    expect((await store.detail(valid.id))).toMatchObject({unit:{rubric:{schemeText:s.unit.rubric!.schemeText}},assets:s.assets.map(({bytes:_bytes,...a})=>a)});
    await expect(store.beginGrade(valid.id,valid.assessmentRevision,"full-page-grade")).resolves.toBeUndefined();
    for (const assets of [
      s.assets.slice(0,1),
      [...s.assets,{...s.assets[1]!,id:"duplicate"}],
      [...s.assets,{...s.assets[1]!,id:"unrelated",pageKey:"s:03",figureId:"source-page-s:03"}],
      [{...s.assets[0]!,box:[.1,.2,.3,.4] as typeof scheme.box},s.assets[1]!],
    ]) {
      const invalid={...s,assets};
      invalid.digest=practiceContentDigest(invalid);
      await expect(store.save(invalid,request)).rejects.toThrow();
    }
  });
  it("fails closed on stale v4 digest, invalid canonical crop, unversioned rubric and persisted tampering",async ()=>{
    const s = structuredSnapshot();
    await expect(store.save({...s,unit:{...s.unit,structureRevision:"b".repeat(64)}},request)).rejects.toThrow();
    await expect(store.save({...s,snapshotVersion:undefined},request)).rejects.toThrow();
    const malformed = structuredSnapshot();
    malformed.assets[1]!.figureId = "source-scheme-1";
    malformed.digest = practiceContentDigest(malformed);
    await expect(store.save(malformed,request)).rejects.toThrow();
    const card = (await store.save(s,request)).card;
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      const row = db.prepare("SELECT data FROM cards WHERE id=?").get(card.id)!;
      const data = JSON.parse(row.data as string);
      data.unit.structureRevision = "c".repeat(64);
      db.prepare("UPDATE cards SET data=? WHERE id=?").run(JSON.stringify(data),card.id);
    } finally { db.close(); }
    await expect(store.detail(card.id)).rejects.toThrow(/verified practice card/);
  });
  it("requires independent clean coverage of every visual detached answer space",async ()=>{
    const s = structuredSnapshot();
    const box = s.assets[0]!.box;
    s.unit.answerSpaces = [
      {pageKey:"q:02",box,requiresVisualGrading:false},
      {pageKey:"q:03",box,requiresVisualGrading:true},
    ];
    s.digest = practiceContentDigest(s);
    await expect(store.save(s,request)).rejects.toThrow();
    s.assets.push({...s.assets[0]!,id:"grid",pageKey:"q:03",figureId:"source-answer-space-grid",box:[.1,.2,.2,.2]});
    s.digest = practiceContentDigest(s);
    await expect(store.save(s,request)).rejects.toThrow();
    s.assets.at(-1)!.box = box;
    s.digest = practiceContentDigest(s);
    const saved = (await store.save(s,request)).card;
    await expect(store.beginGrade(saved.id,saved.assessmentRevision,"grid-grade")).resolves.toBeUndefined();
  });
  it("requires a complete ordered visual source pair and preserves exact asset checksums across reopen",async ()=>{
    const s = snapshot();
    s.unit.requiresVisualGrading = true;
    s.unit.schemeRegions = [{pageNumber:2,box:[.1,.2,.3,.4]}];
    const base = s.assets[0]!;
    s.assets = [{...base,id:"question",figureId:"source-question",evidenceKind:"question"}];
    await expect(store.save(s,request)).rejects.toThrow();
    s.assets.push({...base,id:"scheme",pageKey:"s:03",figureId:"source-scheme",evidenceKind:"scheme"});
    await expect(store.save(s,request)).rejects.toThrow();
    s.assets[1]!.pageKey = "s:02";
    const saved = (await store.save(s,request)).card;
    await store.close();
    store = await PracticeStore.open(paths);
    expect((await store.detail(saved.id))!.images.map(a=>[a.evidenceKind,a.checksum])).toEqual([["question",sha(png)],["scheme",sha(png)]]);
    await expect(store.beginGrade(saved.id,saved.assessmentRevision,"visual-grade")).resolves.toBeUndefined();
  });
  it("copies image blobs atomically, survives reopening, and deduplicates across sessions/runs", async () => {
    const card = (await save());
    const next = snapshot();
    next.source.sessionId = "1".repeat(32);
    next.source.runId = "2".repeat(32);
    next.unit.runId = next.source.runId;
    const duplicate = (await store.save(next, next.source));
    expect(duplicate.kind).toBe("unchanged");
    expect(duplicate.card.id).toBe(card.id);
    expect((await store.list())).toHaveLength(1);
    expect((await store.list())[0]!.assets[0]).not.toHaveProperty("bytes");
    await store.close();
    store = await PracticeStore.open(paths);
    expect(Buffer.from((await store.detail(card.id))!.images[0]!.bytes)).toEqual(png);
    expect((await store.detail(card.id))!.stimuli).toEqual(snapshot().stimuli);
  });
  it("requires an explicit update for changed Markdown and blocks unresolved marks", async () => {
    const card = (await save());
    const next = snapshot();
    next.unit.rubric!.schemeText = "**Revised evidence** [2]";
    expect((await store.save(next, request)).kind).toBe("update");
    expect((await store.get(card.id))!.unit.rubric!.schemeText).toBe("**Evidence** [2]");
    next.unit.marks = { ...next.unit.marks!, status: "conflict", maximum: null };
    next.unit.rubric!.marks = { ...next.unit.rubric!.marks, status: "conflict", maximum: null };
    await expect(store.save(next, request)).rejects.toThrow();
    next.gradingBlock = "Conflicting printed marks";
    const updated = (await store.save(next, { ...request, expected: { id: card.id, revision: card.revision } })).card;
    await expect(store.beginGrade(updated.id, updated.assessmentRevision, "conflict")).rejects.toThrow();
    expect((await review(updated.id, updated.assessmentRevision, "local"))).toBeDefined();
  });
  it("preserves current version on invalid update, resets material changes and rejects stale grades", async () => {
    const card = (await save());
    const assessed = (await review(card.id, 1, "attempt-1"));
    expect(assessed.status).toBe("correct");
    const next = snapshot();
    next.unit.questionText = "Explain the result.";
    expect((await store.save(next, request)).kind).toBe("update");
    const expected = { ...request, expected: { id: card.id, revision: card.revision } };
    const broken = snapshot();
    broken.assets[0]!.checksum = "0".repeat(64);
    await expect(store.save(broken, expected)).rejects.toThrow();
    expect((await store.detail(card.id))!.latest?.attemptId).toBe("attempt-1");
    const changed = (await store.save(next, expected)).card;
    expect(changed).toMatchObject({ revision: 2, assessmentRevision: 2, latest: null, best: null, status: "unpractised", attemptCount: 1 });
    await expect(review(card.id, 1, "attempt-2")).rejects.toThrow();
    await expect(store.save(next, expected)).rejects.toThrow();
  });
  it("treats schema identity, raw digest and target language changes as explicit material updates", async () => {
    const card = (await save());
    await review(card.id, 1, "attempt-1");
    const expected = { ...request, expected: { id: card.id, revision: card.revision } };
    for (const changes of [
      { settings: { ...settings, schemaId: "another-schema" } },
      { schemaDigest: "b".repeat(64) },
      { schemaLanguage: "ms" },
    ]) {
      expect((await store.save({ ...snapshot(), ...changes }, request)).kind).toBe("update");
      expect((await store.get(card.id))).toMatchObject({ schemaDigest: card.schemaDigest, schemaLanguage: card.schemaLanguage, latest: { attemptId: "attempt-1" } });
    }
    const updated = (await store.save({ ...snapshot(), schemaDigest: "b".repeat(64), schemaLanguage: "ms" }, expected)).card;
    expect(updated).toMatchObject({ revision: 2, assessmentRevision: 2, schemaDigest: "b".repeat(64), schemaLanguage: "ms", latest: null });
    expect(updated.originalGrade).toEqual(card.originalGrade);
    await expect(store.beginGrade(card.id, 1, "stale")).rejects.toThrow();
  });
  it("permits local review with no usable schema but refuses AI grading and incomplete identities", async () => {
    await expect(store.save({ ...snapshot(), schemaDigest: null }, request)).rejects.toThrow();
    await expect(store.save({ ...snapshot(), schemaLanguage: "EN" }, request)).rejects.toThrow();
    await expect(store.save({ ...snapshot(), settings: { ...settings, schemaId: null } }, request)).rejects.toThrow();
    const saved = (await store.save({ ...snapshot(), settings: { ...settings, schemaId: null }, schemaDigest: null, schemaLanguage: null }, request)).card;
    expect((await review(saved.id, saved.assessmentRevision, "local")).status).toBe("correct");
    await expect(store.beginGrade(saved.id, saved.assessmentRevision, "grade")).rejects.toThrow();
  });
  it("rejects an older Practice database without upgrading its version", async () => {
    const oldPaths = appPaths(await trackTempDir("practice-legacy-"));
    const oldStore = await PracticeStore.open(oldPaths);
    await oldStore.close();
    const oldDb = new DatabaseSync(practiceDatabaseFile(oldPaths));
    oldDb.exec("PRAGMA user_version=3");
    oldDb.close();
    await expect(PracticeStore.open(oldPaths)).rejects.toThrow("fresh workspace");
    const reopened = new DatabaseSync(practiceDatabaseFile(oldPaths));
    expect(reopened.prepare("PRAGMA user_version").get()?.user_version).toBe(3);
    reopened.close();
  });
  it("requires explicit identity reconciliation and keeps different subjects and PDFs distinct", async () => {
    const card = (await save());
    const moved = snapshot();
    moved.source.locator = "A/3(c)/q:03/1";
    expect((await store.save(moved, request)).kind).toBe("conflict");
    expect((await store.save(moved, { ...request, distinct: true })).card.id).not.toBe(card.id);
    const third = snapshot();
    third.source.locator = "A/3(c)/q:04/1";
    const conflict = (await store.save(third, request));
    expect(conflict.kind).toBe("conflict");
    if (conflict.kind === "conflict") expect(conflict.candidates).toHaveLength(2);
    const other = snapshot();
    other.source.questionSha256 = "a".repeat(64);
    expect((await store.save(other, request)).kind).toBe("saved");
    expect((await store.list())).toHaveLength(3);
  });
  it("keeps receipt IDs only, does not count old duplicate attempts, compares numeric maxima/policies", async () => {
    const card = (await save());
    expect(card.status).toBe("needs-practice");
    expect(card.latest).toBeNull();
    await store.draft(card.id, card.revision, "draft");
    expect((await review(card.id, 1, "a")).status).toBe("correct");
    expect((await review(card.id, 1, "b", "again")).status).toBe("needs-practice");
    expect((await review(card.id, 1, "a")).attemptCount).toBe(2);
    expect((await store.detail(card.id))!.latest?.attemptId).toBe("b");
    const r = { id: card.id, revision: 1, attemptId: "c", answer: "answer" };
    await store.beginGrade(card.id, 1, "c");
    expect((await store.grade(r, grade(2), "policy1")).best).toEqual({ score: 2, max: 2, policy: "policy1" });
    await store.beginGrade(card.id, 1, "d");
    expect((await store.grade({ ...r, attemptId: "d" }, grade(1), "policy1")).best?.score).toBe(2);
    await store.beginGrade(card.id, 1, "e");
    expect((await store.grade({ ...r, attemptId: "e" }, grade(1), "policy2")).best?.score).toBe(1);
    expect((await store.detail(card.id))!.draft).toBe("draft");
    expect((await store.detail(card.id))!.attemptCount).toBe(5);
    expect((await store.hasAttempt(card.id, 1, "a"))).toBe(true);
    await store.remove(card.id, card.revision);
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      expect(db.prepare("SELECT count(*) n FROM assets").get()?.n).toBe(0);
      expect(db.prepare("SELECT count(*) n FROM receipts").get()?.n).toBe(0);
    } finally { db.close(); }
  });
  it("archives on keep, retains independent identity when same label is recreated", async () => {
    const card = (await save());
    await store.renameSubject({ ...subject, name: "Biology renamed" });
    expect((await store.detail(card.id))!.subjectLabel).toBe("Biology renamed");
    await store.beginSubjectDeletion(subjectId, "keep", 1);
    await expect(save()).rejects.toThrow();
    expect((await store.get(card.id))).toBeNull();
    expect((await store.lookup({ practiceSubjectKey: subjectId, questionSha256: card.source.questionSha256, locator: card.source.locator }))).toBeNull();
    rmSync(subjectDir(paths, subjectId), { recursive: true });
    await store.close();
    store = await PracticeStore.open(paths);
    await store.recoverSubjects([]);
    expect((await store.detail(card.id))).toMatchObject({ liveSubjectId: null, practiceSubjectKey: subjectId, subjectLabel: "Biology renamed" });
    const next = snapshot();
    const id = "1".repeat(32);
    next.practiceSubjectKey = id;
    next.liveSubjectId = id;
    next.source.subjectId = id;
    next.subjectLabel = "Biology renamed";
    mkdirSync(subjectDir(paths, id), { recursive: true });
    writeFileSync(subjectFile(paths, id), JSON.stringify({ ...subject, id, version: 1 }));
    expect((await store.save(next, next.source)).card.id).not.toBe(card.id);
    expect((await store.list())).toHaveLength(2);
  });
  it("recovers deletion only after directory removal and checks preflight counts", async () => {
    const card = (await save());
    await expect(store.beginSubjectDeletion(subjectId, "delete", 0)).rejects.toThrow();
    await store.beginSubjectDeletion(subjectId, "delete", 1);
    await store.close();
    store = await PracticeStore.open(paths);
    await store.recoverSubjects([subject]);
    expect((await store.detail(card.id))).not.toBeNull();
    await store.beginSubjectDeletion(subjectId, "delete", 1);
    await expect(store.finishSubjectDeletion(subjectId)).rejects.toThrow();
    rmSync(subjectDir(paths, subjectId), { recursive: true });
    await store.close();
    store = await PracticeStore.open(paths);
    await store.recoverSubjects([]);
    expect((await store.list())).toEqual([]);
  });
  it("fails closed when persisted image bytes are missing", async () => {
    const card = (await save());
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try { db.exec("DELETE FROM assets"); } finally { db.close(); }
    await expect(store.detail(card.id)).rejects.toThrow(/missing or damaged/);
  });
  it("recovers deletion when the manifest is gone but its directory survives", async () => {
    const card = (await save());
    await store.beginSubjectDeletion(subjectId, "keep", 1);
    rmSync(subjectFile(paths, subjectId));
    expect(existsSync(subjectDir(paths, subjectId))).toBe(true);
    await store.close();
    store = await PracticeStore.open(paths);
    await store.recoverSubjects([]);
    expect((await store.detail(card.id))?.liveSubjectId).toBeNull();
    await expect(save()).rejects.toThrow(/no longer exists/);
  });
  it("retains an uncertain grade admission across restart without counting it", async () => {
    const card = (await save());
    const r = { id: card.id, revision: 1, attemptId: "grade-1", answer: "answer" };
    await expect(store.grade(r, grade(2), "policy1")).rejects.toThrow(/admission/);
    await store.beginGrade(card.id, 1, r.attemptId);
    await store.close();
    store = await PracticeStore.open(paths);
    expect((await store.detail(card.id))!.attemptCount).toBe(0);
    expect((await store.hasAttempt(card.id, 1, r.attemptId))).toBe(false);
    await expect(store.beginGrade(card.id, 1, r.attemptId)).rejects.toThrow(/already admitted/);
    await expect(review(card.id, 1, r.attemptId)).rejects.toThrow(/admission/);
    const retry = { ...r, attemptId: "grade-2" };
    await store.beginGrade(card.id, 1, retry.attemptId);
    expect((await store.grade(retry, grade(2), "policy1")).attemptCount).toBe(1);
    expect((await store.grade(retry, grade(2), "policy1")).attemptCount).toBe(1);
  });
  it("rejects a late grade after archiving while preserving self-check", async () => {
    const card = (await save());
    const r = { id: card.id, revision: 1, attemptId: "grade-1", answer: "answer" };
    await store.beginGrade(card.id, 1, r.attemptId);
    await store.beginSubjectDeletion(subjectId, "keep", 1);
    rmSync(subjectDir(paths, subjectId), { recursive: true });
    await store.finishSubjectDeletion(subjectId);
    await expect(store.grade(r, grade(2), "policy1")).rejects.toThrow();
    expect((await review(card.id, 1, "self-check")).attemptCount).toBe(1);
  });
  it("serializes concurrent duplicate captures, grade admissions and completion receipts", async () => {
    const [first, second] = await Promise.all([store.save(snapshot(), request), store.save(snapshot(), request)]);
    expect(first.kind).toBe("saved");
    expect(second.kind).toBe("unchanged");
    expect(second.card.id).toBe(first.card.id);
    const card = first.card;
    const r = { id: card.id, revision: card.assessmentRevision, attemptId: "concurrent-grade", answer: "answer" };
    const admissions = await Promise.allSettled([
      store.beginGrade(r.id, r.revision, r.attemptId), store.beginGrade(r.id, r.revision, r.attemptId),
    ]);
    expect(admissions.map(a => a.status)).toEqual(["fulfilled", "rejected"]);
    const [committed, duplicate] = await Promise.all([store.grade(r, grade(2), "policy"), store.grade(r, grade(2), "policy")]);
    expect(committed.attemptCount).toBe(1);
    expect(duplicate.attemptCount).toBe(1);
    expect(await store.hasAttempt(r.id, r.revision, r.attemptId)).toBe(true);
  });
  it("rolls back a replacement when blob insertion fails inside the transaction", async () => {
    const card = (await save());
    await review(card.id, 1, "prior");
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try { db.exec("CREATE TRIGGER fail_blob BEFORE INSERT ON assets BEGIN SELECT RAISE(ABORT, 'fixture failure'); END"); }
    finally { db.close(); }
    const changed = snapshot();
    changed.unit.questionText = "Different question.";
    await expect(store.save(changed, { ...request, expected: { id: card.id, revision: card.revision } })).rejects.toThrow();
    const restored = (await store.detail(card.id))!;
    expect(restored.revision).toBe(1);
    expect(restored.latest?.attemptId).toBe("prior");
    expect(Buffer.from(restored.images[0]!.bytes)).toEqual(png);
  });
});
