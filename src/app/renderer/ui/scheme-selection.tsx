import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { SchemeContent, SchemeEdit, SchemeRead, SchemeRegion } from "@shared/analysis.js";
import { availableChoices, type GradableUnit } from "@shared/gradable-unit.js";
import type { AnswerAddress } from "@shared/voice.js";
import { questionPdfUrl, schemePdfUrl } from "@shared/pdf-viewer.js";
import { AnalysisRasteriser } from "../analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "../analysis-renderer-config.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import { currentAppLanguage, SCHEME_REPAIR_STRINGS, type AppLanguage } from "../i18n.js";
import { isMobile } from "../mobile-lifecycle.js";
import { allocationLine } from "./mark-display.js";
import { SchemeMarkdown, UnitScheme } from "./SchemeMarkdown.js";

export const schemeStrings = (language: AppLanguage) => SCHEME_REPAIR_STRINGS[language];

/** Match the main process's confirmation guard; an edit of the scheme's own transcription is allowed. */
export function maximumConfirmationRequired(marks: GradableUnit["marks"], maximum: number | null | undefined,
  manualQuestionMaximum: number | null = null): boolean {
  return marks?.status === "conflict" || (maximum != null &&
    [marks?.questionMaximum ?? manualQuestionMaximum, marks?.childrenMaximum].some(value => value != null && value !== maximum));
}

