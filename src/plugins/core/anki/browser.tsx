import { useMemo, useState } from "react";
import { Editor, Figure, Preview } from "./editor.js";
import { deletion, html, plain } from "./format.js";
import { draft, type Card, type Entry } from "./library.js";

type Editing = { key: string; card: Card };
type Row = { id: string; entry: Entry; card?: Card; cue: string };
const rowId = (entry: Entry, card?: Card) => JSON.stringify([entry.key, card?.id ?? null]);
function rowsFor(entries: Entry[]): Row[] {
  return entries.flatMap<Row>(entry => entry.cards.length ? entry.cards.map(card => ({
    id: rowId(entry, card), entry, card,
    cue: plain(html(card.front, card.rich)).replace(deletion, "$2") || entry.title,
  })) : [{ id: rowId(entry), entry, cue: entry.question.trim() || entry.title }]);
}

/** The table contains text only. Figures and editable HTML mount for one selected note. */
export function CardBrowser({ entries, locked, editor, edit, saveEntries, remove, exportEntry }: {
  entries: Entry[]; locked: boolean; editor?: Editing; edit(value?: Editing): void;
  saveEntries(entries: Entry[]): void; remove(entry: Entry): void; exportEntry(entry: Entry): void;
}) {
  const rows = useMemo(() => rowsFor(entries), [entries]);
  const [focus, setFocus] = useState("");
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const active = rows.find(r => r.id === focus) ?? rows[0];
  if (!active) return null;
  const { entry, card } = active;
  const notes = rows.filter(r => r.card);
  const selected = notes.filter(r => checked.has(r.id));
  const setSelection = (ids: Set<string>) => { setConfirmation(null); setChecked(ids); };
  const open = (initial: Card) => { setConfirmation(null); edit({ key: entry.key, card: initial }); };
  const actions = <div className="anki-actions"><strong>{entry.title}</strong>
    <button className="secondary-button" disabled={locked} onClick={() => open(draft(entry.question, entry.scheme, []))}>Add card</button>
    {confirmation === "source:" + entry.key ? <>
      <button className="danger-link" disabled={locked} onClick={() => { setConfirmation(null); remove(entry); }}>Confirm remove question</button>
      <button className="secondary-button" onClick={() => setConfirmation(null)}>Cancel</button></> :
      <button className="danger-link" disabled={locked} onClick={() => setConfirmation("source:" + entry.key)}>Remove question</button>}
  </div>;
  function deleteNotes() {
    const ids = new Set(selected.map(r => r.id));
    // Save all changed entries together; an empty entry remains available as a queued question.
    const changes = entries.flatMap(e => {
      const cards = e.cards.filter(c => !ids.has(rowId(e, c)));
      return cards.length === e.cards.length ? [] : [{ ...e, cards }];
    });
    setSelection(new Set());
    if (changes.length) saveEntries(changes);
  }
  return <div className="anki-browser">
    <section aria-label="Card list" className="anki-index">
      <div className="anki-actions anki-selection">
        <label><input type="checkbox" aria-label="Select all visible notes" disabled={locked || !notes.length}
          checked={!!notes.length && selected.length === notes.length} ref={node => { if (node) node.indeterminate = selected.length > 0 && selected.length < notes.length; }}
          onChange={e => setSelection(new Set(e.target.checked ? notes.map(r => r.id) : []))} /> Select all</label>
        <small>{selected.length} selected</small>
        {!!selected.length && (confirmation === "notes" ? <>
          <button className="danger-link" disabled={locked} onClick={deleteNotes}>Confirm delete {selected.length}</button>
          <button className="secondary-button" onClick={() => setConfirmation(null)}>Cancel</button>
        </> : <button className="danger-link" disabled={locked} onClick={() => setConfirmation("notes")}>Delete selected</button>)}
      </div>
      <div className="anki-rows" aria-label="Saved notes and queued questions">
        {rows.map(r => <div className="anki-row" key={r.id} data-active={r.id === active.id}>
          {r.card ? <input type="checkbox" aria-label={`Select note: ${r.cue}`} disabled={locked} checked={checked.has(r.id)}
            onChange={e => { const next = new Set(checked); if (e.target.checked) next.add(r.id); else next.delete(r.id); setSelection(next); }} /> : <span />}
          <button className="anki-row-open" disabled={locked} aria-pressed={r.id === active.id} title={r.cue}
            onClick={() => { setConfirmation(null); setFocus(r.id); }}>
            <span>{r.cue}</span><small>{r.card ? r.card.type ?? "Basic" : "Queued"}</small>
          </button>
        </div>)}
      </div>
    </section>
    <article className="anki-detail" aria-label="Selected card">
      {actions}
      {editor?.key === entry.key ? <Editor key={editor.card.id} entry={entry} initial={editor.card} close={next => {
        edit(undefined);
        if (!next) return;
        const exists = entry.cards.some(c => c.id === next.id);
        setFocus(rowId(entry, next));
        saveEntries([{ ...entry, cards: exists ? entry.cards.map(c => c.id === next.id ? next : c) : [...entry.cards, next] }]);
      }} /> : card && <>
        <div className="anki-actions"><strong>{card.type ?? "Basic"}</strong>
          <button className="secondary-button" disabled={locked} onClick={() => open(card)}>Edit card</button></div>
        <Preview entry={entry} card={card} />
      </>}
      <details key={entry.key + (card ? ':ready' : ':queued')} open={!card}>
        <summary>Source question</summary><p>{entry.question}</p><small>Marking scheme</small><p>{entry.scheme || "No scheme saved"}</p>
        {!!entry.cards.length && <button className="secondary-button" disabled={locked} onClick={() => exportEntry(entry)}>Export question</button>}
        {entry.images.map((image, i) => !image.student && <figure key={i}><Figure image={image} index={i} />
          {!entry.cards.length && <label><input type="checkbox" checked={!image.excluded} disabled={locked}
            onChange={() => saveEntries([{ ...entry, images: entry.images.map(item => item === image ? { ...item, excluded: !item.excluded } : item) }])} />
            Send figure {i + 1} · {image.side}</label>}
        </figure>)}
      </details>
    </article>
  </div>;
}
