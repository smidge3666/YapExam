import { useEffect, useRef, useState } from "react";
import type { BackupStatus, PickedBackupFolder } from "@shared/backup-ipc.js";
import type { Result } from "@shared/types.js";
import { PaperOperationDialog } from "./PaperOperationDialog.js";

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
function description(status: BackupStatus) {
  switch (status.state) {
    case "syncing": return "Backing up…";
    case "restoring": return "Restoring…";
    case "permission_lost": return "Folder access lost. Choose the folder again.";
    case "conflict": return "Backup conflict. Choose the folder again to resolve it.";
    case "error": return status.lastError ?? "Backup failed.";
    default: return status.lastSyncedAt ? "Backed up " + new Date(status.lastSyncedAt).toLocaleString() : "Ready to back up";
  }
}
type Confirm = { kind: "pick"; picked: PickedBackupFolder } | { kind: "restore" | "disconnect" };

export function BackupFolderSettings({ home = false }: { home?: boolean }) {
  const [status, setStatus] = useState<BackupStatus>();
  const [confirm, setConfirm] = useState<Confirm>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<string | undefined>(undefined);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    let updated = false;
    const off = window.harness.onBackupStatus?.(s => { updated = true; if (active) setStatus(s); });
    void window.harness["backup:status"]?.().then(r => { if (active && !updated && r.ok) setStatus(r.value); });
    return () => {
      active = mounted.current = false;
      off?.();
      if (pending.current) void window.harness["backup:discardPick"]({ token: pending.current });
    };
  }, []);
  if (!status?.supported || (home && status.configured)) return null;
  const cancel = () => {
    if (pending.current) void window.harness["backup:discardPick"]({ token: pending.current });
    pending.current = undefined;
    setConfirm(undefined);
  };
  const perform = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await fn(); } catch (err) {
      cancel();
      setError(err instanceof Error ? err.message : "Backup operation failed.");
    } finally { setBusy(false); }
  };
  const choose = () => void perform(async () => {
    const picked = value(await window.harness["backup:chooseFolder"]());
    if (!picked) return;
    if (!mounted.current) { await window.harness["backup:discardPick"]({ token: picked.token }); return; }
    if (picked.inspection.kind === "incompatible" || (home && picked.inspection.kind === "empty")) {
      await window.harness["backup:discardPick"]({ token: picked.token });
      throw new Error(picked.inspection.kind === "incompatible" ? picked.inspection.reason : "This folder has no YapExam backup.");
    }
    if (picked.inspection.kind === "empty") {
      setStatus(value(await window.harness["backup:linkFolder"]({ token: picked.token, mode: "use_empty" })));
    } else {
      pending.current = picked.token;
      setConfirm({ kind: "pick", picked });
    }
  });
  const restore = () => void perform(async () => {
    const token = pending.current;
    const result = value(await window.harness["backup:restore"]({ ...(token ? { token } : {}), confirmedOverwriteLocal: true }));
    pending.current = undefined;
    if (result.reloadRequired) window.location.reload();
  });
  const locked = busy || status.state === "syncing" || status.state === "restoring";
  const existing = confirm?.kind === "pick" && confirm.picked.inspection.kind === "existing_backup" ? confirm.picked.inspection : undefined;
  return <div className="backup-folder">
    {!home && <><h3>Backup folder</h3><p>{status.configured ? status.folderName : "Choose a folder to keep your papers and answers across reinstalls."}</p></>}
    {!home && status.configured && <p role="status">{description(status)}</p>}
    <div className="backup-folder-actions">
      {!status.configured && <button type="button" className="secondary-button" disabled={locked} onClick={choose}>{home ? "Restore from backup folder" : "Choose backup folder"}</button>}
      {status.configured && <>
        <button type="button" className="primary-button" disabled={locked} onClick={() => void perform(async () => { setStatus(value(await window.harness["backup:syncNow"]())); })}>Back up now</button>
        <button type="button" className="secondary-button" disabled={locked} onClick={() => setConfirm({ kind: "restore" })}>Restore from folder</button>
        <button type="button" className="secondary-button" disabled={locked} onClick={choose}>Change folder</button>
        <button type="button" className="danger-link" disabled={locked} onClick={() => setConfirm({ kind: "disconnect" })}>Disconnect</button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    {confirm && <PaperOperationDialog busy={busy} alert small onClose={cancel} initialFocus="[data-mobile-back]">{id => <>
      <div className="modal-header"><h2 id={id} tabIndex={-1}>{confirm.kind === "disconnect" ? "Disconnect backup folder?" : "Restore from backup folder?"}</h2></div>
      <p className="hint" id={id + "-body"}>{confirm.kind === "disconnect" ? "Automatic backup will stop. Files already in the folder will be kept."
        : "Restoring replaces local papers, drawings, analysis and Practice cards. Your API keys and installed plugins stay on this device."}</p>
      {existing && <p className="hint">{confirm.kind === "pick" && confirm.picked.folderName} · {existing.subjectCount} subjects · {existing.sessionCount} sessions · {new Date(existing.updatedAt).toLocaleString()}</p>}
      <div className="modal-actions">
        <button type="button" className="secondary-button" data-mobile-back disabled={busy} onClick={cancel}>Cancel</button>
        {confirm.kind === "disconnect" ? <button type="button" className="danger-link" disabled={busy} onClick={() => void perform(async () => {
          setStatus(value(await window.harness["backup:disconnect"]())); setConfirm(undefined);
        })}>Disconnect folder</button> : <button type="button" className="primary-button" disabled={busy} onClick={restore}>
          {confirm.kind === "pick" && !confirm.picked.localHasData ? "Restore & enable auto-backup" : "Restore from backup"}
        </button>}
        {confirm.kind === "pick" && confirm.picked.localHasData && <button type="button" className="danger-link" disabled={busy} onClick={() => void perform(async () => {
          pending.current = undefined;
          setStatus(value(await window.harness["backup:linkFolder"]({ token: confirm.picked.token, mode: "overwrite_remote" })));
          setConfirm(undefined);
        })}>Overwrite backup with this device’s data</button>}
      </div>
    </>}</PaperOperationDialog>}
  </div>;
}
