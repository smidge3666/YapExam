import { UpdateActions, updateInProgress, useAppUpdate } from "./AppUpdateBanner.js";

export function AppUpdateSettings() {
  const { status, prefs } = useAppUpdate();
  if (!status.supported) return null;
  const checked = status.checkedAt ?? prefs.lastCheckedAt;
  const variant = status.variant === "desktop" ? "Desktop" : status.variant === "android-agy" ? "Android (AGY)" : "Android (standard)";
  return <section className="settings-card app-update-settings">
    <h3 className="settings-card-title">App updates</h3>
    <div className="update-actions">
      <div>v{status.currentVersion} · {variant}
        <p className="field-note">Last checked {checked ? new Date(checked).toLocaleString() : "never"}</p>
      </div>
      <button type="button" className="secondary-button" disabled={status.phase === "checking" || updateInProgress(status)}
        onClick={() => void window.harness["update:check"]({ manual: true })}>Check for updates</button>
    </div>
    <UpdateActions />
  </section>;
}
