import { useProviderSheetGesture } from "./useProviderSheetGesture.js";
import { SettingsSelect } from "./SettingsSelect.js";
import { AntigravitySettings } from "./AntigravitySettings.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ANTIGRAVITY_PROVIDER_ID, THINKING_LEVELS, type PiNativeFactory, type PiNativePrompt, type PiNativeStatus, type ProviderSummary, type Role, type ThinkingLevel } from "@shared/types.js";
import { isMobile } from "../mobile-lifecycle.js";
import { E } from "@shared/errors.js";
import { ANTIGRAVITY_STRINGS, PROVIDER_STRINGS, PI_NATIVE_STRINGS, currentAppLanguage, type AppLanguage } from "../i18n.js";

/** Static audited inventory; never infer permission from a catalog or a connection alone. */
export function nativeRoleAllowed(provider: ProviderSummary, factories: readonly PiNativeFactory[], role?: Role): boolean {
  if (provider.kind === "antigravity-acp") return provider.connectionState === "connected";
  if (provider.kind !== "pi-native") return true;
  if (provider.connectionState !== "connected") return false;
  const factory = factories.find(row => row.id === provider.upstreamId);
  return !!factory?.available && (role ? factory.roles.includes(role) : factory.roles.length > 0);
}

export function useNativeInventory(enabled: boolean) {
  const [inventory, setInventory] = useState<readonly PiNativeFactory[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) { setInventory(null); setFailed(false); return; }
    let active = true;
    setInventory(null); setFailed(false);
    void window.harness["provider:native-inventory"](undefined).then(result => {
      if (!active) return;
      if (result.ok) setInventory(result.value);
      else setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [enabled]);
  return { inventory, failed };
}

export function useModelOptions(providers: readonly ProviderSummary[], nativeFactories?: readonly PiNativeFactory[]) {
  const { inventory } = useNativeInventory(!nativeFactories && providers.some(provider => provider.kind === "pi-native"));
  const factories = nativeFactories ?? inventory ?? [];
  const roleAllowed = (providerId: string, role?: Role) => {
    const provider = providers.find(row => row.id === providerId);
    return !!provider && nativeRoleAllowed(provider, factories, role);
  };
  const providerOptions = providers.flatMap((provider) => {
    if (!roleAllowed(provider.id)) return [];
    const discovered = provider.models.filter(model => provider.kind !== "antigravity-acp" || model.inputModalities.includes("text")).map((model) => ({ providerId: provider.id, modelId: model.id, value: `${provider.id}:${model.id}`, label: `${provider.label} / ${model.displayName ?? model.id}` }));
    const manual = (provider.manualModelIds ?? [])
      .filter((id) => !provider.models.some((model) => model.id === id))
      .map((id) => ({ providerId: provider.id, modelId: id, value: `${provider.id}:${id}`, label: `${provider.label} / ${id} (manual)` }));
    return [...discovered, ...manual];
  });
  const allowedThinking = (providerId: string, modelId: string): readonly ThinkingLevel[] => {
    const provider = providers.find(p => p.id === providerId);
    const model = provider?.models.find(m => m.id === modelId);
    if (provider?.kind === "antigravity-acp") return provider.connectionState === "connected" && model?.inputModalities.includes("text") ? ["off"] : [];
    if (provider?.kind === "pi-native") return model?.thinkingLevels ?? ["off"];
    return THINKING_LEVELS.filter(level => provider?.kind !== "api-compatible" || provider.thinkingLevelMap?.[level] !== null);
  };
  return { providerOptions, allowedThinking, roleAllowed };
}

export function PiNativeSettings({ initialId, providers, onChanged, onClose }: {
  initialId: string | null; providers: readonly ProviderSummary[]; onChanged: () => Promise<void>; onClose: () => void;
}) {
  const [selected, setSelected] = useState(initialId);
  const [locked, setLocked] = useState(false);
  const [query, setQuery] = useState("");
  const { inventory, failed } = useNativeInventory(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const dismissConnection = useRef<(() => boolean | Promise<boolean>) | null>(null);
  const dismissing = useRef(false);
  const prepareDismiss = (): boolean | Promise<boolean> => {
    if (locked || dismissing.current) return false;
    const approval = dismissConnection.current?.() ?? true;
    if (typeof approval === "boolean") return approval;
    dismissing.current = true;
    return approval.finally(() => { dismissing.current = false; });
  };
  useProviderSheetGesture(dialog, () => !dismissing.current, onClose, prepareDismiss);
  const language = currentAppLanguage();
  const s = PI_NATIVE_STRINGS[language];
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element || element.open) return;
    // Do not summon the mobile keyboard merely by opening the provider list.
    if (isMobile()) element.querySelector("button.close-button")?.setAttribute("autofocus", "");
    element.showModal();
  }, []);
  const isAntigravity = selected === ANTIGRAVITY_PROVIDER_ID;
  const acpProvider = providers.find(provider => provider.kind === "antigravity-acp");
  const factory = isAntigravity ? undefined : inventory?.find(row => row.id === selected);
  const search = query.trim().toLowerCase();
  const browsing = !isAntigravity && !factory && !selected;
  return <dialog ref={dialog} className="modal provider-modal pi-native-modal" aria-labelledby="native-title" onCancel={event => { event.preventDefault(); if (!locked) onClose(); }}>
    <div className="modal-header"><h2 id="native-title">{isAntigravity ? "Google Antigravity" : factory?.label ?? s.title}</h2><div className="provider-header-actions">{(browsing || !isAntigravity && !factory && !!inventory) && <input className="provider-search" type="search" aria-label={s.filter} placeholder={s.filter} value={query} onChange={event => setQuery(event.target.value)} />}<button type="button" className="close-button" disabled={locked} aria-label={s.close} onClick={onClose}>×</button></div></div>
    <div className="panel-body">
      {isAntigravity ? <>
        <button type="button" className="secondary-button" disabled={locked} onClick={() => setSelected(null)}>{s.back}</button>
        <AntigravitySettings provider={acpProvider} onChanged={onChanged} onLocked={setLocked} />
      </> : selected && factory ? <>
        <button type="button" className="secondary-button" disabled={locked} onClick={() => setSelected(null)}>{s.back}</button>
        <NativeConnection key={factory.id} factory={factory} providers={providers} language={language} onChanged={onChanged} onLocked={setLocked} dismissConnection={dismissConnection} />
      </> : <>
        {failed ? <p className="banner" role="alert">{s.inventoryError}</p> : !inventory ? <p role="status">{s.loading}</p> : selected && <p className="banner" role="alert">{s.missing}</p>}
        <NativeInventoryRows inventory={inventory ?? []} providers={providers} language={language} onSelect={setSelected} query={search} includeAntigravity={globalThis.document?.documentElement?.dataset.platform !== "web" && (!isMobile() || document.documentElement.dataset.agy === "true")} />
      </>}
    </div>
  </dialog>;
}

