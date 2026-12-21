import { useEffect, useRef, useState } from "react";
import { manifest as anki } from "../../../plugins/core/anki/manifest.js";
import { pluginRoleKey } from "@shared/plugin-paths.js";
import type { PluginManifest } from "@shared/plugin-sdk.js";
import { DEFAULT_THINKING } from "@shared/types.js";
import type { ModelRef, PluginRoleRoutingTable, ProviderSummary, Subject, ThinkingLevel } from "@shared/types.js";
import { ModelPicker } from "../ui/ModelPicker.js";
import { SettingsSelect } from "../ui/SettingsSelect.js";
import { unwrap } from "./host.js";

type Option = ModelRef & { value: string; label: string };
export function usePluginRoles({ plugins, providers, options, levels, subjects, onSubjects }: {
  plugins: readonly PluginManifest[]; providers: readonly ProviderSummary[]; options: readonly Option[];
  levels(providerId: string, modelId: string): readonly ThinkingLevel[];
  subjects: readonly Subject[]; onSubjects(): Promise<void>;
}) {
  const [routes, setRoutes] = useState<PluginRoleRoutingTable>();
  const [subjectId, setSubjectId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    void unwrap(window.harness["settings:getPluginRoleRouting"](undefined))
      .then(value => { if (active) setRoutes(value); })
      .catch(() => { if (active) setError("Could not load plugin roles."); });
    return () => { active = false; };
  }, []);
  const subject = subjects.find(s => s.id === subjectId);
  const rows = (manifests: readonly PluginManifest[], target?: Subject) => manifests.flatMap(plugin => (plugin.agentRoles ?? []).map(role => {
    const key = pluginRoleKey(plugin.id, role.id);
    const title = plugin.id === anki.id ? plugin.name : plugin.name + " · " + role.name;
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
    const available = choices.some(option => option.value === current);
    const supported = selected ? levels(selected.providerId, selected.modelId) : [];
    const thinking = entry?.model && entry.thinking?.kind === "preset" ? entry.thinking.level : "";
    const inherited = target && entry?.model && !entry.thinking && routes ? routes[key]?.thinking ?? DEFAULT_THINKING : undefined;
    const incompatible = inherited?.kind === "preset" ? !supported.includes(inherited.level)
      : inherited?.kind === "custom" && providers.some(p => p.id === selected?.providerId && p.kind === "pi-native");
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
        const fields = { temperature: entry?.model ? entry.temperature : null, maxOutputTokens: entry?.model ? entry.maxOutputTokens : null };
        if (target) {
          const pluginRoleOverrides = { ...target.settings.pluginRoleOverrides };
          if (model) pluginRoleOverrides[key] = { model, ...fields, thinking: preset ? { kind: "preset", level: preset } : null };
          else delete pluginRoleOverrides[key];
          await unwrap(window.harness["subject:updateSettings"]({ subjectId: target.id, settings: { pluginRoleOverrides } }));
          await onSubjects();
        } else {
          const routing = { ...routes };
          if (model) routing[key] = { model, ...fields, thinking: { kind: "preset", level: preset ?? allowed[0]! } };
          else delete routing[key];
          setRoutes(await unwrap(window.harness["settings:updatePluginRoleRouting"]({ routing })));
        }
      } catch { setError("Could not save plugin roles."); }
      finally { lock.current = false; setSaving(false); }
    };
    return <div className="routing-grid" key={key}>
      <span className="routing-role" title={role.description}>{title}{role.requiresVision && " (vision)"}</span>
      <ModelPicker label={label + " model"} value={current} disabled={saving || !routes} onChange={value => void update(value)}
        options={[
          { key: "clear", value: "", label: target ? "Use global" : "Unassigned" },
          ...(selected && !available ? [{ key: "missing", value: current, label: current + " (unavailable)", disabled: true }] : []),
          ...choices.map(o => ({ key: o.value, value: o.value, label: o.label })),
        ]} />
      <SettingsSelect aria-label={label + " thinking level"} label={label + " thinking level"} value={thinking} disabled={saving || !available || !routes}
        onValueChange={level => void update(current, level)}>
        {target && <option value="">Use global{inherited?.kind === "preset" && " (" + inherited.level + ")"}</option>}
        {!target && !thinking && <option value="" disabled>{selected ? "Custom" : "—"}</option>}
        {thinking && !supported.includes(thinking) && <option value={thinking} disabled>{thinking} (unsupported)</option>}
        {supported.map(level => <option key={level} value={level}>{level}</option>)}
      </SettingsSelect>
      {incompatible && <span role="alert" style={{ gridColumn: "1 / -1" }}>
        This model does not support the global thinking level ({inherited?.kind === "preset" ? inherited.level : "custom"}).
        Choose a supported level for this subject.
      </span>}
    </div>;
  }));
  // Keep one routing snapshot for the built-in picker and plugin overrides.
  const others = plugins.filter(plugin => plugin.id !== anki.id);
  const panel = (others.length > 0 || (plugins.length > 0 && subjects.length > 0)) && <section className="panel"><div className="panel-body">
    <h2>Plugin roles</h2>
    {rows(others)}
    {!!subjects.length && <>
      <h3>Subject overrides</h3>
      <SettingsSelect aria-label="Plugin role subject" label="Plugin role subject" value={subject?.id ?? ""} disabled={saving} onValueChange={setSubjectId}>
        <option value="">Choose subject…</option>
        {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </SettingsSelect>
      {subject && rows(plugins, subject)}
    </>}
  </div></section>;
  return { ankiRow: rows([anki]), panel, error };
}
