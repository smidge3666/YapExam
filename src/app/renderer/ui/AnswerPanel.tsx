import { feedback, gradeFeedback, newCommittedGrade } from "./study-feedback.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { insertDraft } from "../plugins/draft.js";
import { encodeBase64 } from "@shared/base64.js";
import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { createPortal, flushSync } from "react-dom";
import { E } from "@shared/errors.js";
import type { AppNotification } from "@shared/types.js";
import { drawingShortcutBlocked, paperOverlayOpen, voiceUsesDrawingKey } from "./drawing-shortcuts.js";
import { availableChoices, choiceAnswerRevision, CHOICES, correctnessOnly, type Choice, type GradableUnit } from "@shared/gradable-unit.js";
import type { AnswerAddress, AnswerRun, DraftAddress, ReviewedAnswer, SendAnswer, VoicePipelineEvent } from "@shared/voice.js";
import type { GradeRow, GradingState } from "@shared/analysis.js";
import { savedMark } from "../pdf/overlay-evidence.js";
import { APP_STRINGS, currentAppLanguage, DRAFT_STRINGS, GRADING_STRINGS, HANDWRITING_STRINGS, VOICE_STRINGS, type AppLanguage } from "../i18n.js";
import { isMobile } from "../mobile-lifecycle.js";
import { sameAnswer, WAVEFORM_BARS } from "../voice/capture.js";
import { labelHoldShortcut } from "../voice/shortcut.js";
import type { SessionVoiceController } from "../voice/session-voice.js";
import { AnswerPreferencesContext } from "./AnswerPreferences.js";
import { CloseIcon } from "./icons.js";
import { GradedAnswer } from "./GradedAnswer.js";
import { MarkingSchemeDebug } from "./MarkingSchemeDebug.js";
import { allocationLine, reviewCode, savedScore, structuredGradingNeedsReview } from "./mark-display.js";
import type { HandwritingController } from "./handwriting.js";
import type { AnswerDrafts } from "./answer-drafts.js";
import type { OrbUndo } from "./FloatingAudioOrb.js";
import { canResetOrb, resetOrbDraft } from "./orb-reset.js";
import "./answer-composer.css";

export function compactAnswerPlaceholder(unit: Pick<GradableUnit, "printedUnitId" | "marks" | "questionMarks">, fallback: string): string {
  const id = (unit.printedUnitId ?? fallback).replace(/^(\d+)\s*\(([a-z])\)/i, "$1$2").toUpperCase();
  if (unit.marks?.source === "practice") return id;
  const maximum = unit.marks ? (unit.marks.status === "resolved" ? unit.marks.maximum : null) : unit.questionMarks;
  return maximum === null || maximum === undefined ? id : `${id} (${maximum}M)`;
}

export type PanelHandle = { reloadSaved(): void; insertDraftText: PluginContext["paper"]["insertDraftText"]; requestDiscard(after: () => void): void; requestNavigate(after: () => void, options?: { drawSwitch?: boolean }): void; whenNavigationSettled(): Promise<boolean> | undefined; whenAnswerLoaded(): Promise<void> | undefined; cancelReading(): void; savingInk(): boolean; draftWorkPending(): boolean; hasDraftText(): boolean; canStartOrb(): boolean; canResetOrb(): boolean; resetOrb(): Promise<OrbUndo | null> };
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
  proceeded: boolean; policyChanged: boolean; spoken?: boolean;
};
type ReviewedDraft = Draft & { address: DraftAddress; review: NonNullable<Draft["review"]> };
export function resetDraftOverride(draft: Draft, changes: Partial<Draft> = {}): Draft {
  return { ...draft, ...changes, proceeded: false };
}
export const canSendDraft = (draft: Draft) => !!draft.text.trim() && !!draft.review &&
  (draft.review.value.assessment.status !== "wrong" || draft.proceeded);
export const warningTone = (status: ReviewedAnswer["assessment"]["status"] | undefined) =>
  status === "minor_mix" ? "orange" : status === "wrong" ? "red" : status === "unassessed" ? "neutral" : null;

/** Give an open discard confirmation priority over ordinary paper shortcuts. */
export function bindDiscardEscape(cancel: () => void) {
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  };
  window.addEventListener("keydown", keydown, true);
  return () => window.removeEventListener("keydown", keydown, true);
}

export function VoicePipelineNotice({ pipeline, hasText, busy, normalizeReason, retry }: {
  pipeline?: VoicePipelineEvent; hasText: boolean; busy: boolean; normalizeReason?: string; retry(): void;
}) {
  if (!pipeline || pipeline.state === "cancelled") return null;
  const t = VOICE_STRINGS[currentAppLanguage()];
  return <div className="answer-pipeline" role="status">
    <span className="answer-pipeline-chip" data-state={pipeline.state} title={pipeline.code ? t.faults[pipeline.code] : undefined}>{t.pipeline[pipeline.state]}</span>
    {pipeline.state === "failed" && pipeline.draftRevision !== undefined && hasText && <button type="button" className="secondary-button"
      disabled={busy || !!normalizeReason} title={normalizeReason} onClick={retry}>{t.pipelineRetry}</button>}
  </div>;
}

// Only an explicit grading action can invoke the AI grader. The optional
// comparison after a choice save is restricted to that local MCQ revision.
type GradingVisit = { address: AnswerRun; pending: boolean; running: boolean; clearing: boolean; stopping: boolean; started: boolean; generation: number };
export function useGrading(address: AnswerRun | null) {
  const visit = useRef<GradingVisit | null>(null);
  const [instantRun, setInstantRun] = useState<string | null>(null);
  const [view, setView] = useState<{ address: AnswerRun; state: GradingState } | null>(null);
  const [failure, setFailure] = useState<{ address: AnswerRun; code: string } | null>(null);
  const [readFailure, setReadFailure] = useState<{ address: AnswerRun; code: string } | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => { if (visit.current) visit.current.generation++; setView(null); setFailure(null); setReadFailure(null); setTick(n => n + 1); }, []);
  useLayoutEffect(() => {
    visit.current = address ? { address, pending: false, running: false, clearing: false, stopping: false, started: false, generation: 0 } : null;
    setView(null); setFailure(null); setReadFailure(null);
    return () => { visit.current = null; };
  }, [address]);
  useEffect(() => {
    const target = visit.current;
    if (!address || !target || target.address !== address) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (target.clearing) return;
      const generation = target.generation;
      try {
        const result = await window.harness["grading:state"](address);
        if (!alive || visit.current !== target || target.generation !== generation) return;
        if (result.ok) {
          target.running = result.value.running;
          setView({ address, state: result.value });
          setReadFailure(null);
        } else {
          target.running = false;
          setView(null);
          setReadFailure({ address, code: result.error.code });
        }
      } catch {
        if (!alive || visit.current !== target || target.generation !== generation) return;
        target.running = false;
        setView(null); setReadFailure({ address, code: E.GRADE_RESPONSE });
      }
      if (alive && visit.current === target && (target.pending || target.running))
        timer = setTimeout(() => void read(), 750);
    };
    void read();
    return () => { alive = false; clearTimeout(timer); };
  }, [address, tick]);
  const run = async (unitId?: string) => {
    const target = visit.current;
    if (!target || target.address !== address || target.pending || target.running) return;
    target.pending = true; target.started = true; target.stopping = false;
    setFailure(null); setTick(n => n + 1);
    try {
      const result = unitId
        ? await window.harness["grading:retry"]({ ...target.address, unitId })
        : await window.harness["grading:start"](target.address);
      if (visit.current !== target) return;
      if (!result.ok) setFailure({ address: target.address, code: result.error.code });
      else if (!target.stopping) {
        // The start promise spans the entire run, including batches faster than a poll.
        const grade = newCommittedGrade(state, result.value, unitId);
        if (grade && unitId) gradeFeedback(grade);
        else if (grade) feedback("complete", "success");
      }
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
    if (!target || target.address !== address || target.clearing || target.stopping || !(target.pending || target.running)) return;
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
  const runUnit = async (unitId: string, expectedAnswerRevision: number, explicitRetry = false): Promise<string | null> => {
    const target = visit.current;
    if (!target || target.address !== address || target.pending || target.running) return E.GRADE_BUSY;
    target.pending = true; target.started = true; target.stopping = false;
    setFailure(null); setTick(n => n + 1);
    try {
      const result = await window.harness[explicitRetry ? "grading:retry" : "grading:startUnit"]({ ...target.address, unitId, expectedAnswerRevision });
      if (!result.ok) return result.error.code;
      const row = result.value.rows.find(row => row.unitId === unitId && row.revision === expectedAnswerRevision);
      if (row?.state !== "committed" || !row.grade) return row?.code ?? E.GRADE_RESPONSE;
      if (visit.current === target && !target.stopping && newCommittedGrade(state, result.value, unitId, expectedAnswerRevision))
        gradeFeedback(row.grade);
      return null;
    } catch { return E.GRADE_RESPONSE; }
    finally {
      if (visit.current === target) {
        target.pending = false; target.stopping = false;
        setTick(n => n + 1);
      }
    }
  };
  const markChoice = async (unitId: string, expectedAnswerRevision: number) => {
    const target = visit.current;
    if (!target || target.address !== address) return;
    if (target.pending || target.running) { refresh(); return; }
    // The draft queue serializes saves and comparisons without locking the orb.
    const generation = ++target.generation;
    setFailure(null);
    try {
      const result = await window.harness["grading:startUnit"]({ ...target.address, unitId, expectedAnswerRevision, choiceOnly: true });
      if (visit.current !== target || target.generation !== generation) return;
      if (result.ok) {
        const grade = newCommittedGrade(state, result.value, unitId, expectedAnswerRevision);
        if (grade?.choiceResult) gradeFeedback(grade);
        setReadFailure(null);
        setView({ address: target.address, state: result.value });
        return;
      }
      if (result.error.code === E.GRADE_BUSY) { refresh(); return; }
      setFailure({ address: target.address, code: result.error.code });
    } catch {
      if (visit.current !== target || target.generation !== generation) return;
      setFailure({ address: target.address, code: E.GRADE_RESPONSE });
    }
    // The answer is already saved. Refresh the grade without retrying the save.
    setView(null);
    setTick(n => n + 1);
  };
  const clear = async (row: GradeRow): Promise<void> => {
    const target = visit.current;
    if (!target || target.address !== address || target.pending || target.running || row.state !== "committed" || !row.grade) return;
    target.pending = true; target.clearing = true; target.generation++;
    setFailure(null); setReadFailure(null); setTick(n => n + 1);
    try {
      const result = await window.harness["grading:clear"]({ ...target.address, unitId: row.unitId,
        expectedAnswerRevision: row.revision, expectedGradingInputDigest: row.grade.gradingInputDigest, expectedCommittedAt: row.grade.committedAt });
      if (visit.current !== target) return;
      if (result.ok) { target.started = true; setView({ address: target.address, state: result.value }); }
      else setFailure({ address: target.address, code: result.error.code });
    } catch {
      if (visit.current === target) setFailure({ address: target.address, code: E.GRADE_RESPONSE });
    } finally {
      if (visit.current === target) {
        target.pending = false; target.clearing = false; target.generation++; setTick(n => n + 1);
      }
    }
  };
  const current = visit.current?.address === address ? visit.current : null;
  const state = view?.address === address ? view.state : null;
  return { enabled: !!address, state,
    instant: !!address && address.runId === instantRun,
    setInstant: (enabled: boolean) => setInstantRun(enabled && address ? address.runId : null), markChoice,
    error: failure?.address === address ? failure.code : readFailure?.address === address ? readFailure.code : null,
    running: !!current?.pending || !!current?.running, stopping: !!current?.stopping,
    started: !!current?.started, clearing: !!current?.clearing, refresh, run, runUnit, stop, clear };
}
export type GradingView = ReturnType<typeof useGrading>;

function gradeFault(code: string | null, t: typeof GRADING_STRINGS.en) {
  return code && Object.hasOwn(t.faults, code) ? t.faults[code as keyof typeof t.faults] : t.unavailable;
}

export type AnkiGradeBatch =
  | { kind: "grades"; rows: GradeRow[] }
  | { kind: "all"; unitIds: string[] };
type FlagGrades = (batch: AnkiGradeBatch) => Promise<void>;
type PracticeBatchResult = import("@shared/practice.js").PracticeSaveBatchResult;
type SavePracticeBatch = (unitIds: string[]) => Promise<PracticeBatchResult | null>;

function AnkiGradeActions({ groups, allUnitIds, disabled, flag }: {
  groups: Record<"zero" | "partial", GradeRow[]>;
  allUnitIds: string[];
  disabled: boolean;
  flag: FlagGrades;
}) {
  const ms = currentAppLanguage() === "ms";
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const run = async (batch: AnkiGradeBatch) => {
    setOpen(false);
    setProgress(ms ? "Menyimpan permintaan…" : "Submitting…");
    try { await flag(batch); }
    finally { setProgress(null); }
  };
  if (progress) return <span role="status">Anki · {progress}</span>;
  const primaryWrong = groups.zero.length > 0;
  return <div className="anki-grade-actions" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (open && event.key === "Escape") {
      event.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    }
  }}>
    {primaryWrong ? (
      <button type="button" className="secondary-button" disabled={disabled}
        onClick={() => void run({ kind: "grades", rows: groups.zero })}>
        {ms ? "Anki · Semua salah" : "Anki · Flag all wrong"} ({groups.zero.length})
      </button>
    ) : (
      <button type="button" className="secondary-button" disabled={disabled || !allUnitIds.length}
        onClick={() => void run({ kind: "all", unitIds: allUnitIds })}>
        {ms ? "Anki · Simpan semua" : "Anki · Flag all"} ({allUnitIds.length})
      </button>
    )}
    <button type="button" ref={toggle} className="secondary-button" disabled={disabled}
      aria-label={ms ? "Pilihan Anki lain" : "More Anki options"} aria-expanded={open}
      onClick={() => setOpen(!open)}>▾</button>
    {open && !primaryWrong && <button type="button" className="secondary-button" disabled
      onClick={() => void run({ kind: "grades", rows: groups.zero })}>
      {ms ? "Semua salah" : "Flag all wrong"} (0)
    </button>}
    {open && <button type="button" className="secondary-button" disabled={disabled || !groups.partial.length}
      onClick={() => void run({ kind: "grades", rows: groups.partial })}>
      {ms ? "Semua markah separa" : "Flag all partial marks"} ({groups.partial.length})
    </button>}
    {open && primaryWrong && <button type="button" className="secondary-button" disabled={disabled || !allUnitIds.length}
      onClick={() => void run({ kind: "all", unitIds: allUnitIds })}>
      {ms ? "Simpan semua" : "Flag all"} ({allUnitIds.length})
    </button>}
  </div>;
}

