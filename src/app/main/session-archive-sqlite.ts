/**
 * Desktop-only SQLite ↔ DurableSnapshot v1 conversion for `.yapexam` session archives.
 *
 * Uses `node:sqlite` (`DatabaseSync`) and stays behind Desktop `ShellHost.sessionArchive`
 * so mobile bundles never import `node:sqlite`.
 */

import { DatabaseSync } from "node:sqlite";
import { rm } from "node:fs/promises";
import { apply } from "@earendil-works/chord/delta";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { loadDurable } from "./durable.js";
import {
  hasMaterializedStudentWork,
  object,
  validateDurableIdbSnapshot,
  type DurableSnapshot,
} from "./durable-snapshot.js";

function materializeSqliteRevisions(
  db: DatabaseSync,
  documentId: number,
): unknown {
  const rows = db
    .prepare("SELECT seq, kind, content FROM document_revisions WHERE document_id = ? ORDER BY seq ASC")
    .all(documentId) as { seq: number; kind: string; content: string }[];
  let lastBaseIndex = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]!.kind === "base") {
      lastBaseIndex = i;
      break;
    }
  }
  if (lastBaseIndex === -1) return undefined;
  let value: unknown = JSON.parse(rows[lastBaseIndex]!.content);
  for (let i = lastBaseIndex + 1; i < rows.length; i++) {
    const rev = rows[i]!;
    if (rev.kind === "delta") value = apply(value as never, JSON.parse(rev.content) as never);
  }
  return value;
}

/** Lightweight read-only SQLite probe for `session:exportPreview` (safe with open WAL handles). */
export async function inspectSqliteDurableSummary(
  storagePath: string,
): Promise<{ readonly hasAnalysis: boolean; readonly hasAnswersOrGrades: boolean }> {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(storagePath, { readOnly: true });
  } catch {
    return { hasAnalysis: false, hasAnswersOrGrades: false };
  }
  try {
    db.exec("BEGIN DEFERRED");
    try {
      const manifestRow = db
        .prepare(
          "SELECT id FROM documents WHERE scope_kind = 'session' AND owner_id = 0 AND kind = 'spm.analysis.manifest' AND retired_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1",
        )
        .get() as { id: number } | undefined;
      if (!manifestRow) {
        db.exec("COMMIT");
        return { hasAnalysis: false, hasAnswersOrGrades: false };
      }
      const manifest = materializeSqliteRevisions(db, manifestRow.id);
      const hasAnalysis = Boolean(
        object(manifest) &&
          typeof manifest.runId === "string" &&
          manifest.runId &&
          typeof manifest.status === "string" &&
          manifest.status !== "not_started",
      );
      if (!hasAnalysis) {
        db.exec("COMMIT");
        return { hasAnalysis: false, hasAnswersOrGrades: false };
      }

      let hasAnswersOrGrades = false;
      const studentDocs = db
        .prepare(
          "SELECT id, kind FROM documents WHERE scope_kind = 'session' AND owner_id = 0 AND kind IN ('spm.voice.answer', 'spm.voice.answer-draft', 'spm.grading.grade') AND retired_at IS NULL",
        )
        .all() as { id: number; kind: string }[];
      for (const row of studentDocs) {
        const value = materializeSqliteRevisions(db, row.id);
        if (hasMaterializedStudentWork(row.kind, value)) {
          hasAnswersOrGrades = true;
          break;
        }
      }
      db.exec("COMMIT");
      return { hasAnalysis, hasAnswersOrGrades };
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw error;
    }
  } finally {
    db.close();
  }
}

