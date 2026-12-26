import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AntigravityLoginStatus, ProviderSummary } from "@shared/types.js";
import { isMobile } from "../mobile-lifecycle.js";
import { ANTIGRAVITY_STRINGS, currentAppLanguage } from "../i18n.js";

type AcpAction = "login" | "discover" | "cancel" | "open" | "remove";

/** Displaying the provider must never launch the CLI, sign in, or send a turn. */
export function AntigravitySettings({ provider, onChanged, onLocked }: {
  provider: Extract<ProviderSummary, { kind: "antigravity-acp" }> | undefined;
  onChanged: () => Promise<void>;
  onLocked: (locked: boolean) => void;
}) {
  const strings = ANTIGRAVITY_STRINGS[currentAppLanguage()];
  const t = isMobile() ? { ...strings, ...strings.android } : strings;
  const [status, setStatus] = useState<AntigravityLoginStatus | null>(null);
  const [busy, setBusy] = useState<AcpAction | null>(null);
  const [localError, setLocalError] = useState("");
  const alive = useRef(false);
  const busyRef = useRef<AcpAction | null>(null);
  const lastRef = useRef<AntigravityLoginStatus | null>(null);
  const providerRef = useRef(provider);
  providerRef.current = provider;
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  const summary = status?.summary ?? provider;
  const state = summary?.connectionState ?? "disconnected";
  const waiting = busy === "login" || state === "connecting";
  const discovering = busy === "discover";
  const models = summary?.models ?? [];

  useEffect(() => {
    alive.current = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      if (stopped) return;
      try {
        if (!busyRef.current && window.harness["provider:acp-status"]) {
          const result = await window.harness["provider:acp-status"](undefined);
          if (!stopped && result.ok) {
            const prev = lastRef.current;
            const next = result.value;
            lastRef.current = next;
            setStatus(next);
            const changed = !!prev && (
              prev.summary.connectionState !== next.summary.connectionState ||
              prev.summary.catalogRevision !== next.summary.catalogRevision
            );
            const parentOutOfSync = next.summary.connectionState === "connected" && (
              !providerRef.current ||
              providerRef.current.connectionState !== "connected" ||
              providerRef.current.catalogRevision !== next.summary.catalogRevision
            );
            if ((changed && next.summary.connectionState !== "connecting") || parentOutOfSync) {
              await changedRef.current();
            }
          }
        }
      } catch { /* retain last known snapshot */ }
      finally { if (!stopped) timer = setTimeout(() => void poll(), 750); }
    }
    void poll();
    return () => { stopped = true; alive.current = false; clearTimeout(timer); };
  }, []);

  useLayoutEffect(() => {
    onLocked(busy !== null || state === "connecting");
    return () => onLocked(false);
  }, [busy, state, onLocked]);

  const refreshStatus = async () => {
    if (!window.harness["provider:acp-status"]) return null;
    const res = await window.harness["provider:acp-status"](undefined);
    if (alive.current && res.ok) {
      lastRef.current = res.value;
      setStatus(res.value);
      return res.value;
    }
    return null;
  };

  const run = async (action: AcpAction) => {
    if (busyRef.current) return;
    busyRef.current = action;
    setBusy(action);
    setLocalError("");
    try {
      const api = window.harness;
      if (action === "login") {
        const res = await api["provider:acp-login"](undefined);
        if (!alive.current) return;
        if (!res.ok) setLocalError(res.error.message.trim() || t.loginFailed);
        await refreshStatus();
      } else if (action === "open") {
        const res = await api["provider:acp-open-login"](undefined);
        if (alive.current && !res.ok) setLocalError(res.error.message.trim() || t.loginFailed);
      } else if (action === "cancel") {
        await api["provider:acp-cancel-login"](undefined);
        if (!alive.current) return;
        await refreshStatus();
        await changedRef.current();
      } else if (action === "discover") {
        const res = await api["provider:acp-discover"](undefined);
        if (!alive.current) return;
        if (!res.ok) setLocalError(res.error.message.trim() || t.failed);
        else setStatus(prev => ({ summary: res.value, canOpenBrowser: false, error: prev?.error ?? null }));
        await refreshStatus();
        await changedRef.current();
      } else if (action === "remove") {
        const res = await api["provider:acp-set-added"](false);
        if (!alive.current) return;
        if (!res.ok) setLocalError(t.changeFailed);
        await refreshStatus();
        await changedRef.current();
      }
    } catch {
      if (alive.current) setLocalError(action === "login" ? t.loginFailed : t.failed);
    } finally {
      if (alive.current) { busyRef.current = null; setBusy(null); }
    }
  };

  const statusError = status?.error === "keyring" ? t.keyringFailed
    : status?.error === "login" ? t.loginFailed
    : status?.error === "timeout" ? t.timeout
    : status?.error === "discovery" ? t.failed
    : status?.error === "unavailable" ? t.missing
    : "";
  const alertMessage = localError || statusError;
  const dotClass = waiting || discovering ? "busy"
    : state === "connected" ? "connected"
    : state === "authentication" || state === "unavailable" ? "red"
    : "grey";

  return <section className="native-provider" aria-label="Google Antigravity">
    <p className="native-provider-status" role="status">
      <span className={`status-dot ${dotClass}`} aria-hidden="true" />
      {discovering ? t.discovering : t[state]}
      {state === "connected" && summary?.accountEmail && <> · {summary.accountEmail}</>}
    </p>
    {state === "unverified" ? <p className="panel-note">{t.gate}</p> : <>
      {waiting ? <p className="panel-note">{t.signingIn}</p>
        : state !== "connected" && <p className="panel-note">{state === "unavailable" ? t.missing : t.setup}</p>}
      <p className="panel-note">{t.about}</p>
      <div className="inline-row" style={{ flexWrap: "wrap" }}>
        {waiting ? <>
          {status?.canOpenBrowser && <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void run("open")}>{t.openBrowser}</button>}
          <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void run("cancel")}>{t.cancel}</button>
        </> : <>
          {state !== "connected" && <button type="button" className="primary-button" disabled={busy !== null} onClick={() => void run("login")}>{t.signIn}</button>}
          <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void run("discover")}>
            {discovering ? t.discovering : state === "connected" ? t.refresh : t.discover}
          </button>
          {(provider || state === "connected") && <button type="button" className="danger-link" disabled={busy !== null} onClick={() => void run("remove")}>{t.remove}</button>}
        </>}
      </div>
    </>}
    {(provider || state === "connected") && <p className="panel-note">{t.removeHint}</p>}
    {alertMessage && <p className="banner" role="alert">{alertMessage}</p>}
    {state === "connected" && <div className="panel-section">
      <div className="section-head"><h3>{t.models}</h3><span className="section-note">{models.length}</span></div>
      {models.length ? <>
        <div className="provider-model-list">{models.map(model => <div className="line-row" key={model.id}>
          <div><strong>{model.displayName ?? model.id}</strong><small>{model.id}</small></div>
        </div>)}</div>
        <p className="panel-note">{t.choose}</p>
      </> : <p className="panel-note">{t.empty}</p>}
    </div>}
  </section>;
}
