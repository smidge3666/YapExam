import { describe, expect, it, vi } from "vitest";
import type { AnswerAddress, AnswerDraft, AnswerDraftSave, AnswerDraftSummary, AnswerRun } from "@shared/voice.js";
import type { Result } from "@shared/types.js";
import { AnswerDrafts } from "./answer-drafts.js";
import { HandwritingController, answerSheetFragment } from "./handwriting.js";

const run: AnswerRun = { subjectId: "subject", sessionId: "session", runId: "run" };
const address = (unitId: string): AnswerAddress => ({ ...run, unitId });
const empty = (): AnswerDraft => ({ revision: 0, structureRevision: "structure", text: "", ink: [] });
const ok = <T>(value: T) => ({ ok: true as const, value });
const failed = { ok: false as const, error: { code: "E_ANSWER_WRITE", message: "failed", detail: null, retryable: true } };
function fixture(unitIds: string[] = ["a", "b"]) {
  const disk = new Map<string, AnswerDraft>();
  const get = vi.fn(async (a: AnswerAddress) => ok(structuredClone(disk.get(a.unitId) ?? empty())));
  const list = vi.fn(async (): Promise<Result<AnswerDraftSummary[]>> => ok(unitIds.map(unitId => {
    const row = disk.get(unitId);
    return { unitId, revision: row?.revision ?? 0, structureRevision: row?.structureRevision ?? "structure",
      hasDraft: !!row && (row.text.length > 0 || row.ink.length > 0 || !!row.voice) };
  })));
  const save = vi.fn(async (r: AnswerDraftSave): Promise<Result<AnswerDraft>> => {
    const prior = disk.get(r.unitId) ?? empty();
    if (prior.revision !== r.expectedRevision || prior.structureRevision !== r.structureRevision) return failed as Result<AnswerDraft>;
    const value = { revision: prior.revision + 1, structureRevision: r.structureRevision, text: r.text, ink: [...r.ink],
      ...(r.voiceDraftId ? { voice: { draftId: r.voiceDraftId } } : {}) };
    disk.set(r.unitId, structuredClone(value)); return ok(value);
  });
  const transport = { "answer:draftGet": get, "answer:draftSave": save, "answer:listDrafts": list };
  return { disk, save, get, list, transport, drafts: new AnswerDrafts(transport, 10_000) };
}

describe("answer draft coordinator", () => {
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
    const { drafts, save, disk } = fixture(), a = address("a");
    await drafts.load(a); drafts.setText(a, "unsaved"); save.mockResolvedValueOnce(failed as Result<AnswerDraft>);
    expect(await drafts.flushAll()).toBe(false); expect(drafts.hasSaveError).toBe(true);
    expect(drafts.peek(a)?.text).toBe("unsaved"); expect(disk.has("a")).toBe(false);
    expect(await drafts.flushAll()).toBe(true); expect(drafts.hasSaveError).toBe(false);
    expect(disk.get("a")?.text).toBe("unsaved");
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

  it("preloads clean units without per-unit gets and prefetches existing persisted drafts", async () => {
    const { drafts, transport, get, disk } = fixture(["a", "b", "c"]), a = address("a"), b = address("b"), c = address("c");
    disk.set("b", { revision: 2, structureRevision: "structure", text: "persisted B", ink: [] });
    await drafts.preload(run);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(b);
    expect(drafts.peek(a)).toEqual({ revision: 0, structureRevision: "structure", text: "", ink: [] });
    expect(drafts.peek(b)).toEqual({ revision: 2, structureRevision: "structure", text: "persisted B", ink: [] });
    expect(drafts.peek(c)).toEqual({ revision: 0, structureRevision: "structure", text: "", ink: [] });
    drafts.setText(c, "immediate first edit");
    expect(await drafts.flush(c)).toBe(true);
    expect(disk.get("c")?.text).toBe("immediate first edit");
    const inactive = new AnswerDrafts(transport);
    await inactive.preload(run, () => false);
    expect(inactive.peek(a)).toBeUndefined();
  });
});
