import { expect, it } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { FINAL, IDS, SECOND, voiceFixture } from "../test-support/voice-fixture.js";
import { OperationDoc } from "./answer-docs.js";

it.each(["capture", "format"] as const)("an interrupted %s on an unanswered paper does not borrow a receipt from its sibling", async kind => {
  const f = await voiceFixture();
  const reopened = f.build();
  try {
    await f.seed();
    const second = await f.seed(SECOND);
    const s = f.service.voice(IDS.subjectId, IDS.sessionId), peer = f.peer();
    const { reviewId, draftId } = await s.review(peer, { ...IDS, draftId: null, text: FINAL });
    await s.send(peer, { ...IDS, draftId, reviewId, submissionId: "saved", expectedRevision: 0,
      finalText: FINAL, formatId: null, proceedWrong: false });
    await second.harness.commit(async tx => {
      (await tx.doc(OperationDoc)).current = { id: "interrupted", ownerEpoch: "previous", kind, state: "active",
        unitId: SECOND.unitId, runId: SECOND.runId, startedAt: 1 };
    }, ctx);
    await f.service.closeAll();
    for (const ids of [SECOND, IDS]) await reopened.ensureOpenForRead(ids.subjectId, ids.sessionId);
    expect(await reopened.voice(SECOND.subjectId, SECOND.sessionId).list(peer, SECOND)).toEqual([]);
    expect(await reopened.voice(IDS.subjectId, IDS.sessionId).get(peer, IDS)).toMatchObject({ answer: { revision: 1, finalText: FINAL } });
    expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "E_VOICE_INTERRUPTED" }),
      expect.objectContaining({ sessionId: SECOND.sessionId, operation: kind }));
    expect(f.sockets).toHaveLength(0);
    expect(f.formatter).not.toHaveBeenCalled();
  } finally { await reopened.closeAll(); await f.service.closeAll(); }
});
