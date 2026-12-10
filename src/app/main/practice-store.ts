import { createHash } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { StoredGrade } from "@shared/analysis.js";
import type { PracticeAssessment, PracticeAsset, PracticeCard, PracticeDeleteChoice, PracticeDetail, PracticeReviewRequest, PracticeSaveRequest, PracticeSaveResult, PracticeSnapshot } from "@shared/practice.js";
import { practiceVisualEvidenceReady } from "@shared/practice.js";
import type { Subject } from "@shared/types.js";
import { E } from "@shared/errors.js";
import { newId } from "./fs.js";
import { type AppPaths, assertId, practiceDir, practiceDatabaseFile, subjectFile } from "./paths.js";

const MAX_ASSETS = 32;
const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_CARD_BYTES = 2 * 1024 * 1024;
const MAX_ANSWER_BYTES = 128 * 1024;
// Retain only opaque receipts for this revision. Never evict receipts and then
// accept a replay as new: at the finite limit require a new revision.
const MAX_RECEIPTS = 10_000;
const SHA = /^[a-f0-9]{64}$/;
const PAGE = /^q:\d+$/;
const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const fail = (message: string, code: string = E.INVALID): never => {
  throw Object.assign(new Error(message), { code });
};
const bounded = (value: unknown, limit: number): value is string =>
  typeof value === "string" && Buffer.byteLength(value) <= limit;
const opaque = (value: unknown): value is string =>
  bounded(value, 256) && value.length > 0 && /^[a-zA-Z0-9_.:-]+$/.test(value);
const numericScore = (score: number, max: number) =>
  Number.isFinite(score) && Number.isFinite(max) && max > 0 && score >= 0 && score <= max;
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) :
  value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, canonical(v)])) : value;
const json = (value: unknown) => JSON.stringify(canonical(value));
const withoutBytes = ({ bytes: _bytes, ...metadata }: PracticeAsset) => metadata;

/** Material digest excludes provenance, generated asset IDs and raster encoding. The
 * capture service establishes the visual digest from the actual source pixels.
 * Geometry changes remain potentially material rather than guessing equivalence. */
