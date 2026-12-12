import { useLayoutEffect, useRef, useState } from "react";
import type { QuestionContent, QuestionPreview, QuestionRead, QuestionRepairAddress, SchemeRegion } from "@shared/analysis.js";
import { renderPieces, PiecePreviews, type SchemeSelectionProps } from "./scheme-selection.js";
import { currentAppLanguage } from "../i18n.js";

type Piece = QuestionRead["pieces"][number];
const EMPTY: SchemeRegion[] = [];

/** Printed labels are display evidence, never storage addresses. Main applies the
 * run-version-specific identity validation when committing the correction. */
export function validPrintedLabel(value: string): boolean {
  return !!value.trim() && value.length <= 512 && new TextEncoder().encode(value).length <= 512 && !/[\p{Cc}\p{Cs}]/u.test(value);
}

/** The same continuous PDF selection as scheme repair, with one optional stimulus band. */
export function useQuestionRepair({ runId, subjectId, sessionId, sourceHash, blocked, onChanged }: {
  runId: string | null; subjectId: string; sessionId: string; sourceHash?: string; blocked: boolean;
  onChanged?: () => Promise<void>;
}) {
  const ms = currentAppLanguage() === "ms";
  const [target, setTarget] = useState<QuestionRepairAddress | null>(null);
  const [mode, setMode] = useState<"question" | "stimulus" | "answer_space" | null>(null);
  const [question, setQuestion] = useState<SchemeRegion[]>(EMPTY);
  const [stimulus, setStimulus] = useState<SchemeRegion[]>(EMPTY);
  const [answerSpaces, setAnswerSpaces] = useState<SchemeRegion[] | undefined>(undefined);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [stimulusPieces, setStimulusPieces] = useState<Piece[]>([]);
  const [preview, setPreview] = useState<QuestionPreview | null>(null);
  const [busy, setBusy] = useState<"crop" | "read" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  const cancel = () => {
    epoch.current++; setTarget(null); setMode(null); setQuestion(EMPTY); setStimulus(EMPTY); setAnswerSpaces(undefined);
    setPieces([]); setStimulusPieces([]); setPreview(null); setBusy(null); setError(null);
  };
  useLayoutEffect(() => { cancel(); return () => { epoch.current++; }; }, [subjectId, sessionId, runId, sourceHash]);
  useLayoutEffect(() => { if (blocked && target && busy !== "save") cancel(); }, [blocked]);
  const start = (unitId: string | null) => {
    if (blocked || !runId || !onChanged) return;
    cancel(); setTarget({ subjectId, sessionId, runId, unitId }); setMode("question");
  };
  const select = (kind: "question" | "stimulus" | "answer_space") => {
    if (blocked || busy) return;
    epoch.current++; setMode(kind); setPreview(null); setError(null);
    if (kind === "question") { setQuestion(EMPTY); setPieces([]); }
    else if (kind === "stimulus") { setStimulus(EMPTY); setStimulusPieces([]); }
    else setAnswerSpaces(undefined);
  };
  const selected = async (regions: SchemeRegion[]) => {
    if (!target || !mode || blocked) return;
    const id = ++epoch.current, kind = mode;
    setMode(null); setPreview(null); setError(null);
    if (kind === "answer_space") { setAnswerSpaces(regions); return; }
    setBusy("crop");
    if (kind === "question") { setQuestion(regions); setPieces([]); }
    else { setStimulus(regions); setStimulusPieces([]); }
    try {
      const crops = await renderPieces(target, regions, () => id !== epoch.current, "question");
      if (id !== epoch.current) return;
      if (crops.length !== regions.length) throw new Error("Incomplete crop");
      if (kind === "question") setPieces(crops); else setStimulusPieces(crops);
    } catch { if (id === epoch.current) setError(ms ? "Kawasan tidak dapat dibaca." : "Could not render the selected area."); }
    finally { if (id === epoch.current) setBusy(null); }
  };
  const ready = pieces.length > 0 && pieces.length === question.length && stimulusPieces.length === stimulus.length;
  const read = async () => {
    if (!target || blocked || busy || mode || !ready) return;
    const id = ++epoch.current;
    setBusy("read"); setPreview(null); setError(null);
    try {
      const result = await window.harness["questionRepair:read"]({ ...target, pieces, stimulusPieces, ...(answerSpaces === undefined ? {} : {answerSpaceRegions:answerSpaces}) });
      if (id !== epoch.current) return;
      if (result.ok) setPreview(result.value); else setError(result.error.message);
    } catch { if (id === epoch.current) setError(ms ? "Bacaan gagal." : "Could not read the selection."); }
    finally { if (id === epoch.current) setBusy(null); }
  };
  const edit = (change: Partial<QuestionContent>) => setPreview(old => old && ({ ...old, content: { ...old.content, ...change } }));
  const valid = !!preview && validPrintedLabel(preview.content.printedUnitId) && !!preview.content.questionText.trim() &&
    (preview.content.questionMarks === null || Number.isSafeInteger(preview.content.questionMarks) && preview.content.questionMarks >= 0 && preview.content.questionMarks <= 1000);
  const save = async () => {
    if (!target || !preview || !valid || blocked || busy || !onChanged) return;
    const id = ++epoch.current; setBusy("save"); setError(null);
    try {
      const result = await window.harness["questionRepair:apply"]({ ...target, previewId: preview.previewId, content: preview.content,
        ...(preview.answerSpaceRegions === undefined ? {} : {answerSpaceRegions:preview.answerSpaceRegions}) });
      if (!result.ok) { if (id === epoch.current) setError(result.error.message); return; }
      await onChanged(); if (id === epoch.current) cancel();
    } catch { if (id === epoch.current) setError(ms ? "Pembetulan gagal." : "Could not save the question."); }
    finally { if (id === epoch.current) setBusy(null); }
  };
  const restore = async (unitId: string) => {
    if (blocked || busy || !runId || !onChanged) return;
    const id = ++epoch.current; setBusy("save"); setError(null);
    try {
      const result = await window.harness["questionRepair:restore"]({ subjectId, sessionId, runId, unitId });
      if (id !== epoch.current) return;
      if (result.ok) { await onChanged(); if (id === epoch.current) cancel(); }
      else { setTarget({ subjectId, sessionId, runId, unitId }); setError(result.error.message); }
    } catch { if (id === epoch.current) { setTarget({ subjectId, sessionId, runId, unitId }); setError(ms ? "Pembetulan gagal." : "Could not restore the question."); } }
    finally { if (id === epoch.current) setBusy(null); }
  };
  const selection: SchemeSelectionProps | undefined = target ? {
    enabled: !!mode && !blocked, regions: [...question, ...stimulus, ...(answerSpaces ?? [])], onSelect: regions => void selected(regions), onCancel: cancel,
  } : undefined;
  const controls = target && <section className="scheme-repair question-repair" aria-label={ms ? "Pembetulan soalan" : "Question repair"}>
    <header><strong>{target.unitId ? (ms ? "Betulkan soalan" : "Fix question") : (ms ? "Tambah soalan" : "Add question")}</strong></header>
    <div className="scheme-repair-actions">
      <button type="button" className="secondary-button" disabled={blocked || !!busy || mode === "question"} onClick={() => select("question")}>{ms ? "Pilih soalan" : "Select question"}</button>
      <button type="button" className="secondary-button" disabled={blocked || !!busy || !pieces.length || !!mode} onClick={() => select("stimulus")}>{ms ? "Pilih rangsangan" : "Select stimulus"}</button>
      {stimulus.length > 0 && <button type="button" className="secondary-button" disabled={!!busy} onClick={() => { setStimulus(EMPTY); setStimulusPieces([]); setPreview(null); setMode(null); }}>{ms ? "Buang rangsangan" : "Clear stimulus"}</button>}
      <button type="button" className="secondary-button" disabled={blocked || !!busy || !pieces.length || !!mode} onClick={() => select("answer_space")}>{ms ? "Pilih ruang jawapan" : "Select answer space"}</button>
      {(!!target.unitId || !!answerSpaces?.length) && answerSpaces?.length !== 0 && <button type="button" className="secondary-button" disabled={blocked || !!busy || !!mode} onClick={() => { setAnswerSpaces(target.unitId ? EMPTY : undefined); setPreview(null); setError(null); }}>{ms ? "Buang ruang jawapan" : "Clear answer space"}</button>}
      {answerSpaces !== undefined && !!target.unitId && <button type="button" className="secondary-button" disabled={blocked || !!busy || !!mode} onClick={() => { setAnswerSpaces(undefined); setPreview(null); setError(null); }}>{ms ? "Kekalkan ruang asal" : "Keep existing answer space"}</button>}
      <button type="button" className="secondary-button" disabled={blocked || !!busy || !!mode || !ready} onClick={() => void read()}>{ms ? "Baca kawasan dipilih" : "Read selected area"}</button>
      <button type="button" className="secondary-button" data-mobile-back disabled={busy === "save"} onClick={cancel}>{ms ? "Batal" : "Cancel"}</button>
    </div>
    {mode && <p role="status">{mode === "question" ? (ms ? "Seret meliputi satu soalan lengkap dan markahnya." : "Drag over one complete question, including its marks.") : mode === "stimulus" ? (ms ? "Seret meliputi rangsangan yang berkaitan." : "Drag over the separate shared passage or diagram.") : (ms ? "Seret meliputi ruang jawapan, termasuk halaman berikutnya jika perlu." : "Drag over the answer space, including following pages if needed.")}</p>}
    {busy && <p role="status">{busy === "crop" ? "Rendering selection…" : busy === "read" ? "Reading selection…" : "Saving question…"}</p>}
    {error && <p role="alert" className="scheme-repair-error">{error}</p>}
    <div className="scheme-repair-detail">
      {!!pieces.length && <PiecePreviews pieces={pieces} label={page => `${ms ? "Soalan" : "Question"} · ${page}`} />}
      {!!stimulusPieces.length && <PiecePreviews pieces={stimulusPieces} label={page => `${ms ? "Rangsangan" : "Stimulus"} · ${page}`} />}
      {!!(preview?.answerSpaceRegions ?? answerSpaces)?.length && <p>{(preview?.answerSpaceRegions ?? answerSpaces)!.map(r => `${ms ? "Ruang jawapan" : "Answer space"} · ${r.pageNumber}`).join(", ")}</p>}
      {preview && <fieldset className="scheme-edit-preview" disabled={blocked || !!busy}>
        <legend>{ms ? "Pratonton" : "Question preview"}</legend>
        <label>{ms ? "Label soalan tercetak" : "Printed question label"}<input maxLength={512} value={preview.content.printedUnitId} onChange={e => edit({ printedUnitId: e.target.value })} /></label>
        {!validPrintedLabel(preview.content.printedUnitId) && <p role="status">{ms ? "Masukkan satu label soalan tercetak yang sah." : "Enter one valid printed question label."}</p>}
        <label>{ms ? "Teks soalan" : "Question Markdown"}<textarea rows={5} value={preview.content.questionText} onChange={e => edit({ questionText: e.target.value })} /></label>
        <label>{ms ? "Markah tercetak" : "Printed marks"}<input type="number" min="0" max="1000" step="1" value={preview.content.questionMarks ?? ""} onChange={e => edit({ questionMarks: e.target.value === "" ? null : Number(e.target.value) })} /></label>
        <button type="button" className="primary-button" disabled={!valid} onClick={() => void save()}>{target.unitId ? (ms ? "Gunakan pembetulan" : "Apply correction") : (ms ? "Tambah soalan" : "Add question")}</button>
      </fieldset>}
    </div>
  </section>;
  return { active: !!target, start, cancel, restore, selection, controls };
}
