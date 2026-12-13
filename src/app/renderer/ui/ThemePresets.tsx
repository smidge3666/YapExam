import { SettingsSelect } from "./SettingsSelect.js";
import { useState } from "react";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { resolveCustomPresets, THEME_PRESETS, themeMode, validPresetName, type Theme } from "./palette.js";

export function ThemePresets({ theme, setTheme }: { theme: Theme; setTheme: (theme: Theme) => void }) {
  const [custom, setCustom] = useState(() => {
    try { return resolveCustomPresets(JSON.parse(readStored(STORAGE_KEYS.themePresets) ?? "null")); }
    catch { return []; }
  });
  const [name, setName] = useState("");
  const builtIn = Object.entries(THEME_PRESETS).map(([name, palette]) => ({ name, ...palette }));
  const presets = [...builtIn, ...custom];
  const selected = presets.find(preset => preset.name === theme.name);
  const valid = validPresetName(name, custom);
  const save = () => {
    if (!valid) return;
    const preset = { ...theme, name: name.trim() };
    const next = [...custom, preset];
    setCustom(next);
    writeStored(STORAGE_KEYS.themePresets, JSON.stringify(next));
    setTheme(preset);
    setName("");
  };
  return <div className="presets">
    <div className="field"><label htmlFor="theme-preset-setting">Theme preset</label>
      <SettingsSelect id="theme-preset-setting" label="Theme preset" data-testid="theme-preset-select" value={selected?.name ?? ""} onValueChange={nextValue => {
        const preset = presets.find(item => item.name === nextValue);
        if (preset) setTheme(preset);
      }}>
        {!selected && <option value="" disabled>Unsaved custom theme</option>}
        {(["dark", "light"] as const).map(mode => <optgroup key={mode} label={mode === "dark" ? "Dark" : "Light"}>{builtIn.filter(preset => themeMode(preset) === mode).map(preset => <option key={preset.name} value={preset.name}>{preset.name}</option>)}</optgroup>)}
        {custom.length > 0 && <optgroup label="Saved">{custom.map(preset => <option key={preset.name} value={preset.name}>{preset.name}</option>)}</optgroup>}
      </SettingsSelect>
    </div>
    <div className="preset-save">
      <label className="field">New preset name
        <input type="text" data-testid="theme-preset-name" value={name} maxLength={64} onChange={event => setName(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") save(); }} aria-invalid={name.trim().length > 0 && !valid} />
      </label>
      <button type="button" className="secondary-button" data-testid="theme-preset-save" disabled={!valid} onClick={save}>Save preset</button>
    </div>
    {name.trim() && !valid && <span className="field-note" role="status">Choose a unique preset name.</span>}
  </div>;
}