function PracticeGradeActions({ groups, allUnitIds, disabled, runId, save }: {
  groups: Record<"zero" | "partial", GradeRow[]>;
  allUnitIds: string[];
  disabled: boolean;
  runId: string | null;
  save: SavePracticeBatch;
}) {
  const ms = currentAppLanguage() === "ms";
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<{ runId: string | null; result: PracticeBatchResult | "error" } | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const run = async (unitIds: string[]) => {
    setOpen(false);
    setSaving(true);
    setSummary(null);
    try {
      const result = await save(unitIds);
      setSummary({ runId, result: result ?? "error" });
    } catch {
      setSummary({ runId, result: "error" });
    } finally {
      setSaving(false);
    }
  };
  const currentSummary = summary && summary.runId === runId ? summary.result : null;
  if (saving) return <span role="status">{ms ? "Latihan · Menyimpan…" : "Practice · Saving…"}</span>;
  const primaryWrong = groups.zero.length > 0;
  return <>
    <div className="anki-grade-actions practice-grade-actions" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }} onKeyDown={event => {
      if (open && event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        toggle.current?.focus();
      }
    }}>
      {primaryWrong ? (
        <button type="button" className="secondary-button" disabled={disabled}
          onClick={() => void run(groups.zero.map(row => row.unitId))}>
          {ms ? "Latihan · Simpan semua salah" : "Practice · Save all wrong"} ({groups.zero.length})
        </button>
      ) : (
        <button type="button" className="secondary-button" disabled={disabled || !allUnitIds.length}
          onClick={() => void run(allUnitIds)}>
          {ms ? "Latihan · Simpan semua" : "Practice · Save all"} ({allUnitIds.length})
        </button>
      )}
      <button type="button" ref={toggle} className="secondary-button" disabled={disabled}
        aria-label={ms ? "Pilihan Latihan lain" : "More Practice options"} aria-expanded={open}
        onClick={() => setOpen(!open)}>▾</button>
      {open && !primaryWrong && <button type="button" className="secondary-button" disabled
        onClick={() => void run([])}>
        {ms ? "Simpan semua salah" : "Save all wrong"} (0)
      </button>}
      {open && <button type="button" className="secondary-button" disabled={disabled || !groups.partial.length}
        onClick={() => void run(groups.partial.map(row => row.unitId))}>
        {ms ? "Simpan semua markah separa" : "Save all partial marks"} ({groups.partial.length})
      </button>}
      {open && primaryWrong && <button type="button" className="secondary-button" disabled={disabled || !allUnitIds.length}
        onClick={() => void run(allUnitIds)}>
        {ms ? "Simpan semua" : "Save all"} ({allUnitIds.length})
      </button>}
    </div>
    {currentSummary === "error" && <span className="field-note" role="alert">
      {ms ? "Latihan · Soalan gagal disimpan." : "Practice · Could not save questions."}
    </span>}
    {currentSummary && currentSummary !== "error" && <span className="field-note" role="status">
      {ms
        ? `Latihan · ${currentSummary.saved} disimpan · ${currentSummary.existing} sedia ada · ${currentSummary.failed} gagal`
        : `Practice · ${currentSummary.saved} saved · ${currentSummary.existing} already saved · ${currentSummary.failed} failed`}
    </span>}
  </>;
}

function GradingNavigator({ onFlagAnki, onSavePractice, runId, disabled, detectedInkUnitIds, units, rows, selectedUnitId, onSelectUnit }: {
  onFlagAnki?: FlagGrades;
  onSavePractice?: SavePracticeBatch;
  runId: string | null;
  disabled: boolean;
  detectedInkUnitIds?: ReadonlySet<string>;
  units: readonly GradableUnit[];
  rows: readonly GradeRow[];
  selectedUnitId: string | null;
  onSelectUnit?: (unitId: string) => void;
}) {
  const language = currentAppLanguage();
  const ms = language === "ms";
  const labels = APP_STRINGS[language]["overlay.mark"];
  const byUnit = new Map(rows.map(row => [row.unitId, row]));
  const groups: Record<"zero" | "partial", GradeRow[]> = { zero: [], partial: [] };
  const allUnitIds: string[] = [];
  const counts = { full: 0, partial: 0, zero: 0, answered: 0, drawn: 0 };
  const questions = units.filter(unit => !unit.structureReview).map(unit => {
    allUnitIds.push(unit.unitId);
    const row = byUnit.get(unit.unitId);
    const mark = row && savedMark(row, labels);
    const status = structuredGradingNeedsReview(unit) || mark?.kind === "unknownMax" ? "review"
      : mark?.kind ?? (row ? "answered" : !unit.choice && detectedInkUnitIds?.has(unit.unitId) ? "drawn" : "unanswered");
    if (row && (status === "zero" || status === "partial")) groups[status].push(row);
    if (status === "drawn") counts.drawn++;
    else if (row) counts[status === "review" || status === "unanswered" ? "answered" : status]++;
    const description = mark?.label ?? (status === "review" ? labels.review
      : status === "drawn" ? GRADING_STRINGS[language].drawnTooltip
      : row ? (ms ? "Dijawab" : "Answered") : (ms ? "Belum dijawab" : "Unanswered"));
    const id = unit.printedUnitId ?? unit.unitId;
    return <button key={unit.unitId} type="button" data-grade={status} title={description}
      aria-label={id + " · " + description} aria-current={unit.unitId === selectedUnitId ? "true" : undefined}
      onClick={() => onSelectUnit?.(unit.unitId)}>{id}</button>;
  });
  if (!questions.length) return null;
  const graded = counts.full + counts.partial + counts.zero;
  return <>
    <span className="field-note">{graded + counts.answered}/{questions.length} {ms ? "dijawab" : "answered"} · {counts.drawn > 0 && GRADING_STRINGS[language].drawnCount(counts.drawn) + " · "}{graded} {ms ? "dinilai" : "graded"}</span>
    <div className="grading-progress-bar" aria-hidden="true">
      {Object.entries(counts).map(([status, count]) => <span key={status} data-grade={status} style={{ width: count / questions.length * 100 + "%" }} />)}
    </div>
    {onFlagAnki && <AnkiGradeActions groups={groups} allUnitIds={allUnitIds} disabled={disabled} flag={onFlagAnki} />}
    {onSavePractice && <PracticeGradeActions groups={groups} allUnitIds={allUnitIds} disabled={disabled} runId={runId} save={onSavePractice} />}
    <div className="grading-question-grid">{questions}</div>
  </>;
}

