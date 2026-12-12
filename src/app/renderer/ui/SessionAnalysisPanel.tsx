/**
 * The session screen's analysis panel (Gate 4).
 *
 * This is the surface that turns committed evidence into something a person can act on, and it is
 * the only place in the app that can start a paid run. Three rules therefore shape it:
 *
 * 1. **Nothing here spends money on its own.** The panel's own effects read (`analysis:state`,
 *    `analysis:estimate`); a run begins only from the confirm dialog's **Start analysis**, which
 *    only opens from an explicit press of Analyze. Resume is offered only for a `stopped` run and
 *    is labelled as continuing the same run, never as a fresh start.
 * 2. **Every disabled control says why.** A disabled button with no reason is the defect
 *    `analysisBlockReason` exists to prevent, so the reason is rendered next to it, from the shared
 *    language module.
 * 3. **Scope is explicit and validated.** The per-slot range is editable here, saved to main
 *    (which validates it against the real page count), and the estimate always reflects the
 *    selection that is currently typed — never the whole paper.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { SessionSummary, PdfSlot } from "@shared/types.js";
import type { PairingStatus } from "@shared/pairing.js";
import type { StructureSummary } from "@shared/analysis.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import { isMobile } from "../mobile-lifecycle.js";
import type { SessionAnalysisView } from "./use-session-analysis.js";
import { presentStatus } from "./session-status.js";

export interface SessionAnalysisPanelProps {
  readonly session: SessionSummary;
  readonly analysis: SessionAnalysisView;
  /** The effective vision model's display name, or `null` when unassigned (never defaulted). */
  readonly modelLabel: string | null;
  /** Why analysis is unavailable, already localised; `null` when it is available. */
  readonly blockReason: string | null;
  /** Local Formatter model/provider readiness; main performs authoritative preparation before dispatch. */
  readonly formatterBlockReason?: string | null;
  readonly onConfigureModel?: () => void;
  /** True if a provider is configured. */
  readonly hasProvider: boolean;
  readonly removingSlot: PdfSlot | null;
  readonly onRemoveSlot: (slot: PdfSlot) => Promise<void>;
  readonly onSetSlot: (slot: PdfSlot, selectionId: string) => Promise<void>;
  readonly onError: (message: string) => void;
  /** Re-read the session summary after a slot or range change. */
  readonly onSessionChanged: () => Promise<void>;
  /** Paper-local unsaved ink must be confirmed before invalidating a run. */
  readonly beforeInvalidate?: (after: () => void) => void;
  readonly onSelectReviewUnit?: (unitId: string) => void;
}

/** The two range drafts, kept as text because that is what the user types. */
interface RangeDraft {
  readonly question: string;
  readonly scheme: string;
}

const ALL_PAGES = "";

function specToDraft(spec: string | null): string {
  return spec ?? ALL_PAGES;
}

