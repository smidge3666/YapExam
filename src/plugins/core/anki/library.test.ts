import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { ankiSource, type AnkiSource } from "@shared/anki.js";
import type { PracticeDetail } from "@shared/practice.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { draft, flag, generate, list, batches, remove, commit, resolveLanguages, subjectFolders } from "./library.js";

const source: AnkiSource = {
  key: "one", title: "Q1", subjectId: "subject", question: "What?", scheme: "Solution", answer: "Guess",
  images: [{ bytes: new Uint8Array([1,2,3]), side: "front", mimeType: "image/png" }],
};

it("projects visible Practice content only, keeping scheme figures on the back", () => {
  const input = { source: { sessionLabel: "Session", locator: "q1" }, schemaLanguage: "en", unit: { questionText: 'What? <figure id="f1"/>', rubric: { schemeText: "A" } },
    draft: "private", settings: { unrelated: true }, images: [
      { pageKey: "q:01", figureId: "f1" }, { pageKey: "s:01", figureId: "solution", evidenceKind: "scheme" },
      { pageKey: "q:01", figureId: "source-page-q:01", evidenceKind: "question" },
    ] } as unknown as PracticeDetail;
  const result = ankiSource(input, "B");
  expect(result).toMatchObject({ question: "What?", scheme: "A", answer: "B", schemaLanguage: "en" });
  expect(result.images.map(i => i.side)).toEqual(["front", "back"]);
  expect(JSON.stringify(result)).not.toMatch(/unrelated|private/);
});

it("uses only the selected MCQ's verified key, even when the rubric contains a shared key table", async () => {
  const input = { source: { sessionLabel: "Paper", locator: "q2" }, unit: {
    questionText: "Select a metal. A Oxygen B Iron", printedUnitId: "2",
    rubric: { schemeText: "1 A | 2 B | 3 C" }, choice: { key: { id: "B" } },
  }, images: [] } as unknown as PracticeDetail;
  const projected = ankiSource(input, "A");
  expect(projected.scheme).toBe("B");
  expect(projected.question).toContain("Iron");
  delete input.unit.choice!.key;
  expect(ankiSource(input, "A").scheme).toBe("");
});

const basic = { type: "Basic", front: "Prompt", back: "Solution", images: [1] };
const entry = { ...source, images: [{ side: "front" as const, blob: new Blob(["crop"]) }], created: 0, cards: [] };

it("keeps archived Practice captures with the same subject across a rename", () => {
  const previous = { ...entry, title: "History · Paper · Q1" };
  const archived = { ...entry, key: JSON.stringify([entry.subjectId, "hash", "Q2", "digest"]),
    subjectId: null, subjectLabel: "World History", created: 2 };
  const other = { ...archived, key: JSON.stringify(["other", "hash", "Q2", "digest"]) };
  const folders = subjectFolders([previous, archived, other]);
  expect(folders.get("subject")).toEqual({ name: "World History", items: [previous, archived] });
  expect(folders.get("other")).toEqual({ name: "World History (2)", items: [other] });
});

function mock(results: unknown) {
  const run = vi.fn().mockResolvedValue({ text: JSON.stringify({ results }) });
  return { ctx: { agents: { run } } as unknown as PluginContext, run };
}

it("maps reordered sources and selected images without student answers or ink", async () => {
  const { ctx, run } = mock([{ id: 2, cards: [{ ...basic, images: [2] }] }, { id: 1, cards: [basic] }]);
  const signal = new AbortController().signal;
  const rows = await generate(ctx, [entry, { ...entry, key: "two", images: [
    { ...entry.images[0]!, excluded: true }, { ...entry.images[0]!, student: true }, ...entry.images,
  ] }], signal);
  expect(run).toHaveBeenCalledOnce();
  const [, { content }, options] = run.mock.calls[0]!;
  expect(options.subjectId).toBeUndefined();
  expect(content).toHaveLength(3);
  expect(content[0].text).not.toMatch(/Guess|student|answer/i);
  expect(JSON.parse(content[0].text).questions[1]).toEqual({ id: 2, question: "What?", markingScheme: "Solution",
    images: [{ number: 2, source: "question" }] });
  expect(rows.map(r => [r.key, r.cards[0]?.images])).toEqual([["two", [2]], ["one", [0]]]);
});

it("resolves live subject schema languages, falls back only for archived subjects, and fails closed on unreadable schemas", async () => {
  const bio = { ...entry, key: "bio", subjectId: "sub-bio", schemaLanguage: "ms" };
  const plain = { ...entry, key: "plain", subjectId: "sub-plain", schemaLanguage: "ms" };
  const archived = { ...entry, key: "archived", subjectId: null, schemaLanguage: "en-GB" };
  const legacyArchived = { ...entry, key: "legacy", subjectId: "deleted-sub" };
  const subjects = [
    { id: "sub-bio", name: "Biology", settings: { schemaId: "general" } },
    { id: "sub-plain", name: "Math", settings: { schemaId: null } },
    { id: "sub-broken", name: "Chemistry", settings: { schemaId: "broken" } },
  ];
  const schemas = [
    { id: "general", language: "en" },
    { id: "broken", language: null },
  ];
  const languages = resolveLanguages([bio, plain, archived, legacyArchived], subjects, schemas);
  expect([...languages.entries()]).toEqual([["bio", "en"], ["archived", "en-GB"]]);

  const card = { ...basic, images: [] };
  const { ctx, run } = mock([
    { id: 1, cards: [card] }, { id: 2, cards: [card] }, { id: 3, cards: [card] }, { id: 4, cards: [card] },
  ]);
  await generate(ctx, [bio, plain, archived, legacyArchived], new AbortController().signal, languages);
  const sent = JSON.parse(run.mock.calls[0]![1].content[0].text).questions;
  expect(sent.map((q: { targetLanguage?: string }) => q.targetLanguage)).toEqual(["en", undefined, "en-GB", undefined]);

  expect(() => resolveLanguages([{ ...entry, key: "chem", subjectId: "sub-broken" }], subjects, schemas))
    .toThrow(/Chemistry/);
  expect(() => resolveLanguages([{ ...entry, key: "missing", subjectId: "sub-missing" }],
    [{ id: "sub-missing", name: "Physics", settings: { schemaId: "absent" } }], schemas))
    .toThrow(/Physics/);
});

