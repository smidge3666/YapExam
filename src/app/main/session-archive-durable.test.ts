import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import {
  AnalysisManifestDoc,
  GradableUnitDoc,
  PageAnalysisDoc,
  RunStateDocToken,
} from "./analysis/analysis-docs.js";
import { ManualSchemeDoc, repairKey } from "./analysis/manual-scheme.js";
import {
  inspectDurableSnapshot,
  normalizeDurableSnapshotForArchive,
  stripStudentWorkFromSnapshot,
  validateSessionArchiveDurableSnapshot,
} from "./durable-snapshot.js";
import { GradeDoc, gradeKey } from "./grading/grade-task.js";
import {
  exportSqliteDurableSnapshot,
  importSqliteDurableSnapshot,
  inspectSqliteDurableSummary,
} from "./session-archive-sqlite.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { AnswerDoc, AnswerDraftDoc, answerKey, OperationDoc } from "./voice/answer-docs.js";

async function seedRichSqlite(dbPath: string): Promise<void> {
  const storage = await openNodeSqliteStorage(dbPath);
  const harness = await Harness.open(
    storage,
    {
      models: () => ({}) as never,
      registry: createRegistry(),
      onReport: () => {},
    },
    ctx,
  );
  try {
    const conv = await harness.root(ctx);
    await harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.runId = "run-1";
      manifest.status = "complete";
      manifest.questionSha256 = "a".repeat(64);
      manifest.schemeSha256 = "b".repeat(64);
      manifest.pageKeys = ["q:01", "s:01"];
      manifest.pairing = "paired";

      const runState = await tx.doc(RunStateDocToken, conv.id);
      runState.runId = "run-1";
      runState.status = "complete";
      runState.pageKeys = ["q:01", "s:01"];
      runState.pagesTotal = 2;
      runState.pagesDone = 2;

      const page = await tx.doc(PageAnalysisDoc, "run-1/q:01", "q:01");
      page.runId = "run-1";
      page.status = "committed";
      page.pageNumber = 1;
      page.transcript = "1. Define osmosis.";

      const unit = await tx.doc(GradableUnitDoc, "run-1/Q1", "Q1");
      unit.runId = "run-1";
      unit.unitId = "Q1";
      unit.questionText = "Define osmosis.";

      const manual = await tx.doc(ManualSchemeDoc, repairKey("run-1", "Q1"), repairKey("run-1", "Q1"));
      manual.questionSha256 = "a".repeat(64);
      manual.schemeSha256 = "b".repeat(64);
      manual.correction = {
        revision: "rev-1",
        content: { schemeText: "Movement of water molecules.", schemeMaxMarks: 2 },
        regions: [{ pageNumber: 1, box: [0, 0, 1, 1] }],
        requiresVisualGrading: false,
        entry: "text",
      };

      const ansSeed = { runId: "run-1", unitId: "Q1" };
      const ans = await tx.doc(AnswerDoc, answerKey(ansSeed), ansSeed);
      ans.current = {
        runId: "run-1",
        unitId: "Q1",
        revision: 1,
        text: "Movement of water across a semi-permeable membrane.",
        finalText: "Movement of water across a semi-permeable membrane.",
        answered: true,
        inputBasis: "typed",
        committedAt: 1_700_000_001_000,
      } as never;

      const draft = await tx.doc(AnswerDraftDoc, answerKey(ansSeed), ansSeed);
      draft.revision = 2;
      draft.text = "Draft text";

      const op = await tx.doc(OperationDoc);
      op.current = null;

      const gradeId = { runId: "run-1", unitId: "Q1", answerRevision: 1, gradingInputDigest: "c".repeat(64) };
      const grade = await tx.doc(GradeDoc, gradeKey(gradeId), gradeId);
      grade.state = "committed";
      grade.grade = {
        finalMarks: 2,
        maximumMarks: 2,
        items: [],
        committedAt: 1_700_000_002_000,
      } as never;

      await tx.appendEntry(conv.id, { kind: "spm.note", data: { text: "hi" } });
      await tx.appendEntry(conv.id, { kind: "spm.reset", head: "self" });
    }, ctx);
  } finally {
    await harness.close(ctx);
  }
}

