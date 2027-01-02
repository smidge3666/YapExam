/**
 * Backend-neutral Pi Durable 8-store snapshot validation, inspection, and selective stripping.
 *
 * Shared by Android SAF backup, Web sample paper, and portable `.yapexam` session archives.
 * Pure JS (no Node or storage-engine imports) so it stays mobile-bundle clean.
 */

import { apply } from "@earendil-works/chord/delta";
import { encodeBase64 } from "@shared/base64.js";

export const DURABLE_IDB_STORES = [
  "meta",
  "record_ids",
  "conversations",
  "entries",
  "tasks",
  "submissions",
  "documents",
  "document_revisions",
] as const;

export type DurableStoreName = (typeof DURABLE_IDB_STORES)[number];

export interface DurableIdbSnapshot {
  formatVersion: 1;
  dbVersion: 1;
  nextId: number;
  nextSeq: number;
  stores: Record<DurableStoreName, unknown[]>;
}

export type DurableSnapshot = DurableIdbSnapshot;

export const ANALYSIS_DOC_KINDS: ReadonlySet<string> = new Set([
  "pi.agent",
  "pi.inbox",
  "pi.live",
  "pi.provider",
  "pi.usage",
  "spm.analysis.page",
  "spm.analysis.pageAttempt",
  "spm.analysis.pageAttemptCursor",
  "spm.analysis.runState",
  "spm.analysis.gradableUnit",
  "spm.analysis.manifest",
  "spm.analysis.manualScheme",
  "spm.analysis.paperStructure",
]);

export const STUDENT_WORK_DOC_KINDS: ReadonlySet<string> = new Set([
  "spm.voice.answer",
  "spm.voice.answer-draft",
  "spm.voice.operation",
  "spm.grading.grade",
  "spm.grading.clear",
]);

export const ANALYSIS_TASK_KINDS: ReadonlySet<string> = new Set([
  "spm.analysis.page",
  "spm.analysis.pageBatch",
  "spm.analysis.paperStructure",
]);

export const STUDENT_WORK_TASK_KINDS: ReadonlySet<string> = new Set([
  "spm.voice.format",
  "spm.grading.grade",
]);

const VALID_RECORD_TYPES = new Set(["conversation", "entry", "task", "submission", "document"]);
const VALID_TASK_STATUSES = new Set(["pending", "running", "waiting", "sleeping", "completing", "terminal"]);
const VALID_SUBMISSION_STATUSES = new Set(["queued", "placed", "done", "unanswered"]);
const VALID_SCOPE_KINDS = new Set(["session", "conversation", "task"]);

function invalid(message = "Invalid analysis backup."): never {
  throw new Error(message);
}

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function nonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function transform(value: unknown, decode: boolean, depth = 0): unknown {
  if (depth > 128) return invalid();
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value;
  }
  if (!decode) {
    if (value === undefined) return { __yapexamUndefined: true };
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
      return {
        __yapexamBytes: encodeBase64(new Uint8Array(value)),
        type: value instanceof ArrayBuffer ? "buffer" : "bytes",
      };
    }
  }
  if (Array.isArray(value)) return value.map(v => transform(v, decode, depth + 1));
  if (!object(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalid();
  const entries = Object.entries(value);
  if (entries.some(([key]) => key.startsWith("__yapexam"))) {
    if (decode && entries.length === 1 && value.__yapexamUndefined === true) return undefined;
    if (
      decode &&
      entries.length === 2 &&
      typeof value.__yapexamBytes === "string" &&
      (value.type === "bytes" || value.type === "buffer")
    ) {
      const bytes = Uint8Array.from(atob(value.__yapexamBytes), ch => ch.charCodeAt(0));
      if (encodeBase64(bytes) !== value.__yapexamBytes) return invalid();
      return value.type === "bytes" ? bytes : bytes.buffer;
    }
    return invalid();
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, transform(v, decode, depth + 1)]));
}

/** Reject any non-JSON value or synthetic `__yapexam*` wrapper (keeps SQLite ↔ IndexedDB lossless). */
function assertPureJson(value: unknown, depth = 0): void {
  if (depth > 128) invalid("Invalid analysis snapshot.");
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertPureJson(item, depth + 1);
    return;
  }
  if (!object(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    invalid("Invalid analysis snapshot.");
  }
  for (const [key, item] of Object.entries(value)) {
    if (key.startsWith("__yapexam")) invalid("Invalid analysis snapshot.");
    assertPureJson(item, depth + 1);
  }
}

