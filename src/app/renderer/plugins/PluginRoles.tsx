import { useEffect, useRef, useState } from "react";
import { manifest as anki } from "../../../plugins/core/anki/manifest.js";
import { pluginRoleKey } from "@shared/plugin-paths.js";
import type { PluginManifest } from "@shared/plugin-sdk.js";
import { ANTIGRAVITY_PROVIDER_ID, DEFAULT_THINKING } from "@shared/types.js";
import type { ModelRef, PluginRoleRoutingTable, ProviderSummary, Subject, ThinkingLevel } from "@shared/types.js";
import { PaperOperationDialog } from "../ui/PaperOperationDialog.js";
import { useModelOptions } from "../ui/PiNativeSettings.js";
import { ANTIGRAVITY_STRINGS, currentAppLanguage } from "../i18n.js";
import { ModelPicker } from "../ui/ModelPicker.js";
import { SettingsSelect } from "../ui/SettingsSelect.js";
import { unwrap } from "./host.js";

type Option = ModelRef & { value: string; label: string };
export function usePluginRoles({ providers, options, levels, onSaved }: {
  providers: readonly ProviderSummary[]; options: readonly Option[];
  levels(providerId: string, modelId: string): readonly ThinkingLevel[];
  onSaved?(subject: Subject): void;
}) {
  const [routes, setRoutes] = useState<PluginRoleRoutingTable>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    void unwrap(window.harness["settings:getPluginRoleRouting"](undefined))
      .then(value => { if (active) setRoutes(value); })
      .catch(() => { if (active) setError("Could not load models."); });
    return () => { active = false; };
  }, []);
  const rows = (manifests: readonly PluginManifest[], target?: Subject) => manifests.flatMap(plugin => (plugin.agentRoles ?? []).map(role => {
    const key = pluginRoleKey(plugin.id, role.id);
    const title = plugin.id === anki.id ? role.name : plugin.name + " · " + role.name;
    const label = target ? target.name + " · " + title : title;
    const entry = target ? target.settings.pluginRoleOverrides?.[key] : routes?.[key];
    const selected = entry?.model;
    const current = selected ? selected.providerId + ":" + selected.modelId : "";
    const choices = options.filter(option => {
      const provider = providers.find(p => p.id === option.providerId);
      const model = provider?.models.find(m => m.id === option.modelId);
      return (!role.requiresVision || model?.inputModalities?.includes("image")) &&
        (provider?.kind !== "pi-native" || model?.metadataSource === "pi" && model.inputModalities.includes("text")) &&
        levels(option.providerId, option.modelId).length > 0;
    });
    const acp = selected?.providerId === ANTIGRAVITY_PROVIDER_ID;
    const acpStrings = ANTIGRAVITY_STRINGS[currentAppLanguage()];
    const incompatibleLimits = acp && target && (routes?.[key]?.temperature != null || routes?.[key]?.maxOutputTokens != null);
    const available = choices.some(option => option.value === current);
    const supported = selected ? levels(selected.providerId, selected.modelId) : [];
    const thinking = entry?.model && entry.thinking?.kind === "preset" ? entry.thinking.level : "";
    const inherited = target && entry?.model && !entry.thinking && routes ? routes[key]?.thinking ?? DEFAULT_THINKING : undefined;
    const incompatible = inherited?.kind === "preset" ? !supported.includes(inherited.level)
      : inherited?.kind === "custom" && providers.some(p => p.id === selected?.providerId && p.kind !== "api-compatible");
    const update = async (value: string, level?: string) => {
      if (lock.current || !routes) return;
      lock.current = true;
      setSaving(true);
      setError("");
      try {
        const option = choices.find(o => o.value === value);
        const model = option && { providerId: option.providerId, modelId: option.modelId };
        const allowed = model ? levels(model.providerId, model.modelId) : [];
        const preset = allowed.find(l => l === (level ?? thinking));
        const retainTuning = model?.providerId !== ANTIGRAVITY_PROVIDER_ID && entry?.model;
        const fields = { temperature: retainTuning ? entry.temperature : null, maxOutputTokens: retainTuning ? entry.maxOutputTokens : null };
        if (target) {
          const pluginRoleOverrides = { ...target.settings.pluginRoleOverrides };
          if (model) pluginRoleOverrides[key] = { model, ...fields, thinking: preset ? { kind: "preset", level: preset } : null };
          else delete pluginRoleOverrides[key];
          const updated = await unwrap(window.harness["subject:updateSettings"]({ subjectId: target.id, settings: { pluginRoleOverrides } }));
          onSaved?.(updated);
        } else {
          const routing = { ...routes };
          if (model) routing[key] = { model, ...fields, thinking: { kind: "preset", level: preset ?? allowed[0]! } };
          else delete routing[key];
          setRoutes(await unwrap(window.harness["settings:updatePluginRoleRouting"]({ routing })));
        }
      } catch { setError("Could not save the model."); }
      finally { lock.current = false; setSaving(false); }
    };
    return <div className="routing-grid" key={key}>
      <span className="routing-role" title={role.description}>{title}{plugin.id !== anki.id && role.requiresVision && " (vision)"}</span>
      <ModelPicker label={label + " model"} value={current} disabled={saving || !routes} onChange={value => void update(value)}
        options={[
          { key: "clear", value: "", label: target ? "Use global" : "Unassigned" },
          ...(selected && !available ? [{ key: "missing", value: current, label: current + " (unavailable)", disabled: true }] : []),
          ...choices.map(o => ({ key: o.value, value: o.value, label: o.label })),
        ]} />
      {target && <span>Thinking</span>}
      <SettingsSelect aria-label={label + " thinking level"} label={label + " thinking level"} value={thinking} disabled={saving || !available || !routes}
        onValueChange={level => void update(current, level)}>
        {target && <option value="">Use global{inherited?.kind === "preset" && " (" + inherited.level + ")"}</option>}
        {!target && !thinking && <option value="" disabled>{selected ? "Custom" : "—"}</option>}
        {thinking && !supported.includes(thinking) && <option value={thinking} disabled>{thinking} (unsupported)</option>}
        {supported.map(level => <option key={level} value={level}>{acp && level === "off" ? acpStrings.defaults : level}</option>)}
      </SettingsSelect>
      {incompatibleLimits && <span role="alert" style={{ gridColumn: "1 / -1" }}>{acpStrings.inheritedLimits}</span>}
      {incompatible && <span role="alert" style={{ gridColumn: "1 / -1" }}>
        This model does not support the global thinking level ({inherited?.kind === "preset" ? inherited.level : "custom"}).
        Choose a supported level for this subject.
      </span>}
    </div>;
  }));
  return { rows, saving, error };
}

