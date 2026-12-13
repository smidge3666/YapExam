import { SettingsSelect } from "./SettingsSelect.js";
import { useEffect, useMemo, useState } from "react";
import type { PiCatalogModel } from "@shared/types.js";
import { currentAppLanguage, PI_CATALOG_STRINGS } from "../i18n.js";
import { ModelPicker } from "./ModelPicker.js";

/** Static suggestions only. Selection adds an ordinary manual ID to the draft;
 * it never creates a provider, copies capability claims or performs discovery. */
export function PiCatalogBrowser({ onSelect }: { onSelect: (id: string) => void }) {
  const s = PI_CATALOG_STRINGS[currentAppLanguage()];
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<readonly PiCatalogModel[] | null>(null);
  const [error, setError] = useState(false);
  const [provider, setProvider] = useState("");
  const [query, setQuery] = useState("");
  const [candidate, setCandidate] = useState("");
  useEffect(() => {
    if (!open || rows !== null) return;
    let current = true;
    setError(false);
    void window.harness["provider:piCatalog"](undefined).then(result => {
      if (!current) return;
      if (result.ok) setRows(result.value);
      else setError(true);
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [open, rows]);
  const providers = useMemo(() => [...new Set(rows?.map(row => row.provider) ?? [])].sort(), [rows]);
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (rows ?? []).filter(row => row.provider === provider && (!needle ||
      row.id.toLowerCase().includes(needle) || row.name.toLowerCase().includes(needle)));
  }, [rows, provider, query]);
  const selected = results.find(row => row.id === candidate);
  return <div className="pi-catalog-browser">
    <button type="button" className="secondary-button pi-catalog-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? s.hide : s.browse}</button>
    {open && <div className="panel-section">
      <p className="panel-note">{s.note}</p>
      {error ? <p role="alert">{s.error}</p> : rows === null ? <p role="status">{s.loading}</p> : <>
        <div className="field"><label htmlFor="pi-catalog-provider">{s.provider}</label><SettingsSelect id="pi-catalog-provider" label={s.provider} value={provider} onValueChange={nextValue => { setProvider(nextValue); setCandidate(""); setQuery(""); }}>
          <option value="">{s.chooseProvider}</option>{providers.map(name => <option key={name} value={name}>{name}</option>)}
        </SettingsSelect></div>
        {provider && <>
          <label className="field">{s.search}<input value={query} onChange={event => { setQuery(event.target.value); setCandidate(""); }} /></label>
          <div className="field"><span>{s.model}</span><ModelPicker label={s.model} value={candidate} onChange={setCandidate} options={[
            { key: "empty", value: "", label: s.chooseModel },
            ...results.map(row => ({ key: row.id, value: row.id, label: row.name === row.id ? row.id : row.name + " / " + row.id })),
          ]} /></div>
          {!results.length && <p className="panel-note">{s.empty}</p>}
          {selected && <p className="panel-note">{s.upstream}: {selected.inputModalities.join(", ")} · {selected.contextLength.toLocaleString()} · {selected.thinkingLevels.join(", ")}</p>}
          <button type="button" className="secondary-button pi-catalog-add" disabled={!selected} onClick={() => { if (selected) { onSelect(selected.id); setCandidate(""); setOpen(false); } }}>{s.add}</button>
        </>}
      </>}
    </div>}
  </div>;
}
