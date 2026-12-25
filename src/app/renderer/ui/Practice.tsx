import { flagForAnki } from "../plugins/anki.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { playSound } from "./sound-effects.js";
import { feedback, gradeFeedback } from "./study-feedback.js";
import { encodeBase64 } from "@shared/base64.js";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { PracticeAsset, PracticeCard, PracticeDetail, PracticePreview } from "@shared/practice.js";
import { isFullPageEvidence, practiceVisualEvidenceReady } from "@shared/practice.js";
import type { PracticeRegion } from "@shared/practice.js";
import type { AnswerAddress } from "@shared/voice.js";
import { availableChoices, CHOICES, eligibleLocalChoice, isChoice, type Choice } from "@shared/gradable-unit.js";
import { questionPdfUrl } from "@shared/pdf-viewer.js";
import { AnalysisRasteriser } from "../analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "../analysis-renderer-config.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import type { Subject, SessionSummary } from "@shared/types.js";
import type { Box } from "@shared/analysis.js";
import { currentAppLanguage, PRACTICE_STRINGS } from "../i18n.js";
import { VoiceCapture, type CaptureView } from "../voice/capture.js";
import { practiceVoiceAdapter } from "./practice-voice.js";
import { practiceMaximum } from "./practice-marks.js";
import {
  cardSnippet,
  createPracticeSession,
  filterPracticeDeck,
  practiceSessionGroups,
  recordSessionOutcome,
  removeCardFromSession,
  sessionSummaryStats,
  shuffleSessionOrder,
  skipCurrentCard,
  stepSession,
  type PracticeFilter,
  type PracticeSessionOutcome,
  type PracticeSessionState,
} from "./practice-session.js";
import { SchemeMarkdown, UnitScheme } from "./SchemeMarkdown.js";
import { GradeItems } from "./AnswerPanel.js";
import { choiceVerdict, savedMaximum, savedScore } from "./mark-display.js";
import { pdfDisplayFilterCss, usePdfDisplayPreferences } from "./pdf-display-filter.js";
import { SessionCoverPreview } from "./SessionCoverPreview.js";
import { MoreHorizontalIcon } from "./icons.js";
import { registerMobilePractice } from "../mobile-lifecycle.js";
import "./practice.css";

export type PracticeDeparture = MutableRefObject<((after: () => void) => void) | null>;
export type { PracticeFilter };
export function filterPractice(cards: readonly PracticeCard[], key: string, query: string, filter: PracticeFilter) {
  return filterPracticeDeck(cards, key, "", query, filter);
}

export function practiceSubjects(cards: readonly PracticeCard[], subjects: readonly Subject[]) {
  const groups = new Map(subjects.map(subject => [subject.id, { key: subject.id, label: subject.name, archived: false, count: 0 }]));
  for (const card of cards) {
    const prior = groups.get(card.practiceSubjectKey);
    if (prior) prior.count++;
    else groups.set(card.practiceSubjectKey, { key: card.practiceSubjectKey, label: card.subjectLabel, archived: !card.liveSubjectId, count: 1 });
  }
  return [...groups.values()];
}

// Immutable assets survive draft edits. Avoid rebuilding data URLs on every keystroke.
const assetUrls = new WeakMap<PracticeAsset, string>();
function assetSrc(asset: PracticeAsset): string {
  let url = assetUrls.get(asset);
  if (!url) {
    url = `data:${asset.mimeType};base64,${encodeBase64(asset.bytes)}`;
    assetUrls.set(asset, url);
  }
  return url;
}

