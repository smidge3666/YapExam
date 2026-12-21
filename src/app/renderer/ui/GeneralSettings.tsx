import { CHOICES } from "@shared/gradable-unit.js";
import { choiceLayoutStyle, DEFAULT_CHOICE_LAYOUT, layoutLimits } from "./choice-layout.js";
import { testSound, updateSoundPreferences, useSoundPreferences } from "./sound-effects.js";
import { BackupFolderSettings } from "./BackupFolderSettings.js";
import { isMobile } from "../mobile-lifecycle.js";
import { SettingsSelect } from "./SettingsSelect.js";
import { useContext, useEffect, useState } from "react";
import { PRELOAD_PAGE_OPTIONS, resolvePreloadPages } from "../pdf/preload-window.js";
import { updatePdfPreload, usePdfPreloadPages } from "./pdf-preload-preference.js";
import { clearPdfRenderCache, pdfRenderCacheUsage } from "../pdf/render-cache.js";
import { suspendCoverThumbs, clearCoverThumbs } from "../pdf/cover-thumb-queue.js";
import {
  ANALYSIS_IMAGE_FORMAT_DEFAULT,
  PAGE_TIMEOUT_DEFAULT_SECONDS,
  PAGE_TIMEOUT_MAX_SECONDS,
  PAGE_TIMEOUT_MIN_SECONDS,
  VISION_PAGES_PER_CALL_DEFAULT,
  validVisionPagesPerCall,
  type VisionPagesPerCall,
  VISION_CONCURRENCY_DEFAULT,
  VISION_CONCURRENCY_MAX,
  VISION_CONCURRENCY_MIN,
  validAnalysisImageFormat,
  validPageTimeoutSeconds,
  validVisionConcurrency,
  type AnalysisImageFormat,
  type AnalysisPreferences,
} from "@shared/analysis-preferences.js";
import { AnswerPreferencesContext, AnswerPreferenceControls, DrawingPreferenceControls, QuestionPreferenceControls } from "./AnswerPreferences.js";
import { SettingsHelpLabel } from "./SettingsHelp.js";

export interface AnalysisPreferencesDraft {
  readonly timeoutDraft: string;
  readonly concurrencyDraft: string;
  readonly pagesDraft: VisionPagesPerCall;
  readonly formatDraft: AnalysisImageFormat;
}

export function analysisPreferencesDraftFrom(prefs: AnalysisPreferences): AnalysisPreferencesDraft {
  return {
    timeoutDraft: String(prefs.pageTimeoutSeconds),
    concurrencyDraft: String(prefs.visionConcurrency),
    pagesDraft: prefs.visionPagesPerCall,
    formatDraft: prefs.analysisImageFormat,
  };
}

export function defaultAnalysisPreferencesDraft(): AnalysisPreferencesDraft {
  return {
    timeoutDraft: String(PAGE_TIMEOUT_DEFAULT_SECONDS),
    concurrencyDraft: String(VISION_CONCURRENCY_DEFAULT),
    pagesDraft: VISION_PAGES_PER_CALL_DEFAULT,
    formatDraft: ANALYSIS_IMAGE_FORMAT_DEFAULT,
  };
}

export function evaluateAnalysisPreferencesDraft(saved: AnalysisPreferences | null, draft: AnalysisPreferencesDraft) {
  const pageTimeoutSeconds = Number(draft.timeoutDraft);
  const visionConcurrency = Number(draft.concurrencyDraft);
  const analysisImageFormat = draft.formatDraft;
  const valid = validPageTimeoutSeconds(pageTimeoutSeconds) &&
    validVisionPagesPerCall(draft.pagesDraft) &&
    validVisionConcurrency(visionConcurrency) &&
    validAnalysisImageFormat(analysisImageFormat);
  const dirty = saved !== null && (
    pageTimeoutSeconds !== saved.pageTimeoutSeconds ||
    draft.pagesDraft !== saved.visionPagesPerCall ||
    visionConcurrency !== saved.visionConcurrency ||
    analysisImageFormat !== saved.analysisImageFormat
  );
  const isDefault = pageTimeoutSeconds === PAGE_TIMEOUT_DEFAULT_SECONDS &&
    draft.pagesDraft === VISION_PAGES_PER_CALL_DEFAULT &&
    visionConcurrency === VISION_CONCURRENCY_DEFAULT &&
    analysisImageFormat === ANALYSIS_IMAGE_FORMAT_DEFAULT;
  return { pageTimeoutSeconds, visionConcurrency, analysisImageFormat, valid, dirty, isDefault };
}