function draftToSpec(draft: string): string | null {
  const trimmed = draft.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function formatDuration(ms: number): string {
  const minutes = ms / 60_000;
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1_000))} s`;
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return `${hours} h ${rest} min`;
}

export function structureMessage(structure: StructureSummary, ms: boolean): { label: string; detail: string } {
  const labels = ms ? { extracting: "Mengekstrak halaman", structuring: "Menyusun kertas", ready: "Sedia", review: "Perlu semakan", interrupted: "Terhenti" }
    : { extracting: "Extracting pages", structuring: "Structuring paper", ready: "Ready", review: "Needs review", interrupted: "Interrupted" };
  const label = structure.state === "ready" && structure.unitCount === 0 ? labels.review : labels[structure.state];
  if (structure.state === "extracting" || structure.state === "structuring") return { label, detail: ms ? "Soalan boleh dijawab selepas struktur disahkan." : "Questions become answerable after the paper structure is verified." };
  if (structure.state === "ready" && structure.unitCount !== 0) return { label, detail: "" };
  const details: Record<string, [string, string]> = {
    unknown_capacity: ["Earlier structuring was blocked by missing Formatter metadata. Retry structuring with your current configuration.", "Penyusunan terdahulu disekat kerana metadata Formatter tiada. Cuba susun semula dengan tetapan semasa."],
    oversize: ["The paper exceeds the local structuring size limit. Reduce the selected page scope and start a fresh analysis.", "Kertas melebihi had saiz penyusunan tempatan. Kecilkan julat halaman dan mulakan analisis baharu."],
    route: ["Configure an available Formatter model and provider before structuring the paper.", "Tetapkan model dan penyedia Formatter yang tersedia sebelum menyusun kertas."],
    prompt: ["The paper-structure prompt could not be loaded. Check the agent prompt settings.", "Arahan penyusunan kertas gagal dimuatkan. Semak tetapan arahan ejen."],
    interrupted: ["Committed pages are retained. Continue extraction or retry structuring if available.", "Halaman yang disimpan dikekalkan. Sambung pengekstrakan atau cuba susun semula jika tersedia."],
    response: ["The Formatter did not return a usable response. Check the provider and see the available recovery options.", "Formatter tidak memberikan respons yang boleh digunakan. Semak pembekal dan pilihan pemulihan."],
    snapshot: ["The extracted observations could not be assembled for structuring.", "Pemerhatian yang diekstrak tidak dapat disusun."],
    task_failed: ["Paper structuring failed. Committed pages are retained.", "Penyusunan kertas gagal. Halaman yang disimpan dikekalkan."],
    timeout: ["Structuring did not finish. Review the retained source regions; retry only if offered.", "Penyusunan tidak selesai. Semak kawasan sumber yang dikekalkan; cuba lagi jika tersedia."],
  };
  return { label, detail: details[structure.code ?? ""]?.[ms ? 1 : 0] ?? (ms ? "Semak kawasan yang ditandakan dan gunakan pembetulan soalan atau skema." : "Review the marked source regions and use question or scheme repair where needed.") };
}

// Fixed-position dialogs must escape the transformed paper overlay.
function analysisDialog(content: ReactNode) {
  return typeof document === "undefined" ? content : createPortal(content, document.body);
}

export function SessionAnalysisPanel(props: SessionAnalysisPanelProps) {
  const t = APP_STRINGS[currentAppLanguage()];
  const { session, analysis } = props;
  const ranges = session.pageRanges ?? { question: null, scheme: null };
  const [draft, setDraft] = useState<RangeDraft>({
    question: specToDraft(ranges.question),
    scheme: specToDraft(ranges.scheme),
  });
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [savingRange, setSavingRange] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const retryLock = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const [stoppingRetry, setStoppingRetry] = useState(false);

  // A saved selection from main is authoritative: when the session summary changes (a slot
  // replaced, a selection saved elsewhere), the draft follows it rather than drifting from it.
  useEffect(() => {
    setDraft({ question: specToDraft(ranges.question), scheme: specToDraft(ranges.scheme) });
  }, [ranges.question, ranges.scheme, session.id]);

  const status = analysis.state?.stale ? "stale" : analysis.state?.status ?? "not_started";
  const structure = status !== "stale" ? analysis.state?.structure : undefined;
  const ms = currentAppLanguage() === "ms";
  const pushedStage = analysis.progress?.structureState;
  const activeStage = pushedStage === "structuring" || pushedStage === "extracting" ? pushedStage : analysis.structureAction;
  const presentedStructure = activeStage && structure?.state !== "structuring" ? { state: activeStage, code: null, canRetry: false, reviewRegions: [] } : structure;
  const structurePresentation = presentedStructure ? structureMessage(presentedStructure, ms) : null;
  const hasRun = !!analysis.state?.runId;
  const progress = analysis.progress;
  const toSlotLists = (keys: { readonly question: string | null; readonly scheme: string | null } | undefined) => keys ? {
    question: keys.question ? [keys.question] : [],
    scheme: keys.scheme ? [keys.scheme] : [],
  } : undefined;
  const useProgressActive = !!progress &&
    (!analysis.state?.runId || (progress.runId === analysis.state.runId && progress.seq > analysis.state.pageProgressSeq));
  const activePageKeysBySlot = useProgressActive
    ? (progress.status === "running" || progress.status === "stopping"
      ? (progress.activePageKeysBySlot ?? toSlotLists(progress.currentPageKeys))
      : { question: [], scheme: [] })
    : (analysis.state?.activePageKeysBySlot ?? toSlotLists(analysis.state?.activePageKeys));
  const presented = presentStatus({
    status: retrying ? (stoppingRetry ? "stopping" : "running") : status,
    pagesFailed: progress?.pagesFailed ?? analysis.state?.pagesFailed ?? 0,
    pagesDone: progress?.pagesDone ?? analysis.state?.pagesDone ?? 0,
    structure,
    strings: t,
  });

  const hasQuestion = session.questionPdf !== null;
  const hasScheme = session.schemePdf !== null;
  const missingPdf = !hasQuestion || !hasScheme;
  const running = !!analysis.structureAction || retrying || status === "running" || status === "stopping" || progress?.status === "running" || progress?.status === "stopping" || structure?.state === "extracting" || structure?.state === "structuring" || activeStage === "extracting" || activeStage === "structuring";

  const questionRange = draftToSpec(draft.question);
  const schemeRange = draftToSpec(draft.scheme);
  const scopeDirty = questionRange !== ranges.question || schemeRange !== ranges.scheme;
  const estimateKey = JSON.stringify([
    session.subjectId, session.id, session.questionPdf?.sha256, session.schemePdf?.sha256, ranges.question, ranges.scheme,
  ]);
  const currentEstimate = analysis.estimate?.key === estimateKey ? analysis.estimate : null;
  const estimate = currentEstimate?.value ?? null;
  const estimateError = currentEstimate?.error ?? null;
  useEffect(() => setConfirming(null), [estimateKey, analysis.state?.runId]);

  /** Everything that stops a start, in the same order main uses (contract §16g, §10.1). */
  const admissionReason = useMemo(() => {
    if (running) return t["analysis.disabled.running"];
    if (props.removingSlot) return t["session.slot.removing"];
    if (props.blockReason) return props.blockReason;
    if (!props.hasProvider) return t["analysis.disabled.noProvider"];
    if (missingPdf) return t["analysis.disabled.missingPdf"](!hasQuestion ? t["session.slot.question"] : t["session.slot.scheme"]);
    if (!props.modelLabel) return t["analysis.disabled.noVisionModel"];
    return null;
  }, [running, props.removingSlot, props.blockReason, props.hasProvider, missingPdf, hasQuestion, props.modelLabel, t]);
  const scopeReason = savingRange || scopeOpen || scopeDirty ? t["analysis.disabled.estimatePending"] : null;
  const formatterReason = props.formatterBlockReason ?? null;
  const reviewUnits = analysis.units.filter(unit => unit.structureReview ||
    (structure && (unit.marks?.status !== "resolved" || unit.rubric?.completeness !== "complete")));
  const retryReason = admissionReason ?? ((!hasRun || structure) ? formatterReason : null) ?? scopeReason;
  const estimateReason = !estimate ? t[estimateError ? "analysis.disabled.estimateUnavailable" : "analysis.disabled.estimatePending"] : null;
  const resumeReason = retryReason ?? estimateReason;
  const disabledReason = retryReason ?? formatterReason ?? estimateReason;

  // --- slot mutation -------------------------------------------------------
  const chooseSlot = useCallback(
    async (slot: PdfSlot) => {
      const picked = await window.harness["session:pickPdf"]({ slot });
      if (!picked.ok) {
        props.onError(picked.error.message);
        return;
      }
      if (!picked.value) return; // The user cancelled the dialog: not an error.
      await props.onSetSlot(slot, picked.value.selectionId);
    },
    [session.subjectId, session.id, props, analysis],
  );

  // --- scope ---------------------------------------------------------------
  const saveRanges = useCallback(async () => {
    setSavingRange(true);
    setRangeError(null);
    try {
    const result = await window.harness["session:setPageRanges"]({
      subjectId: session.subjectId,
      sessionId: session.id,
      question: draftToSpec(draft.question),
      scheme: draftToSpec(draft.scheme),
    });
    if (!result.ok) {
      // Main refused it (empty, out of range, malformed): shown verbatim, never clamped here.
      setRangeError(result.error.message);
    } else {
      await analysis.refresh();
      await props.onSessionChanged();
      setScopeOpen(false);
    }
    } catch (error) { setRangeError(error instanceof Error ? error.message : String(error)); }
    finally { setSavingRange(false); }
  }, [session.subjectId, session.id, draft, props, analysis]);

  const requestSaveRanges = () => {
    if (props.beforeInvalidate) props.beforeInvalidate(() => void saveRanges());
    else void saveRanges();
  };

  const cancelScope = () => {
    if (savingRange) return;
    setDraft({ question: specToDraft(ranges.question), scheme: specToDraft(ranges.scheme) });
    setRangeError(null); setScopeOpen(false);
  };

  // Only persisted scope is estimated. Drafts can be incomplete until explicit submission.
  //
  // Two guards, both load-bearing:
  // - it only runs when BOTH slots hold a file, because an estimate is impossible and pointless
  //   without them, and asking would raise a "could not be read" toast for a state the panel is
  //   already explaining in its own words;
  // - depend on stable `loadEstimate` and the PDF/selection key, NEVER the `analysis`
  //   object (it changes every render). A replacement with the same ranges still re-verifies.
  const estimateEnabled = hasQuestion && hasScheme && props.removingSlot === null;
  const loadEstimate = analysis.loadEstimate;
  useEffect(() => {
    if (!estimateEnabled) return;
    const handle = setTimeout(() => {
      void loadEstimate({ question: ranges.question, scheme: ranges.scheme }, estimateKey);
    }, 250);
    const onPreferencesChange = () => {
      void loadEstimate({ question: ranges.question, scheme: ranges.scheme }, estimateKey);
    };
    window.addEventListener("yapexam:analysis-preferences-change", onPreferencesChange);
    return () => {
      clearTimeout(handle);
      window.removeEventListener("yapexam:analysis-preferences-change", onPreferencesChange);
    };
  }, [ranges.question, ranges.scheme, estimateEnabled, loadEstimate, estimateKey]);

  // --- running -------------------------------------------------------------
  const start = useCallback(async (fresh = false) => {
    if ((fresh || !hasRun ? disabledReason : resumeReason) !== null || !estimate) return;
    setConfirming(null);
    const finishAction = fresh || !hasRun || structure ? analysis.beginStructureAction?.("extracting") : undefined;
    try {
      const result = await window.harness["analysis:start"]({
        subjectId: session.subjectId,
        sessionId: session.id,
        questionPageRange: questionRange,
        schemePageRange: schemeRange,
        // Main re-derives both counts from the files and refuses a mismatch; these are the values it
        // is asked to verify, not values it trusts (contract §16g-ter).
        questionPageCount: estimate.question.pagesTotal,
        schemePageCount: estimate.scheme.pagesTotal,
        ...(fresh ? { fresh: true } : {}),
      });
      if (!result.ok) props.onError(result.error.message);
      await analysis.refresh();
    } finally { finishAction?.(); }
  }, [session.subjectId, session.id, questionRange, schemeRange, disabledReason, resumeReason, estimate, analysis, props, hasRun, structure]);

  const requestStart = (fresh = false) => {
    setConfirming(null);
    if (fresh && props.beforeInvalidate) props.beforeInvalidate(() => void start(true));
    else void start(fresh);
  };

  const stop = useCallback(async () => {
    if (retryLock.current) setStoppingRetry(true);
    const result = await window.harness["analysis:stop"]({ subjectId: session.subjectId, sessionId: session.id });
    if (!result.ok) { setStoppingRetry(false); if (analysis.isActive()) props.onError(result.error.message); }
    await analysis.refresh();
  }, [session.subjectId, session.id, analysis, props]);

  /**
   * Retry the run's failed pages.
   *
   * One explicit main-owned batch. The run ID binds the click to the current evidence;
   * main derives the failed targets and owns the stop/departure latch for the whole batch.
   */
  const retryFailed = useCallback(async () => {
    const runId = analysis.state?.runId;
    if (retryLock.current || retryReason !== null || !runId || !analysis.state?.failedPages.length || !analysis.isActive()) return;
    retryLock.current = true;
    setRetrying(true);
    setStoppingRetry(false);
    const finishAction = structure ? analysis.beginStructureAction?.("extracting") : undefined;
    try {
      const result = await window.harness["analysis:retryFailed"]({
        subjectId: session.subjectId,
        sessionId: session.id,
        runId,
      });
      if (!result.ok && analysis.isActive()) props.onError(result.error.message);
      await analysis.refresh();
    } catch (error) {
      if (analysis.isActive()) props.onError(error instanceof Error ? error.message : String(error));
    } finally {
      finishAction?.();
      retryLock.current = false;
      setRetrying(false);
      setStoppingRetry(false);
    }
  }, [analysis, retryReason, session.subjectId, session.id, props, structure]);

  const retryStructure = async () => {
    const runId = analysis.state?.runId;
    if (formatterReason || !runId || !structure?.canRetry || retryLock.current || running || scopeDirty || analysis.state?.schemaContextChanged || missingPdf || !analysis.isActive()) return;
    retryLock.current = true;
    setRetrying(true);
    setStoppingRetry(false);
    const finishAction = analysis.beginStructureAction?.("structuring");
    try {
      const result = await window.harness["analysis:retryStructure"]({ subjectId: session.subjectId, sessionId: session.id, runId });
      if (!result.ok && analysis.isActive()) props.onError(result.error.message);
      await analysis.refresh();
    } catch (error) {
      if (analysis.isActive()) props.onError(error instanceof Error ? error.message : String(error));
    } finally {
      finishAction?.();
      retryLock.current = false;
      setRetrying(false);
      setStoppingRetry(false);
    }
  };

  // The button per state (contract §10.1). Only one primary action is present at a time, so a
  // user cannot start a second run by pressing the wrong control.
  const failedCount = analysis.state?.failedPages.length ?? 0;
  const unprocessed = (analysis.state?.pagesDone ?? 0) < (analysis.state?.pagesTotal ?? 0);
  const recoverable = !analysis.state?.schemaContextChanged && !scopeDirty && (status === "stopped" || status === "complete_with_failures");
  const canRetry = recoverable && failedCount > 0;
  const canResume = recoverable && (unprocessed || (!structure && status === "stopped" && !canRetry));
  const displayedReason = canRetry && !canResume && !running ? retryReason ?? formatterReason : disabledReason;
  const structureRetry = !running && !!structure?.canRetry && !analysis.state?.schemaContextChanged && !scopeDirty && !missingPdf;
  const retryButton = (primary: boolean) => <button type="button" className={`${primary ? "primary-button" : "secondary-button"} analysis-retry-failed`} onClick={() => void retryFailed()} disabled={retryReason !== null} title={retryReason ?? undefined}>{t["analysis.retryFailed"](failedCount)}</button>;
  const stopping = status === "stopping" || progress?.status === "stopping" || stoppingRetry;
  const actions = running ? (
    <button type="button" className="secondary-button" onClick={() => void stop()} disabled={stopping}>
      {stopping ? t["analysis.stopping"] : t["analysis.stop"]}
    </button>
  ) : canResume ? (
    // Resume continues the SAME run and does not re-confirm: it is the same purchase, continuing.
    <><button type="button" className="primary-button" onClick={() => void start()} disabled={resumeReason !== null} title={resumeReason ?? undefined}>
      {t["analysis.resume"]}
    </button>
    {canRetry && retryButton(false)}
    <button type="button" className="secondary-button" onClick={() => setConfirming(estimateKey)} disabled={disabledReason !== null} title={disabledReason ?? undefined}>
      {t["analysis.rerun"]}
    </button></>
  ) : canRetry ? (
    <>{retryButton(true)}
    <p className="field-note analysis-retry-note">{t["analysis.retryNote"]}</p>
    <button type="button" className="secondary-button" onClick={() => setConfirming(estimateKey)} disabled={disabledReason !== null} title={disabledReason ?? undefined}>{t["analysis.rerun"]}</button></>
  ) : structureRetry ? (
    <button type="button" className="secondary-button" onClick={() => setConfirming(estimateKey)} disabled={disabledReason !== null} title={disabledReason ?? undefined}>{t["analysis.rerun"]}</button>
  ) : hasRun ? (
    <button type="button" className="primary-button" onClick={() => setConfirming(estimateKey)} disabled={disabledReason !== null} title={disabledReason ?? undefined}>
      {t["analysis.rerun"]}
    </button>
  ) : (
    <button type="button" className="primary-button" onClick={() => setConfirming(estimateKey)} disabled={disabledReason !== null} title={disabledReason ?? undefined}>
      {t["analysis.start"]}
    </button>
  );

  return <>
    <section className="panel analysis-panel" aria-label={t["session.screen.title"]}>
      <div className="panel-body">
        <div className="analysis-status-head">
          <span className={`status-dot ${presented.tone}`} aria-hidden="true" />
          <strong>{structurePresentation && !stopping ? structurePresentation.label : presented.label}</strong>
          <span className={`analysis-pairing ${pairingTone(progress?.pairing)}`}>
            {pairingLabel(progress?.pairing, t)}
          </span>
        </div>

        {structurePresentation?.detail && <p className="field-note" role="status">{structurePresentation.detail}</p>}
        {!running && structure && (structure.code === "route" || structure.code === "unknown_capacity" || structure.code === "oversize") && props.onConfigureModel && <button type="button" className="secondary-button" onClick={props.onConfigureModel}>{t["analysis.configureModel"]}</button>}
        {!running && props.onSelectReviewUnit && reviewUnits.length > 0 && <div className="analysis-actions" aria-label={ms ? "Soalan perlu semakan" : "Questions needing review"}>
          <p className="field-note">{ms ? "Pilih soalan untuk semakan atau pembetulan." : "Select a question to review its retained answer or repair its evidence."}</p>
          {reviewUnits.map(unit => <button key={unit.unitId} type="button" className="secondary-button" onClick={() => props.onSelectReviewUnit?.(unit.unitId)}>{unit.printedUnitId ?? unit.unitId} · {unit.structureReview === "manual_scheme_required" || unit.rubric?.completeness === "incomplete" ? (ms ? "Skema diperlukan" : "Scheme required") : (ms ? "Perlu semakan" : "Needs review")}</button>)}
        </div>}

        {analysis.state?.schemaContextChanged && !running && <p className="field-note" role="status">The schema context changed. Start a fresh analysis before continuing, retrying or grading.</p>}
        {analysis.state?.promptChanged && !analysis.state.stale && !running && (
          <p className="field-note" role="status">{t["analysis.promptChanged"]}</p>
        )}

        {/* Progress is shown for a live or interrupted run: the counters come from the push while
            one is in flight and from the durable state afterwards, so they never read zero for work
            that was done. */}
        {(running || status === "stopped" || status === "complete_with_failures") && analysis.state ? (
          <p className="analysis-progress" role="status">
            {t["analysis.progress"](progress?.pagesDone ?? analysis.state.pagesDone, progress?.pagesTotal ?? analysis.state.pagesTotal)}
            {(progress?.pagesFailed ?? analysis.state.pagesFailed) > 0
              ? ` · ${t["analysis.failures"](progress?.pagesFailed ?? analysis.state.pagesFailed, progress?.pagesTotal ?? analysis.state.pagesTotal)}`
              : ""}
          </p>
        ) : null}

        {running && activePageKeysBySlot && (activePageKeysBySlot.question.length > 0 || activePageKeysBySlot.scheme.length > 0) && <p className="field-note">
          {(["question", "scheme"] as const).flatMap(slot => {
            const pageKeys = activePageKeysBySlot[slot];
            if (!pageKeys.length) return [];
            const slowSource = useProgressActive ? progress : null;
            const slowEntries = slowSource?.slowPageKeys?.[slot] ?? (slowSource?.slowPages[slot] ? [slowSource.slowPages[slot]] : []);
            const slowSet = new Set(slowEntries.map(entry => entry.pageKey));
            if (pageKeys.length === 1) {
              const pageKey = pageKeys[0]!;
              return [t["analysis.activePage"](t[`session.slot.${slot}`], Number(pageKey.split(":")[1])) +
                (slowSet.has(pageKey) ? ` (${t["analysis.slow"]})` : "")];
            }
            if (pageKeys.every(key => slowSet.has(key))) {
              return [`${t["analysis.activePages"](t[`session.slot.${slot}`], pageKeys.map(key => Number(key.split(":")[1])).join(", "))} (${t["analysis.slow"]})`];
            }
            const formatted = pageKeys.map(key => {
              const num = Number(key.split(":")[1]);
              return slowSet.has(key) ? `${num} (${t["analysis.slow"]})` : String(num);
            }).join(", ");
            return [t["analysis.activePages"](t[`session.slot.${slot}`], formatted)];
          }).join(" · ")}
        </p>}

        {running && progress?.eta && progress.eta.remainingMs > 0 && <p className="field-note">
          {t["analysis.remainingTime"](formatDuration(progress.eta.remainingMs), progress.eta.basis === "sample")}
        </p>}

        {/* Slots: each one is independent. Removing warns that analysis will need re-running, with
            no extra confirmation step (owner §33.4 keeps confirmation for spending, not for scope). */}
        <div className="analysis-slots">
          <SlotRow
            label={t["session.slot.question"]}
            fileName={session.questionPdf?.fileName ?? null}
            emptyLabel={t["session.slot.empty"]}
            importLabel={t["session.slot.import"]}
            replaceLabel={t["session.slot.replace"]}
            mobileImportLabel={t["session.slot.importQuestion"]}
            mobileReplaceLabel={t["session.slot.replaceQuestion"]}
            removeLabel={t["session.slot.remove"]}
            removeHint={t["session.slot.removeHint"]}
            onChoose={() => void chooseSlot("question")}
            onRemove={() => void props.onRemoveSlot("question")}
            disabled={running || props.removingSlot !== null}
          />
          <SlotRow
            label={t["session.slot.scheme"]}
            fileName={session.schemePdf?.fileName ?? null}
            emptyLabel={t["session.slot.empty"]}
            importLabel={t["session.slot.import"]}
            replaceLabel={t["session.slot.replace"]}
            mobileImportLabel={t["session.slot.importScheme"]}
            mobileReplaceLabel={t["session.slot.replaceScheme"]}
            removeLabel={t["session.slot.remove"]}
            removeHint={t["session.slot.removeHint"]}
            onChoose={() => void chooseSlot("scheme")}
            onRemove={() => void props.onRemoveSlot("scheme")}
            disabled={running || props.removingSlot !== null}
          />
        </div>

        <button type="button" className="secondary-button analysis-scope-button" disabled={running || missingPdf || props.removingSlot !== null} onClick={() => { setConfirming(null); setScopeOpen(true); }}>
          {t["session.pages.scope"]}
        </button>
        {estimateError ? <div className="inline-error">{estimateError}</div> : null}

        <div className="analysis-actions">
          {structureRetry && <button type="button" className={canResume || canRetry ? "secondary-button" : "primary-button"} onClick={() => void retryStructure()} disabled={formatterReason !== null} title={formatterReason ?? undefined}>{ms ? "Cuba susun semula" : "Retry structuring"}</button>}
          {actions}
          {!running && formatterReason && displayedReason !== formatterReason && <p className="field-note" role="note">{formatterReason}</p>}
          {displayedReason ? <div className="analysis-disabled-reason"><p className="field-note" role="note">{displayedReason}</p>
            {!running && props.onConfigureModel && (admissionReason === t["analysis.disabled.noVisionModel"] || admissionReason === t["analysis.disabled.noProvider"] || !!formatterReason) && <button type="button" className="secondary-button" onClick={props.onConfigureModel}>{t["analysis.configureModel"]}</button>}
          </div> : null}
        </div>
      </div>
    </section>

    {scopeOpen && analysisDialog(<div className="modal-backdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) cancelScope(); }}>
      <form className="modal small-modal" role="dialog" aria-modal="true" aria-label={t["session.pages.scope"]} onSubmit={event => { event.preventDefault(); if (!savingRange && !running && !props.removingSlot && scopeDirty) requestSaveRanges(); }} onKeyDown={event => {
          if (event.key === "Escape") cancelScope();
          else if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }
        }}>
        <div className="modal-header"><h2>{t["session.pages.scope"]}</h2><button type="button" className="close-button" aria-label={t["session.pages.cancel"]} disabled={savingRange} onClick={cancelScope}>×</button></div>
        <fieldset className="analysis-ranges" disabled={savingRange || running || props.removingSlot !== null}>
          <label className="field">
            <span>{t["session.pages.label"](t["session.slot.question"])}</span>
            <input
              value={draft.question}
              onChange={(event) => { setRangeError(null); setDraft((current) => ({ ...current, question: event.target.value })); }}
              placeholder="5-12, 14" autoFocus
              aria-label={t["session.pages.label"](t["session.slot.question"])}
              aria-invalid={rangeError !== null}
            />
          </label>
          <label className="field">
            <span>{t["session.pages.label"](t["session.slot.scheme"])}</span>
            <input
              value={draft.scheme}
              onChange={(event) => { setRangeError(null); setDraft((current) => ({ ...current, scheme: event.target.value })); }}
              placeholder="5-12, 14"
              aria-label={t["session.pages.label"](t["session.slot.scheme"])}
              aria-invalid={rangeError !== null}
            />
          </label>
          <p className="field-note">{t["session.pages.hint"]}</p>
          {rangeError ? <div className="inline-error" role="alert">{t["session.pages.invalid"](rangeError)}</div> : null}
        </fieldset>
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={cancelScope} disabled={savingRange}>{t["session.pages.cancel"]}</button>
          <button type="submit" className="primary-button" disabled={savingRange || running || !!props.removingSlot || !scopeDirty}>{t["session.pages.save"]}</button>
        </div>
      </form>
    </div>)}

    {confirming === estimateKey && estimate && disabledReason === null ? analysisDialog(
      <ConfirmDialog
        title={t["analysis.confirm.title"]}
        body={hasRun ? t["analysis.confirm.fresh"] : t["analysis.confirm.body"]}
        model={props.modelLabel ? t["analysis.confirm.model"](props.modelLabel) : t["analysis.disabled.noVisionModel"]}
        estimate={estimate}
        notNowLabel={t["analysis.confirm.notNow"]}
        startLabel={t["analysis.start"]}
        onNotNow={() => setConfirming(null)}
        onStart={() => requestStart(hasRun)}
      />
    ) : null}
  </>;
}


function pairingTone(pairing: PairingStatus | undefined): string {
  // Pairing never blocks and never recolours a page: it is a separate, quieter statement.
  if (pairing === "paired") return "paired";
  if (pairing === "suspicious") return "suspicious";
  return "unknown";
}

function pairingLabel(pairing: PairingStatus | undefined, t: typeof APP_STRINGS.en): string {
  if (pairing === "paired") return t["analysis.pairing.paired"];
  if (pairing === "suspicious") return t["analysis.pairing.suspicious"];
  return t["analysis.pairing.unknown"];
}

function SlotRow(props: {
  readonly label: string;
  readonly fileName: string | null;
  readonly emptyLabel: string;
  readonly importLabel: string;
  readonly replaceLabel: string;
  readonly mobileImportLabel: string;
  readonly mobileReplaceLabel: string;
  readonly removeLabel: string;
  readonly removeHint: string;
  readonly disabled: boolean;
  readonly onChoose: () => void;
  readonly onRemove: () => void;
}) {
  const mobile = isMobile();
  return <div className="analysis-slot">
    {!mobile && <span className="analysis-slot-label">{props.label}</span>}
    <span className={`analysis-slot-file ${props.fileName ? "" : "empty"}`} title={props.fileName ?? undefined}>{props.fileName ?? props.emptyLabel}</span>
    <div className="analysis-slot-actions"><button type="button" className="secondary-button" disabled={props.disabled} onClick={props.onChoose}>
      {props.fileName ? mobile ? props.mobileReplaceLabel : props.replaceLabel : mobile ? props.mobileImportLabel : props.importLabel}
    </button>
    {props.fileName ? (
      // The warning is the tooltip on the Remove control itself, so it is present at the moment of
      // the decision and needs no extra dialog (owner §33.4: no extra confirmation for scope).
      <button type="button" className="danger-link" disabled={props.disabled} onClick={props.onRemove} title={props.removeHint} aria-label={`${props.removeLabel}: ${props.label}`}>
        {props.removeLabel}
      </button>
    ) : null}</div>
  </div>;
}

function ConfirmDialog(props: {
  readonly title: string;
  readonly body: string;
  readonly model: string;
  readonly estimate: import("@shared/analysis.js").AnalysisEstimate;
  readonly notNowLabel: string;
  readonly startLabel: string;
  readonly onNotNow: () => void;
  readonly onStart: () => void;
}) {
  const t = APP_STRINGS[currentAppLanguage()];
  return <div className="modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) props.onNotNow(); }}>
    <div className="modal small-modal" role="dialog" aria-modal="true" aria-label={props.title} onKeyDown={event => { if (event.key === "Escape") props.onNotNow(); }}>
      <div className="modal-header">
        <h2>{props.title}</h2>
        <button type="button" className="close-button" onClick={props.onNotNow} aria-label={props.notNowLabel}>×</button>
      </div>
      <p className="modal-body">{props.body}</p>
      {/* The scope is stated as selected-of-total, never as a total that hides the selection. */}
      <ul className="analysis-estimate confirm-summary">
        <li>{t["session.slot.question"]}: {t["analysis.estimate.pages"](props.estimate.question.pagesSelected, props.estimate.question.pagesTotal)}</li>
        <li>{t["session.slot.scheme"]}: {t["analysis.estimate.pages"](props.estimate.scheme.pagesSelected, props.estimate.scheme.pagesTotal)}</li>
        <li>{t["analysis.estimate.modelCalls"](props.estimate.modelCalls)}</li>
        {props.estimate.structureCalls && <li>{currentAppLanguage() === "ms" ? `${props.estimate.structureCalls.initial} panggilan penyusunan dan sehingga ${props.estimate.structureCalls.maxRepair} pembetulan` : `${props.estimate.structureCalls.initial} structuring call and up to ${props.estimate.structureCalls.maxRepair} validation repair call`}</li>}
        {props.estimate.timeMs ? <li>{t["analysis.estimate.time"](formatDuration(props.estimate.timeMs.p50), formatDuration(props.estimate.timeMs.p95))}</li> : null}
        {props.estimate.tokens ? <li>{t["analysis.estimate.tokens"](props.estimate.tokens.input, props.estimate.tokens.output)}</li> : null}
        <li className="analysis-cost">{props.estimate.cost === null ? t["analysis.estimate.costUnknown"] : t["analysis.estimate.cost"](String(props.estimate.cost))}</li>
        <li className="field-note">{t["analysis.unreliableEstimates"]}</li>
      </ul>
      <p className="field-note">{props.model}</p>
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={props.onNotNow} autoFocus>{props.notNowLabel}</button>
        <button type="button" className="primary-button" onClick={props.onStart}>{props.startLabel}</button>
      </div>
    </div>
  </div>;
}
