import type { BackupStatus, PickedBackupFolder } from "@shared/backup-ipc.js";

type Stage = { stageId: string };
export interface BackupNative {
  backupHasPractice(): Promise<{ hasPractice: boolean }>;
  backupGetStatus(): Promise<BackupStatus>;
  backupChooseFolder(): Promise<Omit<PickedBackupFolder, "localHasData"> | null>;
  backupDiscardPick(options: { token: string }): Promise<void>;
  backupLinkFolder(options: { token: string; mode: "use_empty" | "overwrite_remote" }): Promise<BackupStatus>;
  backupDisconnect(): Promise<BackupStatus>;
  backupGetCommitted(): Promise<{ stageId: string | null }>;
  backupWriteStagedFile(options: { path: string; text: string }): Promise<void>;
  backupRunSync(options: { deferred: string[] }): Promise<BackupStatus>;
  backupStageRestore(options: { token?: string }): Promise<Stage & {
    sessionIdbPaths: string[]; uiPreferencesJson: string; settingsPreferencesJson: string;
  }>;
  backupReadStagedRestoreFile(options: Stage & { path: string }): Promise<{ text: string }>;
  backupPrepareSwap(options: Stage): Promise<void>;
  backupFinalizeSwap(options: Stage): Promise<void>;
  backupRollbackSwap(options: Stage): Promise<void>;
  backupAbortRestore(options: Stage): Promise<void>;
  addListener(event: "backup:statusChanged", callback: (status: BackupStatus) => void): Promise<{ remove(): Promise<void> }>;
}
