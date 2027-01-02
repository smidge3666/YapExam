import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import { apply } from "@earendil-works/chord/delta";
import {
  DURABLE_IDB_STORES,
  hasMaterializedStudentWork,
  object,
  transform,
  validateDurableIdbSnapshot,
  watermark,
  type DurableIdbSnapshot,
} from "../../app/main/durable-snapshot.js";

export { DURABLE_IDB_STORES, object, validateDurableIdbSnapshot, type DurableIdbSnapshot };

function invalid(): never { throw new Error("Invalid analysis backup."); }

export function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export function completed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Storage transaction aborted."));
  });
}
async function openExisting(name: string, factory: IDBFactory) {
  const request = factory.open(name, 1);
  request.onupgradeneeded = () => request.transaction!.abort();
  const db = await result(request);
  if (db.objectStoreNames.length !== DURABLE_IDB_STORES.length ||
      DURABLE_IDB_STORES.some(store => !db.objectStoreNames.contains(store))) {
    db.close();
    invalid();
  }
  return db;
}
export async function readDurableIdbWatermark(name: string, factory: IDBFactory) {
  const db = await openExisting(name, factory);
  try { return watermark(await result(db.transaction("meta").objectStore("meta").get("state"))); }
  finally { db.close(); }
}

async function materializeIdbDocument(revisionsStore: IDBObjectStore, documentId: number): Promise<unknown> {
  const range = IDBKeyRange.bound([documentId, 0], [documentId, Number.MAX_SAFE_INTEGER]);
  const revisions = (await result(revisionsStore.getAll(range))) as { seq: number; kind: string; content: unknown }[];
  revisions.sort((a, b) => a.seq - b.seq);
  let lastBaseIndex = -1;
  for (let i = revisions.length - 1; i >= 0; i--) {
    if (revisions[i]!.kind === "base") { lastBaseIndex = i; break; }
  }
  if (lastBaseIndex === -1) return undefined;
  let value = revisions[lastBaseIndex]!.content;
  for (let i = lastBaseIndex + 1; i < revisions.length; i++) {
    const rev = revisions[i]!;
    if (rev.kind === "delta") value = apply(value as never, rev.content as never);
  }
  return value;
}

/** Lightweight export-preview probe: reads only manifest + student-work docs without dumping the whole DB. */
export async function inspectDurableIdbSummary(
  name: string,
  factory: IDBFactory,
): Promise<{ readonly hasAnalysis: boolean; readonly hasAnswersOrGrades: boolean }> {
  let db: IDBDatabase;
  try {
    db = await openExisting(name, factory);
  } catch {
    return { hasAnalysis: false, hasAnswersOrGrades: false };
  }
  try {
    const tx = db.transaction(["documents", "document_revisions"], "readonly");
    const docs = tx.objectStore("documents");
    const revisions = tx.objectStore("document_revisions");
    const byScopeKind = docs.index("documents_by_scope_kind");

    const readScopeKind = (kind: string) =>
      result(byScopeKind.getAll(IDBKeyRange.bound(["session", 0, kind, 0], ["session", 0, kind, Number.MAX_SAFE_INTEGER]))) as Promise<
        { id: number; kind: string; retiredAt?: number }[]
      >;

    let hasAnalysis = false;
    for (const row of await readScopeKind("spm.analysis.manifest")) {
      if (row.retiredAt !== undefined) continue;
      const value = await materializeIdbDocument(revisions, row.id);
      if (object(value) && typeof value.runId === "string" && value.runId && typeof value.status === "string" && value.status !== "not_started") {
        hasAnalysis = true;
        break;
      }
    }

    let hasAnswersOrGrades = false;
    if (hasAnalysis) {
      for (const kind of ["spm.voice.answer", "spm.voice.answer-draft", "spm.grading.grade"] as const) {
        if (hasAnswersOrGrades) break;
        for (const row of await readScopeKind(kind)) {
          if (row.retiredAt !== undefined) continue;
          const value = await materializeIdbDocument(revisions, row.id);
          if (hasMaterializedStudentWork(kind, value)) {
            hasAnswersOrGrades = true;
            break;
          }
        }
      }
    }
    return { hasAnalysis, hasAnswersOrGrades };
  } finally {
    db.close();
  }
}

export async function exportDurableIdb(name: string, factory: IDBFactory): Promise<DurableIdbSnapshot> {
  const db = await openExisting(name, factory);
  try {
    const tx = db.transaction([...DURABLE_IDB_STORES]);
    const rows = await Promise.all(DURABLE_IDB_STORES.map(async store =>
      [store, (await result(tx.objectStore(store).getAll())).map(v => transform(v, false))] as const));
    const stores = Object.fromEntries(rows) as DurableIdbSnapshot["stores"];
    return { formatVersion: 1, dbVersion: 1, ...watermark(stores.meta[0]), stores };
  } finally { db.close(); }
}
export async function importDurableIdb(name: string, raw: unknown, factory: IDBFactory) {
  const snapshot = validateDurableIdbSnapshot(raw);
  await IndexedDbStorage.delete(name, { indexedDB: factory });
  await (await IndexedDbStorage.open(name, { indexedDB: factory })).close(BACKGROUND_CONTEXT);
  const db = await openExisting(name, factory);
  try {
    const tx = db.transaction([...DURABLE_IDB_STORES], "readwrite");
    const done = completed(tx);
    try {
      tx.objectStore("meta").clear();
      for (const store of DURABLE_IDB_STORES) {
        const target = tx.objectStore(store);
        for (const row of snapshot.stores[store]) target.add(transform(row, true));
      }
    } catch (error) { tx.abort(); await done.catch(() => {}); throw error; }
    await done;
  } finally { db.close(); }
}