/** Collect ordered question PDF crop regions, coalescing only adjacent same-column fragments. */
export function practicePdfRegions(unit: PracticeCard["unit"]): { pageNumber: number; pageKey: string; box: Box }[] {
  const raw: { pageNumber: number; pageKey: string; left: number; top: number; right: number; bottom: number }[] = [];
  const seen = new Set<string>();
  const refs = [...(unit.stimulusSources ?? []), ...unit.fragments];
  for (const ref of refs) {
    if (!/^q:\d+$/.test(ref.pageKey) || !ref.box) continue;
    const [x, y, w, h] = ref.box;
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > 1.001 || y + h > 1.001) continue;
    const pageNumber = Number(ref.pageKey.slice(2));
    if (!Number.isInteger(pageNumber) || pageNumber < 1) continue;
    const right = Math.min(1, x + w);
    const bottom = Math.min(1, y + h);
    const dedupeKey = `${pageNumber}:${x.toFixed(4)}:${y.toFixed(4)}:${right.toFixed(4)}:${bottom.toFixed(4)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    raw.push({ pageNumber, pageKey: ref.pageKey, left: x, top: y, right, bottom });
  }
  const merged: typeof raw = [];
  for (const item of raw) {
    const prev = merged.at(-1);
    if (prev && prev.pageNumber === item.pageNumber) {
      const prevW = prev.right - prev.left;
      const itemW = item.right - item.left;
      const overlapX = Math.min(prev.right, item.right) - Math.max(prev.left, item.left);
      const unionLeft = Math.min(prev.left, item.left);
      const unionRight = Math.max(prev.right, item.right);
      const sameCol = overlapX > 0 && overlapX >= Math.min(prevW, itemW) * 0.25 &&
        (unionRight - unionLeft) <= Math.max(prevW, itemW) + 0.12;
      const contiguousY = item.top >= prev.top - 0.01 && item.top - prev.bottom <= 0.08;
      if (sameCol && contiguousY) {
        prev.left = unionLeft;
        prev.top = Math.min(prev.top, item.top);
        prev.right = unionRight;
        prev.bottom = Math.max(prev.bottom, item.bottom);
        continue;
      }
    }
    merged.push({ ...item });
  }
  const pad = 0.012;
  return merged.map(r => {
    const left = Math.max(0, r.left - pad);
    const top = Math.max(0, r.top - pad);
    const right = Math.min(1, r.right + pad);
    const bottom = Math.min(1, r.bottom + pad);
    return { pageNumber: r.pageNumber, pageKey: r.pageKey, box: [left, top, Math.max(0.01, right - left), Math.max(0.01, bottom - top)] as Box };
  });
}

function PracticePdfSheet({ source, unit, filterCss, fallback }: {
  source: SessionSummary;
  unit: PracticeCard["unit"];
  filterCss: string;
  fallback: React.ReactNode;
}) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const regions = useMemo(() => practicePdfRegions(unit), [unit]);
  const [rendered, setRendered] = useState<{ key: string; urls: { pageKey: string; url: string }[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const renderKey = `${source.subjectId}/${source.id}/${source.questionPdf?.sha256 ?? ""}/${unit.runId}/${unit.unitId}`;

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!regions.length || !source.questionPdf) { setFailed(true); return; }
    const raster = new AnalysisRasteriser({
      maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels,
      canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes,
    });
    const close = pdfSlotReaders.register(`${source.subjectId}/${source.id}/question`, () => raster.dispose());
    if (!close) { setFailed(true); return; }
    void (async () => {
      try {
        const count = await raster.open(questionPdfUrl({ subjectId: source.subjectId, sessionId: source.id }));
        const urls: { pageKey: string; url: string }[] = [];
        for (const region of regions) {
          if (!alive) return;
          if (region.pageNumber > count) continue;
          const piece = await raster.renderRegion({ pageNumber: region.pageNumber, box: region.box }, 1600);
          urls.push({
            pageKey: region.pageKey,
            url: `data:image/png;base64,${encodeBase64(new Uint8Array(piece.bytes))}`,
          });
        }
        if (alive) {
          if (urls.length) setRendered({ key: renderKey, urls });
          else setFailed(true);
        }
      } catch {
        if (alive) setFailed(true);
      } finally {
        await close().catch(() => {});
      }
    })();
    return () => { alive = false; void close().catch(() => {}); };
  }, [renderKey, regions, source.id, source.questionPdf, source.subjectId]);

  if (failed || rendered?.key !== renderKey) return <>{fallback}</>;
  return <div className="practice-prompt practice-sheet practice-pdf-sheet" style={filterCss !== "none" ? { filter: filterCss } : undefined}>
    {rendered.urls.map((item, i) => (
      <figure key={`${item.pageKey}-${i}`} className="practice-pdf-crop">
        <img src={item.url} alt={`${t.figure} · ${item.pageKey}`} />
      </figure>
    ))}
  </div>;
}

export function PracticePrompt({ card, images }: { card: Pick<PracticePreview, "unit" | "stimuli">; images: readonly PracticeAsset[] }) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const filterCss = pdfDisplayFilterCss(usePdfDisplayPreferences());
  const imgStyle = filterCss !== "none" ? { filter: filterCss } : undefined;
  const rendered = new Set<string>();
  const picture = (asset: PracticeAsset) => {
    rendered.add(asset.id);
    return <figure key={asset.id} className="practice-inline-figure"><img src={assetSrc(asset)} alt={`${t.figure} · ${asset.pageKey}`} style={imgStyle} /><figcaption className="sr-only">{asset.pageKey}</figcaption></figure>;
  };
  const passage = (value: string, pageKey?: string) => value.split(/(<figure\s+id="[^"]+"\s*\/>)/g).map((piece, i) => {
    const match = /^<figure\s+id="([^"]+)"\s*\/>$/.exec(piece);
    if (!match) return piece ? <SchemeMarkdown key={i} source={piece} /> : null;
    const matches = images.filter(asset => !asset.evidenceKind && asset.figureId === match[1] && (!pageKey || asset.pageKey === pageKey));
    // Unqualified IDs may repeat across pages. Show each copied region in source order below.
    return <Fragment key={i}>{matches.length === 1 ? (rendered.has(matches[0]!.id) ? null : picture(matches[0]!)) : null}</Fragment>;
  });
  return <div className="practice-prompt practice-sheet">
    {card.stimuli.length ? card.stimuli.map((stimulus, i) => <div className="practice-passage" key={i}>{passage(stimulus.text, stimulus.pageKey)}</div>) : <div className="practice-passage">{passage(card.unit.questionText)}</div>}
    {images.filter(asset => asset.evidenceKind !== "scheme" && !isFullPageEvidence(asset) && !rendered.has(asset.id)).map(picture)}
    {!!card.unit.questionScope?.instruction && <p className="practice-instruction">{card.unit.questionScope.instruction}</p>}
    {!!card.unit.marks?.children.length && <p className="practice-submarks">{card.unit.marks.children.map(child => `${child.label}: ${child.maxMarks ?? "?"}`).join(" · ")}</p>}
  </div>;
}

export function PracticeRubric({ unit, images = [] }: { unit: PracticeCard["unit"]; images?: readonly PracticeAsset[] }) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const filterCss = pdfDisplayFilterCss(usePdfDisplayPreferences());
  const imgStyle = filterCss !== "none" ? { filter: filterCss } : undefined;
  return <section className="practice-rubric" aria-label={t.scheme}>
    <h3>{t.scheme}</h3>
    <UnitScheme unit={unit} empty={t.noScheme} />
    {images.filter(asset => asset.evidenceKind === "scheme" && !isFullPageEvidence(asset)).map(asset => <figure key={asset.id}><img src={assetSrc(asset)} alt={`${t.scheme} · ${asset.pageKey}`} style={imgStyle} /><figcaption>{asset.pageKey}</figcaption></figure>)}
  </section>;
}

export function PracticeUpdatePreview({ preview, card, candidates, onConfirm, onClose, busy, conflict, onDistinct }: { preview: PracticePreview; card: PracticeCard; candidates: readonly PracticeCard[]; onConfirm: (card: PracticeCard) => void; onClose: () => void; busy: boolean; conflict: boolean; onDistinct: () => void }) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const [chosenId, setChosenId] = useState(conflict ? "" : card.id);
  const chosen = (conflict ? candidates : [card]).find(item => item.id === chosenId);
  const [old, setOld] = useState<PracticeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setOld(null); setError(null);
    if (!chosen) return;
    void window.harness["practice:detail"]({ id: chosen.id, displayOnly: true }).then(result => {
      if (!alive) return;
      if (result.ok && result.value?.revision === chosen.revision) setOld(result.value);
      else setError(result.ok ? t.missing : result.error.message);
    }).catch(() => { if (alive) setError(t.failed); });
    return () => { alive = false; };
  }, [chosen?.id, chosen?.revision, t]);
  return <div className="modal-backdrop"><div className="modal practice-preview" role="dialog" aria-modal="true" aria-labelledby="practice-update-title" onKeyDown={event => { if (event.key === "Escape" && !busy) onClose(); }}>
    <div className="modal-header"><h2 id="practice-update-title">{t.update}</h2></div>
    <p>{conflict && t.conflict} {t.resetWarning}</p>
    {conflict && <label>{t.chooseMatch}<select value={chosenId} disabled={busy} onChange={event => setChosenId(event.target.value)}>
      <option value="">{t.chooseMatch}</option>
      {candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.source.sessionLabel} · {candidate.unit.printedUnitId ?? candidate.unit.unitId} · {candidate.unit.fragments[0]?.pageKey} · {candidate.id.slice(0, 8)}</option>)}
    </select></label>}
    {error && <p role="alert">{error}</p>}
    {chosen && <><p>{t.oldVersion} · {practiceMaximum(chosen.unit) ?? "?"} {t.marks}</p>
      {old?.id === chosen.id ? <><PracticePrompt card={old} images={old.images} /><PracticeRubric unit={old.unit} images={old.images} /></> : <p role="status">{t.loading}</p>}</>}
    <p>{t.newVersion} · {practiceMaximum(preview.unit) ?? "?"} {t.marks}</p>
    <PracticePrompt card={preview} images={preview.images} /><PracticeRubric unit={preview.unit} images={preview.images} />
    <div className="modal-actions"><button type="button" data-mobile-back autoFocus className="secondary-button" disabled={busy} onClick={onClose}>{t.keepVersion}</button>
      {conflict && <button type="button" className="secondary-button" disabled={busy} onClick={onDistinct}>{t.distinct}</button>}
      <button type="button" className="primary-button" disabled={busy || !chosen || old?.id !== chosen.id || old.revision !== chosen.revision} onClick={() => { if (chosen) onConfirm(chosen); }}>{t.update}</button></div>
  </div></div>;
}

/** Local visual confirmation only. Main revalidates and captures original pixels
 * under its own source lifecycle barrier when the student confirms. */
export function PracticeContextPreview({ address, regions, question, onClose, onConfirm, busy }: { address: AnswerAddress; regions: readonly PracticeRegion[]; question: string; onClose: () => void; onConfirm: () => void; busy: boolean }) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const [pictures, setPictures] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const raster = new AnalysisRasteriser({ maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels, canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes });
    const close = pdfSlotReaders.register(`${address.subjectId}/${address.sessionId}/question`, () => raster.dispose());
    if (!close) { setError(t.failed); return; }
    void (async () => {
      try {
        if (!regions.length || regions.length > 24) throw new Error();
        const count = await raster.open(questionPdfUrl(address));
        const urls: string[] = [];
        let total = 0;
        for (const region of regions) {
          if (!alive) return;
          const pageNumber = Number(region.pageKey.slice(2));
          const [x,y,w,h] = region.box;
          if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > count ||
              !region.box.every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 ||
              x+w > 1 || y+h > 1 || x === 0 && y === 0 && w === 1 && h === 1) throw new Error();
          const piece = await raster.renderRegion({ pageNumber, box: region.box }, 1600);
          total += piece.bytes.byteLength;
          if (total > 16_000_000) throw new Error();
          urls.push(assetSrc({ bytes: new Uint8Array(piece.bytes), mimeType: "image/png" } as PracticeAsset));
        }
        if (alive) setPictures(urls);
      } catch { if (alive) setError(t.contextFailed); }
      finally { await close().catch(() => { if (alive) setError(t.contextFailed); }); }
    })();
    return () => { alive = false; void close().catch(() => {}); };
  }, [address, regions, t]);
  return <div className="modal-backdrop"><div className="modal practice-preview" role="dialog" aria-modal="true" aria-label={t.context} onKeyDown={event => { if (event.key === "Escape" && !busy) onClose(); }}>
    <div className="modal-header"><h2>{t.context}</h2></div>
    <p>{t.contextBody}</p>
    <div className="practice-passage">{question}</div>
    {error && <p role="alert">{error}</p>}
    {!error && pictures.length !== regions.length && <p role="status">{t.loading}</p>}
    <div className="practice-prompt">{pictures.map((src, i) => <figure key={i}><img src={src} alt={`${t.region} ${i+1} · ${regions[i]!.pageKey}`}/><figcaption>{regions[i]!.pageKey}</figcaption></figure>)}</div>
    <div className="modal-actions"><button type="button" data-mobile-back autoFocus className="secondary-button" disabled={busy} onClick={onClose}>{t.cancel}</button>
      <button type="button" className="primary-button" disabled={busy || !!error || !pictures.length || pictures.length !== regions.length} onClick={onConfirm}>{t.contextSave}</button></div>
  </div></div>;
}

export type PracticeShortcutAction = "previous" | "next" | "reveal" | "again" | "known" | `choice:${Choice}`;

export function practiceShortcut(event: KeyboardEvent, mobile: boolean, busy: boolean, dialogOpen: boolean, choices: readonly Choice[] = []): PracticeShortcutAction | null {
  if (mobile || busy || dialogOpen || event.defaultPrevented || event.isComposing || event.repeat ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const excluded = 'input, textarea, select, [contenteditable], [role="textbox"], dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  if ((event.target instanceof Element && event.target.closest(excluded)) || document.activeElement?.closest(excluded)) return null;
  if (event.key === " ") {
    const focusedControl = ':is(button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="switch"]):focus-visible';
    if ((event.target instanceof Element && event.target.closest(focusedControl)) || document.activeElement?.closest(focusedControl)) return null;
  }
  if (choices.length > 0 && /^[1-5]$/.test(event.key)) {
    const letter = CHOICES[Number(event.key) - 1];
    if (letter && choices.includes(letter)) return `choice:${letter}`;
    return null;
  }
  switch (event.key) {
    case "ArrowLeft": return "previous";
    case "ArrowRight": return "next";
    case " ": return "reveal";
    case "1": return "again";
    case "2": return "known";
    default: return null;
  }
}

export function PracticeEmpty({ hasCards, query, filter, busy, reset }: {
  hasCards: boolean; query: string; filter: PracticeFilter; busy: boolean; reset: () => void;
}) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  if (!hasCards || query.trim() || filter === "all") return <p className="hint">{t.empty}</p>;
  return <div className="practice-done-block">
    <strong>{currentAppLanguage() === "ms" ? "Semua soalan telah disemak" : "All caught up"}</strong>
    <button type="button" className="secondary-button" disabled={busy} onClick={reset}>{t.filters.all}</button>
  </div>;
}

function outcomeLabel(outcome: PracticeSessionOutcome | undefined, t: typeof PRACTICE_STRINGS["en" | "ms"]): string {
  switch (outcome) {
    case "correct": return t.statuses.correct;
    case "known": return t.known;
    case "again": return t.again;
    case "skipped": return t.skipped;
    default: return t.unanswered;
  }
}

function cardCountText(count: number, t: typeof PRACTICE_STRINGS["en" | "ms"]): string {
  return `${count} ${count === 1 ? t.card : t.cards}`;
}

export function Practice({ subjects, sessions = [], openSource, departure, anki }: {
  anki?: PluginContext;
  subjects: readonly Subject[];
  sessions?: readonly SessionSummary[];
  openSource: (session: SessionSummary, unitId: string) => void;
  departure: PracticeDeparture;
}) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const ms = currentAppLanguage() === "ms";
  const pdfFilterCss = pdfDisplayFilterCss(usePdfDisplayPreferences());
  const [cards, setCards] = useState<PracticeCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Lobby / browser state
  const [subjectKey, setSubjectKey] = useState("");
  const [sessionKey, setSessionKey] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PracticeFilter>("all");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [browserConfirm, setBrowserConfirm] = useState<string | null>(null);

  // Active study session & post-session summary state
  const [session, setSession] = useState<PracticeSessionState | null>(null);
  const [summaryConfirmId, setSummaryConfirmId] = useState<string | null>(null);

  const [cardMenuOpen, setCardMenuOpen] = useState(false);
  const cardMenuRef = useRef<HTMLDivElement>(null);
  const [preferTextView, setPreferTextView] = useState(false);
  const mobile = typeof document !== "undefined" && document.documentElement.dataset.mobile === "true";
  const hint = (k: string) => !mobile && <kbd aria-hidden="true" data-key={k} />;
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!cardMenuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!cardMenuRef.current?.contains(event.target as Node)) setCardMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCardMenuOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [cardMenuOpen]);

  const [detail, setDetail] = useState<PracticeDetail | null>(null);
  const [draft, setDraft] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [grading, setGrading] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [captureView, setCaptureView] = useState<CaptureView>({ phase: "idle", final: "", interim: "" });
  const capture = useRef<VoiceCapture | null>(null);
  const [removeModal, setRemoveModal] = useState(false);
  const [source, setSource] = useState<SessionSummary | null>(null);
  const locked = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await window.harness["practice:list"](undefined);
      if (result.ok) setCards(result.value);
      else setError(result.error.message);
    } catch { setError(t.failed); }
    finally { setLoading(false); }
  }, [t]);
  useEffect(() => { void refresh(); }, [refresh]);

  const cardsById = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards]);
  const liveSessionsByKey = useMemo(() => {
    const map = new Map<string, SessionSummary>();
    for (const item of sessions) {
      if (item.questionPdf?.sha256) {
        map.set(`${item.subjectId}:${item.id}:${item.questionPdf.sha256}`, item);
      }
    }
    return map;
  }, [sessions]);
  const cardsByIdRef = useRef(cardsById);
  cardsByIdRef.current = cardsById;
  const liveSessionsByKeyRef = useRef(liveSessionsByKey);
  liveSessionsByKeyRef.current = liveSessionsByKey;

  // Folders reflect saved practice cards (including archived/deleted subjects that still have cards).
  const folders = useMemo(() => practiceSubjects(cards, subjects).filter(g => g.count > 0), [cards, subjects]);
  const activeFolder = useMemo(() => folders.find(f => f.key === subjectKey) ?? null, [folders, subjectKey]);

  // Reset stale subject/session selection if its last card was deleted.
  useEffect(() => {
    if (subjectKey && !folders.some(f => f.key === subjectKey)) {
      setSubjectKey("");
      setSessionKey("");
    }
  }, [folders, subjectKey]);

  const sessionGroups = useMemo(() => practiceSessionGroups(cards, subjectKey), [cards, subjectKey]);
  const activeSessionGroup = useMemo(() => sessionGroups.find(g => g.key === sessionKey) ?? null, [sessionGroups, sessionKey]);
  useEffect(() => {
    if (sessionKey && !sessionGroups.some(g => g.key === sessionKey)) {
      setSessionKey("");
    }
  }, [sessionGroups, sessionKey]);

  const deckAllCards = useMemo(() => filterPracticeDeck(cards, subjectKey, sessionKey, "", "all"), [cards, subjectKey, sessionKey]);
  const deckWrongCount = useMemo(() => deckAllCards.filter(c => c.status === "needs-practice").length, [deckAllCards]);
  const deckUnpractisedCount = useMemo(() => deckAllCards.filter(c => !c.latest).length, [deckAllCards]);
  const browserCards = useMemo(() => filterPracticeDeck(cards, subjectKey, sessionKey, query, filter), [cards, subjectKey, sessionKey, query, filter]);

  const activePreviewCard = useMemo(
    () => browserCards.find(card => card.id === previewId) ?? browserCards[0] ?? null,
    [browserCards, previewId],
  );

  const selectedInView = useMemo(() => browserCards.filter(card => checked.has(card.id)), [browserCards, checked]);

  const activeSessionCardId = session?.phase === "active" ? (session.queue[session.index] ?? null) : null;
  const activeDetailId = session
    ? activeSessionCardId
    : activePreviewCard?.id ?? null;

  useEffect(() => {
    let alive = true;
    setDetail(null); setSource(null); setDraft(""); setRevealed(false); setRemoveModal(false); setCardMenuOpen(false);
    if (!activeDetailId) return;
    void window.harness["practice:detail"]({ id: activeDetailId, displayOnly: true }).then(result => {
      if (!alive) return;
      if (result.ok && result.value) { setDetail(result.value); setDraft(result.value.draft); }
      else setError(result.ok ? t.missing : result.error.message);
    }).catch(() => { if (alive) setError(t.failed); });
    const cardSummary = cardsByIdRef.current.get(activeDetailId);
    const cachedSource = cardSummary?.liveSubjectId
      ? liveSessionsByKeyRef.current.get(`${cardSummary.liveSubjectId}:${cardSummary.source.sessionId}:${cardSummary.source.questionSha256}`) ?? null
      : null;
    if (cachedSource) setSource(cachedSource);
    void window.harness["practice:source"]({ id: activeDetailId }).then(async result => {
      if (!alive) return;
      if (!result.ok || !result.value) { setSource(null); return; }
      const address = result.value;
      const list = await window.harness["session:list"]({ subjectId: address.subjectId });
      if (alive) setSource(list.ok ? list.value.find(item => item.id === address.sessionId) ?? null : null);
    }).catch(() => { if (alive) setSource(null); });
    return () => { alive = false; };
  }, [activeDetailId, t]);

  const inActiveSession = session?.phase === "active";
  const voiceId = inActiveSession ? detail?.id : undefined;
  const voiceRevision = inActiveSession ? detail?.assessmentRevision : undefined;
  useEffect(() => {
    if (!voiceId || voiceRevision === undefined) return;
    const adapter = practiceVoiceAdapter(window.harness, voiceId, voiceRevision);
    const recorder = new VoiceCapture(adapter.address, adapter.binding, setCaptureView, (_draftAddress, text) => {
      setDraft(previous => previous.trim() ? `${previous.trimEnd()} ${text}` : text);
    });
    capture.current = recorder;
    const cancel = () => { void recorder.cancel("leave"); };
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      recorder.dispose();
      capture.current = null;
      setCaptureView({ phase: "idle", final: "", interim: "" });
    };
  }, [voiceId, voiceRevision]);
  const recording = captureView.phase !== "idle";
  const controlsBusy = busy || recording;

  const accept = (card: PracticeCard) => {
    setCards(previous => previous.map(item => item.id === card.id ? card : item));
    setDetail(previous => previous?.id === card.id ? { ...card, images: previous.images } : previous);
  };
  const run = async (operation: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(null);
    try { await operation(); } catch { setError(t.failed); }
    finally { locked.current = false; setBusy(false); }
  };
  const saveDraft = async (after?: () => void) => {
    if (locked.current || recording) return;
    if (!inActiveSession || !detail || draft === detail.draft) { after?.(); return; }
    await run(async () => {
      const result = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: draft });
      if (result.ok) { accept(result.value); after?.(); }
      else setError(result.error.message);
    });
  };
  const resetSessionUi = () => {
    setRevealed(false);
    setCardMenuOpen(false);
    setRemoveModal(false);
    setSummaryConfirmId(null);
  };
  const leaveWithFlush = (after: () => void) => {
    if (locked.current) return;
    if (recording) {
      void Promise.resolve(capture.current?.cancel("leave")).then(() => {
        if (!inActiveSession || !detail || draft === detail.draft) { after(); return; }
        void run(async () => {
          const result = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: draft });
          if (result.ok) { accept(result.value); after(); }
          else setError(result.error.message);
        });
      });
      return;
    }
    void saveDraft(after);
  };
  useLayoutEffect(() => {
    departure.current = after => leaveWithFlush(after);
    return () => { departure.current = null; };
  });

  useLayoutEffect(() => {
    if (session) {
      return registerMobilePractice(() => {
        if (session.phase === "active") leaveWithFlush(() => { resetSessionUi(); setSession(null); });
        else { resetSessionUi(); setSession(null); }
      });
    }
  });

  const activeDeckLabel = activeSessionGroup
    ? activeSessionGroup.label
    : activeFolder
      ? activeFolder.label
      : t.allSubjects;

  const startSessionFor = (deckCards: readonly PracticeCard[], options: { label: string; subjectKey: string; sessionKey: string; filter: PracticeFilter; shuffle?: boolean }) => {
    const next = createPracticeSession(deckCards, options);
    if (!next) return;
    setBrowserConfirm(null);
    resetSessionUi();
    setError(null);
    if (detail && detail.id === next.queue[0]) setDraft(detail.draft);
    setSession(next);
  };

  const exitSession = () => {
    void saveDraft(() => {
      resetSessionUi();
      setSession(null);
    });
  };

  const finishSession = () => {
    void saveDraft(() => {
      resetSessionUi();
      setSession(previous => previous ? { ...previous, phase: "summary" } : null);
    });
  };

  const moveInSession = (delta: -1 | 1) => {
    void saveDraft(() => {
      setSession(previous => previous ? stepSession(previous, delta) : null);
    });
  };

  const skipInSession = () => {
    void saveDraft(() => {
      setSession(previous => previous ? skipCurrentCard(previous) : null);
    });
  };

  const shuffleInSession = () => {
    void saveDraft(() => {
      setSession(previous => previous ? shuffleSessionOrder(previous) : null);
    });
  };

  const removeSingleCard = (card: PracticeCard, onRemoved?: () => void) => {
    void run(async () => {
      const result = await window.harness["practice:remove"]({ id: card.id, revision: card.revision });
      if (!result.ok) { setError(result.error.message); return; }
      setCards(previous => previous.filter(item => item.id !== card.id));
      setChecked(previous => {
        if (!previous.has(card.id)) return previous;
        const next = new Set(previous);
        next.delete(card.id);
        return next;
      });
      setSession(previous => previous ? removeCardFromSession(previous, card.id) : null);
      onRemoved?.();
    });
  };

  const removeSelectedCards = () => {
    if (!selectedInView.length) return;
    const targets = [...selectedInView];
    void run(async () => {
      const removedIds = new Set<string>();
      try {
        for (const card of targets) {
          const result = await window.harness["practice:remove"]({ id: card.id, revision: card.revision });
          if (!result.ok) {
            setError(result.error.message);
            break;
          }
          removedIds.add(card.id);
        }
      } finally {
        if (removedIds.size) {
          setCards(previous => previous.filter(card => !removedIds.has(card.id)));
          setChecked(previous => {
            const next = new Set(previous);
            for (const id of removedIds) next.delete(id);
            return next;
          });
        }
        setBrowserConfirm(null);
      }
    });
  };

  const toggleReveal = () => {
    if (!revealed) playSound("reveal");
    setRevealed(!revealed);
  };
  const review = (kind: "known" | "again" | "grade", answerOverride?: string) => {
    if (!detail || recording) return;
    const answerText = answerOverride ?? draft;
    void run(async () => {
      const request = { id: detail.id, revision: detail.assessmentRevision, attemptId: crypto.randomUUID(), answer: answerText };
      if (answerOverride === undefined && detail.draft !== answerText) {
        const stored = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: answerText });
        if (!stored.ok) { setError(stored.error.message); return; }
        accept(stored.value);
      }
      if (kind === "grade") setGrading(true);
      try {
        const result = kind === "grade" ? await window.harness["practice:grade"](request)
          : await window.harness["practice:review"]({ ...request, kind });
        if (result.ok) {
          accept(result.value);
          setDraft(result.value.draft);
          setRevealed(true);
          const sessionOutcome: PracticeSessionOutcome = kind === "known"
            ? "known"
            : kind === "again"
              ? "again"
              : result.value.status === "correct" ? "correct" : "again";
          setSession(previous => previous ? recordSessionOutcome(previous, detail.id, sessionOutcome) : null);
          if (kind === "known") feedback("known", "success");
          else if (kind === "again") feedback("again", "tick");
          else if (result.value.latest?.grade) gradeFeedback(result.value.latest.grade);
        }
        else setError(result.error.message);
      } finally { setGrading(false); }
    });
  };

  const choiceOptions = useMemo(() => detail?.unit.choice ? availableChoices(detail.unit.choice) : [], [detail?.unit.choice]);
  const canGradeChoiceLocally = !!detail && eligibleLocalChoice(detail.unit);
  const chooseOption = (letter: Choice) => {
    if (!detail || controlsBusy) return;
    playSound(`choice${letter}`);
    if (canGradeChoiceLocally) {
      review("grade", letter);
    } else {
      setDraft(letter);
    }
  };

  useEffect(() => {
    if (mobile || !inActiveSession || !detail || detail.id !== activeSessionCardId || controlsBusy || removeModal) return;
    const keydown = (event: KeyboardEvent) => {
      if (pageRef.current?.closest("[inert]")) return;
      const action = practiceShortcut(event, mobile, controlsBusy || locked.current,
        !!document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]'),
        choiceOptions);
      if (!action) return;
      if (action === "previous") {
        if (!session || session.index <= 0) return;
        event.preventDefault();
        moveInSession(-1);
        return;
      }
      if (action === "next") {
        if (!session) return;
        event.preventDefault();
        moveInSession(1);
        return;
      }
      event.preventDefault();
      if (action.startsWith("choice:")) {
        const letter = action.slice(7) as Choice;
        if (choiceOptions.includes(letter)) chooseOption(letter);
        return;
      }
      if (action === "reveal") toggleReveal();
      else if (action === "known" || action === "again") review(action);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });

  const marks = detail ? practiceMaximum(detail.unit) : null;
  const isChoiceCard = !!detail?.unit.choice && choiceOptions.length > 0;
  const schemaAvailable = !!detail?.liveSubjectId && !!detail.settings.schemaId && !!detail.schemaDigest && !!detail.schemaLanguage &&
    subjects.some(subject => subject.id === detail.liveSubjectId && subject.settings.schemaId === detail.settings.schemaId);
  const evidenceAvailable = !!detail && practiceVisualEvidenceReady(detail);

  const sourceClick = () => {
    if (!source || !detail || recording) return;
    void run(async () => {
      if (inActiveSession && detail.draft !== draft) {
        const stored = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: draft });
        if (!stored.ok) { setError(stored.error.message); return; }
        accept(stored.value);
      }
      const result = await window.harness["practice:source"]({ id: detail.id });
      if (result.ok && result.value?.sessionId === source.id && result.value.subjectId === source.subjectId) openSource(source, detail.unit.unitId);
      else { setSource(null); setError(t.sourceMissing); }
    });
  };

  const normalize = () => {
    if (!detail || recording || !draft.trim()) return;
    void run(async () => {
      setFormatting(true);
      try {
        const result = await window.harness["practice:normalize"]({ id: detail.id, revision: detail.assessmentRevision, text: draft });
        if (!result.ok) { setError(result.error.message); return; }
        accept(result.value); setDraft(result.value.draft);
      } finally { setFormatting(false); }
    });
  };

  const currentSessionOutcome = inActiveSession && detail && session ? session.outcomes[detail.id] : undefined;
  const answeredInSession = currentSessionOutcome === "correct" || currentSessionOutcome === "known" || currentSessionOutcome === "again";
  const latestChoiceGrade = detail?.latest?.grade?.choiceResult ? detail.latest.grade : null;
  const sessionChoiceGrade = !inActiveSession || answeredInSession ? latestChoiceGrade : null;
  const draftUpper = draft.trim().toUpperCase();
  const latestSelected = sessionChoiceGrade?.choiceResult?.selected;
  const activeChoice: Choice | null = isChoice(draftUpper)
    ? draftUpper
    : isChoice(latestSelected) ? latestSelected : null;
  const choiceResultState = sessionChoiceGrade?.choiceResult
    ? (sessionChoiceGrade.choiceResult.selected === sessionChoiceGrade.choiceResult.correct ? "correct" : "incorrect")
    : undefined;
  const textPrompt = detail ? <PracticePrompt card={detail} images={detail.images} /> : null;
  const hasPdfView = !!source?.questionPdf && !!detail &&
    source.questionPdf.sha256 === detail.source.questionSha256 &&
    practicePdfRegions(detail.unit).length > 0;

  const totalUnpractised = useMemo(() => cards.filter(c => !c.latest).length, [cards]);
  const totalNeedsPractice = useMemo(() => cards.filter(c => c.status === "needs-practice").length, [cards]);

  // ── Post-session summary view ───────────────────────────────────────────────
  if (session?.phase === "summary") {
    const summaryStats = sessionSummaryStats(session);
    const sessionCards = session.queue.map(id => cardsById.get(id)).filter((c): c is PracticeCard => !!c);
    const missedOrSkipped = sessionCards.filter(c => {
      const outcome = session.outcomes[c.id];
      return outcome === "again" || outcome === "skipped" || !outcome;
    });
    return <div className="page practice-page" ref={pageRef}>
      <header className="practice-top-header">
        <div>
          <h1>{t.sessionComplete}</h1>
          <small className="practice-session-stats">{session.label}</small>
        </div>
        <div className="practice-actions">
          <button type="button" className="secondary-button" disabled={controlsBusy} onClick={exitSession}>
            {t.backToPractice}
          </button>
        </div>
      </header>

      {error && <div className="banner error" role="alert">{error}</div>}

      <div className="practice-summary-stats" role="status">
        <div className="practice-stat-card"><strong>{summaryStats.reviewed}</strong><span>{t.reviewed}</span></div>
        <div className="practice-stat-card" data-tone="ok"><strong>{summaryStats.known}</strong><span>{t.known}</span></div>
        <div className="practice-stat-card" data-tone="warn"><strong>{summaryStats.needsPractice}</strong><span>{t.statuses["needs-practice"]}</span></div>
        <div className="practice-stat-card"><strong>{summaryStats.skipped}</strong><span>{t.skipped}</span></div>
      </div>

      <section className="practice-summary-list" aria-label={t.sessionComplete}>
        {!sessionCards.length ? (
          <p className="hint">{t.allRemoved}</p>
        ) : sessionCards.map(card => {
          const outcome = session.outcomes[card.id];
          const confirming = summaryConfirmId === card.id;
          return <div className="practice-summary-row" key={card.id}>
            <div className="practice-summary-row-main">
              <span className="practice-summary-title">
                Q{card.unit.printedUnitId ?? card.unit.unitId} · {card.source.sessionLabel}
              </span>
              <span className="practice-summary-snippet">{cardSnippet(card)}</span>
            </div>
            <div className="practice-summary-row-actions">
              <span className="practice-status" data-status={outcome === "correct" || outcome === "known" ? "correct" : outcome === "again" ? "needs-practice" : "unpractised"}>
                {outcomeLabel(outcome, t)}
              </span>
              {confirming ? <>
                <button type="button" className="danger-link" disabled={controlsBusy} onClick={() => removeSingleCard(card, () => setSummaryConfirmId(null))}>
                  {t.confirmRemove}
                </button>
                <button type="button" className="secondary-button" disabled={controlsBusy} onClick={() => setSummaryConfirmId(null)}>
                  {t.cancel}
                </button>
              </> : (
                <button type="button" className="danger-link" disabled={controlsBusy} aria-label={`${t.remove} Q${card.unit.printedUnitId ?? card.unit.unitId}`} onClick={() => setSummaryConfirmId(card.id)}>
                  {t.removeShort}
                </button>
              )}
            </div>
          </div>;
        })}
      </section>

      <div className="practice-actions">
        {missedOrSkipped.length > 0 && (
          <button type="button" className="primary-button" disabled={controlsBusy} onClick={() => startSessionFor(missedOrSkipped, {
            label: session.label,
            subjectKey: session.subjectKey,
            sessionKey: session.sessionKey,
            filter: session.filter,
          })}>
            {t.retryMissed} ({missedOrSkipped.length})
          </button>
        )}
        {sessionCards.length > 0 && (
          <button type="button" className={missedOrSkipped.length ? "secondary-button" : "primary-button"} disabled={controlsBusy} onClick={() => startSessionFor(sessionCards, {
            label: session.label,
            subjectKey: session.subjectKey,
            sessionKey: session.sessionKey,
            filter: session.filter,
          })}>
            {t.practiceAgain} ({sessionCards.length})
          </button>
        )}
        <button type="button" className="secondary-button" disabled={controlsBusy} onClick={exitSession}>
          {t.backToPractice}
        </button>
      </div>
    </div>;
  }

  // ── Active practice session view ────────────────────────────────────────────
  if (session?.phase === "active") {
    const liveStats = sessionSummaryStats(session);
    const atLast = session.index >= session.queue.length - 1;
    return <div className="page practice-page" ref={pageRef}>
      <header className="practice-top-header">
        <div className="practice-session-heading">
          <button type="button" className="secondary-button" disabled={controlsBusy} onClick={exitSession}>
            ← {t.backToPractice}
          </button>
          <div>
            <h1>{session.label}</h1>
            <small className="practice-session-stats" role="status">
              {session.index + 1} / {session.queue.length}
              {liveStats.reviewed > 0 ? ` · ${liveStats.reviewed} ${t.reviewed.toLocaleLowerCase()}` : ""}
              {liveStats.skipped > 0 ? ` · ${liveStats.skipped} ${t.skipped.toLocaleLowerCase()}` : ""}
            </small>
          </div>
        </div>
        <div className="practice-actions">
          <button type="button" className="secondary-button" disabled={controlsBusy} onClick={finishSession}>
            {t.finishSession}
          </button>
        </div>
      </header>

      {error && <div className="banner error" role="alert">{error}</div>}

      <section className="practice-review" aria-label={t.review}>
        {!detail || detail.id !== activeSessionCardId ? <p className="hint" role="status">{t.loading}</p> : <>
          <div className="practice-deck-bar">
            <div className="practice-actions">
              <button type="button" className="secondary-button" disabled={controlsBusy || session.index <= 0} onClick={() => moveInSession(-1)}>{t.previous}{hint("←")}</button>
              <span className="practice-counter">{session.index + 1} / {session.queue.length}</span>
              <button type="button" className="secondary-button" disabled={controlsBusy} onClick={skipInSession}>{t.skip}</button>
              <button type="button" className="secondary-button" disabled={controlsBusy} onClick={() => moveInSession(1)}>
                {atLast ? t.finishSession : t.next}{!atLast && hint("→")}
              </button>
              <button type="button" className="secondary-button" disabled={controlsBusy || session.queue.length <= 1} onClick={shuffleInSession}>{t.shuffle}</button>
            </div>
            <div className="practice-card-meta">
              <span className="practice-card-source">{detail.source.sessionLabel} · Q{detail.unit.printedUnitId ?? detail.unit.unitId}{marks !== null ? ` (${marks} ${t.marks})` : ""}</span>
              <div className="practice-card-menu" ref={cardMenuRef}>
                <button type="button" className="icon-button practice-card-menu-toggle" aria-label={t.cardOptions} title={t.cardOptions} aria-expanded={cardMenuOpen} disabled={controlsBusy} onClick={() => setCardMenuOpen(open => !open)}>
                  <MoreHorizontalIcon size={16} />
                </button>
                {cardMenuOpen && <div className="practice-card-menu-options" role="menu">
                  {hasPdfView && <button type="button" role="menuitem" onClick={() => { setCardMenuOpen(false); setPreferTextView(v => !v); }}>
                    {preferTextView ? t.pageView : t.textView}
                  </button>}
                  {anki && <button type="button" role="menuitem" onClick={() => { setCardMenuOpen(false); void flagForAnki(anki, detail); }}>
                    {t.flagForAnki}
                  </button>}
                  {source && <button type="button" role="menuitem" onClick={() => { setCardMenuOpen(false); sourceClick(); }}>
                    {t.openOriginal}
                  </button>}
                  <button type="button" role="menuitem" className="danger-link" onClick={() => { setCardMenuOpen(false); setRemoveModal(true); }}>
                    {t.remove}
                  </button>
                </div>}
              </div>
            </div>
          </div>

          {hasPdfView && !preferTextView && source
            ? <PracticePdfSheet source={source} unit={detail.unit} filterCss={pdfFilterCss} fallback={textPrompt} />
            : textPrompt}

          {isChoiceCard ? (
            <section className="practice-choice-composer" data-result={choiceResultState} aria-label={t.answer}>
              <div className="practice-choice-row">
                <div className="practice-choice-buttons">
                  {choiceOptions.map(id => {
                    const keyNum = String(CHOICES.indexOf(id) + 1);
                    const isSelected = activeChoice === id;
                    const isCorrectKey = (revealed || answeredInSession) && detail.unit.choice?.key?.id === id;
                    return <button key={id} type="button" className="practice-choice-btn"
                      data-choice={id}
                      data-correct={isCorrectKey ? "true" : undefined}
                      aria-keyshortcuts={!mobile ? keyNum : undefined}
                      aria-pressed={isSelected}
                      disabled={controlsBusy}
                      onClick={() => chooseOption(id)}>
                      {id}{!mobile && <kbd aria-hidden="true">{keyNum}</kbd>}
                    </button>;
                  })}
                </div>
                <button type="button" className="secondary-button" disabled={controlsBusy} aria-expanded={revealed} onClick={toggleReveal}>
                  {revealed ? t.hide : t.reveal}{hint(ms ? "Ruang" : "Space")}
                </button>
              </div>
              {sessionChoiceGrade?.choiceResult && (
                <small role="status" className="practice-choice-feedback">
                  {sessionChoiceGrade.choiceResult.selected === sessionChoiceGrade.choiceResult.correct
                    ? (ms ? "Betul" : "Correct")
                    : (ms ? "Salah" : "Incorrect")}
                  {sessionChoiceGrade.finalMarks !== null && ` · ${savedScore(sessionChoiceGrade)}`}
                  {` · ${ms ? "Skema" : "Key"} ${sessionChoiceGrade.choiceResult.correct}`}
                </small>
              )}
              {!canGradeChoiceLocally && (
                <small role="status" className="hint">{t.selfReviewOnly}</small>
              )}
            </section>
          ) : <>
            {(detail.gradingBlock || !schemaAvailable || !evidenceAvailable) && (
              <p className="banner" role="status">{t.selfReviewOnly} {detail.gradingBlock ?? t.noPolicy}</p>
            )}
            <label className="practice-answer"><span className="sr-only">{t.answer}</span>
              <textarea value={draft} placeholder={t.answer} onChange={event => setDraft(event.target.value)} disabled={controlsBusy} rows={4} maxLength={20000} />
            </label>
            {recording && <p role="status" className="hint">{t.recording} {captureView.final} {captureView.interim}</p>}
            <div className="practice-actions">
              <button type="button" className="primary-button" disabled={controlsBusy || !!detail.gradingBlock || !schemaAvailable || !evidenceAvailable || !draft.trim()} onClick={() => review("grade")}>{grading ? t.grading : t.grade}</button>
              <button type="button" className="secondary-button" disabled={controlsBusy} aria-expanded={revealed} onClick={toggleReveal}>{revealed ? t.hide : t.reveal}{hint(ms ? "Ruang" : "Space")}</button>
              <button type="button" className="secondary-button" disabled={busy || captureView.phase === "finishing" || !detail.liveSubjectId} onClick={() => {
                if (recording) void capture.current?.release();
                else { setError(null); capture.current?.start(); }
              }}>{recording ? t.stopRecording : t.record}</button>
              {recording && <button type="button" className="secondary-button" onClick={() => void capture.current?.cancel("release")}>{t.cancel}</button>}
              <button type="button" className="secondary-button" disabled={controlsBusy || !schemaAvailable || !draft.trim()} onClick={normalize}>{formatting ? t.formatting : t.normalize}</button>
              {(grading || formatting) && <button type="button" className="secondary-button" onClick={() => void window.harness["practice:cancelGrade"]({ id: detail.id })}>{t.cancel}</button>}
            </div>
          </>}

          {revealed && <PracticeRubric unit={detail.unit} images={detail.images} />}

          {(!isChoiceCard || !canGradeChoiceLocally) && (
            <div className="practice-actions practice-outcome-bar">
              <button type="button" className="secondary-button practice-known" disabled={controlsBusy} onClick={() => review("known")}>{t.known}{!isChoiceCard && hint("2")}</button>
              <button type="button" className="secondary-button practice-again" disabled={controlsBusy} onClick={() => review("again")}>{t.again}{!isChoiceCard && hint("1")}</button>
            </div>
          )}

          {(detail.latest || detail.originalGrade) && (
            <div className="practice-result" aria-live="polite">
              <div className="practice-result-head">
                <strong>{t.statuses[detail.status]}</strong>
                <small>
                  {t.attempts}: {detail.attemptCount}
                  {detail.best ? ` · ${t.best}: ${detail.best.score}/${detail.best.max}` : ""}
                  {detail.originalGrade ? ` · ${t.original}: ${detail.originalGrade.score}/${detail.originalGrade.max}` : ""}
                </small>
              </div>
              {detail.latest && (answeredInSession || revealed) && <>
                <p>{t.recent}: {detail.latest.grade
                  ? (detail.latest.grade.choiceResult
                      ? `${choiceVerdict(detail.latest.grade.choiceResult, currentAppLanguage())}${detail.latest.grade.finalMarks !== null ? ` · ${savedScore(detail.latest.grade)}` : ""}`
                      : `${detail.latest.grade.finalMarks} / ${savedMaximum(detail.latest.grade) ?? "?"}`)
                  : detail.latest.kind === "known" ? t.known : t.again}</p>
                {!isChoiceCard && detail.latest.answer && <p className="practice-submitted-answer"><small>{t.answer}:</small> {detail.latest.answer}</p>}
                {detail.latest.grade && !detail.latest.grade.choiceResult && <GradeItems items={detail.latest.grade.items} language={currentAppLanguage()} />}
              </>}
            </div>
          )}

          {removeModal && <div className="modal-backdrop"><div className="modal small-modal" role="alertdialog" aria-modal="true" aria-label={t.remove} onKeyDown={event => { if (event.key === "Escape" && !busy) setRemoveModal(false); }}>
            <p>{t.removeWarning}</p><div className="modal-actions"><button type="button" className="secondary-button" data-mobile-back autoFocus disabled={busy} onClick={() => setRemoveModal(false)}>{t.cancel}</button><button type="button" className="danger-link" disabled={busy} onClick={() => removeSingleCard(detail, () => setRemoveModal(false))}>{t.remove}</button></div>
          </div></div>}
        </>}
      </section>
    </div>;
  }

  // ── Lobby / Deck folders + Session cards + Anki-style browser ───────────────
  const subjectCardsCount = subjectKey ? cards.filter(c => c.practiceSubjectKey === subjectKey).length : cards.length;
  const subjectUnpractisedCount = subjectKey ? cards.filter(c => c.practiceSubjectKey === subjectKey && !c.latest).length : totalUnpractised;
  const subjectNeedsCount = subjectKey ? cards.filter(c => c.practiceSubjectKey === subjectKey && c.status === "needs-practice").length : totalNeedsPractice;

  return <div className="page practice-page" ref={pageRef}>
    <header className="practice-top-header">
      <div>
        <h1>{t.title}</h1>
        {cards.length > 0 && (
          <small className="practice-session-stats">
            {cardCountText(cards.length, t)}
            {totalUnpractised > 0 ? ` · ${totalUnpractised} ${t.filters.unpractised.toLocaleLowerCase()}` : ""}
            {totalNeedsPractice > 0 ? ` · ${totalNeedsPractice} ${t.statuses["needs-practice"].toLocaleLowerCase()}` : ""}
          </small>
        )}
      </div>
      {cards.length > 0 && (
        <div className="practice-actions">
          <button
            type="button"
            className="primary-button"
            disabled={controlsBusy || !browserCards.length}
            onClick={() => startSessionFor(browserCards, { label: activeDeckLabel, subjectKey, sessionKey, filter })}
          >
            {t.startSession} ({browserCards.length})
          </button>
        </div>
      )}
    </header>

    {error && <div className="banner error" role="alert">{error}</div>}

    {loading ? <p className="hint" role="status">{t.loading}</p> : !cards.length ? (
      <p className="hint">{t.empty}</p>
    ) : <>
      {/* Subject folder pills (Anki-style: select folder or start session directly) */}
      <nav className="practice-folders" aria-label={t.subject}>
        <button
          type="button"
          className="practice-folder-all"
          disabled={controlsBusy}
          aria-pressed={subjectKey === ""}
          onClick={() => { setSubjectKey(""); setSessionKey(""); setBrowserConfirm(null); }}
        >
          <span>{t.allSubjects}</span>
          <small>{cards.length}</small>
        </button>
        {folders.map(group => {
          const folderCards = cards.filter(c => c.practiceSubjectKey === group.key);
          return <div key={group.key} className="practice-folder-pill" data-active={subjectKey === group.key}>
            <button
              type="button"
              className="practice-folder-select"
              disabled={controlsBusy}
              aria-pressed={subjectKey === group.key}
              onClick={() => { setSubjectKey(group.key); setSessionKey(""); setBrowserConfirm(null); }}
            >
              <span>{group.label}{group.archived ? ` · ${t.archived}` : ""}</span>
              <small>{group.count}</small>
            </button>
            <button
              type="button"
              className="practice-folder-start"
              disabled={controlsBusy || !folderCards.length}
              aria-label={`${t.startSession} ${group.label}`}
              onClick={() => {
                setSubjectKey(group.key);
                setSessionKey("");
                startSessionFor(folderCards, { label: group.label, subjectKey: group.key, sessionKey: "", filter: "all" });
              }}
            >
              {t.startSession}
            </button>
          </div>;
        })}
      </nav>

      {/* Master "All" box + Session card boxes (Subjects-screen style) */}
      <section className="practice-sessions-section" aria-label={t.sessions}>
        <div className="practice-session-grid">
          <button
            type="button"
            className="practice-session-card practice-session-all"
            disabled={controlsBusy}
            aria-pressed={sessionKey === ""}
            onClick={() => { setSessionKey(""); setBrowserConfirm(null); }}
          >
            <span className="practice-session-preview practice-session-all-preview" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                <rect x="4" y="6" width="13" height="15" rx="2" />
                <path d="M8 6V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-2" />
              </svg>
              <strong>{subjectCardsCount}</strong>
            </span>
            <span className="practice-session-card-title">{activeFolder ? `${t.allDeck} · ${activeFolder.label}` : t.allDeck}</span>
            <span className="practice-session-card-meta">
              {cardCountText(subjectCardsCount, t)}
              {subjectNeedsCount > 0 ? ` · ${subjectNeedsCount} ${t.filters.wrong.toLocaleLowerCase()}` : subjectUnpractisedCount > 0 ? ` · ${subjectUnpractisedCount} ${t.filters.unpractised.toLocaleLowerCase()}` : ""}
            </span>
          </button>

          {sessionGroups.map(group => {
            const liveSession = liveSessionsByKey.get(group.key);
            return <button
              key={group.key}
              type="button"
              className="practice-session-card"
              disabled={controlsBusy}
              aria-pressed={sessionKey === group.key}
              title={group.label}
              onClick={() => { setSessionKey(group.key); setBrowserConfirm(null); }}
            >
              <span className="practice-session-preview">
                {liveSession ? (
                  <SessionCoverPreview session={liveSession} />
                ) : (
                  <span className="practice-session-fallback-cover" aria-hidden="true">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M6 3h8l4 4v14H6zM14 3v5h5M9 12h6M9 16h6" strokeLinejoin="round" strokeLinecap="round" />
                    </svg>
                  </span>
                )}
              </span>
              <span className="practice-session-card-title">{group.label}</span>
              <span className="practice-session-card-meta">
                {cardCountText(group.count, t)}
                {!subjectKey ? ` · ${group.subjectLabel}` : ""}
              </span>
            </button>;
          })}
        </div>
      </section>

      {/* Anki-style pre-session card browser */}
      <div className="practice-browser-wrap">
      <div className="practice-browser">
        <section className="practice-browser-index" aria-label={t.review}>
          <div className="practice-browser-tabs" role="tablist" aria-label={t.filter}>
            {(["all", "wrong", "unpractised"] as const).map(value => {
              const count = value === "all" ? deckAllCards.length : value === "wrong" ? deckWrongCount : deckUnpractisedCount;
              return <button
                key={value}
                type="button"
                role="tab"
                className="practice-browser-tab"
                aria-selected={filter === value}
                disabled={controlsBusy}
                onClick={() => { setFilter(value); setBrowserConfirm(null); }}
              >
                <span>{t.filters[value]}</span>
                <span className="practice-browser-tab-count">{count}</span>
              </button>;
            })}
          </div>

          <div className="practice-browser-search">
            <label className="practice-search">
              <span className="sr-only">{t.search}</span>
              <input value={query} disabled={controlsBusy} placeholder={t.search} onChange={event => { setQuery(event.target.value); setBrowserConfirm(null); }} />
            </label>
          </div>

          <div className="practice-browser-selection">
            <label>
              <input
                type="checkbox"
                aria-label={t.selectAll}
                disabled={controlsBusy || !browserCards.length}
                checked={!!browserCards.length && selectedInView.length === browserCards.length}
                ref={node => { if (node) node.indeterminate = selectedInView.length > 0 && selectedInView.length < browserCards.length; }}
                onChange={event => {
                  setBrowserConfirm(null);
                  setChecked(previous => {
                    const next = new Set(previous);
                    if (event.target.checked) {
                      for (const card of browserCards) next.add(card.id);
                    } else {
                      for (const card of browserCards) next.delete(card.id);
                    }
                    return next;
                  });
                }}
              />
              <span>{t.selectAll}</span>
            </label>
            <small>{selectedInView.length} {t.selectedCount}</small>
            {selectedInView.length > 0 && (browserConfirm === "batch" ? <>
              <button type="button" className="danger-link" disabled={controlsBusy} onClick={removeSelectedCards}>
                {t.confirmDelete} ({selectedInView.length})
              </button>
              <button type="button" className="secondary-button" disabled={controlsBusy} onClick={() => setBrowserConfirm(null)}>
                {t.cancel}
              </button>
            </> : (
              <button type="button" className="danger-link" disabled={controlsBusy} onClick={() => setBrowserConfirm("batch")}>
                {t.deleteSelected}
              </button>
            ))}
          </div>

          <div className="practice-browser-rows">
            {!browserCards.length ? (
              <div className="practice-browser-empty">
                <PracticeEmpty
                  hasCards={deckAllCards.length > 0}
                  query={query}
                  filter={filter}
                  busy={controlsBusy}
                  reset={() => { setQuery(""); setFilter("all"); }}
                />
              </div>
            ) : browserCards.map(card => {
              const label = `Q${card.unit.printedUnitId ?? card.unit.unitId}`;
              const isActive = activePreviewCard?.id === card.id;
              return <div className="practice-browser-row" key={card.id} data-active={isActive}>
                <input
                  type="checkbox"
                  aria-label={`${t.selectCard} ${label}`}
                  disabled={controlsBusy}
                  checked={checked.has(card.id)}
                  onChange={event => {
                    setBrowserConfirm(null);
                    setChecked(previous => {
                      const next = new Set(previous);
                      if (event.target.checked) next.add(card.id);
                      else next.delete(card.id);
                      return next;
                    });
                  }}
                />
                <button
                  type="button"
                  className="practice-browser-row-open"
                  disabled={controlsBusy}
                  aria-pressed={isActive}
                  onClick={() => { setBrowserConfirm(null); setPreviewId(card.id); }}
                >
                  <span className="practice-browser-row-text">
                    <strong>{label}{!sessionKey ? ` · ${card.source.sessionLabel}` : ""}</strong>
                    <small>{cardSnippet(card)}</small>
                  </span>
                  <span className="practice-status" data-status={card.status}>
                    {card.latest?.kind === "known" ? t.known : t.statuses[card.status]}
                  </span>
                </button>
              </div>;
            })}
          </div>
        </section>

        <article className="practice-browser-detail" aria-label={t.choose}>
          <div className="practice-browser-detail-head">
            <strong className="practice-browser-detail-title">
              {activePreviewCard
                ? `Q${activePreviewCard.unit.printedUnitId ?? activePreviewCard.unit.unitId} · ${activePreviewCard.source.sessionLabel}${marks !== null ? ` (${marks} ${t.marks})` : ""}`
                : activeDeckLabel}
            </strong>
            <div className="practice-actions">
              <button
                type="button"
                className="primary-button"
                disabled={controlsBusy || !browserCards.length}
                onClick={() => startSessionFor(browserCards, { label: activeDeckLabel, subjectKey, sessionKey, filter })}
              >
                {t.startSession}
              </button>
              {activePreviewCard && detail?.id === activePreviewCard.id && <>
                {hasPdfView && (
                  <button type="button" className="secondary-button" disabled={controlsBusy} onClick={() => setPreferTextView(v => !v)}>
                    {preferTextView ? t.pageView : t.textView}
                  </button>
                )}
                {anki && (
                  <button type="button" className="secondary-button" disabled={controlsBusy} onClick={() => void flagForAnki(anki, detail)}>
                    {t.flagForAnki}
                  </button>
                )}
                {source && (
                  <button type="button" className="secondary-button" disabled={controlsBusy} onClick={sourceClick}>
                    {t.openOriginal}
                  </button>
                )}
                {browserConfirm === `remove:${activePreviewCard.id}` ? <>
                  <button type="button" className="danger-link" disabled={controlsBusy} onClick={() => removeSingleCard(activePreviewCard, () => setBrowserConfirm(null))}>
                    {t.confirmRemove}
                  </button>
                  <button type="button" className="secondary-button" disabled={controlsBusy} onClick={() => setBrowserConfirm(null)}>
                    {t.cancel}
                  </button>
                </> : (
                  <button type="button" className="danger-link" disabled={controlsBusy} onClick={() => setBrowserConfirm(`remove:${activePreviewCard.id}`)}>
                    {t.removeShort}
                  </button>
                )}
              </>}
            </div>
          </div>

          {!activePreviewCard ? (
            <p className="hint">{t.choose}</p>
          ) : !detail || detail.id !== activePreviewCard.id ? (
            <p className="hint" role="status">{t.loading}</p>
          ) : <>
            {hasPdfView && !preferTextView && source
              ? <PracticePdfSheet source={source} unit={detail.unit} filterCss={pdfFilterCss} fallback={textPrompt} />
              : textPrompt}

            <details className="practice-browser-scheme" key={detail.id}>
              <summary>{t.scheme}</summary>
              <PracticeRubric unit={detail.unit} images={detail.images} />
            </details>

            {(detail.latest || detail.originalGrade) && (
              <div className="practice-result">
                <div className="practice-result-head">
                  <strong>{detail.latest?.kind === "known" ? t.known : t.statuses[detail.status]}</strong>
                  <small>
                    {t.attempts}: {detail.attemptCount}
                    {detail.best ? ` · ${t.best}: ${detail.best.score}/${detail.best.max}` : ""}
                    {detail.originalGrade ? ` · ${t.original}: ${detail.originalGrade.score}/${detail.originalGrade.max}` : ""}
                  </small>
                </div>
              </div>
            )}
          </>}
        </article>
      </div>
      </div>
    </>}
  </div>;
}