export function watermark(state: unknown): { nextId: number; nextSeq: number } {
  if (!object(state) || state.key !== "state" || !positive(state.nextId) || !positive(state.nextSeq)) return invalid();
  return { nextId: state.nextId, nextSeq: state.nextSeq };
}

export function validateDurableIdbSnapshot(raw: unknown): DurableIdbSnapshot {
  if (
    !object(raw) ||
    raw.formatVersion !== 1 ||
    raw.dbVersion !== 1 ||
    !object(raw.stores) ||
    Object.keys(raw.stores).length !== DURABLE_IDB_STORES.length
  ) {
    return invalid();
  }
  for (const store of DURABLE_IDB_STORES) {
    const rows = raw.stores[store];
    if (!Array.isArray(rows)) return invalid();
    const seen = new Set<string>();
    for (const row of rows) {
      if (!object(row)) return invalid();
      transform(row, true);
      if (store === "meta") continue;
      if (store === "document_revisions" ? !positive(row.documentId) || !positive(row.seq) : !positive(row.id)) {
        return invalid();
      }
      const key = store === "document_revisions" ? row.documentId + "/" + row.seq : String(row.id);
      if (seen.has(key)) return invalid();
      seen.add(key);
    }
  }
  const meta = raw.stores.meta as unknown[];
  const mark = watermark(meta[0]);
  if (meta.length !== 1 || raw.nextId !== mark.nextId || raw.nextSeq !== mark.nextSeq) return invalid();
  return raw as unknown as DurableIdbSnapshot;
}

/** Normalize an IndexedDB or SQLite snapshot into pure JSON (stripping undefined object properties). */
export function normalizeDurableSnapshotForArchive(snapshot: DurableSnapshot): DurableSnapshot {
  return JSON.parse(JSON.stringify(transform(snapshot, true))) as DurableSnapshot;
}

function asDocAddressKey(doc: Record<string, unknown>): string {
  return JSON.stringify([doc.kind, doc.scopeKind, doc.ownerId, doc.family, doc.keyValue]);
}

function checkRecordOwner(scope: unknown, scopeKind: unknown, ownerId: unknown): boolean {
  if (!object(scope) || typeof scopeKind !== "string" || !VALID_SCOPE_KINDS.has(scopeKind) || scope.kind !== scopeKind) {
    return false;
  }
  if (scopeKind === "session") return ownerId === 0;
  if (scopeKind === "conversation") return positive(ownerId) && scope.conversationId === ownerId;
  if (scopeKind === "task") return positive(ownerId) && scope.taskId === ownerId;
  return false;
}

/**
 * Strict fail-closed validation of `analysis.json` inside a `.yapexam` session archive.
 * Verifies JSON purity, allowlisted `spm.*` kinds, index-column parity with `record`,
 * `record_ids` bijection, watermarks (`id < nextId`, `seq < nextSeq`), and document revisions.
 */
