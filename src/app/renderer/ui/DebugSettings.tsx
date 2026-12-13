import { SettingsSelect } from "./SettingsSelect.js";
import { useContext, useSyncExternalStore } from "react";
import { currentAppLanguage, DEBUG_STRINGS } from "../i18n.js";
import { pdfMetricsPreference, suppressNotificationsPreference } from "../storage.js";
import { AnswerPreferencesContext } from "./AnswerPreferences.js";
import { ANIMATION_SPEED_OPTIONS, DEFAULT_ANIMATION_SPEED, resolveAnimationSpeed, updateAnimationSpeed, useAnimationSpeed } from "./animation-speed.js";

export function DebugSettings() {
  const t = DEBUG_STRINGS[currentAppLanguage()];
  const { debugMode, showDebug } = useContext(AnswerPreferencesContext);
  const speed = useAnimationSpeed();
  const muted = useSyncExternalStore(suppressNotificationsPreference.subscribe, suppressNotificationsPreference.getSnapshot);
  const metrics = useSyncExternalStore(pdfMetricsPreference.subscribe, pdfMetricsPreference.getSnapshot);
  const reset = () => {
    showDebug(false);
    updateAnimationSpeed(DEFAULT_ANIMATION_SPEED);
    suppressNotificationsPreference.update(false);
    pdfMetricsPreference.update(false);
  };
  return <section className="panel">
    <div className="panel-body">
      <h2>{t.title}</h2>
      <label className="field">
        <span><input type="checkbox" data-testid="debug-marking-scheme" checked={debugMode} onChange={event => showDebug(event.target.checked)} /> {t.marking}</span>
      </label>
      <div className="field"><label htmlFor="animation-speed-setting">{t.speed}</label>
        <SettingsSelect id="animation-speed-setting" label={t.speed} data-testid="animation-speed" value={speed} onValueChange={value => updateAnimationSpeed(resolveAnimationSpeed(value))}>
          {ANIMATION_SPEED_OPTIONS.map(option => <option key={option} value={option}>{option}%{option === DEFAULT_ANIMATION_SPEED ? t.normal : ""}</option>)}
        </SettingsSelect>
      </div>
      <label className="field">
        <span><input type="checkbox" data-testid="debug-suppress-notifications" checked={muted} onChange={event => suppressNotificationsPreference.update(event.target.checked)} aria-describedby="debug-suppress-hint" /> {t.suppress}</span>
        <span className="field-note" id="debug-suppress-hint">{t.suppressHint}</span>
      </label>
      <label className="field">
        <span><input type="checkbox" data-testid="debug-pdf-metrics" checked={metrics} onChange={event => pdfMetricsPreference.update(event.target.checked)} /> {t.metrics}</span>
      </label>
      <button type="button" className="secondary-button" data-testid="debug-reset" onClick={reset}>{t.reset}</button>
    </div>
  </section>;
}
