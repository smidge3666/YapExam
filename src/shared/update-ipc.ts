export type UpdatePhase = "idle" | "checking" | "up_to_date" | "available" | "downloading" |
  "verifying" | "permission_required" | "ready_to_install" | "error";
export type UpdateMode = "none" | "external" | "android_apk";
export type UpdateVariant = "desktop" | "android-standard" | "android-agy" | "web";

export interface UpdateReleaseInfo {
  readonly tagName: string;
  readonly version: string;
  readonly publishedAt: string | null;
  readonly releaseUrl: string;
  readonly assetName: string | null;
  readonly assetSize: number | null;
  readonly downloadUrl: string | null;
  readonly sha256: string | null;
}

export interface UpdateStatus {
  readonly supported: boolean;
  readonly mode: UpdateMode;
  readonly currentVersion: string;
  readonly variant: UpdateVariant;
  readonly phase: UpdatePhase;
  readonly available: UpdateReleaseInfo | null;
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly checkedAt: string | null;
  readonly error: string | null;
}

export type InstallOutcome = "launched" | "permission_required" | "canceled";
export interface UpdateProgress {
  downloadedBytes: number;
  totalBytes?: number;
  verifying?: boolean;
}

export interface UpdateIpc {
  "update:status": { request: void; response: UpdateStatus };
  "update:check": { request: { manual?: boolean }; response: UpdateStatus };
  "update:download": { request: void; response: UpdateStatus };
  "update:cancel": { request: void; response: UpdateStatus };
  "update:install": { request: void; response: { outcome: InstallOutcome; status: UpdateStatus } };
  "update:openReleaseNotes": { request: void; response: void };
  "update:openExternalDownload": { request: void; response: void };
  "update:stateChanged": { request: UpdateStatus; response: void };
}
export const UPDATE_CHANNELS = ["update:status", "update:check", "update:download", "update:cancel",
  "update:install", "update:openReleaseNotes", "update:openExternalDownload"] as const;
export type UpdateHost = {
  [K in typeof UPDATE_CHANNELS[number]]: (request: UpdateIpc[K]["request"]) => Promise<UpdateIpc[K]["response"]>
};
export const UNSUPPORTED_UPDATE: UpdateStatus = {
  supported: false, mode: "none", currentVersion: "", variant: "web", phase: "idle", available: null,
  downloadedBytes: 0, totalBytes: null, checkedAt: null, error: null,
};
export const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