export function validateSessionArchiveDurableSnapshot(
  raw: unknown,
  options: { readonly allowStudentWork: boolean },
): DurableSnapshot {
  assertPureJson(raw);
  const snapshot = validateDurableIdbSnapshot(raw);
  const { nextId, nextSeq } = snapshot;

  const expectedRecordIds = new Map<number, string>();
  const actualRecordIds = new Map<number, string>();

  for (const row of snapshot.stores.record_ids) {
    const r = row as Record<string, unknown>;
    if (
      !positive(r.id) ||
      r.id >= nextId ||
      typeof r.recordType !== "string" ||
      !VALID_RECORD_TYPES.has(r.recordType) ||
      Object.keys(r).length !== 2
    ) {
      invalid("Invalid record_ids entry in analysis snapshot.");
    }
    actualRecordIds.set(r.id, r.recordType);
  }

  for (const row of snapshot.stores.conversations) {
    const r = row as Record<string, unknown>;
    if (!positive(r.id) || r.id >= nextId || !object(r.record) || r.record.id !== r.id) {
      invalid("Invalid conversation row in analysis snapshot.");
    }
    const owner = r.record.owner;
    if (owner === undefined) {
      if ("ownerConversationId" in r || "ownerTaskId" in r) invalid("Mismatched conversation owner index.");
    } else {
      if (
        !object(owner) ||
        !positive(owner.conversationId) ||
        !positive(owner.taskId) ||
        r.ownerConversationId !== owner.conversationId ||
        r.ownerTaskId !== owner.taskId
      ) {
        invalid("Mismatched conversation owner index.");
      }
    }
    expectedRecordIds.set(r.id, "conversation");
  }

  for (const row of snapshot.stores.entries) {
    const r = row as Record<string, unknown>;
    if (
      !positive(r.id) ||
      r.id >= nextId ||
      !positive(r.conversationId) ||
      !positive(r.commitSeq) ||
      r.commitSeq >= nextSeq ||
      !object(r.record) ||
      r.record.id !== r.id ||
      r.record.conversationId !== r.conversationId
    ) {
      invalid("Invalid entry row in analysis snapshot.");
    }
    const hasHead = r.record.head !== undefined && r.record.head !== null;
    if (hasHead) {
      if (r.headConversationId !== r.conversationId) invalid("Mismatched entry headConversationId.");
    } else if ("headConversationId" in r) {
      invalid("Unexpected headConversationId on non-head entry.");
    }
    expectedRecordIds.set(r.id, "entry");
  }

  for (const row of snapshot.stores.tasks) {
    const r = row as Record<string, unknown>;
    if (
      !positive(r.id) ||
      r.id >= nextId ||
      !positive(r.conversationId) ||
      typeof r.kind !== "string" ||
      typeof r.status !== "string" ||
      !VALID_TASK_STATUSES.has(r.status) ||
      (r.abortRequested !== 0 && r.abortRequested !== 1) ||
      (r.background !== 0 && r.background !== 1) ||
      !object(r.record) ||
      r.record.id !== r.id ||
      r.record.conversationId !== r.conversationId ||
      r.record.kind !== r.kind ||
      !object(r.record.state) ||
      r.record.state.status !== r.status ||
      Boolean(r.record.abortRequested) !== Boolean(r.abortRequested) ||
      Boolean(r.record.background) !== Boolean(r.background)
    ) {
      invalid("Invalid task row in analysis snapshot.");
    }
    const allowedTask = ANALYSIS_TASK_KINDS.has(r.kind) || (options.allowStudentWork && STUDENT_WORK_TASK_KINDS.has(r.kind));
    if (!allowedTask) invalid("Unsupported task kind in analysis snapshot.");
    expectedRecordIds.set(r.id, "task");
  }

  for (const row of snapshot.stores.submissions) {
    const r = row as Record<string, unknown>;
    if (
      !positive(r.id) ||
      r.id >= nextId ||
      !positive(r.conversationId) ||
      typeof r.status !== "string" ||
      !VALID_SUBMISSION_STATUSES.has(r.status) ||
      !object(r.record) ||
      r.record.id !== r.id ||
      r.record.conversationId !== r.conversationId ||
      r.record.status !== r.status
    ) {
      invalid("Invalid submission row in analysis snapshot.");
    }
    if (r.record.requestId === undefined) {
      if ("requestId" in r) invalid("Unexpected submission requestId.");
    } else if (typeof r.record.requestId !== "string" || r.requestId !== r.record.requestId) {
      invalid("Mismatched submission requestId.");
    }
    expectedRecordIds.set(r.id, "submission");
  }

  const documentIds = new Set<number>();
  const liveAddresses = new Set<string>();
  for (const row of snapshot.stores.documents) {
    const r = row as Record<string, unknown>;
    if (
      !positive(r.id) ||
      r.id >= nextId ||
      typeof r.kind !== "string" ||
      (r.family !== 0 && r.family !== 1) ||
      typeof r.keyValue !== "string" ||
      !nonNegative(r.ownerId) ||
      !positive(r.createdAt) ||
      r.createdAt >= nextSeq ||
      !object(r.record) ||
      r.record.id !== r.id ||
      r.record.kind !== r.kind ||
      r.record.createdAt !== r.createdAt
    ) {
      invalid("Invalid document row in analysis snapshot.");
    }
    const allowedDoc = ANALYSIS_DOC_KINDS.has(r.kind) || (options.allowStudentWork && STUDENT_WORK_DOC_KINDS.has(r.kind));
    if (!allowedDoc) invalid("Unsupported document kind in analysis snapshot.");
    if (!checkRecordOwner(r.record.scope, r.scopeKind, r.ownerId)) {
      invalid("Mismatched document scope in analysis snapshot.");
    }
    const expectedFamily = r.record.key === undefined ? 0 : 1;
    const expectedKey = r.record.key === undefined ? "" : r.record.key;
    if (r.family !== expectedFamily || r.keyValue !== expectedKey) {
      invalid("Mismatched document family/key in analysis snapshot.");
    }
    if (r.record.retiredAt === undefined) {
      if ("retiredAt" in r) invalid("Unexpected retiredAt on active document.");
      const addr = asDocAddressKey(r);
      if (liveAddresses.has(addr)) invalid("Duplicate active document address in analysis snapshot.");
      liveAddresses.add(addr);
    } else {
      if (
        !positive(r.record.retiredAt) ||
        r.record.retiredAt < r.createdAt ||
        r.record.retiredAt >= nextSeq ||
        r.retiredAt !== r.record.retiredAt
      ) {
        invalid("Invalid retiredAt on document in analysis snapshot.");
      }
    }
    documentIds.add(r.id);
    expectedRecordIds.set(r.id, "document");
  }

  // Exact bijection between record_ids and the 5 entity tables.
  if (actualRecordIds.size !== expectedRecordIds.size) {
    invalid("record_ids does not match stored records in analysis snapshot.");
  }
  for (const [id, type] of expectedRecordIds) {
    if (actualRecordIds.get(id) !== type) {
      invalid("record_ids mismatch in analysis snapshot.");
    }
  }

  // Every revision must reference a known document and have valid seq/kind/version.
  const revisionsByDoc = new Map<number, { seq: number; kind: string; version: number }[]>();
  for (const row of snapshot.stores.document_revisions) {
    const r = row as Record<string, unknown>;
    if (
      !positive(r.documentId) ||
      !documentIds.has(r.documentId) ||
      !positive(r.seq) ||
      r.seq >= nextSeq ||
      (r.kind !== "base" && r.kind !== "delta") ||
      !positive(r.version) ||
      !("content" in r)
    ) {
      invalid("Invalid document_revisions row in analysis snapshot.");
    }
    let list = revisionsByDoc.get(r.documentId);
    if (!list) revisionsByDoc.set(r.documentId, (list = []));
    list.push({ seq: r.seq, kind: r.kind, version: r.version });
  }
  for (const list of revisionsByDoc.values()) {
    list.sort((a, b) => a.seq - b.seq);
    // Every delta must follow a base of the same version.
    let baseVersion: number | null = null;
    for (const rev of list) {
      if (rev.kind === "base") baseVersion = rev.version;
      else if (baseVersion === null || rev.version !== baseVersion) {
        invalid("Document delta lacks matching base revision in analysis snapshot.");
      }
    }
  }

  return snapshot;
}

