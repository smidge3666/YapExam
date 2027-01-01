import { UPDATE_INTERVAL_MS, UNSUPPORTED_UPDATE, type InstallOutcome, type UpdateHost,
  type UpdateProgress, type UpdateStatus } from "@shared/update-ipc.js";
import { compareVersions, isTrustedUpdateUrl, parseLatestReleaseManifest } from "@shared/update-version.js";
import { qaBudgetEnabled } from "./qa-budget.js";

export interface NativeUpdate {
  download(options: { url: string; expectedSha256: string; tagName: string }): Promise<void>;
  cancel(): Promise<void>;
  canInstall(): Promise<{ granted: boolean; hasStagedApk: boolean }>;
  install(): Promise<{ outcome: InstallOutcome }>;
}

type Options = {
  currentVersion: string;
  platform: string;
  openExternalUrl(url: string): Promise<void>;
  broadcast(channel: "update:stateChanged", status: UpdateStatus): void;
} & ({ mode: "external"; variant: "desktop"; native?: never } |
     { mode: "android_apk"; variant: "android-standard" | "android-agy"; native: NativeUpdate });

const manifestUrl = "https://smidge3666.github.io/YapExam/latest-release.json";
const limit = 64 * 1024;

async function readManifest(cancel: AbortSignal): Promise<unknown> {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(10_000)]);
  const init = {
    signal, cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    headers: { "Cache-Control": "no-store" },
  } as const;
  const response = await fetch(manifestUrl, init);
  if (!response.ok || response.redirected || (response.url && response.url !== manifestUrl) ||
      !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("Invalid release response");
  }
  const bytes = new Uint8Array(limit);
  const reader = response.body.getReader();
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > limit) throw new Error("Release response too large");
      bytes.set(value, size);
      size += value.length;
    }
    signal.throwIfAborted();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const emptyProgress = { downloadedBytes: 0, totalBytes: null };
const browserError = "Could not open the browser. Try again.";
const missingDigest = "A verified APK is unavailable. Use the download page.";
const signatureMismatch = "This APK uses a different signing key. Back up your data in Settings → General → Backup folder and confirm the backup succeeded before uninstalling. Reinstall manually once, then restore your backup.";

