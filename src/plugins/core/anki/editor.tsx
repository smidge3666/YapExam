import { useEffect, useRef, useState } from "react";
import { complete, deletion, fieldsFor, html, ordinals, palette } from "./format.js";
import type { Card, Entry } from "./library.js";

export function Figure({ image, index }: { image: Entry["images"][number]; index: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(image.blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [image]);
  return url ? <img src={url} alt={`Figure ${index + 1} · ${image.side}`} /> : null;
}

export function Preview({ card, entry }: { card: Card; entry: Entry }) {
  const { front, back } = fieldsFor(card);
  const figures = (side: "front" | "back") => card.images.map(i => {
    const image = entry.images[i];
    return image && !image.student && image.side === side && <Figure key={i} image={image} index={i} />;
  });
  return <>{ordinals(card).map(ord => {
    const render = (hidden: boolean) => card.type !== "Cloze" ? front : front.replace(deletion, (_, id, value) =>
      Number(id) === ord + 1 ? `<span class="cloze">${hidden ? "[…]" : value}</span>` : value);
    return <div key={ord} className="anki-preview">
      <small className="anki-side-label">Front{card.type === "Cloze" ? " · " + (ord + 1) : ""}</small>
      <div dangerouslySetInnerHTML={{ __html: render(true) }} />{figures("front")}
      <hr /><small className="anki-side-label">Back</small>
      {card.type === "Cloze" && <div dangerouslySetInnerHTML={{ __html: render(false) }} />}
      <div dangerouslySetInnerHTML={{ __html: back }} />{figures("back")}
    </div>;
  })}</>;
}

function Field({ label, value, change, cloze }: {
  label: string; value: string; change(value: string): void; cloze?(text: string): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [source, toggle] = useState(false);
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.innerHTML = html(value, true);
  }, [source, value]);
  const capture = () => change(ref.current!.innerHTML.replace(/<div>/gi, "<br>").replace(/<\/div>/gi, ""));
  const command = (cmd: string, arg?: string) => {
    const field = ref.current!;
    const selection = window.getSelection();
    if (!selection || !field.contains(selection.anchorNode) || !field.contains(selection.focusNode)) return;
    if (cmd === "Cloze") {
      const text = selection.toString();
      if (!text.trim()) return;
      const ids = Array.from(value.matchAll(deletion), m => Number(m[1]));
      document.execCommand("insertText", false, `{{c${Math.max(0, ...ids) + 1}::${text}}}`);
      cloze?.(field.innerHTML);
    } else {
      document.execCommand(cmd, false, arg);
      capture();
    }
  };
  return <div className="anki-field">
    <div className="anki-actions"><strong>{label}</strong>
      {!source && [["bold","B"],["italic","I"],["underline","U"],["subscript","x₂"],["superscript","x²"],
        ...(cloze ? [["Cloze","Cloze"]] : [])].map(([cmd, text]) =>
        <button key={cmd} type="button" title={cmd} onMouseDown={e => e.preventDefault()} onClick={() => command(cmd!)}>{text}</button>)}
      <button type="button" aria-pressed={source} onClick={() => toggle(!source)}>HTML</button>
    </div>
    {!source && <div className="anki-color-grid" role="group" aria-label={label + " text colors"}>
      {Object.entries(palette).map(([name, hex]) => <button key={name} type="button" className="anki-color"
        aria-label={label + ": " + name + " text"} title={name + " text"} style={{ backgroundColor: hex }}
        onMouseDown={e => e.preventDefault()} onClick={() => command("foreColor", hex)} />)}
    </div>}
    {source ? <textarea aria-label={label + " HTML"} value={value} onChange={e => change(e.target.value)} /> :
      <div ref={ref} role="textbox" aria-label={label} contentEditable onInput={capture}
        onDrop={e => e.preventDefault()} onPaste={e => {
          e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
        }} onKeyDown={e => {
          if (e.key === "Enter") { e.preventDefault(); document.execCommand("insertLineBreak"); }
        }} />}
  </div>;
}

export function Editor({ initial, entry, close }: {
  initial: Card; entry: Entry; close(card?: Card): void;
}) {
  const [card, set] = useState(() => ({ ...initial, rich: true,
    front: html(initial.front, initial.rich), back: html(initial.back, initial.rich) }));
  const cloze = card.type === "Cloze";
  return <div className="anki-card">
    <label>Note type <select value={card.type ?? "Basic"} onChange={e => set({ ...card, type: e.target.value as Card["type"] })}>
      <option>Basic</option><option>Cloze</option></select></label>
    <Field label={cloze ? "Text" : "Front"} value={card.front} change={front => set({ ...card, front })}
      cloze={front => set({ ...card, front, type: "Cloze" })} />
    <Field label={cloze ? "Extra" : "Back"} value={card.back} change={back => set({ ...card, back })} />
    {entry.images.map((image, i) => !image.student && <label key={i}>
      <input type="checkbox" checked={card.images.includes(i)} onChange={e => set({ ...card,
        images: e.target.checked ? [...card.images, i] : card.images.filter(n => n !== i) })} />
      Figure {i + 1} · {image.side}<Figure image={image} index={i} />
    </label>)}
    {complete(card) ? <Preview entry={entry} card={card} /> :
      <small>{cloze ? "Select text and choose Cloze. Number deletions consecutively from 1." : "Fill both fields to save."}</small>}
    <div className="anki-actions">
      <button className="primary-button" disabled={!complete(card)} onClick={() => close({ ...card, modified: Date.now() })}>Save</button>
      <button className="secondary-button" onClick={() => close()}>Cancel</button>
    </div>
  </div>;
}
