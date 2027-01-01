import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import type { BackupHost, BackupStatus } from "@shared/backup-ipc.js";
import { validVisionPagesPerCall, validAnalysisImageFormat, validPageTimeoutSeconds, validVisionConcurrency, type AnalysisPreferences } from "@shared/analysis-preferences.js";
import { appError, E } from "@shared/errors.js";
import { STORAGE_KEYS } from "@shared/storage-keys.js";
import type { BackupNative } from "./backup-native.js";
import { completed, exportDurableIdb, importDurableIdb, object, readDurableIdbWatermark, result, validateDurableIdbSnapshot } from "./durable-backup.js";
import { MOBILE_DATA_ROOT, type MobileFsBackend } from "./fs-backend.js";

const snapshotPath = /^subjects\/([a-f0-9]{32})\/sessions\/([a-f0-9]{32})\/analysis-idb\.json$/;
const uiKeys = Object.values(STORAGE_KEYS).filter(key => key !== STORAGE_KEYS.updatePrefs);
const journalName = "yapexam-backup-restore-undo-v1";
function dbName(path: string) {
  const match = snapshotPath.exec(path);
  if (!match) throw new Error("Invalid session backup.");
  return "yapexam-v3-" + match[1] + "-" + match[2];
}
function prefs(storage: Storage) {
  const entries: Record<string, string> = {};
  for (const key of uiKeys) {
    const value = storage.getItem(key);
    if (value !== null) entries[key] = value;
  }
  return { version: 1, entries };
}
function validatePrefs(value: unknown) {
  if (!object(value) || value.version !== 1 || !object(value.entries) ||
    Object.entries(value.entries).some(([key, v]) => !(uiKeys as readonly string[]).includes(key) || typeof v !== "string")) {
    throw new Error("Invalid backup preferences.");
  }
  return value.entries as Record<string, string>;
}
function applyPrefs(storage: Storage, values: Record<string, string>) {
  for (const key of uiKeys) {
    if (key in values) storage.setItem(key, values[key]!);
    else storage.removeItem(key);
  }
}
function validateSettings(value: unknown) {
  if (!object(value) || value.version !== 1 || Object.keys(value).length !== ("visionPagesPerCall" in value ? 5 : 4) ||
    ("visionPagesPerCall" in value && !validVisionPagesPerCall(value.visionPagesPerCall)) ||
    !validPageTimeoutSeconds(value.pageTimeoutSeconds) || !validVisionConcurrency(value.visionConcurrency) ||
    !validAnalysisImageFormat(value.analysisImageFormat)) throw new Error("Invalid analysis settings.");
}

async function databaseExists(name: string, factory: IDBFactory) {
  // An orphan from a prior deletion can still occupy an incoming database name.
  const request = factory.open(name);
  let missing = false;
  request.onupgradeneeded = () => { missing = true; request.transaction!.abort(); };
  try { (await result(request)).close(); return true; }
  catch (error) { if (missing) return false; throw error; }
}

async function openUndo(factory: IDBFactory) {
  const request = factory.open(journalName, 1);
  request.onupgradeneeded = () => request.result.createObjectStore("undo");
  return result(request);
}
async function putUndo(db: IDBDatabase, key: string, value: unknown) {
  const tx = db.transaction("undo", "readwrite");
  tx.objectStore("undo").put(value, key);
  await completed(tx);
}
async function clearUndo(db: IDBDatabase) {
  const tx = db.transaction("undo", "readwrite");
  tx.objectStore("undo").clear();
  await completed(tx);
}
interface Undo { stageId: string; paths: string[]; preferences: Record<string, string> }

/** Native startup rolls back the filesystem first. Complete the same decision for
 * WebView storage before any session Harness or preference consumer is mounted. */
export async function recoverWebBackup(native: BackupNative, factory: IDBFactory, storage: Storage) {
  const db = await openUndo(factory);
  try {
    const undo: Undo | undefined = await result(db.transaction("undo").objectStore("undo").get("armed"));
    if (undo && (await native.backupGetCommitted()).stageId !== undo.stageId) {
      for (const path of undo.paths) {
        const snapshot = await result(db.transaction("undo").objectStore("undo").get(path));
        if (snapshot === null) await IndexedDbStorage.delete(dbName(path), { indexedDB: factory });
        else await importDurableIdb(dbName(path), snapshot, factory);
      }
      applyPrefs(storage, undo.preferences);
    }
    await clearUndo(db);
  } finally { db.close(); }
}

