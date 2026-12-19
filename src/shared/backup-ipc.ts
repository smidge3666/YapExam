export type BackupSyncState =
  | "idle"
  | "syncing"
  | "restoring"
  | "permission_lost"
  | "conflict"
  | "error";

export interface BackupStatus {
  readonly supported: boolean;
  readonly configured: boolean;
  readonly folderName: string | null;
  readonly state: BackupSyncState;
  readonly lastSyncedAt: string | null;
  readonly lastError: string | null;
  readonly pendingChanges: boolean;
}

export type BackupFolderInspection =
  | { readonly kind: "empty" }
  | {
      readonly kind: "existing_backup";
      readonly updatedAt: string;
      readonly subjectCount: number;
      readonly sessionCount: number;
      readonly hasPractice: boolean;
    }
  | { readonly kind: "incompatible"; readonly reason: string };

export interface PickedBackupFolder {
  readonly token: string;
  readonly folderName: string;
  readonly inspection: BackupFolderInspection;
  readonly localHasData: boolean;
}

export interface BackupIpc {
  "backup:status": { request: void; response: BackupStatus };
  "backup:chooseFolder": { request: void; response: PickedBackupFolder | null };
  "backup:discardPick": { request: { token: string }; response: void };
  "backup:linkFolder": {
    request: { token: string; mode: "use_empty" | "overwrite_remote" };
    response: BackupStatus;
  };
  "backup:syncNow": { request: void; response: BackupStatus };
  "backup:restore": {
    request: { token?: string; confirmedOverwriteLocal: boolean };
    response: { reloadRequired: true };
  };
  "backup:disconnect": { request: void; response: BackupStatus };
  // Main -> Renderer push event
  "backup:statusChanged": { request: BackupStatus; response: void };
}
export const BACKUP_CHANNELS = ["backup:status", "backup:chooseFolder", "backup:discardPick", "backup:linkFolder",
  "backup:syncNow", "backup:restore", "backup:disconnect"] as const;
export const UNSUPPORTED_BACKUP: BackupStatus = {
  supported: false, configured: false, folderName: null, state: "idle", lastSyncedAt: null, lastError: null, pendingChanges: false,
};
export type BackupHost = {
  [K in typeof BACKUP_CHANNELS[number]]: (request: BackupIpc[K]["request"]) => Promise<BackupIpc[K]["response"]>
};
