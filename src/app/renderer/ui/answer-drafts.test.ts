import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import type { AnswerAddress, AnswerDraft, AnswerDraftSave, AnswerDraftSummary, AnswerRun } from "@shared/voice.js";
import type { Result } from "@shared/types.js";
import { AnswerDrafts } from "./answer-drafts.js";
import { HandwritingController, answerSheetFragment } from "./handwriting.js";

const run: AnswerRun = { subjectId: "subject", sessionId: "session", runId: "run" };
const address = (unitId: string): AnswerAddress => ({ ...run, unitId });
const empty = (structureRevision = "structure"): AnswerDraft => ({ revision: 0, structureRevision, text: "", ink: [] });
const ok = <T>(value: T) => ({ ok: true as const, value });
const fail = (code: string) => ({ ok: false as const, error: { code, message: "failed", detail: null, retryable: true } });
const failed = fail(E.ANSWER_WRITE);
function fixture(unitIds: string[] = ["a", "b"]) {
  const disk = new Map<string, AnswerDraft>();
  const structure = new Map<string, string>(unitIds.map(id => [id, "structure"]));
  const get = vi.fn(async (a: AnswerAddress) => {
    const rev = structure.get(a.unitId) ?? "structure";
    const row = disk.get(a.unitId);
    if (!row) return ok(empty(rev));
    return ok(structuredClone({ ...row, structureRevision: rev, ink: row.structureRevision === rev ? row.ink : [] }));
  });
  const list = vi.fn(async (): Promise<Result<AnswerDraftSummary[]>> => ok(unitIds.map(unitId => {
    const rev = structure.get(unitId) ?? "structure";
    const row = disk.get(unitId);
    const hasInk = !!row && row.structureRevision === rev && row.ink.length > 0;
    return { unitId, revision: row?.revision ?? 0, structureRevision: rev,
      hasDraft: !!row && (row.text.length > 0 || hasInk || !!row.voice) };
  })));
  const save = vi.fn(async (r: AnswerDraftSave): Promise<Result<AnswerDraft>> => {
    const rev = structure.get(r.unitId) ?? "structure";
    const prior = disk.get(r.unitId) ?? empty(rev);
    if (rev !== r.structureRevision) return fail(E.ANSWER_STALE) as Result<AnswerDraft>;
    if (prior.revision !== r.expectedRevision) return fail(E.ANSWER_CONFLICT) as Result<AnswerDraft>;
    const value = { revision: prior.revision + 1, structureRevision: r.structureRevision, text: r.text, ink: [...r.ink],
      ...(r.voiceDraftId ? { voice: { draftId: r.voiceDraftId } } : {}) };
    disk.set(r.unitId, structuredClone(value)); return ok(value);
  });
  const transport = { "answer:draftGet": get, "answer:draftSave": save, "answer:listDrafts": list };
  return { disk, structure, save, get, list, transport, drafts: new AnswerDrafts(transport, 10_000) };
}