export function createAppUpdateService(options: Options): UpdateHost & { progress(event: UpdateProgress): void } {
  const { currentVersion, variant, mode, native } = options;
  let status: UpdateStatus = { ...UNSUPPORTED_UPDATE, supported: true, currentVersion, variant, mode };
  const publish = (patch: Partial<UpdateStatus>) => {
    status = { ...status, ...patch };
    options.broadcast("update:stateChanged", status);
    return status;
  };
  let active: { controller: AbortController; stagedPhase?: UpdateStatus["phase"] } | undefined;
  let installing = false;
  let opening = false;
  const staged = () => status.phase === "ready_to_install" || status.phase === "permission_required";

  async function refreshPermission() {
    if (!native || !staged() || installing) return status;
    const before = status;
    try {
      const { hasStagedApk, granted } = await native.canInstall();
      if (before !== status || installing) return status;
      const phase = !hasStagedApk ? "available" : granted ? "ready_to_install" : "permission_required";
      if (phase !== status.phase) publish({ phase, error: null });
    } catch { /* Keep the last verified state until the next foreground check. */ }
    return status;
  }

  async function open(notes: boolean) {
    const release = status.available;
    if (!release || opening || qaBudgetEnabled()) return;
    const page = notes || !release.downloadUrl || (mode === "android_apk" && !release.sha256);
    const url = page ? release.releaseUrl : release.downloadUrl!;
    if (!isTrustedUpdateUrl(url, page)) return;
    opening = true;
    try {
      await options.openExternalUrl(url);
      if (status.error === browserError) publish({ error: null });
    } catch { publish({ error: browserError }); }
    finally { opening = false; }
  }

  return {
    "update:status": refreshPermission,
    async "update:check"(request) {
      const manual = request?.manual === true;
      if (qaBudgetEnabled() || active || installing || (!manual && staged())) return status;
      if (!manual && status.checkedAt && Date.now() - Date.parse(status.checkedAt) < UPDATE_INTERVAL_MS) return status;
      const check = new AbortController();
      const stagedPhase = staged() ? status.phase : undefined;
      active = { controller: check, stagedPhase };
      publish({ phase: "checking", error: null });
      try {
        const raw = await readManifest(check.signal);
        if (check.signal.aborted) return status;
        const release = parseLatestReleaseManifest(raw, variant, options.platform);
        const available = compareVersions(release.version, currentVersion) > 0 ? release : null;
        const checkedAt = new Date().toISOString();
        if (stagedPhase && available && available.tagName === status.available?.tagName &&
            available.sha256 === status.available.sha256) {
          return publish({ phase: stagedPhase, checkedAt });
        }
        return publish({ phase: available ? "available" : "up_to_date", available, checkedAt, ...emptyProgress });
      } catch {
        if (check.signal.aborted) return status;
        return publish({ phase: stagedPhase ?? (manual ? "error" : status.available ? "available" : "idle"),
          error: manual ? "Could not check for updates. Check your connection and try again." : null });
      } finally { if (active?.controller === check) active = undefined; }
    },
    progress(event) {
      if (status.phase !== "downloading" || !active || active.controller.signal.aborted) return;
      publish({ phase: event.verifying ? "verifying" : "downloading",
        downloadedBytes: event.downloadedBytes, totalBytes: event.totalBytes ?? status.totalBytes });
    },
    async "update:download"() {
      const release = status.available;
      if (!release || active || installing || staged() || qaBudgetEnabled()) return status;
      if (!native) { await open(false); return status; }
      if (!release.downloadUrl || !isTrustedUpdateUrl(release.downloadUrl) || !release.sha256) {
        return publish({ phase: "error", error: missingDigest });
      }
      const download = new AbortController();
      active = { controller: download };
      publish({ phase: "downloading", error: null, downloadedBytes: 0, totalBytes: release.assetSize });
      try {
        await native.download({ url: release.downloadUrl, expectedSha256: release.sha256, tagName: release.tagName });
        if (download.signal.aborted) return status;
        publish({ phase: "verifying" });
        const permission = await native.canInstall();
        if (download.signal.aborted) return status;
        if (!permission.hasStagedApk) throw new Error();
        return publish({ phase: permission.granted ? "ready_to_install" : "permission_required" });
      } catch (error) {
        if (download.signal.aborted) return status;
        const code = (error as { code?: string } | null)?.code;
        if (code === "E_UPDATE_CANCELED") return publish({ phase: "available", ...emptyProgress });
        return publish({ phase: "error", ...emptyProgress, error: code === "E_UPDATE_SIGNATURE_MISMATCH" ? signatureMismatch
          : code === "E_UPDATE_DIGEST" ? "The APK checksum did not match. The download was deleted."
          : "Could not download or verify the update. Try again." });
      } finally { if (active?.controller === download && !download.signal.aborted) active = undefined; }
    },
    async "update:cancel"() {
      if (installing) {
        await native?.cancel().catch(() => {});
        return status;
      }
      const operation = active;
      if (!operation || operation.controller.signal.aborted) return status;
      operation.controller.abort();
      if (status.phase !== "checking") await native?.cancel().catch(() => {});
      active = undefined;
      if (operation.stagedPhase) return publish({ phase: operation.stagedPhase, error: null });
      return publish({ phase: status.available ? "available" : "idle", error: null, ...emptyProgress });
    },
    async "update:install"() {
      if (!native || !staged() || active || installing) return { outcome: "canceled", status };
      installing = true;
      try {
        const { outcome } = await native.install();
        if (outcome !== "canceled") publish({ phase: outcome === "permission_required" ? outcome : "ready_to_install", error: null });
        return { outcome, status };
      } catch {
        return { outcome: "canceled", status: publish({ phase: "error", error: "Could not install the update. Download it again." }) };
      } finally { installing = false; }
    },
    "update:openReleaseNotes": () => open(true),
    "update:openExternalDownload": () => open(false),
  };
}