export function validSchemeEdit(content: SchemeContent, conflict: boolean, confirmed: boolean): boolean {
  const maximum = content.schemeMaxMarks;
  return !!content.schemeText.trim() && content.schemeText.length <= 128000 &&
    new TextEncoder().encode(content.schemeText).byteLength <= 512000 &&
    (maximum === null || (Number.isSafeInteger(maximum) && maximum >= 0 && maximum <= 1000)) &&
    (!conflict || (maximum !== null && confirmed));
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
    if (!isMobile()) scroll.setAttribute("aria-description", schemeStrings(currentAppLanguage()).keyboard);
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

export async function renderPieces(address: Pick<AnswerAddress, "subjectId" | "sessionId">, regions: SchemeRegion[], cancelled: () => boolean, slot: "question" | "scheme" = "scheme"): Promise<Piece[]> {
  const rasteriser = new AnalysisRasteriser({
    maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels,
    canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes,
  });
  // Join the same PDF removal barrier as the visible viewer.
  const close = pdfSlotReaders.register(`${address.subjectId}/${address.sessionId}/${slot}`, () => rasteriser.dispose());
  if (!close) throw new Error("Scheme reader unavailable");
  try {
    await rasteriser.open(slot === "question" ? questionPdfUrl(address) : schemePdfUrl(address));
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

export function PiecePreviews({ pieces, label }: { pieces: readonly Piece[]; label: (page: number) => string }) {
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
  address, unit, hasPdf, onChanged, onClose, blocked, onError,
}: {
  address: AnswerAddress; unit: GradableUnit; hasPdf: boolean;
  onChanged: () => Promise<void>; onClose: () => void;
  blocked: boolean; onError: (message: string) => void;
}) {
  const t = schemeStrings(currentAppLanguage());
  const [selecting, setSelecting] = useState(false);
  const [regions, setRegions] = useState<SchemeRegion[] | null>(null);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [preview, setPreview] = useState<SchemeEdit | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"crop" | "read" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const revision = useRef(0);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; revision.current++; }; }, []);
  const isCurrent = (id: number) => active.current && id === revision.current;
  const reset = () => {
    revision.current++;
    setRegions(null); setPieces([]); setPreview(null); setConfirmed(false); setBusy(null); setError(null); setSelecting(false);
  };
  const select = () => {
    reset();
    setRegions([]);
    setSelecting(true);
  };
  const onSelect = async (selected: SchemeRegion[]) => {
    const id = ++revision.current;
    setSelecting(false); setRegions(selected); setPreview(null); setConfirmed(false); setPieces([]); setError(null); setBusy("crop");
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
  // A manually added question may have a printed allocation before its first rubric.
  const manualQuestionMaximum = unit.structureRevision && unit.manualQuestion?.contextComplete
    ? unit.manualQuestion.content.questionMarks : null;
  const openEditor = () => {
    if (blocked || busy) return;
    reset();
    const structureRevision = unit.structureRevision ?? unit.legacySchemeRevision;
    if (!structureRevision) { setError(t.failed); return; }
    setPreview({
      entry: unit.choice ? "choice" : "text", structureRevision,
      content: {
        schemeText: unit.choice ? unit.choice.key?.id ?? "" : unit.rubric?.schemeText ?? "",
        schemeMaxMarks: unit.marks?.schemeMaximum ?? unit.marks?.questionMaximum ?? manualQuestionMaximum ?? unit.marks?.childrenMaximum ?? null,
      },
    });
  };
  const read = async () => {
    if (blocked || busy || !pieces.length || pieces.length !== regions?.length) return;
    const id = ++revision.current;
    setBusy("read"); setError(null); setPreview(null); setConfirmed(false);
    try {
      const result = await window.harness["schemeRepair:read"]({ ...address, pieces });
      if (!isCurrent(id)) return;
      if (result.ok) setPreview({ previewId: result.value.previewId, content: result.value.content });
      else setError(`${t.readError} ${result.error.message}`);
    } catch {
      if (isCurrent(id)) setError(t.readError);
    } finally {
      if (isCurrent(id)) setBusy(null);
    }
  };
  const edit = (update: Partial<SchemeContent>) => {
    setConfirmed(false);
    setPreview(old => old ? { ...old, content: { ...old.content, ...update } } : null);
  };
  const conflict = maximumConfirmationRequired(unit.marks, preview?.content.schemeMaxMarks, manualQuestionMaximum);
  const valid = !!preview && validSchemeEdit(preview.content, conflict, confirmed);
  const save = async (restore: boolean) => {
    if (blocked || busy || (!restore && (!preview || !valid))) return;
    const id = ++revision.current;
    setBusy("save"); setError(null);
    try {
      const result = restore
        ? await window.harness["schemeRepair:restore"](address)
        : await window.harness["schemeRepair:apply"]({ ...address, ...preview!, confirmMaximumConflict: confirmed });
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
  const displayLabel = unit.printedUnitId ?? unit.unitId;
  const direct = !!preview?.entry;
  const controls = <section className="scheme-repair" data-standalone={!hasPdf || undefined} aria-label={t.title(displayLabel)}>
    <header><strong>{t.title(displayLabel)}</strong><span>{saved?.entry ? t.direct : saved ? t.manual(pageLabel(sourcePages)) : sourcePages.length ? t.automatic(pageLabel(sourcePages)) : t.unlinked}</span></header>
    <div className="scheme-repair-actions">
      <button type="button" className="secondary-button" disabled={blocked || !!busy || direct} onClick={openEditor}>{unit.choice ? t.pick : t.write}</button>
      {hasPdf && <button type="button" className="secondary-button" disabled={blocked || busy === "save" || selecting} onClick={select}>{regions ? t.redraw : t.select}</button>}
      {hasPdf && <button type="button" className="secondary-button" disabled={blocked || !!busy || !pieces.length} onClick={() => void read()}>{t.read}</button>}
      {saved && <button type="button" className="secondary-button" disabled={blocked || !!busy} onClick={() => void save(true)}>{t.restore}</button>}
      <button type="button" className="secondary-button" data-mobile-back disabled={busy === "save"} onClick={() => { reset(); onClose(); }}>{t.cancel}</button>
    </div>
    {blocked && <p role="status">{t.blocked}</p>}
    {selecting && !blocked && <p role="status">{t.guidance}{!isMobile() && " " + t.keyboardGuidance}</p>}
    {busy && <p role="status">{busy === "crop" ? t.rendering : busy === "read" ? t.reading : t.saving}</p>}
    {error && <p role="alert" className="scheme-repair-error">{error}</p>}
    {changed && <p role="status">{t.gradeAgain}</p>}
    <div className="scheme-repair-detail">
      {!!pieces.length && <PiecePreviews pieces={pieces} label={t.selectionPage} />}
      {preview ? <fieldset className="scheme-edit-preview" disabled={!!busy || blocked}>
        <legend>{direct ? unit.choice ? t.pick : t.write : t.preview}</legend>
        {direct && unit.choice ? <div className="scheme-key-options">
          {availableChoices(unit.choice).map(id => <button key={id} type="button"
            aria-pressed={preview.content.schemeText === id}
            className={preview.content.schemeText === id ? "primary-button" : "secondary-button"}
            onClick={() => edit({ schemeText: id })}>{id}</button>)}
        </div> : <>
        <label>{t.markdown}<textarea aria-label={t.markdown} rows={10} value={preview.content.schemeText} onChange={e => edit({ schemeText: e.target.value })} /></label>
        <SchemeMarkdown source={preview.content.schemeText} />
        </>}
        <label>{t.maximum}<input aria-label={t.maximum} type="number" min="0" max="1000" step="1" value={preview.content.schemeMaxMarks ?? ""} onChange={e => edit({ schemeMaxMarks: e.target.value === "" ? null : Number(e.target.value) })} /></label>
        {unit.marks && <p>{allocationLine(unit.marks, currentAppLanguage())}</p>}
        {conflict && <label className="scheme-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t.confirmConflict}</label>}
        <button type="button" className="primary-button" disabled={!valid} onClick={() => void save(false)}>{t.apply(displayLabel)}</button>
        {!valid && <p role="status">{t.invalid}</p>}
      </fieldset> : !regions && <details open><summary>{t.current}</summary>
        {unit.marks && <p>{allocationLine(unit.marks, currentAppLanguage())}</p>}
        <UnitScheme unit={unit} empty={t.noCriteria} />
      </details>}
    </div>
  </section>;
  return { selection, controls, targetPage: sourcePages[0] };
}

const EMPTY_REGIONS: SchemeRegion[] = [];