it("rejects invalid cards, incomplete source sets and cross-source image references", async () => {
  const signal = new AbortController().signal;
  for (const card of [{ ...basic, type: "Cloze" }, { ...basic, type: "Other" }, { ...basic, front: "" },
    ...[[0], [2], ["1"], [1,1], null].map(images => ({...basic, images}))]) {
    await expect(generate(mock([{ id: 1, cards: [card] }]).ctx, [entry], signal)).rejects.toThrow("Invalid");
  }
  const row = { id: 1, cards: [basic] };
  for (const results of [[row], [row,row], [row,{ ...row, id: 2 }]])
    await expect(generate(mock(results).ctx, [entry,entry], signal)).rejects.toThrow("Invalid");
});

it("splits before dispatch, blocks empty inputs and honours cancellation", async () => {
  expect(batches([entry,entry,entry], null, 512).map(g => g.length)).toEqual([2,1]);
  expect(batches([entry,entry], 3500, 8192)).toHaveLength(2);
  const { ctx, run } = mock([]);
  const controller = new AbortController();
  await expect(generate(ctx, [{ ...entry, question: "", images: [] }], controller.signal)).rejects.toThrow("Select");
  controller.abort();
  await expect(generate(ctx, [entry], controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(run).not.toHaveBeenCalled();
});

it("deduplicates pending snapshots and allows reflagging after export", async () => {
  expect(await Promise.all([flag(source), flag(source)])).toEqual([true, false]);
  await commit([{ ...entry, cards: [draft("Q", "A", [])] }]);
  expect((await list())[0]?.cards).toHaveLength(1);
  await commit([], [source.key]);
  expect(await flag(source)).toBe(true);
  await remove(source.key);
});

it("packs long sources into numbered sheets in one generation call and preserves original image indices", async () => {
  const ctx2d = { fillRect: vi.fn(), scale: vi.fn(), fillText: vi.fn(), drawImage: vi.fn() };
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", async () => ({ width: 320, height: 80, close }));
  vi.stubGlobal("document", { createElement: () => ({
    getContext: () => ctx2d, toBlob: (done: BlobCallback) => done(new Blob(["sheet"], { type: "image/jpeg" })),
  }) });
  try {
    const images = Array.from({ length: 7 }, () => ({ side: "front" as const, blob: new Blob(["crop"]) }));
    const { run } = mock([{ id: 1, cards: [{ ...basic, images: [7] }] }]);
    const cards = await generate({ agents: { run } } as unknown as PluginContext,
      [{ ...source, created: 1, cards: [], images }], new AbortController().signal);
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]![1].content).toHaveLength(5);
    expect(ctx2d.fillText.mock.calls.map(c => c[0])).toEqual(images.map((_, i) => "Figure " + (i + 1)));
    expect(cards[0]?.cards[0]?.images).toEqual([6]);
    expect(close).toHaveBeenCalledTimes(7);
  } finally { vi.unstubAllGlobals(); }
});

it("upgrades v1 without losing edits and never resurrects a removed receipted copy", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  try {
    const { receipts, retire } = await import("./library.js");
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("yapexam-core-anki", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("questions", { keyPath: "key" })
        .add({ ...source, created: 1, images: [], cards: [draft("Edited", "Saved", [])] });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => { open.result.close(); resolve(); };
    });
    expect(await flag(source, "duplicate")).toBe(false);
    expect((await list())[0]?.cards[0]?.front).toBe("Edited");
    await remove(source.key);
    expect(await flag(source, "duplicate")).toBe(false);
    expect(await list()).toEqual([]);
    expect(await flag(source, "fresh")).toBe(true);
    await commit([], [source.key]);
    expect(await flag(source, "fresh")).toBe(false);
    expect(await receipts()).toEqual([{ id: "duplicate", outcome: "existing" }, { id: "fresh", outcome: "saved" }]);
    await retire("fresh");
    await retire("duplicate");
    expect(await receipts()).toEqual([]);
    expect(await list()).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});

it("rolls back both records on quota failure and refuses revoked writes", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const add = IDBObjectStore.prototype.add;
  const spy = vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function(this: IDBObjectStore, value, key) {
    if (this.name === "receipts") throw new DOMException("Full", "QuotaExceededError");
    return add.call(this, value, key);
  });
  try {
    const { receipts } = await import("./library.js");
    await expect(flag(source, "full")).rejects.toBeDefined();
    spy.mockRestore();
    await expect(flag(source, "aborted", AbortSignal.abort())).rejects.toThrow();
    expect(await list()).toEqual([]);
    expect(await receipts()).toEqual([]);
  } finally { spy.mockRestore(); vi.unstubAllGlobals(); }
});
