import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { E } from "@shared/errors.js";
import type { AppNotification } from "@shared/types.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { AnswerAddress, AnswerRun, DraftAddress, ReviewedAnswer, SendAnswer } from "@shared/voice.js";
import type { GradeRow, GradingState } from "@shared/analysis.js";
import { currentAppLanguage, GRADING_STRINGS, VOICE_STRINGS, type AppLanguage } from "../i18n.js";
import { sameAnswer, VoiceCapture, type CaptureView } from "../voice/capture.js";
import { labelHoldShortcut, matchesHoldShortcut, releasesHold, type HeldKey } from "../voice/shortcut.js";
import { AnswerPreferencesContext } from "./AnswerPreferences.js";
import { MarkingSchemeDebug } from "./MarkingSchemeDebug.js";
import { allocationLine, reviewCode, savedScore } from "./mark-display.js";
import "./answer-composer.css";

export type PanelHandle = { requestDiscard(after: () => void): void };
type Action = "re-record" | "retry";
type Retry = { operation: "answer:normalize" | "answer:send"; id: string; run(): void };
export type AnswerActions = {
  address: AnswerAddress; captureId?: string; draftId?: string; retry?: Pick<Retry, "operation" | "id">; busy: boolean;
  invoke(action: Action): void;
};
export const AnswerActionsContext = createContext<(actions: AnswerActions | null) => void>(() => {});
export function currentToastAction(toast: AppNotification, binding: AnswerActions | null): boolean {
  const context = toast.context;
  return !!(toast.action && binding && context && context.subjectId && context.sessionId && context.runId && context.unitId &&
    sameAnswer(binding.address, { subjectId: context.subjectId, sessionId: context.sessionId, runId: context.runId, unitId: context.unitId }) &&
    (!context.captureId || context.captureId === binding.captureId) &&
    // Capture faults identify a take by capture ID, including before it has a draft.
    (!context.draftId || context.captureId || context.draftId === binding.draftId) &&
    !binding.busy && (toast.action.kind !== "retry" || binding.retry?.operation === context.operation &&
      binding.retry.id === (context.requestId ?? context.submissionId)));
}

type Draft = {
  address: DraftAddress | null; text: string; formatId: string | null; review?: { text: string; value: ReviewedAnswer };
  proceeded: boolean; policyChanged: boolean;
};
type ReviewedDraft = Draft & { address: DraftAddress; review: NonNullable<Draft["review"]> };
export function resetDraftOverride(draft: Draft, changes: Partial<Draft> = {}): Draft {
  return { ...draft, ...changes, proceeded: false };
}
export const canSendDraft = (draft: Draft) => !!draft.text.trim() && !!draft.review &&
  (draft.review.value.assessment.status !== "wrong" || draft.proceeded);
export const warningTone = (status: ReviewedAnswer["assessment"]["status"] | undefined) =>
  status === "minor_mix" ? "orange" : status === "wrong" ? "red" : status === "unassessed" ? "neutral" : null;
const segmenter = new Intl.Segmenter("und", { granularity: "word" });

