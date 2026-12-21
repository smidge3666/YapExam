import { E } from "@shared/errors.js";
import type { AnswerRun } from "@shared/voice.js";
import type { AnswerDrafts } from "./answer-drafts.js";
import type { HandwritingController } from "./handwriting.js";
import type { DetectedPaperInk } from "./paper-handwriting.js";

/** Snapshot sheet ink with its exact persisted revision before rendering any PNGs. */
export async function gradePaperInk(entries: readonly DetectedPaperInk[], run: AnswerRun,
  handwriting: HandwritingController, drafts: AnswerDrafts, signal: AbortSignal,
  onSaved: (id: string) => void, start: () => Promise<void>) {
  const revisions = new Map<string, { draft: number; sheet: number }>();
  const merged: DetectedPaperInk[] = [];
  for (const entry of entries) {
    signal.throwIfAborted();
    const address = { ...run, unitId: entry.unitId };
    if (!await drafts.load(address) || !await drafts.flush(address)) throw new Error("Cannot load answer sheet");
    const draft = drafts.peek(address);
    if (!draft) throw new Error("Answer draft unavailable");
    const sheet = draft.ink.filter(stroke => stroke.fragment.pageNumber === 0);
    if (sheet.length) revisions.set(entry.unitId, { draft: draft.revision, sheet: handwriting.revision(entry.unitId) });
    merged.push(sheet.length ? { unitId: entry.unitId, strokes: [...entry.strokes, ...sheet] } : entry);
  }
  await handwriting.exportBatch(merged, async (unitId, pngBytes) => {
    signal.throwIfAborted();
    const address = { ...run, unitId };
    const revision = revisions.get(unitId);
    const result = await window.harness["handwriting:save"]({
      ...address, submissionId: crypto.randomUUID(), expectedRevision: 0, pngBytes,
      ...(revision && { submittedDraftRevision: revision.draft }),
    });
    if (!result.ok) {
      if (result.error.code !== E.ANSWER_CONFLICT) throw new Error("Handwriting save failed");
    } else if (revision && result.value.draftRevision !== undefined &&
        drafts.submitted(address, revision.draft, result.value.draftRevision, "ink")) {
      handwriting.clear(unitId, revision.sheet);
    }
    onSaved(unitId);
  }, signal);
  signal.throwIfAborted();
  await start();
}