export function NativeInventoryRows({ inventory, providers, language, onSelect, query = "", includeAntigravity = false }: {
  inventory: readonly PiNativeFactory[]; providers: readonly ProviderSummary[]; language: AppLanguage; onSelect: (id: string) => void; query?: string; includeAntigravity?: boolean;
}) {
  const s = PI_NATIVE_STRINGS[language];
  const states = PROVIDER_STRINGS[language];
  const acpStrings = ANTIGRAVITY_STRINGS[language];
  const search = query.trim().toLowerCase();
  const acpSaved = providers.find(provider => provider.kind === "antigravity-acp");
  const acpEntry = includeAntigravity ? {
    id: ANTIGRAVITY_PROVIDER_ID,
    label: "Google Antigravity",
    searchText: `${ANTIGRAVITY_PROVIDER_ID} google antigravity agy acp cli sign in with google`,
    status: acpSaved ? acpStrings[acpSaved.connectionState] : states.disconnected,
  } : null;
  const rows = [
    ...inventory.map(factory => {
      const saved = providers.find(provider => provider.kind === "pi-native" && provider.upstreamId === factory.id);
      return {
        id: factory.id,
        label: factory.label,
        searchText: `${factory.id} ${factory.label} ${factory.oauthLabel ?? ""} ${factory.apiKeyLabel ?? ""}`.toLowerCase(),
        status: saved?.kind === "pi-native" ? states[saved.connectionState] : factory.available ? states.disconnected : s.blocked,
      };
    }),
    ...(acpEntry ? [acpEntry] : []),
  ]
    .sort((a, b) => a.label.localeCompare(b.label))
    .filter(row => row.searchText.includes(search));
  return <div className="panel-section">{rows.map(row => <button type="button" className="row native-factory-row" data-provider-id={row.id} key={row.id} onClick={() => onSelect(row.id)}>
    <span className="row-text"><strong>{row.label}</strong></span>
    <span className="row-meta">{row.status}</span>
  </button>)}{!rows.length && <p className="panel-note">{s.noMatches}</p>}</div>;
}

