import { vi } from "vitest";
import { type BridgeEvents, type CapacitorBridge } from "../capacitor-bridge.js";
import { MOBILE_DATA_ROOT } from "../fs-backend.js";

export const file = MOBILE_DATA_ROOT + "/file";
export const dbPath = MOBILE_DATA_ROOT + "/practice/practice.sqlite";
export const bytes = Uint8Array.of(0, 128, 255, 17);
export const base64 = "AID/EQ==";
export const status = { status: 200, statusText: "OK", headers: { "content-type": ["text/event-stream"], "x-test": ["first", "second"] } };

export function deferred<T = void>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
export const tick = async () => { for (let n = 0; n < 20; n++) await Promise.resolve(); };

export function fixture(overrides: Partial<CapacitorBridge> = {}) {
  const listeners = new Map<keyof BridgeEvents, Set<(event: never) => void>>();
  const rpc = {
    getAppVersion: vi.fn(async () => ({ version: "0.1.0" })),
    fsStat: vi.fn(async () => ({ kind: "file" as const, size: 4, mode: 0o600, mtimeMs: 1, ctimeMs: 2 })),
    fsReaddir: vi.fn(async () => ({ entries: ["file"] })),
    fsMkdir: vi.fn(async () => {}),
    fsCopyFile: vi.fn(async () => {}),
    fsSha256: vi.fn(async () => ({ sha256: "a".repeat(64) })),
    fsReadFile: vi.fn(async () => ({ bytes: base64 })),
    fsReadRange: vi.fn(async () => ({ bytes: base64 })),
    fsWriteFile: vi.fn(async () => {}),
    fsRename: vi.fn(async () => {}),
    fsRm: vi.fn(async () => {}),
    fsUtimes: vi.fn(async () => {}),
    sqliteOpen: vi.fn(async () => ({ id: "db" })),
    sqliteExec: vi.fn(async () => {}),
    sqliteRun: vi.fn(async () => ({ changes: 1 })),
    sqliteGet: vi.fn(async () => ({ row: { bytes: { __blob: base64 }, n: 4, nullable: null } })),
    sqliteAll: vi.fn(async () => ({ rows: [{ bytes: { __blob: base64 } }] })),
    sqliteBeginTransaction: vi.fn(async () => {}),
    sqliteCommitTransaction: vi.fn(async () => {}),
    sqliteRollbackTransaction: vi.fn(async () => {}),
    sqliteClose: vi.fn(async () => {}),
    keystoreDescribe: vi.fn(async () => ({ available: true, weak: false, backend: "not_linux" as const })),
    keystoreEncrypt: vi.fn(async () => ({ blob: base64 })),
    keystoreDecrypt: vi.fn(async () => ({ plaintext: "synthetic", shouldReEncrypt: false })),
    pickZipFile: vi.fn(async () => ({ path: null })),
    pickPdfFile: vi.fn(async () => ({ path: MOBILE_DATA_ROOT + "/.staged-picks/00000000-0000-4000-8000-000000000000.pdf", displayName: "Kertas Percubaan 化学.PDF" })),
    pickSessionArchive: vi.fn(async () => ({ path: null as string | null, displayName: null as string | null })),
    sessionArchiveBuild: vi.fn(async () => ({ id: "archive-share" })),
    sessionArchiveShare: vi.fn(async () => ({ outcome: "shared" as const })),
    sessionArchiveAbort: vi.fn(async () => {}),
    sessionArchiveExtract: vi.fn(async () => ({ entries: {} as Record<string, { path: string; bytes: number; sha256: string }> })),
    logShareBegin: vi.fn(async (_options: { defaultName: string }) => ({ id: "log-share" })),
    logShareWrite: vi.fn(async (_options: { id: string; base64: string }) => {}),
    logSharePublish: vi.fn(async (_options: { id: string }) => {}),
    logShareFinish: vi.fn(async (_options: { id: string }) => ({ outcome: "shared" as const })),
    logShareAbort: vi.fn(async (_options: { id: string }) => {}),
    copyText: vi.fn(async () => {}),
    openExternalUrl: vi.fn(async () => {}),
    httpOpen: vi.fn(async (_request: Parameters<CapacitorBridge["httpOpen"]>[0]) => {}),
    httpPull: vi.fn(async () => {}),
    httpAbort: vi.fn(async () => {}),
    loopbackListen: vi.fn(async (_options: Parameters<CapacitorBridge["loopbackListen"]>[0]) => ({ port: 48001 })),
    loopbackRespond: vi.fn(async () => {}),
    loopbackClose: vi.fn(async () => {}),
    loopbackCloseAllConnections: vi.fn(async () => {}),
    speechOpen: vi.fn(async (_options: Parameters<CapacitorBridge["speechOpen"]>[0]) => {}),
    speechSend: vi.fn(async () => {}),
    speechClose: vi.fn(async () => {}),
    speechTerminate: vi.fn(async () => {}),
  };
  const unavailable = async (): Promise<never> => { throw new Error("Unexpected native call"); };
  const bridge: CapacitorBridge = {
    updateDownload: unavailable,
    updateCancel: unavailable,
    updateInstall: unavailable,
    updateCanInstall: unavailable,
    agyLogin: unavailable,
    agyStart: unavailable,
    agyRequest: unavailable,
    agyRead: unavailable,
    agyClose: unavailable,
    backupHasPractice: unavailable,
    backupGetStatus: unavailable,
    backupChooseFolder: unavailable,
    backupDiscardPick: unavailable,
    backupLinkFolder: unavailable,
    backupDisconnect: unavailable,
    backupGetCommitted: unavailable,
    backupWriteStagedFile: unavailable,
    backupRunSync: unavailable,
    backupStageRestore: unavailable,
    backupReadStagedRestoreFile: unavailable,
    backupPrepareSwap: unavailable,
    backupFinalizeSwap: unavailable,
    backupRollbackSwap: unavailable,
    backupAbortRestore: unavailable,

    ...rpc,
    async addListener<K extends keyof BridgeEvents>(name: K, callback: (event: BridgeEvents[K]) => void) {
      let set = listeners.get(name);
      if (!set) listeners.set(name, set = new Set());
      set.add(callback as (event: never) => void);
      return { remove: async () => { set.delete(callback as (event: never) => void); } };
    },
    ...overrides,
  };
  return {
    bridge, rpc,
    emit<K extends keyof BridgeEvents>(name: K, value: BridgeEvents[K]) {
      for (const cb of [...(listeners.get(name) ?? [])]) cb(value as never);
    },
    listenerCount: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}