describe("answer draft coordinator", () => {
  it.each([E.ANSWER_CONFLICT, E.ANSWER_STALE])("recovers %s without retrying stale revisions or dropping other choices", async code => {
    const saved = vi.fn();
    const choice = vi.fn<Window["harness"]["answer:choice"]>();
    choice.mockResolvedValueOnce(fail(code)).mockResolvedValueOnce(fail(code));
    const drafts = new AnswerDrafts({ ...fixture().transport, "answer:choice": choice });
    const a = address("one"), b = address("two");
    expect(drafts.choose(a, "old", 1, "A", saved)).toBe(true);
    expect(drafts.choose(a, "old", 1, "A", saved)).toBe(false);
    expect(drafts.choose(a, "new", 1, "B", saved)).toBe(false);
    expect(drafts.choose(b, "old", 0, "C", saved)).toBe(true);
    expect(await drafts.flushAll()).toBe(false);
    expect(drafts.pendingChoice(a)?.error).toBe("reload");
    expect(drafts.choose(a, "old", 1, "B", saved)).toBe(false);
    expect(await drafts.flush(a)).toBe(false);
    expect(choice).toHaveBeenCalledTimes(2);
    drafts.discardFailedChoices(a);
    expect(drafts.hasPendingFor(a)).toBe(false);
    expect(drafts.hasErrorFor(b)).toBe(true);
    choice.mockResolvedValueOnce(ok({unitId:a.unitId, revision:4, answered:true}));
    expect(drafts.choose(a, "new", 3, "D", saved)).toBe(true);
    expect(await drafts.flush(a)).toBe(true);
    expect(choice.mock.calls[2]?.[0]).toMatchObject({structureRevision:"new",expectedRevision:3});
    expect(saved.mock.calls).toEqual([["D",4]]);
  });

  it("waits for an instant comparison and saves a letter changed during it before leaving", async () => {
    const choice = vi.fn(async (request: import("@shared/voice.js").SaveChoice) =>
      ok({ unitId: request.unitId, revision: request.expectedRevision + 1, answered: true }));
    const drafts = new AnswerDrafts({ ...fixture().transport, "answer:choice": choice });
    const a = address("one");
    let finish!: () => void;
    const comparing = new Promise<void>(resolve => { finish = resolve; });
    const saved = vi.fn(async () => comparing);
    drafts.choose(a, "structure", 0, "A", saved);
    await vi.waitFor(() => expect(saved).toHaveBeenCalledWith("A", 1));
    expect(drafts.hasPending).toBe(true);
    expect(drafts.choose(a, "structure", 1, "B", saved)).toBe(true);
    const leaving = drafts.flushAll();
    expect(choice).toHaveBeenCalledTimes(1);
    finish();
    expect(await leaving).toBe(true);
    expect(choice.mock.calls[1]?.[0]).toMatchObject({ choice: "B", expectedRevision: 1 });
    expect(saved.mock.calls).toEqual([["A", 1], ["B", 2]]);
    expect(drafts.hasPending).toBe(false);
  });

  it("serializes rapid choice edits, retries the same failed submission and flushes the latest clear", async () => {
    const saved = vi.fn();
    const choice = vi.fn(async (request: import("@shared/voice.js").SaveChoice) =>
      ok({ unitId: request.unitId, revision: request.expectedRevision + 1, answered: request.choice !== null }));
    choice.mockRejectedValueOnce(new Error("offline"));
    const drafts = new AnswerDrafts({ ...fixture().transport, "answer:choice": choice });
    const a = address("one");
    drafts.choose(a, "structure", 0, "A", saved);
    drafts.choose(a, "structure", 0, "D", saved);
    drafts.choose(a, "structure", 0, null, saved);
    expect(await drafts.flushAll()).toBe(false);
    expect(drafts.hasSaveError).toBe(true);
    expect(await drafts.flushAll()).toBe(true);
    expect(choice.mock.calls[0]).toEqual(choice.mock.calls[1]);
    expect(choice.mock.calls[2]?.[0]).toMatchObject({ choice: null, expectedRevision: 1 });
    expect(saved.mock.calls).toEqual([["A",1],["",2]]);
    expect(drafts.hasPending).toBe(false);
  });

  it("automatically persists the only question's typed, finalized spoken and ink edits without navigation", async () => {
    vi.useFakeTimers();
    try {
      const { drafts, disk } = fixture(["a"]), a = address("a");
      drafts.setText(a, "typed");
      await drafts.load(a);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(disk.get("a")?.text).toBe("typed");
      drafts.setText(a, "final speech", "final-voice");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(disk.get("a")).toMatchObject({ text: "final speech", voice: { draftId: "final-voice" } });
      const ink = new HandwritingController(); ink.setEnabled(true);
      ink.subscribeDraft(unit => drafts.setInk(address(unit), ink.draftStrokes(unit)));
      ink.begin(answerSheetFragment("a"), { x: .2, y: .3 })!.finish();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(disk.get("a")?.ink).toEqual(ink.draftStrokes("a"));
      expect(drafts.hasPending).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("flushes final text and speech edits queued during a pending draft read", async () => {
    const { drafts, get, disk } = fixture();
    const a = address("a");
    const stroke = { fragment: answerSheetFragment("a"), points: [{ x: .2, y: .3 }] };
    disk.set("a", { ...empty(), revision: 3, ink: [stroke] });
    const normal = get.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    get.mockImplementationOnce(async a => { await gate; return normal(a); });
    const loading = drafts.load(a);
    drafts.setText(a, "early typed");
    drafts.setText(a, "final speech", "voice-id");
    expect(drafts.hasPending).toBe(true);
    const flushed = drafts.flushAll();
    release();
    await loading;
    expect(await flushed).toBe(true);
    expect(disk.get("a")).toMatchObject({ revision: 4, text: "final speech", voice: { draftId: "voice-id" }, ink: [stroke] });
    expect(drafts.hasPending).toBe(false);
  });

  it("keeps A/B edits isolated, flushes and restores them on a fresh session visit", async () => {
    const { drafts, transport, disk } = fixture(), a = address("a"), b = address("b");
    await drafts.load(a); await drafts.load(b);
    drafts.setText(a, "A draft"); drafts.setText(b, "B draft"); drafts.setText(a, "A edited");
    expect((await drafts.load(a))?.text).toBe("A edited");
    expect(await drafts.flushAll()).toBe(true);
    expect(disk.get("a")?.text).toBe("A edited"); expect(disk.get("b")?.text).toBe("B draft");
    const reopened = new AnswerDrafts(transport);
    expect((await reopened.load(a))?.text).toBe("A edited");
    expect((await reopened.load(b))?.text).toBe("B draft");
    reopened.setText(a, ""); expect(await reopened.flush(a)).toBe(true);
    expect((await new AnswerDrafts(transport).load(a))?.text).toBe("");
  });

  it("serializes delayed writes and retains a newer local edit during rapid switching", async () => {
    const { drafts, transport, save, disk } = fixture(), a = address("a"), b = address("b");
    await drafts.load(a); await drafts.load(b);
    const normal = save.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    save.mockImplementationOnce(async request => { await gate; return normal(request); });
    drafts.setText(a, "first"); const pending = drafts.flush(a);
    drafts.setText(b, "other"); drafts.setText(a, "latest");
    const other = drafts.flush(b), second = drafts.flush(a);
    expect(drafts.peek(a)?.text).toBe("latest"); release();
    expect(await Promise.all([pending, other, second])).toEqual([true, true, true]);
    expect(disk.get("a")?.text).toBe("latest"); expect(disk.get("b")?.text).toBe("other");
    expect(transport["answer:draftSave"].mock.calls.filter(([r]) => r.unitId === "a").map(([r]) => r.expectedRevision)).toEqual([0, 1]);
  });

  it("retains failed edits and retries rather than reporting a successful departure", async () => {
    const { drafts, save, disk } = fixture(), a = address("a"), b = address("b");
    await drafts.load(a); drafts.setText(a, "unsaved"); save.mockResolvedValueOnce(failed as Result<AnswerDraft>);
    expect(drafts.hasPendingFor(a)).toBe(true); expect(drafts.hasPendingFor(b)).toBe(false);
    expect(await drafts.flushAll()).toBe(false); expect(drafts.hasSaveError).toBe(true);
    expect(drafts.hasErrorFor(a)).toBe(true); expect(drafts.hasErrorFor(b)).toBe(false);
    expect(drafts.peek(a)?.text).toBe("unsaved"); expect(disk.has("a")).toBe(false);
    expect(await drafts.flushAll()).toBe(true); expect(drafts.hasSaveError).toBe(false);
    expect(drafts.hasErrorFor(a)).toBe(false); expect(drafts.hasPendingFor(a)).toBe(false);
    expect(disk.get("a")?.text).toBe("unsaved");
  });

  it("scopes departure errors to failed writes or failed reads with queued edits", async () => {
    const { drafts, get } = fixture(), a = address("a"), b = address("b");
    get.mockRejectedValueOnce(new Error("read unavailable"));
    expect(await drafts.load(a)).toBeUndefined();
    expect(drafts.hasError).toBe(true);
    expect(drafts.hasErrorFor(a)).toBe(false);
    expect(drafts.hasSaveError).toBe(false);
    get.mockRejectedValueOnce(new Error("read still unavailable"));
    drafts.setText(a, "queued edit");
    await drafts.load(a);
    expect(drafts.hasErrorFor(a)).toBe(true);
    expect(drafts.hasErrorFor(b)).toBe(false);
    expect(drafts.hasSaveError).toBe(true);
    expect(await drafts.flush(a)).toBe(true);
    expect(drafts.hasErrorFor(a)).toBe(false);
  });

  it.each([undefined, "older-take"])("retains newly finalized speech through revision conflict (disk voice %s)", async oldVoice => {
    const { drafts, save, disk } = fixture(), a = address("a");
    await drafts.load(a);
    disk.set("a", { ...empty(), revision: 1, text: "previous wording", ...(oldVoice ? { voice: { draftId: oldVoice } } : {}) });
    drafts.setText(a, "new final transcript", "new-take");
    expect(await drafts.flush(a)).toBe(true);
    expect(save.mock.calls.map(([r]) => [r.expectedRevision, r.voiceDraftId])).toEqual([[0, "new-take"], [1, "new-take"]]);
    expect(disk.get("a")).toMatchObject({ revision: 2, text: "new final transcript", voice: { draftId: "new-take" } });
  });

  it("rebases a local finalized take over concurrent persisted ink without replacing its voice lease", async () => {
    const { drafts, save, disk } = fixture(), a = address("a");
    const stroke = { fragment: answerSheetFragment("a"), points: [{ x: .2, y: .3 }] };
    await drafts.load(a);
    drafts.setText(a, "new speech", "new-take");
    disk.set("a", { ...empty(), revision: 1, text: "older speech", voice: { draftId: "older-take" }, ink: [stroke] });
    expect(await drafts.flush(a)).toBe(true);
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ expectedRevision: 1, text: "new speech", voiceDraftId: "new-take", ink: [stroke] });
    expect(disk.get("a")).toMatchObject({ revision: 2, text: "new speech", voice: { draftId: "new-take" }, ink: [stroke] });
  });

  it("preserves a newer local take arriving during stale lease recovery", async () => {
    const { drafts, save, disk, get } = fixture(), a = address("a");
    disk.set("a", { ...empty(), text: "older", voice: { draftId: "old-lease" } });
    await drafts.load(a);
    drafts.setText(a, "edited speech", "old-lease");
    disk.set("a", { ...empty(), text: "older", voice: { draftId: "fresh-lease" } });
    let entered!: () => void, release!: () => void;
    const reading = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const normal = get.getMockImplementation()!;
    get.mockImplementationOnce(async req => { entered(); await gate; return normal(req); });
    save.mockResolvedValueOnce(fail(E.ANSWER_STALE) as Result<AnswerDraft>);
    const flushing = drafts.flush(a);
    await reading;
    drafts.setText(a, "new speech", "new-take");
    release();
    expect(await flushing).toBe(true);
    expect(disk.get("a")).toMatchObject({ text: "new speech", voice: { draftId: "new-take" } });
  });

  it("refreshes or clears a stale lease, without dropping local wording", async () => {
    const { drafts, disk, save } = fixture(), a = address("a");
    disk.set("a", { ...empty(), text: "older", voice: { draftId: "old-lease" } });
    await drafts.load(a);
    drafts.setText(a, "edited speech", "old-lease");
    disk.set("a", { ...empty(), text: "older", voice: { draftId: "fresh-lease" } });
    save.mockResolvedValueOnce(fail(E.ANSWER_STALE) as Result<AnswerDraft>);
    expect(await drafts.flush(a)).toBe(true);
    expect(disk.get("a")).toMatchObject({ text: "edited speech", voice: { draftId: "fresh-lease" } });
    drafts.setText(a, "latest wording", "fresh-lease");
    disk.set("a", { ...empty(), revision: 1, text: "older" });
    save.mockResolvedValueOnce(fail(E.ANSWER_STALE) as Result<AnswerDraft>);
    expect(await drafts.flush(a)).toBe(true);
    expect(disk.get("a")).toMatchObject({ text: "latest wording" });
    expect(disk.get("a")?.voice).toBeUndefined();
  });

  it("reloads and recovers once on ANSWER_STALE and ANSWER_CONFLICT without looping forever", async () => {
    const { drafts, structure, save, disk } = fixture(), a = address("a"), b = address("b");
    await drafts.load(a); await drafts.load(b);
    const syncEvents: string[] = [];
    drafts.subscribeSync((unitId, _draft, kind) => syncEvents.push(`${unitId}:${kind}`));
    // Simulate a same-run structure change on disk while the renderer still has the old structureRevision + ink.
    const stroke = { fragment: answerSheetFragment("a"), points: [{ x: 0.1, y: 0.2 }] };
    drafts.setText(a, "preserve text"); drafts.setInk(a, [stroke]);
    structure.set("a", "structure-v2");
    expect(await drafts.flush(a)).toBe(true);
    expect(disk.get("a")).toMatchObject({ revision: 1, structureRevision: "structure-v2", text: "preserve text", ink: [] });
    expect(syncEvents).toContain("a:structure_changed");

    // Simulate a spoken draft lease refresh after ANSWER_STALE on disk.
    disk.set("b", { revision: 1, structureRevision: "structure", text: "old speech", ink: [], voice: { draftId: "fresh-voice-id" } });
    drafts.setText(b, "edited speech", "stale-voice-id");
    save.mockResolvedValueOnce(fail(E.ANSWER_STALE) as Result<AnswerDraft>);
    expect(await drafts.flush(b)).toBe(true);
    expect(disk.get("b")).toMatchObject({ revision: 2, text: "edited speech", voice: { draftId: "fresh-voice-id" } });
    expect(syncEvents).toContain("b:voice_refreshed");

    // If stale persists even after reload, stop after one retry so the UI can show Leave without saving.
    save.mockResolvedValue(fail(E.ANSWER_STALE) as Result<AnswerDraft>);
    drafts.setText(b, "still failing");
    expect(await drafts.flushAll()).toBe(false);
    expect(drafts.hasSaveError).toBe(true);
    expect(drafts.peek(b)?.text).toBe("still failing");
  });

  it("stores editable completed strokes, persists explicit clear/undo, and clears only the submitted modality", async () => {
    const { drafts, transport, disk } = fixture(), a = address("a");
    await drafts.load(a); const ink = new HandwritingController(); ink.setEnabled(true);
    ink.subscribeDraft(unitId => drafts.setInk(address(unitId), ink.draftStrokes(unitId)));
    const gesture = ink.begin(answerSheetFragment("a"), { x: .1, y: .1, pressure: .3 })!;
    gesture.move({ x: .4, y: .2, pressure: .7 });
    expect(drafts.peek(a)?.ink).toEqual([]);
    gesture.finish(); drafts.setText(a, "other modality");
    expect(await drafts.flush(a)).toBe(true);
    const reopened = new AnswerDrafts(transport), saved = (await reopened.load(a))!;
    const restored = new HandwritingController();
    expect(restored.restoreDraft("a", saved.ink, 0)).toBe(true);
    expect(restored.draftStrokes("a")).toEqual(ink.draftStrokes("a"));
    // Explicit clear persists empty ink and survives reopen; undo restores it.
    restored.subscribeDraft(unitId => reopened.setInk(address(unitId), restored.draftStrokes(unitId)));
    restored.clear("a");
    expect(await reopened.flush(a)).toBe(true);
    expect((await new AnswerDrafts(transport).load(a))?.ink).toEqual([]);
    restored.undo("a");
    expect(await reopened.flush(a)).toBe(true);
    const afterUndo = (await new AnswerDrafts(transport).load(a))!;
    expect(afterUndo.ink).toEqual(ink.draftStrokes("a"));
    disk.set("a", { ...afterUndo, revision: afterUndo.revision + 1, ink: [] });
    expect(reopened.submitted(a, afterUndo.revision, afterUndo.revision + 1, "ink")).toBe(true);
    expect(reopened.peek(a)?.text).toBe("other modality"); expect(reopened.peek(a)?.ink).toEqual([]);
    expect(restored.restoreDraft("a", [], 0)).toBe(false); // stale hydration cannot replace local state
  });

  it("preloads clean units, prefetches existing drafts, and reconciles same-run structure updates", async () => {
    const { drafts, transport, structure, get, disk } = fixture(["a", "b", "c"]), a = address("a"), b = address("b"), c = address("c");
    const stroke = { fragment: answerSheetFragment("b"), points: [{ x: 0.2, y: 0.2 }] };
    disk.set("b", { revision: 2, structureRevision: "structure", text: "persisted B", ink: [stroke] });
    const events: string[] = [];
    drafts.subscribeSync((unitId, _draft, kind) => events.push(`${unitId}:${kind}`));
    await drafts.preload(run);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(b);
    expect(drafts.hasAnyDraft).toBe(true);
    expect(events).toEqual(["b:hydrated"]);
    expect(drafts.peek(a)).toEqual({ revision: 0, structureRevision: "structure", text: "", ink: [] });
    expect(drafts.peek(b)).toEqual({ revision: 2, structureRevision: "structure", text: "persisted B", ink: [stroke] });
    expect(drafts.peek(c)).toEqual({ revision: 0, structureRevision: "structure", text: "", ink: [] });
    // Same-run structure retry updates structureRevision for b -> clears obsolete ink and keeps text.
    structure.set("b", "structure-v2");
    await drafts.preload(run);
    expect(drafts.peek(b)).toEqual({ revision: 2, structureRevision: "structure-v2", text: "persisted B", ink: [] });
    expect(events).toContain("b:structure_changed");
    drafts.setText(c, "immediate first edit");
    expect(await drafts.flush(c)).toBe(true);
    expect(disk.get("c")?.text).toBe("immediate first edit");
    const inactive = new AnswerDrafts(transport);
    await inactive.preload(run, () => false);
    expect(inactive.peek(a)).toBeUndefined();
  });
  it("prunes queued edits for removed units even when their draft read failed before caching", async () => {
    const { drafts, get, list, save } = fixture();
    const a = address("a");
    get.mockRejectedValueOnce(new Error("offline read"));
    drafts.setText(a, "removed draft");
    await drafts.load(a);
    expect(drafts.peek(a)).toBeUndefined();
    expect(drafts.hasPending).toBe(true);
    expect(drafts.hasSaveError).toBe(true);
    list.mockResolvedValueOnce(ok([{ unitId: "b", revision: 0, structureRevision: "structure", hasDraft: false }]));
    await drafts.preload(run);
    expect(drafts.hasPending).toBe(false);
    expect(drafts.hasSaveError).toBe(false);
    expect(drafts.hasError).toBe(false);
    expect(drafts.hasAnyDraft).toBe(false);
    expect(await drafts.flushAll()).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("retains early edits during a pending read and flushes them by their original address", async () => {
    const { drafts, get, disk } = fixture();
    const a = address("a"), b = address("b");
    const stroke = { fragment: answerSheetFragment("a"), points: [{ x: .2, y: .3 }] };
    disk.set("a", { ...empty(), revision: 3, text: "persisted text" });
    const normal = get.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    get.mockImplementationOnce(async a => { await gate; return normal(a); });
    const loading = drafts.load(a);
    drafts.setInk(a, [stroke]);
    drafts.setText(b, "last answer", "voice-id");
    expect(drafts.hasPending).toBe(true);
    const flushed = drafts.flushAll();
    release();
    await loading;
    expect(await flushed).toBe(true);
    expect(disk.get("a")).toMatchObject({ revision: 4, text: "persisted text", ink: [stroke] });
    expect(disk.get("b")).toMatchObject({ text: "last answer", voice: { draftId: "voice-id" }, ink: [] });
    expect(drafts.hasPending).toBe(false);
  });

  it("retains queued edits after read failure and retries before departure", async () => {
    const { drafts, get, disk } = fixture(), a = address("a");
    get.mockRejectedValueOnce(new Error("offline read"));
    drafts.setInk(a, [{ fragment: answerSheetFragment("a"), points: [{ x: .2, y: .3 }] }]);
    await drafts.load(a);
    expect(drafts.hasSaveError).toBe(true);
    expect(drafts.hasPending).toBe(true);
    get.mockRejectedValueOnce(new Error("still unavailable"));
    expect(await drafts.flushAll()).toBe(false);
    expect(await drafts.flushAll()).toBe(true);
    expect(disk.get("a")?.ink).toHaveLength(1);
  });

  it("restores refreshed ink at a nonzero controller revision without disturbing another question", async () => {
    const { drafts, disk, transport } = fixture();
    const a = address("a"), b = address("b");
    const ink = new HandwritingController();
    ink.setEnabled(true);
    drafts.subscribeSync((unit, draft, kind) => { if (kind === "hydrated") ink.syncDraft(unit, draft.ink); });
    ink.subscribeDraft(unit => drafts.setInk(address(unit), ink.draftStrokes(unit)));
    await drafts.load(a); await drafts.load(b);
    ink.begin(answerSheetFragment("a"), { x: .1, y: .1 })!.finish();
    ink.begin(answerSheetFragment("b"), { x: .3, y: .3 })!.finish();
    await drafts.flushAll();
    const other = ink.draftStrokes("b");
    const replacement = [{ fragment: answerSheetFragment("a"), points: [{ x: .5, y: .6 }] }];
    disk.set("a", { ...disk.get("a")!, revision: 2, ink: replacement });
    await drafts.reload(a);
    expect(ink.draftStrokes("a")).toEqual(replacement);
    expect(ink.draftStrokes("b")).toEqual(other);
    const gesture = ink.begin(answerSheetFragment("a"), { x: .2, y: .2 })!;
    expect(ink.syncDraft("a", [])).toBe(false);
    gesture.finish();
    await drafts.flushAll();
    const reopened = new AnswerDrafts(transport), restored = new HandwritingController();
    reopened.subscribeSync((unit, draft) => restored.syncDraft(unit, draft.ink));
    await reopened.preload(run);
    expect(restored.draftStrokes("a")).toEqual(ink.draftStrokes("a"));
    expect(restored.draftStrokes("b")).toEqual(other);
  });

});

it("rebases dirty ink over a background raw draft, then over its automatic text commit without resurrecting speech", async () => {
  const { drafts, save, disk } = fixture(), a = address("a");
  await drafts.load(a);
  const stroke = { fragment: answerSheetFragment("a"), points: [{ x: .2, y: .3 }] };
  const events = vi.fn();
  drafts.subscribeSync(events);
  drafts.setInk(a, [stroke]);
  disk.set("a", { ...empty(), revision: 1, text: "spoken raw", voice: { draftId: "raw-id" } });
  // A stale ink snapshot fails and reloads; its retry must keep the new raw draft.
  expect(await drafts.flush(a)).toBe(true);
  expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ expectedRevision: 1, text: "spoken raw", voiceDraftId: "raw-id", ink: [stroke] });
  const second = { fragment: answerSheetFragment("a"), points: [{ x: .4, y: .5 }] };
  drafts.setInk(a, [stroke, second]);
  disk.set("a", { ...empty(), revision: 3, ink: [stroke] });
  await drafts.reload(a);
  expect(drafts.peek(a)).toMatchObject({ revision: 3, text: "", ink: [stroke, second] });
  expect(drafts.peek(a)?.voice).toBeUndefined();
  expect(await drafts.flush(a)).toBe(true);
  expect(disk.get("a")).toMatchObject({ text: "", ink: [stroke, second] });
  expect(disk.get("a")?.voice).toBeUndefined();
  expect(events).toHaveBeenCalledWith("a", expect.objectContaining({ text: "" }), "voice_refreshed");
});

it("does not let a late ink-only save receipt replace a newer auto-save reload", async () => {
  const { drafts, save, disk } = fixture(), a = address("a");
  disk.set("a", { ...empty(), revision: 1, text: "spoken raw", voice: { draftId: "raw-id" } });
  await drafts.load(a);
  const stroke = { fragment: answerSheetFragment("a"), points: [{ x: .2, y: .3 }] };
  const normal = save.getMockImplementation()!;
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writing = new Promise<void>(resolve => { entered = resolve; });
  save.mockImplementationOnce(async req => {
    const saved = await normal(req);
    entered();
    await gate;
    return saved;
  });
  drafts.setInk(a, [stroke]);
  const pending = drafts.flush(a);
  await writing;
  disk.set("a", { ...empty(), revision: 3, ink: [stroke] });
  await drafts.reload(a);
  release();
  expect(await pending).toBe(true);
  expect(drafts.peek(a)).toEqual({ ...empty(), revision: 3, ink: [stroke] });
  expect(drafts.hasPending).toBe(false);
});

it("marks an explicit reset of an empty text draft but not an ink-only write", async () => {
  const { drafts, save } = fixture(), a = address("a");
  await drafts.load(a);
  expect(await drafts.clearText(a)).toBe(true);
  expect(save.mock.calls[0]?.[0]).toMatchObject({ resetText: true, text: "" });
  drafts.setInk(a, [{ fragment: answerSheetFragment("a"), points: [{ x: .2, y: .3 }] }]);
  expect(await drafts.flush(a)).toBe(true);
  expect(save.mock.calls[1]?.[0]).not.toHaveProperty("resetText");
});