/** Export a SQLite `analysis-v5.sqlite` database into a canonical 8-store `DurableSnapshot` v1. */
export async function exportSqliteDurableSnapshot(storagePath: string): Promise<DurableSnapshot> {
  const db = new DatabaseSync(storagePath, { readOnly: true });
  try {
    db.exec("BEGIN DEFERRED");
    try {
      const metaRow = db
        .prepare("SELECT next_id, next_seq FROM durable_metadata WHERE singleton = 1")
        .get() as { next_id: string; next_seq: number } | undefined;
      if (!metaRow) throw new Error("Durable SQLite metadata is missing.");
      const nextId = Number(metaRow.next_id);
      const nextSeq = Number(metaRow.next_seq);
      if (!Number.isSafeInteger(nextId) || nextId <= 0 || !Number.isSafeInteger(nextSeq) || nextSeq <= 0) {
        throw new Error("Invalid durable SQLite watermark.");
      }

      const recordIds = (
        db.prepare("SELECT id, record_type FROM record_ids ORDER BY id ASC").all() as {
          id: number;
          record_type: string;
        }[]
      ).map(row => ({ id: row.id, recordType: row.record_type }));

      const conversations = (
        db
          .prepare("SELECT id, owner_conversation_id, owner_task_id, record FROM conversations ORDER BY id ASC")
          .all() as {
          id: number;
          owner_conversation_id: number | null;
          owner_task_id: number | null;
          record: string;
        }[]
      ).map(row => ({
        id: row.id,
        ...(row.owner_conversation_id !== null ? { ownerConversationId: row.owner_conversation_id } : {}),
        ...(row.owner_task_id !== null ? { ownerTaskId: row.owner_task_id } : {}),
        record: JSON.parse(row.record),
      }));

      const entries = (
        db
          .prepare("SELECT id, conversation_id, head, commit_seq, record FROM entries ORDER BY id ASC")
          .all() as {
          id: number;
          conversation_id: number;
          head: number | null;
          commit_seq: number;
          record: string;
        }[]
      ).map(row => {
        const record = JSON.parse(row.record) as Record<string, unknown>;
        const hasHead = row.head !== null || (record.head !== undefined && record.head !== null);
        return {
          id: row.id,
          conversationId: row.conversation_id,
          ...(hasHead ? { headConversationId: row.conversation_id } : {}),
          commitSeq: row.commit_seq,
          record,
        };
      });

      const tasks = (
        db
          .prepare("SELECT id, conversation_id, kind, status, abort_requested, background, record FROM tasks ORDER BY id ASC")
          .all() as {
          id: number;
          conversation_id: number;
          kind: string;
          status: string;
          abort_requested: number;
          background: number;
          record: string;
        }[]
      ).map(row => ({
        id: row.id,
        conversationId: row.conversation_id,
        kind: row.kind,
        status: row.status,
        abortRequested: row.abort_requested,
        background: row.background,
        record: JSON.parse(row.record),
      }));

      const submissions = (
        db
          .prepare("SELECT id, conversation_id, request_id, status, record FROM submissions ORDER BY id ASC")
          .all() as {
          id: number;
          conversation_id: number;
          request_id: string | null;
          status: string;
          record: string;
        }[]
      ).map(row => ({
        id: row.id,
        conversationId: row.conversation_id,
        ...(row.request_id !== null ? { requestId: row.request_id } : {}),
        status: row.status,
        record: JSON.parse(row.record),
      }));

      const documents = (
        db
          .prepare(
            "SELECT id, kind, family, key_value, scope_kind, owner_id, created_at, retired_at, record FROM documents ORDER BY id ASC",
          )
          .all() as {
          id: number;
          kind: string;
          family: number;
          key_value: string;
          scope_kind: string;
          owner_id: number;
          created_at: number;
          retired_at: number | null;
          record: string;
        }[]
      ).map(row => ({
        id: row.id,
        kind: row.kind,
        scopeKind: row.scope_kind,
        ownerId: row.owner_id,
        family: row.family,
        keyValue: row.key_value,
        createdAt: row.created_at,
        ...(row.retired_at !== null ? { retiredAt: row.retired_at } : {}),
        record: JSON.parse(row.record),
      }));

      const documentRevisions = (
        db
          .prepare("SELECT document_id, seq, kind, version, content FROM document_revisions ORDER BY document_id ASC, seq ASC")
          .all() as {
          document_id: number;
          seq: number;
          kind: string;
          version: number;
          content: string;
        }[]
      ).map(row => ({
        documentId: row.document_id,
        seq: row.seq,
        kind: row.kind,
        version: row.version,
        content: JSON.parse(row.content),
      }));

      db.exec("COMMIT");
      return {
        formatVersion: 1,
        dbVersion: 1,
        nextId,
        nextSeq,
        stores: {
          meta: [{ key: "state", nextId, nextSeq }],
          record_ids: recordIds,
          conversations,
          entries,
          tasks,
          submissions,
          documents,
          document_revisions: documentRevisions,
        },
      };
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw error;
    }
  } finally {
    db.close();
  }
}