export function GradingControls({ onFlagAnki, onSavePractice, onSelectUnit, grading, busy = false, units = [], selectedUnitId = null, runId = null,
  analysisPending, detectedInkUnitIds, preparingInk, onGradeAll, onCancelPrepare, prepareError }: {
  onSelectUnit?: (unitId: string) => void;
  onFlagAnki?: FlagGrades;
  onSavePractice?: SavePracticeBatch;
  analysisPending?: "notStarted" | "active";
  grading: GradingView;
  busy?: boolean;
  units?: readonly GradableUnit[];
  selectedUnitId?: string | null;
  runId?: string | null;
  detectedInkUnitIds?: ReadonlySet<string>;
  preparingInk?: { current: number; total: number } | null;
  onGradeAll?: () => void;
  onCancelPrepare?: () => void;
  prepareError?: string | null;
}) {
  const t = GRADING_STRINGS[currentAppLanguage()];
  const [confirmation, setConfirmation] = useState<{ row: GradeRow; runId: string | null } | null>(null);
  const blocked = (id: string) => units.some(unit => unit.unitId === id && structuredGradingNeedsReview(unit));
  const selected = grading.state?.rows.find(row => row.unitId === selectedUnitId && !blocked(row.unitId) && row.state === "committed" && row.grade);
  const confirmCurrent = !!confirmation && confirmation.runId === runId && !!selected && selected.unitId === confirmation.row.unitId &&
    selected.revision === confirmation.row.revision && selected.grade?.gradingInputDigest === confirmation.row.grade?.gradingInputDigest &&
    selected.grade?.committedAt === confirmation.row.grade?.committedAt;
  useEffect(() => { if (!confirmCurrent || !grading.enabled) setConfirmation(null); }, [confirmCurrent, grading.enabled]);
  if (!grading.enabled) return <p className="field-note">{analysisPending === "active" ? t.analysisActive : analysisPending === "notStarted" ? t.notStarted : t.blocked}</p>;
  const rows = grading.state?.rows ?? [];
  const displayId = (id: string) => units.find(unit => unit.unitId === id)?.printedUnitId ?? id;
  const marked = rows.filter(row => row.state === "committed" && row.grade !== null).length;
  const retryable = rows.filter(row => row.state === "failed" || row.state === "uncertain");
  const drawn = units.some(u => detectedInkUnitIds?.has(u.unitId) && !u.choice && !structuredGradingNeedsReview(u) &&
    !rows.some(row => row.unitId === u.unitId));
  const remaining = drawn || rows.some(row => !blocked(row.unitId) && row.code !== E.GRADE_UNCONFIRMED && (row.state !== "committed" || row.grade === null));
  const mcqs = new Set(units.filter(u => u.choice).map(u => u.unitId));
  const answers = rows.filter(r => mcqs.has(r.unitId));
  const scores = answers.flatMap(r => r.state === "committed" && r.grade?.choiceResult ? [r.grade] : []);
  const correct = scores.filter(g => g.choiceResult!.selected === g.choiceResult!.correct).length;
  const practiceScores = scores.filter(g => g.maximumSource === "practice");
  const unscored = scores.filter(g => g.finalMarks === null);
  const numeric = scores.flatMap(g => g.finalMarks !== null && g.maximumSource !== "practice" && g.effectiveMaximum != null
    ? [{ award: g.finalMarks, maximum: g.effectiveMaximum }] : []);
  const review = new Set(units.filter(u => u.choice && structuredGradingNeedsReview(u)).map(u => u.unitId));
  for (const row of answers) if (reviewCode(undefined, row)) review.add(row.unitId);
  const ms = currentAppLanguage() === "ms";
  const continued = grading.started || marked > 0 || retryable.length > 0;
  return <div className="grading-controls" aria-label={t.panel}>
    <div className="answer-actions">
      <strong>{t.panel}</strong>
      {preparingInk ? <span className="preparing-ink" role="status">{t.preparingInk(preparingInk.current, preparingInk.total)}</span> : grading.state && <span data-testid="grading-progress" role="status">{t.progress(marked, rows.length)}</span>}
      {preparingInk ? <button type="button" className="secondary-button" onClick={onCancelPrepare}>{t.stop}</button>
        : grading.clearing ? <button type="button" className="secondary-button" disabled>{t.clearing}</button>
        : grading.running ? <button type="button" className="secondary-button" onClick={() => void grading.stop()} disabled={grading.stopping}>{t.stop}</button>
        : <button type="button" className="primary-button" disabled={busy || !grading.state || !remaining}
          onClick={onGradeAll ?? (() => void grading.run())}>{continued ? t.resume : drawn ? HANDWRITING_STRINGS[currentAppLanguage()].grade : t.start}</button>}
    </div>
    {scores.length > 0 && <strong className="mcq-score" role="status">
      MCQ · {correct}/{mcqs.size} {ms ? "betul" : "correct"}
    </strong>}
    {mcqs.size > 0 && <label className="instant-mcq">
      <input type="checkbox" role="switch" checked={grading.instant} disabled={busy || grading.running}
        onChange={event => grading.setInstant(event.currentTarget.checked)} />
      {ms ? "Papar markah MCQ serta-merta" : "Show MCQ marks instantly"}
    </label>}
    {grading.state && mcqs.size > 0 && <p className="field-note" role="status">
      MCQ · {mcqs.size - answers.length} {ms ? "belum dijawab" : "unanswered"} · {review.size} {ms ? "perlu disemak" : "need review"}
      {unscored.length > 0 && <> · {unscored.filter(g => g.choiceResult!.selected === g.choiceResult!.correct).length} {ms ? "betul daripada" : "correct of"} {unscored.length} {ms ? "tanpa markah" : "unscored"}</>}
      {practiceScores.length > 0 && <> · {ms ? "Pemarkahan latihan" : "Practice score"} {practiceScores.reduce((sum, g) => sum + g.finalMarks!, 0)}/{practiceScores.length}</>}
      {numeric.length > 0 && <> · {numeric.reduce((sum, g) => sum + g.award, 0)}/{numeric.reduce((sum, g) => sum + g.maximum, 0)} {ms ? "markah dinilai" : "graded marks"}</>}
    </p>}
    {grading.state && <GradingNavigator onFlagAnki={onFlagAnki} onSavePractice={onSavePractice} runId={runId} disabled={busy || grading.running || !!preparingInk} detectedInkUnitIds={detectedInkUnitIds} units={units} rows={rows} selectedUnitId={selectedUnitId} onSelectUnit={onSelectUnit} />}
    {selected && <div className="grading-clear" data-testid="grade-clear-selected">
      <span><strong>{t.unit(displayId(selected.unitId))}</strong> · {savedScore(selected.grade!, currentAppLanguage())}</span>
      <button type="button" className="secondary-button" disabled={busy || grading.running} onClick={() => setConfirmation({ row: selected, runId })}>{t.clear}</button>
    </div>}
    {confirmCurrent && confirmation && createPortal(<div className="modal-backdrop"><div className="modal small-modal" role="alertdialog" aria-modal="true" aria-labelledby="grade-clear-title" aria-describedby="grade-clear-message" aria-label={t.clearTitle}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setConfirmation(null); }
        if (event.key === "Tab") {
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
          if (buttons.length && document.activeElement === buttons[event.shiftKey ? 0 : buttons.length - 1]) {
            event.preventDefault(); buttons[event.shiftKey ? buttons.length - 1 : 0]?.focus();
          }
        }
      }}>
      <div className="modal-header"><h2 id="grade-clear-title">{t.clearTitle}</h2></div>
      <p className="handwriting-replace-message" id="grade-clear-message">{t.clearMessage(displayId(confirmation.row.unitId))}</p>
      <div className="modal-actions"><button type="button" className="secondary-button" data-mobile-back autoFocus onClick={() => setConfirmation(null)}>{t.clearCancel}</button>
      <button type="button" className="danger-link" disabled={busy || grading.running} onClick={() => { const row = confirmation.row; setConfirmation(null); void grading.clear(row); }}>{t.clear}</button></div>
    </div></div>, document.body)}
    {grading.stopping && grading.running && <p className="field-note" role="status">{t.stopping}</p>}
    {!grading.state && !grading.error && <p className="field-note" role="status">{t.loading}</p>}
    {prepareError && <p className="field-note" role="alert">{prepareError}</p>}
    {grading.error && <p className="field-note" role="alert">{gradeFault(grading.error, t)}</p>}
    {!grading.state && grading.error && !grading.running && <button type="button" className="secondary-button"
      onClick={grading.refresh}>{t.refresh}</button>}
    {grading.state && rows.length === 0 && !drawn && !preparingInk && <p className="field-note">{t.noAnswers}</p>}
    {!drawn && !preparingInk && rows.length > 0 && marked === rows.length && <p className="field-note">{t.complete}</p>}
    {rows.filter(row => row.state === "failed" || row.state === "uncertain" || row.state === "ungraded" && row.code).map(row => {
      const marks = units.find(unit => unit.unitId === row.unitId)?.marks;
      const needsReview = reviewCode(undefined, row);
      return (
      <div key={row.unitId} className="grading-failure" data-testid="grade-failure" data-unit-id={row.unitId}>
        <span><strong>{t.unit(displayId(row.unitId))}</strong> · {needsReview ? t.needsReview : t.ungraded}</span>
        {marks && <span>{allocationLine(marks, currentAppLanguage())}</span>}
        {row.code && <span>{gradeFault(row.code, t)}</span>}
        {needsReview === E.GRADE_REVIEW && row.reviewReason && <p className="grade-review-reason">{row.reviewReason}</p>}
        {row.state === "uncertain" ? <span>{t.uncertain}</span> : row.state === "failed" && !needsReview ? <span>{t.failed}</span> : null}
        {(row.state === "failed" || row.state === "uncertain") && !needsReview && !blocked(row.unitId) && <button type="button" className="secondary-button"
          disabled={busy || grading.running} onClick={() => void grading.run(row.unitId)}>{t.retry}</button>}
      </div>); })}
  </div>;
}

/** Feedback derives exclusively from the saved revision, never from the draft or its text. */
export function GradeReview({ row, revision, language }: { row: GradeRow | undefined; revision: number; language: AppLanguage }) {
  const t = GRADING_STRINGS[language];
  const review = row?.revision === revision ? reviewCode(undefined, row) : null;
  if (review) return <div className="grade-review" data-testid="grade-review"><strong>{t.needsReview}</strong><p>{gradeFault(review, t)}</p>{review === E.GRADE_REVIEW && row?.reviewReason && <p className="grade-review-reason">{row.reviewReason}</p>}</div>;
  const grade = row?.revision === revision && row.state === "committed" ? row.grade : null;
  if (!grade) return null;
  return <div className="grade-review" data-testid="grade-review">
    <p className="answer-grade"><strong>{t.score}: </strong><strong data-testid="grade-score">
      {savedScore(grade, language)}
    </strong></p>
    {grade.items.length > 0 && <GradeItems items={grade.items} language={language} />}
  </div>;
}

