import { useEffect, useState } from "react";
import { PAGE_TIMEOUT_DEFAULT_SECONDS, PAGE_TIMEOUT_MIN_SECONDS, PAGE_TIMEOUT_MAX_SECONDS, validPageTimeoutSeconds } from "@shared/analysis-preferences.js";

export function GeneralSettings() {
  const [saved, setSaved] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void window.harness["settings:pageTimeout"]().then(result => {
      if (!live) return;
      if (result.ok) { setSaved(result.value); setDraft(String(result.value)); }
      else setError(result.error.message);
    });
    return () => { live = false; };
  }, []);
  const seconds = Number(draft);
  const valid = validPageTimeoutSeconds(seconds);
  const save = async () => {
    if (busy || saved === null || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const result = await window.harness["settings:updatePageTimeout"]({ seconds });
      if (result.ok) { setSaved(result.value); setDraft(String(result.value)); }
      else setError(result.error.message);
    } finally { setBusy(false); }
  };
  return <section className="panel">
    <div className="panel-body">
      <h2>General</h2>
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <label className="field">Page analysis timeout (seconds)
          <input type="number" min={PAGE_TIMEOUT_MIN_SECONDS} max={PAGE_TIMEOUT_MAX_SECONDS} step={1}
            value={draft} disabled={saved === null || busy} onChange={event => setDraft(event.target.value)} />
        </label>
        <p className="field-note">Maximum time for each Vision model attempt. Default: {PAGE_TIMEOUT_DEFAULT_SECONDS} seconds. Applies to the next analysis or retry.</p>
        <button type="submit" className="primary-button" disabled={saved === null || busy || !valid || seconds === saved}>Save</button>
        <button type="button" className="secondary-button" disabled={saved === null || busy || seconds === PAGE_TIMEOUT_DEFAULT_SECONDS} onClick={() => setDraft(String(PAGE_TIMEOUT_DEFAULT_SECONDS))}>Reset to default</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </div>
  </section>;
}