// The session owns this read-only view of durable grades. Only the explicit button
// handlers may invoke start/retry/stop; saving an answer merely invalidates the view.
type GradingVisit = { address: AnswerRun; pending: boolean; stopping: boolean; started: boolean };
export function useGrading(address: AnswerRun | null) {
  const visit = useRef<GradingVisit | null>(null);
  const [view, setView] = useState<{ address: AnswerRun; state: GradingState } | null>(null);
  const [failure, setFailure] = useState<{ address: AnswerRun; code: string } | null>(null);
  const [readFailure, setReadFailure] = useState<{ address: AnswerRun; code: string } | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => { setView(null); setFailure(null); setReadFailure(null); setTick(n => n + 1); }, []);
  useLayoutEffect(() => {
    visit.current = address ? { address, pending: false, stopping: false, started: false } : null;
    setView(null); setFailure(null); setReadFailure(null);
    return () => { visit.current = null; };
  }, [address]);
  useEffect(() => {
    const target = visit.current;
    if (!address || !target || target.address !== address) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      let running = false;
      try {
        const result = await window.harness["grading:state"](address);
        if (!alive || visit.current !== target) return;
        if (result.ok) {
          running = result.value.running;
          setView({ address, state: result.value });
          setReadFailure(null);
        } else {
          setView(null);
          setReadFailure({ address, code: result.error.code });
        }
      } catch {
        if (!alive || visit.current !== target) return;
        setView(null); setReadFailure({ address, code: E.GRADE_RESPONSE });
      }
      if (alive && visit.current === target && (target.pending || running))
        timer = setTimeout(() => void read(), 750);
    };
    void read();
    return () => { alive = false; clearTimeout(timer); };
  }, [address, tick]);
  const run = async (unitId?: string) => {
    const target = visit.current;
    if (!target || target.address !== address || target.pending || view?.state.running) return;
    target.pending = true; target.started = true; target.stopping = false;
    setFailure(null); setTick(n => n + 1);
    try {
      const result = unitId
        ? await window.harness["grading:retry"]({ ...target.address, unitId })
        : await window.harness["grading:start"](target.address);
      if (visit.current === target && !result.ok) setFailure({ address: target.address, code: result.error.code });
    } catch {
      if (visit.current === target) setFailure({ address: target.address, code: E.GRADE_RESPONSE });
    } finally {
      if (visit.current === target) {
        target.pending = false; target.stopping = false;
        setTick(n => n + 1);
      }
    }
  };
  const stop = async () => {
    const target = visit.current;
    if (!target || target.address !== address || target.stopping || !(target.pending || view?.state.running)) return;
    target.stopping = true; setTick(n => n + 1);
    try {
      const result = await window.harness["grading:stop"](target.address);
      if (visit.current === target && !result.ok) {
        target.stopping = false; setFailure({ address: target.address, code: result.error.code });
      }
    } catch {
      if (visit.current === target) {
        target.stopping = false; setFailure({ address: target.address, code: E.GRADE_RESPONSE });
      }
    } finally { if (visit.current === target) setTick(n => n + 1); }
  };
  const current = visit.current?.address === address ? visit.current : null;
  const state = view?.address === address ? view.state : null;
  return { enabled: !!address, state,
    error: failure?.address === address ? failure.code : readFailure?.address === address ? readFailure.code : null,
    running: !!current?.pending || !!state?.running, stopping: !!current?.stopping,
    started: !!current?.started, refresh, run, stop };
}
export type GradingView = ReturnType<typeof useGrading>;

function gradeFault(code: string | null, t: typeof GRADING_STRINGS.en) {
  return code && Object.hasOwn(t.faults, code) ? t.faults[code as keyof typeof t.faults] : t.unavailable;
}

