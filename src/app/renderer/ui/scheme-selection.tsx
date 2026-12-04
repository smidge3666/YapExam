import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Criterion, SchemeContent, SchemePreview, SchemeRead, SchemeRegion, ScoringRule } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { AnswerAddress } from "@shared/voice.js";
import { schemePdfUrl } from "@shared/pdf-viewer.js";
import { AnalysisRasteriser } from "../analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "../analysis-renderer-config.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import { currentAppLanguage, SCHEME_REPAIR_STRINGS, type AppLanguage } from "../i18n.js";
import { scopeLabel } from "./mark-display.js";

export const schemeStrings = (language: AppLanguage) => SCHEME_REPAIR_STRINGS[language];

/** Edited rows cannot retain a part assignment extracted for different content. */
export function editCriterion(criterion: Criterion, update: Partial<Pick<Criterion, "text" | "marks">>): Criterion {
  const next = { ...criterion, ...update };
  if (next.text !== criterion.text || next.marks !== criterion.marks) delete next.scope;
  return next;
}

type Corner = { page: number; x: number; y: number };
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

/** A drag defines one horizontal band, clipped to each consecutive PDF page. */
export function regionsBetween(a: Corner, b: Corner): SchemeRegion[] {
  const [start, end] = a.page < b.page || (a.page === b.page && a.y <= b.y) ? [a, b] : [b, a];
  const left = Math.min(a.x, b.x);
  const width = Math.abs(a.x - b.x);
  if (width < 0.005) return [];
  const regions: SchemeRegion[] = [];
  for (let page = start.page; page <= end.page; page++) {
    const top = page === start.page ? start.y : 0;
    const bottom = page === end.page ? end.y : 1;
    if (bottom > top) regions.push({ pageNumber: page, box: [left, top, width, bottom - top] });
  }
  return regions;
}

export interface SchemeSelectionProps {
  enabled: boolean;
  regions: readonly SchemeRegion[];
  onSelect: (regions: SchemeRegion[]) => void;
  onCancel: () => void;
}

/**
 * Page wrappers exist for the entire document even when PDF.js has released their canvases.
 * Keep only normalized coordinates and draw separate, noninteractive marks on those wrappers.
 */
