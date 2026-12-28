import { isWeb } from "../mobile-lifecycle.js";
import { PaperOperationDialog } from "../ui/PaperOperationDialog.js";
import { AnswerPreferencesContext } from "../ui/AnswerPreferences.js";
import type { CorePlugin } from "./core-plugins.js";
import { useContext, useState } from "react";
import type { PluginManifest } from "@shared/plugin-sdk.js";
import { PluginMount, usePlugins } from "./PluginMount.js";
import { SubjectOverride } from "./PluginRoles.js";
import { unwrap } from "./host.js";
import { chord, reserved } from "./shortcuts.js";

export function PluginsSettings({ preview }: { preview: boolean }) {
  const { host, config, status, settingsPanes, commands } = usePlugins();
  const [prompt, setPrompt] = useState<"trust" | PluginManifest | null>(null);
  const [settings, setSettings] = useState("");
  const prefs = useContext(AnswerPreferencesContext);
  const [conflict, setConflict] = useState("");
  const [feedback, setFeedback] = useState<{ role: "status" | "alert"; message: string }>();
  const [busy, setBusy] = useState(false);
  if (!config) return <p>Plugin settings unavailable.</p>;
  const run = async (action: () => Promise<unknown>) => {
    setPrompt(null);
    setBusy(true);
    setFeedback(undefined);
    setConflict("");
    try { await action(); }
    catch (error) {
      setFeedback({ role: "alert", message: error instanceof Error ? error.message : "A plugin action failed." });
    } finally { setBusy(false); }
  };
  const trust = config.thirdPartyEnabled;
  const blocked = !trust || config.safeMode;
  const card = (plugin: PluginManifest, core?: CorePlugin) => {
    const { id } = plugin;
    const panes = settingsPanes.filter(p => p.ctx.manifest.id === id);
    const error = Object.hasOwn(config.crashDisabled, id) ? config.crashDisabled[id] : status[id]?.error;
    const enabled = core ? (config.enabled[id] ?? core.defaultEnabled) : config.enabled[id] === true;
    const details = <>
      <p>{plugin.description}</p>
      <div className="plugin-row">{plugin.capabilities.map(cap => <code key={cap}>{cap}</code>)}</div>
      {plugin.agentRoles?.map(role => <div className="plugin-row" key={role.id}>
        {role.name !== plugin.name && <span>{role.name}</span>}{role.requiresVision && <code>vision</code>}
      </div>)}
    </>;
    return <article className="plugin-card" key={id}>
      <div className="plugin-row">
        <strong>{plugin.name}</strong><small>v{plugin.version}</small>
        {panes.length > 0 && <button type="button" aria-label={plugin.name + " settings"} aria-expanded={settings === id}
          onClick={() => setSettings(settings === id ? "" : id)}>⚙</button>}
        <label><input type="checkbox" role="switch" aria-label={"Enable " + plugin.name} checked={enabled}
          disabled={!core && blocked && !enabled} onChange={() => run(() => host.configure({ enabled: { [id]: !enabled }, clearCrash: id }))} /> Enabled</label>
      </div>
      {!core && <small>{id}{plugin.author && " · " + plugin.author}{blocked && enabled && " · Paused"}</small>}
      {host.mobile ? <details><summary>Plugin details</summary>{details}</details> : details}
      {!core && enabled && !blocked && !error && !preview && !!plugin.agentRoles?.length && <SubjectOverride plugin={plugin} />}
      {error && <p role="alert">{error}</p>}
      {!host.mobile && commands.filter(c => c.ctx.manifest.id === id).map(({ key, def }) => {
        const binding = Object.hasOwn(config.shortcutOverrides, key) ? config.shortcutOverrides[key] : def.defaultShortcut;
        const save = (value: string | null) => run(() => host.configure({ shortcutOverrides: { [key]: value } }));
        return <div className="plugin-row" key={key}>
          <label>{def.title} <input aria-label={"Shortcut for " + def.title} readOnly value={binding ?? "Off"} title="Press a shortcut to rebind"
            onKeyDown={event => {
              if (["Tab", "Control", "Meta", "Shift", "Alt", "Escape"].includes(event.key) || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (reserved(event.nativeEvent, prefs, host.mobile, host.hasChoice)) {
                setConflict(key);
                return;
              }
              void save(chord(event.nativeEvent));
            }} /></label>
          <button type="button" onClick={() => save(null)}>Disable shortcut</button>
          {def.defaultShortcut && <button type="button" onClick={() => save(def.defaultShortcut!)}>Reset</button>}
          {conflict === key && <small role="alert">YapExam uses this shortcut. Choose another combination.</small>}
        </div>;
      })}
      {!core && <button type="button" onClick={() => setPrompt(plugin)}>Uninstall</button>}
      {settings === id && !preview && panes.map(item => <PluginMount key={item.key} item={item} />)}
    </article>;
  };
  const remove = (id: string, deleteData: boolean) => run(() => host.uninstall(id, deleteData));
  const importZip = () => run(() => host.apply(async () => {
    const { status, plugin, snapshot } = await unwrap(window.harness["plugins:importZip"](undefined));
    if (plugin && status !== "canceled") {
      setFeedback({ role: "status", message: status === "updated"
        ? plugin.name + " updated. Review its capabilities and re-enable it to use the new version."
        : plugin.name + " installed. Review its capabilities before enabling it." });
    }
    return snapshot;
  }));
  return <section className="panel plugin-settings">
    <fieldset className="panel-body" disabled={busy}>
      <h2>Core Plugins</h2>
      {host.core.map(core => card(core.manifest, core))}
      <h2>Third-Party Plugins</h2>
      {isWeb() ? <p>Third-party plugins are only available in the desktop and Android apps.</p> : <>
        <label><input type="checkbox" role="switch" checked={trust}
          onChange={() => trust ? run(() => host.configure({ thirdPartyEnabled: false })) : setPrompt("trust")} /> Trust third-party plugins</label>
        <label><input type="checkbox" role="switch" checked={config.safeMode}
          onChange={() => run(() => host.configure({ safeMode: !config.safeMode }))} /> Safe Mode</label>
        <p>Safe Mode pauses all third-party plugins. Core plugins stay available.</p>
        <div className="plugin-row">
          <button type="button" onClick={importZip}>Import .zip</button>
          {!host.mobile && <button type="button" onClick={() => run(async () => {
            if (!(await unwrap(window.harness["plugins:openFolder"](undefined))).opened) throw Error("Could not open the plugins folder.");
          })}>Open Plugins Folder</button>}
          <button type="button" onClick={() => run(() => host.refresh(true))}>Reload Plugins</button>
        </div>
        {config.warnings.map(warning => <p key={warning} role="alert">{warning}</p>)}
        {config.plugins.map(plugin => card(plugin))}
      </>}
      {feedback && <p role={feedback.role}>{feedback.message}</p>}
    </fieldset>
    {prompt && <PaperOperationDialog alert small initialFocus="[data-mobile-back]" onClose={() => setPrompt(null)}>{titleId =>
      <>
        <h2 id={titleId} tabIndex={-1}>{prompt === "trust" ? "Trust third-party code?" : "Uninstall " + prompt.name + "?"}</h2>
        <p id={titleId + "-body"}>{prompt === "trust" ? "Plugins run without isolation. They can read and change your papers, answers and app data. On Android they share the WebView and can access native services, including credentials and network requests. Only enable code you trust." : "Keep saved settings and data for a future reinstall, or permanently delete them."}</p>
        <div className="modal-actions">
          <button type="button" data-mobile-back onClick={() => setPrompt(null)}>Cancel</button>
          {prompt === "trust" ? <button type="button" onClick={() => run(() => host.configure({ thirdPartyEnabled: true }))}>I trust these plugins</button> : <>
            <button type="button" onClick={() => remove(prompt.id, false)}>Keep data</button>
            <button type="button" onClick={() => remove(prompt.id, true)}>Delete data</button>
          </>}
        </div>
      </>
    }</PaperOperationDialog>}
  </section>;
}