/** Remove all student answers, drafts, voice operations, grades, clears, and voice/grading tasks. */
export function stripStudentWorkFromSnapshot(snapshot: DurableSnapshot): DurableSnapshot {
  const strippedTaskIds = new Set<number>();
  const tasks = snapshot.stores.tasks.filter(row => {
    const r = row as Record<string, unknown>;
    if (typeof r.kind === "string" && STUDENT_WORK_TASK_KINDS.has(r.kind)) {
      if (typeof r.id === "number") strippedTaskIds.add(r.id);
      return false;
    }
    return true;
  });

  const strippedDocIds = new Set<number>();
  const documents = snapshot.stores.documents.filter(row => {
    const r = row as Record<string, unknown>;
    const isStudentDoc = typeof r.kind === "string" && STUDENT_WORK_DOC_KINDS.has(r.kind);
    const isOwnedByStrippedTask = r.scopeKind === "task" && typeof r.ownerId === "number" && strippedTaskIds.has(r.ownerId);
    if (isStudentDoc || isOwnedByStrippedTask) {
      if (typeof r.id === "number") strippedDocIds.add(r.id);
      return false;
    }
    return true;
  });

  const document_revisions = snapshot.stores.document_revisions.filter(row => {
    const r = row as Record<string, unknown>;
    return !(typeof r.documentId === "number" && strippedDocIds.has(r.documentId));
  });

  const record_ids = snapshot.stores.record_ids.filter(row => {
    const r = row as Record<string, unknown>;
    const id = r.id;
    return !(typeof id === "number" && (strippedTaskIds.has(id) || strippedDocIds.has(id)));
  });

  return {
    formatVersion: snapshot.formatVersion,
    dbVersion: snapshot.dbVersion,
    nextId: snapshot.nextId,
    nextSeq: snapshot.nextSeq,
    stores: {
      meta: [...snapshot.stores.meta],
      record_ids,
      conversations: [...snapshot.stores.conversations],
      entries: [...snapshot.stores.entries],
      tasks,
      submissions: [...snapshot.stores.submissions],
      documents,
      document_revisions,
    },
  };
}

