import { complete } from "./format.js";
import { visionImages } from "./vision.js";
import type { AnkiSource } from "@shared/anki.js";
import { encodeBase64 } from "@shared/base64.js";
import type { PluginAgentContentPart, PluginContext } from "@shared/plugin-sdk.js";
import type { SchemaRef, Subject } from "@shared/types.js";

export type Card = {
  id: string; front: string; back: string; images: number[]; type?: "Basic" | "Cloze"; rich?: boolean;
  accent: "plain" | "blue" | "green"; modified: number;
};
export type Entry = Omit<AnkiSource, "images"> & {
  images: { side: "front" | "back"; student?: boolean; excluded?: boolean; blob: Blob }[];
  cards: Card[];
  created: number;
};

export function draft(front: string, back: string, images: number[]): Card {
  return { id: crypto.randomUUID(), front, back, images, type: "Basic", accent: "plain", modified: Date.now() };
}

// Blob-backed images stay outside the SDK's 2 MiB JSON preference file.
// Each edit and each generated batch commits in a single transaction.
function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("yapexam-core-anki", 2);
    request.onupgradeneeded = event => {
      if (!event.oldVersion) request.result.createObjectStore("questions", { keyPath: "key" });
      request.result.createObjectStore("receipts", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>, name = "questions") {
  const db = await openLibrary();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(name, mode);
      tx.onabort = () => reject(tx.error);
      const request = work(tx.objectStore(name));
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
export function commit(entries: Entry[], deleted: string[] = []) {
  return serialize(() => transaction("readwrite", store => {
    try {
      for (const key of deleted) store.delete(key);
      for (const entry of entries) store.put(entry);
      return store.count();
    } catch (error) { store.transaction.abort(); throw error; }
  }));
}
export const remove = (key: string) => serialize(() => transaction("readwrite", store => store.delete(key)));

const listeners = new Set<(entry: Entry) => void>();
export function watchFlags(listener: (entry: Entry) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type Receipt = { id: string; outcome: "saved" | "existing" };
export const receipts = () => serialize(() => transaction<Receipt[]>("readonly", store => store.getAll(), "receipts"));
export const retire = (id: string) => serialize(() => transaction("readwrite", store => store.delete(id), "receipts"));

export function flag(source: AnkiSource, id?: string, signal?: AbortSignal) {
  const entry: Entry = {
    ...source, created: Date.now(), cards: [],
    images: source.images.map(i => ({ side: i.side, student: i.student, blob: new Blob([new Uint8Array(i.bytes)], { type: i.mimeType }) })),
  };
  return serialize(async () => {
    const db = await openLibrary();
    try {
      const added = await new Promise<boolean>((resolve, reject) => {
        signal?.throwIfAborted();
        const tx = db.transaction(["questions", "receipts"], "readwrite");
        const abort = () => { try { tx.abort(); } catch { /* Already committed. */ } };
        signal?.addEventListener("abort", abort, { once: true });
        const questions = tx.objectStore("questions"), receipts = tx.objectStore("receipts");
        let inserted = false;
        tx.onabort = () => { signal?.removeEventListener("abort", abort); reject(tx.error); };
        tx.oncomplete = () => { signal?.removeEventListener("abort", abort); resolve(inserted); };
        const insert = () => {
          const key = questions.getKey(entry.key);
          key.onsuccess = () => {
            try {
              inserted = key.result === undefined;
              if (inserted) questions.add(entry);
              if (id) receipts.add({ id, outcome: inserted ? "saved" : "existing" });
            } catch { tx.abort(); }
          };
        };
        if (!id) return insert();
        const previous = receipts.get(id);
        previous.onsuccess = () => { if (!previous.result) insert(); };
      });
      if (added) for (const notify of listeners) {
        try { notify(entry); } catch { /* The transaction is already durable. */ }
      }
      return added;
    } finally { db.close(); }
  });
}

export function subjectKey(entry: Entry): string {
  if (entry.subjectId) return entry.subjectId;
  // Archived Practice captures have no live ID. The snapshot key retains it.
  try {
    const key = JSON.parse(entry.key);
    if (Array.isArray(key) && typeof key[0] === "string" && key[0]) return key[0];
  } catch { /* Older records may only have a display name. */ }
  return entry.subjectLabel || entry.title.split(" · ")[0] || "Unsorted";
}

export function subjectFolders(entries: Entry[]) {
  const folders = new Map<string, { name: string; items: Entry[] }>();
  for (const entry of entries) {
    const key = subjectKey(entry);
    const folder = folders.get(key) ?? { name: "", items: [] };
    folder.items.push(entry);
    // Entries are chronological. Prefer the newest captured name after a rename.
    folder.name = entry.subjectLabel?.trim() || entry.title.split(" · ")[0]?.trim() || "Unsorted";
    folders.set(key, folder);
  }
  const used = new Set<string>();
  for (const folder of folders.values()) {
    const base = folder.name;
    for (let n = 2; used.has(folder.name); n++) folder.name = base + " (" + n + ")";
    used.add(folder.name);
  }
  return folders;
}

function selected(entry: Entry) {
  return entry.images.flatMap((image, i) => image.excluded || image.student ? [] : [i]);
}

export function resolveLanguages(
  entries: readonly Entry[],
  subjects: readonly { id: string; name: string; settings: Pick<Subject["settings"], "schemaId"> }[],
  schemas: readonly Pick<SchemaRef, "id" | "language">[],
): Map<string, string> {
  const bySubject = new Map(subjects.map(s => [s.id, s]));
  const bySchema = new Map(schemas.map(s => [s.id, s]));
  const languages = new Map<string, string>();
  for (const entry of entries) {
    const subject = entry.subjectId ? bySubject.get(entry.subjectId) : undefined;
    if (subject) {
      const schemaId = subject.settings.schemaId;
      if (!schemaId) continue;
      const language = bySchema.get(schemaId)?.language?.trim();
      if (!language) {
        throw Error(`Could not read the schema for ${subject.name}. Check Settings → Schemas or choose a valid schema for that subject.`);
      }
      languages.set(entry.key, language);
    } else if (entry.schemaLanguage?.trim()) {
      languages.set(entry.key, entry.schemaLanguage.trim());
    }
  }
  return languages;
}

function request(entries: Entry[], languages?: ReadonlyMap<string, string>) {
  const blobs: Blob[] = [];
  const questions = entries.map((entry, i) => {
    const images = selected(entry).map(index => {
      const { blob, side } = entry.images[index]!;
      return { number: blobs.push(blob), source: side === "front" ? "question" : "marking scheme", index };
    });
    const targetLanguage = languages ? languages.get(entry.key) : entry.schemaLanguage?.trim() || undefined;
    return { id: i + 1, ...(targetLanguage ? { targetLanguage } : {}), question: entry.question, markingScheme: entry.scheme, images };
  });
  return { questions, blobs, text: JSON.stringify({ questions }, (key, value) => key === "index" ? undefined : value) };
}

// Reserve space for the instructions, vision tokens and typical multi-card
// responses. Providers may omit token limits. Never replay a dispatched batch.
export function batches(entries: Entry[], context: number | null, output: number, languages?: ReadonlyMap<string, string>) {
  const groups: Entry[][] = [];
  let group: Entry[] = [];
  function fits(items: Entry[]) {
    const { text, blobs } = request(items, languages);
    const bytes = new TextEncoder().encode(text).length;
    const response = items.length * 256;
    return bytes <= 256 * 1024 && (items.length === 1 || blobs.length <= 24 && response <= output)
      && (!context || 1024 + Math.ceil(bytes / 3) + Math.min(4, blobs.length) * 1536 + response <= context);
  }
  for (const entry of entries) {
    if (group.length && !fits([...group, entry])) { groups.push(group); group = []; }
    if (!fits([entry])) throw Error(entry.title + " exceeds the model limit. Deselect figures or choose a larger model.");
    group.push(entry);
  }
  if (group.length) groups.push(group);
  return groups;
}

export async function generate(ctx: PluginContext, entries: Entry[], signal: AbortSignal, languages?: ReadonlyMap<string, string>) {
  const { questions, blobs, text } = request(entries, languages);
  if (questions.some(q => !q.question.trim() && !q.images.some(image => image.source === "question")))
    throw Error("No question text saved. Select a question figure or remove the empty question.");
  const content: PluginAgentContentPart[] = [{ type: "text", text }];
  for (const blob of await visionImages(blobs, signal)) {
    content.push({ type: "image", mimeType: blob.type === "image/jpeg" ? "image/jpeg" : "image/png",
      data: encodeBase64(new Uint8Array(await blob.arrayBuffer())) });
  }
  signal.throwIfAborted();
  const result = await ctx.agents.run("cards", { content }, { signal, timeoutMs: 180000 });
  signal.throwIfAborted();
  const file = new File([result.text], "anki.json", { type: "application/json" });
  const invalid = Error("Invalid Anki batch. Check the cardmaker instructions and Anki schema.");
  let results;
  try { results = JSON.parse(await file.text()).results; } catch { throw invalid; }
  if (!Array.isArray(results) || results.length !== entries.length) throw invalid;
  const seen = new Set<number>();
  return results.map((row): Entry => {
    const q = questions[row?.id - 1];
    if (!q || q.id !== row.id || seen.has(q.id) || !Array.isArray(row.cards) || row.cards.length > 12) throw invalid;
    seen.add(q.id);
    const cards = row.cards.map((c: Card) => {
      if (!c || (c.type !== "Basic" && c.type !== "Cloze") || typeof c.front !== "string" || typeof c.back !== "string"
        || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(c.front + c.back)
        || !Array.isArray(c.images) || new Set(c.images).size !== c.images.length) throw invalid;
      const indices = c.images.map(number => {
        const image = q.images.find(i => i.number === number);
        if (!image) throw invalid;
        return image.index;
      });
      const card = { ...draft(c.front.trim(), c.back.trim(), indices), type: c.type };
      if (!complete(card)) throw invalid;
      return card;
    });
    return { ...entries[q.id - 1]!, cards };
  });
}
