import { visionImages } from "./vision.js";
import type { AnkiSource } from "@shared/anki.js";
import { encodeBase64 } from "@shared/base64.js";
import type { PluginAgentContentPart, PluginContext } from "@shared/plugin-sdk.js";

export type Card = {
  id: string; front: string; back: string; images: number[]; approved: boolean;
  accent: "plain" | "blue" | "green"; modified: number;
};
export type Entry = Omit<AnkiSource, "images"> & {
  images: { side: "front" | "back"; student?: boolean; excluded?: boolean; blob: Blob }[];
  cards: Card[];
  created: number;
};

export function draft(front: string, back: string, images: number[]): Card {
  return { id: crypto.randomUUID(), front, back, images, approved: false, accent: "blue", modified: Date.now() };
}

export function parseCards(text: string, imageCount: number): Card[] {
  const invalid = Error("The model returned no usable cards. Check the source or write a card manually.");
  let parsed;
  try { parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")); }
  catch { throw invalid; }
  const valid = (s: unknown): s is string => typeof s === "string" && !!s.trim() && s.length <= 20000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s);
  if (!Array.isArray(parsed?.cards) || !parsed.cards.length || parsed.cards.length > 12) throw invalid;
  return parsed.cards.map((c: Record<string, unknown>) => {
    if (!valid(c?.front) || !valid(c.back) || !Array.isArray(c.images) ||
      c.images.some(i => !Number.isInteger(i) || i < 1 || i > imageCount) || new Set(c.images).size !== c.images.length) throw invalid;
    return draft(c.front.trim(), c.back.trim(), c.images.map(i => i - 1));
  });
}

export async function generate(ctx: PluginContext, entry: Entry, signal: AbortSignal) {
  const indices = entry.images.flatMap((image, index) => image.excluded ? [] : [index]);
  if (!entry.question.trim() && !indices.some(i => entry.images[i]!.side === "front" && !entry.images[i]!.student))
    throw Error("No question text saved. Select a question figure in Source question or write the card manually.");
  const images = indices.map(index => entry.images[index]!);
  const blobs = await visionImages(images.map(image => image.blob), signal);
  const content: PluginAgentContentPart[] = [{ type: "text", text: JSON.stringify({
    question: entry.question, markingScheme: entry.scheme, studentAnswer: entry.answer,
    images: images.map(({ side, student }, i) => ({
      number: i + 1, source: student ? "student answer" : side === "front" ? "question" : "marking scheme",
    })),
  }) }];
  for (const blob of blobs) {
    content.push({ type: "image", mimeType: blob.type === "image/jpeg" ? "image/jpeg" : "image/png",
      data: encodeBase64(new Uint8Array(await blob.arrayBuffer())) });
  }
  signal.throwIfAborted();
  const result = await ctx.agents.run("cards", { content }, { subjectId: entry.subjectId, signal });
  signal.throwIfAborted();
  return parseCards(result.text, images.length).map(card => ({
    ...card, images: card.images.map(i => indices[i]!).filter(i => !entry.images[i]!.student),
  }));
}

// Blob-backed images stay outside the SDK's 2 MiB JSON preference file.
// Each edit and each generated batch commits as a single record.
function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("yapexam-core-anki", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("questions", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openLibrary();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("questions", mode);
      tx.onabort = () => reject(tx.error);
      const request = work(tx.objectStore("questions"));
      tx.oncomplete = () => resolve(request.result);
    });
  } finally { db.close(); }
}

let pending = Promise.resolve();
function serialize<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(() => {}, () => {});
  return result;
}
export const list = () => serialize(async () => {
  const rows: Entry[] = await transaction("readonly", store => store.getAll());
  return rows.sort((a, b) => a.created - b.created);
});
export const save = (entry: Entry) => serialize(() => transaction("readwrite", store => store.put(entry)));
export const remove = (key: string) => serialize(() => transaction("readwrite", store => store.delete(key)));

const listeners = new Set<(entry: Entry) => void>();
export function watchFlags(listener: (entry: Entry) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function flag(source: AnkiSource) {
  const entry: Entry = {
    ...source, created: Date.now(), cards: [],
    images: source.images.map(i => ({ side: i.side, student: i.student, blob: new Blob([new Uint8Array(i.bytes)], { type: i.mimeType }) })),
  };
  return serialize(async () => {
    if (await transaction("readonly", store => store.getKey(entry.key)) !== undefined) return false;
    await transaction("readwrite", store => store.add(entry));
    for (const notify of listeners) notify(entry);
    return true;
  });
}
export const complete = (card: Card) => !!card.front.trim() && !!card.back.trim();
