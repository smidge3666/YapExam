import { it, expect, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { trackTempDir } from "../../../app/main/test-support/temp-dirs.js";
import { buildPackage } from "./apkg.js";
import { draft, type Entry } from "./library.js";

vi.mock("sql.js/dist/sql-wasm-browser.wasm?url&inline", () => ({
  default: "data:application/wasm;base64," + readFileSync("node_modules/sql.js/dist/sql-wasm-browser.wasm").toString("base64"),
}));

it("exports approved cards with stable IDs, safe text and shared media", async () => {
  const dir = await trackTempDir("anki-export-");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const first = { ...draft("A < B?", "Yes & <script>\n[sound:x]", [0]), approved: true };
  const second = { ...draft("H₂O?", "Water", [0]), approved: true };
  const row: Entry = { key: "1", title: "Exam", created: 1, subjectId: null, question: "", scheme: "", answer: "",
    cards: [first, second, draft("Skip", "No", [])], images: [{ side: "front", blob: new Blob([png], { type: "image/png" }) }] };
  const bytes = await buildPackage([row], "Science::Water");
  const files = unzipSync(bytes);
  expect(Object.keys(files).sort()).toEqual(["0", "collection.anki2", "media"]);
  expect(Buffer.from(files["0"]!)).toEqual(png);
  const media = JSON.parse(strFromU8(files.media!));
  const path = join(dir, "collection.anki2");
  writeFileSync(path, files["collection.anki2"]!);
  const db = new DatabaseSync(path);
  try {
    const notes = db.prepare("SELECT * FROM notes ORDER BY id").all();
    expect(notes.map(n => n.guid)).toEqual([first.id, second.id]);
    expect(notes[0]!.flds).toContain('A &lt; B?<img src="' + media[0] + '">\x1f');
    expect(notes[0]!.flds).toContain("Yes &amp; &lt;script&gt;<br>&#91;sound:x]");
    expect(db.prepare("SELECT * FROM cards").all()).toHaveLength(2);
    expect(db.prepare("PRAGMA integrity_check").get()).toMatchObject({ integrity_check: "ok" });
  } finally { db.close(); }
});
