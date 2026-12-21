import { DEFAULT_CHOICE_LAYOUT, readChoiceLayout, type ChoiceLayout } from "./choice-layout.js";
import { SettingsSelect } from "./SettingsSelect.js";
import { createContext, useContext, useRef, useState } from "react";
import { currentAppLanguage, VOICE_STRINGS } from "../i18n.js";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { DEFAULT_HOLD_SHORTCUT, isDrawingUndoShortcut, isModifier, labelHoldShortcut, readHoldShortcut, shortcutFromKey, writeHoldShortcut, type HoldShortcut } from "../voice/shortcut.js";
import { DEFAULT_DRAWING_SHORTCUTS, DRAWING_KEYS, readDrawingShortcuts, voiceUsesDrawingKey, writeDrawingShortcuts, type DrawingShortcuts } from "./drawing-shortcuts.js";
import { DEFAULT_QUESTION_SHORTCUTS, QUESTION_KEYS, questionKeyAvailable, questionKeyLabel, readQuestionShortcuts, writeQuestionShortcuts, type QuestionShortcuts } from "./question-navigation.js";

import { DEFAULT_PEN_PREFERENCES, readPenPreferences, resolvePenPreferences, writePenPreferences, type PenPreferences } from "./pen-preferences.js";
import { isMobile } from "../mobile-lifecycle.js";
import { SettingsHelp, SettingsHelpLabel } from "./SettingsHelp.js";

// Shared by the controls and mutation handlers so available options match saved bindings.
function questionBindingAvailable(direction: keyof QuestionShortcuts, key: string, voice: HoldShortcut, drawing: DrawingShortcuts, questions: QuestionShortcuts): boolean {
  return questionKeyAvailable(key, voice, drawing) &&
    (isMobile() ? direction === "next" : key !== questions[direction === "previous" ? "next" : "previous"]);
}

function drawingBindingAvailable(tool: keyof DrawingShortcuts, key: string, voice: HoldShortcut, drawing: DrawingShortcuts, questions: QuestionShortcuts): boolean {
  return DRAWING_KEYS.includes(key) && !voiceUsesDrawingKey(voice, key) &&
    key !== drawing[tool === "pen" ? "eraser" : "pen"] &&
    key !== questions.next && (isMobile() || key !== questions.previous);
}

export function useAnswerPreferences() {
  const [shortcut, setShortcut] = useState(readHoldShortcut);
  const [drawingShortcuts, setDrawingShortcuts] = useState(() => readDrawingShortcuts(shortcut));
  const [questionShortcuts, setQuestionShortcuts] = useState(() => readQuestionShortcuts(shortcut, drawingShortcuts));
  const [choiceLayout, setChoiceLayout] = useState(readChoiceLayout);
  const [penPreferences, setPenPreferences] = useState(readPenPreferences);
  const [debugMode, setDebugMode] = useState(() => readStored(STORAGE_KEYS.debugMode) === "true");
  return {
    shortcut, drawingShortcuts, questionShortcuts, penPreferences, debugMode,
    choiceLayout,
    updateChoiceLayout(next: ChoiceLayout) {
      setChoiceLayout(next);
      writeStored(STORAGE_KEYS.choiceLayout, JSON.stringify(next));
    },
    updatePen(patch: Partial<PenPreferences>) {
      const next = resolvePenPreferences({ ...penPreferences, ...patch });
      setPenPreferences(next); writePenPreferences(next);
    },
    bind(value: HoldShortcut) {
      if (isMobile() || isDrawingUndoShortcut(value) || Object.values(drawingShortcuts).some(key => voiceUsesDrawingKey(value, key)) ||
          Object.values(questionShortcuts).some(key => !questionKeyAvailable(key, value, drawingShortcuts))) return false;
      setShortcut(value); writeHoldShortcut(value);
      // Keep a collision-repaired drawing key stable if the old voice key is later freed.
      writeDrawingShortcuts(drawingShortcuts);
      writeQuestionShortcuts(questionShortcuts);
      return true;
    },
    bindDrawing(tool: keyof DrawingShortcuts, key: string) {
      if (!drawingBindingAvailable(tool, key, shortcut, drawingShortcuts, questionShortcuts)) return;
      const next = { ...drawingShortcuts, [tool]: key };
      setDrawingShortcuts(next); writeDrawingShortcuts(next);
      writeQuestionShortcuts(questionShortcuts);
    },
    bindQuestion(direction: keyof QuestionShortcuts, key: string) {
      if (!questionBindingAvailable(direction, key, shortcut, drawingShortcuts, questionShortcuts)) return;
      const next = { ...questionShortcuts, [direction]: key };
      setQuestionShortcuts(next); writeQuestionShortcuts(next);
    },
    showDebug(value: boolean) { setDebugMode(value); writeStored(STORAGE_KEYS.debugMode, String(value)); },
  };
}
export const AnswerPreferencesContext = createContext<ReturnType<typeof useAnswerPreferences>>({
  choiceLayout: DEFAULT_CHOICE_LAYOUT, updateChoiceLayout: () => {},
  shortcut: DEFAULT_HOLD_SHORTCUT, drawingShortcuts: DEFAULT_DRAWING_SHORTCUTS, questionShortcuts: DEFAULT_QUESTION_SHORTCUTS, penPreferences: DEFAULT_PEN_PREFERENCES, updatePen: () => {}, debugMode: false, bind: () => false, bindDrawing: () => {}, bindQuestion: () => {}, showDebug: () => {},
});