/** Populate a fresh SQLite `analysis-v5.sqlite` file from a validated `DurableSnapshot` v1. */
export async function importSqliteDurableSnapshot(storagePath: string, raw: unknown): Promise<void> {
  const snapshot = validateDurableIdbSnapshot(raw);
  const durable = await loadDurable();
  const storage = await durable.openNodeSqliteStorage(storagePath);
  await storage.close(BACKGROUND_CONTEXT);

  const db = new DatabaseSync(storagePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE durable_metadata SET next_id = ?, next_seq = ? WHERE singleton = 1").run(
        String(snapshot.nextId),
        snapshot.nextSeq,
      );

      const insertRecordId = db.prepare("INSERT INTO record_ids (id, record_type) VALUES (?, ?)");
      for (const row of snapshot.stores.record_ids as { id: number; recordType: string }[]) {
        insertRecordId.run(row.id, row.recordType);
      }

      const insertConversation = db.prepare(
        "INSERT INTO conversations (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)",
      );
      for (const row of snapshot.stores.conversations as {
        id: number;
        ownerConversationId?: number;
        ownerTaskId?: number;
        record: unknown;
      }[]) {
        insertConversation.run(
          row.id,
          row.ownerConversationId ?? null,
          row.ownerTaskId ?? null,
          JSON.stringify(row.record),
        );
      }

      const insertEntry = db.prepare(
        "INSERT INTO entries (id, conversation_id, head, commit_seq, record) VALUES (?, ?, ?, ?, ?)",
      );
      for (const row of snapshot.stores.entries as {
        id: number;
        conversationId: number;
        headConversationId?: number;
        commitSeq: number;
        record: Record<string, unknown>;
      }[]) {
        const head = typeof row.record.head === "number" ? row.record.head : null;
        insertEntry.run(row.id, row.conversationId, head, row.commitSeq, JSON.stringify(row.record));
      }

      const insertTask = db.prepare(
        "INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record) VALUES (?, ?, ?, ?, ?, ?, ?)",
      );
      for (const row of snapshot.stores.tasks as {
        id: number;
        conversationId: number;
        kind: string;
        status: string;
        abortRequested: number;
        background: number;
        record: unknown;
      }[]) {
        insertTask.run(
          row.id,
          row.conversationId,
          row.kind,
          row.status,
          row.abortRequested,
          row.background,
          JSON.stringify(row.record),
        );
      }

      const insertSubmission = db.prepare(
        "INSERT INTO submissions (id, conversation_id, request_id, status, record) VALUES (?, ?, ?, ?, ?)",
      );
      for (const row of snapshot.stores.submissions as {
        id: number;
        conversationId: number;
        requestId?: string;
        status: string;
        record: unknown;
      }[]) {
        insertSubmission.run(row.id, row.conversationId, row.requestId ?? null, row.status, JSON.stringify(row.record));
      }

      const insertDocument = db.prepare(
        "INSERT INTO documents (id, kind, family, key_value, scope_kind, owner_id, created_at, retired_at, record) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const row of snapshot.stores.documents as {
        id: number;
        kind: string;
        family: number;
        keyValue: string;
        scopeKind: string;
        ownerId: number;
        createdAt: number;
        retiredAt?: number;
        record: unknown;
      }[]) {
        insertDocument.run(
          row.id,
          row.kind,
          row.family,
          row.keyValue,
          row.scopeKind,
          row.ownerId,
          row.createdAt,
          row.retiredAt ?? null,
          JSON.stringify(row.record),
        );
      }

      const insertRevision = db.prepare(
        "INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, ?, ?, ?)",
      );
      for (const row of snapshot.stores.document_revisions as {
        documentId: number;
        seq: number;
        kind: string;
        version: number;
        content: unknown;
      }[]) {
        insertRevision.run(row.documentId, row.seq, row.kind, row.version, JSON.stringify(row.content));
      }

      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw error;
    }

    // Flush WAL and switch to rollback mode so no -wal/-shm sidecars linger across atomic rename.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.exec("PRAGMA journal_mode = DELETE");
    const check = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined;
    if (check?.integrity_check !== "ok") {
      throw new Error("Imported SQLite database failed integrity check.");
    }
  } finally {
    db.close();
  }
  await Promise.all([
    rm(`${storagePath}-wal`, { force: true }).catch(() => undefined),
    rm(`${storagePath}-shm`, { force: true }).catch(() => undefined),
  ]);
}
