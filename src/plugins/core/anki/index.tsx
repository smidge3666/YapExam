import { createRoot } from "react-dom/client";
import { capture } from "./capture.js";
import { currentAppLanguage } from "../../../app/renderer/i18n.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PluginContext, PluginModule } from "@shared/plugin-sdk.js";
import { Editor, Figure, Preview } from "./editor.js";
import { batches, commit, draft, generate, list, resolveLanguages, subjectFolders, watchFlags, type Card, type Entry } from "./library.js";
export { default as styles } from "./styles.css?inline";

const count = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s");

function failure(error: unknown) {
  if (error instanceof Error && "reason" in error) {
    if (error.reason === "unassigned" || error.reason === "incompatible-model")
      return "Choose a compatible model in Individual models → Anki. For text-only models, uncheck all figures.";
    if (error.reason === "prompt")
      return "Could not load Anki instructions. Check Agents → cardmaker.md and Schemas → anki.md or restore the default.";
    return "Anki generation failed (" + error.reason + "). Check your provider before trying again.";
  }
  return error instanceof Error ? error.message : "Could not finish this action.";
}

function CaptureCounts() {
  const { pending, failed, retryable, storageError } = useSyncExternalStore(capture.subscribe, capture.snapshot);
  const [open, setOpen] = useState(false);
  const ms = currentAppLanguage() === "ms";
  if (storageError) return <div className="anki-captures" role="alert">
    {ms ? "Semak storan dan cuba lagi." : "Anki capture paused. Check storage and retry."}
    <button onClick={() => capture.wake?.()}>{ms ? "Cuba lagi" : "Retry"}</button>
  </div>;
  if (!pending && !failed) return null;
  return <div className="anki-captures" role="status">
    {!!pending && <span>{pending} {ms ? "menunggu" : "pending"}</span>}
    {!!failed && <button aria-expanded={open} onClick={() => setOpen(!open)}>{failed} {ms ? "gagal" : "failed"}</button>}
    {!!failed && open && <>
      {!!retryable && <button onClick={() => { setOpen(false); capture.wake?.("retry"); }}>{ms ? "Cuba lagi" : "Retry"}</button>}
      {failed > retryable && <span>{ms ? "Tandakan semula soalan yang berubah." : "Flag changed questions again."}</span>}
      <button onClick={() => { setOpen(false); capture.wake?.("dismiss"); }}>{ms ? "Tutup" : "Dismiss"}</button>
    </>}
  </div>;
}