export function useSchemeSelection(
  host: RefObject<HTMLDivElement | null>,
  props: SchemeSelectionProps | undefined,
  pages: readonly unknown[],
) {
  const latest = useRef(props);
  latest.current = props;
  const enabled = props?.enabled ?? false;
  const regions = props?.regions;
  useLayoutEffect(() => {
    if (!props) return;
    const scroll = host.current?.querySelector<HTMLDivElement>(".pdf-scroll");
    if (!scroll) return;
    const wrappers = () => [...scroll.querySelectorAll<HTMLDivElement>(".pdf-page")];
    const pageNumber = (node: HTMLElement) => Number(node.dataset.page);
    const removeMarks = () => scroll.querySelectorAll(".scheme-region-mark,.scheme-keyboard-cursor").forEach(node => node.remove());
    const paint = (areas: readonly SchemeRegion[], cursor?: Corner) => {
      removeMarks();
      const byPage = new Map(wrappers().map(node => [pageNumber(node), node]));
      for (const region of areas) {
        const node = byPage.get(region.pageNumber);
        if (!node) continue;
        const mark = document.createElement("div");
        mark.className = "scheme-region-mark";
        mark.setAttribute("aria-hidden", "true");
        const [x, y, w, h] = region.box;
        Object.assign(mark.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
        node.append(mark);
      }
      if (cursor) {
        const mark = document.createElement("div");
        mark.className = "scheme-keyboard-cursor";
        mark.style.left = `${cursor.x * 100}%`;
        mark.style.top = `${cursor.y * 100}%`;
        mark.setAttribute("aria-hidden", "true");
        byPage.get(cursor.page)?.append(mark);
      }
    };
    paint(regions ?? []);
    if (!enabled) return removeMarks;

    let anchor: Corner | null = null;
    let pointer: { id: number; x: number; y: number } | null = null;
    let keyboard: Corner | null = null;
    let frame = 0;
    let previousTime = 0;
    const locate = (x: number, y: number, requireInside = false): Corner | null => {
      let best: { page: number; rect: DOMRect; distance: number } | undefined;
      for (const node of wrappers()) {
        const rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        if (requireInside && (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom)) continue;
        const distance = Math.max(rect.top - y, y - rect.bottom, 0);
        if (!best || distance < best.distance) best = { page: pageNumber(node), rect, distance };
        if (!distance) break;
      }
      return best ? { page: best.page, x: clamp((x - best.rect.left) / best.rect.width), y: clamp((y - best.rect.top) / best.rect.height) } : null;
    };
    const endAtPointer = () => {
      if (!pointer || !anchor) return [];
      const bounds = scroll.getBoundingClientRect();
      const corner = locate(pointer.x, clamp(pointer.y, bounds.top + 1, bounds.bottom - 1));
      return corner ? regionsBetween(anchor, corner) : [];
    };
    const tick = (now: number) => {
      if (!pointer) return;
      const bounds = scroll.getBoundingClientRect();
      const edge = Math.min(32, bounds.height / 4);
      const above = clamp((bounds.top + edge - pointer.y) / edge);
      const below = clamp((pointer.y - bounds.bottom + edge) / edge);
      const elapsed = previousTime ? Math.min(50, now - previousTime) : 16;
      previousTime = now;
      const dy = (below - above) * elapsed * 1.05;
      if (dy) scroll.scrollTop += dy;
      paint(endAtPointer());
      frame = requestAnimationFrame(tick);
    };
    const stopPointer = () => {
      const id = pointer?.id;
      pointer = null;
      cancelAnimationFrame(frame);
      previousTime = 0;
      if (id !== undefined && scroll.hasPointerCapture(id)) scroll.releasePointerCapture(id);
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || pointer) return;
      const start = locate(event.clientX, event.clientY, true);
      if (!start) return;
      event.preventDefault();
      scroll.focus({ preventScroll: true });
      keyboard = null;
      anchor = start;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      scroll.setPointerCapture(event.pointerId);
      frame = requestAnimationFrame(tick);
    };
    const move = (event: PointerEvent) => {
      if (pointer?.id !== event.pointerId) return;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const finish = (event: PointerEvent) => {
      if (pointer?.id !== event.pointerId) return;
      move(event);
      const selected = endAtPointer();
      stopPointer();
      anchor = null;
      paint(selected);
      if (selected.length) latest.current?.onSelect(selected);
    };
    const cancelPointer = () => {
      if (!pointer) return;
      stopPointer();
      anchor = null;
      paint(latest.current?.regions ?? []);
    };
    const showKeyboard = () => {
      if (!keyboard) return;
      const node = wrappers().find(node => pageNumber(node) === keyboard!.page);
      if (node) {
        const rect = node.getBoundingClientRect();
        const bounds = scroll.getBoundingClientRect();
        const y = rect.top + rect.height * keyboard.y;
        const x = rect.left + rect.width * keyboard.x;
        if (y < bounds.top + 18) scroll.scrollTop -= bounds.top + 18 - y;
        if (y > bounds.bottom - 18) scroll.scrollTop += y - bounds.bottom + 18;
        if (x < bounds.left + 18) scroll.scrollLeft -= bounds.left + 18 - x;
        if (x > bounds.right - 18) scroll.scrollLeft += x - bounds.right + 18;
      }
      paint(anchor ? regionsBetween(anchor, keyboard) : [], keyboard);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); stopPointer(); latest.current?.onCancel(); return; }
      if (pointer || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Enter"].includes(event.key)) return;
      event.preventDefault();
      const bounds = scroll.getBoundingClientRect();
      keyboard ??= locate(bounds.left + bounds.width / 2, bounds.top + Math.min(100, bounds.height / 2));
      if (!keyboard) return;
      if (event.key === "Enter") {
        if (!anchor) anchor = { ...keyboard };
        else {
          const selected = regionsBetween(anchor, keyboard);
          if (selected.length) { anchor = null; latest.current?.onSelect(selected); return; }
        }
      } else {
        const step = event.shiftKey ? 0.1 : 0.025;
        if (event.key === "ArrowLeft") keyboard.x = clamp(keyboard.x - step);
        if (event.key === "ArrowRight") keyboard.x = clamp(keyboard.x + step);
        if (event.key === "ArrowUp") keyboard.y -= step;
        if (event.key === "ArrowDown") keyboard.y += step;
        if (event.key === "PageUp") keyboard.y -= 1;
        if (event.key === "PageDown") keyboard.y += 1;
        const total = wrappers().length;
        if (keyboard.y < 0 && keyboard.page > 1) { keyboard.page--; keyboard.y += 1; }
        if (keyboard.y > 1 && keyboard.page < total) { keyboard.page++; keyboard.y -= 1; }
        keyboard.y = clamp(keyboard.y);
      }
      showKeyboard();
    };
    scroll.classList.add("scheme-selecting");
    scroll.tabIndex = 0;
    scroll.setAttribute("aria-description", schemeStrings(currentAppLanguage()).keyboard);
    scroll.addEventListener("pointerdown", down);
    scroll.addEventListener("pointermove", move);
    scroll.addEventListener("pointerup", finish);
    scroll.addEventListener("pointercancel", cancelPointer);
    scroll.addEventListener("lostpointercapture", cancelPointer);
    scroll.addEventListener("keydown", key);
    scroll.focus({ preventScroll: true });
    return () => {
      stopPointer();
      removeMarks();
      scroll.classList.remove("scheme-selecting");
      scroll.removeAttribute("tabindex");
      scroll.removeAttribute("aria-description");
      scroll.removeEventListener("pointerdown", down);
      scroll.removeEventListener("pointermove", move);
      scroll.removeEventListener("pointerup", finish);
      scroll.removeEventListener("pointercancel", cancelPointer);
      scroll.removeEventListener("lostpointercapture", cancelPointer);
      scroll.removeEventListener("keydown", key);
    };
  }, [host, enabled, regions, pages, Boolean(props)]);
}