export function practiceContentDigest(s: Omit<PracticeSnapshot,"digest"|"assets"> & {assets: readonly Omit<PracticeAsset,"bytes">[]}): string {
  const u = s.unit;
  return hash(json({
    ...(s.snapshotVersion === 4 ? {
      snapshotVersion:4, source:s.source, unit:u,
      sourceAssets:s.assets.map(a=>({pageKey:a.pageKey,figureId:a.figureId,box:a.box,evidenceKind:a.evidenceKind,checksum:a.checksum,mimeType:a.mimeType})),
    } : {}),
    schemaId: s.settings.schemaId, schemaDigest: s.schemaDigest, schemaLanguage: s.schemaLanguage, schemaVisionGrading: s.schemaVisionGrading,
    sectionTag: u.sectionTag, questionText: u.questionText,
    questionMarks: u.questionMarks, questionScope: u.questionScope,
    marks: u.marks, schemeText: u.rubric?.schemeText, completeness: u.rubric?.completeness, requiresVisualGrading: u.requiresVisualGrading, schemeRegions: u.schemeRegions,
    stimuli: s.stimuli, assets: s.assets.map(a => ({
      pageKey: a.pageKey, box: a.box, visualDigest: a.visualDigest, linked: a.figureId !== null, evidenceKind: a.evidenceKind,
    })),
    gradingBlock: s.gradingBlock, capture: s.capture,
  }));
}
function validAsset(a: PracticeAsset): boolean {
  const b = a.bytes;
  return opaque(a.id) && (a.evidenceKind === "scheme" ? /^s:\d{2,}$/.test(a.pageKey) : PAGE.test(a.pageKey)) &&
    (a.evidenceKind === undefined || a.evidenceKind === "question" || a.evidenceKind === "scheme") &&
    (a.evidenceKind ? opaque(a.figureId) && a.mimeType === "image/png" : a.figureId === null || opaque(a.figureId)) &&
    Array.isArray(a.box) && a.box.length === 4 && a.box.every(v => Number.isFinite(v) && v >= 0 && v <= 1) &&
    a.box[2] > 0 && a.box[3] > 0 && a.box[0] + a.box[2] <= 1.000001 && a.box[1] + a.box[3] <= 1.000001 &&
    b instanceof Uint8Array && b.byteLength > 0 && b.byteLength <= MAX_ASSET_BYTES &&
    SHA.test(a.checksum) && SHA.test(a.visualDigest) && hash(b) === a.checksum &&
    (a.mimeType === "image/png" && b.length >= 33 && Buffer.from(b.subarray(0, 8)).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
     a.mimeType === "image/jpeg" && b.length >= 4 && b[0] === 255 && b[1] === 216 && b.at(-2) === 255 && b.at(-1) === 217);
}
function validSchemaSnapshot(s: Pick<PracticeSnapshot, "settings" | "schemaDigest" | "schemaLanguage">): boolean {
  if (!s.settings || Object.hasOwn(s.settings, "medium") ||
      s.settings.schemaId !== null && (typeof s.settings.schemaId !== "string" || !s.settings.schemaId)) return false;
  if (s.schemaDigest === null && s.schemaLanguage === null) return true;
  if (!s.settings.schemaId || typeof s.schemaDigest !== "string" || !SHA.test(s.schemaDigest) || typeof s.schemaLanguage !== "string") return false;
  try { return new Intl.Locale(s.schemaLanguage).toString() === s.schemaLanguage; }
  catch { return false; }
}
function validRubric(s: Pick<PracticeSnapshot, "unit" | "gradingBlock" | "snapshotVersion">): boolean {
  const { rubric, marks } = s.unit;
  const v4 = s.snapshotVersion === 4;
  if (s.snapshotVersion !== undefined && !v4 || v4 !== (rubric?.contractVersion === 4) ||
      v4 !== (s.unit.structureRevision !== undefined) || s.unit.structureReview ||
      v4 && (!SHA.test(s.unit.structureRevision!) || rubric?.completeness !== "complete" || marks?.status !== "resolved" ||
        typeof s.unit.requiresVisualGrading !== "boolean")) return false;
  const mark = (v: unknown) => v === null || typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 1000;
  if (!marks || !["resolved", "unknown", "conflict"].includes(marks.status) ||
      !["scheme", "question", "children", "agreement", "manual", "unknown"].includes(marks.source) ||
      ![marks.maximum, marks.questionMaximum, marks.schemeMaximum, marks.childrenMaximum].every(mark) ||
      (marks.status === "resolved" ? marks.maximum === null : marks.maximum !== null) ||
      !Array.isArray(marks.children) || typeof marks.shared !== "boolean") return false;
  const { children: _children, shared: _shared, ...resolution } = marks;
  if (rubric && (rubric.contractVersion !== (v4 ? 4 : 3) || rubric.unitId !== s.unit.unitId ||
      !bounded(rubric.schemeText, 512000) || rubric.schemeText.length > 128000 ||
      !["complete", "incomplete"].includes(rubric.completeness) ||
      !Array.isArray(rubric.fragments) || json(rubric.marks) !== json(resolution))) return false;
  if (v4) {
    const regions = s.unit.schemeRegions;
    if (!regions?.length || !s.unit.fragments.length || !rubric?.schemeText.trim()) return false;
    if (s.unit.manualScheme) {
      if (json(regions) !== json(s.unit.manualScheme.regions) || rubric.schemeText !== s.unit.manualScheme.content.schemeText) return false;
    } else if (rubric.fragments.length !== regions.length || !regions.every((r,i) => {
      const ref = rubric.fragments[i]!;
      return !!ref.fragmentId && r.fragmentId === ref.fragmentId && r.pageNumber === ref.pageNumber &&
        r.pageKey === ref.pageKey && r.partIndex === ref.partIndex && r.pageKey === `s:${String(r.pageNumber).padStart(2,"0")}`;
    })) return false;
  }
  return !!s.gradingBlock || !!rubric && rubric.completeness === "complete" &&
    !!rubric.schemeText.trim() && marks.status === "resolved" && marks.maximum! > 0;
}
function validatedSnapshot(s: PracticeSnapshot, r: PracticeSaveRequest): PracticeSnapshot {
  assertId(s.practiceSubjectKey, "subjectId");
  if (s.liveSubjectId !== s.practiceSubjectKey || s.source.subjectId !== s.practiceSubjectKey ||
      s.source.subjectId !== r.subjectId || s.source.sessionId !== r.sessionId ||
      s.source.runId !== r.runId || s.source.unitId !== r.unitId ||
      s.unit.runId !== r.runId || s.unit.unitId !== r.unitId ||
      !validSchemaSnapshot(s) || !SHA.test(s.source.questionSha256) || (s.source.schemeSha256 !== null && !SHA.test(s.source.schemeSha256)) ||
      !bounded(s.source.locator, 4096) || !s.source.locator.trim() ||
      !bounded(s.unit.questionText, MAX_CARD_BYTES) || !s.unit.questionText.trim() || !validRubric(s) ||
      !bounded(s.subjectLabel, 4096) || !s.subjectLabel.trim() ||
      !["automatic", "reviewed"].includes(s.capture) ||
      !Array.isArray(s.stimuli) || !s.stimuli.every(t => PAGE.test(t.pageKey) && bounded(t.text, MAX_CARD_BYTES)) ||
      !Array.isArray(s.assets) || s.assets.length > MAX_ASSETS ||
      !s.assets.every(validAsset) || new Set(s.assets.map(a => a.id)).size !== s.assets.length ||
      s.schemaVisionGrading !== undefined && typeof s.schemaVisionGrading !== "boolean" ||
      s.assets.some(a => a.evidenceKind === "scheme") && !s.source.schemeSha256 ||
      !s.gradingBlock && !practiceVisualEvidenceReady(s) ||
      s.assets.reduce((sum, a) => sum + a.bytes.byteLength, 0) > MAX_TOTAL_BYTES)
    return fail("Invalid or incomplete practice snapshot.");
  if (s.originalGrade && !numericScore(s.originalGrade.score, s.originalGrade.max)) return fail("Invalid original grade.");
  const snapshot = { ...s, digest: practiceContentDigest(s) };
  if (s.snapshotVersion === 4 && (s.digest !== snapshot.digest || s.stimuli.map(p=>p.text).join("\n") !== s.unit.questionText))
    return fail("The verified practice snapshot changed during capture.");
  if (Buffer.byteLength(json({ ...snapshot, assets: snapshot.assets.map(withoutBytes) })) > MAX_CARD_BYTES)
    return fail("Practice snapshot is too large.");
  return snapshot;
}

