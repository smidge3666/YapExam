import { useEffect, useLayoutEffect, useState } from "react";
import { currentAppLanguage, OVERLAY_APPEARANCE_STRINGS } from "../i18n.js";
import { STORAGE_KEYS, writeStored } from "../storage.js";
import { DEFAULT_OVERLAY_PALETTE, OVERLAY_STATES, isOverlayHex, overlayPaletteVariables, readOverlayPalette,
  resolveOverlayPalette, type OverlayState, type OverlayStyle } from "./overlay-palette.js";

export function useOverlayAppearance() {
  const [palette, setPalette] = useState(readOverlayPalette);
  useLayoutEffect(() => {
    for (const [key, value] of Object.entries(overlayPaletteVariables(palette))) {
      document.documentElement.style.setProperty(key, value);
    }
    writeStored(STORAGE_KEYS.overlayPalette, JSON.stringify(palette));
  }, [palette]);
  return {
    palette,
    change(kind: OverlayState, values: Partial<OverlayStyle>) {
      setPalette(previous => resolveOverlayPalette({ ...previous, [kind]: { ...previous[kind], ...values } }));
    },
    reset(kind: OverlayState) {
      setPalette(previous => ({ ...previous, [kind]: DEFAULT_OVERLAY_PALETTE[kind] }));
    },
    resetAll() { setPalette(resolveOverlayPalette(null)); },
  };
}

type Preferences = ReturnType<typeof useOverlayAppearance>;

function ColourField({ id, label, hexLabel, value, change }: {
  id: string; label: string; hexLabel: string; value: string; change: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const valid = isOverlayHex(draft);
  return <div className="overlay-colour-field">
    <label className="overlay-colour-picker"><span>{label}</span>
      <input type="color" data-testid={id + "-picker"} value={value} onChange={event => change(event.target.value)} />
    </label>
    <label className="overlay-hex-field"><span>{hexLabel}</span>
      <input type="text" aria-label={label + " — " + hexLabel} data-testid={id + "-hex"} value={draft}
        aria-invalid={!valid} maxLength={7} spellCheck={false}
        onChange={event => {
          const next = event.target.value;
          setDraft(next);
          if (isOverlayHex(next)) change(next);
        }} onBlur={() => setDraft(value)} />
    </label>
  </div>;
}

function OpacityField({ id, label, value, change }: {
  id: string; label: string; value: number; change: (value: number) => void;
}) {
  return <label className="overlay-opacity-field"><span>{label}</span>
    <div className="margin-row"><input type="range" min={0} max={100} step={1} value={value}
      data-testid={id} onChange={event => change(Number(event.target.value))} />
      <output>{value}%</output></div>
  </label>;
}
const SAMPLE_SCORES: Record<OverlayState, string> = { full: "3/3", partial: "2/3", zero: "0/3", unknownMax: "2", ungraded: "" };

export function OverlayAppearance({ preferences }: { preferences: Preferences }) {
  const t = OVERLAY_APPEARANCE_STRINGS[currentAppLanguage()];
  return <section className="overlay-appearance" data-testid="overlay-palette">
    <div className="section-head"><h2>{t.title}</h2>
      <button type="button" className="secondary-button" data-testid="overlay-reset-all" onClick={preferences.resetAll}>{t.resetAll}</button>
    </div>
    <p className="panel-note">{t.description}</p>
    <div className="overlay-palette-grid">
      {OVERLAY_STATES.map(kind => {
        const style = preferences.palette[kind], id = "overlay-" + kind;
        return <fieldset key={kind} className="overlay-style" data-testid={"overlay-style-" + kind}>
          <legend>{t.states[kind]}</legend>
          <div className="overlay-style-preview" aria-label={t.preview}>
            <div className="overlay-paper-lines" aria-hidden="true"><i/><i/><i/></div>
            <div className="pdf-overlay-box" data-mark={kind === "ungraded" ? undefined : kind}>
              {kind !== "ungraded" && <span className="pdf-overlay-mark">{SAMPLE_SCORES[kind]} · {t.states[kind]}</span>}
            </div>
          </div>
          <div className="overlay-style-controls">
            <ColourField id={id + "-border"} label={t.border} hexLabel={t.hex} value={style.border} change={border => preferences.change(kind, { border })} />
            <OpacityField id={id + "-border-opacity"} label={t.borderOpacity} value={style.borderOpacity} change={borderOpacity => preferences.change(kind, { borderOpacity })} />
            <ColourField id={id + "-fill"} label={t.fill} hexLabel={t.hex} value={style.fill} change={fill => preferences.change(kind, { fill })} />
            <OpacityField id={id + "-fill-opacity"} label={t.fillOpacity} value={style.fillOpacity} change={fillOpacity => preferences.change(kind, { fillOpacity })} />
          </div>
          <button type="button" className="secondary-button" data-testid={id + "-reset"} onClick={() => preferences.reset(kind)}>{t.reset}</button>
        </fieldset>;
      })}
    </div>
  </section>;
}