type Piece = SchemeRead["pieces"][number];
const REPAIR_LONG_EDGE = 1600;
// Bound retained preview images to the same size as one manual request.
const REPAIR_BYTES_CAP = 3_000_000;
class SelectionTooLarge extends Error {}

async function renderPieces(address: AnswerAddress, regions: SchemeRegion[], cancelled: () => boolean): Promise<Piece[]> {
  const rasteriser = new AnalysisRasteriser({
    maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels,
    canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes,
  });
  // Join the same PDF removal barrier as the visible viewer.
  const close = pdfSlotReaders.register(`${address.subjectId}/${address.sessionId}/scheme`, () => rasteriser.dispose());
  if (!close) throw new Error("Scheme reader unavailable");
  try {
    await rasteriser.open(schemePdfUrl(address));
    const result: Piece[] = [];
    let bytes = 0;
    for (const region of regions) {
      if (cancelled()) break;
      const piece = await rasteriser.renderRegion(region, REPAIR_LONG_EDGE);
      bytes += piece.bytes.byteLength;
      if (bytes > REPAIR_BYTES_CAP) throw new SelectionTooLarge();
      result.push(piece);
    }
    return result;
  } finally {
    await close();
  }
}

function pageLabel(pages: readonly number[]) {
  return pages.length > 1 && pages.every((page, index) => page === pages[0]! + index)
    ? `${pages[0]}–${pages[pages.length - 1]}` : pages.join(", ");
}

function PiecePreviews({ pieces, label }: { pieces: readonly Piece[]; label: (page: number) => string }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    // The existing renderer CSP allows data images, not blob image URLs.
    let active = true;
    const readers = pieces.map(() => new FileReader());
    setUrls([]);
    void Promise.all(pieces.map((piece, i) => new Promise<string>((resolve, reject) => {
      const reader = readers[i]!;
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reader.onabort = reject;
      reader.readAsDataURL(new Blob([piece.bytes], { type: "image/png" }));
    }))).then(next => { if (active) setUrls(next); }, () => undefined);
    return () => {
      active = false;
      readers.forEach(reader => { if (reader.readyState === FileReader.LOADING) reader.abort(); });
    };
  }, [pieces]);
  return <div className="scheme-piece-previews">{pieces.map((piece, index) => <figure key={piece.pageNumber}>
    <figcaption>{label(piece.pageNumber)}</figcaption>
    {urls[index] && <img src={urls[index]} alt={label(piece.pageNumber)} />}
  </figure>)}</div>;
}