type Action = "connect" | "cancel" | "disconnect" | "open" | "copy" | "respond" | "save-key";

function NativeConnection({ factory, providers, language, onChanged, onLocked, dismissConnection }: {
  factory: PiNativeFactory; providers: readonly ProviderSummary[]; language: AppLanguage; onChanged: () => Promise<void>; onLocked: (locked: boolean) => void; dismissConnection: { current: (() => boolean | Promise<boolean>) | null };
}) {
  const [status, setStatus] = useState<PiNativeStatus | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const alive = useRef(false);
  const generation = useRef(0);
  const busyRef = useRef<Action | null>(null);
  const completion = useRef<Promise<boolean> | null>(null);
  const last = useRef<PiNativeStatus | null>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const s = PI_NATIVE_STRINGS[language];
  const request = { upstreamId: factory.id };
  const automatic = isMobile() && factory.id === "openai";
  const connecting = useRef(false);
  useLayoutEffect(() => () => {
    if (automatic && connecting.current) {
      // The credential may already be committed while the last poll still
      // says connecting. Reconcile the parent even after this dialog is gone.
      const refresh = changed.current;
      void window.harness["provider:native-cancel"]({ upstreamId: factory.id })
        .then(refresh, refresh).catch(() => {});
    }
  }, [automatic, factory.id]);

  function present(next: PiNativeStatus): boolean {
    const prev = last.current;
    connecting.current = next.state === "connecting";
    last.current = next;
    setStatus(next);
    if (!prev) {
      // A reopen can beat the previous dialog's refresh.
      return automatic && next.state === "connected" && !providers.some(row =>
        row.kind === "pi-native" && row.id === next.providerId && row.connectionState === "connected");
    }
    return (prev.state !== next.state || prev.providerId !== next.providerId || prev.authType !== next.authType ||
      (prev.accountEmail ?? null) !== (next.accountEmail ?? null)) && next.state !== "connecting";
  }

  function statusFailure() {
    // Do not act on stale prompts or offer connection actions after a failed read.
    // If login may still be running, retain cancellation and the modal lock.
    setStatus(last.current?.state === "connecting" ? { ...last.current, prompt: null } : null);
    setError(s.error);
  }

  // Only the selected modal polls local status. No requests are made by inventory browsing.
  useEffect(() => {
    alive.current = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      if (stopped) return;
      const ticket = generation.current;
      try {
        if (!busyRef.current) {
          const result = await window.harness["provider:native-status"]({ upstreamId: factory.id });
          if (!stopped && generation.current === ticket && !busyRef.current) {
            if (result.ok) {
              if (present(result.value)) await changed.current();
            } else statusFailure();
          }
        }
      } catch { if (!stopped && generation.current === ticket) statusFailure(); }
      finally { if (!stopped) timer = setTimeout(() => void poll(), 750); }
    }
    void poll();
    return () => { stopped = true; alive.current = false; generation.current++; clearTimeout(timer); };
  }, [factory.id, s.error]);

  useLayoutEffect(() => {
    onLocked(automatic ? busy !== null && busy !== "connect" : busy !== null || status?.state === "connecting");
    return () => onLocked(false);
  }, [automatic, busy, status?.state, onLocked]);

  useLayoutEffect(() => {
    dismissConnection.current = () => {
      if (!alive.current) return false;
      // Match Close's lock, including actions started before React rerenders.
      if (!automatic) return !busyRef.current && !connecting.current;
      if (busyRef.current && busyRef.current !== "connect") return false;
      if (!busyRef.current && !connecting.current) return true;
      return (async () => {
        if (busyRef.current && !await completion.current) return false;
        if (!alive.current || busyRef.current) return false;
        // An automatic sign-in can finish while the last snapshot is connecting.
        try {
          const current = await window.harness["provider:native-status"](request);
          if (!alive.current || busyRef.current) return false;
          if (!current.ok) { statusFailure(); return false; }
          const stateChanged = present(current.value);
          if (current.value.state !== "connecting") {
            if (stateChanged || current.value.state === "connected") await changed.current();
            return true;
          }
          return await run("cancel");
        } catch { statusFailure(); return false; }
      })();
    };
    return () => { dismissConnection.current = null; };
  });
  async function run(action: Action, interactionId?: string, value?: string): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = action; const ticket = ++generation.current;
    let complete!: (success: boolean) => void;
    let success = false;
    completion.current = new Promise<boolean>(resolve => { complete = resolve; });
    if (action === "connect") connecting.current = true;
    setBusy(action); setError("");
    try {
      const api = window.harness;
      const result = action === "open" && interactionId ? await api["provider:native-open"]({ ...request, interactionId })
        : action === "copy" && interactionId ? await api["provider:native-copy"]({ ...request, interactionId })
        : action === "respond" && interactionId && value !== undefined ? await api["provider:native-respond"]({ ...request, interactionId, value })
        : action === "save-key" && value !== undefined ? await api["provider:native-save-key"]({ ...request, key: value })
        : action === "connect" || action === "cancel" || action === "disconnect" ? await api[`provider:native-${action}`](request) : null;
      if (!alive.current || ticket !== generation.current) return false;
      if (!result?.ok) setError(result?.error.code === E.KEY_STORE_UNAVAILABLE
        ? PROVIDER_STRINGS[language].storage : result?.error.message.trim() || s.error);
      if (result?.ok && action === "connect") present({ state: "connecting", providerId: last.current?.providerId ?? null, authType: last.current?.authType ?? null, prompt: null });
      const local = await api["provider:native-status"](request);
      if (!alive.current || ticket !== generation.current) return false;
      const stateChanged = local.ok ? present(local.value) : false;
      if (!local.ok) statusFailure();
      if (stateChanged || (result?.ok && (action === "save-key" || action === "disconnect"))) await changed.current();
      success = !!result?.ok && local.ok;
      return success && local.ok && local.value.state !== "connecting";
    } catch { if (alive.current && ticket === generation.current) statusFailure(); return false; }
    finally { if (alive.current && ticket === generation.current) { busyRef.current = null; setBusy(null); } complete(success); }
  }

  return <NativeConnectionControls factory={factory} status={status} busy={busy} error={error} providers={providers} language={language} onAction={(action, id, value) => void run(action, id, value)} />;
}

