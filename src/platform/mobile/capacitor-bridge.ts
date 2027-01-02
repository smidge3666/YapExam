import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { SafeStorageInfo, PdfSlot } from "@shared/types.js";
import type { MobileFsMetadata } from "./fs-backend.js";
import type { NativeLoopbackResponse } from "./native-plugin.js";

type Path = { path: string };
type Id = { id: string };
type Rename = { from: string; to: string };
export type WireSqlValue = string | number | null | { __blob: string };
export type WireSqlRow = Record<string, WireSqlValue>;
type Statement = Id & { sql: string; params?: readonly WireSqlValue[] };
export type BridgeEvents = {
  "update:progress": import("@shared/update-ipc.js").UpdateProgress;
  "backup:statusChanged": import("@shared/backup-ipc.js").BackupStatus;
  "http:headers": Id & { status: number; statusText: string; headers: Record<string, string[]> };
  "http:chunk": Id & { data: string };
  "http:end": Id;
  "http:error": Id;
  "loopback:request": Id & { requestId: string; method: string; url: string; answered?: boolean };
  "speech:open": Id & { status: number };
  "speech:message": Id & { text?: string; data?: string };
  "speech:error": Id & { status?: number };
  "speech:close": Id & { code: number };
};

import type { AndroidAgy } from "./antigravity.js";
import type { BackupNative } from "./backup-native.js";

export interface CapacitorBridge extends BackupNative, AndroidAgy {
  addListener<K extends keyof BridgeEvents>(event: K, listener: (event: BridgeEvents[K]) => void): Promise<PluginListenerHandle>;
  updateDownload(options: { url: string; expectedSha256: string; tagName: string }): Promise<void>;
  updateCancel(): Promise<void>;
  updateInstall(): Promise<{ outcome: import("@shared/update-ipc.js").InstallOutcome }>;
  updateCanInstall(): Promise<{ granted: boolean; hasStagedApk: boolean }>;
  getAppVersion(): Promise<{ version: string; agy?: boolean }>;
  fsStat(options: Path): Promise<MobileFsMetadata>;
  fsReaddir(options: Path): Promise<{ entries: string[] }>;
  fsMkdir(options: Path & { mode: number }): Promise<void>;
  fsCopyFile(options: Rename & { mode: number }): Promise<void>;
  fsSha256(options: Path): Promise<{ sha256: string }>;
  fsReadFile(options: Path): Promise<{ bytes: string }>;
  fsReadRange(options: Path & { offset: number; length: number }): Promise<{ bytes: string }>;
  fsWriteFile(options: Path & { bytes: string; mode: number }): Promise<void>;
  fsRename(options: Rename): Promise<void>;
  fsRm(options: Path & { recursive: boolean }): Promise<void>;
  fsUtimes(options: Path & { atimeMs: number; mtimeMs: number }): Promise<void>;
  sqliteOpen(options: Path): Promise<Id>;
  sqliteExec(options: Statement): Promise<void>;
  sqliteRun(options: Statement): Promise<{ changes: number }>;
  sqliteGet(options: Statement): Promise<{ row: WireSqlRow | null }>;
  sqliteAll(options: Statement): Promise<{ rows: WireSqlRow[] }>;
  sqliteBeginTransaction(options: Id): Promise<void>;
  sqliteCommitTransaction(options: Id): Promise<void>;
  sqliteRollbackTransaction(options: Id): Promise<void>;
  sqliteClose(options: Id): Promise<void>;
  keystoreDescribe(): Promise<SafeStorageInfo>;
  keystoreEncrypt(options: { plaintext: string }): Promise<{ blob: string }>;
  keystoreDecrypt(options: { blob: string }): Promise<{ plaintext: string; shouldReEncrypt: boolean }>;
  pickZipFile(): Promise<{ path: string | null }>;
  pickPdfFile(options: { slot: PdfSlot }): Promise<{ path: string | null; displayName: string | null }>;
  pickSessionArchive(): Promise<{ path: string | null; displayName: string | null }>;
  sessionArchiveBuild(options: {
    defaultName: string;
    entries: readonly {
      readonly name: string;
      readonly path: string;
      readonly store: boolean;
      readonly expectedBytes?: number;
      readonly expectedSha256?: string;
    }[];
  }): Promise<Id>;
  sessionArchiveShare(options: Id): Promise<{ outcome: "shared" | "canceled" }>;
  sessionArchiveAbort(options: Id): Promise<void>;
  sessionArchiveExtract(options: {
    archivePath: string;
    stageDir: string;
  }): Promise<{ entries: Record<string, { path: string; bytes: number; sha256: string }> }>;
  logShareBegin(options: { defaultName: string }): Promise<Id>;
  logShareWrite(options: Id & { base64: string }): Promise<void>;
  logSharePublish(options: Id): Promise<void>;
  logShareFinish(options: Id): Promise<{ outcome: "shared" | "canceled" }>;
  logShareAbort(options: Id): Promise<void>;
  copyText(options: { text: string }): Promise<void>;
  openExternalUrl(options: { url: string }): Promise<void>;
  httpOpen(options: Id & { url: string; method: string; headers: Record<string, string>; body?: string }): Promise<void>;
  httpPull(options: Id): Promise<void>;
  httpAbort(options: Id): Promise<void>;
  loopbackListen(options: Id & { port: number; host: "localhost" | "127.0.0.1" }): Promise<{ port: number }>;
  loopbackRespond(options: Id & { requestId: string } & NativeLoopbackResponse): Promise<void>;
  loopbackClose(options: Id): Promise<void>;
  loopbackCloseAllConnections(options: Id): Promise<void>;
  speechOpen(options: Id & { url: string; headers: Record<string, string> }): Promise<void>;
  speechSend(options: Id & { text?: string; data?: string }): Promise<void>;
  speechClose(options: Id): Promise<void>;
  speechTerminate(options: Id): Promise<void>;
}

export const nativeBridge = registerPlugin<CapacitorBridge>("YapExamNative");

export { encodeBase64 } from "@shared/base64.js";

export function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const result = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
  return result;
}