/** Materialize the current value of one document ID from a snapshot's `document_revisions`. */
export function materializeDocumentFromSnapshot(snapshot: DurableSnapshot, documentId: number): unknown | undefined {
  const revisions = snapshot.stores.document_revisions
    .filter(row => (row as Record<string, unknown>).documentId === documentId)
    .map(row => row as { seq: number; kind: string; version: number; content: unknown })
    .sort((a, b) => a.seq - b.seq);
  let lastBaseIndex = -1;
  for (let i = revisions.length - 1; i >= 0; i--) {
    if (revisions[i]!.kind === "base") {
      lastBaseIndex = i;
      break;
    }
  }
  if (lastBaseIndex === -1) return undefined;
  let value = revisions[lastBaseIndex]!.content;
  for (let i = lastBaseIndex + 1; i < revisions.length; i++) {
    const rev = revisions[i]!;
    if (rev.kind === "delta") value = apply(value as never, rev.content as never);
  }
  return value;
}

export function hasMaterializedStudentWork(kind: string, value: unknown): boolean {
  if (!object(value)) return false;
  if (kind === "spm.voice.answer") {
    return value.current !== null || (Array.isArray(value.receipts) && value.receipts.length > 0);
  }
  if (kind === "spm.voice.answer-draft") {
    const text = typeof value.text === "string" ? value.text.trim() : "";
    const ink = Array.isArray(value.ink) ? value.ink.length : 0;
    return text.length > 0 || ink > 0 || value.voice !== undefined;
  }
  if (kind === "spm.grading.grade") {
    return value.grade !== null || value.state === "committed";
  }
  return false;
}

export interface DurableSnapshotSummary {
  readonly runId: string | null;
  readonly status: string | null;
  readonly hasAnalysis: boolean;
  readonly hasAnswersOrGrades: boolean;
}

export function inspectDurableSnapshot(snapshot: DurableSnapshot): DurableSnapshotSummary {
  let runId: string | null = null;
  let status: string | null = null;
  let hasAnswersOrGrades = false;

  for (const row of snapshot.stores.documents) {
    const r = row as Record<string, unknown>;
    if (r.retiredAt !== undefined) continue;
    if (r.kind === "spm.analysis.manifest" && typeof r.id === "number") {
      const value = materializeDocumentFromSnapshot(snapshot, r.id);
      if (object(value)) {
        runId = typeof value.runId === "string" ? value.runId : null;
        status = typeof value.status === "string" ? value.status : null;
      }
    } else if (
      !hasAnswersOrGrades &&
      typeof r.kind === "string" &&
      (r.kind === "spm.voice.answer" || r.kind === "spm.voice.answer-draft" || r.kind === "spm.grading.grade") &&
      typeof r.id === "number"
    ) {
      const value = materializeDocumentFromSnapshot(snapshot, r.id);
      if (hasMaterializedStudentWork(r.kind, value)) hasAnswersOrGrades = true;
    }
  }

  const hasAnalysis = Boolean(runId && status && status !== "not_started");
  return { runId, status, hasAnalysis, hasAnswersOrGrades };
}
