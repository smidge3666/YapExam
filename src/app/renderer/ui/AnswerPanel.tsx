import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { E } from "@shared/errors.js";
import type { AppNotification } from "@shared/types.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { AnswerAddress, DraftAddress, ReviewedAnswer, SendAnswer } from "@shared/voice.js";
import { currentAppLanguage, VOICE_STRINGS } from "../i18n.js";
import { sameAnswer, VoiceCapture, type CaptureView } from "../voice/capture.js";
import { labelHoldShortcut, matchesHoldShortcut, releasesHold, type HeldKey } from "../voice/shortcut.js";
import { AnswerPreferencesContext } from "./AnswerPreferences.js";
import { MarkingSchemeDebug } from "./MarkingSchemeDebug.js";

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

export function AnswerPanel({ address, unit, hasFormatter, visionBlocksNormalize, policyKey, close, ref }: {
  address: AnswerAddress; unit: GradableUnit; hasFormatter: boolean; visionBlocksNormalize: boolean;
  policyKey: string; close(): void; ref?: Ref<PanelHandle>;
}) {
  const t = VOICE_STRINGS[currentAppLanguage()];
  const { shortcut, debugMode } = useContext(AnswerPreferencesContext);
  const shortcutLabel = labelHoldShortcut(shortcut, t.shortcutKeys);
  const api = window.harness;
  const [capture, setCapture] = useState<CaptureView>({ phase: "idle", final: "", interim: "" });
  const [saved, setSaved] = useState<{ revision: number; text: string } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [operation, setOperation] = useState<"review" | "normalize" | "send" | null>(null);
  const [retry, setRetry] = useState<Retry | undefined>();
  const [discard, setDiscard] = useState<{ after: () => void } | null>(null);
  const live = useRef(false);
  const controller = useRef<VoiceCapture | null>(null);
  const lock = useRef(false);
  const hold = useRef<HeldKey | number | null>(null);
  const holdButton = useRef<HTMLButtonElement>(null);
  const lastPolicyKey = useRef(policyKey);
  const publishActions = useContext(AnswerActionsContext);
  const clearHeldInput = useCallback(() => {
    const held = hold.current;
    hold.current = null; // Clear first: lostpointercapture must not cancel a completed take.
    const button = holdButton.current;
    if (typeof held === "number" && button?.hasPointerCapture(held)) {
      try { button.releasePointerCapture(held); } catch { /* The pointer was already released. */ }
    }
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
    return () => { live.current = false; clearHeldInput(); controller.current = null; mic.dispose(); };
  }, [address, api, review, clearHeldInput]);
  useEffect(load, [load]);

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
  const startHold = useCallback((input: HeldKey | number) => {
    if (!loaded || lock.current || discard || capture.phase !== "idle" || hold.current !== null) return false;
    if (hasText) {
      // Never block a pointer-down/key-down with a native modal. Confirm first,
      // then require a new physical hold; do not start a mic from a dialog click.
      requestDiscard(() => { setDraft(null); setRetry(undefined); holdButton.current?.focus(); });
      return false;
    }
    if (!controller.current?.start()) return false;
    hold.current = input;
    setRetry(undefined);
    setDraft(null);
    return true;
  }, [loaded, discard, capture.phase, hasText, requestDiscard]);

  useEffect(() => {
    const keyup = (event: KeyboardEvent) => {
      const held = hold.current;
      if (event.isTrusted && held && typeof held !== "number" && releasesHold(event, held)) {
        event.preventDefault(); finishHold(false);
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      if (discard) {
        if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); setDiscard(null); }
        return;
      }
      if (event.key === "Escape" && (hold.current !== null || capture.phase !== "idle")) {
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
      if (result.ok) { setSaved({ revision: result.value.revision, text: send.finalText }); setDraft(null); }
      else if (result.error.code === E.ANSWER_REVIEW) await review(d, true);
      else if (result.error.code === E.ANSWER_CONFLICT) load();
      else if (result.error.code === E.ANSWER_WRITE) setRetry({ operation: "answer:send", id: send.submissionId, run: () => void run("send", { draft: d, send }) });
    } finally { lock.current = false; if (live.current) setOperation(null); }
  };

  const busy = capture.phase !== "idle" || operation !== null || discard !== null;
  const actions = useMemo((): AnswerActions => ({ address, captureId: capture.captureId, draftId: draft?.address?.draftId,
    retry, busy, invoke: action => {
      if (busy || lock.current || !live.current) return;
      if (action === "re-record") holdButton.current?.focus();
      else retry?.run();
    } }), [address, capture.captureId, draft?.address?.draftId, retry, busy]);
  useLayoutEffect(() => { publishActions(actions); return () => publishActions(null); }, [actions, publishActions]);

  const assessment = draft?.review?.value.assessment;
  const status = assessment?.basis === "spoken_final" ? assessment.status : undefined;
  const tone = warningTone(status);
  const max = draft?.review?.value.lengthHint?.maxWords;
  const sendDisabled = !loaded || busy || !hasText || status === "wrong" && !draft?.proceeded;
  const normalizeReason = !hasFormatter ? t.normalizeNeedsRole : visionBlocksNormalize ? t.normalizeWaitsForVision : undefined;
  return <section className="answer-panel" aria-label={t.panel}>
    <header>
      <strong>{t.unit(address.unitId)}</strong>{saved && <span className="answered-badge">{t.answered}</span>}
      <button type="button" className="link-button answer-close" aria-label={t.close} onClick={close}>×</button>
    </header>
    {saved && <div className="answer-saved"><span>{t.saved}</span><p>{saved.text}</p></div>}
    {capture.phase !== "idle" && <p className="answer-preview" aria-label={t.preview}>
      {capture.final}{capture.interim && <> <em>{capture.interim}</em></>}
    </p>}
    <div className="answer-composer">
      <label className="answer-editor">{t.edit}<textarea value={draft?.text ?? ""} placeholder={t.placeholder} rows={3} readOnly={busy}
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
      {draft && hasText && tone && <div className={`answer-warning ${tone}`} role="status">
        {status === "wrong" ? t.wrong : status === "minor_mix" ? t.minor_mix : t.unassessed}
        {status === "wrong" && <div className="answer-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => holdButton.current?.focus()}>{t.reRecord}</button>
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
      <div className="answer-actions composer-actions">
        <button type="button" className="secondary-button hold-to-talk" ref={holdButton}
          title={t.holdTooltip(shortcutLabel)} aria-label={t.holdLabel(shortcutLabel)}
          aria-pressed={capture.phase === "connecting" || capture.phase === "recording"} disabled={!loaded || operation !== null || discard !== null}
          onPointerDown={event => {
            if (!event.nativeEvent.isTrusted || !event.isPrimary || event.button !== 0) return;
            if (startHold(event.pointerId)) {
              try { event.currentTarget.setPointerCapture(event.pointerId); }
              catch { finishHold(true); }
            }
          }}
          onPointerUp={event => { if (hold.current === event.pointerId) finishHold(false); }}
          onPointerCancel={event => { if (hold.current === event.pointerId) finishHold(true); }}
          onLostPointerCapture={event => { if (hold.current === event.pointerId) finishHold(true); }}
          onBlur={() => { if (hold.current && typeof hold.current !== "number") finishHold(true); }}>
          {t.hold} <kbd>{shortcutLabel}</kbd>
        </button>
        <button type="button" className="secondary-button" disabled={!loaded || busy || !hasText || !!normalizeReason}
          title={normalizeReason} onClick={() => void run("normalize")}>{t.normalize}</button>
        <button type="button" className="primary-button answer-send" disabled={sendDisabled}
          title={t.sendTooltip} onClick={() => void run("send")}>{t.send}</button>
      </div>
    </div>
    <span role="status" className="answer-status">{operation ? t[operation === "review" ? "reviewing" : operation === "normalize" ? "normalizing" : "sending"] :
      !loaded ? t.loading : t[capture.phase]}</span>
    {debugMode && <MarkingSchemeDebug unit={unit} />}
  </section>;
}
