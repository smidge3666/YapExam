import { availableChoices, eligibleLocalChoice, isChoice, isDirectScheme } from "@shared/gradable-unit.js";
import { DEFAULT_FSRS_PREFERENCES, fsrsRatingForAiMarks, isFsrsRatingName, isValidFsrsPreferences, isValidPracticeFsrsState, scheduleFsrs, type FsrsPreferences, type FsrsRatingName } from "@shared/fsrs.js";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import type { SqlDatabase } from "./sql-database.js";
import { openNodeSqlDatabase } from "./sql-database-node.js";
import type { StoredGrade } from "@shared/analysis.js";
import type { PracticeAssessment, PracticeAsset, PracticeCard, PracticeDeleteChoice, PracticeDetail, PracticePreview, PracticeReviewRequest, PracticeSaveRequest, PracticeSaveResult, PracticeSnapshot } from "@shared/practice.js";
import { isFullPageEvidence, practiceVisualEvidenceReady } from "@shared/practice.js";
import type { Subject } from "@shared/types.js";
import { E } from "@shared/errors.js";
import { newId } from "./fs.js";
import { type AppPaths, assertId, practiceDatabaseFile, subjectFile } from "./paths.js";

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

function comparisonPreview(snapshot: PracticeSnapshot): PracticePreview {
  const { unit, stimuli, schemaDigest, schemaLanguage, gradingBlock, assets } = snapshot;
  return { unit, stimuli, schemaDigest, schemaLanguage, gradingBlock, images: assets.filter(asset => !isFullPageEvidence(asset)) };
}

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
  const verifiedChoice = eligibleLocalChoice(s.unit);
  if (s.snapshotVersion !== undefined && !v4 || v4 !== (rubric?.contractVersion === 4) ||
      v4 !== (s.unit.structureRevision !== undefined) || s.unit.structureReview ||
      v4 && (!SHA.test(s.unit.structureRevision!) || rubric?.completeness !== "complete" ||
        (marks?.status !== "resolved" && !(marks?.status === "unknown" && (s.gradingBlock || verifiedChoice))) ||
        typeof s.unit.requiresVisualGrading !== "boolean")) return false;
  const mark = (v: unknown) => v === null || typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 1000;
  if (!marks || !["resolved", "unknown", "conflict"].includes(marks.status) ||
      !["scheme", "question", "children", "agreement", "manual", "unknown", "practice", "schema"].includes(marks.source) ||
      (marks.source === "schema" && (!v4 || marks.maximum === null || marks.maximum <= 0 ||
        marks.questionMaximum !== null || marks.schemeMaximum !== null || marks.childrenMaximum !== null)) ||
      (marks.source === "practice" && (!v4 || !s.unit.choice?.key || marks.maximum !== 1 ||
        marks.questionMaximum !== null || marks.schemeMaximum !== null || marks.childrenMaximum !== null)) ||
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
    if (!regions || (!regions.length && !isDirectScheme(s.unit)) || !s.unit.fragments.length || !rubric?.schemeText.trim()) return false;
    if (s.unit.manualScheme) {
      if (json(regions) !== json(s.unit.manualScheme.regions) || rubric.schemeText !== s.unit.manualScheme.content.schemeText) return false;
    } else if (rubric.fragments.length !== regions.length || !regions.every((r,i) => {
      const ref = rubric.fragments[i]!;
      return !!ref.fragmentId && r.fragmentId === ref.fragmentId && r.pageNumber === ref.pageNumber &&
        r.pageKey === ref.pageKey && r.partIndex === ref.partIndex && r.pageKey === `s:${String(r.pageNumber).padStart(2,"0")}`;
    })) return false;
  }
  return !!s.gradingBlock || !!rubric && rubric.completeness === "complete" &&
    !!rubric.schemeText.trim() && (verifiedChoice || marks.status === "resolved" && marks.maximum! > 0);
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
      !s.gradingBlock && !eligibleLocalChoice(s.unit) && !practiceVisualEvidenceReady(s) ||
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

