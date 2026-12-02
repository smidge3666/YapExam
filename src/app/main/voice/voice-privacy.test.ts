import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { FINAL, IDS, SECRET, voiceFixture } from "../test-support/voice-fixture.js";
import { createVoiceIpc } from "./voice-ipc.js";

it("does not copy a lower-layer credential, path or typed draft into a failed review response, push or session log", async () => {
  const localPath = "/offline-private/pdf/fixture";
  const f = await voiceFixture({ host: { policy: async () => { throw Error([SECRET, localPath, FINAL].join(" ")); } } });
  const { dir } = await f.seed();
  const peer = f.peer();
  try {
    const invoke = createVoiceIpc((a, b) => f.service.voice(a, b), f.notify);
    const result = await invoke("answer:review", peer, { ...IDS, draftId: null, text: FINAL });
    expect(result).toMatchObject({ ok: false, error: { code: "E_ANSWER_WRITE", detail: null } });
    expect(f.notify).toHaveBeenCalledTimes(1);
    expect(peer.send).not.toHaveBeenCalled();
    await f.service.close(IDS.subjectId, IDS.sessionId);
    const rows = await readFile(join(dir, "session-log.jsonl"), "utf8");
    expect(rows).toContain('"voice.failure"');
    const observed = JSON.stringify([result, f.notify.mock.calls, rows]);
    for (const marker of [SECRET, localPath, FINAL]) expect(observed).not.toContain(marker);
  } finally { await f.service.closeAll(); }
});
