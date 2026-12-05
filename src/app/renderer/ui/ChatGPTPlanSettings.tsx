import { useEffect, useRef, useState } from "react";
import type { ChatGPTPlanStatus, ProviderSummary } from "@shared/types.js";
import { E } from "@shared/errors.js";
import { CHATGPT_PLAN_STRINGS, currentAppLanguage, type AppLanguage } from "../i18n.js";

type Action = "connect" | "cancel" | "reconnect" | "disconnect" | "refresh" | "manage";

export function ChatGPTPlanSettings({ providers, onChanged }: {
  providers: readonly ProviderSummary[];
  onChanged: () => Promise<void>;
}) {
  const strings = CHATGPT_PLAN_STRINGS[currentAppLanguage()];
  const [status, setStatus] = useState<ChatGPTPlanStatus | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const operation = useRef(0);
  const api = window.harness;

  // Status is local only. No discovery or refresh when entering Settings.
  useEffect(() => {
    let current = true;
    const generation = operation.current;
    void api["provider:chatgpt-status"](undefined).then(result => {
      if (!current || operation.current !== generation) return;
      if (result.ok) setStatus(result.value);
      else setError(strings.error);
    }).catch(() => { if (current) setError(strings.error); });
    return () => { current = false; };
  }, [api, providers, strings.error]);

  async function run(action: Action) {
    const generation = ++operation.current;
    setBusy(action);
    setError("");
    try {
      const channel = `provider:chatgpt-${action}` as const;
      const result = await api[channel](undefined);
      if (operation.current !== generation) return;
      if (!result.ok) setError(result.error.code === E.KEY_STORE_UNAVAILABLE ? strings.storage : strings.error);
    } catch {
      if (operation.current === generation) setError(strings.error);
    } finally {
      if (operation.current === generation) {
        try {
          const result = await api["provider:chatgpt-status"](undefined);
          if (operation.current === generation && result.ok) setStatus(result.value);
          if (action !== "manage") await onChanged();
        } catch {
          if (operation.current === generation) setError(strings.error);
        } finally {
          if (operation.current === generation) setBusy(null);
        }
      }
    }
  }

  return <ChatGPTPlanControls language={currentAppLanguage()} status={status} busy={busy} error={error} providers={providers} onAction={action => void run(action)} />;
}

export function ChatGPTPlanControls({ language, status, busy, error, providers, onAction }: {
  language: AppLanguage;
  status: ChatGPTPlanStatus | null;
  busy: Action | null;
  error: string;
  providers: readonly ProviderSummary[];
  onAction: (action: Action) => void;
}) {
  const strings = CHATGPT_PLAN_STRINGS[language];
  const waiting = busy === "connect" || busy === "reconnect" || status?.state === "connecting";
  const connected = status?.state === "connected";
  const reconnect = status?.state === "reconnect-required";
  const provider = providers.find(p => p.kind === "chatgpt-plan" && p.id === status?.providerId);
  return <fieldset className="panel deepgram-settings">
    <legend>{strings.title}</legend>
    <p className="panel-note">{strings.explanation}</p>
    <p className="panel-note">{strings.roles}</p>
    <p className="panel-note">{strings.visionUnknown}</p>
    <p className="panel-note">{strings.graderNoImages}</p>
    <p className="panel-note">{strings.optionsUnsupported}</p>
    <p role="status">{waiting ? strings.connecting : status ? strings[status.state] : strings.loading}</p>
    <div className="inline-row" style={{ flexWrap: "wrap" }}>
      {waiting ? <button type="button" className="secondary-button" disabled={busy === "cancel"} onClick={() => onAction("cancel")}>{strings.cancel}</button>
        : status?.state === "disconnected" ? <button type="button" className="primary-button" disabled={busy !== null} onClick={() => onAction("connect")}>{strings.connect}</button>
        : null}
      {!waiting && (connected || reconnect) && <>
        <button type="button" className={reconnect ? "primary-button" : "secondary-button"} disabled={busy !== null} onClick={() => onAction("reconnect")}>{strings.reconnect}</button>
        <button type="button" className="secondary-button" disabled={busy !== null || !connected} onClick={() => onAction("refresh")}>{strings.refresh}</button>
        <button type="button" className="danger-link" disabled={busy !== null} onClick={() => onAction("disconnect")}>{strings.disconnect}</button>
      </>}
      <button type="button" className="secondary-button" disabled={busy !== null || waiting} onClick={() => onAction("manage")}>{strings.manage}</button>
    </div>
    {error && <p className="banner" role="alert">{error}</p>}
    {(connected || reconnect) && <p className="panel-note">{strings.disconnectNote}</p>}
    {connected && <div className="panel-section">
      <div className="section-head"><h3>{strings.models}</h3><span className="section-note">{provider?.models.length ?? 0}</span></div>
      {provider?.models.length ? provider.models.map(model => <div className="line-row" key={model.id}><div><strong>{model.displayName ?? model.id}</strong><small>{model.id}</small></div></div>) : <p className="panel-note">{strings.empty}</p>}
    </div>}
  </fieldset>;
}