type CardRow = { id: string; data: string };
type AssetRow = { assetId: string; bytes: Uint8Array };
type AttemptRequest = { id: string; revision: number; attemptId: string; answer: string };

/** Main-only store. Every mutation is synchronous inside one SQLite transaction;
 * image bytes and card metadata share the same commit and foreign-key cascade. */
export class PracticeStore {
  private readonly db: DatabaseSync;
  constructor(private readonly paths: AppPaths) {
    mkdirSync(practiceDir(paths), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(practiceDatabaseFile(paths));
    try {
      const version = this.db.prepare("PRAGMA user_version").get()?.user_version;
      if (version !== 0 && version !== 4) fail("Unsupported practice database version. A fresh workspace is required.", E.INTERNAL);
      this.db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;");
      if (version === 0) this.tx(() => this.db.exec(`
        CREATE TABLE cards (
          id TEXT PRIMARY KEY, subjectKey TEXT NOT NULL, questionSha TEXT NOT NULL,
          locator TEXT NOT NULL, data TEXT NOT NULL,
          UNIQUE(subjectKey, questionSha, locator)
        ) STRICT;
        CREATE TABLE assets (
          cardId TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
          assetId TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(cardId, assetId)
        ) STRICT;
        CREATE TABLE receipts (
          cardId TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL, attemptId TEXT NOT NULL, PRIMARY KEY(cardId, revision, attemptId)
        ) STRICT;
        CREATE TABLE subject_deletions (
          subjectId TEXT PRIMARY KEY, choice TEXT NOT NULL CHECK(choice IN ('keep','delete'))
        ) STRICT;
        CREATE TABLE grade_admissions (
          cardId TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL, attemptId TEXT NOT NULL, PRIMARY KEY(cardId, revision, attemptId)
        ) STRICT;
        PRAGMA user_version=4;
      `));
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  close(): void { this.db.close(); }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  private decode(row: CardRow): PracticeCard {
    if (!bounded(row.data, MAX_CARD_BYTES)) return fail("Invalid stored practice card.", E.INTERNAL);
    let card: PracticeCard;
    try { card = JSON.parse(row.data) as PracticeCard; }
    catch { return fail("Invalid stored practice card.", E.INTERNAL); }
    if (!card || card.id !== row.id || !Array.isArray(card.assets) ||
        typeof card.practiceSubjectKey !== "string" || (card.liveSubjectId !== null && card.liveSubjectId !== card.practiceSubjectKey) ||
        !card.source || !SHA.test(card.source.questionSha256) || !bounded(card.source.locator, 4096) ||
        !card.unit || !bounded(card.unit.questionText, MAX_CARD_BYTES) || !validRubric(card) ||
        !validSchemaSnapshot(card) || !Array.isArray(card.stimuli) ||
        !["unpractised", "correct", "needs-practice"].includes(card.status) ||
        !Number.isSafeInteger(card.revision) || card.revision < 1 ||
        !Number.isSafeInteger(card.assessmentRevision) || card.assessmentRevision < 1 ||
        !Number.isSafeInteger(card.attemptCount) || card.attemptCount < 0 ||
        !bounded(card.draft, MAX_ANSWER_BYTES) || !SHA.test(card.digest) ||
        card.latest !== null && (!card.latest || card.latest.revision !== card.assessmentRevision || !bounded(card.latest.answer, MAX_ANSWER_BYTES)))
      return fail("Invalid stored practice card.", E.INTERNAL);
    if (card.snapshotVersion === 4 && (card.digest !== practiceContentDigest(card) ||
        card.stimuli.map(p=>p.text).join("\n") !== card.unit.questionText ||
        !card.gradingBlock && !practiceVisualEvidenceReady(card)))
      return fail("Invalid stored verified practice card.", E.INTERNAL);
    return card;
  }
  private read(id: string): PracticeCard | null {
    const row = this.db.prepare("SELECT id,data FROM cards WHERE id=?").get(assertId(id, "cardId")) as CardRow | undefined;
    return row ? this.decode(row) : null;
  }
  private required(id: string): PracticeCard {
    return this.read(id) ?? fail("Practice card not found.", E.NOT_FOUND);
  }
  private write(card: PracticeCard): void {
    const data = json(card);
    if (Buffer.byteLength(data) > MAX_CARD_BYTES) fail("Practice card is too large.");
    this.db.prepare("UPDATE cards SET locator=?,data=? WHERE id=?").run(card.source.locator, data, card.id);
  }
  private insertAssets(id: string, assets: PracticeAsset[]): void {
    this.db.prepare("DELETE FROM assets WHERE cardId=?").run(id);
    const insert = this.db.prepare("INSERT INTO assets(cardId,assetId,bytes) VALUES(?,?,?)");
    for (const asset of assets) insert.run(id, asset.id, asset.bytes);
  }
  private checkDeletion(subjectId: string): void {
    if (this.deleting(subjectId))
      fail("Subject deletion is in progress.", E.CONFLICT);
  }
  private deleting(subjectId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM subject_deletions WHERE subjectId=?").get(subjectId);
  }
  get(id: string): PracticeCard | null {
    const card = this.read(id);
    return card && !this.deleting(card.practiceSubjectKey) ? card : null;
  }
  lookup(identity: {practiceSubjectKey: string; questionSha256: string; locator: string}): PracticeCard | null {
    assertId(identity.practiceSubjectKey, "subjectId");
    if (!SHA.test(identity.questionSha256) || !bounded(identity.locator, 4096) || !identity.locator.trim())
      return fail("Invalid practice identity.");
    if (this.deleting(identity.practiceSubjectKey)) return null;
    const row = this.db.prepare("SELECT id,data FROM cards WHERE subjectKey=? AND questionSha=? AND locator=?")
      .get(identity.practiceSubjectKey, identity.questionSha256, identity.locator) as CardRow | undefined;
    return row ? this.decode(row) : null;
  }
  list(): PracticeCard[] {
    const rows = this.db.prepare("SELECT id,data FROM cards ORDER BY rowid DESC").all() as CardRow[];
    return rows.map(r => this.decode(r));
  }
  detail(id: string): PracticeDetail | null {
    return this.tx(() => {
      const card = this.read(id);
      if (!card) return null;
      const rows = this.db.prepare("SELECT assetId,bytes FROM assets WHERE cardId=?").all(id) as AssetRow[];
      const lookup = new Map(rows.map(r => [r.assetId, r.bytes]));
      const images = card.assets.map(a => ({ ...a, bytes: lookup.get(a.id)! }));
      if (rows.length !== images.length || !images.every(validAsset))
        return fail("Practice image data is missing or damaged.", E.INTERNAL);
      return { ...card, images };
    });
  }
  save(snapshot: PracticeSnapshot, request: PracticeSaveRequest): PracticeSaveResult {
    const s = validatedSnapshot(snapshot, request);
    return this.tx(() => {
      this.checkDeletion(s.practiceSubjectKey);
      if (!this.subjectExists(s.practiceSubjectKey)) return fail("Source subject no longer exists.", E.CONFLICT);
      const exactRow = this.db.prepare("SELECT id,data FROM cards WHERE subjectKey=? AND questionSha=? AND locator=?")
        .get(s.practiceSubjectKey, s.source.questionSha256, s.source.locator) as CardRow | undefined;
      const exact = exactRow ? this.decode(exactRow) : null;
      // Same paper and printed identity but different locator requires an
      // explicit match or distinct confirmation. Never reconcile by name.
      const candidates = (this.db.prepare("SELECT id,data FROM cards WHERE subjectKey=? AND questionSha=?")
        .all(s.practiceSubjectKey, s.source.questionSha256) as CardRow[]).map(r => this.decode(r))
        .filter(c => (c.unit.printedUnitId ?? c.unit.unitId) === (s.unit.printedUnitId ?? s.unit.unitId));
      let old = exact;
      if (request.expected) {
        old = this.required(request.expected.id);
        if (old.revision !== request.expected.revision || old.liveSubjectId !== s.liveSubjectId ||
            old.practiceSubjectKey !== s.practiceSubjectKey || old.source.questionSha256 !== s.source.questionSha256 ||
            (exact && exact.id !== old.id) || (!exact && !candidates.some(c => c.id === old!.id)))
          return fail("Saved question changed; reopen the card before updating.", E.CONFLICT);
      } else if (!exact && candidates.length && !request.distinct) {
        return { kind: "conflict", card: candidates[0]!, candidates, preview: s };
      }
      if (old) {
        if (old.digest === s.digest && old.source.locator === s.source.locator)
          return { kind: "unchanged", card: old };
        if (!request.expected) return { kind: "update", card: old, preview: s };
        // Do not silently lose reviewed manual attachments in a recapture.
        if (old.capture === "reviewed" && s.capture !== "reviewed")
          return fail("Review the existing manual context before replacing it.", E.CONFLICT);
        const material = old.digest !== s.digest;
        const card: PracticeCard = {
          ...old, ...s, snapshotVersion:s.snapshotVersion, assets: s.assets.map(withoutBytes),
          originalGrade: old.originalGrade,
          revision: old.revision + 1, updatedAt: Date.now(),
          assessmentRevision: old.assessmentRevision + (material ? 1 : 0),
          status: material ? "unpractised" : old.status,
          latest: material ? null : old.latest, best: material ? null : old.best,
          draft: material ? "" : old.draft,
        };
        this.write(card);
        this.insertAssets(card.id, s.assets);
        if (material) {
          this.db.prepare("DELETE FROM receipts WHERE cardId=?").run(card.id);
          this.db.prepare("DELETE FROM grade_admissions WHERE cardId=?").run(card.id);
        }
        return { kind: "saved", card };
      }
      const now = Date.now();
      const card: PracticeCard = {
        ...s, id: newId(), revision: 1, assessmentRevision: 1, createdAt: now, updatedAt: now,
        assets: s.assets.map(withoutBytes), attemptCount: 0, latest: null, best: null, draft: "",
        status: s.originalGrade ? s.originalGrade.score === s.originalGrade.max ? "correct" : "needs-practice" : "unpractised",
      };
      const data = json(card);
      if (Buffer.byteLength(data) > MAX_CARD_BYTES) return fail("Practice card is too large.");
      this.db.prepare("INSERT INTO cards(id,subjectKey,questionSha,locator,data) VALUES(?,?,?,?,?)")
        .run(card.id, card.practiceSubjectKey, card.source.questionSha256, card.source.locator, data);
      this.insertAssets(card.id, s.assets);
      return { kind: "saved", card };
    });
  }
  remove(id: string, revision: number): void {
    this.tx(() => {
      const card = this.required(id);
      this.checkDeletion(card.practiceSubjectKey);
      if (card.revision !== revision) fail("Saved question changed; reopen before removing.", E.CONFLICT);
      this.db.prepare("DELETE FROM cards WHERE id=?").run(id);
    });
  }
  draft(id: string, revision: number, text: string): PracticeCard {
    if (!bounded(text, MAX_ANSWER_BYTES)) return fail("Practice answer is too large.");
    return this.tx(() => {
      const card = this.required(id);
      this.checkDeletion(card.practiceSubjectKey);
      if (card.revision !== revision) return fail("Saved question changed; reopen before editing.", E.CONFLICT);
      card.draft = text;
      this.write(card);
      return card;
    });
  }
  hasAttempt(id: string, revision: number, attemptId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM receipts WHERE cardId=? AND revision=? AND attemptId=?")
      .get(assertId(id, "cardId"), revision, attemptId);
  }
  private reserved(id: string, revision: number, attemptId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM grade_admissions WHERE cardId=? AND revision=? AND attemptId=?").get(id, revision, attemptId);
  }
  private checkReceiptCapacity(id: string, revision: number): void {
    const count = this.db.prepare(`SELECT (SELECT count(*) FROM receipts WHERE cardId=? AND revision=?) +
      (SELECT count(*) FROM grade_admissions WHERE cardId=? AND revision=?) AS n`)
      .get(id, revision, id, revision)?.n as number;
    if (count >= MAX_RECEIPTS) fail("Practice assessment receipt limit reached.");
  }
  /** Reserve the exact submission before provider dispatch. An uncertain/failed
   * admission remains an opaque reservation until assessment revision reset.
   * A deliberate retry uses a fresh attempt ID; reopening never auto-dispatches. */
  beginGrade(id: string, revision: number, attemptId: string): void {
    if (!opaque(attemptId)) return fail("Invalid practice attempt.");
    this.tx(() => {
      const card = this.required(id);
      this.checkDeletion(card.practiceSubjectKey);
      if (card.assessmentRevision !== revision || card.gradingBlock || !practiceVisualEvidenceReady(card) || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage || !card.liveSubjectId || !this.subjectExists(card.liveSubjectId))
        return fail("Practice grade is no longer eligible.", E.CONFLICT);
      if (this.hasAttempt(id, revision, attemptId) || this.reserved(id, revision, attemptId))
        return fail("This grade attempt was already admitted. Start a new attempt to retry.", E.CONFLICT);
      this.checkReceiptCapacity(id, revision);
      this.db.prepare("INSERT INTO grade_admissions(cardId,revision,attemptId) VALUES(?,?,?)").run(id, revision, attemptId);
    });
  }
  review(request: PracticeReviewRequest): PracticeCard {
    if (request.kind !== "known" && request.kind !== "again") return fail("Invalid practice review.");
    return this.complete(request, request.kind, null, null);
  }
  grade(request: AttemptRequest, grade: StoredGrade, policy: string): PracticeCard {
    if (!bounded(policy, 1024) || !policy || !grade || !bounded(json(grade), MAX_CARD_BYTES))
      return fail("Invalid practice grade.");
    return this.complete(request, "grade", grade, policy);
  }
  private complete(r: AttemptRequest, kind: PracticeAssessment["kind"], grade: StoredGrade | null, policy: string | null): PracticeCard {
    if (!opaque(r.attemptId) || !bounded(r.answer, MAX_ANSWER_BYTES)) return fail("Invalid practice attempt.");
    return this.tx(() => {
      const card = this.required(r.id);
      this.checkDeletion(card.practiceSubjectKey);
      if (card.assessmentRevision !== r.revision) return fail("Practice question changed; assess the current version.", E.CONFLICT);
      if (this.hasAttempt(r.id, r.revision, r.attemptId)) return card;
      const admitted = this.reserved(r.id, r.revision, r.attemptId);
      if (kind === "grade" && !admitted || kind !== "grade" && admitted)
        return fail("Invalid practice attempt admission.", E.CONFLICT);
      if (!admitted) this.checkReceiptCapacity(r.id, r.revision);
      if (kind === "grade") {
        const max = grade!.effectiveMaximum ?? grade!.schemeMaxMarks;
        const expected = card.unit.marks?.status === "resolved" ? card.unit.marks.maximum : null;
        if (card.gradingBlock || !practiceVisualEvidenceReady(card) || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage || !card.liveSubjectId || !this.subjectExists(card.liveSubjectId) || max === null || expected !== max || !numericScore(grade!.finalMarks, max))
          return fail("Grade is incompatible with the saved question.", E.CONFLICT);
        card.status = grade!.finalMarks === max ? "correct" : "needs-practice";
        if (!card.best || card.best.policy !== policy || card.best.max !== max || grade!.finalMarks > card.best.score)
          card.best = { score: grade!.finalMarks, max, policy: policy! };
      } else {
        card.status = kind === "known" ? "correct" : "needs-practice";
      }
      card.latest = { attemptId: r.attemptId, revision: r.revision, answer: r.answer, at: Date.now(), kind, grade };
      card.attemptCount++;
      // A completed older answer must not discard a newer edit.
      if (card.draft === r.answer) card.draft = "";
      this.write(card);
      if (admitted) this.db.prepare("DELETE FROM grade_admissions WHERE cardId=? AND revision=? AND attemptId=?")
        .run(r.id, r.revision, r.attemptId);
      this.db.prepare("INSERT INTO receipts(cardId,revision,attemptId) VALUES(?,?,?)").run(r.id, r.revision, r.attemptId);
      return card;
    });
  }
  subjectCount(subjectId: string): number {
    return this.db.prepare("SELECT count(*) AS n FROM cards WHERE subjectKey=?")
      .get(assertId(subjectId, "subjectId"))?.n as number;
  }
  renameSubject(subject: Subject): void {
    this.tx(() => {
      this.checkDeletion(subject.id);
      for (const card of this.list().filter(c => c.liveSubjectId === subject.id)) {
        card.subjectLabel = subject.name;
        this.write(card);
      }
    });
  }
  beginSubjectDeletion(subjectId: string, choice: PracticeDeleteChoice, expectedCount?: number): void {
    assertId(subjectId, "subjectId");
    if (choice !== "keep" && choice !== "delete") fail("Invalid subject deletion choice.");
    this.tx(() => {
      this.checkDeletion(subjectId);
      if (expectedCount !== undefined && this.subjectCount(subjectId) !== expectedCount)
        fail("Saved question count changed; confirm deletion again.", E.CONFLICT);
      this.db.prepare("INSERT INTO subject_deletions(subjectId,choice) VALUES(?,?)").run(subjectId, choice);
    });
  }
  private subjectExists(id: string): boolean {
    // A partially interrupted recursive deletion can leave a directory after
    // its manifest is gone. The manifest is the live subject's commit marker.
    try {
      if (!statSync(subjectFile(this.paths, id)).isFile()) fail("Invalid subject manifest.", E.INTERNAL);
      return true;
    }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw e;
    }
  }
  private finishJournal(subjectId: string): void {
    const journal = this.db.prepare("SELECT choice FROM subject_deletions WHERE subjectId=?").get(subjectId);
    if (!journal) return;
    if (journal.choice === "delete") this.db.prepare("DELETE FROM cards WHERE subjectKey=?").run(subjectId);
    else this.archive(subjectId);
    this.db.prepare("DELETE FROM subject_deletions WHERE subjectId=?").run(subjectId);
  }
  private archive(subjectId: string): void {
    for (const card of this.list().filter(c => c.liveSubjectId === subjectId)) {
      card.liveSubjectId = null;
      this.write(card);
    }
  }
  finishSubjectDeletion(subjectId: string): void {
    assertId(subjectId, "subjectId");
    this.tx(() => {
      if (this.subjectExists(subjectId)) fail("Subject still exists.", E.CONFLICT);
      this.finishJournal(subjectId);
    });
  }
  cancelSubjectDeletion(subjectId: string): void {
    assertId(subjectId, "subjectId");
    this.tx(() => {
      if (!this.subjectExists(subjectId)) this.finishJournal(subjectId);
      else this.db.prepare("DELETE FROM subject_deletions WHERE subjectId=?").run(subjectId);
    });
  }
  recoverSubjects(subjects: readonly Subject[]): void {
    this.tx(() => {
      const live = new Map(subjects.map(s => [s.id, s]));
      for (const row of this.db.prepare("SELECT subjectId FROM subject_deletions").all()) {
        const id = row.subjectId as string;
        if (this.subjectExists(id))
          this.db.prepare("DELETE FROM subject_deletions WHERE subjectId=?").run(id);
        else this.finishJournal(id);
      }
      for (const card of this.list()) {
        if (!card.liveSubjectId) continue;
        const subject = live.get(card.liveSubjectId);
        if (subject && card.subjectLabel !== subject.name) {
          card.subjectLabel = subject.name;
          this.write(card);
        } else if (!subject && !this.subjectExists(card.liveSubjectId)) {
          card.liveSubjectId = null;
          this.write(card);
        }
      }
    });
  }
}
