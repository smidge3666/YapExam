import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";
import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "./fs-backend.js";
import { MobileBackupService, recoverWebBackup } from "./backup-service.js";
import type { BackupNative } from "./backup-native.js";
import { exportDurableIdb } from "./durable-backup.js";
import { UNSUPPORTED_BACKUP } from "@shared/backup-ipc.js";

const sub = "a".repeat(32), ses = "b".repeat(32);
const dir = `subjects/${sub}/sessions/${ses}`;
const path = dir + "/analysis-idb.json";
const restoredSound = JSON.stringify({ enabled: true, volume: 0.8 });
const sound = JSON.stringify({ enabled: false, volume: 0.35 });
const name = "yapexam-v3-" + sub + "-" + ses;
const settings = { pageTimeoutSeconds: 60, visionConcurrency: 4, visionPagesPerCall: 2, analysisImageFormat: "webp" } as const;

async function fixture() {
  const fs = new MemoryMobileFsBackend();
  for (const d of ["subjects", "subjects/" + sub, "subjects/" + sub + "/sessions", dir]) fs.mkdir(MOBILE_DATA_ROOT + "/" + d, 0o700);
  fs.writeFile(MOBILE_DATA_ROOT + "/" + dir + "/analysis-v5.sqlite", new TextEncoder().encode("yapexam-indexeddb-v1\n"), 0o600);
  const factory = new IDBFactory();
  await (await IndexedDbStorage.open(name, { indexedDB: factory })).close(BACKGROUND_CONTEXT);
  const values = new Map([["yapexam-theme", "old"], ["yapexam-sound-effects", sound], ["other", "private"], ["yapexam-update-prefs", "device only"]]);
  const storage: Storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => { values.set(k, v); },
    removeItem: k => { values.delete(k); }, clear: () => values.clear(), key: () => null, get length() { return values.size; } };
  const files = new Map<string, string>();
  const status = { ...UNSUPPORTED_BACKUP, supported: true, configured: true };
  const committed = { stageId: null as string | null };
  const native = {
    backupHasPractice: async () => ({ hasPractice: false }),
    backupGetStatus: vi.fn(async () => status), backupGetCommitted: async () => committed,
    backupWriteStagedFile: vi.fn(async ({ path, text }: { path: string; text: string }) => { files.set(path, text); }),
    backupRunSync: vi.fn(async (_request: { deferred: string[] }) => status), backupLinkFolder: vi.fn(async () => status),
    backupStageRestore: vi.fn(async () => ({ stageId: "new", sessionIdbPaths: [path],
      uiPreferencesJson: JSON.stringify({ version: 1, entries: { "yapexam-theme": "new", "yapexam-sound-effects": restoredSound } }),
      settingsPreferencesJson: JSON.stringify({ version: 1, ...settings }) })),
    backupReadStagedRestoreFile: vi.fn(async () => ({ text: files.get(path)! })),
    backupPrepareSwap: vi.fn(async () => {}), backupFinalizeSwap: vi.fn(async () => { committed.stageId = "new"; }),
    backupRollbackSwap: vi.fn(async () => {}), backupAbortRestore: vi.fn(async () => {}),
    backupDiscardPick: vi.fn(async () => {}), backupDisconnect: vi.fn(async () => status),
    backupChooseFolder: vi.fn(async () => ({ token: "pick", folderName: "Documents", inspection: {
      kind: "existing_backup" as const, updatedAt: "today", hasPractice: false, sessionCount: 1, subjectCount: 1 } })),
    addListener: async () => ({ remove: async () => {} }),
  } satisfies BackupNative;
  const context = { busy: vi.fn(() => false), active: vi.fn(() => new Set<string>()),
    hasPractice: async () => false, close: vi.fn(async () => {}) };
  const subjects = vi.fn(async (): Promise<{id: string}[]> => [{ id: sub }]);
  const reload = vi.fn();
  const service = new MobileBackupService({ fs, native, factory, storage, subjects, sessions: async () => [{ id: ses }],
    context: () => context, settings: () => settings, publish: vi.fn(), reload });
  return { service, native, context, files, values, factory, storage, reload, subjects };
}

it("skips unchanged IndexedDB exports and backs up only known UI keys", async () => {
  const f = await fixture();
  await f.service["backup:syncNow"]();
  const snapshot = JSON.parse(f.files.get(path)!);
  expect(JSON.parse(f.files.get("ui-preferences.json")!).entries).toEqual({ "yapexam-theme": "old", "yapexam-sound-effects": sound });
  expect(f.files.size).toBe(3);
  f.native.backupWriteStagedFile.mockClear();
  await f.service["backup:syncNow"]();
  expect(f.native.backupWriteStagedFile).toHaveBeenCalledTimes(2);
  f.context.active.mockReturnValue(new Set([sub + "/" + ses]));
  await f.service["backup:syncNow"]();
  expect(f.native.backupRunSync).toHaveBeenLastCalledWith({ deferred: [path] });
  f.context.active.mockReturnValue(new Set());
  f.context.busy.mockReturnValue(true);
  await expect(f.service["backup:restore"]({ confirmedOverwriteLocal: true })).rejects.toMatchObject({ code: "E_ANSWER_BUSY" });
  expect(f.native.backupStageRestore).not.toHaveBeenCalled();
  f.context.busy.mockReturnValue(false);
  await expect(f.service["backup:restore"]({ confirmedOverwriteLocal: true })).resolves.toEqual({ reloadRequired: true });
  await recoverWebBackup(f.native, f.factory, f.storage);
  expect(await exportDurableIdb(name, f.factory)).toEqual(snapshot);
  expect(f.values.get("yapexam-theme")).toBe("new");
  expect(f.values.get("yapexam-sound-effects")).toBe(restoredSound);
  expect(f.values.get("yapexam-update-prefs")).toBe("device only");
  expect(f.values.get("other")).toBe("private");
  f.service.dispose();
});

