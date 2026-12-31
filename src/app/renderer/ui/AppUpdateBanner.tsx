import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { UPDATE_INTERVAL_MS, UNSUPPORTED_UPDATE, type UpdateStatus } from "@shared/update-ipc.js";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import "./app-update.css";

interface Preferences { lastCheckedAt?: string; dismissedTag?: string }
function preferences(): Preferences {
  try {
    const raw = JSON.parse(readStored(STORAGE_KEYS.updatePrefs) ?? "{}");
    return {
      lastCheckedAt: typeof raw.lastCheckedAt === "string" ? raw.lastCheckedAt : undefined,
      dismissedTag: typeof raw.dismissedTag === "string" ? raw.dismissedTag : undefined,
    };
  } catch { return {}; }
}

const UpdateContext = createContext({
  status: UNSUPPORTED_UPDATE, busy: false, prefs: {} as Preferences, dismiss: () => {},
});
export const useAppUpdate = () => useContext(UpdateContext);

export function AppUpdateProvider({ children, busy }: { children: ReactNode; busy: boolean }) {
  const [status, setStatus] = useState(UNSUPPORTED_UPDATE);
  const [prefs, setPrefs] = useState(preferences);
  useEffect(() => {
    const api = window.harness;
    if (!api?.onUpdateState) return;
    let mounted = true;
    const unsubscribe = api.onUpdateState(setStatus);
    void api["update:status"]().then(result => {
      if (!mounted || !result.ok || !result.value.supported) return;
      setStatus(result.value);
      const last = Date.parse(preferences().lastCheckedAt ?? "");
      if (!Number.isFinite(last) || Date.now() - last >= UPDATE_INTERVAL_MS) {
        void api["update:check"]({ manual: false });
      }
    }).catch(() => {});
    return () => { mounted = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!status.supported) return;
    const next = { ...prefs, lastCheckedAt: status.checkedAt ?? prefs.lastCheckedAt };
    writeStored(STORAGE_KEYS.updatePrefs, JSON.stringify(next));
  }, [status.supported, status.checkedAt, prefs]);
  useEffect(() => {
    if (busy && (status.phase === "ready_to_install" || status.phase === "permission_required")) {
      // Navigation during the native re-hash must not open an installer over a paper.
      void window.harness["update:cancel"]();
    }
  }, [busy, status.phase]);
  useEffect(() => {
    if (status.phase !== "permission_required") return;
    const refresh = () => {
      if (!document.hidden) void window.harness["update:status"]();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [status.phase]);

  const dismiss = () => setPrefs({ ...prefs, dismissedTag: status.available?.tagName });
  return <UpdateContext.Provider value={{ status, busy, prefs, dismiss }}>{children}</UpdateContext.Provider>;
}

export function transferInProgress(status: UpdateStatus) {
  return status.phase === "downloading" || status.phase === "verifying";
}

const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);

export function UpdateActions({ home = false }: { home?: boolean }) {
  const { status, busy, dismiss } = useAppUpdate();
  const { phase, available, downloadedBytes, totalBytes, error } = status;
  const api = window.harness;
  const install = () => void api["update:install"]();
  const cancel = <button type="button" className="secondary-button" onClick={() => void api["update:cancel"]()}>Cancel</button>;
  if (phase === "checking") return <div className="update-actions">Checking for updates… {cancel}</div>;
  if (phase === "downloading") return <div className="update-actions">
    <progress aria-label="Downloading update" max={totalBytes || undefined} value={totalBytes ? downloadedBytes : undefined} />
    <span>{mb(downloadedBytes)}{totalBytes ? " / " + mb(totalBytes) : ""} MB</span>{cancel}
  </div>;
  if (phase === "verifying") return <div className="update-actions">Verifying download… {cancel}</div>;
  if (phase === "up_to_date") return <p className="field-note">YapExam is up to date.</p>;
  if (!available) return error ? <p className="inline-error" role="alert">{error}</p> : null;
  const permission = phase === "permission_required";
  const staged = permission || phase === "ready_to_install";
  const unverified = status.mode === "android_apk" && (!available.sha256 || !available.downloadUrl);
  return <div className="update-actions">
    <strong>YapExam v{available.version} is available</strong>
    {error && <span className="inline-error" role="alert">{error}</span>}
    {unverified && !error && <span className="field-note">No verified APK is available for this edition.</span>}
    {busy && <span className="field-note">Finish studying before updating.</span>}
    {permission && <span>Allow YapExam to install updates in Android settings, then tap Install now.</span>}
    {staged ? <>
      {permission && <button type="button" className="primary-button" disabled={busy} onClick={install}>Open settings</button>}
      <button type="button" className={permission ? "secondary-button" : "primary-button"}
        disabled={busy || permission} onClick={install}>Install now</button>
    </> : <>
      {!unverified && <button type="button" className="primary-button" disabled={busy} onClick={() => void api["update:download"]()}>Update</button>}
      {(unverified || phase === "error") && <button type="button" className="secondary-button" disabled={busy}
        onClick={() => void api["update:openReleaseNotes"]()}>Download page</button>}
    </>}
    {!unverified && phase !== "error" && <button type="button" className="secondary-button" disabled={busy}
      onClick={() => void api["update:openReleaseNotes"]()}>Release notes</button>}
    {home && <button type="button" className="secondary-button" aria-label="Dismiss update" onClick={dismiss}>×</button>}
  </div>;
}

export function AppUpdateBanner() {
  const { status, prefs, busy } = useAppUpdate();
  if (!status.supported || !status.available || busy || status.phase === "checking" ||
      (prefs.dismissedTag === status.available.tagName && !transferInProgress(status))) return null;
  return <section className="app-update-banner" aria-label="App update"><UpdateActions home /></section>;
}
