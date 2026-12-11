import { useEffect, useState } from "react";
import { PRELOAD_PAGE_OPTIONS, resolvePreloadPages } from "../pdf/preload-window.js";
import { updatePdfPreload, usePdfPreloadPages } from "./pdf-preload-preference.js";
import { clearPdfRenderCache, pdfRenderCacheUsage } from "../pdf/render-cache.js";
import { suspendCoverThumbs, clearCoverThumbs } from "../pdf/cover-thumb-queue.js";
import { PAGE_TIMEOUT_DEFAULT_SECONDS, PAGE_TIMEOUT_MIN_SECONDS, PAGE_TIMEOUT_MAX_SECONDS, validPageTimeoutSeconds } from "@shared/analysis-preferences.js";
import { DrawingPreferenceControls } from "./AnswerPreferences.js";

export function GeneralSettings() {
  const preloadPages = usePdfPreloadPages();
  const [saved, setSaved] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cacheUsage, setCacheUsage] = useState<Awaited<ReturnType<typeof pdfRenderCacheUsage>> | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [cacheError, setCacheError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => void pdfRenderCacheUsage().then(value => {
      if (active) { setCacheUsage(value); setCacheError(null); }
    }, () => { if (active) setCacheError("PDF cache usage is unavailable."); });
    refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  const clearCache = async () => {
    if (cacheBusy) return;
    setCacheBusy(true);
    setCacheError(null);
    try {
      await suspendCoverThumbs();
      await clearPdfRenderCache();
      setCacheUsage(await pdfRenderCacheUsage());
    } catch { setCacheError("Could not clear PDF cache. Try again."); }
    finally { clearCoverThumbs(); setCacheBusy(false); }
  };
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
      <label className="field">PDF page preloading
        <select value={preloadPages} onChange={event => updatePdfPreload(resolvePreloadPages(event.target.value))}>
          {PRELOAD_PAGE_OPTIONS.map(pages => <option key={pages} value={pages}>{pages === "all" ? "Entire PDF (background)" : pages === 0 ? "Visible pages only" : `${pages} page${pages === 1 ? "" : "s"} ahead and behind${pages === 2 ? " (default)" : ""}`}</option>)}
        </select>
      </label>
      <p className="field-note">Previously rendered pages are cached in every mode. Entire PDF prepares the remaining pages of each opened paper in the background, within cache limits.</p>
      <div className="field">PDF cache</div>
      <p className="field-note" data-testid="pdf-cache-usage">{cacheUsage ? `${(cacheUsage.usedBytes / 1048576).toFixed(1)} / ${Math.round(cacheUsage.limitBytes / 1048576)} MiB on disk · ${(cacheUsage.memoryBytes / 1048576).toFixed(1)} MiB in memory` : "Reading cache usage…"}</p>
      <button type="button" className="secondary-button" disabled={cacheBusy} onClick={() => void clearCache()}>{cacheBusy ? "Clearing PDF cache…" : "Clear PDF cache"}</button>
      <p className="field-note">Only derived page images are removed. Your PDFs, answers and grades are kept.</p>
      {cacheError && <p role="alert">{cacheError}</p>}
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
      <DrawingPreferenceControls />
    </div>
  </section>;
}
