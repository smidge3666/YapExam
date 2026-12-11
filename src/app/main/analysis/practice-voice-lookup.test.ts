import { expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { IDS, voiceFixture } from "../test-support/voice-fixture.js";
import { PageAnalysisDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";

it("allows passive Practice lookup during warm capture and formatting without admitting snapshots", async () => {
  const f = await voiceFixture();
  const { harness } = await f.seed();
  const other = { ...IDS, unitId: "2(a)" };
  await harness.commit(async tx => {
    const page = await tx.doc(PageAnalysisDoc, pageDocKey(IDS.runId, "q:02"), "q:02");
    Object.assign(page.units[0]!, { unitId: other.unitId, isContinuation: false });
  }, ctx);
  f.service.beginAgentLogVisit(IDS.subjectId, IDS.sessionId, 9)();
  const voice = f.service.voice(IDS.subjectId, IDS.sessionId), peer = f.peer();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  f.formatter.mockImplementationOnce(async () => { await gate; return "normalized"; });
  const lookup = () => f.service.withPracticeLocator(other, 9, identity => identity);
  const snapshot = vi.fn();
  try {
    const baseline = await lookup();
    const open = await voice.sessionOpen(peer, { ...IDS, sessionVoiceId: "practice-lookup" });
    const session = { ...IDS, sessionVoiceId: open.sessionVoiceId };
    await voice.holdStart(peer, { ...session, utteranceId: "first" });
    voice.holdChunk(peer, { ...session, utteranceId: "first", seq: 0, pcm: new Uint8Array([1, 2, 3, 4]).buffer });
    expect(voice.capturing).toBe(true);
    expect(await lookup()).toEqual(baseline);
    await expect(f.service.withPracticeSnapshot(other, 9, snapshot)).rejects.toThrow("Finish the current paper operation");
    await voice.holdCut(peer, { ...session, utteranceId: "first", lastSeq: 0, mode: "commit", reason: "release" });
    await vi.waitFor(() => expect(f.formatter).toHaveBeenCalledTimes(1));
    expect(voice.busy).toBe(true);
    expect(await lookup()).toEqual(baseline);
    await expect(f.service.withPracticeSnapshot(other, 9, snapshot)).rejects.toThrow("Finish the current paper operation");
    expect(snapshot).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(voice.busy).toBe(false));
  } finally { release(); await f.service.closeAll(); }
});
