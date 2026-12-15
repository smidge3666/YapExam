import type { AnswerAddress } from "@shared/voice.js";
import type { HarnessApi } from "@shared/ipc.js";
import type { AnswerDrafts } from "./answer-drafts.js";
import type { OrbUndo } from "./FloatingAudioOrb.js";

export function canResetOrb(loaded: boolean, savedBasis: "handwriting" | "choice" | undefined, blocked: boolean): boolean {
  return loaded && savedBasis === undefined && !blocked;
}

/**
 * The existing resetText write cancels pending Formatter jobs and invalidates
 * the speech evidence lease. Undo can restore the exact editable text, but
 * must not claim that text still carries its previous spoken evidence.
 * Saved answers and ink are untouched; fresh only changes the next hold.
 */
export async function resetOrbDraft({ drafts, address, previousFresh, setFresh, clearEditor, canUndo, save }: {
  drafts: AnswerDrafts;
  address: AnswerAddress;
  previousFresh: boolean;
  setFresh(fresh: boolean): void;
  clearEditor(): void;
  canUndo(): boolean;
  save: HarnessApi["answer:draftSave"];
}): Promise<OrbUndo | null> {
  // A cut from an earlier question visit may have just settled on this unit.
  const before = await drafts.reload(address);
  if (!before || drafts.hasPendingFor(address) || drafts.hasErrorFor(address)) return null;
  clearEditor();
  if (!await drafts.clearText(address)) return null;
  const cleared = drafts.peek(address);
  if (!cleared || cleared.text || cleared.voice || cleared.structureRevision !== before.structureRevision) return null;
  setFresh(true);
  return async () => {
    if (!canUndo() || drafts.hasPendingFor(address) || drafts.hasErrorFor(address)) return false;
    const current = await drafts.reload(address);
    if (!canUndo() || !current || current.revision !== cleared.revision ||
        current.structureRevision !== cleared.structureRevision || current.text || current.voice ||
        drafts.hasPendingFor(address) || drafts.hasErrorFor(address)) return false;
    if (before.text) {
      // An undo is conditional on the reset's exact revision. Unlike an
      // ordinary editor change it must never rebase and retry on conflict.
      const result = await save({ ...address, expectedRevision: cleared.revision,
        structureRevision: cleared.structureRevision, text: before.text, ink: current.ink });
      if (!result.ok) return false;
      const restored = await drafts.reload(address);
      if (!canUndo() || !restored || restored.revision !== result.value.revision ||
          drafts.hasPendingFor(address) || restored.text !== before.text) return false;
    }
    setFresh(previousFresh);
    return true;
  };
}
