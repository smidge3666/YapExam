import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { ankiSource, type AnkiSource } from "@shared/anki.js";
import type { PracticeDetail } from "@shared/practice.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { draft, flag, generate, list, parseCards, remove, save } from "./library.js";

const source: AnkiSource = {
  key: "one", title: "Q1", subjectId: "subject", question: "What?", scheme: "Solution", answer: "Guess",
  images: [{ bytes: new Uint8Array([1,2,3]), side: "front", mimeType: "image/png" }],
};

it("projects visible Practice content only, keeping scheme figures on the back", () => {
  const input = { source: { sessionLabel: "Session", locator: "q1" }, unit: { questionText: 'What? <figure id="f1"/>', rubric: { schemeText: "A" } },
    draft: "private", settings: { unrelated: true }, images: [
      { pageKey: "q:01", figureId: "f1" }, { pageKey: "s:01", figureId: "solution", evidenceKind: "scheme" },
      { pageKey: "q:01", figureId: "source-page-q:01", evidenceKind: "question" },
    ] } as unknown as PracticeDetail;
  const result = ankiSource(input, "B");
  expect(result).toMatchObject({ question: "What?", scheme: "A", answer: "B" });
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
  const run = vi.fn().mockResolvedValue({ text: '{"cards":[{"front":"Name a metal","back":"Iron","images":[]}]}' });
  await generate({ agents: { run } } as unknown as PluginContext, { ...projected, created: 0, cards: [], images: [] }, new AbortController().signal);
  expect(JSON.parse(run.mock.calls[0]![1].content[0].text)).toMatchObject({ markingScheme: "B", studentAnswer: "A" });
  delete input.unit.choice!.key;
  expect(ankiSource(input, "A").scheme).toBe("");
});

it("persists independent drafts, suppresses duplicate flags and sends the selected snapshot once", async () => {
  expect(await Promise.all([flag(source), flag(source)])).toEqual([true, false]);
  const [entry] = await list();
  const run = vi.fn(async () => ({ text: JSON.stringify({ cards: [{ front: "Prompt", back: "Answer", images: [1] }] }) }));
  const ctx = { agents: { run } } as unknown as PluginContext;
  const ctrl = new AbortController();
  const cards = await generate(ctx, entry!, ctrl.signal);
  expect(run).toHaveBeenCalledWith("cards", { content: [
    { type: "text", text: expect.stringContaining("Solution") }, { type: "image", mimeType: "image/png", data: "AQID" },
  ] }, { subjectId: "subject", signal: ctrl.signal });
  expect(cards[0]).toMatchObject({ approved: false, images: [0] });
  await save({ ...entry!, cards: [...cards, draft("Extra", "Manual", [])] });
  expect(await flag(source)).toBe(false);
  expect((await list())[0]!.cards).toHaveLength(2);
  ctrl.abort();
  await expect(generate(ctx, entry!, ctrl.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(run).toHaveBeenCalledTimes(1);
  await remove(entry!.key);
  expect(await list()).toEqual([]);
});

it("rejects malformed batches and invented image references as a whole", () => {
  for (const images of [[0], [2], ["1"], [1,1], null]) {
    expect(() => parseCards(JSON.stringify({ cards: [{ front: "Q", back: "A", images }] }), 1)).toThrow();
  }
  for (const text of ["{}", "null", "invalid", '{"cards":[]}']) expect(() => parseCards(text, 1)).toThrow();
});

it("maps the model's image numbers back to selected figures and keeps student ink out of generated cards", async () => {
  const blob = new Blob([new Uint8Array([1])], { type: "image/png" });
  const run = vi.fn(async () => ({ text: '{"cards":[{"front":"Prompt","back":"Solution","images":[1,2]}]}' }));
  const ctx = { agents: { run } } as unknown as PluginContext;
  const cards = await generate(ctx, { ...source, cards: [], created: 1, images: [
    { side: "front", blob, excluded: true }, { side: "back", blob }, { side: "back", student: true, blob },
  ] }, new AbortController().signal);
  expect(run).toHaveBeenCalledWith("cards", { content: [
    { type: "text", text: expect.stringContaining("student answer") }, expect.anything(), expect.anything(),
  ] }, expect.anything());
  expect(cards[0]?.images).toEqual([1]);
});