describe("session-archive durable snapshot (SQLite)", () => {
  it("round-trips SQLite -> DurableSnapshot -> SQLite losslessly including head entries and manual repairs", async () => {
    const dir = await trackTempDir("yapexam-durable-rt-");
    const sqliteA = join(dir, "a.sqlite");
    const sqliteB = join(dir, "b.sqlite");

    await seedRichSqlite(sqliteA);

    const summaryA = await inspectSqliteDurableSummary(sqliteA);
    expect(summaryA).toEqual({ hasAnalysis: true, hasAnswersOrGrades: true });

    const snapFromSqlite = normalizeDurableSnapshotForArchive(await exportSqliteDurableSnapshot(sqliteA));
    validateSessionArchiveDurableSnapshot(snapFromSqlite, { allowStudentWork: true });
    expect(inspectDurableSnapshot(snapFromSqlite)).toEqual({
      runId: "run-1",
      status: "complete",
      hasAnalysis: true,
      hasAnswersOrGrades: true,
    });
    // Head entry maps cleanly to headConversationId
    expect(snapFromSqlite.stores.entries.some(e => "headConversationId" in (e as Record<string, unknown>))).toBe(true);

    await importSqliteDurableSnapshot(sqliteB, snapFromSqlite);

    const storageB = await openNodeSqliteStorage(sqliteB);
    const harnessB = await Harness.open(
      storageB,
      {
        models: () => ({}) as never,
        registry: createRegistry(),
        onReport: () => {},
      },
      ctx,
    );
    try {
      const manifest = await harnessB.snapshot(AnalysisManifestDoc, ctx);
      expect(manifest?.runId).toBe("run-1");
      expect(manifest?.status).toBe("complete");
      const manual = await harnessB.snapshot(ManualSchemeDoc, repairKey("run-1", "Q1"), ctx);
      expect(manual?.correction?.content.schemeMaxMarks).toBe(2);
      const draft = await harnessB.snapshot(AnswerDraftDoc, answerKey({ runId: "run-1", unitId: "Q1" }), ctx);
      expect(draft?.text).toBe("Draft text");
      const ans = await harnessB.snapshot(AnswerDoc, answerKey({ runId: "run-1", unitId: "Q1" }), ctx);
      expect(ans?.current?.finalText).toContain("semi-permeable");
    } finally {
      await harnessB.close(ctx);
    }
  });

  it("strips student answers, drafts, operations, and grades while keeping analysis intact", async () => {
    const dir = await trackTempDir("yapexam-durable-strip-");
    const sqliteA = join(dir, "a.sqlite");
    const sqliteStripped = join(dir, "stripped.sqlite");
    await seedRichSqlite(sqliteA);

    const raw = normalizeDurableSnapshotForArchive(await exportSqliteDurableSnapshot(sqliteA));
    const stripped = stripStudentWorkFromSnapshot(raw);
    validateSessionArchiveDurableSnapshot(stripped, { allowStudentWork: false });
    expect(inspectDurableSnapshot(stripped)).toEqual({
      runId: "run-1",
      status: "complete",
      hasAnalysis: true,
      hasAnswersOrGrades: false,
    });

    await importSqliteDurableSnapshot(sqliteStripped, stripped);
    expect(await inspectSqliteDurableSummary(sqliteStripped)).toEqual({
      hasAnalysis: true,
      hasAnswersOrGrades: false,
    });

    const storage = await openNodeSqliteStorage(sqliteStripped);
    const harness = await Harness.open(
      storage,
      {
        models: () => ({}) as never,
        registry: createRegistry(),
        onReport: () => {},
      },
      ctx,
    );
    try {
      expect((await harness.snapshot(AnalysisManifestDoc, ctx))?.runId).toBe("run-1");
      expect((await harness.snapshot(ManualSchemeDoc, repairKey("run-1", "Q1"), ctx))?.correction).not.toBeNull();
      expect(await harness.snapshot(AnswerDoc, answerKey({ runId: "run-1", unitId: "Q1" }), ctx)).toBeUndefined();
      expect(await harness.snapshot(AnswerDraftDoc, answerKey({ runId: "run-1", unitId: "Q1" }), ctx)).toBeUndefined();
    } finally {
      await harness.close(ctx);
    }
  });

  it("rejects tampered snapshots (unknown doc kinds, student work when disallowed, mismatched record_ids, non-JSON wrappers)", async () => {
    const dir = await trackTempDir("yapexam-durable-tamper-");
    const sqliteA = join(dir, "a.sqlite");
    await seedRichSqlite(sqliteA);
    const base = normalizeDurableSnapshotForArchive(await exportSqliteDurableSnapshot(sqliteA));

    // Student work present when allowStudentWork: false
    expect(() => validateSessionArchiveDurableSnapshot(base, { allowStudentWork: false })).toThrow();

    // Unknown document kind
    const unknownKind = structuredClone(base);
    const firstDoc = unknownKind.stores.documents[0] as Record<string, unknown>;
    firstDoc.kind = "evil.doc.kind";
    (firstDoc.record as Record<string, unknown>).kind = "evil.doc.kind";
    expect(() => validateSessionArchiveDurableSnapshot(unknownKind, { allowStudentWork: true })).toThrow();

    // Mismatched record_ids
    const missingRecordId = structuredClone(base);
    missingRecordId.stores.record_ids.pop();
    expect(() => validateSessionArchiveDurableSnapshot(missingRecordId, { allowStudentWork: true })).toThrow();

    // Synthetic __yapexamBytes wrapper rejected
    const withWrapper = structuredClone(base);
    (withWrapper.stores.document_revisions[0] as Record<string, unknown>).content = {
      __yapexamBytes: "AA==",
      type: "bytes",
    };
    expect(() => validateSessionArchiveDurableSnapshot(withWrapper, { allowStudentWork: true })).toThrow();
  });
});