export function SubjectOverride({ plugin, initialSubjectId, disabled }: {
  plugin: PluginManifest; initialSubjectId?: string | null; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="secondary-button subject-override" disabled={disabled}
      onClick={() => setOpen(true)}>Subject override</button>
    {open && <OverrideDialog plugin={plugin} initialSubjectId={initialSubjectId} close={() => setOpen(false)} />}
  </>;
}

function OverrideDialog({ plugin, initialSubjectId, close }: {
  plugin: PluginManifest; initialSubjectId?: string | null; close(): void;
}) {
  const [subjects, setSubjects] = useState<readonly Subject[]>();
  const [providers, setProviders] = useState<readonly ProviderSummary[]>([]);
  const [subjectId, setSubjectId] = useState(initialSubjectId);
  const [failed, setFailed] = useState(false);
  const { providerOptions, allowedThinking } = useModelOptions(providers);
  const { rows, saving, error } = usePluginRoles({
    providers, options: providerOptions, levels: allowedThinking,
    onSaved: updated => setSubjects(current => current?.map(s => s.id === updated.id ? updated : s)),
  });
  useEffect(() => {
    let active = true;
    void Promise.all([unwrap(window.harness["subject:list"](undefined)), unwrap(window.harness["provider:list"](undefined))])
      .then(([list, available]) => {
        if (active) { setSubjects(list); setProviders(available); }
      }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const subject = subjectId ? subjects?.find(s => s.id === subjectId) : subjects?.length === 1 ? subjects[0] : undefined;
  return <PaperOperationDialog busy={saving} onClose={close}>{titleId => <>
    <div className="modal-header">
      <h2 id={titleId} tabIndex={-1}>Subject override</h2>
      <button type="button" className="close-button" data-mobile-back aria-label="Close" disabled={saving} onClick={close}>×</button>
    </div>
    <div className="field plugin-override">
      {failed ? <p role="alert">Could not load settings.</p> : !subjects ? <p>Loading…</p> : !subjects.length ? <p>No subjects yet.</p> : <>
        <label htmlFor={titleId + "-subject"}>Subject</label>
        <SettingsSelect id={titleId + "-subject"} aria-label="Subject" label="Subject" value={subject?.id ?? ""} disabled={saving} onValueChange={setSubjectId}>
          {!subject && <option value="" disabled>Choose subject…</option>}
          {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SettingsSelect>
        {subject && rows([plugin], subject)}
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </>}</PaperOperationDialog>;
}
