import type { SaveChoice } from "@shared/voice.js";
import { E } from "@shared/errors.js";
import type { AnswerAddress, AnswerDraft, AnswerDraftSave, AnswerRun, DraftInkStroke } from "@shared/voice.js";

type DraftTransport = Pick<Window["harness"], "answer:draftGet" | "answer:draftSave"> &
  Partial<Pick<Window["harness"], "answer:listDrafts" | "answer:choice">>;
type ChoiceWrite = {
  request: SaveChoice;
  latest: SaveChoice["choice"];
  saved: (text: string, revision: number) => void | Promise<void>;
  saving?: Promise<boolean>;
  error?: "retry" | "reload";
};
type PendingEdit = { address: AnswerAddress; patch: Partial<Pick<AnswerDraft, "text" | "voice" | "ink">> };
type Entry = {
  address: AnswerAddress;
  value: AnswerDraft;
  dirty: boolean;
  version: number;
  textVersion?: number;
  inkVersion?: number;
  resetText?: true;
  timer?: ReturnType<typeof setTimeout>;
  saving?: Promise<boolean>;
  error: boolean;
};
export type DraftSyncKind = "hydrated" | "structure_changed" | "voice_refreshed";
export type DraftSyncListener = (unitId: string, draft: AnswerDraft, kind: DraftSyncKind) => void;

const entryHasDraft = (draft: AnswerDraft) =>
  draft.text.trim().length > 0 || draft.ink.length > 0 || !!draft.voice;

/** One coordinator per paper run. Never infer a write address from current selection. */
export class AnswerDrafts {
  #entries = new Map<string, Entry>();
  #choices = new Map<string, ChoiceWrite>();

  pendingChoice(address: AnswerAddress) { return this.#choices.get(this.#key(address)); }

  // Unlike editable text, each deliberate letter is already a complete answer.
  // Keep pending choices in the navigation/close barrier. Transient failures
  // retry the same submission. A stale revision needs an explicit reload.
  choose(address: AnswerAddress, structureRevision: string, expectedRevision: number,
      choice: SaveChoice["choice"], saved: ChoiceWrite["saved"]): boolean {
    const key = this.#key(address);
    let write = this.#choices.get(key);
    if (write) {
      if (write.request.structureRevision !== structureRevision || write.error || write.latest === choice) return false;
      write.latest = choice;
      write.saved = saved;
    } else {
      write = { request: { ...address, structureRevision, expectedRevision, submissionId: crypto.randomUUID(), choice },
        latest: choice, saved };
      this.#choices.set(key, write);
    }
    void this.#saveChoice(key, write);
    this.#notify();
    return true;
  }

  #saveChoice(key: string, write: ChoiceWrite) {
    if (write.saving) return write.saving;
    if (write.error === "reload") return Promise.resolve(false);
    write.error = undefined;
    write.saving = Promise.resolve().then(async () => {
      while (this.#choices.get(key) === write) {
        const request = write.request;
        const result = await this.api["answer:choice"]!(request);
        if (!result.ok) {
          const code = result.error.code;
          write.error = code === E.ANSWER_CONFLICT || code === E.ANSWER_STALE ? "reload" : "retry";
          return false;
        }
        const revision = result.value.revision;
        // Keep any local comparison inside the same flush barrier. A newer
        // selection may arrive during the comparison and must still be saved.
        await write.saved(request.choice ?? "", revision);
        if (write.latest === request.choice) {
          this.#choices.delete(key);
          break;
        }
        write.request = { ...request, choice: write.latest, expectedRevision: revision, submissionId: crypto.randomUUID() };
      }
      return true;
    }).catch(() => { write.error = "retry"; return false; }).finally(() => {
      write.saving = undefined;
      this.#notify();
    });
    return write.saving;
  }