export function AnswerPreferenceControls() {
  const t = VOICE_STRINGS[currentAppLanguage()];
  const { shortcut, bind } = useContext(AnswerPreferencesContext);
  const [listening, setListening] = useState(false);
  const [feedback, setFeedback] = useState<"reserved" | "unsupported" | "bound" | "drawing-conflict" | null>(null);
  const modifier = useRef<HoldShortcut | null>(null);
  const label = labelHoldShortcut(shortcut, t.shortcutKeys);
  const commit = (value: HoldShortcut) => {
    modifier.current = null;
    if (!bind(value)) { setFeedback("drawing-conflict"); return; }
    setListening(false); setFeedback("bound");
  };
  if (isMobile()) return null;
  return <div className="answer-preferences">
    <div className="field" role="group" aria-label={t.shortcutSetting}>
      <span className="settings-help-label"><strong>{t.shortcutSetting}</strong><SettingsHelp label={t.shortcutSetting}>{t.shortcutHelp}</SettingsHelp></span>
      <span>{t.shortcutCurrent(label)}</span>
      <div className="answer-actions">
        <button type="button" className="secondary-button" aria-pressed={listening}
          onClick={() => { setListening(!listening); setFeedback(null); }}
          onBlur={() => { setListening(false); modifier.current = null; }}
          onKeyDown={event => {
            if (!listening || !event.nativeEvent.isTrusted) return;
            // Tab is rejected, but still moves focus out of the capture control.
            if (event.key !== "Tab") event.preventDefault();
            if (event.repeat) return;
            const value = shortcutFromKey(event.nativeEvent);
            modifier.current = null;
            if (typeof value === "string") setFeedback(value);
            else if (isModifier(value.key)) modifier.current = value;
            else commit(value);
          }} onKeyUp={event => {
            if (!listening || !event.nativeEvent.isTrusted || !isModifier(event.key) || !modifier.current) return;
            event.preventDefault();
            // Wait for release so pressing Ctrl then Space selects the combo, not Ctrl alone.
            commit(modifier.current);
          }}>{listening ? t.pressShortcut : t.changeShortcut}</button>
        <button type="button" className="secondary-button" onClick={() => commit(DEFAULT_HOLD_SHORTCUT)}>{t.shortcutReset}</button>
      </div>
      <div role="status">{feedback === "reserved" ? t.shortcutReserved : feedback === "unsupported" ? t.shortcutUnsupported :
        feedback === "bound" ? t.shortcutBound(label) : feedback === "drawing-conflict" ? (currentAppLanguage() === "ms" ? "Pintasan ini sudah digunakan. Pilih pintasan lain." : "This shortcut is already in use. Choose another shortcut.") : null}</div>
    </div>
  </div>;
}