export function GradeItems({ items, language }: { items: import("@shared/analysis.js").MarkItem[]; language: AppLanguage }) {
  return <section aria-label={GRADING_STRINGS[language].markBreakdown}>
    <ul className="grade-items">{items.map(item => <li key={item.id}>
      <strong>{item.id}{item.scope !== null ? ` · ${item.scope}` : ""} · {item.awardedMarks}/{item.availableMarks}</strong>
      <p>{item.reason}</p>
    </li>)}</ul>
  </section>;
}

type InkAttempt = { inkRevision: number | null; expectedRevision: number; grade: boolean; phase: "confirm" | "exporting" | "saving" | "grading" };
export type SavedAnswerView = { revision: number; text: string; inputBasis?: "handwriting" | "choice"; choiceRevision?: string; imageBase64?: string };

/** A pending change or a stale revision must never borrow the previous mark. */
export function savedTextGrade(rows: GradeRow[] | undefined, unit: GradableUnit, saved: SavedAnswerView | null) {
  if (unit.choice || unit.structureReview || !saved?.text.trim() || saved.inputBasis === "handwriting" || saved.inputBasis === "choice") return;
  return rows?.find(row => row.unitId === unit.unitId && row.state === "committed" && row.revision === saved.revision)?.grade;
}

export function savedChoiceGrade(rows: GradeRow[] | undefined, unit: GradableUnit, saved: SavedAnswerView | null, pending: boolean) {
  if (pending || saved?.inputBasis !== "choice" || saved.choiceRevision !== choiceAnswerRevision(unit)) return;
  const grade = rows?.find(r => r.unitId === unit.unitId && r.state === "committed" && r.revision === saved.revision)?.grade;
  if (grade?.choiceResult?.selected !== saved.text) return;
  return grade;
}

export function choiceFeedback(grade: ReturnType<typeof savedChoiceGrade>) {
  const result = grade?.choiceResult;
  return result && (result.selected === result.correct ? "correct" : "incorrect");
}

/** A retained answer is readable while its source identity or scheme is under review.
 * Do not mount capture, draft admission, grading, or shortcut handlers for this surface. */
export function ReadOnlyAnswerPanel({ address, unit, close, onSavedChange }: { address: AnswerAddress; unit: GradableUnit; close(): void; onSavedChange?: (address: AnswerAddress, saved: SavedAnswerView | null) => void }) {
  const t = VOICE_STRINGS[currentAppLanguage()];
  const ms = currentAppLanguage() === "ms";
  const [snapshot, setSnapshot] = useState<{ address: AnswerAddress; saved: SavedAnswerView | null; error: string | null } | null>(null);
  const current = snapshot?.address === address ? snapshot : null;
  const saved = current?.saved ?? null;
  useEffect(() => {
    let active = true;
    void window.harness["answer:get"](address).then(result => {
      if (!active) return;
      const answer = result.ok ? result.value.answer : null;
      setSnapshot({ address, saved: answer ? { revision: answer.revision, text: answer.finalText, inputBasis: answer.inputBasis, choiceRevision: answer.choiceRevision, imageBase64: answer.handwritingImage?.pngBase64 } : null, error: result.ok ? null : result.error.message });
    }).catch(() => { if (active) setSnapshot({ address, saved: null, error: ms ? "Jawapan tidak dapat dibaca." : "Could not read the saved answer." }); });
    return () => { active = false; };
  }, [address, ms]);
  useLayoutEffect(() => { onSavedChange?.(address, saved); return () => onSavedChange?.(address, null); }, [address, saved, onSavedChange]);
  return <section className="answer-panel answer-island-panel" aria-label={`${t.panel} — ${t.unit(unit.printedUnitId ?? address.unitId)}`}>
    <p className="field-note" role="status">{unit.structureReview === "manual_scheme_required"
      ? (ms ? "Pautkan skema pemarkahan melalui pembetulan skema sebelum menjawab atau memberi markah." : "Link the marking scheme using scheme repair before answering or grading.")
      : (ms ? "Identiti soalan perlu disemak. Jawapan tersimpan dikekalkan dan hanya boleh dibaca." : "Question identity needs review. The saved answer is retained and read-only.")}</p>
    {!current ? <p role="status">{t.loading}</p> : current.error ? <p role="alert">{current.error}</p> : saved?.imageBase64 ? <div className="handwriting-review"><strong>{t.saved}</strong><img src={`data:image/png;base64,${saved.imageBase64}`} alt={HANDWRITING_STRINGS[currentAppLanguage()].inkPreview} /></div> : saved ? <label className="answer-editor"><span>{t.saved}</span><textarea rows={3} readOnly value={saved.text} /></label> : <p className="field-note">{ms ? "Tiada jawapan tersimpan." : "No saved answer."}</p>}
    <button type="button" className="secondary-button" onClick={close}>{t.close}</button>
  </section>;
}

export function inkPreviewUrl(bytes: ArrayBuffer): string {
  return "data:image/png;base64," + encodeBase64(new Uint8Array(bytes));
}

