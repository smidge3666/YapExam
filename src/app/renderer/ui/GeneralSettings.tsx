import { useEffect, useState } from "react";
import { PRELOAD_PAGE_OPTIONS, resolvePreloadPages } from "../pdf/preload-window.js";
import { updatePdfPreload, usePdfPreloadPages } from "./pdf-preload-preference.js";
import { clearPdfRenderCache, pdfRenderCacheUsage } from "../pdf/render-cache.js";
import { suspendCoverThumbs, clearCoverThumbs } from "../pdf/cover-thumb-queue.js";
import {
  ANALYSIS_IMAGE_FORMAT_DEFAULT,
  PAGE_TIMEOUT_DEFAULT_SECONDS,
  PAGE_TIMEOUT_MAX_SECONDS,
  PAGE_TIMEOUT_MIN_SECONDS,
  VISION_CONCURRENCY_DEFAULT,
  VISION_CONCURRENCY_MAX,
  VISION_CONCURRENCY_MIN,
  validAnalysisImageFormat,
  validPageTimeoutSeconds,
  validVisionConcurrency,
  type AnalysisImageFormat,
  type AnalysisPreferences,
} from "@shared/analysis-preferences.js";
import { DrawingPreferenceControls } from "./AnswerPreferences.js";

export function GeneralSettings() {
  const preloadPages = usePdfPreloadPages();
  const [saved, setSaved] = useState<AnalysisPreferences | null>(null);
  const [timeoutDraft, setTimeoutDraft] = useState("");
  const [concurrencyDraft, setConcurrencyDraft] = useState("");
  const [formatDraft, setFormatDraft] = useState<AnalysisImageFormat>(ANALYSIS_IMAGE_FORMAT_DEFAULT);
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
    void window.harness["settings:analysisPreferences"]().then(result => {
      if (!live) return;
      if (result.ok) {
        setSaved(result.value);
        setTimeoutDraft(String(result.value.pageTimeoutSeconds));
        setConcurrencyDraft(String(result.value.visionConcurrency));
        setFormatDraft(result.value.analysisImageFormat);
      } else setError(result.error.message);
    });
    return () => { live = false; };
  }, []);
  const seconds = Number(timeoutDraft);
  const concurrency = Number(concurrencyDraft);
  const valid = validPageTimeoutSeconds(seconds) && validVisionConcurrency(concurrency) && validAnalysisImageFormat(formatDraft);
  const dirty = saved !== null && (
    seconds !== saved.pageTimeoutSeconds ||
    concurrency !== saved.visionConcurrency ||
    formatDraft !== saved.analysisImageFormat
  );
  const isDefault = seconds === PAGE_TIMEOUT_DEFAULT_SECONDS &&
    concurrency === VISION_CONCURRENCY_DEFAULT &&
    formatDraft === ANALYSIS_IMAGE_FORMAT_DEFAULT;
  const save = async () => {
    if (busy || saved === null || !valid || !dirty) return;
    setBusy(true);
    setError(null);
    try {
      const result = await window.harness["settings:updateAnalysisPreferences"]({
        pageTimeoutSeconds: seconds,
        visionConcurrency: concurrency,
        analysisImageFormat: formatDraft,
      });
      if (result.ok) {
        setSaved(result.value);
        setTimeoutDraft(String(result.value.pageTimeoutSeconds));
        setConcurrencyDraft(String(result.value.visionConcurrency));
        setFormatDraft(result.value.analysisImageFormat);
        window.dispatchEvent(new Event("yapexam:analysis-preferences-change"));
      } else setError(result.error.message);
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
        <label className="field">Parallel Vision pages
          <input type="number" min={VISION_CONCURRENCY_MIN} max={VISION_CONCURRENCY_MAX} step={1}
            value={concurrencyDraft} disabled={saved === null || busy} onChange={event => setConcurrencyDraft(event.target.value)} />
        </label>
        <p className="field-note">Maximum pages sent to the Vision model at once during Stage 1 scanning ({VISION_CONCURRENCY_MIN}–{VISION_CONCURRENCY_MAX}). Default: {VISION_CONCURRENCY_DEFAULT}. Lower this if your provider returns rate-limit errors. Applies to the next analysis or retry.</p>
        <label className="field">Page scan image format
          <select value={formatDraft} disabled={saved === null || busy} onChange={event => {
            if (validAnalysisImageFormat(event.target.value)) setFormatDraft(event.target.value);
          }}>
            <option value="webp">WebP (default — smaller, faster)</option>
            <option value="png">PNG (lossless — compatibility fallback)</option>
          </select>
        </label>
        <p className="field-note">Format used for initial Stage 1 page scanning. Automatic and manual page retries always use PNG, as do grading, Practice and handwriting. Applies to the next analysis or retry.</p>
        <label className="field">Page analysis timeout (seconds)
          <input type="number" min={PAGE_TIMEOUT_MIN_SECONDS} max={PAGE_TIMEOUT_MAX_SECONDS} step={1}
            value={timeoutDraft} disabled={saved === null || busy} onChange={event => setTimeoutDraft(event.target.value)} />
        </label>
        <p className="field-note">Maximum time for each Vision model attempt. Default: {PAGE_TIMEOUT_DEFAULT_SECONDS} seconds. Applies to the next analysis or retry.</p>
        <button type="submit" className="primary-button" disabled={saved === null || busy || !valid || !dirty}>Save</button>
        <button type="button" className="secondary-button" disabled={saved === null || busy || isDefault} onClick={() => {
          setConcurrencyDraft(String(VISION_CONCURRENCY_DEFAULT));
          setFormatDraft(ANALYSIS_IMAGE_FORMAT_DEFAULT);
          setTimeoutDraft(String(PAGE_TIMEOUT_DEFAULT_SECONDS));
        }}>Reset to default</button>
        {error && <p role="alert">{error}</p>}
      </form>
      <DrawingPreferenceControls />
    </div>
  </section>;
}
