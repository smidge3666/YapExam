import { useEffect, useRef, useState } from "react";
import type { ProviderSummary } from "@shared/types.js";
import { ANTIGRAVITY_STRINGS, currentAppLanguage } from "../i18n.js";

/** Displaying the provider must never launch the CLI, discover accounts or send a turn. */
export function AntigravitySettings({ provider, initiallyOpen, removing, onChanged, onRemove }: {
  provider: Extract<ProviderSummary, { kind: "antigravity-acp" }>; initiallyOpen: boolean; removing: boolean;
  onChanged: () => Promise<void>; onRemove: () => void;
}) {
  const t = ANTIGRAVITY_STRINGS[currentAppLanguage()];
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (initiallyOpen && details.current) {
      details.current.open = true;
      details.current.querySelector("summary")?.focus();
    }
  }, [initiallyOpen]);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const state = provider.connectionState;
  const discover = async () => {
    if (lock.current || removing || state === "unverified") return;
    lock.current = true; setBusy(true); setFailed(false);
    try {
      const result = await window.harness["provider:acp-discover"](undefined);
      setFailed(!result.ok);
      await onChanged();
    } catch { setFailed(true); }
    finally { lock.current = false; setBusy(false); }
  };
  return <details ref={details}>
    <summary className="row">
      <span className="row-avatar" aria-hidden="true">G</span>
      <span className="row-text"><strong>{provider.label}</strong><small>{t[state]}</small></span>
      <span className="row-meta" aria-hidden="true">⌄</span>
    </summary>
    <div className="panel-body">
    {state === "unverified" ? <p className="field-note">{t.gate}</p> : <>
      {state !== "connected" && <p className="field-note">{state === "unavailable" ? t.missing : t.setup}</p>}
      <p className="field-note">{t.about}</p>
      <button type="button" className="secondary-button" disabled={busy || removing} onClick={() => void discover()}>{busy ? t.discovering : t.discover}</button>
      {state === "connected" && <p className="field-note">{provider.models.some(m => m.inputModalities.includes("text")) ? t.choose : t.empty}</p>}
    </>}
    {failed && <p role="alert">{t.failed}</p>}
    <p className="field-note">{t.removeHint}</p>
    <button type="button" className="danger-link" disabled={busy || removing} onClick={onRemove}>{t.remove}</button>
    </div>
  </details>;
}
