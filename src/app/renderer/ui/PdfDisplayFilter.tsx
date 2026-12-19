import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import { MAX_PDF_SATURATION, MAX_PDF_CONTRAST, updatePdfDisplay, usePdfDisplayPreferences } from "./pdf-display-filter.js";
import "./pdf-display-filter.css";

export function PdfDisplayFilter() {
  const S = APP_STRINGS[currentAppLanguage()];
  const { invert, saturation, contrast } = usePdfDisplayPreferences();
  return <details className="pdf-filter-disclosure" open>
    <summary>{S["viewer.filter"]}</summary>
    <fieldset className="pdf-display-filter" aria-label={S["viewer.filter"]}>
    <label className="pdf-display-filter-invert">
      <span>{S["viewer.invert"]}</span>
      <input type="checkbox" checked={invert} onChange={event => updatePdfDisplay({ invert: event.currentTarget.checked })} />
    </label>
    <label className="pdf-display-filter-saturation">
      <span>{S["viewer.saturation"]} <span className="pdf-display-filter-value" aria-hidden="true">{saturation}%</span></span>
      <input type="range" min={0} max={MAX_PDF_SATURATION} step={1} value={saturation} onChange={event => updatePdfDisplay({ saturation: event.currentTarget.valueAsNumber })} />
    </label>
    <label className="pdf-display-filter-saturation">
      <span>{S["viewer.contrast"]} <span className="pdf-display-filter-value" aria-hidden="true">{contrast}%</span></span>
      <input type="range" min={0} max={MAX_PDF_CONTRAST} step={1} value={contrast} onChange={event => updatePdfDisplay({ contrast: event.currentTarget.valueAsNumber })} />
    </label>
  </fieldset></details>;
}
