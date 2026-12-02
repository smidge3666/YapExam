import { createContext, useContext, useRef, useState } from "react";
import { currentAppLanguage, VOICE_STRINGS } from "../i18n.js";
import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { DEFAULT_HOLD_SHORTCUT, isModifier, labelHoldShortcut, readHoldShortcut, shortcutFromKey, writeHoldShortcut, type HoldShortcut } from "../voice/shortcut.js";

export function useAnswerPreferences() {
  const [shortcut, setShortcut] = useState(readHoldShortcut);
  const [debugMode, setDebugMode] = useState(() => readStored(STORAGE_KEYS.debugMode) === "true");
  return {
    shortcut, debugMode,
    bind(value: HoldShortcut) { setShortcut(value); writeHoldShortcut(value); },
    showDebug(value: boolean) { setDebugMode(value); writeStored(STORAGE_KEYS.debugMode, String(value)); },
  };
}
export const AnswerPreferencesContext = createContext<ReturnType<typeof useAnswerPreferences>>({
  shortcut: DEFAULT_HOLD_SHORTCUT, debugMode: false, bind: () => {}, showDebug: () => {},
});

export function AnswerPreferenceControls() {
  const t = VOICE_STRINGS[currentAppLanguage()];
  const { shortcut, debugMode, bind, showDebug } = useContext(AnswerPreferencesContext);
  const [listening, setListening] = useState(false);
  const [feedback, setFeedback] = useState<"reserved" | "unsupported" | "bound" | null>(null);
  const modifier = useRef<HoldShortcut | null>(null);
  const label = labelHoldShortcut(shortcut, t.shortcutKeys);
  const commit = (value: HoldShortcut) => {
    modifier.current = null;
    bind(value); setListening(false); setFeedback("bound");
  };
  return <div className="answer-preferences">
    <div className="field" role="group" aria-label={t.shortcutSetting}>
      <strong>{t.shortcutSetting}</strong>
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
      <span className="field-note">{t.shortcutHelp}</span>
      <div role="status">{feedback === "reserved" ? t.shortcutReserved : feedback === "unsupported" ? t.shortcutUnsupported :
        feedback === "bound" ? t.shortcutBound(label) : null}</div>
    </div>
    <label className="field">
      <span><input type="checkbox" checked={debugMode} onChange={event => showDebug(event.target.checked)} /> {t.debugMode}</span>
      <span className="field-note">{t.debugHelp}</span>
    </label>
  </div>;
}
