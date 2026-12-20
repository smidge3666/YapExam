import { mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isFullPageEvidence } from "@shared/practice.js";
import { appPaths, subjectDir, subjectFile, type AppPaths } from "./paths.js";
import { PracticeStore, practiceContentDigest } from "./practice-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { subjectId, sessionId, runId, unitId, settings, subject, request, png, sha, snapshot, grade, structuredSnapshot, fullPages, manualCard, identity } from "./test-support/practice-fixture.js";

describe("Practice capture", () => {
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
});
