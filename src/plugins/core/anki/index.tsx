import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import type { PluginContext, PluginModule } from "@shared/plugin-sdk.js";
import { SubjectOverride } from "../../../app/renderer/plugins/PluginRoles.js";
import { manifest } from "./manifest.js";
import { complete, draft, generate, list, remove, save, watchFlags, type Card, type Entry } from "./library.js";
export { default as styles } from "./styles.css?inline";

function Figure({ image, index }: { image: Entry["images"][number]; index: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(image.blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [image]);
  return url ? <img src={url} alt={`Figure ${index + 1} · ${image.side}`} /> : null;
}

const count = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s");

function failure(error: unknown) {
  if (error instanceof Error && "reason" in error) {
    if (error.reason === "unassigned" || error.reason === "incompatible-model")
      return "Choose a compatible model in Individual models → Anki or Subject override. For text-only models, uncheck all figures.";
    if (error.reason === "prompt")
      return "Could not load Anki instructions. Check anki.md in Settings → Agents or restore the default.";
    return "Anki generation failed (" + error.reason + "). Check your provider before trying again.";
  }
  return error instanceof Error ? error.message : "Could not finish this action.";
}

export function AnkiPage({ ctx }: { ctx: PluginContext }) {
  const [rows, setRows] = useState<Entry[]>();
  const [key, select] = useState("");
  const [search, filter] = useState("");
  const [name, setName] = useState(() => localStorage.getItem("core-anki-deck") ?? "YapExam");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [writeError, setWriteError] = useState(false);
  const [writing, setWriting] = useState(0);
  const [confirm, setConfirm] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    let live = true;
    void list().then(items => { if (live) setRows(items); }).catch(() => setError("Could not open saved questions."));
    const stop = watchFlags(item => setRows(prev => prev && !prev.some(e => e.key === item.key) ? [...prev, item] : prev));
    return () => { live = false; stop(); active.current?.abort(); };
  }, []);

  if (!rows) return <p role={error ? "alert" : "status"}>{error || "Loading saved questions…"}</p>;
  const visible = rows.filter(e => [e.title, e.question].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const entry = visible.find(e => e.key === key) ?? visible[0];
  const pending = rows.filter(e => !e.cards.length);
  const cards = rows.flatMap(e => e.cards);
  const approved = cards.filter(c => c.approved).length;
  const locked = !!busy;
  async function update(next: Entry) {
    setError(""); setNotice("");
    setRows(prev => prev?.map(e => e.key === next.key ? next : e));
    setWriting(n => n + 1);
    try {
      await save(next);
      return true;
    } catch {
      setWriteError(true);
      return false;
    } finally { setWriting(n => n - 1); }
  }
  const edit = (card: Card, patch: Partial<Card>) => {
    if (!entry) return;
    const next = { ...card, approved: false, modified: patch.approved === undefined ? Date.now() : card.modified, ...patch };
    update({ ...entry, cards: entry.cards.map(c => c.id === card.id ? next : c) });
  };
  async function run(job: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError(""); setNotice(""); setConfirm("");
    try { await job(controller.signal); }
    catch (e) {
      if (!controller.signal.aborted) setError(failure(e));
      else setNotice("Stopped. Completed cards are saved.");
    } finally { active.current = null; setBusy(""); }
  }
  const compile = (items: Entry[]) => run(async signal => {
    for (const [i, item] of items.entries()) {
      signal.throwIfAborted();
      setBusy(`Generating ${i + 1} of ${items.length}…`);
      select(item.key);
      const result = await generate(ctx, item, signal);
      signal.throwIfAborted();
      // Keep a completed response editable on storage failure. Retry only the local write.
      if (!await update({ ...item, cards: result })) return;
    }
    setNotice("Drafts saved. Review and approve the cards you want to export.");
  });
  const download = () => run(async signal => {
    setBusy("Building deck…");
    const { buildPackage } = await import("./apkg.js");
    const bytes = await buildPackage(rows, name);
    signal.throwIfAborted();
    const result = await window.harness["plugins:ankiExport"](bytes);
    if (!result.ok) throw Error(result.error.message);
    setNotice(result.value === "saved" ? `Saved ${count(approved, "card")} to the Anki package.`
      : result.value === "shared" ? "Share menu opened." : "Export cancelled.");
  });

  return <section className="anki-page">
    <header>
      <div><h1>Anki</h1><small>{count(rows.length, "question")} · {count(cards.length, "card")} · {approved} approved</small></div>
      <div className="anki-actions">
        <SubjectOverride plugin={manifest} initialSubjectId={entry?.subjectId} disabled={locked} />
        {!!rows.length && <>
          <label>Deck <input type="text" value={name} maxLength={120} disabled={locked} onChange={e => {
            setName(e.target.value);
            try { localStorage.setItem("core-anki-deck", e.target.value); } catch { setError("Deck name could not be saved."); }
          }} /></label>
          <button className="primary-button" disabled={locked || !!writing || !name.trim() || !approved}
            onClick={download}>Export approved (.apkg)</button>
        </>}
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    {writeError && <p role="alert">Some edits could not be saved. Keep this page open and check storage.
      <button className="secondary-button" onClick={() => void run(async () => {
        setBusy("Saving…"); for (const row of rows) await save(row); setWriteError(false);
      })} disabled={locked || !!writing}>Retry save</button></p>}
    {(busy || notice) && <div className="anki-actions" role="status">{busy || notice}
      {busy.startsWith("Generating") && <button className="secondary-button" onClick={() => active.current?.abort()}>Stop</button>}</div>}
    {!rows.length ? <div className="anki-empty"><h2>Save your first question</h2>
      <p>Open a question’s ⋯ menu or a Practice card and choose <strong>Flag for Anki</strong>.</p>
      <p>Write cards here or choose a model in Settings → Models → Individual models → Anki.</p></div> :
    <div className="anki-layout">
      <aside>
        <input type="search" aria-label="Search questions" placeholder="Search questions…" value={search}
          onChange={e => { filter(e.target.value); setConfirm(""); }} disabled={locked} />
        <div className="anki-list">
          {!visible.length && <small>No matching questions</small>}
          {visible.map(item => <button key={item.key} aria-pressed={entry === item} disabled={locked} onClick={() => {
            select(item.key); setConfirm(""); setNotice(""); setError("");
          }}>
            <small>{item.title}</small><strong>{item.question || "Image question"}</strong>
            <small>{item.cards.length ? `${item.cards.filter(c => c.approved).length} of ${item.cards.length} approved` : "Queued"}</small>
          </button>)}
        </div>
        {pending.length > 1 && !search && <button className="secondary-button" disabled={locked || !!writing || writeError}
          onClick={() => void compile(pending)}>Generate all queued ({pending.length})</button>}
        <small>Generate sends the question, saved answer, scheme and selected figures to your model provider. Charges may apply.</small>
      </aside>
      {entry && <article key={entry.key}>
        <div className="anki-actions"><strong>{entry.title}</strong>
          <button className="danger-link" disabled={locked} onClick={() => setConfirm(entry.key)}>Remove</button>
        </div>
        {confirm === entry.key && <div className="anki-actions" role="alert">Remove this question and its cards from Anki drafts?
          <button className="secondary-button" onClick={() => setConfirm("")}>Cancel</button>
          <button className="danger-link" disabled={locked} onClick={() => void run(async () => {
            setBusy("Removing…"); await remove(entry.key); setRows(prev => prev?.filter(e => e.key !== entry.key));
          })}>Remove question</button></div>}
        <details open={!entry.cards.length}>
          <summary>Source question</summary>
          <p>{entry.question}</p>
          <small>Marking scheme</small><p>{entry.scheme || "No scheme saved"}</p>
          {entry.answer && <><small>Your saved answer</small><p>{entry.answer}</p></>}
          {entry.images.map((image, i) => <figure key={i}>
            <Figure image={image} index={i} />
            <figcaption><label>
              {!entry.cards.length && <input type="checkbox" checked={!image.excluded} disabled={locked}
                onChange={e => update({ ...entry, images: entry.images.map((item, n) =>
                  n === i ? { ...item, excluded: !e.target.checked } : item) })} />}
              {!entry.cards.length && "Send to vision model · "}Figure {i + 1} · {image.student ? "Your drawing" : image.side}
              {image.blob.size > 3 * 1024 * 1024 && " · Compressed for generation"}
            </label></figcaption>
          </figure>)}
        </details>
        <div className="anki-actions">
          {!entry.cards.length && <button className="primary-button" disabled={locked || !!writing || writeError} onClick={() => void compile([entry])}>Generate cards</button>}
          <button className="secondary-button" disabled={locked} onClick={() => update({ ...entry,
            cards: [...entry.cards, entry.cards.length ? draft("", "", []) : draft(entry.question, entry.scheme, entry.images.flatMap((image, i) => image.student ? [] : [i]))] })}>
            {entry.cards.length ? "+ Add card" : "Write manually"}</button>
          {!!entry.cards.length && <small>{writing ? "Saving…" : writeError ? "Unsaved changes" : "Saved locally"}</small>}
        </div>
        {entry.cards.map((card, i) => <section className="anki-card" key={card.id}>
          <div className="anki-actions">
            <strong>Card {i + 1}</strong>
            <label><input type="checkbox" checked={card.approved} disabled={!complete(card) || locked}
              onChange={e => edit(card, { approved: e.target.checked })} /> {card.approved ? "Approved" : "Approve"}</label>
            <button className="danger-link" disabled={locked} onClick={() => setConfirm(card.id)}>Delete</button>
          </div>
          {confirm === card.id && <div className="anki-actions" role="alert">Delete this card?
            <button className="secondary-button" onClick={() => setConfirm("")}>Cancel</button>
            <button className="danger-link" disabled={locked} onClick={() => {
              update({ ...entry, cards: entry.cards.filter(c => c !== card) }); setConfirm("");
            }}>Delete card</button></div>}
          <div className="anki-fields">
            {(["front", "back"] as const).map(side => <label key={side}>{side === "front" ? "Front" : "Back"}
              <textarea value={card[side]} maxLength={20000} rows={4} disabled={locked} onChange={e => edit(card, { [side]: e.target.value })} />
            </label>)}
          </div>
          <div className="anki-actions">
            <label>Answer style <select disabled={locked} value={card.accent} onChange={e => edit(card, { accent: e.target.value as Card["accent"] })}>
              <option value="plain">Plain</option><option value="blue">Blue · bold</option><option value="green">Green · bold</option>
            </select></label>
            {entry.images.map((image, n) => <label key={n}><input type="checkbox" disabled={locked} checked={card.images.includes(n)}
              onChange={e => edit(card, { images: e.target.checked ? [...card.images, n] : card.images.filter(k => k !== n) })} />
              Figure {n + 1} · {image.student ? "Your drawing" : image.side}</label>)}
          </div>
          <div className="anki-preview" aria-label="Card preview">
            {(["front", "back"] as const).map(side => <div key={side} className={side === "back" ? card.accent : ""}>
              {card[side] || (side === "front" ? "Question" : "Answer")}
              {card.images.map(n => entry.images[n]?.side === side && <Figure key={n} image={entry.images[n]!} index={n} />)}
            </div>)}
          </div>
        </section>)}
      </article>}
    </div>}
  </section>;
}

export default {
  onload(ctx) {
    ctx.ui.registerSidebarView({ id: "library", label: "Anki", icon: "▱", mount(container) {
      // Detach a wrapper on host cleanup so React still owns its children
      // when unmount runs outside the host React commit.
      const wrapper = document.createElement("div");
      container.append(wrapper);
      const root = createRoot(wrapper);
      root.render(<AnkiPage ctx={ctx} />);
      return () => queueMicrotask(() => root.unmount());
    } });
  },
} satisfies PluginModule;
