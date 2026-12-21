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
import { questionPdfUrl } from "@shared/pdf-viewer.js";
import { AnalysisRasteriser } from "../analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "../analysis-renderer-config.js";
import { pdfSlotReaders } from "../pdf/slot-readers.js";
import type { Subject, SessionSummary } from "@shared/types.js";
import { currentAppLanguage, PRACTICE_STRINGS } from "../i18n.js";
import { VoiceCapture, type CaptureView } from "../voice/capture.js";
import { practiceVoiceAdapter } from "./practice-voice.js";
import { practiceMaximum } from "./practice-marks.js";
import { UnitScheme } from "./SchemeMarkdown.js";
import { GradeItems } from "./AnswerPanel.js";
import { savedMaximum } from "./mark-display.js";
import { registerMobilePractice } from "../mobile-lifecycle.js";
import "./practice.css";

export type PracticeDeparture = MutableRefObject<((after: () => void) => void) | null>;
export type PracticeFilter = "all" | "wrong" | "unpractised";
export function filterPractice(cards: readonly PracticeCard[], key: string, query: string, filter: PracticeFilter) {
  const needle = query.trim().toLocaleLowerCase();
  return cards.filter(card => (!key || card.practiceSubjectKey === key) &&
    (filter === "all" || (filter === "wrong" ? card.status === "needs-practice" : !card.latest)) &&
    (!needle || [card.subjectLabel, card.source.sessionLabel, card.unit.printedUnitId ?? card.unit.unitId,
      card.unit.questionText, ...card.stimuli.map(s => s.text)].some(s => s.toLocaleLowerCase().includes(needle))));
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

export function PracticePrompt({ card, images }: { card: Pick<PracticePreview, "unit" | "stimuli">; images: readonly PracticeAsset[] }) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const rendered = new Set<string>();
  const picture = (asset: PracticeAsset) => {
    rendered.add(asset.id);
    return <figure key={asset.id}><img src={assetSrc(asset)} alt={`${t.figure} · ${asset.pageKey}`} /><figcaption>{asset.pageKey}</figcaption></figure>;
  };
  const passage = (value: string, pageKey?: string) => value.split(/(<figure\s+id="[^"]+"\s*\/>)/g).map((piece, i) => {
    const match = /^<figure\s+id="([^"]+)"\s*\/>$/.exec(piece);
    if (!match) return <Fragment key={i}>{piece}</Fragment>;
    const matches = images.filter(asset => !asset.evidenceKind && asset.figureId === match[1] && (!pageKey || asset.pageKey === pageKey));
    // Unqualified IDs may repeat across pages. Show each copied region in source order below.
    return <Fragment key={i}>{matches.length === 1 ? (rendered.has(matches[0]!.id) ? null : picture(matches[0]!)) : null}</Fragment>;
  });
  return <div className="practice-prompt">
    {card.stimuli.length ? card.stimuli.map((stimulus, i) => <div className="practice-passage" key={i}>{passage(stimulus.text, stimulus.pageKey)}</div>) : <div className="practice-passage">{passage(card.unit.questionText)}</div>}
    {images.filter(asset => asset.evidenceKind !== "scheme" && !isFullPageEvidence(asset) && !rendered.has(asset.id)).map(picture)}
    {!!card.unit.questionScope?.instruction && <p>{card.unit.questionScope.instruction}</p>}
    {!!card.unit.marks?.children.length && <p>{card.unit.marks.children.map(child => `${child.label}: ${child.maxMarks ?? "?"}`).join(" · ")}</p>}
  </div>;
}

export function PracticeRubric({ unit, images = [] }: { unit: PracticeCard["unit"]; images?: readonly PracticeAsset[] }) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  return <section className="practice-rubric" aria-label={t.scheme}>
    <h3>{t.scheme}</h3>
    <UnitScheme unit={unit} empty={t.noScheme} />
    {images.filter(asset => asset.evidenceKind === "scheme" && !isFullPageEvidence(asset)).map(asset => <figure key={asset.id}><img src={assetSrc(asset)} alt={`${t.scheme} · ${asset.pageKey}`} /><figcaption>{asset.pageKey}</figcaption></figure>)}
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

