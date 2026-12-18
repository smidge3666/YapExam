import { Component, createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { PaperOperationDialog } from "../ui/PaperOperationDialog.js";
import type { Registration } from "./registry.js";
import type { PluginHost } from "./host.js";
import { dispatchCommand } from "./shortcuts.js";
import { AnswerPreferencesContext } from "../ui/AnswerPreferences.js";
import "./plugins.css";

const Context = createContext<PluginHost | null>(null);
export function usePlugins() {
  const host = useContext(Context)!;
  return { host, ...useSyncExternalStore(host.subscribe, host.snapshot) };
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? <p role="alert">This plugin view could not open.</p> : this.props.children; }
}

function Container({ item }: { item: Registration }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const cleanup = item.def.mount(el, item.ctx);
    return () => {
      try { cleanup?.(); } catch { /* Continue removing the mount even on plugin failure. */ }
      el.replaceChildren();
    };
  }, [item]);
  return <div className={"plugin-mount plugin-" + item.ctx.manifest.id} ref={ref} data-gesture-exclude="true" />;
}

export function PluginMount({ item }: { item: Registration }) {
  return <Boundary key={item.key}><Container item={item} /></Boundary>;
}

function Feedback() {
  const { host, activeModals, config, notice } = usePlugins();
  const [dismissed, setDismissed] = useState("");
  const crashes = Object.keys(config?.crashDisabled ?? {}).join(", ");
  useEffect(() => { if (!crashes) setDismissed(""); }, [crashes]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => host.update({ notice: undefined }), 4500);
    return () => clearTimeout(timer);
  }, [host, notice]);
  return <>
    {notice && <div className="plugin-notice" role="status" data-tone={notice.tone}>{notice.message}</div>}
    {crashes && crashes !== dismissed && <div className="plugin-notice recovery" role="alert">Disabled after startup failure — {crashes}. Review in Settings → Plugins.
      <button type="button" aria-label="Dismiss" onClick={() => setDismissed(crashes)}>×</button></div>}
    {activeModals.map(item => <PaperOperationDialog key={item.key} onClose={item.close}>{titleId => <>
      <div className="modal-header"><h2 id={titleId} tabIndex={-1}>{item.def.label}</h2>
        <button type="button" className="secondary-button" data-mobile-back onClick={item.close}>Close</button>
      </div>
      <PluginMount item={item} />
    </>}</PaperOperationDialog>)}
  </>;
}

export function PluginHostProvider({ host, children }: { host: PluginHost; children: ReactNode }) {
  const prefs = useContext(AnswerPreferencesContext);
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => { if (mounted) void host.refresh().catch(host.warn); });
    return () => { mounted = false; void host.stop(); };
  }, [host]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => dispatchCommand(host, prefs, event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [host, prefs]);
  return <Context.Provider value={host}>{children}<Feedback /></Context.Provider>;
}
