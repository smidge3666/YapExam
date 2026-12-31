import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { parsePageRange } from "@shared/page-range.js";
import { pdfUrl } from "@shared/pdf-viewer.js";
import type { PdfSlot, SessionSummary } from "@shared/types.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import { AnalysisRasteriser } from "../analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG as C } from "../analysis-renderer-config.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";

interface PickerProps {
  session: SessionSummary;
  draft: Record<PdfSlot, string>;
  onChange: (slot: PdfSlot, value: string) => void;
  error: string | null;
  disabled: boolean;
}

export function PagePicker({ session, draft, onChange, error, disabled }: PickerProps) {
  const [slot, setSlot] = useState<PdfSlot>("question");
  const t = APP_STRINGS[currentAppLanguage()];
  const hash = slot === "question" ? session.questionPdf?.sha256 : session.schemePdf?.sha256;
  const scroll = useRef({ question: 0, scheme: 0 });
  const slotError = error?.startsWith(`${slot}:`) || error?.startsWith(`${slot} pages:`);
  const ms = currentAppLanguage() === "ms";
  return <div className="analysis-ranges">
    <div className="page-picker-sources">
      {(["question", "scheme"] as const).map(source =>
        <button key={source} type="button" aria-pressed={slot === source} onClick={() => setSlot(source)}
          disabled={disabled} autoFocus={source === "question"}>{t[`session.slot.${source}`]}</button>)}
    </div>
    <div className="page-picker-range">
      <input aria-label={t["session.pages.label"](t[`session.slot.${slot}`])} aria-invalid={slotError || undefined}
        placeholder={ms ? "Semua halaman" : "All pages"} disabled={disabled} value={draft[slot]}
        onChange={event => onChange(slot, event.target.value)} />
      <button type="button" className="secondary-button" disabled={disabled || !draft[slot]} onClick={() => onChange(slot, "")}>
        {ms ? "Pilih semua" : "Select all"}
      </button>
    </div>
    {error && <div className="inline-error" role="alert">{t["session.pages.invalid"](error)}</div>}
    <PageGrid key={`${session.id}/${slot}/${hash}`} subjectId={session.subjectId} sessionId={session.id}
      slot={slot} scroll={scroll.current} disabled={disabled} value={draft[slot]} onChange={value => onChange(slot, value)} />
  </div>;
}

// Empty text means all pages. Never let dropping the last page widen the selection.
function togglePage(selected: Set<number>, page: number, count: number) {
  const next = new Set(selected);
  if (!next.delete(page)) next.add(page);
  if (!next.size) return null;
  if (next.size === count) return "";
  const ranges: string[] = [];
  for (let n = 1; n <= count; n++) {
    if (!next.has(n)) continue;
    const start = n;
    while (next.has(n + 1)) n++;
    ranges.push(n === start ? String(n) : `${start}-${n}`);
  }
  return ranges.join(", ");
}

interface GridProps {
  subjectId: string;
  sessionId: string;
  slot: PdfSlot;
  value: string;
  disabled: boolean;
  scroll: Record<PdfSlot, number>;
  onChange: (value: string) => void;
}

function PageGrid({ subjectId, sessionId, slot, scroll, disabled, value, onChange }: GridProps) {
  const ms = currentAppLanguage() === "ms";
  const label = APP_STRINGS[currentAppLanguage()][`session.slot.${slot}`];
  const [reader, setReader] = useState<{ raster: AnalysisRasteriser; count: number } | null>();
  const [images, setImages] = useState(new Map<number, string | null>());
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stopped = false;
    const raster = new AnalysisRasteriser({ maxImagePixels: C.pdfJsMaxImagePixels, canvasAreaBytes: C.pdfJsCanvasAreaBytes });
    const close = pdfSlotReaders.register(`${subjectId}/${sessionId}/${slot}`, async () => {
      stopped = true;
      await raster.dispose();
    });
    if (!close) { setReader(null); return; }
    void raster.open(pdfUrl(slot, { subjectId, sessionId })).then(count => {
      if (!stopped) setReader({ raster, count });
    }, () => { if (!stopped) setReader(null); });
    return () => { stopped = true; void close().catch(() => undefined); };
  }, [subjectId, sessionId, slot]);

  // Keep each document at its own scroll position when switching PDFs.
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    element.scrollTop = scroll[slot];
    return () => { scroll[slot] = element.scrollTop; };
  }, [reader, scroll, slot]);

  // Render only nearby pages, one at a time. Skip queued pages scrolled out of view.
  useEffect(() => {
    if (!reader || !grid.current) return;
    const nearby = new Set<number>();
    const urls = new Map<number, string | null>();
    let tail = Promise.resolve();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const page = Number((entry.target as HTMLElement).dataset.page);
        if (!entry.isIntersecting) {
          nearby.delete(page);
          if (urls.delete(page)) setImages(new Map(urls));
          continue;
        }
        nearby.add(page);
        tail = tail.then(async () => {
          if (!nearby.has(page) || urls.has(page)) return;
          try {
            const image = await reader.raster.renderThumbnail(page);
            if (!nearby.has(page)) return;
            urls.set(page, image);
          } catch {
            if (!nearby.has(page)) return;
            urls.set(page, null);
          }
          setImages(new Map(urls));
        });
      }
    }, { root: grid.current, rootMargin: "180px 0px" });
    for (const tile of grid.current.children) observer.observe(tile);
    return () => {
      observer.disconnect();
      nearby.clear();
    };
  }, [reader, slot]);

  if (reader === undefined) return <p role="status">{ms ? "Memuatkan halaman…" : "Loading pages…"}</p>;
  if (!reader) return <p role="status">{ms ? "Pratonton tidak tersedia. Taip julat halaman." : "Previews unavailable. Type a page range above."}</p>;
  const { count } = reader;
  const parsed = parsePageRange(value.trim() || null, count);
  const selected = new Set(parsed.ok ? parsed.pages : []);
  return <div ref={grid} className="page-picker-grid">
    {Array.from({ length: count }, (_, index) => {
      const page = index + 1;
      const included = selected.has(page);
      const image = images.get(page);
      return <button key={page} type="button" data-page={page} aria-pressed={included}
        aria-label={`${label} ${ms ? "halaman" : "page"} ${page}`}
        disabled={disabled || !parsed.ok || (included && selected.size === 1)}
        onClick={() => {
          const next = togglePage(selected, page, count);
          if (next !== null) onChange(next);
        }}>
        <span className="page-picker-preview">{image ? <img src={image} alt="" /> :
          image === null ? (ms ? "Tiada pratonton" : "No preview") : "…"}</span>
        <span className="page-picker-caption"><span aria-hidden="true">{included ? "✓" : ""}</span>{page}</span>
      </button>;
    })}
  </div>;
}