export function GradingControls({ grading, busy = false, units = [] }: { grading: GradingView; busy?: boolean; units?: readonly GradableUnit[] }) {
  const t = GRADING_STRINGS[currentAppLanguage()];
  if (!grading.enabled) return <p className="field-note">{t.blocked}</p>;
  const rows = grading.state?.rows ?? [];
  const marked = rows.filter(row => row.state === "committed" && row.grade !== null).length;
  const retryable = rows.filter(row => row.state === "failed" || row.state === "uncertain");
  const remaining = rows.some(row => row.state !== "committed" || row.grade === null);
  const continued = grading.started || marked > 0 || retryable.length > 0;
  return <div className="grading-controls" aria-label={t.panel}>
    <div className="answer-actions">
      <strong>{t.panel}</strong>
      {grading.state && <span data-testid="grading-progress" role="status">{t.progress(marked, rows.length)}</span>}
      {grading.running ? <button type="button" className="secondary-button" onClick={() => void grading.stop()} disabled={grading.stopping}>{t.stop}</button>
        : <button type="button" className="primary-button" disabled={busy || !grading.state || !remaining}
          onClick={() => void grading.run()}>{continued ? t.resume : t.start}</button>}
    </div>
    {grading.stopping && grading.running && <p className="field-note" role="status">{t.stopping}</p>}
    {!grading.state && !grading.error && <p className="field-note" role="status">{t.loading}</p>}
    {grading.error && <p className="field-note" role="alert">{gradeFault(grading.error, t)}</p>}
    {!grading.state && grading.error && !grading.running && <button type="button" className="secondary-button"
      onClick={grading.refresh}>{t.refresh}</button>}
    {grading.state && rows.length === 0 && <p className="field-note">{t.noAnswers}</p>}
    {rows.length > 0 && marked === rows.length && <p className="field-note">{t.complete}</p>}
    {rows.filter(row => row.state === "failed" || row.state === "uncertain" || row.state === "ungraded" && row.code).map(row => {
      const marks = units.find(unit => unit.unitId === row.unitId)?.marks;
      return (
      <div key={row.unitId} className="grading-failure" data-testid="grade-failure" data-unit-id={row.unitId}>
        <span><strong>{t.unit(row.unitId)}</strong> · {reviewCode(undefined, row) ? t.needsReview : t.ungraded}</span>
        {marks && <span>{allocationLine(marks, currentAppLanguage())}</span>}
        {row.code && <span>{gradeFault(row.code, t)}</span>}
        {row.state === "uncertain" ? <span>{t.uncertain}</span> : row.state === "failed" ? <span>{t.failed}</span> : null}
        {(row.state === "failed" || row.state === "uncertain") && <button type="button" className="secondary-button"
          disabled={busy || grading.running} onClick={() => void grading.run(row.unitId)}>{t.retry}</button>}
      </div>); })}
  </div>;
}

/** Feedback derives exclusively from the saved revision, never from the draft or its text. */
export function GradeReview({ row, revision, language }: { row: GradeRow | undefined; revision: number; language: AppLanguage }) {
  const t = GRADING_STRINGS[language];
  const review = row?.revision === revision ? reviewCode(undefined, row) : null;
  if (review) return <div className="grade-review" data-testid="grade-review"><strong>{t.needsReview}</strong><p>{gradeFault(review, t)}</p></div>;
  const grade = row?.revision === revision && row.state === "committed" ? row.grade : null;
  if (!grade) return null;
  const keywords = grade.criteria.flatMap(criterion => criterion.keywords);
  const groups = [
    { id: "hit", label: t.keywordsHit, terms: keywords.filter(word => word.span !== null).map(word => word.expected) },
    { id: "missed", label: t.keywordsMissed, terms: keywords.filter(word => word.span === null).map(word => word.expected) },
  ];
  // GradableUnit has no provenance-tagged model-answer field. Criterion text and
  // selection instructions are not a verified complete answer and must not be substituted.
  return <div className="grade-review" data-testid="grade-review">
    <p className="answer-grade"><strong>{t.score}: </strong><strong data-testid="grade-score">
      {savedScore(grade)}
    </strong></p>
    {groups.map(group => <div key={group.id} className={`grade-keywords grade-keywords-${group.id}`} data-testid={`grade-keywords-${group.id}`}>
      <strong>{group.label}</strong>
      {group.terms.length ? <ul>{group.terms.map((term, index) => <li key={index}>{term}</li>)}</ul> : <p>{t.noKeywords}</p>}
    </div>)}
    <div><strong>{t.modelAnswer}</strong><p data-testid="grade-model-answer">{t.noModelAnswer}</p></div>
  </div>;
}