  discardFailedChoices(address?: AnswerAddress) {
    const target = address && this.#key(address);
    for (const [key, write] of this.#choices)
      if ((!target || target === key) && write.error && !write.saving) this.#choices.delete(key);
    this.#notify();
  }
  #pendingEdits = new Map<string, PendingEdit>();
  #loads = new Map<string, Promise<AnswerDraft | undefined>>();
  #listeners = new Set<() => void>();
  #syncListeners = new Set<DraftSyncListener>();
  #version = 0;
  #loadErrors = new Set<string>();
  #persistedDraftUnits = new Set<string>();
  constructor(private readonly api: DraftTransport, private readonly delay = 250) {}
  #key(a: AnswerAddress) { return JSON.stringify([a.subjectId, a.sessionId, a.runId, a.unitId]); }
  #notify() { this.#version++; for (const listener of this.#listeners) listener(); }
  #notifySync(unitId: string, draft: AnswerDraft, kind: DraftSyncKind) {
    for (const listener of this.#syncListeners) listener(unitId, draft, kind);
  }
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  subscribeSync = (listener: DraftSyncListener) => { this.#syncListeners.add(listener); return () => { this.#syncListeners.delete(listener); }; };
  getSnapshot = () => this.#version;
  get hasError() { return this.#loadErrors.size > 0 || [...this.#entries.values()].some(e => e.error); }
  get hasSaveError() { return [...this.#choices.values()].some(c => c.error) || [...this.#pendingEdits.keys()].some(key => this.#loadErrors.has(key)) || [...this.#entries.values()].some(e => e.error); }
  get hasPending() { return this.#choices.size > 0 || this.#pendingEdits.size > 0 || [...this.#entries.values()].some(e => e.dirty || !!e.saving); }
  hasPendingFor(address: AnswerAddress) {
    const key = this.#key(address), e = this.#entries.get(key);
    return this.#choices.has(key) || this.#pendingEdits.has(key) || !!(e?.dirty || e?.saving);
  }
  hasErrorFor(address: AnswerAddress) {
    const key = this.#key(address);
    return !!this.#choices.get(key)?.error || (this.#pendingEdits.has(key) && this.#loadErrors.has(key)) || !!this.#entries.get(key)?.error;
  }
  get hasAnyDraft() {
    if (this.#persistedDraftUnits.size > 0 || this.#pendingEdits.size > 0) return true;
    return [...this.#entries.values()].some(e => entryHasDraft(e.value));
  }
  peek(address: AnswerAddress) { return this.#entries.get(this.#key(address))?.value; }
  /** Seed clean units, prefetch persisted drafts, and reconcile cached structure revisions against main. */
  async preload(run: AnswerRun, isActive: () => boolean = () => true): Promise<void> {
    const list = this.api["answer:listDrafts"];
    if (!list) return;
    const result = await list(run).catch(() => null);
    if (!result?.ok || !isActive()) return;
    let changed = false;
    const prefetch: AnswerAddress[] = [];
    const presentKeys = new Set<string>();
    const nextPersisted = new Set<string>();
    for (const row of result.value) {
      const address: AnswerAddress = { ...run, unitId: row.unitId };
      const key = this.#key(address);
      presentKeys.add(key);
      if (row.hasDraft) nextPersisted.add(key);
      const existing = this.#entries.get(key);
      if (existing) {
        if (existing.value.structureRevision !== row.structureRevision) {
          existing.value = { ...existing.value, structureRevision: row.structureRevision, revision: existing.dirty ? existing.value.revision : row.revision, ink: [] };
          this.#notifySync(row.unitId, existing.value, "structure_changed");
          changed = true;
          if (!existing.dirty && !existing.saving && row.hasDraft) prefetch.push(address);
        } else if (!existing.dirty && !existing.saving && existing.value.revision !== row.revision) {
          prefetch.push(address);
        }
        continue;
      }
      if (this.#loads.has(key)) continue;
      if (this.#pendingEdits.has(key)) { prefetch.push(address); continue; }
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
    for (const [key, entry] of this.#entries) {
      if (entry.address.runId === run.runId && !presentKeys.has(key)) {
        clearTimeout(entry.timer);
        this.#entries.delete(key);
        this.#loadErrors.delete(key);
        changed = true;
      }
    }
    for (const [key, edit] of this.#pendingEdits) {
      if (edit.address.runId === run.runId && !presentKeys.has(key)) {
        this.#pendingEdits.delete(key);
        this.#loadErrors.delete(key);
        changed = true;
      }
    }
    this.#persistedDraftUnits = nextPersisted;
    if (changed) this.#notify();
    if (!prefetch.length || !isActive()) return;
    await Promise.all(prefetch.map(address => this.reload(address, isActive)));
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
        const edit = this.#pendingEdits.get(key);
        this.#pendingEdits.delete(key);
        const entry: Entry = { address, value: { ...result.value, ...edit?.patch }, dirty: false, version: 0, error: false };
        this.#entries.set(key, entry);
        if (edit) this.#changed(entry, Object.hasOwn(edit.patch, "text"), Object.hasOwn(edit.patch, "ink"));
        if (entryHasDraft(result.value)) this.#persistedDraftUnits.add(key);
        else this.#persistedDraftUnits.delete(key);
        this.#notifySync(address.unitId, entry.value, "hydrated");
        return entry.value;
      } catch { this.#loadErrors.add(key); return undefined; }
      finally { this.#loads.delete(key); this.#notify(); }
    })();
    this.#loads.set(key, pending);
    return pending;
  }
  /** Refresh a unit's metadata/leases from disk without clobbering newer local edits. */
  async reload(address: AnswerAddress, isActive: () => boolean = () => true, preserveLocalVoice = false): Promise<AnswerDraft | undefined> {
    const key = this.#key(address);
    const existing = this.#entries.get(key);
    if (!existing) return this.load(address);
    const version = existing.version;
    const revision = existing.value.revision;
    const textVersion = existing.textVersion;
    try {
      const result = await this.api["answer:draftGet"](address);
      if (!result.ok || !isActive()) return undefined;
      const current = this.#entries.get(key);
      if (current !== existing) return undefined;
      const fresh = result.value;
      if (fresh.revision < current.value.revision ||
          (fresh.revision === current.value.revision &&
            (current.value.revision !== revision || (!current.dirty && !current.saving && current.version !== version)))) return current.value;
      const previous = current.value;
      const structureChanged = previous.structureRevision !== fresh.structureRevision;
      // Rebase only locally edited modalities. Background voice append/submit
      // must not be undone by an unrelated pending pen stroke (or vice versa).
      current.value = {
        ...fresh,
        ...(current.textVersion !== undefined ? {
          text: previous.text,
          // A revision conflict is not evidence that a local speech lease is
          // stale. Preserve a newly finalized take, including one arriving
          // during this reload; only refresh a lease on stale recovery.
          voice: preserveLocalVoice || structureChanged || current.textVersion !== textVersion
            ? previous.voice : previous.voice ? fresh.voice : undefined,
        } : {}),
        ...(current.inkVersion !== undefined && !structureChanged ? { ink: previous.ink } : {}),
      };
      if (!current.dirty && !current.saving) current.error = false;
      const voiceChanged = previous.voice?.draftId !== current.value.voice?.draftId || previous.text !== current.value.text;
      if (entryHasDraft(fresh)) this.#persistedDraftUnits.add(key);
      else this.#persistedDraftUnits.delete(key);
      this.#loadErrors.delete(key);
      if (structureChanged) this.#notifySync(address.unitId, current.value, "structure_changed");
      else if (voiceChanged) this.#notifySync(address.unitId, current.value, "voice_refreshed");
      if (!structureChanged && !current.dirty && !current.saving) this.#notifySync(address.unitId, current.value, "hydrated");
      this.#notify();
      return current.value;
    } catch { return undefined; }
  }
  #queueEdit(address: AnswerAddress, patch: PendingEdit["patch"]) {
    const key = this.#key(address);
    this.#pendingEdits.set(key, { address, patch: { ...this.#pendingEdits.get(key)?.patch, ...patch } });
    this.#notify();
    void this.load(address);
  }
  setText(address: AnswerAddress, text: string, voiceDraftId?: string) {
    const e = this.#entries.get(this.#key(address));
    if (!e) { this.#queueEdit(address, { text, voice: voiceDraftId ? { draftId: voiceDraftId } : undefined }); return; }
    if (e.value.text === text && e.value.voice?.draftId === voiceDraftId) return;
    e.value = { ...e.value, text, voice: voiceDraftId ? { draftId: voiceDraftId } : undefined };
    e.resetText = undefined;
    this.#changed(e, true, false);
  }
  /** An explicit reset must reach main even when the cached draft is already empty. */
  async clearText(address: AnswerAddress): Promise<boolean> {
    const e = this.#entries.get(this.#key(address));
    if (!e) {
      if (!await this.load(address)) return false;
      return this.clearText(address);
    }
    e.value = { ...e.value, text: "", voice: undefined };
    e.resetText = true;
    this.#changed(e, true, false);
    return this.flush(address);
  }
  setInk(address: AnswerAddress, ink: readonly DraftInkStroke[]) {
    const e = this.#entries.get(this.#key(address));
    if (!e) { this.#queueEdit(address, { ink: [...ink] }); return; }
    if (e.value.ink.length === ink.length && e.value.ink.every((stroke, i) => stroke === ink[i])) return;
    e.value = { ...e.value, ink: [...ink] };
    this.#changed(e, false, true);
  }
  #changed(e: Entry, text: boolean, ink: boolean) {
    e.version++; e.dirty = true;
    if (text) e.textVersion = e.version;
    if (ink) e.inkVersion = e.version;
    clearTimeout(e.timer);
    e.timer = setTimeout(() => { void this.flush(e.address); }, this.delay);
    this.#notify();
  }
  async flush(address: AnswerAddress): Promise<boolean> {
    const key = this.#key(address);
    const choice = this.#choices.get(key);
    if (choice && !await this.#saveChoice(key, choice)) return false;
    const e = this.#entries.get(key);
    if (!e) {
      if (!this.#pendingEdits.has(key)) return true;
      return !!await this.load(address) && await this.flush(address);
    }
    clearTimeout(e.timer);
    if (e.saving && !await e.saving) return false;
    if (e.saving) return this.flush(address);
    if (!e.dirty) return !e.error;
    const buildRequest = (value: AnswerDraft): AnswerDraftSave => ({
      ...e.address,
      expectedRevision: value.revision,
      structureRevision: value.structureRevision,
      text: value.text,
      ink: [...value.ink],
      ...(value.voice ? { voiceDraftId: value.voice.draftId } : {}),
      ...(e.resetText ? { resetText: true as const } : {}),
    });
    const commitResult = (saved: AnswerDraft, sentVersion: number) => {
      // Preserve only edits newer than the sent snapshot. A late ink-only
      // receipt must not roll back a more recent background text commit.
      if (e.textVersion !== undefined && e.textVersion <= sentVersion) {
        e.textVersion = undefined; e.resetText = undefined;
      }
      if (e.inkVersion !== undefined && e.inkVersion <= sentVersion) e.inkVersion = undefined;
      const previous = e.value;
      const latest = saved.revision < previous.revision ? previous : saved;
      e.value = {
        ...latest,
        ...(e.textVersion !== undefined ? { text: previous.text, voice: previous.voice } : {}),
        ...(e.inkVersion !== undefined ? { ink: previous.ink } : {}),
      };
      e.dirty = e.textVersion !== undefined || e.inkVersion !== undefined;
      e.error = false;
      if (entryHasDraft(latest)) this.#persistedDraftUnits.add(key);
      else this.#persistedDraftUnits.delete(key);
      if (previous.text !== e.value.text || previous.voice?.draftId !== e.value.voice?.draftId)
        this.#notifySync(address.unitId, e.value, "voice_refreshed");
    };
    const version = e.version;
    const request = buildRequest(e.value);
    const work = (async (): Promise<boolean> => {
      try {
        const result = await this.api["answer:draftSave"](request);
        if (result.ok) {
          commitResult(result.value, version);
          return true;
        }
        if (result.error.code === E.ANSWER_STALE || result.error.code === E.ANSWER_CONFLICT) {
          const refreshed = await this.reload(address, undefined, result.error.code === E.ANSWER_CONFLICT);
          if (refreshed && this.#entries.get(key) === e) {
            const retryVersion = e.version;
            const retryResult = await this.api["answer:draftSave"](buildRequest(e.value));
            if (retryResult.ok) {
              commitResult(retryResult.value, retryVersion);
              return true;
            }
          }
        }
        e.error = true;
        return false;
      } catch { e.error = true; return false; }
    })();
    e.saving = work;
    const ok = await work;
    e.saving = undefined;
    this.#notify();
    return ok && (!e.dirty || await this.flush(address));
  }
  async flushAll(): Promise<boolean> {
    const addresses = [...this.#entries.values(), ...this.#pendingEdits.values()].map(e => e.address);
    for (const [key, write] of this.#choices)
      if (!this.#entries.has(key) && !this.#pendingEdits.has(key)) addresses.push(write.request);
    const results = await Promise.all(addresses.map(address => this.flush(address)));
    return results.every(Boolean);
  }
  /** Submission has already atomically cleared this modality in main. */
  submitted(address: AnswerAddress, sentRevision: number, revision: number, modality: "text" | "ink") {
    const key = this.#key(address);
    const e = this.#entries.get(key);
    if (!e || e.value.revision !== sentRevision || e.dirty || revision !== sentRevision + 1) return false;
    e.value = { ...e.value, revision, ...(modality === "text" ? { text: "", voice: undefined } : { ink: [] }) };
    if (entryHasDraft(e.value)) this.#persistedDraftUnits.add(key);
    else this.#persistedDraftUnits.delete(key);
    this.#notify();
    return true;
  }
  /** Used after a deliberate unit removal or repair, not an ordinary visit change. */
  forget(address: AnswerAddress) {
    const key = this.#key(address), e = this.#entries.get(key);
    if (e) clearTimeout(e.timer);
    this.#entries.delete(key); this.#pendingEdits.delete(key); this.#loadErrors.delete(key); this.#persistedDraftUnits.delete(key); this.#notify();
  }
}