export function QuestionPreferenceControls() {
  const { shortcut, drawingShortcuts, questionShortcuts, bindQuestion } = useContext(AnswerPreferencesContext);
  const ms = currentAppLanguage() === "ms";
  if (isMobile()) return null;
  return <div className="answer-preferences" role="group" aria-label={ms ? "Pintasan soalan" : "Question shortcuts"}>
    {(["previous", "next"] as const).map(direction => <div className="field" key={direction}>
      {direction === "previous" ? <SettingsHelpLabel htmlFor="previous-question-shortcut" label={ms ? "Soalan sebelumnya" : "Previous question"} help={ms ? "Pintasan soalan hanya aktif di luar medan teks. Draf disimpan secara automatik." : "Question shortcuts work outside text fields. Drafts are saved automatically."} />
        : <label htmlFor="next-question-shortcut">{ms ? "Soalan seterusnya" : "Next question"}</label>}
      <SettingsSelect label={direction === "previous" ? (ms ? "Soalan sebelumnya" : "Previous question") : (ms ? "Soalan seterusnya" : "Next question")} id={`${direction}-question-shortcut`} value={questionShortcuts[direction]} onValueChange={nextValue => bindQuestion(direction, nextValue)}>
        {QUESTION_KEYS.map(key => <option key={key} value={key} disabled={!questionBindingAvailable(direction, key, shortcut, drawingShortcuts, questionShortcuts)}>
          {questionKeyLabel(key)}{key === DEFAULT_QUESTION_SHORTCUTS[direction] ? (ms ? " (lalai)" : " (default)") : ""}
        </option>)}
      </SettingsSelect>
    </div>)}
  </div>;
}

export function DrawingPreferenceControls() {
  const { shortcut, drawingShortcuts, questionShortcuts, bindDrawing, penPreferences, updatePen } = useContext(AnswerPreferencesContext);
  const ms = currentAppLanguage() === "ms";
  return <div className="answer-preferences drawing-preferences" role="group" aria-label={isMobile() ? (ms ? "Tetapan tulisan tangan" : "Drawing preferences") : (ms ? "Pintasan tulisan tangan" : "Drawing shortcuts")}>
    {!isMobile() && (["pen", "eraser"] as const).map(tool => <div className="field" key={tool}>
      {tool === "pen" ? <SettingsHelpLabel htmlFor="pen-shortcut-setting" label={ms ? "Pintasan pen" : "Pen shortcut"} help={ms ? "Ctrl+Z: Buat asal. Pintasan huruf dan nombor hanya aktif dalam Mod Tulis di luar medan teks." : "Ctrl+Z: Undo. Letter and number shortcuts only work in Write Mode outside text fields."} />
        : <label htmlFor="eraser-shortcut-setting">{ms ? "Pintasan pemadam" : "Eraser shortcut"}</label>}
      <SettingsSelect label={tool === "pen" ? (ms ? "Pintasan pen" : "Pen shortcut") : (ms ? "Pintasan pemadam" : "Eraser shortcut")} id={`${tool}-shortcut-setting`} value={drawingShortcuts[tool]} onValueChange={nextValue => bindDrawing(tool, nextValue)}>
        {DRAWING_KEYS.map(key => <option key={key} value={key} disabled={!drawingBindingAvailable(tool, key, shortcut, drawingShortcuts, questionShortcuts)}>
          {key.toUpperCase()}{key === DEFAULT_DRAWING_SHORTCUTS[tool] ? (ms ? " (lalai)" : " (default)") : ""}
        </option>)}
      </SettingsSelect>
    </div>)}
    <div className="field drawing-pressure-setting">
      <span className="settings-help-label"><label><input type="checkbox" checked={penPreferences.pressure} onChange={event => updatePen({ pressure: event.target.checked })} /> {ms ? "Kepekaan tekanan pen" : "Pen pressure sensitivity"}</label>
        <SettingsHelp label={ms ? "Kepekaan tekanan pen" : "Pen pressure sensitivity"}>{ms ? "Ubah ketebalan mengikut tekanan stilus yang disokong. Tetikus sentiasa menggunakan ketebalan tetap." : "Vary stroke width with supported stylus pressure. Mouse strokes always use a fixed width."}</SettingsHelp></span>
    </div>
    <div className="field drawing-smoothing-setting">
      <span className="settings-help-label"><label htmlFor="drawing-smoothing-setting">{ms ? "Pelicinan garisan" : "Stroke smoothing"} — {penPreferences.smoothing}%</label>
        <SettingsHelp label={ms ? "Pelicinan garisan" : "Stroke smoothing"}>{ms ? "Licinkan getaran tangan dan stilus. 0% melukis input mentah; 5% ialah lalai untuk tulisan tangan." : "Smooth hand and stylus jitter. 0% draws raw input; 5% is the default for handwriting."}</SettingsHelp></span>
      <input id="drawing-smoothing-setting" type="range" min={0} max={100} step={1} aria-label={ms ? "Pelicinan garisan" : "Stroke smoothing"} value={penPreferences.smoothing} onChange={event => updatePen({ smoothing: Number(event.target.value) })} />
    </div>
  </div>;
}