export function AnswerPanel({ address, unit, hasFormatter, visionBlocksNormalize, policyKey, close, ref, grading, onBusyChange, onSavedChange }: {
  address: AnswerAddress; unit: GradableUnit; hasFormatter: boolean; visionBlocksNormalize: boolean;
  policyKey: string; close(): void; ref?: Ref<PanelHandle>; grading: GradingView; onBusyChange?: (busy: boolean) => void;
  onSavedChange?: (address: AnswerAddress, saved: { revision: number; text: string } | null) => void;
}) {
  const t = VOICE_STRINGS[currentAppLanguage()];
  const { shortcut, debugMode } = useContext(AnswerPreferencesContext);
  const shortcutLabel = labelHoldShortcut(shortcut, t.shortcutKeys);
  const api = window.harness;
  const [capture, setCapture] = useState<CaptureView>({ phase: "idle", final: "", interim: "" });
  const [saved, setSaved] = useState<{ revision: number; text: string } | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);
  const plusRef = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [operation, setOperation] = useState<"review" | "normalize" | "send" | null>(null);
  const [retry, setRetry] = useState<Retry | undefined>();
  const [discard, setDiscard] = useState<{ after: () => void } | null>(null);
  const live = useRef(false);
  const controller = useRef<VoiceCapture | null>(null);
  const lock = useRef(false);
  const hold = useRef<HeldKey | null>(null);
  const capturePhase = useRef<CaptureView["phase"]>("idle");
  const holdButton = useRef<HTMLButtonElement>(null);
  const lastPolicyKey = useRef(policyKey);
  const publishActions = useContext(AnswerActionsContext);
  const clearHeldInput = useCallback(() => {
    hold.current = null;
  }, []);

  const load = useCallback(() => {
    void api["answer:get"](address).then(result => {
      if (!live.current || !result.ok) return;
      const answer = result.value.answer;
      setSaved(answer ? { revision: answer.revision, text: answer.finalText } : null);
      setLoaded(true);
    });
  }, [api, address]);

  const review = useCallback(async (d: Draft, force = false): Promise<ReviewedDraft | null> => {
    if (d.address && d.review?.text === d.text && !force) return { ...d, address: d.address, review: d.review };
    const result = await api["answer:review"]({ ...address, draftId: d.address?.draftId ?? null, text: d.text });
    if (!live.current || !result.ok) return null;
    const next = result.value;
    const old = d.review?.value.assessment;
    const changed = !!old && (old.policyDigest !== next.policyDigest || old.medium !== next.assessment.medium);
    const updated = { ...d, address: { ...address, draftId: next.draftId }, review: { text: d.text, value: next },
      policyChanged: next.assessment.basis === "spoken_final" && (changed || force), proceeded: changed || force ? false : d.proceeded };
    setDraft(updated);
    return updated;
  }, [address, api]);

  useLayoutEffect(() => {
    live.current = true;
    const mic = new VoiceCapture(address, api, view => {
      capturePhase.current = view.phase;
      if (view.phase === "idle" || view.phase === "finishing") clearHeldInput();
      setCapture(view);
    }, (draftAddress, text) => {
      const d: Draft = { address: draftAddress, text, formatId: null, proceeded: false, policyChanged: false };
      setDraft(d);
      lock.current = true;
      setOperation("review");
      void review(d).finally(() => { lock.current = false; if (live.current) setOperation(null); });
    });
    controller.current = mic;
    return () => { live.current = false; clearHeldInput(); capturePhase.current = "idle"; controller.current = null; mic.dispose(); };
  }, [address, api, review, clearHeldInput]);
  useEffect(load, [load]);
  useLayoutEffect(() => { onSavedChange?.(address, saved); }, [address, saved, onSavedChange]);
  useLayoutEffect(() => () => onSavedChange?.(address, null), [address, onSavedChange]);
  const revealMic = useCallback(() => { setToolsOpen(true); }, []);
  useEffect(() => {
    if (!toolsOpen) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolsRef.current?.contains(event.target)) setToolsOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && capturePhase.current === "idle") { setToolsOpen(false); plusRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape); };
  }, [toolsOpen]);

  useEffect(() => {
    if (lastPolicyKey.current === policyKey) return;
    lastPolicyKey.current = policyKey;
    setRetry(undefined);
    setDraft(current => current ? resetDraftOverride(current, { review: undefined,
      policyChanged: current.policyChanged || current.review?.value.assessment.basis === "spoken_final" }) : null);
  }, [policyKey]);

  const finishHold = useCallback((cancel: boolean) => {
    clearHeldInput();
    if (cancel) void controller.current?.cancel();
    else void controller.current?.release();
  }, [clearHeldInput]);
  // A reviewed take can retain its speech evidence even after its wording is erased.
  // Only actual unsent wording or an active capture needs discard confirmation.
  const hasText = !!draft?.text.trim();
  const requestDiscard = useCallback((after: () => void) => {
    if (lock.current || discard) return;
    if (!hasText && capture.phase === "idle") after();
    else setDiscard({ after });
  }, [hasText, capture.phase, discard]);
  useImperativeHandle(ref, () => ({ requestDiscard }));
  const startHold = useCallback((input: HeldKey | null) => {
    if (!loaded || lock.current || discard || capturePhase.current !== "idle" || hold.current !== null) return false;
    if (hasText) {
      // Confirm first, then require a fresh explicit mic click or keyboard hold.
      requestDiscard(() => { setDraft(null); setRetry(undefined); revealMic(); });
      return false;
    }
    if (!controller.current?.start()) return false;
    hold.current = input;
    setRetry(undefined);
    setDraft(null);
    return true;
  }, [loaded, discard, hasText, requestDiscard, revealMic]);

  useEffect(() => {
    const keyup = (event: KeyboardEvent) => {
      const held = hold.current;
      if (event.isTrusted && held && releasesHold(event, held)) {
        event.preventDefault(); finishHold(false);
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      if (discard) {
        if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); setDiscard(null); }
        return;
      }
      if (event.key === "Escape" && (hold.current !== null || capturePhase.current !== "idle")) {
        event.preventDefault(); event.stopImmediatePropagation(); finishHold(true);
        return;
      }
      if (!matchesHoldShortcut(event, shortcut, holdButton.current) || !loaded || lock.current) return;
      event.preventDefault();
      if (!event.repeat) startHold({ code: event.code, shortcut });
    };
    const hide = () => { if (document.hidden) finishHold(true); };
    const abandon = () => finishHold(true);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("blur", abandon);
    window.addEventListener("pagehide", abandon);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("blur", abandon);
      window.removeEventListener("pagehide", abandon);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [capture.phase, discard, finishHold, loaded, shortcut, startHold]);

  // Re-review edited text only at an explicit action boundary. Main caches the spoken assessment
  // and compares a fresh schema/medium before Normalize or Send. A changed assessment needs a new click.
  const run = async (kind: "normalize" | "send", previous?: { draft: ReviewedDraft; requestId?: string; send?: SendAnswer }) => {
    const candidate = previous?.draft ?? draft;
    if (!loaded || discard || !candidate?.text.trim() || lock.current || capture.phase !== "idle" ||
        kind === "normalize" && (!hasFormatter || visionBlocksNormalize)) return;
    lock.current = true;
    setOperation(kind);
    setRetry(undefined);
    try {
      const d = await review(candidate, candidate.policyChanged && !candidate.review);
      if (!d) return;
      const previousPolicy = candidate.review?.value.assessment;
      const currentPolicy = d.review.value.assessment;
      if (currentPolicy.basis === "spoken_final" && (candidate.policyChanged && !previousPolicy ||
          previousPolicy && (previousPolicy.policyDigest !== currentPolicy.policyDigest || previousPolicy.medium !== currentPolicy.medium))) return;
      if (kind === "normalize") {
        const requestId = previous?.requestId ?? crypto.randomUUID();
        const result = await api["answer:normalize"]({ ...d.address, text: d.text, reviewId: d.review.value.reviewId, requestId });
        if (!live.current) return;
        if (result.ok) {
          setDraft(resetDraftOverride(d, { text: result.value.normalizedText, formatId: result.value.formatId, policyChanged: false }));
        } else if (result.error.code === E.ANSWER_REVIEW) await review(d, true);
        else if (result.error.code === E.ANSWER_FORMAT) setRetry({ operation: "answer:normalize", id: requestId, run: () => void run("normalize", { draft: d, requestId }) });
        return;
      }
      if (!canSendDraft(d)) return;
      const send = previous?.send ?? { ...d.address, expectedRevision: saved?.revision ?? 0,
        submissionId: crypto.randomUUID(), reviewId: d.review.value.reviewId, finalText: d.text,
        formatId: d.formatId, proceedWrong: d.proceeded };
      const result = await api["answer:send"](send);
      if (!live.current) return;
      if (result.ok) { setSaved({ revision: result.value.revision, text: send.finalText }); setDraft(null); grading.refresh(); }
      else if (result.error.code === E.ANSWER_REVIEW) await review(d, true);
      else if (result.error.code === E.ANSWER_CONFLICT) { load(); grading.refresh(); }
      else if (result.error.code === E.ANSWER_WRITE) setRetry({ operation: "answer:send", id: send.submissionId, run: () => void run("send", { draft: d, send }) });
    } finally { lock.current = false; if (live.current) setOperation(null); }
  };

  const busy = capture.phase !== "idle" || operation !== null || discard !== null;
  useLayoutEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useLayoutEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  const actions = useMemo((): AnswerActions => ({ address, captureId: capture.captureId, draftId: draft?.address?.draftId,
    retry, busy, invoke: action => {
      if (busy || lock.current || !live.current) return;
      if (action === "re-record") revealMic();
      else retry?.run();
    } }), [address, capture.captureId, draft?.address?.draftId, retry, busy, revealMic]);
  useLayoutEffect(() => { publishActions(actions); return () => publishActions(null); }, [actions, publishActions]);

  const assessment = draft?.review?.value.assessment;
  const status = assessment?.basis === "spoken_final" ? assessment.status : undefined;
  const tone = warningTone(status);
  const max = draft?.review?.value.lengthHint?.maxWords;
  const sendDisabled = !loaded || busy || !hasText || status === "wrong" && !draft?.proceeded;
  const normalizeReason = !hasFormatter ? t.normalizeNeedsRole : visionBlocksNormalize ? t.normalizeWaitsForVision : undefined;
  const recording = capture.phase === "connecting" || capture.phase === "recording";
  const reviewReason = reviewCode(unit.marks, grading.state?.rows.find(row => row.unitId === unit.unitId));
  // Grow only when the draft wraps; the empty composer remains a single row.
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.style.height = "auto";
    editor.style.height = `${Math.min(120, Math.max(32, editor.scrollHeight))}px`;
  }, [draft?.text, address.unitId]);
  return <section className="answer-panel answer-island-panel" aria-label={`${t.panel} — ${t.unit(address.unitId)}`}>
    {unit.marks && <p className="field-note answer-allocation" data-testid="answer-allocation">{allocationLine(unit.marks, currentAppLanguage())}</p>}
    {reviewReason && <p className="field-note answer-allocation" role="status">
      <strong>{GRADING_STRINGS[currentAppLanguage()].needsReview}:</strong>{" "}
      {gradeFault(reviewReason, GRADING_STRINGS[currentAppLanguage()])}
    </p>}
    {capture.phase !== "idle" && <p className="answer-preview" aria-label={t.preview}>
      {capture.final}{capture.interim && <> <em>{capture.interim}</em></>}
    </p>}
    <div className="answer-composer">
      <div className="composer-row">
      <label className="answer-editor"><span className="composer-sr-only">{t.questionPlaceholder(address.unitId)}</span><textarea ref={editorRef} value={draft?.text ?? ""} placeholder={t.questionPlaceholder(address.unitId)} rows={1} readOnly={busy}
        onChange={event => {
          const text = event.target.value;
          if (lock.current || capture.phase !== "idle") return;
          setRetry(undefined);
          if (!text && !draft?.address) setDraft(null);
          else setDraft(draft ? resetDraftOverride(draft, { text }) :
            { address: null, text, formatId: null, proceeded: false, policyChanged: false });
        }} onKeyDown={event => {
          if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!sendDisabled && !event.repeat) void run("send");
        }} /></label>
      <div className="composer-tools" ref={toolsRef}>
        <button type="button" className="composer-icon answer-more" ref={plusRef} hidden={recording} aria-label={t.moreActions} title={t.moreActions}
          aria-expanded={toolsOpen} aria-controls="answer-tool-options" onClick={() => setToolsOpen(open => !open)}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
        </button>
        <div id="answer-tool-options" className={`composer-tool-options${recording ? " recording" : ""}`} hidden={!toolsOpen && !recording}>
          <button type="button" className="composer-icon hold-to-talk" ref={holdButton}
            title={t.holdTooltip(shortcutLabel)} aria-label={recording ? t.stopMicLabel(shortcutLabel) : t.holdLabel(shortcutLabel)}
            aria-pressed={recording} disabled={!loaded || operation !== null || discard !== null || capture.phase === "finishing"}
            onClick={event => {
              if (!event.nativeEvent.isTrusted) return;
              if (capturePhase.current === "connecting" || capturePhase.current === "recording") { finishHold(false); setToolsOpen(false); }
              else if (capturePhase.current === "idle" && startHold(null)) setToolsOpen(false);
            }} onBlur={() => { if (hold.current) finishHold(true); }}>
            <svg aria-hidden="true" viewBox="0 0 24 24">{recording ? <rect x="7" y="7" width="10" height="10" rx="1"/> : <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6"/></>}</svg>
            <span className="composer-tool-label">{t.hold}</span><kbd className="composer-sr-only">{shortcutLabel}</kbd>
          </button>
          <button type="button" className="composer-icon answer-normalize" hidden={recording} disabled={!loaded || busy || !hasText || !!normalizeReason}
            aria-label={t.normalize} title={normalizeReason ?? t.normalize} onClick={() => { setToolsOpen(false); void run("normalize"); }}>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m4 20 11-11 3 3L7 23zM15 3v4M13 5h4M21 8v4M19 10h4M5 6v4M3 8h4"/></svg>
            <span className="composer-tool-label">{t.normalize}</span>
          </button>
        </div>
      </div>
      <button type="button" className="composer-icon primary-button answer-send" disabled={sendDisabled}
        aria-label={t.send} title={t.sendTooltip} onClick={() => void run("send")}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>
        <span className="composer-sr-only">{t.send}</span>
      </button>
      <button type="button" className="composer-icon answer-close" title={t.close} aria-label={t.close} onClick={close}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
      </div>
      {draft && hasText && tone && <div className={`answer-warning ${tone}`} role="status">
        {status === "wrong" ? t.wrong : status === "minor_mix" ? t.minor_mix : t.unassessed}
        {status === "wrong" && <div className="answer-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={revealMic}>{t.reRecord}</button>
          <button type="button" className="secondary-button" aria-pressed={draft.proceeded} disabled={busy} onClick={() => {
            setRetry(undefined); setDraft({ ...draft, proceeded: !draft.proceeded });
          }}>{t.proceed}</button>
        </div>}
      </div>}
      {hasText && draft?.policyChanged && <p className="answer-policy" role="status">{t.policyChanged}</p>}
      {draft && hasText && typeof max === "number" && <p className="answer-length">{t.length([...segmenter.segment(draft.text)].filter(word => word.isWordLike).length, max)}</p>}
      {discard && <div className="answer-discard" role="group" aria-label={t.discard}>
        <p>{t.discard}</p>
        <div className="answer-actions">
          <button type="button" className="secondary-button discard-cancel" onClick={() => setDiscard(null)}>{t.discardCancel}</button>
          <button type="button" className="secondary-button discard-confirm" disabled={operation !== null} onClick={() => {
            if (lock.current) return;
            setDiscard(null); discard.after();
          }}>{t.discardConfirm}</button>
        </div>
      </div>}
      <span role="status" className={`answer-status${loaded && !operation && capture.phase === "idle" ? " composer-sr-only" : ""}`}>{operation ? t[operation === "review" ? "reviewing" : operation === "normalize" ? "normalizing" : "sending"] : !loaded ? t.loading : t[capture.phase]}</span>
    </div>
    {debugMode && <MarkingSchemeDebug unit={unit} />}
  </section>;
}
