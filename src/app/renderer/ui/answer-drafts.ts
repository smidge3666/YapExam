import type { AnswerAddress, AnswerDraft, AnswerDraftSave, AnswerRun, DraftInkStroke } from "@shared/voice.js";

type DraftTransport = Pick<Window["harness"], "answer:draftGet" | "answer:draftSave"> &
  Partial<Pick<Window["harness"], "answer:listDrafts">>;
type Entry = {
  address: AnswerAddress;
  value: AnswerDraft;
  dirty: boolean;
  version: number;
  timer?: ReturnType<typeof setTimeout>;
  saving?: Promise<boolean>;
  error: boolean;
};

/** One coordinator per paper run. Never infer a write address from current selection. */
export class AnswerDrafts {
  #entries = new Map<string, Entry>();
  #loads = new Map<string, Promise<AnswerDraft | undefined>>();
  #listeners = new Set<() => void>();
  #version = 0;
  #loadErrors = new Set<string>();
  constructor(private readonly api: DraftTransport, private readonly delay = 250) {}
  #key(a: AnswerAddress) { return JSON.stringify([a.subjectId, a.sessionId, a.runId, a.unitId]); }
  #notify() { this.#version++; for (const listener of this.#listeners) listener(); }
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  getSnapshot = () => this.#version;
  get hasError() { return this.#loadErrors.size > 0 || [...this.#entries.values()].some(e => e.error); }
  get hasSaveError() { return [...this.#entries.values()].some(e => e.error); }
  get hasPending() { return [...this.#entries.values()].some(e => e.dirty || !!e.saving); }
  peek(address: AnswerAddress) { return this.#entries.get(this.#key(address))?.value; }
  /** Seed clean units and prefetch persisted drafts so first strokes on unselected units admit immediately. */
  async preload(run: AnswerRun, isActive: () => boolean = () => true): Promise<void> {
    const list = this.api["answer:listDrafts"];
    if (!list) return;
    const result = await list(run).catch(() => null);
    if (!result?.ok || !isActive()) return;
    let changed = false;
    const prefetch: AnswerAddress[] = [];
    for (const row of result.value) {
      const address: AnswerAddress = { ...run, unitId: row.unitId };
      const key = this.#key(address);
      if (this.#entries.has(key) || this.#loads.has(key)) continue;
      if (row.hasDraft) prefetch.push(address);
      else {
        this.#entries.set(key, {
          address,
          value: { revision: row.revision, structureRevision: row.structureRevision, text: "", ink: [] },
          dirty: false, version: 0, error: false,
        });
        changed = true;
      }
    }
    if (changed) this.#notify();
    if (!prefetch.length || !isActive()) return;
    await Promise.all(prefetch.map(address => this.load(address)));
  }
  async load(address: AnswerAddress): Promise<AnswerDraft | undefined> {
    const key = this.#key(address), cached = this.#entries.get(key);
    if (cached) return cached.value;
    const active = this.#loads.get(key);
    if (active) return active;
    const pending = (async () => {
      try {
        const result = await this.api["answer:draftGet"](address);
        if (!result.ok) throw new Error("draft read failed");
        this.#loadErrors.delete(key);
        this.#entries.set(key, { address, value: result.value, dirty: false, version: 0, error: false });
        return result.value;
      } catch { this.#loadErrors.add(key); return undefined; }
      finally { this.#loads.delete(key); this.#notify(); }
    })();
    this.#loads.set(key, pending);
    return pending;
  }
  setText(address: AnswerAddress, text: string, voiceDraftId?: string) {
    const e = this.#entries.get(this.#key(address));
    if (!e || e.value.text === text && e.value.voice?.draftId === voiceDraftId) return;
    e.value = { ...e.value, text, voice: voiceDraftId ? { draftId: voiceDraftId } : undefined };
    this.#changed(e);
  }
  setInk(address: AnswerAddress, ink: readonly DraftInkStroke[]) {
    const e = this.#entries.get(this.#key(address));
    if (!e || e.value.ink.length === ink.length && e.value.ink.every((stroke, i) => stroke === ink[i])) return;
    e.value = { ...e.value, ink: [...ink] };
    this.#changed(e);
  }
  #changed(e: Entry) {
    e.version++; e.dirty = true;
    clearTimeout(e.timer);
    e.timer = setTimeout(() => { void this.flush(e.address); }, this.delay);
    this.#notify();
  }
  async flush(address: AnswerAddress): Promise<boolean> {
    const e = this.#entries.get(this.#key(address));
    if (!e) return true;
    clearTimeout(e.timer);
    if (e.saving && !await e.saving) return false;
    if (e.saving) return this.flush(address);
    if (!e.dirty) return !e.error;
    const version = e.version, snapshot = e.value;
    const request: AnswerDraftSave = { ...e.address, expectedRevision: snapshot.revision,
      structureRevision: snapshot.structureRevision, text: snapshot.text, ink: [...snapshot.ink],
      ...(snapshot.voice ? { voiceDraftId: snapshot.voice.draftId } : {}) };
    const work = (async () => {
      try {
        const result = await this.api["answer:draftSave"](request);
        if (!result.ok) throw new Error("draft save failed");
        // An edit made while the previous snapshot was writing stays local.
        e.value = e.version === version ? result.value : { ...e.value, revision: result.value.revision };
        e.dirty = e.version !== version; e.error = false;
        return true;
      } catch { e.error = true; return false; }
    })();
    e.saving = work;
    const ok = await work;
    e.saving = undefined;
    this.#notify();
    return ok && (!e.dirty || await this.flush(address));
  }
  async flushAll(): Promise<boolean> {
    const results = await Promise.all([...this.#entries.values()].map(e => this.flush(e.address)));
    return results.every(Boolean);
  }
  /** Submission has already atomically cleared this modality in main. */
  submitted(address: AnswerAddress, sentRevision: number, revision: number, modality: "text" | "ink") {
    const e = this.#entries.get(this.#key(address));
    if (!e || e.value.revision !== sentRevision || e.dirty || revision !== sentRevision + 1) return false;
    e.value = { ...e.value, revision, ...(modality === "text" ? { text: "", voice: undefined } : { ink: [] }) };
    this.#notify();
    return true;
  }
  /** Used after a deliberate unit removal or repair, not an ordinary visit change. */
  forget(address: AnswerAddress) {
    const key = this.#key(address), e = this.#entries.get(key);
    if (e) clearTimeout(e.timer);
    this.#entries.delete(key); this.#loadErrors.delete(key); this.#notify();
  }
}
