import { it, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { trackTempDir } from "../../../app/main/test-support/temp-dirs.js";
import { buildPackage } from "./apkg.js";
import { draft, subjectFolders, type Entry } from "./library.js";

vi.mock("sql.js/dist/sql-wasm-browser.wasm?url&inline", () => ({
  default: "data:application/wasm;base64," + readFileSync("node_modules/sql.js/dist/sql-wasm-browser.wasm").toString("base64"),
}));

it("uses the same subdeck for a single question as for its renamed, same-name subject", async () => {
  const dir = await trackTempDir("anki-deck-");
  const row: Entry = { key: "1", title: "Exam", created: 1, subjectId: "first", question: "", scheme: "", answer: "",
    subjectLabel: "Science", cards: [draft("Q", "A", [])], images: [] };
  const old = { ...row, key: "2", subjectId: "second", subjectLabel: "Old name", cards: [draft("Q2", "A2", [])] };
  const fresh = { ...old, key: "3", subjectLabel: "Science", created: 2, cards: [draft("Q3", "A3", [])] };
  const folders = subjectFolders([row, old, fresh]);
  for (const entries of [[row, old, fresh], [old]]) {
    const files = unzipSync(await buildPackage(entries, folders));
    const path = join(dir, entries.length + ".anki2");
    writeFileSync(path, files["collection.anki2"]!);
    const db = new DatabaseSync(path);
    try {
      const decks = JSON.parse(String(db.prepare("SELECT decks FROM col").get()!.decks));
      const names = db.prepare("SELECT did FROM cards ORDER BY id").all().map(c => decks[String(c.did)].name);
      expect(names).toEqual(entries.map(e => e === row ? "YapExam::Science" : "YapExam::Science (2)"));
    } finally { db.close(); }
  }
});

it("exports Basic and Cloze cards with stable IDs, safe text and shared media", async () => {
  const dir = await trackTempDir("anki-export-");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const first = { ...draft("A < B?", "Yes & <script>\n[sound:x]", [0]) };
  const second = { ...draft("H₂O?", '<font color="#aabbcc"><b>Water</b></font>', [0]) };
  const row: Entry = { key: "1", title: "Exam", created: 1, subjectId: null, question: "", scheme: "", answer: "",
    subjectLabel: "Science", cards: [first, second], images: [{ side: "front", blob: new Blob([png], { type: "image/png" }) }] };
  const third = { ...draft("{{c1::One}} {{c2::Two}} {{c1::One}}", "", []), type: "Cloze" as const };
  const bytes = await buildPackage([row, { ...row, subjectLabel: "Maths", cards: [third] }]);
  const files = unzipSync(bytes);
  expect(Object.keys(files).sort()).toEqual(["0", "collection.anki2", "media"]);
  expect(Buffer.from(files["0"]!)).toEqual(png);
  const media = JSON.parse(strFromU8(files.media!));
  const path = join(dir, "collection.anki2");
  writeFileSync(path, files["collection.anki2"]!);
  const db = new DatabaseSync(path);
  try {
    const notes = db.prepare("SELECT * FROM notes ORDER BY id").all();
    expect(notes.map(n => n.guid)).toEqual([first.id, second.id, third.id]);
    expect(notes[0]!.flds).toContain('A &lt; B?<img src="' + media[0] + '">\x1f');
    expect(notes[0]!.flds).toContain("Yes &amp; &lt;script&gt;<br>&#91;sound:x]");
    expect(notes[1]!.flds).toContain('<span style="color:#aabbcc"><b>Water</b></span>');
    const col = db.prepare("SELECT * FROM col").get()!;
    const decks = JSON.parse(String(col.decks));
    const models = JSON.parse(String(col.models));
    expect(models[String(notes[2]!.mid)].type).toBe(1);
    expect(models[String(notes[2]!.mid)].tmpls[0].qfmt).toBe("{{cloze:Text}}");
    const cards = db.prepare("SELECT * FROM cards ORDER BY id").all();
    expect(cards.map(c => decks[String(c.did)].name)).toEqual(["YapExam::Science","YapExam::Science","YapExam::Maths","YapExam::Maths"]);
    expect(cards.map(c => c.ord)).toEqual([0,0,0,1]);
    expect(db.prepare("PRAGMA integrity_check").get()).toMatchObject({ integrity_check: "ok" });
  } finally { db.close(); }
});