export function useSchemeRepair({
  address, unit, onChanged, onClose, blocked, onError,
}: {
  address: AnswerAddress; unit: GradableUnit;
  onChanged: () => Promise<void>; onClose: () => void;
  blocked: boolean; onError: (message: string) => void;
}) {
  const t = schemeStrings(currentAppLanguage());
  const [selecting, setSelecting] = useState(false);
  const [regions, setRegions] = useState<SchemeRegion[] | null>(null);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [preview, setPreview] = useState<SchemePreview | null>(null);
  const [busy, setBusy] = useState<"crop" | "read" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const revision = useRef(0);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; revision.current++; }; }, []);
  const isCurrent = (id: number) => active.current && id === revision.current;
  const reset = () => {
    revision.current++;
    setRegions(null); setPieces([]); setPreview(null); setBusy(null); setError(null); setSelecting(false);
  };
  const select = () => {
    reset();
    setRegions([]);
    setSelecting(true);
  };
  const onSelect = async (selected: SchemeRegion[]) => {
    const id = ++revision.current;
    setSelecting(false); setRegions(selected); setPreview(null); setPieces([]); setError(null); setBusy("crop");
    try {
      const rendered = await renderPieces(address, selected, () => !isCurrent(id));
      if (!isCurrent(id)) return;
      if (rendered.length !== selected.length) throw new Error("Incomplete selection");
      setPieces(rendered);
    } catch (cause) {
      if (isCurrent(id)) {
        const message = cause instanceof SelectionTooLarge ? t.tooLarge : t.renderError;
        setError(message);
        onError(message);
      }
    } finally {
      if (isCurrent(id)) setBusy(null);
    }
  };
  const read = async () => {
    if (blocked || busy || !pieces.length || pieces.length !== regions?.length) return;
    const id = ++revision.current;
    setBusy("read"); setError(null); setPreview(null);
    try {
      const result = await window.harness["schemeRepair:read"]({ ...address, pieces });
      if (!isCurrent(id)) return;
      if (result.ok) setPreview(result.value);
      else setError(`${t.readError} ${result.error.message}`);
    } catch {
      if (isCurrent(id)) setError(t.readError);
    } finally {
      if (isCurrent(id)) setBusy(null);
    }
  };
  const edit = (update: Partial<SchemeContent>) => setPreview(old => old ? { ...old, content: { ...old.content, ...update } } : null);
  const validMark = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1000;
  const valid = !!preview && preview.content.criteria.length > 0 && preview.content.criteria.length <= 256 &&
    preview.content.criteria.every(c => !!c.text.trim() && c.text.length <= 16000 && validMark(c.marks)) &&
    (preview.content.schemeMaxMarks === null || validMark(preview.content.schemeMaxMarks)) &&
    (preview.content.scoringRule !== "any_k_of_n" || !!preview.content.selectionInstruction?.trim());
  const save = async (restore: boolean) => {
    if (blocked || busy || (!restore && (!preview || !valid))) return;
    const id = ++revision.current;
    setBusy("save"); setError(null);
    try {
      const result = restore
        ? await window.harness["schemeRepair:restore"](address)
        : await window.harness["schemeRepair:apply"]({ ...address, previewId: preview!.previewId, content: preview!.content });
      if (!result.ok) { if (isCurrent(id)) setError(result.error.message); return; }
      // The mutation was committed, so refresh the authoritative views even if this pane has closed.
      await onChanged();
      if (isCurrent(id)) { reset(); setChanged(true); }
    } catch {
      if (isCurrent(id)) setError(t.failed);
    } finally {
      if (isCurrent(id)) setBusy(null);
    }
  };
  const saved = unit.manualScheme;
  const sourcePages = saved ? saved.regions.map(region => region.pageNumber) : unit.schemePages ?? [];
  const selection: SchemeSelectionProps = {
    enabled: selecting && !blocked, regions: regions ?? saved?.regions ?? EMPTY_REGIONS,
    onSelect: selected => void onSelect(selected), onCancel: reset,
  };
  const controls = <section className="scheme-repair" aria-label={t.title(unit.unitId)}>
    <header><strong>{t.title(unit.unitId)}</strong><span>{saved ? t.manual(pageLabel(sourcePages)) : sourcePages.length ? t.automatic(pageLabel(sourcePages)) : t.unlinked}</span></header>
    <div className="scheme-repair-actions">
      <button type="button" className="secondary-button" disabled={blocked || busy === "save" || selecting} onClick={select}>{regions ? t.redraw : t.select}</button>
      <button type="button" className="secondary-button" disabled={blocked || !!busy || !pieces.length || !!preview} onClick={() => void read()}>{t.read}</button>
      {saved && <button type="button" className="secondary-button" disabled={blocked || !!busy} onClick={() => void save(true)}>{t.restore}</button>}
      <button type="button" className="secondary-button" disabled={busy === "save"} onClick={() => { reset(); onClose(); }}>{t.cancel}</button>
    </div>
    {blocked && <p role="status">{t.blocked}</p>}
    {selecting && !blocked && <p role="status">{t.guidance}</p>}
    {busy && <p role="status">{busy === "crop" ? t.rendering : busy === "read" ? t.reading : t.saving}</p>}
    {error && <p role="alert" className="scheme-repair-error">{error}</p>}
    {changed && <p role="status">{t.gradeAgain}</p>}
    <div className="scheme-repair-detail">
      {!!pieces.length && <PiecePreviews pieces={pieces} label={t.selectionPage} />}
      {preview ? <fieldset className="scheme-edit-preview" disabled={!!busy || blocked}>
        <legend>{t.preview}</legend>
        {(unit.questionScope || preview.content.criteria.some(c => c.scope !== undefined)) && <p className="field-note">{t.scopeNote}</p>}
        {preview.content.criteria.map((criterion, index) => <div className="scheme-criterion-edit" key={index}>
          <label>{t.criterion} {index + 1}{(unit.questionScope || criterion.scope !== undefined) && <span data-testid="criterion-scope" className="field-note"> · {t.scope}: {scopeLabel(criterion.scope, currentAppLanguage())}</span>}<textarea aria-label={`${t.criterion} ${index + 1}`} value={criterion.text} onChange={e => edit({ criteria: preview.content.criteria.map((c, i) => i === index ? editCriterion(c, { text: e.target.value }) : c) })} /></label>
          <label>{t.criterionMarks}<input aria-label={`${t.criterionMarks} ${index + 1}`} type="number" min="0" max="1000" step="any" value={Number.isFinite(criterion.marks) ? criterion.marks : ""} onChange={e => edit({ criteria: preview.content.criteria.map((c, i) => i === index ? editCriterion(c, { marks: e.target.value === "" ? NaN : Number(e.target.value) }) : c) })} /></label>
          <button type="button" className="secondary-button" aria-label={`${t.remove} ${index + 1}`} onClick={() => edit({ criteria: preview.content.criteria.filter((_, i) => i !== index) })}>×</button>
        </div>)}
        <button type="button" className="secondary-button" onClick={() => {
          const used = new Set(preview.content.criteria.map(c => c.id));
          let i = 1;
          while (used.has(`manual-${i}`)) i++;
          edit({ criteria: [...preview.content.criteria, { id: `manual-${i}`, text: "", marks: 1 }] });
        }}>{t.add}</button>
        <label>{t.rule}<select aria-label={t.rule} value={preview.content.scoringRule} onChange={e => edit({ scoringRule: e.target.value as ScoringRule })}>
          {Object.entries(t.rules).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select></label>
        <label>{t.instruction}<textarea aria-label={t.instruction} value={preview.content.selectionInstruction ?? ""} onChange={e => edit({ selectionInstruction: e.target.value || null })} /></label>
        <label>{t.maximum}<input aria-label={t.maximum} type="number" min="0" max="1000" step="any" value={preview.content.schemeMaxMarks ?? ""} onChange={e => edit({ schemeMaxMarks: e.target.value === "" ? null : Number(e.target.value) })} /></label>
        <button type="button" className="primary-button" disabled={!valid} onClick={() => void save(false)}>{t.apply(unit.unitId)}</button>
        {!valid && <p role="status">{t.invalid}</p>}
      </fieldset> : !regions && <details open><summary>{t.current}</summary>
        <p>{t.rules[unit.scoringRule]} · {t.maximum}: {unit.schemeMaxMarks ?? "—"}</p>
        {unit.selectionInstruction && <p>{unit.selectionInstruction}</p>}
        {unit.criteria.length ? <ul>{unit.criteria.map((criterion, i) => <li key={i}>{criterion.text} ({criterion.marks}){(unit.questionScope || criterion.scope !== undefined) && <> · {t.scope}: {scopeLabel(criterion.scope, currentAppLanguage())}</>}</li>)}</ul> : <p>{t.noCriteria}</p>}
      </details>}
    </div>
  </section>;
  return { selection, controls, targetPage: sourcePages[0] };
}

const EMPTY_REGIONS: SchemeRegion[] = [];
