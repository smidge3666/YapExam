import { useEffect, useMemo, useRef, useState } from "react";
import { Editor, Figure, Preview } from "./editor.js";
import { deletion, html, plain } from "./format.js";
import { draft, type Card, type Entry } from "./library.js";

type Editing = { key: string; card: Card };
type Tab = "flagged" | "cards";
type Row = { id: string; entry: Entry; card?: Card; cue: string; hasCards?: boolean };
const rowId = (entry: Entry, card?: Card) => JSON.stringify([entry.key, card?.id ?? null]);

function cardRowsFor(entries: Entry[]): Row[] {
  return entries.flatMap<Row>(entry => entry.cards.map(card => ({
    id: rowId(entry, card),
    entry,
    card,
    cue: plain(html(card.front, card.rich)).replace(deletion, "$2") || entry.title,
  })));
}

function flaggedRowsFor(entries: Entry[]): Row[] {
  return entries.map<Row>(entry => ({
    id: rowId(entry),
    entry,
    cue: entry.question.trim() || entry.title,
    hasCards: entry.cards.length > 0,
  }));
}

/** The table contains text only. Figures and editable HTML mount for one selected note. */
export function CardBrowser({ entries, locked, editor, edit, saveEntries, remove, exportEntry }: {
  entries: Entry[]; locked: boolean; editor?: Editing; edit(value?: Editing): void;
  saveEntries(entries: Entry[]): void; remove(entry: Entry): void; exportEntry(entry: Entry): void;
}) {
  const noteRows = useMemo(() => cardRowsFor(entries), [entries]);
  const flaggedRows = useMemo(() => flaggedRowsFor(entries), [entries]);
  const [tab, setTab] = useState<Tab>(() => noteRows.length > 0 ? "cards" : "flagged");
  const prevNoteCount = useRef(noteRows.length);
  useEffect(() => {
    const prev = prevNoteCount.current;
    prevNoteCount.current = noteRows.length;
    if (prev === 0 && noteRows.length > 0) setTab("cards");
    else if (prev > 0 && noteRows.length === 0) setTab("flagged");
  }, [noteRows.length]);

  const rows = tab === "cards" ? noteRows : flaggedRows;
  const [focus, setFocus] = useState("");
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const active = rows.find(r => r.id === focus) ?? rows[0];
  const fallbackEntry = entries[0];
  if (!fallbackEntry) return null;
  const entry = active?.entry ?? fallbackEntry;
  const card = active?.card;
  const selected = noteRows.filter(r => checked.has(r.id));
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
      <div className="anki-tabs" role="tablist" aria-label="Anki list view">
        <button type="button" role="tab" className="anki-tab" aria-selected={tab === "flagged"} disabled={locked}
          onClick={() => { setConfirmation(null); setTab("flagged"); }}>
          <span>Flagged</span><span className="anki-tab-count">{flaggedRows.length}</span>
        </button>
        <button type="button" role="tab" className="anki-tab" aria-selected={tab === "cards"} disabled={locked}
          onClick={() => { setConfirmation(null); setTab("cards"); }}>
          <span>Cards</span><span className="anki-tab-count">{noteRows.length}</span>
        </button>
      </div>
      {tab === "cards" && <div className="anki-actions anki-selection">
        <label><input type="checkbox" aria-label="Select all visible notes" disabled={locked || !noteRows.length}
          checked={!!noteRows.length && selected.length === noteRows.length} ref={node => { if (node) node.indeterminate = selected.length > 0 && selected.length < noteRows.length; }}
          onChange={e => setSelection(new Set(e.target.checked ? noteRows.map(r => r.id) : []))} /> Select all</label>
        <small>{selected.length} selected</small>
        {!!selected.length && (confirmation === "notes" ? <>
          <button className="danger-link" disabled={locked} onClick={deleteNotes}>Confirm delete {selected.length}</button>
          <button className="secondary-button" onClick={() => setConfirmation(null)}>Cancel</button>
        </> : <button className="danger-link" disabled={locked} onClick={() => setConfirmation("notes")}>Delete selected</button>)}
      </div>}
      <div className="anki-rows" aria-label={tab === "cards" ? "Generated cards" : "Flagged questions"}>
        {!rows.length ? <div className="anki-rows-empty">No cards generated yet.</div> : rows.map(r => (
          <div className="anki-row" key={r.id} data-active={active?.id === r.id} data-has-cards={r.hasCards ? "true" : undefined}>
            {r.card ? <input type="checkbox" aria-label={`Select note: ${r.cue}`} disabled={locked} checked={checked.has(r.id)}
              onChange={e => { const next = new Set(checked); if (e.target.checked) next.add(r.id); else next.delete(r.id); setSelection(next); }} /> : <span />}
            <button className="anki-row-open" disabled={locked} aria-pressed={active?.id === r.id} title={r.cue}
              onClick={() => { setConfirmation(null); setFocus(r.id); }}>
              <span>{r.cue}</span>
              <small>{r.card ? (r.card.type ?? "Basic") : (r.hasCards ? `${r.entry.cards.length} ${r.entry.cards.length === 1 ? "card" : "cards"}` : "Queued")}</small>
            </button>
          </div>
        ))}
      </div>
    </section>
    <article className="anki-detail" aria-label="Selected card">
      {actions}
      {editor?.key === entry.key ? <Editor key={editor.card.id} entry={entry} initial={editor.card} close={next => {
        edit(undefined);
        if (!next) return;
        const exists = entry.cards.some(c => c.id === next.id);
        setTab("cards");
        setFocus(rowId(entry, next));
        saveEntries([{ ...entry, cards: exists ? entry.cards.map(c => c.id === next.id ? next : c) : [...entry.cards, next] }]);
      }} /> : card && <>
        <div className="anki-actions"><strong>{card.type ?? "Basic"}</strong>
          <button className="secondary-button" disabled={locked} onClick={() => open(card)}>Edit card</button></div>
        <Preview entry={entry} card={card} />
      </>}
      <details key={entry.key + (card ? ":ready" : ":queued")} open={!card}>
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