export function AnswerPanel({ address, unit, hasFormatter, visionBlocksNormalize, policyKey, policyLanguage, close, ref, grading, handwriting, drafts, onBusyChange, onSavedChange, onAdvance, onNavigateSaveFailed, onReloadChoice, sessionVoice, voiceFresh = false, onVoiceFreshChange }: {
  address: AnswerAddress; unit: GradableUnit; hasFormatter: boolean; visionBlocksNormalize: boolean;
  policyKey: string; policyLanguage: string | null; close(): void; ref?: Ref<PanelHandle>; grading: GradingView; onBusyChange?: (busy: boolean) => void;
  handwriting?: HandwritingController;
  drafts?: AnswerDrafts;
  onSavedChange?: (address: AnswerAddress, saved: SavedAnswerView | null) => void;
  onAdvance?: () => void;
  onNavigateSaveFailed?: (after: () => void) => void;
  onReloadChoice?: () => Promise<void | readonly GradableUnit[]>;
  sessionVoice?: SessionVoiceController;
  voiceFresh?: boolean;
  onVoiceFreshChange?: (unitId: string, fresh: boolean) => void;
}) {
  const t = VOICE_STRINGS[currentAppLanguage()];
  const { shortcut, debugMode, drawingShortcuts, questionShortcuts } = useContext(AnswerPreferencesContext);
  const gradeBlocked = structuredGradingNeedsReview(unit);
  const shortcutLabel = labelHoldShortcut(shortcut, t.shortcutKeys);
  const api = window.harness;
  const voice = useSyncExternalStore(
    useCallback(listener => sessionVoice?.subscribe(listener) ?? (() => {}), [sessionVoice]),
    useCallback(() => sessionVoice?.getSnapshot() ?? null, [sessionVoice]),
    useCallback(() => sessionVoice?.getServerSnapshot() ?? null, [sessionVoice]),
  );
  const active = voice?.active?.unitId === address.unitId ? voice.active : null;
  const capture = { phase: active ? voice?.sessionState === "connecting" ? "connecting" as const : "recording" as const : "idle" as const,
    final: active?.final ?? "", interim: active?.interim ?? "", waveform: active?.waveform, captureId: active?.utteranceId };
  const pipeline = voice?.pipelines.get(address.unitId);
  const pipelineBusy = pipeline?.state === "queued" || pipeline?.state === "formatting" || pipeline?.state === "saving";
  const [saved, setSaved] = useState<SavedAnswerView | null>(null);
  const h = HANDWRITING_STRINGS[currentAppLanguage()];
  const inkAttempt = useRef<InkAttempt | null>(null);
  const [inkPhase, setInkPhase] = useState<InkAttempt["phase"] | null>(null);
  const [inkError, setInkError] = useState<string | null>(null);
  const cancelReading = useCallback(() => {
    const attempt = inkAttempt.current;
    if (!attempt || (attempt.phase !== "confirm" && attempt.phase !== "exporting")) return;
    inkAttempt.current = null;
    setInkPhase(null);
  }, []);
  const inkRevision = handwriting?.submissionRevision(address.unitId);
  useLayoutEffect(() => {
    const attempt = inkAttempt.current;
    if (attempt && attempt.inkRevision !== null && attempt.inkRevision !== inkRevision) cancelReading();
  }, [inkRevision, cancelReading]);
  useLayoutEffect(() => () => {
    inkAttempt.current = null;
  }, [address]);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const advanceRef = useRef(onAdvance);
  useLayoutEffect(() => { advanceRef.current = onAdvance; }, [onAdvance]);
  const [loaded, setLoaded] = useState(false);
  const [answerReadFailed, setAnswerReadFailed] = useState(false);
  const readRevision = useRef(0);
  const currentAddress = useRef(address);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(!drafts);
  const [draftReadFailed, setDraftReadFailed] = useState(false);
  const setDraft = useCallback((update: Draft | null | ((previous: Draft | null) => Draft | null)) => {
    const next = typeof update === "function" ? update(draftRef.current) : update;
    draftRef.current = next;
    setDraftState(next);
    drafts?.setText(address, next?.text ?? "", next?.spoken ? next.address?.draftId : undefined);
  }, [drafts, address]);
  const hydrateDraft = useCallback(() => {
    if (!drafts) return;
    setDraftReadFailed(false);
    const apply = (value: ReturnType<AnswerDrafts["peek"]>) => {
      if (!live.current) return;
      if (!value) { setDraftReadFailed(true); return; }
      const restored: Draft | null = value.text || value.voice ? { address: value.voice ? { ...address, draftId: value.voice.draftId } : null,
        text: value.text, formatId: null, proceeded: false, policyChanged: false, spoken: !!value.voice } : null;
      draftRef.current = restored;
      setDraftState(restored);
      setDraftLoaded(true);
    };
    const cached = drafts.peek(address);
    if (cached) apply(cached);
    else void drafts.load(address).then(apply);
  }, [drafts, address]);
  const [operation, setOperation] = useState<"review" | "normalize" | "send" | "reset" | null>(null);
  const [switchBlocked, setSwitchBlocked] = useState(false);
  const [retry, setRetry] = useState<Retry | undefined>();
  const [discard, setDiscard] = useState<{ after: () => void } | null>(null);
  useLayoutEffect(() => {
    if (discard) return bindDiscardEscape(() => setDiscard(null));
  }, [discard]);
  const live = useRef(false);
  const lock = useRef(false);
  const pendingNavRef = useRef<{ after: () => void; settled: Promise<boolean>; settle: (accepted: boolean) => void } | null>(null);
  const [navigationPending, setNavigationPending] = useState(false);
  const capturePhase = useRef<typeof capture.phase>("idle");
  capturePhase.current = capture.phase;
  const holdButton = useRef<HTMLButtonElement>(null);
  const lastPolicyKey = useRef(policyKey);
  const publishActions = useContext(AnswerActionsContext);

  const load = useCallback(() => {
    const revision = ++readRevision.current;
    setAnswerReadFailed(false);
    const current = () => live.current && revision === readRevision.current;
    const failed = () => {
      if (!current()) return;
      setLoaded(false);
      setAnswerReadFailed(true);
    };
    void api["answer:get"](address).then(result => {
      if (!current()) return;
      if (!result.ok) return failed();
      const answer = result.value.answer;
      setSaved(previous => previous && previous.revision > (answer?.revision ?? 0) ? previous :
        answer ? { revision: answer.revision, text: answer.finalText, inputBasis: answer.inputBasis, choiceRevision: answer.choiceRevision, imageBase64: answer.handwritingImage?.pngBase64 } : null);
      setLoaded(true);
    }, failed);
  }, [api, address]);

  const review = useCallback(async (d: Draft, force = false): Promise<ReviewedDraft | null> => {
    if (d.address && d.review?.text === d.text && !force) return { ...d, address: d.address, review: d.review };
    const requestedPolicy = lastPolicyKey.current;
    let draftId = d.address?.draftId ?? null;
    let result = await api["answer:review"]({ ...address, draftId, text: d.text });
    if (!live.current) return null;
    if (!result.ok && result.error.code === E.ANSWER_STALE && d.spoken && drafts) {
      const refreshed = await drafts.reload(address);
      if (!live.current || !refreshed?.voice) return null;
      draftId = refreshed.voice.draftId;
      result = await api["answer:review"]({ ...address, draftId, text: d.text });
      if (!live.current) return null;
    }
    if (!result.ok) return null;
    const next = result.value;
    const old = d.review?.value.assessment;
    const changed = !!old && (old.policyDigest !== next.policyDigest || old.language !== next.assessment.language);
    const updated = { ...d, spoken: next.assessment.basis === "spoken_final", formatId: next.formatId, address: { ...address, draftId: next.draftId }, review: { text: d.text, value: next },
      policyChanged: next.assessment.basis === "spoken_final" && (changed || force), proceeded: changed || force ? false : d.proceeded };
    if (requestedPolicy !== lastPolicyKey.current) {
      setDraft({ ...updated, review: undefined, formatId: null, proceeded: false, policyChanged: true });
      return null;
    }
    setDraft(updated);
    return updated;
  }, [address, api, drafts, setDraft]);

  useLayoutEffect(() => {
    live.current = true;
    if (!sameAnswer(currentAddress.current, address)) {
      currentAddress.current = address;
      readRevision.current++;
      setSaved(null);
      setLoaded(false);
    }
    setNavigationPending(false);
    return () => {
      live.current = false;
      pendingNavRef.current?.settle(false);
      pendingNavRef.current = null;
    };
  }, [address]);
  useEffect(load, [load]);
  useEffect(() => {
    if (pipeline?.state !== "saved" || pipeline.revision === undefined || pipeline.finalText === undefined) return;
    const { revision, finalText } = pipeline;
    setSaved(previous => previous && previous.revision >= revision ? previous : { revision, text: finalText });
  }, [pipeline]);
  useLayoutEffect(hydrateDraft, [hydrateDraft]);
  useLayoutEffect(() => {
    if (!drafts) return;
    return drafts.subscribeSync((unitId, value, kind) => {
      if (!live.current || unitId !== address.unitId) return;
      if (kind === "hydrated" || kind === "voice_refreshed") {
        const current = draftRef.current;
        if (current && current.text === value.text && current.address?.draftId === value.voice?.draftId) return;
        const updated: Draft | null = value.text || value.voice ? {
          text: value.text,
          address: value.voice ? { ...address, draftId: value.voice.draftId } : null,
          spoken: !!value.voice,
          proceeded: false,
          policyChanged: false,
          formatId: null,
        } : null;
        draftRef.current = updated;
        setDraftState(updated);
        setDraftLoaded(true);
      }
    });
  }, [drafts, address]);
  useEffect(() => {
    if (!operation && inkPhase !== "saving") setSwitchBlocked(false);
  }, [operation, inkPhase]);
  useLayoutEffect(() => { onSavedChange?.(address, saved); }, [address, saved, onSavedChange]);
  useLayoutEffect(() => () => onSavedChange?.(address, null), [address, onSavedChange]);
  const revealMic = useCallback(() => {
    if (isMobile()) document.querySelector<HTMLButtonElement>(".audio-orb-button")?.focus({ preventScroll: true });
    else holdButton.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (lastPolicyKey.current === policyKey) return;
    lastPolicyKey.current = policyKey;
    setRetry(undefined);
    setDraft(current => current ? resetDraftOverride(current, { review: undefined, formatId: null,
      policyChanged: current.policyChanged || current.review?.value.assessment.basis === "spoken_final" }) : null);
  }, [policyKey, setDraft]);

  const hasText = !!draft?.text.trim();
  const hasSavedText = !!saved?.text.trim() && saved.inputBasis !== "handwriting";
  const savedText = saved && hasSavedText && saved.inputBasis !== "choice" && !voiceFresh && draftLoaded ? saved.text : "";
  const editorText = draft?.text ?? savedText;
  const textGrade = savedTextGrade(grading.state?.rows, unit, saved);
  const textGradeRef = useRef(textGrade);
  useLayoutEffect(() => { textGradeRef.current = textGrade; }, [textGrade]);
  const answerReady = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (loaded || answerReadFailed) {
      answerReady.current?.();
      answerReady.current = null;
    }
  }, [loaded, answerReadFailed]);
  useLayoutEffect(() => () => answerReady.current?.(), []);
  const appendBase = hasText ? draft!.text : hasSavedText ? saved!.text : "";
  const requestDiscard = useCallback((after: () => void) => {
    if (lock.current || discard || pendingNavRef.current || inkAttempt.current?.phase === "saving") return;
    cancelReading();
    if (!hasText) after();
    else setDiscard({ after });
  }, [hasText, discard, cancelReading]);
  const requestNavigate = useCallback((after: () => void, options?: { drawSwitch?: boolean }) => {
    // A busy composer skips the switch. Paper drawing proceeds independently.
    if (options?.drawSwitch) {
      if (sessionVoice?.isStreaming || capturePhase.current !== "idle" || lock.current || discard ||
          pendingNavRef.current || inkAttempt.current?.phase === "saving" || drafts?.hasErrorFor(address)) return;
      cancelReading();
      handwriting?.finishGesture();
      if (drafts?.hasPendingFor(address)) void drafts.flush(address);
      after();
      return;
    }
    if (!drafts) { requestDiscard(after); return; }
    if (pendingNavRef.current) {
      pendingNavRef.current.after = after;
      return;
    }
    if (discard) return;
    if (lock.current || inkAttempt.current?.phase === "saving") {
      setSwitchBlocked(true);
      return;
    }
    setSwitchBlocked(false);
    cancelReading();
    handwriting?.finishGesture();
    if (!drafts.hasPendingFor(address) && !drafts.hasErrorFor(address)) {
      after();
      return;
    }
    // Session voice is handled by the paper; await only this unit's draft save.
    let settle!: (accepted: boolean) => void;
    const settled = new Promise<boolean>(resolve => { settle = resolve; });
    const pending = { after, settled, settle };
    pendingNavRef.current = pending;
    setNavigationPending(true);
    void (async () => {
      let saved = false;
      try { saved = await drafts.flush(address); }
      catch { /* failed save follows the same departure confirmation */ }
      if (!live.current || pendingNavRef.current !== pending) return;
      const target = pending.after;
      pendingNavRef.current = null;
      try {
        // A held shortcut preparing this draft may be awaiting the same write.
        // Commit selection (or the failure dialog) before releasing that hold.
        flushSync(() => {
          setNavigationPending(false);
          if (saved) target();
          else onNavigateSaveFailed?.(() => {
            if (live.current && !pendingNavRef.current) target();
          });
        });
      } finally { pending.settle(saved); }
    })();
  }, [drafts, address, handwriting, discard, cancelReading, requestDiscard, sessionVoice, onNavigateSaveFailed]);
  const orbReady = () => !textGrade && loaded && draftLoaded && !lock.current && !inkAttempt.current && !discard && !pendingNavRef.current;
  const orbResetAllowed = () => canResetOrb(orbReady(), saved?.inputBasis, !drafts || !!drafts.hasPendingFor(address) || !!drafts.hasErrorFor(address));
  const resetOrb = async (): Promise<OrbUndo | null> => {
    if (!drafts || !sessionVoice || !orbResetAllowed() ||
        sessionVoice.getSnapshot().active?.unitId !== address.unitId) {
      await sessionVoice?.stopStreaming("commit", "release");
      return null;
    }
    lock.current = true;
    setOperation("reset");
    try {
      await sessionVoice.stopStreaming("cancel", "release");
      setRetry(undefined);
      sessionVoice.clearPipeline(address.unitId);
      return await resetOrbDraft({
        drafts, address, previousFresh: voiceFresh,
        setFresh: fresh => onVoiceFreshChange?.(address.unitId, fresh),
        clearEditor: () => {
          draftRef.current = null;
          if (live.current) setDraftState(null);
        },
        canUndo: () => !sessionVoice.isStreaming,
        save: req => api["answer:draftSave"](req),
      });
    } finally { lock.current = false; if (live.current) setOperation(null); }
  };
  const pendingChoice = drafts?.pendingChoice(address);
  const letter = pendingChoice ? pendingChoice.latest : saved?.inputBasis === "choice" ? saved.text : "";
  const choices = unit.choice ? availableChoices(unit.choice) : [];
  const gradingRunning = useRef(grading.running);
  useLayoutEffect(() => { gradingRunning.current = grading.running; }, [grading.running]);
  const priorWritten = !!saved && saved.inputBasis !== "choice";
  const canSaveChoice = () => !!unit.choice && !!unit.structureRevision && !!drafts && orbReady() &&
    !pendingChoice?.error;
  const canChoose = () => canSaveChoice() && !priorWritten;
  const choose = (choice: Choice | null) => {
    if (!canSaveChoice() || !drafts || !unit.structureRevision || (choice !== null && (priorWritten || !choices.includes(choice))) ||
        (!priorWritten && (letter || null) === choice && (!saved || pendingChoice || saved.choiceRevision === choiceAnswerRevision(unit)))) return false;
    const visit = readRevision.current;
    const chosenWhileGrading = grading.running;
    return drafts.choose(address, unit.structureRevision, saved?.revision ?? 0, choice, async (text, revision) => {
      if (live.current && visit === readRevision.current && sameAnswer(currentAddress.current, address))
        setSaved({ text, revision, inputBasis: "choice", choiceRevision: choiceAnswerRevision(unit) });
      if ((drafts.pendingChoice(address)?.latest ?? "") !== text) return;
      if (text && grading.instant && !chosenWhileGrading && !gradingRunning.current && !structuredGradingNeedsReview(unit)) {
        await grading.markChoice(address.unitId, revision);
      }
      else grading.refresh();
    });
  };
  const reserved = (key: string) => voiceUsesDrawingKey(shortcut, key) ||
    Object.values(drawingShortcuts).includes(key) || Object.values(questionShortcuts).includes(key);
  const choiceHost = useRef<HTMLElement>(null);
  const chooseInline = (choice: Choice) => {
    if (!choose(choice)) return false;
    feedback(`choice${choice}`, "tick");
    return true;
  };
  const choiceKeys = useRef({ choose: chooseInline, reserved });
  useLayoutEffect(() => { choiceKeys.current = { choose: chooseInline, reserved }; }, [chooseInline, reserved]);
  const enableChoiceKeys = !!unit.choice && !isMobile();
  useEffect(() => {
    if (!enableChoiceKeys) return;
    const keydown = (event: KeyboardEvent) => {
      const host = choiceHost.current;
      if (!event.isTrusted || !document.hasFocus() || !host || event.repeat || event.isComposing || event.ctrlKey || event.metaKey ||
          event.altKey || event.shiftKey || drawingShortcutBlocked(event, host) || choiceKeys.current.reserved(event.key) ||
          !/^[1-5]$/.test(event.key) || !host.getClientRects().length ||
          document.querySelector('[role="menu"], .paper-session-options, .mobile-pdf-menu, .scheme-repair, .model-picker-menu')) return;
      if (choiceKeys.current.choose(CHOICES[Number(event.key) - 1]!)) event.preventDefault();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [enableChoiceKeys]);
  const editText = (text: string) => {
    setRetry(undefined);
    const draft = draftRef.current;
    if (!text && !draft?.address && !savedText) setDraft(null);
    else setDraft(draft ? resetDraftOverride(draft, { text }) :
      { address: null, text, formatId: null, proceeded: false, policyChanged: false });
    if (text.trim()) onVoiceFreshChange?.(address.unitId, false);
    sessionVoice?.clearPipeline(address.unitId);
    // An edit during an open voice session may race a still-draining utterance.
    // Cancel the pending automatic submission without waiting for the debounce.
    if (pipelineBusy || voice?.sessionState === "warm") void drafts?.flush(address);
  };
  useImperativeHandle(ref, () => ({
    reloadSaved: load,
    insertDraftText: (text, mode) => insertDraft(text, {
      choice: !!unit.choice, review: !!unit.structureReview,
      voice: !!sessionVoice?.isStreaming || capturePhase.current !== "idle" || pipelineBusy,
      ready: !textGrade && live.current && loaded && draftLoaded && !draftReadFailed && !answerReadFailed && !drafts?.hasErrorFor(address) &&
        !lock.current && !pendingNavRef.current && !discard && !inkAttempt.current && !operation,
      current: draftRef.current?.text ?? savedText,
      selection: mode === "insert" ? editorRef.current : null,
    }, editText),
    requestDiscard, requestNavigate, cancelReading,
    whenNavigationSettled: () => pendingNavRef.current?.settled,
    whenAnswerLoaded: () => loaded || answerReadFailed ? undefined : new Promise<void>(resolve => {
      answerReady.current?.();
      answerReady.current = resolve;
    }),
    savingInk: () => inkAttempt.current?.phase === "saving",
    draftWorkPending: () => capturePhase.current !== "idle" || lock.current || !!discard || !!pendingNavRef.current ||
      (!!inkAttempt.current && inkAttempt.current.phase !== "grading"),
    hasDraftText: () => !!draftRef.current?.text.trim(),
    canStartOrb: orbReady,
    canResetOrb: orbResetAllowed,
    resetOrb,
  }));
  const startToggle = async () => {
    if (!sessionVoice || (!active && textGradeRef.current) || !loaded || !draftLoaded || lock.current || inkAttempt.current || discard || pendingNavRef.current) return;
    if (active) {
      await sessionVoice.stopStreaming("commit", "release");
      return;
    }
    if (drafts && !await drafts.flush(address)) return;
    if (!live.current || textGradeRef.current || lock.current || pendingNavRef.current || sessionVoice.isStreaming) return;
    setRetry(undefined);
    await sessionVoice.startStreaming(address, "toggle", voiceFresh);
  };
  const clearText = async () => {
    if (!drafts || lock.current || inkAttempt.current || discard || pendingNavRef.current) return;
    lock.current = true;
    setOperation("reset");
    try {
      if (active) await sessionVoice?.stopStreaming("cancel", "release");
      setRetry(undefined);
      sessionVoice?.clearPipeline(address.unitId);
      draftRef.current = null;
      setDraftState(null);
      if (await drafts.clearText(address)) onVoiceFreshChange?.(address.unitId, true);
    } finally { lock.current = false; if (live.current) setOperation(null); }
  };

  // Re-review edited text only at an explicit action boundary. Main caches the spoken assessment
  // and compares a fresh schema policy before Normalize or Send. A changed assessment needs a new click.
  const run = async (kind: "normalize" | "send", previous?: { draft: ReviewedDraft; requestId?: string; send?: SendAnswer }, override?: Draft): Promise<Draft | undefined> => {
    const candidate = previous?.draft ?? override ?? draftRef.current;
    if (!loaded || !draftLoaded || discard || pendingNavRef.current || !candidate?.text.trim() || lock.current || inkAttempt.current || capture.phase !== "idle" ||
        kind === "normalize" && (!hasFormatter || visionBlocksNormalize || !policyLanguage)) return;
    lock.current = true;
    setOperation(kind);
    setRetry(undefined);
    const requestedPolicy = lastPolicyKey.current;
    try {
      const d = await review(candidate, candidate.policyChanged && !candidate.review);
      if (!d || requestedPolicy !== lastPolicyKey.current) return;
      const previousPolicy = candidate.review?.value.assessment;
      const currentPolicy = d.review.value.assessment;
      if (currentPolicy.basis === "spoken_final" && (candidate.policyChanged && !previousPolicy ||
          previousPolicy && (previousPolicy.policyDigest !== currentPolicy.policyDigest || previousPolicy.language !== currentPolicy.language))) return;
      if (kind === "normalize") {
        if (!currentPolicy.language) return;
        const requestId = previous?.requestId ?? crypto.randomUUID();
        const result = await api["answer:normalize"]({ ...d.address, text: d.text, reviewId: d.review.value.reviewId, requestId });
        if (!live.current || requestedPolicy !== lastPolicyKey.current) return;
        if (result.ok) {
          const normalized = resetDraftOverride(d, { text: result.value.normalizedText, formatId: result.value.formatId, policyChanged: false });
          setDraft(normalized);
          sessionVoice?.clearPipeline(address.unitId);
          return normalized;
        } else if (result.error.code === E.ANSWER_REVIEW || result.error.code === E.ANSWER_SCHEMA) await review(d, true);
        else if (result.error.code === E.ANSWER_FORMAT) setRetry({ operation: "answer:normalize", id: requestId, run: () => void run("normalize", { draft: d, requestId }) });
        return;
      }
      if (!canSendDraft(d)) return;
      handwriting?.finishGesture();
      if (drafts && !await drafts.flush(address)) return;
      const submittedDraftRevision = drafts?.peek(address)?.revision;
      const send = previous?.send ?? { ...d.address, expectedRevision: saved?.revision ?? 0,
        submissionId: crypto.randomUUID(), reviewId: d.review.value.reviewId, finalText: d.text,
        formatId: d.formatId, proceedWrong: d.proceeded, ...(submittedDraftRevision !== undefined ? { submittedDraftRevision } : {}) };
      const result = await api["answer:send"](send);
      if (!live.current) return;
      if (result.ok) {
        feedback("submit", "tick");
        setSaved({ revision: result.value.revision, text: send.finalText });
        sessionVoice?.clearPipeline(address.unitId);
        onVoiceFreshChange?.(address.unitId, false);
        if (!drafts) setDraft(null);
        else if (send.submittedDraftRevision !== undefined && result.value.draftRevision !== undefined &&
            drafts.submitted(address, send.submittedDraftRevision, result.value.draftRevision, "text")) {
          draftRef.current = null; setDraftState(null);
        }
        grading.refresh();
        return d;
      }
      else if (result.error.code === E.ANSWER_REVIEW || result.error.code === E.ANSWER_SCHEMA) await review(d, true);
      else if (result.error.code === E.ANSWER_CONFLICT) { load(); grading.refresh(); }
      else if (result.error.code === E.ANSWER_WRITE) setRetry({ operation: "answer:send", id: send.submissionId, run: () => void run("send", { draft: d, send }) });
    } finally { lock.current = false; if (live.current) setOperation(null); }
  };

  useLayoutEffect(() => {
    if (!handwriting) return;
    return handwriting.registerEditAdmission(unitId => !textGradeRef.current && !unit.choice && unitId === address.unitId && loaded && draftLoaded && !lock.current && !discard && !pendingNavRef.current &&
      capturePhase.current === "idle" && !inkAttempt.current);
  }, [handwriting, address, loaded, draftLoaded, discard, unit.choice, textGrade]);
  const inkCurrent = (attempt: InkAttempt) => live.current && inkAttempt.current === attempt &&
    (attempt.inkRevision === null || handwriting?.submissionRevision(address.unitId) === attempt.inkRevision);
  const finishInk = (attempt: InkAttempt) => {
    if (inkAttempt.current !== attempt) return;
    inkAttempt.current = null; setInkPhase(null);
  };
  const saveInk = async (attempt: InkAttempt, pngBytes: ArrayBuffer) => {
    if (!inkCurrent(attempt)) return;
    attempt.phase = "saving"; setInkPhase("saving");
    try {
      if (drafts && !await drafts.flush(address)) return;
      if (!inkCurrent(attempt)) return;
      const sheetRevision = handwriting?.revision(address.unitId);
      const submittedDraftRevision = handwriting?.draftStrokes(address.unitId).length ? drafts?.peek(address)?.revision : undefined;
      const result = await api["handwriting:save"]({ ...address, submissionId: crypto.randomUUID(), expectedRevision: attempt.expectedRevision, pngBytes,
        ...(submittedDraftRevision !== undefined ? { submittedDraftRevision } : {}) });
      if (!live.current || inkAttempt.current !== attempt) return;
      if (!result.ok) {
        setInkError(result.error.message); if (result.error.code === E.ANSWER_CONFLICT) { load(); grading.refresh(); }
        return;
      }
      feedback("submit", "tick");
      setSaved({ revision: result.value.revision, text: "", inputBasis: "handwriting", imageBase64: inkPreviewUrl(pngBytes).slice("data:image/png;base64,".length) });
      sessionVoice?.clearPipeline(address.unitId);
      if (attempt.inkRevision !== null && (!drafts || submittedDraftRevision !== undefined && result.value.draftRevision !== undefined &&
          drafts.submitted(address, submittedDraftRevision, result.value.draftRevision, "ink"))) handwriting?.clear(address.unitId, sheetRevision);
      grading.refresh();
      if (attempt.grade) {
        attempt.phase = "grading"; setInkPhase("grading");
        const code = await grading.runUnit(address.unitId, result.value.revision);
        if (live.current && inkAttempt.current === attempt && code) setInkError(`${h.savedNotGraded}: ${gradeFault(code, GRADING_STRINGS[currentAppLanguage()])}`);
      }
    } catch { if (live.current && inkAttempt.current === attempt) setInkError(attempt.phase === "grading" ? h.savedNotGraded : h.failed); }
    finally { finishInk(attempt); }
  };
  const submitInk = async (attempt: InkAttempt) => {
    if (!handwriting || !inkCurrent(attempt) || (saved?.revision ?? 0) !== attempt.expectedRevision || (attempt.grade && (gradeBlocked || !grading.enabled || grading.running))) { finishInk(attempt); return; }
    attempt.phase = "exporting"; setInkPhase("exporting");
    try {
      const pngBytes = await handwriting.exportPng(address.unitId);
      if (!inkCurrent(attempt)) { finishInk(attempt); return; }
      await saveInk(attempt, pngBytes);
    } catch { if (inkCurrent(attempt)) setInkError(h.failed); finishInk(attempt); }
  };
  const readInk = (grade: boolean) => {
    if (!handwriting?.hasInk(address.unitId) || !loaded || !draftLoaded || lock.current || inkAttempt.current || discard || pendingNavRef.current || capture.phase !== "idle" || (grade && (gradeBlocked || !grading.enabled || grading.running))) return;
    const needsConsent = !!saved;
    const attempt: InkAttempt = { inkRevision: handwriting.submissionRevision(address.unitId), expectedRevision: saved?.revision ?? 0, grade, phase: needsConsent ? "confirm" : "exporting" };
    inkAttempt.current = attempt; setInkError(null);
    if (needsConsent) setInkPhase("confirm");
    else void submitInk(attempt);
  };
  const regradeInk = async () => {
    if (!saved?.imageBase64 || inkAttempt.current || gradeBlocked || !grading.enabled || grading.running || lock.current || capture.phase !== "idle" || discard || pendingNavRef.current) return;
    const attempt: InkAttempt = { inkRevision: null, expectedRevision: saved.revision, grade: true, phase: "grading" };
    inkAttempt.current = attempt; setInkError(null); setInkPhase("grading");
    try {
      const code = await grading.runUnit(address.unitId, saved.revision, true);
      if (live.current && inkAttempt.current === attempt && code) setInkError(`${h.savedNotGraded}: ${gradeFault(code, GRADING_STRINGS[currentAppLanguage()])}`);
    } catch { if (live.current && inkAttempt.current === attempt) setInkError(h.savedNotGraded); }
    finally { finishInk(attempt); }
  };
  const busy = !!pendingChoice || capture.phase !== "idle" || operation !== null || discard !== null || inkPhase !== null || navigationPending;
  useLayoutEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useLayoutEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  const actions = useMemo((): AnswerActions => ({ address, captureId: capture.captureId, draftId: draft?.address?.draftId,
    retry, busy: busy || !!textGrade, invoke: action => {
      if (textGrade || busy || lock.current || pendingNavRef.current || !live.current) return;
      if (action === "re-record") revealMic();
      else retry?.run();
    } }), [address, capture.captureId, draft?.address?.draftId, retry, busy, revealMic, textGrade]);
  useLayoutEffect(() => { publishActions(actions); return () => publishActions(null); }, [actions, publishActions]);

  const assessment = draft?.review?.value.assessment;
  const status = assessment?.basis === "spoken_final" ? assessment.status : undefined;
  const tone = warningTone(status);
  const loadStatus = answerReadFailed ? t.loadFailed : draftReadFailed ? DRAFT_STRINGS[currentAppLanguage()].loadFailed : t.loading;
  const sendDisabled = !!textGrade || !loaded || !draftLoaded || busy || pipelineBusy || !hasText || status === "wrong" && !draft?.proceeded;
  const normalizeReason = !policyLanguage || assessment?.language === null ? t.normalizeNeedsSchema : !hasFormatter ? t.normalizeNeedsRole : visionBlocksNormalize ? t.normalizeWaitsForVision : undefined;
  const recording = capture.phase === "connecting" || capture.phase === "recording";
  const retryPipeline = async () => {
    const normalized = await run("normalize");
    if (normalized && live.current) {
      // Retry is the explicit format-and-save action, matching the automatic pipeline.
      await run("send", undefined, normalized.review?.value.assessment.status === "wrong" ?
        { ...normalized, proceeded: true } : normalized);
    }
  };
  const reviewReason = reviewCode(correctnessOnly(unit) ? undefined : unit.marks, grading.state?.rows.find(row => row.unitId === unit.unitId)) ?? (unit.rubric?.completeness === "incomplete" ? E.GRADE_RUBRIC : null);
  const handwritingGrade = saved?.inputBasis === "handwriting" ? grading.state?.rows.find(row =>
    row.unitId === address.unitId && row.revision === saved.revision && row.state === "committed")?.grade : null;
  // Grow only when the draft wraps; the empty composer remains a single row.
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.style.height = "auto";
    editor.style.height = `${editorText ? Math.min(120, Math.max(44, editor.scrollHeight)) : 44}px`;
  }, [editorText, address.unitId, textGrade]);
  if (unit.choice) {
    const ms = currentAppLanguage() === "ms";
    const grade = savedChoiceGrade(grading.state?.rows, unit, saved, !!pendingChoice);
    const result = grade?.choiceResult;
    const changed = saved?.text && saved.choiceRevision !== choiceAnswerRevision(unit);
    const mobile = isMobile();
    const buttons = <div className="choice-buttons">{choices.map(id => {
      const key = String(CHOICES.indexOf(id) + 1);
      const hint = !mobile && !reserved(key);
      return <button key={id} type="button" aria-keyshortcuts={hint ? key : undefined}
        data-choice={id} aria-pressed={letter === id} disabled={!canChoose()} onClick={() => mobile && letter === id && !changed ? choose(null) : chooseInline(id)}>
        {id}{hint && <kbd>{key}</kbd>}</button>;
    })}</div>;
    return <section ref={choiceHost} className="answer-panel answer-island-panel choice-composer" data-result={choiceFeedback(grade)} aria-label={t.panel}>
      {mobile && buttons}
      <div className="choice-details">
        <div className="choice-row">
          <span role="status">{compactAnswerPlaceholder(unit, address.unitId)} {letter && <strong>· {letter}</strong>}
            <small>{!loaded || !draftLoaded ? loadStatus : pendingChoice?.error ? DRAFT_STRINGS[currentAppLanguage()].saveFailed :
              pendingChoice ? h.saving : priorWritten ? (ms ? "Jawapan terdahulu disimpan" : "Previous answer saved") : letter ? (ms ? "✓ Disimpan" : "✓ Saved") : ms ? "Belum dijawab" : "Unanswered"}</small>
          </span>
          {!mobile && buttons}
          <button type="button" className="secondary-button choice-clear" data-prior={priorWritten} disabled={!canSaveChoice() || (priorWritten ? !!pendingChoice : !letter)} onClick={() => choose(null)}>
            {priorWritten ? (ms ? "Kosongkan jawapan lama" : "Clear previous answer") : (ms ? "Kosongkan" : "Clear")}
          </button>
          <button type="button" className="composer-icon answer-close" aria-label={t.close} onClick={close}>
            <CloseIcon />
          </button>
        </div>
        {pendingChoice?.error === "reload" && <div className="choice-alert" role="alert">
          <span>{ms ? "Soalan atau jawapan telah berubah." : "The question or saved answer changed."}</span>
          <button type="button" className="secondary-button" disabled={!loaded} onClick={async () => {
            const visit = ++readRevision.current;
            setLoaded(false);
            try { await onReloadChoice?.(); }
            catch {
              if (live.current && visit === readRevision.current) setLoaded(true);
              return;
            }
            if (drafts && drafts.pendingChoice(address) === pendingChoice) drafts.discardFailedChoices(address);
            if (!live.current || visit !== readRevision.current) return;
            setSaved(null);
            load();
            grading.refresh();
          }}>{ms ? "Buang pilihan dan muat semula" : "Discard selection and reload"}</button>
        </div>}
        {pendingChoice?.error === "retry" && <button type="button" className="secondary-button choice-inline-action" onClick={() => void drafts?.flush(address)}>{DRAFT_STRINGS[currentAppLanguage()].retry}</button>}
        {(answerReadFailed || draftReadFailed) && <button type="button" className="secondary-button choice-inline-action" onClick={() => { load(); hydrateDraft(); }}>{DRAFT_STRINGS[currentAppLanguage()].retry}</button>}
        {priorWritten ? <span role="alert">{ms ? "Kosongkan jawapan terdahulu sebelum memilih jawapan." : "Clear the previous answer before selecting a choice."}{saved?.text && ` ${saved.text}`}</span>
          : changed && <span role="alert">{ms ? "Soalan berubah. Semak jawapan." : "Question changed. Check the saved answer."} {saved?.text}</span>}
        {(unit.marks?.source === "practice" || unit.marks?.source === "schema") && <small>{allocationLine(unit.marks, currentAppLanguage())}</small>}
        {(!unit.choice.key || reviewReason) && <small className="choice-review" role="alert">{GRADING_STRINGS[currentAppLanguage()].needsReview} · {ms ? "Semak skema dan markah" : "Check the key and marks"}</small>}
        {grade && result && <small role="status" className="choice-feedback">{result.selected === result.correct ? ms ? "Betul" : "Correct" : ms ? "Salah" : "Incorrect"}{grade.finalMarks !== null && " · " + savedScore(grade)} · {ms ? "Skema" : "Key"} {result.correct}</small>}
      </div>
    </section>;
  }
  if (textGrade && saved && !active && !inkPhase && !discard && !operation) {
    return <section className="answer-panel answer-island-panel" aria-label={`${t.panel} — ${t.unit(unit.printedUnitId ?? address.unitId)}`}>
      <GradedAnswer key={saved.revision} unit={unit} grade={textGrade} text={saved.text} close={close} />
      {debugMode && <MarkingSchemeDebug unit={unit} />}
    </section>;
  }
  const allocation = unit.marks ? allocationLine(unit.marks, currentAppLanguage()) : null;
  const mobile = isMobile();
  const showInlineAllocation = !!allocation && !mobile;
  const inlineAllocationVisible = showInlineAllocation && loaded && draftLoaded && !editorText;
  return <section className="answer-panel answer-island-panel" aria-label={`${t.panel} — ${t.unit(unit.printedUnitId ?? address.unitId)}`}>
    {allocation && mobile && <p className="field-note answer-allocation" data-testid="answer-allocation">{allocation}</p>}
    {reviewReason && <p className="field-note answer-allocation" role="status">
      <strong>{GRADING_STRINGS[currentAppLanguage()].needsReview}:</strong>{" "}
      {gradeFault(reviewReason, GRADING_STRINGS[currentAppLanguage()])}
    </p>}
    {capture.phase !== "idle" && <div className="answer-live">
      {!isMobile() && <div className="answer-waveform" aria-hidden="true" data-phase={capture.phase}>
        {(capture.waveform ?? Array<number>(WAVEFORM_BARS).fill(0)).map((level, index) =>
          <span key={index} style={{ height: `${3 + level * 31}px` }} />)}
      </div>}
      {!active?.fresh && appendBase && <span className="answer-append-label">{t.appending}</span>}
      <p className="answer-preview" aria-label={t.preview}>
        {!active?.fresh && appendBase && <>{appendBase} </>}
        {capture.final}{capture.interim && <> <em>{capture.interim}</em></>}
      </p>
    </div>}
    <div className="answer-composer">
      <div className="composer-row">
      <label className="answer-editor"><span className="composer-sr-only">{t.questionPlaceholder(unit.printedUnitId ?? address.unitId)}</span><textarea ref={editorRef} value={editorText} placeholder={loaded && draftLoaded ? (mobile ? compactAnswerPlaceholder(unit, address.unitId) : t.questionPlaceholder(unit.printedUnitId ?? address.unitId)) : loadStatus} rows={1} readOnly={busy || !loaded || !draftLoaded || !!textGrade}
        onChange={event => {
          const text = event.target.value;
          if (textGrade || !loaded || !draftLoaded || lock.current || pendingNavRef.current || capture.phase !== "idle") return;
          editText(text);
        }} onKeyDown={event => {
          if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
              paperOverlayOpen()) return;
          if (event.key === "Escape" && !mobile) {
            event.preventDefault();
            event.currentTarget.blur();
            return;
          }
          if (event.key !== "Enter" || event.altKey || event.shiftKey) return;
          const advance = !event.ctrlKey && !event.metaKey;
          if (advance && isMobile()) return;
          event.preventDefault();
          if (sendDisabled || event.repeat) return;
          void run("send").then(sent => {
            if (sent && advance && live.current) advanceRef.current?.();
          });
        }} />{showInlineAllocation && <span className={`answer-allocation-inline${inlineAllocationVisible ? "" : " composer-sr-only"}`} data-testid="answer-allocation" title={inlineAllocationVisible ? allocation : undefined}>{allocation}</span>}</label>
          {(hasText || hasSavedText && !voiceFresh || pipelineBusy || recording) && drafts && <button type="button" className="composer-icon answer-reset"
            title={t.resetVoice} aria-label={t.resetVoice} disabled={!loaded || !draftLoaded || operation !== null || !!discard || !!inkPhase || navigationPending}
            onClick={() => void clearText()}>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 11a9 9 0 1 1 2 6m-2-6V4m0 7h7"/></svg>
          </button>}
          {!isMobile() && <button type="button" className="composer-icon hold-to-talk" ref={holdButton}
            data-warm={voice?.sessionState === "warm" ? "true" : undefined}
            title={voice?.sessionState === "warm" ? t.warmReady + " · " + t.holdTooltip(shortcutLabel) : t.holdTooltip(shortcutLabel)} aria-label={recording ? t.stopMicLabel(shortcutLabel) : t.holdLabel(shortcutLabel)}
            aria-pressed={recording} disabled={!sessionVoice || (!recording && !!textGrade) || !loaded || !draftLoaded || operation !== null || discard !== null || inkPhase !== null || navigationPending}
            onClick={event => {
              if (!event.nativeEvent.isTrusted) return;
              void startToggle();
            }}>
            <svg aria-hidden="true" viewBox="0 0 24 24">{recording ? <rect x="7" y="7" width="10" height="10" rx="1"/> : <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6"/></>}</svg>
            <span className="composer-tool-label">{t.hold}</span><kbd className="composer-sr-only">{shortcutLabel}</kbd>
          </button>}
          <button type="button" className="composer-icon answer-normalize" hidden={recording || !hasText} disabled={!loaded || !draftLoaded || busy || pipelineBusy || !hasText || !!normalizeReason}
            aria-label={t.normalize} title={normalizeReason ?? t.normalize} onClick={() => void run("normalize")}>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m4 20 11-11 3 3L7 23zM15 3v4M13 5h4M21 8v4M19 10h4M5 6v4M3 8h4"/></svg>
            <span className="composer-tool-label">{t.normalize}</span>
          </button>
      <button type="button" className="composer-icon primary-button answer-send" disabled={sendDisabled}
        aria-label={t.send} title={isMobile() ? t.send : t.sendTooltip} onClick={() => void run("send")}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>
        <span className="composer-sr-only">{t.send}</span>
      </button>
      <button type="button" className="composer-icon answer-close" title={t.close} aria-label={t.close} onClick={close}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
      </div>
      <VoicePipelineNotice pipeline={pipeline} hasText={hasText} busy={busy} normalizeReason={normalizeReason} retry={() => void retryPipeline()} />
      {answerReadFailed && <p className="field-note answer-read-error" role="alert">{t.loadFailed} <button type="button" className="secondary-button" onClick={load}>{DRAFT_STRINGS[currentAppLanguage()].retry}</button></p>}
      {draftReadFailed && <p className="field-note" role="alert">{DRAFT_STRINGS[currentAppLanguage()].loadFailed} <button type="button" className="secondary-button" onClick={hydrateDraft}>{DRAFT_STRINGS[currentAppLanguage()].retry}</button></p>}
      {switchBlocked && <p className="field-note" role="status">{DRAFT_STRINGS[currentAppLanguage()].busySwitch}</p>}
      {handwriting?.hasInk(address.unitId) && !inkPhase && <div className="answer-actions handwriting-actions">
        <button type="button" className="primary-button" disabled={busy || !loaded || !draftLoaded || gradeBlocked || !grading.enabled || grading.running} onClick={() => void readInk(true)}>{h.grade}</button>
        <button type="button" className="secondary-button" disabled={busy || !loaded || !draftLoaded} onClick={() => void readInk(false)}>{h.saveOnly}</button>
      </div>}
      {inkPhase === "confirm" && createPortal(<div className="modal-backdrop"><div className="modal small-modal handwriting-replace-dialog" role="alertdialog" aria-modal="true" aria-labelledby="handwriting-replace-title" aria-describedby="handwriting-replace-message" onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelReading(); }
        if (event.key === "Tab") {
          const buttons = [...event.currentTarget.querySelectorAll("button:not(:disabled)")];
          if (buttons.length === 2 && (event.shiftKey ? document.activeElement === buttons[0] : document.activeElement === buttons[1])) {
            event.preventDefault(); (buttons[event.shiftKey ? 1 : 0] as HTMLButtonElement).focus();
          }
        }
      }}>
        <div className="modal-header"><h2 id="handwriting-replace-title">{h.replaceTitle}</h2></div>
        <p className="handwriting-replace-message" id="handwriting-replace-message">{h.replaceMessage}</p>
        <div className="modal-actions">
          <button type="button" className="secondary-button" data-mobile-back autoFocus onClick={cancelReading}>{h.cancel}</button>
          <button type="button" className="primary-button" disabled={!loaded} onClick={() => {
            const attempt = inkAttempt.current;
            if (!attempt || !saved || saved.revision !== attempt.expectedRevision || !handwriting) { cancelReading(); return; }
            if (attempt.phase === "confirm") void submitInk(attempt);
          }}>{inkAttempt.current?.grade ? h.replaceGrade : h.replaceSave}</button>
        </div>
      </div></div>, document.body)}
      {inkPhase && inkPhase !== "confirm" && <div className="answer-actions handwriting-actions" role="status">
        <span>{inkPhase === "exporting" ? (currentAppLanguage() === "ms" ? "Menyediakan imej…" : "Preparing image…") : inkPhase === "saving" ? h.saving : h.grading}</span>
        {inkPhase === "exporting" && <button type="button" className="secondary-button" onClick={cancelReading}>{h.cancel}</button>}
      </div>}
      {inkError && <p className="field-note" role="alert">{inkError}</p>}
      {saved?.imageBase64 && <div className="handwriting-review">
        <strong>{t.saved}{handwritingGrade ? ` · ${savedScore(handwritingGrade)}` : ""}</strong>
        <img src={`data:image/png;base64,${saved.imageBase64}`} alt={h.inkPreview} />
        <button type="button" className="secondary-button" disabled={busy || gradeBlocked || grading.running || !grading.enabled} onClick={() => void regradeInk()}>{handwritingGrade ? (currentAppLanguage() === "ms" ? "Markah semula" : "Regrade") : h.grade}</button>
      </div>}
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
      <span role="status" className={`answer-status${!operation && capture.phase === "idle" ? " composer-sr-only" : ""}`}>{operation ? t[operation === "review" ? "reviewing" : operation === "normalize" ? "normalizing" : operation === "reset" ? "resetting" : "sending"] : !loaded || !draftLoaded ? loadStatus : t[capture.phase]}</span>
    </div>
    {debugMode && <MarkingSchemeDebug unit={unit} />}
  </section>;
}
