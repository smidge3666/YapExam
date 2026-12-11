import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PracticeSnapshot, PracticeSaveRequest } from "@shared/practice.js";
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
    store = new PracticeStore(paths);
  });
  afterEach(() => store.close());
  function save() { return store.save(snapshot(), request).card; }
  function review(id: string, revision: number, attemptId: string, kind: "known" | "again" = "known") {
    return store.review({ id, revision, attemptId, kind, answer: "answer" });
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
  it("keeps verified v4 cards independently gradeable and archived cards readable with exact v4 digest",()=>{
    const s = structuredSnapshot();
    const card = store.save(s,request).card;
    store.close();
    store = new PracticeStore(paths);
    expect(store.detail(card.id)).toMatchObject({snapshotVersion:4,digest:s.digest,unit:{structureRevision:s.unit.structureRevision}});
    expect(store.save(structuredSnapshot(),request).kind).toBe("unchanged");
    store.beginGrade(card.id,card.assessmentRevision,"v4-grade");
    expect(store.grade({id:card.id,revision:card.assessmentRevision,attemptId:"v4-grade",answer:"reason"},grade(2),"policy").status).toBe("correct");
    store.beginSubjectDeletion(subjectId,"keep",1);
    rmSync(subjectDir(paths,subjectId),{recursive:true});
    store.finishSubjectDeletion(subjectId);
    store.close();
    store = new PracticeStore(paths);
    expect(store.detail(card.id)).toMatchObject({liveSubjectId:null,snapshotVersion:4,digest:s.digest});
    expect(()=>store.beginGrade(card.id,card.assessmentRevision,"archived-grade")).toThrow();
    expect(review(card.id,card.assessmentRevision,"local").attemptCount).toBe(2);
  });
  it("reopens independently gradable full-page snapshots and rejects missing, duplicate or unrelated pages",()=>{
    const s = structuredSnapshot();
    const scheme = s.unit.schemeRegions![0]!;
    const second = {...scheme,pageKey:scheme.pageKey!,partIndex:1,fragmentId:"second",box:[.1,.7,.3,.1] as typeof scheme.box};
    s.unit.schemeRegions!.push(second);
    s.unit.rubric!.fragments.push(second);
    s.unit.rubric!.schemeText += "\nSecond marking point";
    s.assets = s.assets.map(a=>({...a,figureId:`source-page-${a.pageKey}`,box:[0,0,1,1]}));
    s.digest = practiceContentDigest(s);
    const valid = store.save(s,request).card;
    store.close();
    store = new PracticeStore(paths);
    expect(store.detail(valid.id)).toMatchObject({unit:{rubric:{schemeText:s.unit.rubric!.schemeText}},assets:s.assets.map(({bytes:_bytes,...a})=>a)});
    expect(()=>store.beginGrade(valid.id,valid.assessmentRevision,"full-page-grade")).not.toThrow();
    for (const assets of [
      s.assets.slice(0,1),
      [...s.assets,{...s.assets[1]!,id:"duplicate"}],
      [...s.assets,{...s.assets[1]!,id:"unrelated",pageKey:"s:03",figureId:"source-page-s:03"}],
      [{...s.assets[0]!,box:[.1,.2,.3,.4] as typeof scheme.box},s.assets[1]!],
    ]) {
      const invalid={...s,assets};
      invalid.digest=practiceContentDigest(invalid);
      expect(()=>store.save(invalid,request)).toThrow();
    }
  });
  it("fails closed on stale v4 digest, invalid canonical crop, unversioned rubric and persisted tampering",()=>{
    const s = structuredSnapshot();
    expect(()=>store.save({...s,unit:{...s.unit,structureRevision:"b".repeat(64)}},request)).toThrow();
    expect(()=>store.save({...s,snapshotVersion:undefined},request)).toThrow();
    const malformed = structuredSnapshot();
    malformed.assets[1]!.figureId = "source-scheme-1";
    malformed.digest = practiceContentDigest(malformed);
    expect(()=>store.save(malformed,request)).toThrow();
    const card = store.save(s,request).card;
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      const row = db.prepare("SELECT data FROM cards WHERE id=?").get(card.id)!;
      const data = JSON.parse(row.data as string);
      data.unit.structureRevision = "c".repeat(64);
      db.prepare("UPDATE cards SET data=? WHERE id=?").run(JSON.stringify(data),card.id);
    } finally { db.close(); }
    expect(()=>store.detail(card.id)).toThrow(/verified practice card/);
  });
  it("requires independent clean coverage of every visual detached answer space",()=>{
    const s = structuredSnapshot();
    const box = s.assets[0]!.box;
    s.unit.answerSpaces = [
      {pageKey:"q:02",box,requiresVisualGrading:false},
      {pageKey:"q:03",box,requiresVisualGrading:true},
    ];
    s.digest = practiceContentDigest(s);
    expect(()=>store.save(s,request)).toThrow();
    s.assets.push({...s.assets[0]!,id:"grid",pageKey:"q:03",figureId:"source-answer-space-grid",box:[.1,.2,.2,.2]});
    s.digest = practiceContentDigest(s);
    expect(()=>store.save(s,request)).toThrow();
    s.assets.at(-1)!.box = box;
    s.digest = practiceContentDigest(s);
    const saved = store.save(s,request).card;
    expect(()=>store.beginGrade(saved.id,saved.assessmentRevision,"grid-grade")).not.toThrow();
  });
  it("requires a complete ordered visual source pair and preserves exact asset checksums across reopen",()=>{
    const s = snapshot();
    s.unit.requiresVisualGrading = true;
    s.unit.schemeRegions = [{pageNumber:2,box:[.1,.2,.3,.4]}];
    const base = s.assets[0]!;
    s.assets = [{...base,id:"question",figureId:"source-question",evidenceKind:"question"}];
    expect(()=>store.save(s,request)).toThrow();
    s.assets.push({...base,id:"scheme",pageKey:"s:03",figureId:"source-scheme",evidenceKind:"scheme"});
    expect(()=>store.save(s,request)).toThrow();
    s.assets[1]!.pageKey = "s:02";
    const saved = store.save(s,request).card;
    store.close();
    store = new PracticeStore(paths);
    expect(store.detail(saved.id)!.images.map(a=>[a.evidenceKind,a.checksum])).toEqual([["question",sha(png)],["scheme",sha(png)]]);
    expect(()=>store.beginGrade(saved.id,saved.assessmentRevision,"visual-grade")).not.toThrow();
  });
  it("copies image blobs atomically, survives reopening, and deduplicates across sessions/runs", () => {
    const card = save();
    const next = snapshot();
    next.source.sessionId = "1".repeat(32);
    next.source.runId = "2".repeat(32);
    next.unit.runId = next.source.runId;
    const duplicate = store.save(next, next.source);
    expect(duplicate.kind).toBe("unchanged");
    expect(duplicate.card.id).toBe(card.id);
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]!.assets[0]).not.toHaveProperty("bytes");
    store.close();
    store = new PracticeStore(paths);
    expect(Buffer.from(store.detail(card.id)!.images[0]!.bytes)).toEqual(png);
    expect(store.detail(card.id)!.stimuli).toEqual(snapshot().stimuli);
  });
  it("requires an explicit update for changed Markdown and blocks unresolved marks", () => {
    const card = save();
    const next = snapshot();
    next.unit.rubric!.schemeText = "**Revised evidence** [2]";
    expect(store.save(next, request).kind).toBe("update");
    expect(store.get(card.id)!.unit.rubric!.schemeText).toBe("**Evidence** [2]");
    next.unit.marks = { ...next.unit.marks!, status: "conflict", maximum: null };
    next.unit.rubric!.marks = { ...next.unit.rubric!.marks, status: "conflict", maximum: null };
    expect(() => store.save(next, request)).toThrow();
    next.gradingBlock = "Conflicting printed marks";
    const updated = store.save(next, { ...request, expected: { id: card.id, revision: card.revision } }).card;
    expect(() => store.beginGrade(updated.id, updated.assessmentRevision, "conflict")).toThrow();
    expect(review(updated.id, updated.assessmentRevision, "local")).toBeDefined();
  });
  it("preserves current version on invalid update, resets material changes and rejects stale grades", () => {
    const card = save();
    const assessed = review(card.id, 1, "attempt-1");
    expect(assessed.status).toBe("correct");
    const next = snapshot();
    next.unit.questionText = "Explain the result.";
    expect(store.save(next, request).kind).toBe("update");
    const expected = { ...request, expected: { id: card.id, revision: card.revision } };
    const broken = snapshot();
    broken.assets[0]!.checksum = "0".repeat(64);
    expect(() => store.save(broken, expected)).toThrow();
    expect(store.detail(card.id)!.latest?.attemptId).toBe("attempt-1");
    const changed = store.save(next, expected).card;
    expect(changed).toMatchObject({ revision: 2, assessmentRevision: 2, latest: null, best: null, status: "unpractised", attemptCount: 1 });
    expect(() => review(card.id, 1, "attempt-2")).toThrow();
    expect(() => store.save(next, expected)).toThrow();
  });
  it("treats schema identity, raw digest and target language changes as explicit material updates", () => {
    const card = save();
    review(card.id, 1, "attempt-1");
    const expected = { ...request, expected: { id: card.id, revision: card.revision } };
    for (const changes of [
      { settings: { ...settings, schemaId: "another-schema" } },
      { schemaDigest: "b".repeat(64) },
      { schemaLanguage: "ms" },
    ]) {
      expect(store.save({ ...snapshot(), ...changes }, request).kind).toBe("update");
      expect(store.get(card.id)).toMatchObject({ schemaDigest: card.schemaDigest, schemaLanguage: card.schemaLanguage, latest: { attemptId: "attempt-1" } });
    }
    const updated = store.save({ ...snapshot(), schemaDigest: "b".repeat(64), schemaLanguage: "ms" }, expected).card;
    expect(updated).toMatchObject({ revision: 2, assessmentRevision: 2, schemaDigest: "b".repeat(64), schemaLanguage: "ms", latest: null });
    expect(updated.originalGrade).toEqual(card.originalGrade);
    expect(() => store.beginGrade(card.id, 1, "stale")).toThrow();
  });
  it("permits local review with no usable schema but refuses AI grading and incomplete identities", () => {
    expect(() => store.save({ ...snapshot(), schemaDigest: null }, request)).toThrow();
    expect(() => store.save({ ...snapshot(), schemaLanguage: "EN" }, request)).toThrow();
    expect(() => store.save({ ...snapshot(), settings: { ...settings, schemaId: null } }, request)).toThrow();
    const saved = store.save({ ...snapshot(), settings: { ...settings, schemaId: null }, schemaDigest: null, schemaLanguage: null }, request).card;
    expect(review(saved.id, saved.assessmentRevision, "local").status).toBe("correct");
    expect(() => store.beginGrade(saved.id, saved.assessmentRevision, "grade")).toThrow();
  });
  it("rejects an older Practice database without upgrading its version", async () => {
    const oldPaths = appPaths(await trackTempDir("practice-legacy-"));
    const oldStore = new PracticeStore(oldPaths);
    oldStore.close();
    const oldDb = new DatabaseSync(practiceDatabaseFile(oldPaths));
    oldDb.exec("PRAGMA user_version=3");
    oldDb.close();
    expect(() => new PracticeStore(oldPaths)).toThrow("fresh workspace");
    const reopened = new DatabaseSync(practiceDatabaseFile(oldPaths));
    expect(reopened.prepare("PRAGMA user_version").get()?.user_version).toBe(3);
    reopened.close();
  });
  it("requires explicit identity reconciliation and keeps different subjects and PDFs distinct", () => {
    const card = save();
    const moved = snapshot();
    moved.source.locator = "A/3(c)/q:03/1";
    expect(store.save(moved, request).kind).toBe("conflict");
    expect(store.save(moved, { ...request, distinct: true }).card.id).not.toBe(card.id);
    const third = snapshot();
    third.source.locator = "A/3(c)/q:04/1";
    const conflict = store.save(third, request);
    expect(conflict.kind).toBe("conflict");
    if (conflict.kind === "conflict") expect(conflict.candidates).toHaveLength(2);
    const other = snapshot();
    other.source.questionSha256 = "a".repeat(64);
    expect(store.save(other, request).kind).toBe("saved");
    expect(store.list()).toHaveLength(3);
  });
  it("keeps receipt IDs only, does not count old duplicate attempts, compares numeric maxima/policies", () => {
    const card = save();
    expect(card.status).toBe("needs-practice");
    expect(card.latest).toBeNull();
    store.draft(card.id, card.revision, "draft");
    expect(review(card.id, 1, "a").status).toBe("correct");
    expect(review(card.id, 1, "b", "again").status).toBe("needs-practice");
    expect(review(card.id, 1, "a").attemptCount).toBe(2);
    expect(store.detail(card.id)!.latest?.attemptId).toBe("b");
    const r = { id: card.id, revision: 1, attemptId: "c", answer: "answer" };
    store.beginGrade(card.id, 1, "c");
    expect(store.grade(r, grade(2), "policy1").best).toEqual({ score: 2, max: 2, policy: "policy1" });
    store.beginGrade(card.id, 1, "d");
    expect(store.grade({ ...r, attemptId: "d" }, grade(1), "policy1").best?.score).toBe(2);
    store.beginGrade(card.id, 1, "e");
    expect(store.grade({ ...r, attemptId: "e" }, grade(1), "policy2").best?.score).toBe(1);
    expect(store.detail(card.id)!.draft).toBe("draft");
    expect(store.detail(card.id)!.attemptCount).toBe(5);
    expect(store.hasAttempt(card.id, 1, "a")).toBe(true);
    store.remove(card.id, card.revision);
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      expect(db.prepare("SELECT count(*) n FROM assets").get()?.n).toBe(0);
      expect(db.prepare("SELECT count(*) n FROM receipts").get()?.n).toBe(0);
    } finally { db.close(); }
  });
  it("archives on keep, retains independent identity when same label is recreated", () => {
    const card = save();
    store.renameSubject({ ...subject, name: "Biology renamed" });
    expect(store.detail(card.id)!.subjectLabel).toBe("Biology renamed");
    store.beginSubjectDeletion(subjectId, "keep", 1);
    expect(() => save()).toThrow();
    expect(store.get(card.id)).toBeNull();
    expect(store.lookup({ practiceSubjectKey: subjectId, questionSha256: card.source.questionSha256, locator: card.source.locator })).toBeNull();
    rmSync(subjectDir(paths, subjectId), { recursive: true });
    store.close();
    store = new PracticeStore(paths);
    store.recoverSubjects([]);
    expect(store.detail(card.id)).toMatchObject({ liveSubjectId: null, practiceSubjectKey: subjectId, subjectLabel: "Biology renamed" });
    const next = snapshot();
    const id = "1".repeat(32);
    next.practiceSubjectKey = id;
    next.liveSubjectId = id;
    next.source.subjectId = id;
    next.subjectLabel = "Biology renamed";
    mkdirSync(subjectDir(paths, id), { recursive: true });
    writeFileSync(subjectFile(paths, id), JSON.stringify({ ...subject, id, version: 1 }));
    expect(store.save(next, next.source).card.id).not.toBe(card.id);
    expect(store.list()).toHaveLength(2);
  });
  it("recovers deletion only after directory removal and checks preflight counts", () => {
    const card = save();
    expect(() => store.beginSubjectDeletion(subjectId, "delete", 0)).toThrow();
    store.beginSubjectDeletion(subjectId, "delete", 1);
    store.close();
    store = new PracticeStore(paths);
    store.recoverSubjects([subject]);
    expect(store.detail(card.id)).not.toBeNull();
    store.beginSubjectDeletion(subjectId, "delete", 1);
    expect(() => store.finishSubjectDeletion(subjectId)).toThrow();
    rmSync(subjectDir(paths, subjectId), { recursive: true });
    store.close();
    store = new PracticeStore(paths);
    store.recoverSubjects([]);
    expect(store.list()).toEqual([]);
  });
  it("fails closed when persisted image bytes are missing", () => {
    const card = save();
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try { db.exec("DELETE FROM assets"); } finally { db.close(); }
    expect(() => store.detail(card.id)).toThrow(/missing or damaged/);
  });
  it("recovers deletion when the manifest is gone but its directory survives", () => {
    const card = save();
    store.beginSubjectDeletion(subjectId, "keep", 1);
    rmSync(subjectFile(paths, subjectId));
    expect(existsSync(subjectDir(paths, subjectId))).toBe(true);
    store.close();
    store = new PracticeStore(paths);
    store.recoverSubjects([]);
    expect(store.detail(card.id)?.liveSubjectId).toBeNull();
    expect(() => save()).toThrow(/no longer exists/);
  });
  it("retains an uncertain grade admission across restart without counting it", () => {
    const card = save();
    const r = { id: card.id, revision: 1, attemptId: "grade-1", answer: "answer" };
    expect(() => store.grade(r, grade(2), "policy1")).toThrow(/admission/);
    store.beginGrade(card.id, 1, r.attemptId);
    store.close();
    store = new PracticeStore(paths);
    expect(store.detail(card.id)!.attemptCount).toBe(0);
    expect(store.hasAttempt(card.id, 1, r.attemptId)).toBe(false);
    expect(() => store.beginGrade(card.id, 1, r.attemptId)).toThrow(/already admitted/);
    expect(() => review(card.id, 1, r.attemptId)).toThrow(/admission/);
    const retry = { ...r, attemptId: "grade-2" };
    store.beginGrade(card.id, 1, retry.attemptId);
    expect(store.grade(retry, grade(2), "policy1").attemptCount).toBe(1);
    expect(store.grade(retry, grade(2), "policy1").attemptCount).toBe(1);
  });
  it("rejects a late grade after archiving while preserving self-check", () => {
    const card = save();
    const r = { id: card.id, revision: 1, attemptId: "grade-1", answer: "answer" };
    store.beginGrade(card.id, 1, r.attemptId);
    store.beginSubjectDeletion(subjectId, "keep", 1);
    rmSync(subjectDir(paths, subjectId), { recursive: true });
    store.finishSubjectDeletion(subjectId);
    expect(() => store.grade(r, grade(2), "policy1")).toThrow();
    expect(review(card.id, 1, "self-check").attemptCount).toBe(1);
  });
  it("rolls back a replacement when blob insertion fails inside the transaction", () => {
    const card = save();
    review(card.id, 1, "prior");
    const db = new DatabaseSync(practiceDatabaseFile(paths));
    try { db.exec("CREATE TRIGGER fail_blob BEFORE INSERT ON assets BEGIN SELECT RAISE(ABORT, 'fixture failure'); END"); }
    finally { db.close(); }
    const changed = snapshot();
    changed.unit.questionText = "Different question.";
    expect(() => store.save(changed, { ...request, expected: { id: card.id, revision: card.revision } })).toThrow();
    const restored = store.detail(card.id)!;
    expect(restored.revision).toBe(1);
    expect(restored.latest?.attemptId).toBe("prior");
    expect(Buffer.from(restored.images[0]!.bytes)).toEqual(png);
  });
});