export type PracticeLocator = { practiceSubjectKey: string; questionSha256: string; locator: string;
  source?: Pick<PracticeSnapshot["source"], "sessionId" | "runId" | "unitId"> };
const displacedLocator = (locator: string) => "anchor-v4:" + hash(locator);
type CardRow = { id: string; data: string };
type AssetRow = { assetId: string; bytes: Uint8Array | null; size?: number; checksum?: string | null };
type AttemptRequest = { id: string; revision: number; attemptId: string; answer: string; fsrsConfig?: FsrsPreferences };

/** Main-only store. Image bytes and card metadata share one transaction and
 * foreign-key cascade; the database reserves its connection across awaits. */
export class PracticeStore {
  private constructor(private readonly paths: AppPaths, private readonly db: SqlDatabase) {}

  static async open(paths: AppPaths, openDb: (file: string) => Promise<SqlDatabase> = openNodeSqlDatabase): Promise<PracticeStore> {
    const db = await openDb(practiceDatabaseFile(paths));
    try {
      const version = (await db.get("PRAGMA user_version"))?.user_version;
      if (version !== 0 && version !== 4 && version !== 5) fail("Unsupported practice database version. A fresh workspace is required.", E.INTERNAL);
      await db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;");
      if (version === 0) await db.transaction(() => db.exec(`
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
      // Additive upgrade. Leave existing cards and their original inline images
      // untouched. New full-page evidence can be shared across saved subparts.
      if (version !== 5) await db.transaction(() => db.exec(`
        CREATE TABLE page_images (
          checksum TEXT PRIMARY KEY, bytes BLOB NOT NULL
        ) STRICT;
        CREATE TABLE page_refs (
          cardId TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
          assetId TEXT NOT NULL, checksum TEXT NOT NULL REFERENCES page_images(checksum),
          PRIMARY KEY(cardId, assetId)
        ) STRICT;
        CREATE INDEX page_refs_checksum ON page_refs(checksum);
        PRAGMA user_version=5;
      `));
      return new PracticeStore(paths, db);
    } catch (error) {
      await db.close();
      throw error;
    }
  }
  async close(): Promise<void> { await this.db.close(); }

  private decode(row: CardRow): PracticeCard {
    if (!bounded(row.data, MAX_CARD_BYTES)) return fail("Invalid stored practice card.", E.INTERNAL);
    let card: PracticeCard;
    try { card = JSON.parse(row.data) as PracticeCard; }
    catch { return fail("Invalid stored practice card.", E.INTERNAL); }
    if (!card || card.id !== row.id || !Array.isArray(card.assets) || card.assets.length > MAX_ASSETS ||
        typeof card.practiceSubjectKey !== "string" || (card.liveSubjectId !== null && card.liveSubjectId !== card.practiceSubjectKey) ||
        !card.source || !SHA.test(card.source.questionSha256) || !bounded(card.source.locator, 4096) ||
        !card.unit || !bounded(card.unit.questionText, MAX_CARD_BYTES) || !validRubric(card) ||
        !validSchemaSnapshot(card) || !Array.isArray(card.stimuli) ||
        !["unpractised", "correct", "needs-practice"].includes(card.status) ||
        !Number.isSafeInteger(card.revision) || card.revision < 1 ||
        !Number.isSafeInteger(card.assessmentRevision) || card.assessmentRevision < 1 ||
        !Number.isSafeInteger(card.attemptCount) || card.attemptCount < 0 ||
        !bounded(card.draft, MAX_ANSWER_BYTES) || !SHA.test(card.digest) ||
        (card.fsrs !== undefined && !isValidPracticeFsrsState(card.fsrs)) ||
        card.latest !== null && (!card.latest || card.latest.revision !== card.assessmentRevision || !bounded(card.latest.answer, MAX_ANSWER_BYTES) || (card.latest.fsrsRating !== undefined && !isFsrsRatingName(card.latest.fsrsRating))))
      return fail("Invalid stored practice card.", E.INTERNAL);
    if (card.snapshotVersion === 4 && (card.digest !== practiceContentDigest(card) ||
        card.stimuli.map(p=>p.text).join("\n") !== card.unit.questionText ||
        !card.gradingBlock && !eligibleLocalChoice(card.unit) && !practiceVisualEvidenceReady(card)))
      return fail("Invalid stored verified practice card.", E.INTERNAL);
    return card;
  }
  private async read(id: string): Promise<PracticeCard | null> {
    const row = (await this.db.get("SELECT id,data FROM cards WHERE id=?", [assertId(id, "cardId")])) as CardRow | undefined;
    return row ? this.decode(row) : null;
  }
  private async required(id: string): Promise<PracticeCard> {
    return (await this.read(id)) ?? fail("Practice card not found.", E.NOT_FOUND);
  }
  private async write(card: PracticeCard): Promise<void> {
    const data = json(card);
    if (Buffer.byteLength(data) > MAX_CARD_BYTES) fail("Practice card is too large.");
    await this.db.run("UPDATE cards SET locator=?,data=? WHERE id=?", [card.source.locator, data, card.id]);
  }
  private async insertAssets(id: string, assets: PracticeAsset[]): Promise<void> {
    await this.db.run("DELETE FROM assets WHERE cardId=?", [id]);
    const removed = await this.db.run("DELETE FROM page_refs WHERE cardId=?", [id]);
    for (const asset of assets) {
      if (!isFullPageEvidence(asset)) {
        await this.db.run("INSERT INTO assets(cardId,assetId,bytes) VALUES(?,?,?)", [id, asset.id, asset.bytes]);
        continue;
      }
      // Compare in SQLite so a damaged shared row cannot silently invalidate
      // a new card. Only a verified, exact SHA-256 match may supply these bytes.
      await this.db.run(`INSERT INTO page_images(checksum,bytes) VALUES(?,?)
        ON CONFLICT(checksum) DO UPDATE SET bytes=excluded.bytes
        WHERE page_images.bytes<>excluded.bytes`, [asset.checksum, asset.bytes]);
      await this.db.run("INSERT INTO page_refs(cardId,assetId,checksum) VALUES(?,?,?)", [id, asset.id, asset.checksum]);
    }
    if (removed.changes) await this.pruneImages();
  }
  private async pruneImages(): Promise<void> {
    // Always inside the same transaction as the last reference removal.
    await this.db.run("DELETE FROM page_images WHERE NOT EXISTS (SELECT 1 FROM page_refs WHERE page_refs.checksum=page_images.checksum)");
  }
  private async checkDeletion(subjectId: string): Promise<void> {
    if (await this.deleting(subjectId))
      fail("Subject deletion is in progress.", E.CONFLICT);
  }
  private async deleting(subjectId: string): Promise<boolean> {
    return !!(await this.db.get("SELECT 1 FROM subject_deletions WHERE subjectId=?", [subjectId]));
  }
  async get(id: string): Promise<PracticeCard | null> {
    return this.db.transaction(async () => {
      const card = await this.read(id);
      return card && !await this.deleting(card.practiceSubjectKey) ? card : null;
    });
  }
  private async paperCards(identity: PracticeLocator): Promise<PracticeCard[]> {
    return ((await this.db.all("SELECT id,data FROM cards WHERE subjectKey=? AND questionSha=?",
      [identity.practiceSubjectKey, identity.questionSha256])) as CardRow[]).map(r => this.decode(r));
  }
  private async exactCapture(identity: PracticeLocator) {
    const row = (await this.db.get("SELECT id,data FROM cards WHERE subjectKey=? AND questionSha=? AND locator=?",
      [identity.practiceSubjectKey, identity.questionSha256, identity.locator])) as CardRow | undefined;
    const occupied = row ? this.decode(row) : null;
    const source = identity.source;
    const sameSource = (card: PracticeCard) => card.source.sessionId === source?.sessionId &&
      card.source.runId === source?.runId && card.source.unitId === source?.unitId;
    // Pre-fix manual captures could claim the automatic locator. Never
    // consider that an exact match to another unit. Keep the old row intact.
    const legacyCollision = !!source && occupied?.snapshotVersion === 4 && !!occupied.unit.manualQuestion && !sameSource(occupied);
    if (!source || (occupied && !legacyCollision)) return { exact:occupied, occupied, cards:undefined };

    const cards = await this.paperCards(identity);
    const manual = identity.locator.startsWith("manual-v4:");
    const exact = cards.find(c => c.snapshotVersion === 4 && (manual || !!c.unit.manualQuestion) && sameSource(c)) ??
      cards.find(c => c.source.locator === displacedLocator(identity.locator)) ?? null;
    return { exact, occupied, cards };
  }
  async lookup(identity: PracticeLocator): Promise<PracticeCard | null> {
    return this.db.transaction(async () => {
      assertId(identity.practiceSubjectKey, "subjectId");
      if (!SHA.test(identity.questionSha256) || !bounded(identity.locator, 4096) || !identity.locator.trim() ||
          (identity.source !== undefined && ![identity.source?.sessionId, identity.source?.runId, identity.source?.unitId]
            .every(value => bounded(value,256) && value.trim())))
        return fail("Invalid practice identity.");
      if (await this.deleting(identity.practiceSubjectKey)) return null;
      return (await this.exactCapture(identity)).exact;
    });
  }
  async hasCards(): Promise<boolean> {
    return !!await this.db.get("SELECT 1 AS present FROM cards LIMIT 1");
  }

  async list(): Promise<PracticeCard[]> {
    const rows = (await this.db.all("SELECT id,data FROM cards ORDER BY rowid DESC")) as CardRow[];
    return rows.map(r => this.decode(r));
  }
  async detail(id: string, mode: "full" | "display" = "full"): Promise<PracticeDetail | null> {
    return this.db.transaction(async () => {
      const card = await this.read(id);
      if (!card) return null;
      // Keep metadata and check references even in the display projection.
      // A full read (including every grade) verifies every byte. Older databases
      // may have full pages in assets, so project those out in SQL as well.
      const hidden = mode === "display" ? card.assets.filter(isFullPageEvidence).map(a => a.id) : [];
      const projection = hidden.length ? `CASE WHEN assetId NOT IN (${hidden.map(() => "?").join(",")}) THEN bytes END` : "bytes";
      const rows = mode === "display"
        ? await this.db.all<AssetRow>(`
            SELECT assetId, ${projection} AS bytes, length(bytes) AS size, NULL AS checksum FROM assets WHERE cardId=?
            UNION ALL
            SELECT r.assetId, NULL, length(p.bytes), r.checksum
            FROM page_refs r JOIN page_images p ON p.checksum=r.checksum WHERE r.cardId=?`, [...hidden, id, id])
        : await this.db.all<AssetRow>(`
            SELECT assetId,bytes FROM assets WHERE cardId=?
            UNION ALL
            SELECT r.assetId,p.bytes FROM page_refs r JOIN page_images p ON p.checksum=r.checksum WHERE r.cardId=?`, [id, id]);
      const lookup = new Map(rows.map(r => [r.assetId, r]));
      const images: PracticeAsset[] = [];
      let total = 0;
      for (const a of card.assets) {
        const row = lookup.get(a.id);
        const size = row?.bytes?.byteLength ?? row?.size;
        if (!row || !size || size > MAX_ASSET_BYTES || (row.checksum != null && row.checksum !== a.checksum))
          return fail("Practice image data is missing or damaged.", E.INTERNAL);
        lookup.delete(a.id);
        total += size;
        if (total > MAX_TOTAL_BYTES) return fail("Practice image data is missing or damaged.", E.INTERNAL);
        if (mode === "display" && isFullPageEvidence(a)) continue;
        if (!row.bytes || !validAsset({ ...a, bytes: row.bytes }))
          return fail("Practice image data is missing or damaged.", E.INTERNAL);
        images.push({ ...a, bytes: row.bytes });
      }
      if (rows.length !== card.assets.length) return fail("Practice image data is missing or damaged.", E.INTERNAL);
      return { ...card, images };
    });
  }
  async save(snapshot: PracticeSnapshot, request: PracticeSaveRequest): Promise<PracticeSaveResult> {
    let s = validatedSnapshot(snapshot, request);
    return this.db.transaction(async () => {
      await this.checkDeletion(s.practiceSubjectKey);
      if (!await this.subjectExists(s.practiceSubjectKey)) return fail("Source subject no longer exists.", E.CONFLICT);
      const identity = { practiceSubjectKey:s.practiceSubjectKey, questionSha256:s.source.questionSha256,
        locator:s.source.locator, source:s.snapshotVersion === 4 ? s.source : undefined };
      const { exact, occupied, cards } = await this.exactCapture(identity);
      // Same paper and printed identity but different locator requires an
      // explicit match or distinct confirmation. Never reconcile by name.
      const candidates = exact ? [] : (cards ?? await this.paperCards(identity))
        .filter(c => c.id === occupied?.id || (c.unit.printedUnitId ?? c.unit.unitId) === (s.unit.printedUnitId ?? s.unit.unitId));
      let old = exact;
      if (request.expected) {
        old = await this.required(request.expected.id);
        if (old.revision !== request.expected.revision || old.liveSubjectId !== s.liveSubjectId ||
            old.practiceSubjectKey !== s.practiceSubjectKey || old.source.questionSha256 !== s.source.questionSha256 ||
            (exact && exact.id !== old.id) || (!exact && !candidates.some(c => c.id === old!.id)))
          return fail("Saved question changed; reopen the card before updating.", E.CONFLICT);
      } else if (!exact && candidates.length && !request.distinct) {
        return { kind: "conflict", card: candidates[0]!, candidates, preview: comparisonPreview(s) };
      }
      // Keep the storage locator of a proven recapture. If a historical
      // manual card occupies the natural locator, a distinct card uses a
      // separate stable anchor without rewriting the legacy snapshot.
      const reclaim = request.expected && !occupied && !identity.locator.startsWith("manual-v4:") &&
        exact?.source.locator.startsWith("manual-v4:");
      const locator = reclaim ? identity.locator : exact?.source.locator ?? (occupied && occupied.id !== old?.id ?
        displacedLocator(identity.locator) : identity.locator);
      if (locator !== s.source.locator) {
        s = { ...s, source:{ ...s.source, locator } };
        s.digest = practiceContentDigest(s);
      }
      if (old) {
        if (old.digest === s.digest && old.source.locator === s.source.locator)
          return { kind: "unchanged", card: old };
        if (!request.expected) return { kind: "update", card: old, preview: comparisonPreview(s) };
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
          fsrs: material ? undefined : old.fsrs,
        };
        await this.write(card);
        await this.insertAssets(card.id, s.assets);
        if (material) {
          await this.db.run("DELETE FROM receipts WHERE cardId=?", [card.id]);
          await this.db.run("DELETE FROM grade_admissions WHERE cardId=?", [card.id]);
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
      await this.db.run("INSERT INTO cards(id,subjectKey,questionSha,locator,data) VALUES(?,?,?,?,?)", [card.id, card.practiceSubjectKey, card.source.questionSha256, card.source.locator, data]);
      await this.insertAssets(card.id, s.assets);
      return { kind: "saved", card };
    });
  }
  async remove(id: string, revision: number): Promise<void> {
    await this.db.transaction(async () => {
      const card = await this.required(id);
      await this.checkDeletion(card.practiceSubjectKey);
      if (card.revision !== revision) fail("Saved question changed; reopen before removing.", E.CONFLICT);
      await this.db.run("DELETE FROM cards WHERE id=?", [id]);
      await this.pruneImages();
    });
  }
  async draft(id: string, revision: number, text: string): Promise<PracticeCard> {
    if (!bounded(text, MAX_ANSWER_BYTES)) return fail("Practice answer is too large.");
    return this.db.transaction(async () => {
      const card = await this.required(id);
      await this.checkDeletion(card.practiceSubjectKey);
      if (card.revision !== revision) return fail("Saved question changed; reopen before editing.", E.CONFLICT);
      card.draft = text;
      await this.write(card);
      return card;
    });
  }
  async hasAttempt(id: string, revision: number, attemptId: string): Promise<boolean> {
    return !!(await this.db.get("SELECT 1 FROM receipts WHERE cardId=? AND revision=? AND attemptId=?", [assertId(id, "cardId"), revision, attemptId]));
  }
  private async reserved(id: string, revision: number, attemptId: string): Promise<boolean> {
    return !!(await this.db.get("SELECT 1 FROM grade_admissions WHERE cardId=? AND revision=? AND attemptId=?", [id, revision, attemptId]));
  }
  private async checkReceiptCapacity(id: string, revision: number): Promise<void> {
    const count = (await this.db.get(`SELECT (SELECT count(*) FROM receipts WHERE cardId=? AND revision=?) +
      (SELECT count(*) FROM grade_admissions WHERE cardId=? AND revision=?) AS n`, [id, revision, id, revision]))?.n as number;
    if (count >= MAX_RECEIPTS) fail("Practice assessment receipt limit reached.");
  }
  private isVerifiedLocalChoice(card: PracticeCard): boolean {
    return eligibleLocalChoice(card.unit);
  }

  /** Reserve the exact submission before provider dispatch. An uncertain/failed
   * admission remains an opaque reservation until assessment revision reset.
   * A deliberate retry uses a fresh attempt ID; reopening never auto-dispatches. */
  async beginGrade(id: string, revision: number, attemptId: string): Promise<void> {
    if (!opaque(attemptId)) return fail("Invalid practice attempt.");
    await this.db.transaction(async () => {
      const card = await this.required(id);
      await this.checkDeletion(card.practiceSubjectKey);
      const localChoice = this.isVerifiedLocalChoice(card);
      if (card.assessmentRevision !== revision || (!localChoice && (card.gradingBlock || !practiceVisualEvidenceReady(card) || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage || !card.liveSubjectId || !await this.subjectExists(card.liveSubjectId))))
        return fail("Practice grade is no longer eligible.", E.CONFLICT);
      if (await this.hasAttempt(id, revision, attemptId) || await this.reserved(id, revision, attemptId))
        return fail("This grade attempt was already admitted. Start a new attempt to retry.", E.CONFLICT);
      await this.checkReceiptCapacity(id, revision);
      await this.db.run("INSERT INTO grade_admissions(cardId,revision,attemptId) VALUES(?,?,?)", [id, revision, attemptId]);
    });
  }
  async review(request: PracticeReviewRequest): Promise<PracticeCard> {
    if (request.kind !== "known" && request.kind !== "again") return fail("Invalid practice review.");
    return await this.complete(request, request.kind, null, null);
  }
  async grade(request: AttemptRequest, grade: StoredGrade, policy: string): Promise<PracticeCard> {
    if (!bounded(policy, 1024) || !policy || !grade || !bounded(json(grade), MAX_CARD_BYTES))
      return fail("Invalid practice grade.");
    return await this.complete(request, "grade", grade, policy);
  }
  private async complete(r: AttemptRequest, kind: PracticeAssessment["kind"], grade: StoredGrade | null, policy: string | null): Promise<PracticeCard> {
    if (!opaque(r.attemptId) || !bounded(r.answer, MAX_ANSWER_BYTES)) return fail("Invalid practice attempt.");
    if (r.fsrsConfig !== undefined && !isValidFsrsPreferences(r.fsrsConfig)) return fail("Invalid FSRS preferences.");
    const fsrsPrefs = r.fsrsConfig ?? DEFAULT_FSRS_PREFERENCES;
    return this.db.transaction(async () => {
      const card = await this.required(r.id);
      await this.checkDeletion(card.practiceSubjectKey);
      if (card.assessmentRevision !== r.revision) return fail("Practice question changed; assess the current version.", E.CONFLICT);
      if (await this.hasAttempt(r.id, r.revision, r.attemptId)) return card;
      const admitted = await this.reserved(r.id, r.revision, r.attemptId);
      if (kind === "grade" && !admitted || kind !== "grade" && admitted)
        return fail("Invalid practice attempt admission.", E.CONFLICT);
      if (!admitted) await this.checkReceiptCapacity(r.id, r.revision);
      let fsrsRating: FsrsRatingName;
      if (kind === "grade") {
        const localChoice = this.isVerifiedLocalChoice(card) && !!grade?.choiceResult;
        if (localChoice) {
          const expectedKey = card.unit.choice!.key!.id;
          const options = availableChoices(card.unit.choice!);
          const result = grade!.choiceResult!;
          const expected = card.unit.marks?.status === "resolved" && card.unit.marks.maximum !== null && card.unit.marks.maximum > 0
            ? card.unit.marks.maximum : null;
          const max = grade!.effectiveMaximum ?? null;
          if (result.correct !== expectedKey || !isChoice(result.selected) || !options.includes(result.selected) || max !== expected ||
              (expected === null ? grade!.finalMarks !== null : grade!.finalMarks === null || !numericScore(grade!.finalMarks, expected)))
            return fail("Grade is incompatible with the saved question.", E.CONFLICT);
          card.status = result.selected === result.correct ? "correct" : "needs-practice";
          fsrsRating = result.selected === result.correct ? "good" : "again";
          if (expected !== null && grade!.finalMarks !== null && (!card.best || card.best.policy !== policy || card.best.max !== expected || grade!.finalMarks > card.best.score))
            card.best = { score: grade!.finalMarks, max: expected, policy: policy! };
        } else {
          const max = grade!.effectiveMaximum ?? grade!.schemeMaxMarks;
          const expected = card.unit.marks?.status === "resolved" ? card.unit.marks.maximum : null;
          if (card.gradingBlock || !practiceVisualEvidenceReady(card) || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage || !card.liveSubjectId || !await this.subjectExists(card.liveSubjectId) || max === null || grade!.finalMarks === null || expected !== max || !numericScore(grade!.finalMarks, max))
            return fail("Grade is incompatible with the saved question.", E.CONFLICT);
          card.status = grade!.finalMarks === max ? "correct" : "needs-practice";
          fsrsRating = fsrsRatingForAiMarks(grade!.finalMarks, max, fsrsPrefs.aiGradeMapping);
          if (!card.best || card.best.policy !== policy || card.best.max !== max || grade!.finalMarks > card.best.score)
            card.best = { score: grade!.finalMarks, max, policy: policy! };
        }
      } else {
        card.status = kind === "known" ? "correct" : "needs-practice";
        fsrsRating = kind === "known" ? "good" : "again";
      }
      const now = Date.now();
      card.fsrs = scheduleFsrs(card.fsrs, fsrsRating, now, fsrsPrefs);
      card.latest = { attemptId: r.attemptId, revision: r.revision, answer: r.answer, at: now, kind, grade, fsrsRating };
      card.attemptCount++;
      // A completed older answer must not discard a newer edit.
      if (card.draft === r.answer) card.draft = "";
      await this.write(card);
      if (admitted) await this.db.run("DELETE FROM grade_admissions WHERE cardId=? AND revision=? AND attemptId=?", [r.id, r.revision, r.attemptId]);
      await this.db.run("INSERT INTO receipts(cardId,revision,attemptId) VALUES(?,?,?)", [r.id, r.revision, r.attemptId]);
      return card;
    });
  }
  async subjectCount(subjectId: string): Promise<number> {
    return (await this.db.get("SELECT count(*) AS n FROM cards WHERE subjectKey=?", [assertId(subjectId, "subjectId")]))?.n as number;
  }
  async renameSubject(subject: Subject): Promise<void> {
    await this.db.transaction(async () => {
      await this.checkDeletion(subject.id);
      for (const card of (await this.list()).filter(c => c.liveSubjectId === subject.id)) {
        card.subjectLabel = subject.name;
        await this.write(card);
      }
    });
  }
  async beginSubjectDeletion(subjectId: string, choice: PracticeDeleteChoice, expectedCount?: number): Promise<void> {
    assertId(subjectId, "subjectId");
    if (choice !== "keep" && choice !== "delete") fail("Invalid subject deletion choice.");
    await this.db.transaction(async () => {
      await this.checkDeletion(subjectId);
      if (expectedCount !== undefined && await this.subjectCount(subjectId) !== expectedCount)
        fail("Saved question count changed; confirm deletion again.", E.CONFLICT);
      await this.db.run("INSERT INTO subject_deletions(subjectId,choice) VALUES(?,?)", [subjectId, choice]);
    });
  }
  private async subjectExists(id: string): Promise<boolean> {
    // A partially interrupted recursive deletion can leave a directory after
    // its manifest is gone. The manifest is the live subject's commit marker.
    try {
      if (!(await stat(subjectFile(this.paths, id))).isFile()) fail("Invalid subject manifest.", E.INTERNAL);
      return true;
    }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw e;
    }
  }
  private async finishJournal(subjectId: string): Promise<void> {
    const journal = (await this.db.get("SELECT choice FROM subject_deletions WHERE subjectId=?", [subjectId]));
    if (!journal) return;
    if (journal.choice === "delete") {
      await this.db.run("DELETE FROM cards WHERE subjectKey=?", [subjectId]);
      await this.pruneImages();
    } else await this.archive(subjectId);
    await this.db.run("DELETE FROM subject_deletions WHERE subjectId=?", [subjectId]);
  }
  private async archive(subjectId: string): Promise<void> {
    for (const card of (await this.list()).filter(c => c.liveSubjectId === subjectId)) {
      card.liveSubjectId = null;
      await this.write(card);
    }
  }
  async finishSubjectDeletion(subjectId: string): Promise<void> {
    assertId(subjectId, "subjectId");
    await this.db.transaction(async () => {
      if (await this.subjectExists(subjectId)) fail("Subject still exists.", E.CONFLICT);
      await this.finishJournal(subjectId);
    });
  }
  async cancelSubjectDeletion(subjectId: string): Promise<void> {
    assertId(subjectId, "subjectId");
    await this.db.transaction(async () => {
      if (!await this.subjectExists(subjectId)) await this.finishJournal(subjectId);
      else await this.db.run("DELETE FROM subject_deletions WHERE subjectId=?", [subjectId]);
    });
  }
  async recoverSubjects(subjects: readonly Subject[]): Promise<void> {
    await this.db.transaction(async () => {
      const live = new Map(subjects.map(s => [s.id, s]));
      for (const row of (await this.db.all("SELECT subjectId FROM subject_deletions"))) {
        const id = row.subjectId as string;
        if (await this.subjectExists(id))
          await this.db.run("DELETE FROM subject_deletions WHERE subjectId=?", [id]);
        else await this.finishJournal(id);
      }
      for (const card of await this.list()) {
        if (!card.liveSubjectId) continue;
        const subject = live.get(card.liveSubjectId);
        if (subject && card.subjectLabel !== subject.name) {
          card.subjectLabel = subject.name;
          await this.write(card);
        } else if (!subject && !await this.subjectExists(card.liveSubjectId)) {
          card.liveSubjectId = null;
          await this.write(card);
        }
      }
    });
  }
}