export function NativeConnectionControls({ factory, status, busy, error, providers, language, onAction }: {
  factory: PiNativeFactory; status: PiNativeStatus | null; busy: Action | null; error: string; providers: readonly ProviderSummary[]; language: AppLanguage; onAction: (action: Action, interactionId?: string, value?: string) => void;
}) {
  const s = PI_NATIVE_STRINGS[language];
  const states = PROVIDER_STRINGS[language];
  const waiting = busy === "connect" || status?.state === "connecting";
  const hasConnection = status?.state === "connected" || status?.state === "reconnect-required";
  const provider = providers.find(row => row.kind === "pi-native" && row.id === status?.providerId && row.upstreamId === factory.id);
  const accountEmail = status?.accountEmail ?? (provider?.kind === "pi-native" ? provider.accountEmail : null) ?? null;
  const mobileGoogleHint = isMobile() && factory.id === "google" && !hasConnection;
  return <section className="native-provider" aria-label={factory.label}>
    <p className="native-provider-status" role="status"><span className={`status-dot ${waiting ? "busy" : status?.state === "connected" ? "connected" : status?.state === "reconnect-required" ? "red" : "grey"}`} aria-hidden="true" />{waiting ? s.connecting : status ? states[status.state] : states.loading}{hasConnection && status?.authType && <> · {status.authType === "oauth" ? s.oauth : s.apiKey}</>}{hasConnection && accountEmail && <> · {accountEmail}</>}</p>
    {mobileGoogleHint && <p className="panel-note">{language === "ms"
      ? "Di Android, gunakan kunci API Gemini dari Google AI Studio di bawah, atau sambungkan OpenRouter / GitHub Copilot untuk model Gemini tanpa kunci API."
      : "On Android, paste a Gemini API key from Google AI Studio below, or connect OpenRouter or GitHub Copilot OAuth to use Gemini models without an API key."}</p>}
    {factory.available && <p className="panel-note">{s.connectionNote}</p>}
    <p className="panel-note">{[factory.oauth ? `${s.oauth} (${factory.oauthAvailable ? s.canConnect : s.blocked})` : null, factory.apiKey ? `${s.apiKey} (${factory.apiKeyAvailable ? s.canConnect : s.blocked})` : null].filter(Boolean).join(" / ") || s.otherAuth}</p>
    {(factory.reason || !factory.available) && <p className="panel-note">{factory.reason || s.blocked}</p>}
    {factory.available && <p className="panel-note">{s.roles}: {factory.roles.join(", ") || s.none}</p>}
    <div className="inline-row" style={{ flexWrap: "wrap" }}>
      {waiting ? <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => onAction("cancel")}>{states.cancel}</button> : <>
        {factory.available && factory.oauthAvailable && status && <button type="button" className="primary-button" disabled={busy !== null} onClick={() => onAction("connect")}>{status.state === "reconnect-required" ? states.reconnect : factory.oauthLabel ?? s.connect}</button>}
        {hasConnection && <button type="button" className="danger-link" disabled={busy !== null} onClick={() => onAction("disconnect")}>{states.disconnect}</button>}
      </>}
    </div>
    {!waiting && status && factory.available && factory.apiKeyAvailable && <NativeKeyInput busy={busy !== null} language={language} label={factory.apiKeyLabel ?? s.apiKey} onSave={key => onAction("save-key", undefined, key)} />}
    {hasConnection && <p className="panel-note">{s.disconnectNote}</p>}
    {waiting && status?.prompt && <NativePrompt key={status.prompt.id} prompt={status.prompt} busy={busy !== null} language={language} onAction={onAction} />}
    {error && <p className="banner" role="alert">{error}</p>}
    {hasConnection && <div className="panel-section">
      <div className="section-head"><h3>{s.models}</h3><span className="section-note">{provider?.models.length ?? 0}</span></div>
      {provider?.models.length ? <div className="provider-model-list">{provider.models.map(model => <div className="line-row" key={model.id}><div><strong>{model.displayName ?? model.id}</strong><small>{model.id}</small></div></div>)}</div> : <p className="panel-note">{s.empty}</p>}
    </div>}
  </section>;
}