export function AnkiPage({ ctx }: { ctx: PluginContext }) {
  const [rows, setRows] = useState<Entry[]>();
  const [folder, select] = useState("");
  const [editor, edit] = useState<{ key: string; card: Card }>();
  const [shared, setShared] = useState<Entry[]>([]);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [writeError, setWriteError] = useState(false);

  const [confirm, setConfirm] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    let live = true;
    void list().then(items => { if (live) setRows(items); }).catch(() => setError("Could not open saved questions."));
    const stop = watchFlags(item => setRows(prev => prev && !prev.some(e => e.key === item.key) ? [...prev, item] : prev));
    return () => { live = false; stop(); active.current?.abort(); };
  }, []);

  if (!rows) return <p role={error ? "alert" : "status"}>{error || "Loading saved questions…"}</p>;
  const folders = subjectFolders(rows);
  const selected = folders.get(folder);
  const visible = selected?.items ?? rows;
  const locked = !!busy || !!editor || writeError;
  const ready = rows.filter(e => e.cards.length);
  const queued = (items: Entry[]) => items.filter(e => !e.cards.length);
  async function update(next: Entry[]) {
    const changes = new Map(next.map(e => [e.key, e]));
    setRows(prev => prev?.map(e => changes.get(e.key) ?? e));
    try { await commit(next); return true; }
    catch { setWriteError(true); return false; }
  }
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
  const save = (entry: Entry) => run(async () => {
    setBusy("Saving…");
    await update([entry]);
  });
  async function clear(items: Entry[]) {
    const keys = new Set(items.map(e => e.key));
    await commit([], [...keys]);
    setRows(prev => prev?.filter(e => !keys.has(e.key)));
    setShared([]);
  }
  const compile = (items: Entry[]) => run(async signal => {
    setBusy("Generating…");
    const [routing, providers, subjects, schemas] = await Promise.all([
      window.harness["settings:getPluginRoleRouting"](undefined),
      window.harness["provider:list"](undefined),
      window.harness["subject:list"](undefined),
      window.harness["schema:list"](undefined),
    ]);
    signal.throwIfAborted();
    if (!routing.ok || !providers.ok) throw Error("Could not load Anki model settings.");
    if (!subjects.ok || !schemas.ok) throw Error("Could not load subject schema settings.");
    const pending = queued(items);
    const languages = resolveLanguages(pending, subjects.value, schemas.value);
    const route = routing.value["plugin:core-anki:cards"];
    const model = providers.value.find(p => p.id === route?.model?.providerId)?.models.find(m => m.id === route?.model?.modelId);
    const groups = batches(pending, model?.contextLength ?? null,
      Math.min(route?.maxOutputTokens ?? Infinity, model?.maxOutputTokens ?? Infinity, 8192), languages);
    let skipped = 0;
    for (const [i, group] of groups.entries()) {
      signal.throwIfAborted();
      setBusy(`Generating batch ${i + 1} of ${groups.length}…`);
      const result = await generate(ctx, group, signal, languages);
      signal.throwIfAborted();
      if (!await update(result)) return;
      skipped += queued(result).length;
    }
    setNotice(skipped ? count(skipped, "question") + " returned no cards and stayed queued." : "Cards saved. Click a preview to edit.");
  });
  const download = (items: Entry[]) => run(async signal => {
    setBusy("Building deck…");
    const { buildPackage } = await import("./apkg.js");
    const bytes = await buildPackage(items, folders);
    signal.throwIfAborted();
    const result = await window.harness["plugins:ankiExport"](bytes);
    signal.throwIfAborted();
    if (!result.ok) throw Error(result.error.message);
    if (result.value === "saved") {
      try { await clear(items); }
      catch { throw Error("Package saved, but the exported questions could not be cleared."); }
      setNotice("Package saved. Exported questions cleared.");
    } else if (result.value === "shared") setShared(items);
    else setNotice("Export cancelled.");
  });
  function removeButton(id: string, label: string, action: () => void) {
    return confirm === id ? <span className="anki-actions">
      <button className="danger-link" disabled={locked} onClick={action}>Confirm {label.toLowerCase()}</button>
      <button className="secondary-button" onClick={() => setConfirm("")}>Cancel</button>
    </span> : <button className="danger-link" disabled={locked} onClick={() => setConfirm(id)}>{label}</button>;
  }
  return <section className="anki-page">
    <header>
      <div><h1>Anki</h1><small>{count(queued(rows).length, "question")} queued · {count(rows.flatMap(e => e.cards).length, "note")}</small></div>
      <div className="anki-actions">
        <button className="secondary-button" disabled={locked || !queued(rows).length} onClick={() => { select(""); void compile(rows); }}>Generate all</button>
        <button className="primary-button" disabled={locked || !ready.length} onClick={() => download(ready)}>Export all (.apkg)</button>
      </div>
    </header>
    <CaptureCounts />
    {error && <p role="alert">{error}</p>}
    {writeError && <p role="alert">Unsaved changes. Keep this page open and check storage.
      <button className="secondary-button" disabled={!!busy} onClick={() => run(async () => {
        setBusy("Saving…"); await commit(rows); setWriteError(false); setNotice("Saved locally.");
      })}>Retry save</button></p>}
    {(busy || notice) && <div className="anki-actions" role="status">{busy || notice}
      {busy.startsWith("Generating") && <button className="secondary-button" onClick={() => active.current?.abort()}>Stop</button>}</div>}
    {!!shared.length && <div className="anki-actions">Did you finish sharing the package?
      <button className="secondary-button" disabled={locked} onClick={() => run(async () => {
        setBusy("Clearing…"); await clear(shared.filter(e => rows.includes(e)));
      })}>Yes, clear shared questions</button>
      <button className="secondary-button" onClick={() => setShared([])}>Keep</button>
    </div>}
    {!rows.length ? <div className="anki-empty"><h2>Save your first question</h2>
      <p>Open a question’s ⋯ menu or a Practice card and choose <strong>Flag for Anki</strong>.</p></div> :
    <div className="anki-layout">
      <aside>
        <div className="anki-list">
          <button disabled={locked} aria-pressed={visible === rows} onClick={() => select("")}>All subjects</button>
          {[...folders].map(([key, { name, items }]) => <div key={key} className="anki-folder">
            <button disabled={locked} aria-label={name} aria-pressed={folder === key} onClick={() => select(key)}>
              <strong>▱ {name}</strong><small>{queued(items).length} queued · {count(items.flatMap(e => e.cards).length, "note")}</small>
            </button>
            <button disabled={locked || !queued(items).length} aria-label={"Generate " + name}
              onClick={() => { select(key); void compile(items); }}>Generate</button>
          </div>)}
        </div>
        <small>Generate sends questions, schemes and selected figures to your Anki model. Charges may apply.</small>
      </aside>
      <article>
        {selected && <div className="anki-actions"><strong>YapExam::{selected.name}</strong>
          <button className="secondary-button" disabled={locked || !visible.some(e => e.cards.length)}
            onClick={() => download(visible.filter(e => e.cards.length))}>Export subject</button></div>}
        {visible.map(entry => {
          const editing = editor?.key === entry.key ? editor.card : undefined;
          const open = (card: Card) => { setConfirm(""); edit({ key: entry.key, card }); };
          const editorView = editing && <Editor entry={entry} initial={editing} close={card => {
            edit(undefined);
            if (card) void save({ ...entry, cards: entry.cards.includes(editing)
              ? entry.cards.map(c => c === editing ? card : c) : [...entry.cards, card] });
          }} />;
          return <section key={entry.key} className="anki-group">
            <div className="anki-actions"><strong>{entry.title}</strong>
              <button className="secondary-button" disabled={locked} onClick={() => open(draft(entry.question, entry.scheme, []))}>Add card</button>
              {removeButton(entry.key, "Remove question", () => run(async () => { setBusy("Removing…"); await clear([entry]); }))}
            </div>
            <details open={!entry.cards.length}>
              <summary>Source question</summary><p>{entry.question}</p>
              <small>Marking scheme</small><p>{entry.scheme || "No scheme saved"}</p>
              {!!entry.cards.length && <button className="secondary-button" disabled={locked}
                onClick={() => download([entry])}>Export question</button>}
              {entry.images.map((image, i) => !image.student && <figure key={i}>
                <Figure image={image} index={i} />
                {!entry.cards.length && <label><input type="checkbox" checked={!image.excluded} disabled={locked}
                  onChange={() => save({ ...entry, images: entry.images.map(item => item === image ? { ...item, excluded: !item.excluded } : item) })} />
                  Send figure {i + 1} · {image.side}</label>}
              </figure>)}
            </details>
            {entry.cards.map(card => <div key={card.id}>
              {editing === card ? editorView : <>
                <div className="anki-actions"><strong>{card.type ?? "Basic"}</strong>
                  {removeButton(card.id, "Delete card", () => save({ ...entry, cards: entry.cards.filter(c => c !== card) }))}</div>
                <button className="anki-open" disabled={locked} onClick={() => open(card)}>
                  <Preview entry={entry} card={card} />
                </button>
              </>}
            </div>)}
            {editing && !entry.cards.includes(editing) && editorView}
          </section>;
        })}
      </article>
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