it("restores old IndexedDB and UI preferences after interrupted finalization", async () => {
  const f = await fixture();
  await f.service["backup:syncNow"]();
  const original = await exportDurableIdb(name, f.factory);
  const replacement = structuredClone(original);
  replacement.stores.documents.push({ id: 2, data: "incoming" });
  replacement.stores.meta = [{ key: "state", nextId: 3, nextSeq: 2 }];
  replacement.nextId = 3;
  replacement.nextSeq = 2;
  f.files.set(path, JSON.stringify(replacement));
  f.native.backupFinalizeSwap.mockRejectedValueOnce(new Error("interrupted"));
  await expect(f.service["backup:restore"]({ confirmedOverwriteLocal: true })).rejects.toThrow();
  expect(f.native.backupRollbackSwap).toHaveBeenCalledOnce();
  expect(f.reload).toHaveBeenCalledOnce();
  await recoverWebBackup(f.native, f.factory, f.storage);
  expect(await exportDurableIdb(name, f.factory)).toEqual(original);
  expect(f.values.get("yapexam-theme")).toBe("old");
  expect(f.values.get("yapexam-sound-effects")).toBe(sound);
  f.service.dispose();
});

it("rejects invalid staged analysis before closing stores and blocks fresh-install overwrite", async () => {
  const f = await fixture();
  f.files.set(path, "{}");
  await expect(f.service["backup:restore"]({ confirmedOverwriteLocal: true })).rejects.toThrow();
  expect(f.context.close).not.toHaveBeenCalled();
  expect(f.native.backupPrepareSwap).not.toHaveBeenCalled();
  f.subjects.mockResolvedValue([]);
  expect(await f.service["backup:chooseFolder"]()).toMatchObject({ localHasData: false });
  await expect(f.service["backup:linkFolder"]({ mode: "overwrite_remote", token: "pick" })).rejects.toMatchObject({ code: "E_INVALID" });
  expect(f.native.backupLinkFolder).not.toHaveBeenCalled();
  f.service.dispose();
});

it("coalesces dirty marks and flushes pending work on pause", async () => {
  const f = await fixture();
  f.subjects.mockResolvedValue([]);
  vi.useFakeTimers();
  try {
    f.service.markDirty();
    await vi.advanceTimersByTimeAsync(3000);
    f.service.markDirty();
    await vi.advanceTimersByTimeAsync(4999);
    expect(f.native.backupRunSync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.native.backupRunSync).toHaveBeenCalledTimes(1);
    f.service.markDirty();
    f.service.syncOnPause();
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.native.backupRunSync).toHaveBeenCalledTimes(2);
  } finally { f.service.dispose(); vi.useRealTimers(); }
});

it("admits mutations immediately during an outstanding SAF upload", async () => {
  const f = await fixture();
  let release!: () => void;
  const upload = new Promise<void>(resolve => { release = resolve; });
  f.native.backupRunSync.mockImplementationOnce(async () => {
    await upload;
    return f.native.backupGetStatus();
  });
  const sync = f.service["backup:syncNow"]();
  await vi.waitFor(() => expect(f.native.backupRunSync).toHaveBeenCalledOnce());
  try {
    const mutation = vi.fn(async () => "saved");
    const saved = f.service.invoke(mutation, true);
    expect(mutation).toHaveBeenCalledOnce();
    expect(await saved).toBe("saved");
    f.service.markDirty();
  } finally {
    release();
    await sync;
    f.service.dispose();
  }
  expect((await sync).pendingChanges).toBe(true);
});

it("only checks active sessions locally until a deferred session settles", async () => {
  const f = await fixture();
  const active = new Set([sub + "/" + ses]);
  f.context.active.mockReturnValue(active);
  f.native.backupRunSync.mockImplementationOnce(async () => ({ ...await f.native.backupGetStatus(), pendingChanges: true }));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    expect((await f.service["backup:syncNow"]()).pendingChanges).toBe(true);
    await vi.advanceTimersByTimeAsync(30000);
    expect(f.native.backupRunSync).toHaveBeenCalledTimes(1);
    active.clear();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(f.native.backupRunSync).toHaveBeenCalledTimes(2));
    expect(f.native.backupRunSync).toHaveBeenLastCalledWith({ deferred: [] });
    await vi.advanceTimersByTimeAsync(15000);
    expect(f.native.backupRunSync).toHaveBeenCalledTimes(2);
    expect((await f.service["backup:status"]()).pendingChanges).toBe(false);
  } finally { f.service.dispose(); vi.useRealTimers(); }
});