function NativeKeyInput({ busy, language, label, onSave }: { busy: boolean; language: AppLanguage; label: string; onSave: (key: string) => void }) {
  const s = PI_NATIVE_STRINGS[language];
  const [key, setKey] = useState("");
  return <div className="panel-section"><label className="field">{label}<input type="password" autoComplete="new-password" value={key} disabled={busy} onChange={event => setKey(event.target.value)} /></label>
    <button type="button" className="primary-button" disabled={busy || !key.trim()} onClick={() => { const value = key.trim(); setKey(""); onSave(value); }}>{s.saveKey}</button></div>;
}

export function NativePrompt({ prompt, busy, language, onAction }: {
  prompt: PiNativePrompt; busy: boolean; language: AppLanguage; onAction: (action: Action, interactionId?: string, value?: string) => void;
}) {
  const s = PI_NATIVE_STRINGS[language];
  const [value, setValue] = useState("");
  const input = prompt.kind === "manual" || prompt.kind === "select" || prompt.kind === "text" || prompt.kind === "secret";
  return <div className="panel-section">
    <p>{prompt.message}</p>
    {prompt.kind === "device" && prompt.userCode && <div className="inline-row"><strong>{s.userCode}: <code>{prompt.userCode}</code></strong>{prompt.canCopyCode && <button type="button" className="secondary-button" disabled={busy} onClick={() => onAction("copy", prompt.id)}>{s.copyCode}</button>}</div>}
    {prompt.canOpenBrowser && <button type="button" className="secondary-button" disabled={busy} onClick={() => onAction("open", prompt.id)}>{s.openBrowser}</button>}
    {input && <>
      <div className="field"><label htmlFor="native-prompt-value">{prompt.kind === "select" ? s.choose : prompt.kind === "text" ? s.enterText : prompt.kind === "secret" ? s.enterSecret : s.enterCode}</label>
        {prompt.kind === "select" ? <SettingsSelect id="native-prompt-value" label={s.choose} value={value} disabled={busy} onValueChange={nextValue => setValue(nextValue)}><option value="">{s.choose}</option>{prompt.options?.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</SettingsSelect>
          : <input id="native-prompt-value" type={prompt.kind === "text" ? "text" : "password"} autoComplete="off" value={value} disabled={busy} onChange={event => setValue(event.target.value)} />}
      </div>
      <button type="button" className="primary-button" disabled={busy || (!prompt.allowEmpty && !value.trim())} onClick={() => { const response = value; setValue(""); onAction("respond", prompt.id, response); }}>{s.continue}</button>
    </>}
  </div>;
}
