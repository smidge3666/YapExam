/// <reference path="./sql.d.ts" />
import init from "sql.js/dist/sql-wasm-browser.js";
import wasm from "sql.js/dist/sql-wasm-browser.wasm?url&inline";
import { zipSync, strToU8 } from "fflate";
import { sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { complete, fieldsFor, plain, ordinals } from "./format.js";
import { subjectFolders, subjectKey, type Entry } from "./library.js";

// Anki's legacy deck-package format uses a schema-11 SQLite collection,
// numeric ZIP entries for media, and a JSON map from numbers to filenames.
const schema = `
CREATE TABLE col (id integer primary key, crt integer, mod integer, scm integer, ver integer,
  dty integer, usn integer, ls integer, conf text, models text, decks text, dconf text, tags text);
CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer,
  tags text, flds text, sfld integer, csum integer, flags integer, data text);
CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, mod integer,
  usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer,
  lapses integer, left integer, odue integer, odid integer, flags integer, data text);
CREATE TABLE revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer,
  lastIvl integer, factor integer, time integer, type integer);
CREATE TABLE graves (usn integer, oid integer, type integer);
CREATE INDEX ix_cards_nid ON cards(nid);
CREATE INDEX ix_notes_csum ON notes(csum);
CREATE INDEX ix_cards_sched ON cards(did, queue, due);
`;

const modelId = 1793002314451;
const model = {
  id: modelId, name: "YapExam • Recall", type: 0, mod: 0, usn: -1, sortf: 0, did: null,
  tmpls: [{ name: "Recall", ord: 0, qfmt: "{{Front}}", afmt: "{{FrontSide}}<hr id=answer>{{Back}}",
    bqfmt: "", bafmt: "", did: null }],
  flds: ["Front", "Back"].map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: "Arial", size: 20 })),
  css: `.card{font:20px/1.5 Arial,sans-serif;text-align:center;overflow-wrap:anywhere}
    img{display:block;max-width:100%;max-height:55vh;margin:1em auto}
    hr{opacity:.35;margin:1em auto} .blue{color:#2058a4}.green{color:#15734a}
    .nightMode .blue{color:rgb(98,160,234)}.nightMode .green{color:rgb(87,227,137)}`,
  latexPre: "", latexPost: "", req: [[0, "any", [0]]],
};
const cloze = {
  ...model, id: modelId + 1, name: "YapExam • Cloze", type: 1, req: [],
  css: model.css + ".cloze{font-weight:bold;color:#2478db}",
  flds: model.flds.map((f,i) => ({ ...f, name: i ? "Extra" : "Text" })),
  tmpls: [{ ...model.tmpls[0]!, name: "Cloze", qfmt: "{{cloze:Text}}", afmt: "{{cloze:Text}}<br>{{Extra}}" }],
};

export async function buildPackage(entries: Entry[], folders = subjectFolders(entries)) {
  const selected = entries.flatMap(entry => entry.cards.map(card => ({ entry, card })));
  if (!selected.length || selected.some(({ card }) => !complete(card))) throw Error("Finish editing incomplete cards before exporting.");
  const SQL = await init({ wasmBinary: Uint8Array.from(atob(wasm.split(",")[1]!), ch => ch.charCodeAt(0)) });
  const files: Record<string, Uint8Array> = {};
  const media: string[] = [];
  const now = Date.now();
  const seconds = Math.floor(now / 1000);
  const did = now;
  const deck = { id: did, name: "YapExam", mod: seconds, usn: -1, desc: "", dyn: 0, collapsed: false,
    conf: 1, extendNew: 0, extendRev: 0, newToday: [0,0], revToday: [0,0], lrnToday: [0,0], timeToday: [0,0] };
  const decks: Record<number, typeof deck> = { [did]: deck };
  const ids = new Map<string, number>();
  for (const entry of entries) {
    const key = subjectKey(entry);
    if (ids.has(key)) continue;
    const label = folders.get(key)!.name;
    const name = "YapExam::" + (label.replace(/[\x00-\x1f"<>:]/g, " ").trim() || "Unsorted");
    if (Object.values(decks).some(d => d.name.toLowerCase() === name.toLowerCase()))
      throw Error("Two subjects have the same Anki deck name. Export them separately.");
    const id = did + ids.size + 1;
    decks[id] = { ...deck, id, name };
    ids.set(key, id);
  }
  const db = new SQL.Database();
  let size = 0, position = 0;
  try {
    db.run(schema);
    db.run("INSERT INTO col VALUES(1,?,?,?,11,0,0,0,?,?,?,'{}','{}')",
      [seconds, now, now, JSON.stringify({ nextPos: selected.reduce((n, item) => n + ordinals(item.card).length, 1), curDeck: did, activeDecks: [did] }),
        JSON.stringify({ [modelId]: model, [cloze.id]: cloze }), JSON.stringify(decks)]);
    for (const [i, { entry, card }] of selected.entries()) {
      const fields = fieldsFor(card);
      const sort = plain(fields.front);
      for (const index of card.images) {
        const image = entry.images[index]!;
        if (image.student) continue;
        const data = new Uint8Array(await image.blob.arrayBuffer());
        const filename = "yapexam-" + bytesToHex(sha256(data)) + (image.blob.type === "image/jpeg" ? ".jpg" : ".png");
        if (!media.includes(filename)) {
          size += data.length;
          if (size > 60 * 1024 * 1024) throw Error("Too much media. Use Export question under Source question or deselect figures in the note editor.");
          files[String(media.length)] = data;
          media.push(filename);
        }
        fields[image.side] += `<img src="${filename}">`;
      }
      const id = now + i;
      const modified = Math.floor(card.modified / 1000);

      // Legacy Anki checksum is the first four SHA-1 bytes of the first field.
      const checksum = new DataView(sha1(strToU8(sort)).buffer).getUint32(0);
      db.run("INSERT INTO notes VALUES(?,?,?,?,-1,' YapExam ',?,?,?,0,'')",
        [id, card.id, card.type === "Cloze" ? cloze.id : modelId, modified, fields.front + "\x1f" + fields.back, sort, checksum]);
      for (const ordinal of ordinals(card)) db.run("INSERT INTO cards VALUES(?,?,?,?,?,-1,0,0,?,0,0,0,0,0,0,0,0,'')",
        [now + position, id, ids.get(subjectKey(entry))!, ordinal, modified, ++position]);
    }
    files["collection.anki2"] = db.export();
    files.media = strToU8(JSON.stringify({ ...media }));
    return zipSync(files, { level: 0 });
  } finally { db.close(); }
}