interface Context {
  active(): ReadonlySet<string>;
  busy(): boolean;
  hasPractice(): Promise<boolean | null>;
  close(): Promise<void>;
}
interface Options {
  native: BackupNative; fs: MobileFsBackend; factory: IDBFactory; storage: Storage; context(): Context;
  subjects(): Promise<readonly { id: string }[]>;
  sessions(subjectId: string): Promise<readonly { id: string }[]>;
  settings(): AnalysisPreferences;
  publish(status: BackupStatus): void;
  reload(): void;
}
export class MobileBackupService implements BackupHost {
  private timer?: ReturnType<typeof setTimeout>;
  private changes = 0;
  private synced = 0;
  private deferredKeys: string[] = [];
  private syncing?: Promise<BackupStatus>;
  private exclusive = false;
  private inFlight = 0;
  private mutations = 0;
  private changingFolder = false;
  private error?: string;
  private disposed = false;
  private marks = new Map<string, string>();
  constructor(private readonly o: Options) {}

  // Admission and restore share this synchronous gate, including requests whose
  // native or IDB operation has started but has not yet reported settlement.
  async invoke<T>(action: () => Promise<T>, mutation = false): Promise<T> {
    if (this.exclusive) throw appError(E.ANSWER_BUSY, "Restore is in progress.");
    this.inFlight++;
    if (mutation) this.mutations++;
    try {
      return await action();
    } finally { this.inFlight--; if (mutation) this.mutations--; }
  }
  private busy() { return appError(E.ANSWER_BUSY, "Stop active analysis, grading, or dictation before restoring from backup."); }
  markDirty() {
    this.changes++;
    this.schedule();
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.disposed) this.timer = setTimeout(() => this.syncOnPause(), 5000);
  }
  syncOnPause() {
    clearTimeout(this.timer);
    if (this.exclusive || this.disposed) return;
    if (this.synced === this.changes) {
      if (!this.deferredKeys.length) return;
      const active = this.o.context().active();
      if (this.deferredKeys.every(key => active.has(key))) {
        this.schedule();
        return;
      }
      this.changes++;
    }
    void this.sync(false).catch(() => {});
  }
  dispose() { this.disposed = true; clearTimeout(this.timer); }
  private async paths() {
    const paths = [];
    for (const subject of await this.o.subjects()) {
      for (const session of await this.o.sessions(subject.id)) {
        const dir = `subjects/${subject.id}/sessions/${session.id}`;
        if ((await this.o.fs.readdir(MOBILE_DATA_ROOT + "/" + dir)).includes("analysis-v5.sqlite")) {
          paths.push(dir + "/analysis-idb.json");
        }
      }
    }
    return paths;
  }
  private async hasLocalData() {
    if ((await this.o.subjects()).length > 0) return true;
    return await this.o.context().hasPractice() ?? (await this.o.native.backupHasPractice()).hasPractice;
  }
  ["backup:status"] = async (): Promise<BackupStatus> => {
    const status = await this.o.native.backupGetStatus();
    return { ...status, ...(this.error && status.state === "idle" ? { state: "error", lastError: this.error } : {}),
      pendingChanges: status.configured && (this.synced !== this.changes || this.deferredKeys.length > 0) };
  };
  ["backup:chooseFolder"] = async () => {
    const pick = await this.o.native.backupChooseFolder();
    if (!pick) return null;
    try { return { ...pick, localHasData: await this.hasLocalData() }; }
    catch (error) { await this.o.native.backupDiscardPick({ token: pick.token }); throw error; }
  };
  ["backup:discardPick"]: BackupHost["backup:discardPick"] = req => this.o.native.backupDiscardPick(req);
  ["backup:linkFolder"]: BackupHost["backup:linkFolder"] = async req => {
    if (this.exclusive || this.syncing || this.changingFolder) throw this.busy();
    this.changingFolder = true;
    try {
      if (req.mode === "overwrite_remote" && !await this.hasLocalData()) throw appError(E.INVALID, "Restore the existing backup on this device.");
      await this.o.native.backupLinkFolder(req);
      this.marks.clear();
      this.deferredKeys = [];
      this.changes++;
    } finally { this.changingFolder = false; }
    return this.sync(true);
  };
  ["backup:disconnect"] = async () => {
    if (this.exclusive || this.syncing || this.changingFolder) throw this.busy();
    this.changingFolder = true;
    try {
      const status = await this.o.native.backupDisconnect();
      this.marks.clear();
      this.deferredKeys = [];
      this.synced = this.changes;
      this.o.publish(status);
      return status;
    } finally { this.changingFolder = false; }
  };
  ["backup:syncNow"] = () => this.sync(true);
  private sync(manual: boolean) {
    if (this.exclusive || this.changingFolder) return Promise.reject(this.busy());
    if (this.syncing) return this.syncing;
    this.syncing = this.runSync(manual).catch(async err => {
      this.error = "Backup did not finish. Check storage and try again.";
      this.o.publish(await this["backup:status"]());
      throw err;
    }).finally(() => { this.syncing = undefined; });
    return this.syncing;
  }
  private async runSync(manual: boolean) {
    const generation = this.changes;
    const status = await this["backup:status"]();
    if (!status.configured || ["conflict", "permission_lost"].includes(status.state)) return status;
    if (this.mutations) { this.schedule(); return status; }
    this.error = undefined;
    if (!manual && this.synced === generation) return status;
    const nextMarks = new Map<string, string>();
    const deferred = [];
    const deferredKeys = [];
    for (const path of await this.paths()) {
      const m = snapshotPath.exec(path)!;
      const key = m[1] + "/" + m[2];
      if (this.o.context().active().has(key)) {
        deferred.push(path);
        deferredKeys.push(key);
        continue;
      }
      const name = dbName(path);
      const mark = await readDurableIdbWatermark(name, this.o.factory);
      let stamp = JSON.stringify(mark);
      if (stamp !== this.marks.get(path)) {
        const snapshot = await exportDurableIdb(name, this.o.factory);
        await this.o.native.backupWriteStagedFile({ path, text: JSON.stringify(snapshot) });
        stamp = JSON.stringify({ nextId: snapshot.nextId, nextSeq: snapshot.nextSeq });
      }
      nextMarks.set(path, stamp);
    }
    await this.o.native.backupWriteStagedFile({ path: "ui-preferences.json", text: JSON.stringify(prefs(this.o.storage)) });
    await this.o.native.backupWriteStagedFile({ path: "settings-preferences.json", text: JSON.stringify({ version: 1, ...this.o.settings() }) });
    const updated = await this.o.native.backupRunSync({ deferred });
    this.marks = nextMarks;
    this.synced = generation;
    this.deferredKeys = deferredKeys;
    if (updated.pendingChanges && !deferred.length) this.changes++;
    const pendingChanges = deferred.length > 0 || this.changes !== this.synced;
    if (pendingChanges) this.schedule();
    const result = { ...updated, pendingChanges };
    this.o.publish(result);
    return result;
  }

  ["backup:restore"]: BackupHost["backup:restore"] = async req => {
    if (req?.confirmedOverwriteLocal !== true) throw appError(E.INVALID, "Confirm replacement of local study data.");
    if (this.exclusive || this.changingFolder || this.syncing || this.inFlight || this.o.context().busy()) throw this.busy();
    this.exclusive = true;
    clearTimeout(this.timer);
    const { native, factory, storage } = this.o;
    let stageId: string | undefined;
    let closed = false;
    try {
      const staged = await native.backupStageRestore(req.token ? { token: req.token } : {});
      stageId = staged.stageId;
      const restoredPrefs = validatePrefs(JSON.parse(staged.uiPreferencesJson));
      validateSettings(JSON.parse(staged.settingsPreferencesJson));
      for (const path of staged.sessionIdbPaths) {
        dbName(path);
        validateDurableIdbSnapshot(JSON.parse((await native.backupReadStagedRestoreFile({ stageId, path })).text));
      }
      const old = await this.paths();
      if (this.o.context().busy()) throw this.busy();
      closed = true;
      await this.o.context().close();
      const oldPaths = new Set(old);
      const incoming = new Set(staged.sessionIdbPaths);
      const paths = [...new Set([...oldPaths, ...incoming])];
      const undo = await openUndo(factory);
      try {
        for (const path of paths) {
          await putUndo(undo, path, oldPaths.has(path) || await databaseExists(dbName(path), factory) ? await exportDurableIdb(dbName(path), factory) : null);
        }
        await putUndo(undo, "armed", { stageId, paths, preferences: prefs(storage).entries } satisfies Undo);
      } finally { undo.close(); }
      await native.backupPrepareSwap({ stageId });
      for (const path of staged.sessionIdbPaths) {
        const { text } = await native.backupReadStagedRestoreFile({ stageId, path });
        await importDurableIdb(dbName(path), JSON.parse(text), factory);
      }
      for (const path of old) if (!incoming.has(path)) await IndexedDbStorage.delete(dbName(path), { indexedDB: factory });
      applyPrefs(storage, restoredPrefs);
      await native.backupFinalizeSwap({ stageId });
      return { reloadRequired: true };
    } catch (error) {
      try {
        if (stageId) {
          if (closed) await native.backupRollbackSwap({ stageId });
          else await native.backupAbortRestore({ stageId });
        }
      } finally {
        if (closed) this.o.reload(); // Startup resolves the durable undo record before opening the workspace.
        else {
          this.exclusive = false;
          this.schedule();
        }
      }
      throw error;
    }
  };
}
