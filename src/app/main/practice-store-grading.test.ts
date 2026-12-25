import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appPaths, practiceDatabaseFile, subjectDir, subjectFile, type AppPaths } from "./paths.js";
import { PracticeStore, practiceContentDigest } from "./practice-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { subjectId, settings, subject, request, png, sha, snapshot, grade, structuredSnapshot } from "./test-support/practice-fixture.js";

describe("Practice grading", () => {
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
  it("permits local review with no usable schema but refuses AI grading and incomplete identities", async () => {
    await expect(store.save({ ...snapshot(), schemaDigest: null }, request)).rejects.toThrow();
    await expect(store.save({ ...snapshot(), schemaLanguage: "EN" }, request)).rejects.toThrow();
    await expect(store.save({ ...snapshot(), settings: { ...settings, schemaId: null } }, request)).rejects.toThrow();
    const saved = (await store.save({ ...snapshot(), settings: { ...settings, schemaId: null }, schemaDigest: null, schemaLanguage: null }, request)).card;
    expect((await review(saved.id, saved.assessmentRevision, "local")).status).toBe("correct");
    await expect(store.beginGrade(saved.id, saved.assessmentRevision, "grade")).rejects.toThrow();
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

  it("grades verified MCQ cards locally without requiring a schema or positive marks", async () => {
    const mcqSnap = snapshot();
    const unknownMarks = { ...mcqSnap.unit.marks!, status: "unknown" as const, maximum: null, source: "unknown" as const, schemeMaximum: null, questionMaximum: null };
    const { children: _c, shared: _s, ...resolution } = unknownMarks;
    mcqSnap.unit = {
      ...mcqSnap.unit,
      marks: unknownMarks,
      rubric: { ...mcqSnap.unit.rubric!, marks: resolution },
      choice: {
        options: (["A", "B", "C", "D"] as const).map(id => ({ id, sources: ["f1"] })),
        key: { id: "C" as const, source: "s1" },
      },
    };
    mcqSnap.settings = { schemaId: null, roleOverrides: {}, customModels: [] };
    mcqSnap.schemaDigest = null;
    mcqSnap.schemaLanguage = null;
    mcqSnap.gradingBlock = null;
    mcqSnap.digest = practiceContentDigest(mcqSnap);
    const saved = await store.save(mcqSnap, request);
    expect(saved.kind).toBe("saved");
    const card = saved.card;
    const wrongAttempt = { id: card.id, revision: card.assessmentRevision, attemptId: "mcq-attempt-1", answer: "A" };
    await store.beginGrade(card.id, card.assessmentRevision, wrongAttempt.attemptId);
    const gradedWrong = await store.grade(wrongAttempt, {
      ...grade(0),
      route: { providerId: null, model: null, thinking: null },
      choiceResult: { selected: "A", correct: "C" },
      effectiveMaximum: null,
      schemeMaxMarks: null,
      finalMarks: null,
      awardedMarks: null,
      items: [],
    }, "choice-v1");
    expect(gradedWrong.status).toBe("needs-practice");
    expect(gradedWrong.latest?.grade?.choiceResult).toEqual({ selected: "A", correct: "C" });

    const rightAttempt = { id: card.id, revision: card.assessmentRevision, attemptId: "mcq-attempt-2", answer: "C" };
    await store.beginGrade(card.id, card.assessmentRevision, rightAttempt.attemptId);
    const gradedRight = await store.grade(rightAttempt, {
      ...grade(0),
      route: { providerId: null, model: null, thinking: null },
      choiceResult: { selected: "C", correct: "C" },
      effectiveMaximum: null,
      schemeMaxMarks: null,
      finalMarks: null,
      awardedMarks: null,
      items: [],
    }, "choice-v1");
    expect(gradedRight.status).toBe("correct");
  });

  it("blocks local MCQ grading when marks conflict or the unit has review drift flags", async () => {
    const conflictSnap = snapshot();
    const conflictMarks = { ...conflictSnap.unit.marks!, status: "conflict" as const, maximum: null, source: "unknown" as const };
    const { children: _c, shared: _s, ...resolution } = conflictMarks;
    conflictSnap.unit = {
      ...conflictSnap.unit,
      marks: conflictMarks,
      rubric: { ...conflictSnap.unit.rubric!, marks: resolution },
      choice: {
        options: (["A", "B", "C", "D"] as const).map(id => ({ id, sources: ["f1"] })),
        key: { id: "B" as const, source: "s1" },
      },
    };
    conflictSnap.gradingBlock = "The marking scheme or positive maximum is missing or incomplete.";
    conflictSnap.digest = practiceContentDigest(conflictSnap);
    const savedConflict = await store.save(conflictSnap, request);
    expect(savedConflict.kind).toBe("saved");
    await expect(store.beginGrade(savedConflict.card.id, savedConflict.card.assessmentRevision, "mcq-conflict-1"))
      .rejects.toThrow(/no longer eligible/);

    const driftSnap = snapshot();
    driftSnap.source = { ...driftSnap.source, unitId: "u2", locator: "loc-u2" };
    driftSnap.unit = {
      ...driftSnap.unit,
      unitId: "u2",
      rubric: { ...driftSnap.unit.rubric!, unitId: "u2" },
      driftFlags: ["identity_collision"],
      choice: {
        options: (["A", "B", "C", "D"] as const).map(id => ({ id, sources: ["f1"] })),
        key: { id: "A" as const, source: "s1" },
      },
    };
    driftSnap.gradingBlock = "The marking scheme or question identity requires review.";
    driftSnap.digest = practiceContentDigest(driftSnap);
    const savedDrift = await store.save(driftSnap, { ...request, unitId: "u2" });
    expect(savedDrift.kind).toBe("saved");
    await expect(store.beginGrade(savedDrift.card.id, savedDrift.card.assessmentRevision, "mcq-drift-1"))
      .rejects.toThrow(/no longer eligible/);
  });

  it("reopens, lists, and locally grades v4 visual MCQs without full-page AI grading evidence", async () => {
    const s = structuredSnapshot();
    const unknownMarks = { status: "unknown" as const, maximum: null, source: "unknown" as const, questionMaximum: null, schemeMaximum: null, childrenMaximum: null };
    s.settings = { ...s.settings, schemaId: null };
    s.schemaDigest = null;
    s.schemaLanguage = null;
    s.schemaVisionGrading = false;
    s.unit = {
      ...s.unit,
      requiresVisualGrading: true,
      marks: { ...unknownMarks, children: [], shared: false },
      rubric: { ...s.unit.rubric!, marks: unknownMarks, schemeText: "A" },
      choice: {
        options: (["A", "B", "C", "D"] as const).map(id => ({ id, sources: ["f1"] })),
        key: { id: "A" as const, source: "s1" },
      },
    };
    // Only an inline figure asset — no full-page question/scheme grading evidence.
    s.assets = [{
      id: "inline-diagram",
      pageKey: "q:02",
      figureId: "fig:0",
      box: [0.1, 0.2, 0.5, 0.3],
      mimeType: "image/png",
      bytes: png,
      checksum: sha(png),
      visualDigest: sha(Buffer.from("diagram")),
    }];
    s.gradingBlock = null;
    s.digest = practiceContentDigest(s);

    const saved = await store.save(s, request);
    expect(saved.kind).toBe("saved");
    await store.close();
    store = await PracticeStore.open(paths);

    const listed = await store.list();
    expect(listed.map(c => c.id)).toEqual([saved.card.id]);
    const detail = await store.detail(saved.card.id);
    expect(detail?.id).toBe(saved.card.id);

    const attempt = { id: saved.card.id, revision: saved.card.assessmentRevision, attemptId: "v4-visual-mcq-1", answer: "A" };
    await store.beginGrade(saved.card.id, saved.card.assessmentRevision, attempt.attemptId);
    const graded = await store.grade(attempt, {
      ...grade(0),
      route: { providerId: null, model: null, thinking: null },
      choiceResult: { selected: "A", correct: "A" },
      effectiveMaximum: null,
      schemeMaxMarks: null,
      finalMarks: null,
      awardedMarks: null,
      items: [],
    }, "choice-v1");
    expect(graded.status).toBe("correct");
    expect(graded.fsrs?.state).toBe("review");
    expect(graded.latest?.fsrsRating).toBe("good");
    expect((await store.list())[0]?.status).toBe("correct");
  });

  it("schedules FSRS on self-review, MCQ, and AI grades with configurable AI mappings, and resets on material update", async () => {
    const card = await save();
    expect(card.fsrs).toBeUndefined();

    // Known -> Good -> graduates to review
    const afterKnown = await review(card.id, 1, "fsrs-1", "known");
    expect(afterKnown.latest?.fsrsRating).toBe("good");
    expect(afterKnown.fsrs?.state).toBe("review");
    expect(afterKnown.fsrs?.reps).toBe(1);
    expect(afterKnown.fsrs?.scheduledDays).toBeGreaterThanOrEqual(1);

    // Again -> lapse into relearning
    const afterAgain = await review(card.id, 1, "fsrs-2", "again");
    expect(afterAgain.latest?.fsrsRating).toBe("again");
    expect(afterAgain.fsrs?.state).toBe("relearning");
    expect(afterAgain.fsrs?.lapses).toBe(1);

    // AI grade partial marks -> Hard by default; custom config overrides it
    await store.beginGrade(card.id, 1, "fsrs-ai-partial");
    const partialDefault = await store.grade({ id: card.id, revision: 1, attemptId: "fsrs-ai-partial", answer: "partial" }, grade(1), "policy");
    expect(partialDefault.latest?.fsrsRating).toBe("hard");
    expect(partialDefault.fsrs?.state).toBe("relearning");

    await store.beginGrade(card.id, 1, "fsrs-ai-full-custom");
    const fullCustom = await store.grade({
      id: card.id, revision: 1, attemptId: "fsrs-ai-full-custom", answer: "full",
      fsrsConfig: {
        desiredRetention: 0.9,
        dailyNewLimit: 20,
        learningStepsMinutes: [10],
        relearningStepsMinutes: [10],
        aiGradeMapping: { fullMarks: "easy", partialMarks: "again", zeroMarks: "again" },
      },
    }, grade(2), "policy");
    expect(fullCustom.latest?.fsrsRating).toBe("easy");
    expect(fullCustom.fsrs?.state).toBe("review");

    // Invalid fsrsConfig fails closed
    await expect(store.review({
      id: card.id, revision: 1, attemptId: "bad-fsrs", kind: "known", answer: "",
      fsrsConfig: { desiredRetention: 0.2, dailyNewLimit: 20, learningStepsMinutes: [10], relearningStepsMinutes: [10], aiGradeMapping: { fullMarks: "good", partialMarks: "hard", zeroMarks: "again" } },
    })).rejects.toThrow(/Invalid FSRS preferences/);

    // Material card replacement resets FSRS state cleanly
    const updated = snapshot();
    updated.unit.questionText = "Updated question text";
    updated.stimuli = [{ pageKey: "q:01", text: "Updated question text" }];
    updated.digest = practiceContentDigest(updated);
    const saved = await store.save(updated, { ...request, expected: { id: card.id, revision: fullCustom.revision } });
    expect(saved.kind).toBe("saved");
    expect(saved.card.fsrs).toBeUndefined();
  });
});
