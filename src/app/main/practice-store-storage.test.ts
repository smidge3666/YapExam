import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appPaths, practiceDatabaseFile, subjectDir, subjectFile, type AppPaths } from "./paths.js";
import { PracticeStore, practiceContentDigest } from "./practice-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { subjectId, subject, request, png, snapshot, structuredSnapshot, fullPages, identity } from "./test-support/practice-fixture.js";

describe("Practice storage", () => {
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