export function practiceShortcut(event: KeyboardEvent, mobile: boolean, busy: boolean, dialogOpen: boolean) {
  if (mobile || busy || dialogOpen || event.defaultPrevented || event.isComposing || event.repeat ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const excluded = 'input, textarea, select, [contenteditable], [role="textbox"], dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  if ((event.target instanceof Element && event.target.closest(excluded)) || document.activeElement?.closest(excluded)) return null;
  if (event.key === " ") {
    const focusedControl = ':is(button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="switch"]):focus-visible';
    if ((event.target instanceof Element && event.target.closest(focusedControl)) || document.activeElement?.closest(focusedControl)) return null;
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

export function Practice({ subjects, openSource, departure, anki }: { anki?: PluginContext; subjects: readonly Subject[]; openSource: (session: SessionSummary, unitId: string) => void; departure: PracticeDeparture }) {
  const t = PRACTICE_STRINGS[currentAppLanguage()];
  const [stats, setStats] = useState({ reviewed: 0, known: 0 });
  const ms = currentAppLanguage() === "ms";
  const [cards, setCards] = useState<PracticeCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PracticeFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const mobile = typeof document !== "undefined" && document.documentElement.dataset.mobile === "true";
  const hint = (key: string) => !mobile && <kbd aria-hidden="true" data-key={key} />;
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (mobile && window.matchMedia("(max-width: 767px)").matches) {
      const scroll = pageRef.current?.closest(".main-content");
      if (scroll) scroll.scrollTop = 0;
    } else if (selected) {
      // The list and review share a scroller. A card far down the list can
      // otherwise open its question entirely above the viewport.
      const review = pageRef.current?.querySelector(".practice-review");
      const scroll = review?.closest(".main-content");
      if (review && scroll) {
        const top = review.getBoundingClientRect().top;
        const bounds = scroll.getBoundingClientRect();
        if (top < bounds.top || top >= bounds.bottom) review.scrollIntoView({ block: "start" });
      }
    }
  }, [mobile, selected]);
  const [detail, setDetail] = useState<PracticeDetail | null>(null);
  const [draft, setDraft] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [grading, setGrading] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const [captureView, setCaptureView] = useState<CaptureView>({ phase: "idle", final: "", interim: "" });
  const capture = useRef<VoiceCapture | null>(null);
  const [remove, setRemove] = useState(false);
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
  useEffect(() => {
    let alive = true;
    setDetail(null); setSource(null); setDraft(""); setRevealed(false); setRemove(false);
    if (!selected) return;
    void window.harness["practice:detail"]({ id: selected, displayOnly: true }).then(result => {
      if (!alive) return;
      if (result.ok && result.value) { setDetail(result.value); setDraft(result.value.draft); }
      else setError(result.ok ? t.missing : result.error.message);
    }).catch(() => { if (alive) setError(t.failed); });
    void window.harness["practice:source"]({ id: selected }).then(async result => {
      if (!alive || !result.ok || !result.value) return;
      const address = result.value;
      const list = await window.harness["session:list"]({ subjectId: address.subjectId });
      if (alive && list.ok) setSource(list.value.find(session => session.id === address.sessionId) ?? null);
    }).catch(() => {});
    return () => { alive = false; };
  }, [selected, t]);
  const voiceId = detail?.id;
  const voiceRevision = detail?.assessmentRevision;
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
    if (!detail || draft === detail.draft) { after?.(); return; }
    await run(async () => {
      const result = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: draft });
      if (result.ok) { accept(result.value); after?.(); }
      else setError(result.error.message);
    });
  };
  useLayoutEffect(() => {
    departure.current = after => {
      if (recording) void Promise.resolve(capture.current?.cancel("leave")).then(() => {
        // Cancellation discards uncommitted audio, then persist the typed draft.
        if (!detail || draft === detail.draft) { after(); return; }
        void run(async () => {
          const result = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: draft });
          if (result.ok) { accept(result.value); after(); }
          else setError(result.error.message);
        });
      });
      else void saveDraft(after);
    };
    return () => { departure.current = null; };
  });
  const navigate = (id: string | null) => { if (id !== selected) void saveDraft(() => setSelected(id)); };
  useLayoutEffect(() => {
    if (selected) return registerMobilePractice(navigate);
  });
  const toggleReveal = () => {
    if (!revealed) playSound("reveal");
    setRevealed(!revealed);
  };
  const review = (kind: "known" | "again" | "grade") => {
    if (!detail || recording) return;
    void run(async () => {
      const request = { id: detail.id, revision: detail.assessmentRevision, attemptId: crypto.randomUUID(), answer: draft };
      if (detail.draft !== draft) {
        const stored = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: draft });
        if (!stored.ok) { setError(stored.error.message); return; }
        accept(stored.value);
      }
      if (kind === "grade") setGrading(true);
      try {
        const result = kind === "grade" ? await window.harness["practice:grade"](request)
          : await window.harness["practice:review"]({ ...request, kind });
        if (result.ok) {
          accept(result.value); setDraft(result.value.draft); setRevealed(true);
          setStats(previous => ({ reviewed: previous.reviewed + 1, known: previous.known + Number(kind === "known") }));
          if (kind === "known") feedback("known", "success");
          else if (kind === "again") feedback("again", "tick");
          else if (result.value.latest?.grade) gradeFeedback(result.value.latest.grade);
        }
        else setError(result.error.message);
      } finally { setGrading(false); }
    });
  };
  // Draft edits and live speech updates leave the card list unchanged.
  const groups = useMemo(() => practiceSubjects(cards, subjects), [cards, subjects]);
  const visible = useMemo(() => filterPractice(cards, key, query, filter), [cards, key, query, filter]);
  const index = useMemo(() => visible.findIndex(card => card.id === selected), [visible, selected]);
  const previews = useMemo(() => visible.map(card =>
    card.unit.questionText.replace(/<figure[^>]*\/>/g, "").slice(0, 120)), [visible]);
  useEffect(() => {
    if (mobile || !detail || detail.id !== selected || controlsBusy || remove) return;
    const keydown = (event: KeyboardEvent) => {
      if (pageRef.current?.closest("[inert]")) return;
      const action = practiceShortcut(event, mobile, controlsBusy || locked.current,
        !!document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]'));
      if (!action) return;
      if (action === "previous" || action === "next") {
        const target = visible[index + (action === "previous" ? -1 : 1)];
        if (!target) return;
        event.preventDefault();
        navigate(target.id);
        return;
      }
      event.preventDefault();
      if (action === "reveal") toggleReveal();
      else review(action);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  const marks = detail ? practiceMaximum(detail.unit) : null;
  const schemaAvailable = !!detail?.liveSubjectId && !!detail.settings.schemaId && !!detail.schemaDigest && !!detail.schemaLanguage &&
    subjects.some(subject => subject.id === detail.liveSubjectId && subject.settings.schemaId === detail.settings.schemaId);
  const evidenceAvailable = !!detail && practiceVisualEvidenceReady(detail);
  const changeFilter = (next: PracticeFilter) => { void saveDraft(() => { setFilter(next); setSelected(null); }); };
  const sourceClick = () => { if (source && detail && !recording) void run(async () => {
    if (detail.draft !== draft) {
      const stored = await window.harness["practice:draft"]({ id: detail.id, revision: detail.revision, text: draft });
      if (!stored.ok) { setError(stored.error.message); return; }
      accept(stored.value);
    }
    // Revalidate at click time; the previous source check may predate a PDF replacement.
    const result = await window.harness["practice:source"]({ id: detail.id });
    if (result.ok && result.value?.sessionId === source.id && result.value.subjectId === source.subjectId) openSource(source, detail.unit.unitId);
    else { setSource(null); setError(t.sourceMissing); }
  }); };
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
  return <div className="page practice-page" ref={pageRef}>
    <header className="page-hero"><div className="section-label">{t.nav}</div><h1>{t.title}</h1><p>{t.description}</p></header>
    {error && <div className="banner error" role="alert">{error}</div>}
    <div className="practice-layout" data-detail={mobile && !!selected || undefined}>
      <aside className="practice-list">
        <label>{t.subject}<select value={key} disabled={controlsBusy} onChange={event => { const next = event.target.value; void saveDraft(() => { setKey(next); setSelected(null); }); }}>
          <option value="">{t.allSubjects} ({cards.length})</option>
          {groups.map(group => <option key={group.key} value={group.key}>{group.label}{group.archived ? ` (${t.archived} · ${group.key.slice(0, 8)})` : ""} ({group.count})</option>)}
        </select></label>
        <label>{t.search}<input value={query} disabled={controlsBusy} onChange={event => setQuery(event.target.value)} /></label>
        <div className="practice-actions" aria-label={t.filter}>{(["all", "wrong", "unpractised"] as const).map(value => <button type="button" key={value} disabled={controlsBusy} className="secondary-button" aria-pressed={filter === value} onClick={() => changeFilter(value)}>{t.filters[value]}</button>)}</div>
        {loading ? <p role="status">{t.loading}</p> : !visible.length ? <PracticeEmpty hasCards={cards.length > 0} query={query} filter={filter} busy={controlsBusy} reset={() => changeFilter("all")} /> : visible.map((card, i) => <button type="button" className="card practice-card-choice" key={card.id} disabled={controlsBusy} aria-pressed={selected === card.id} onClick={() => navigate(card.id)}>
          <span className="card-title">{card.unit.printedUnitId ?? card.unit.unitId} · {card.source.sessionLabel}</span>
          <span className="card-sub">{previews[i]}</span>
          <span className="practice-status" data-status={card.status}>{card.latest?.kind === "known" ? t.known : t.statuses[card.status]}</span>
        </button>)}
      </aside>
      <section className="practice-review" aria-label={t.review}>
        {mobile && <button type="button" className="secondary-button mobile-practice-back" disabled={controlsBusy} onClick={() => navigate(null)}>{currentAppLanguage() === "ms" ? "← Kembali" : "← Back to cards"}</button>}
        {!detail ? <p className="hint" role="status">{selected ? t.loading : t.choose}</p> : <>
          <div className="practice-actions"><button type="button" className="secondary-button" disabled={controlsBusy || index <= 0} onClick={() => navigate(visible[index - 1]!.id)}>{t.previous}{hint("←")}</button>
            <span>{index < 0 ? "–" : index + 1} / {visible.length}</span>
            <button type="button" className="secondary-button" disabled={controlsBusy || index >= visible.length - 1} onClick={() => navigate(visible[index + 1]!.id)}>{t.next}{hint("→")}</button>
            <button type="button" className="secondary-button" disabled={controlsBusy || visible.length < 2} onClick={() => { const others = visible.filter(card => card.id !== selected); const other = others[Math.floor(Math.random() * others.length)]; if (other) navigate(other.id); }}>{t.shuffle}</button>
            {stats.reviewed > 0 && <span className="practice-status" role="status">{stats.reviewed} {ms ? "disemak" : "reviewed"} · {stats.known} {ms ? t.known : "known"}</span>}
          </div>
          <header className="practice-question-head"><h2>{detail.unit.printedUnitId ?? detail.unit.unitId}</h2><strong>{marks ?? "?"} {t.marks}</strong>
            {anki && <button type="button" className="secondary-button" disabled={controlsBusy} onClick={() => void flagForAnki(anki, detail)}>{ms ? "Simpan ke Anki" : "Flag for Anki"}</button>}
            {source && <button type="button" className="secondary-button" disabled={controlsBusy} onClick={sourceClick}>{t.openOriginal}</button>}
          </header>
          <p className="hint">{detail.source.sessionLabel} · {detail.capture === "reviewed" ? t.reviewedContext : t.captured}</p>
          <PracticePrompt card={detail} images={detail.images} />
          {(detail.gradingBlock || !schemaAvailable || !evidenceAvailable) && <p className="banner" role="status">{t.selfReviewOnly} {detail.gradingBlock ?? t.noPolicy}</p>}
          <label className="practice-answer">{t.answer}<textarea value={draft} onChange={event => setDraft(event.target.value)} disabled={controlsBusy} rows={5} maxLength={20000} /></label>
          <div className="practice-actions">
            <button type="button" className="secondary-button" disabled={busy || captureView.phase === "finishing" || !detail.liveSubjectId} onClick={() => {
              if (recording) void capture.current?.release();
              else { setError(null); capture.current?.start(); }
            }}>{recording ? t.stopRecording : t.record}</button>
            {recording && <button type="button" className="secondary-button" onClick={() => void capture.current?.cancel("release")}>{t.cancel}</button>}
            <button type="button" className="secondary-button" disabled={controlsBusy || !schemaAvailable || !draft.trim()} onClick={normalize}>{formatting ? t.formatting : t.normalize}</button>
          </div>
          {recording && <p role="status" className="hint">{t.recording} {captureView.final} {captureView.interim}</p>}
          <div className="practice-actions">
            <button type="button" className="secondary-button" disabled={controlsBusy || detail.draft === draft} onClick={() => void saveDraft()}>{t.saveDraft}</button>
            <button type="button" className="secondary-button" disabled={controlsBusy} aria-expanded={revealed} onClick={toggleReveal}>{revealed ? t.hide : t.reveal}{hint(ms ? "Ruang" : "Space")}</button>
            <button type="button" className="primary-button" disabled={controlsBusy || !!detail.gradingBlock || !schemaAvailable || !evidenceAvailable || !draft.trim()} onClick={() => review("grade")}>{grading ? t.grading : t.grade}</button>
            {(grading || formatting) && <button type="button" className="secondary-button" onClick={() => void window.harness["practice:cancelGrade"]({ id: detail.id })}>{t.cancel}</button>}
          </div>
          {revealed && <PracticeRubric unit={detail.unit} images={detail.images} />}
          <div className="practice-actions practice-outcome-bar"><button type="button" className="secondary-button practice-known" disabled={controlsBusy} onClick={() => review("known")}>{t.known}{hint("2")}</button>
            <button type="button" className="secondary-button practice-again" disabled={controlsBusy} onClick={() => review("again")}>{t.again}{hint("1")}</button></div>
          <div className="practice-result" aria-live="polite">
            <strong>{t.statuses[detail.status]} · {t.attempts}: {detail.attemptCount}</strong>
            {detail.latest && <p>{t.recent}: {detail.latest.grade ? `${detail.latest.grade.finalMarks} / ${savedMaximum(detail.latest.grade) ?? "?"}` : detail.latest.kind === "known" ? t.known : t.again}</p>}
            {detail.latest?.grade && <GradeItems items={detail.latest.grade.items} language={currentAppLanguage()} />}
            {detail.best && <p>{t.best}: {detail.best.score} / {detail.best.max}</p>}
            {detail.originalGrade && <p>{t.original}: {detail.originalGrade.score} / {detail.originalGrade.max}</p>}
          </div>
          <footer className="practice-footer"><button type="button" className="danger-link" disabled={controlsBusy} onClick={() => setRemove(true)}>{t.remove}</button></footer>
          {remove && <div className="modal-backdrop"><div className="modal small-modal" role="alertdialog" aria-modal="true" aria-label={t.remove}>
            <p>{t.removeWarning}</p><div className="modal-actions"><button type="button" className="secondary-button" data-mobile-back autoFocus disabled={busy} onClick={() => setRemove(false)}>{t.cancel}</button><button type="button" className="danger-link" disabled={busy} onClick={() => void run(async () => {
              const result = await window.harness["practice:remove"]({ id: detail.id, revision: detail.revision });
              if (!result.ok) { setError(result.error.message); return; }
              setCards(previous => previous.filter(card => card.id !== detail.id)); setSelected(null); setRemove(false);
            })}>{t.remove}</button></div>
          </div></div>}
        </>}
      </section>
    </div>
  </div>;
}