export async function saveAnalysisPreferences(
  saved: AnalysisPreferences | null,
  draft: AnalysisPreferencesDraft,
  harness: Pick<Window["harness"], "settings:updateAnalysisPreferences"> = window.harness,
  events: Pick<EventTarget, "dispatchEvent"> = window,
): Promise<{ ok: true; value: AnalysisPreferences } | { ok: false; message: string } | null> {
  const evaluated = evaluateAnalysisPreferencesDraft(saved, draft);
  if (saved === null || !evaluated.valid || !evaluated.dirty) return null;
  const result = await harness["settings:updateAnalysisPreferences"]({
    pageTimeoutSeconds: evaluated.pageTimeoutSeconds,
    visionPagesPerCall: draft.pagesDraft,
    visionConcurrency: evaluated.visionConcurrency,
    analysisImageFormat: evaluated.analysisImageFormat,
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  events.dispatchEvent(new Event("yapexam:analysis-preferences-change"));
  return { ok: true, value: result.value };
}

export function AnalysisPreferencesForm(props: {
  readonly saved: AnalysisPreferences | null;
  readonly draft: AnalysisPreferencesDraft;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onChange: (next: AnalysisPreferencesDraft) => void;
  readonly onSave: () => void;
}) {
  const { saved, draft, busy, error, onChange, onSave } = props;
  const { valid, dirty, isDefault } = evaluateAnalysisPreferencesDraft(saved, draft);
  return <form className="settings-form" onSubmit={event => { event.preventDefault(); onSave(); }}>
    <div className="settings-form-row">
      <div className="field settings-compact-field">
        <SettingsHelpLabel htmlFor="vision-concurrency-setting" label="Parallel Vision pages" help={`Maximum requests sent to the Vision model at once during Stage 1 scanning (${VISION_CONCURRENCY_MIN}–${VISION_CONCURRENCY_MAX}). Default: ${VISION_CONCURRENCY_DEFAULT}. Lower this if your provider returns rate-limit errors. Applies to the next analysis or retry.`} />
        <input id="vision-concurrency-setting" type="number" min={VISION_CONCURRENCY_MIN} max={VISION_CONCURRENCY_MAX} step={1}
          value={draft.concurrencyDraft} disabled={saved === null || busy}
          onChange={event => onChange({ ...draft, concurrencyDraft: event.target.value })} />
      </div>
      <div className="field settings-compact-field">
        <SettingsHelpLabel htmlFor="page-analysis-timeout-setting" label="Page analysis timeout (seconds)" help={`Maximum time for each Vision model attempt. Default: ${PAGE_TIMEOUT_DEFAULT_SECONDS} seconds. Applies to the next analysis or retry.`} />
        <input id="page-analysis-timeout-setting" type="number" min={PAGE_TIMEOUT_MIN_SECONDS} max={PAGE_TIMEOUT_MAX_SECONDS} step={1}
          value={draft.timeoutDraft} disabled={saved === null || busy}
          onChange={event => onChange({ ...draft, timeoutDraft: event.target.value })} />
      </div>
    </div>
    <div className="field">
      <SettingsHelpLabel htmlFor="vision-pages-setting" label="Pages per Vision request" help="Stage 1 can send two separate images from the same PDF together. Failed pages are retried individually on manual retry." />
      <SettingsSelect label="Pages per Vision request" id="vision-pages-setting" value={String(draft.pagesDraft)} disabled={saved === null || busy} onValueChange={value => {
        const pagesDraft = Number(value);
        if (validVisionPagesPerCall(pagesDraft)) onChange({ ...draft, pagesDraft });
      }}>
        <option value="1">1 page per request (default — best reliability)</option>
        <option value="2">2 pages per request (fewer requests — slower per call)</option>
      </SettingsSelect>
    </div>
    <div className="field">
      <SettingsHelpLabel htmlFor="page-scan-format-setting" label="Page scan image format" help="Format used for Stage 1 page scanning. Automatic retries after temporary connection or provider errors keep it unless PNG fallback has started. Manual retries, grading, Practice and handwriting use PNG." />
      <SettingsSelect label="Page scan image format" id="page-scan-format-setting" value={draft.formatDraft} disabled={saved === null || busy} onValueChange={nextValue => {
        if (validAnalysisImageFormat(nextValue)) onChange({ ...draft, formatDraft: nextValue });
      }}>
        <option value="webp">WebP (default — smaller, faster)</option>
        <option value="png">PNG (lossless — compatibility fallback)</option>
      </SettingsSelect>
    </div>
    <div className="settings-actions">
      <button type="submit" className="primary-button" disabled={saved === null || busy || !valid || !dirty}>Save</button>
      <button type="button" className="secondary-button" disabled={saved === null || busy || isDefault}
        onClick={() => onChange(defaultAnalysisPreferencesDraft())}>Reset to default</button>
    </div>
    {error && <p className="inline-error settings-inline-error" role="alert">{error}</p>}
  </form>;
}

function ChoiceLayoutSettings() {
  const { choiceLayout: layout, updateChoiceLayout: update } = useContext(AnswerPreferencesContext);
  return <div className="settings-card choice-layout-settings">
    <div className="sound-setting-row">
      <h3 className="settings-card-title">MCQ buttons</h3>
      <button type="button" className="secondary-button" onClick={() => update(DEFAULT_CHOICE_LAYOUT)}>Reset</button>
    </div>
    <div className="choice-layout-body">
      <div className="choice-layout-preview" aria-hidden="true" inert>
        <div data-choice-visible data-arc-left={layout.left || undefined} style={choiceLayoutStyle(layout)}>
          <div className="choice-buttons">{CHOICES.map(id => <button key={id} type="button">{id}</button>)}</div>
        </div>
      </div>
      <div className="choice-layout-inputs">
        <label><input type="checkbox" checked={layout.left} onChange={e => update({ ...layout, left: e.currentTarget.checked })} /> Left-handed</label>
        {(["x", "y", "curve"] as const).map(key => <label key={key}>
          {key === "x" ? "X · Edge inset" : key === "y" ? "Y · Height" : "Curve"} {layout[key]}{key === "y" ? "%" : "px"}
          <input type="range" min={0} max={layoutLimits[key]} value={layout[key]} data-layout={key}
            onChange={e => update({ ...layout, [key]: e.currentTarget.valueAsNumber })} />
        </label>)}
      </div>
    </div>
  </div>;
}

function SoundSettings() {
  const { enabled, volume } = useSoundPreferences();
  const percent = Math.round(volume * 100);
  return <div className="settings-card sound-settings">
    <h3 className="settings-card-title">Sound effects</h3>
    <div className="sound-setting-row">
      <SettingsHelpLabel htmlFor="sound-effects-enabled" label="Enable sound effects"
        help="Play locally generated sounds for answers, navigation, dictation and completed work." />
      <label className="sound-toggle">
        <input id="sound-effects-enabled" type="checkbox" checked={enabled}
          onChange={event => updateSoundPreferences({ enabled: event.currentTarget.checked })} />
      </label>
    </div>
    <div className="sound-setting-row">
      <label htmlFor="sound-effects-volume">Volume {percent}%</label>
      <input id="sound-effects-volume" type="range" min={0} max={100} step={5} value={percent} disabled={!enabled}
        onChange={event => updateSoundPreferences({ volume: event.currentTarget.valueAsNumber / 100 })} />
      <button type="button" className="secondary-button" disabled={!enabled || !volume} onClick={testSound}>Test sound</button>
    </div>
  </div>;
}

export function GeneralSettings() {
  const preloadPages = usePdfPreloadPages();
  const [saved, setSaved] = useState<AnalysisPreferences | null>(null);
  const [draft, setDraft] = useState<AnalysisPreferencesDraft>({
    timeoutDraft: "",
    concurrencyDraft: "",
    pagesDraft: VISION_PAGES_PER_CALL_DEFAULT,
    formatDraft: ANALYSIS_IMAGE_FORMAT_DEFAULT,
  });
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
        setDraft(analysisPreferencesDraftFrom(result.value));
      } else setError(result.error.message);
    });
    return () => { live = false; };
  }, []);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await saveAnalysisPreferences(saved, draft);
      if (outcome?.ok) {
        setSaved(outcome.value);
        setDraft(analysisPreferencesDraftFrom(outcome.value));
      } else if (outcome) {
        setError(outcome.message);
      }
    } finally { setBusy(false); }
  };
  return <section className="panel">
    <div className="panel-body settings-stack">
      <h2>General</h2>
      {isMobile() && <ChoiceLayoutSettings />}
      <div className="settings-card">
        <h3 className="settings-card-title">PDF viewer &amp; cache</h3>
        <div className="field">
          <SettingsHelpLabel htmlFor="pdf-preloading-setting" label="PDF page preloading" help="Previously rendered pages are cached in every mode. Entire PDF prepares the remaining pages of each opened paper in the background, within cache limits." />
          <SettingsSelect label="PDF page preloading" id="pdf-preloading-setting" value={preloadPages} onValueChange={nextValue => updatePdfPreload(resolvePreloadPages(nextValue))}>
            {PRELOAD_PAGE_OPTIONS.map(pages => <option key={pages} value={pages}>{pages === "all" ? "Entire PDF (background)" : pages === 0 ? "Visible pages only" : `${pages} page${pages === 1 ? "" : "s"} ahead and behind${pages === 2 ? " (default)" : ""}`}</option>)}
          </SettingsSelect>
        </div>
        <div className="settings-cache-row">
          <div className="settings-cache-info">
            <SettingsHelpLabel label="PDF cache" help="Only derived page images are removed. Your PDFs, answers and grades are kept." />
            <p className="field-note" data-testid="pdf-cache-usage">{cacheUsage ? `${(cacheUsage.usedBytes / 1048576).toFixed(1)} / ${Math.round(cacheUsage.limitBytes / 1048576)} MiB on disk · ${(cacheUsage.memoryBytes / 1048576).toFixed(1)} MiB in memory` : "Reading cache usage…"}</p>
          </div>
          <button type="button" className="secondary-button" disabled={cacheBusy} onClick={() => void clearCache()}>{cacheBusy ? "Clearing PDF cache…" : "Clear PDF cache"}</button>
        </div>
        {cacheError && <p className="inline-error settings-inline-error" role="alert">{cacheError}</p>}
      </div>
      <div className="settings-card">
        <h3 className="settings-card-title">Analysis</h3>
        <AnalysisPreferencesForm saved={saved} draft={draft} busy={busy} error={error} onChange={setDraft} onSave={() => void save()} />
      </div>
      <SoundSettings />
      {isMobile() && <BackupFolderSettings />}
      <AnswerPreferenceControls />
      <QuestionPreferenceControls />
      <DrawingPreferenceControls />
    </div>
  </section>;
}
