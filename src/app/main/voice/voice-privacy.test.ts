import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { FINAL, IDS, RAW, SECRET, voiceFixture } from "../test-support/voice-fixture.js";
import { addSink } from "../logger.js";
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

it("redacts warm session open failures from IPC, state events, notifications and logs", async () => {
  const localPath = "/offline-private/warm-fixture";
  const f = await voiceFixture({ host: { credential: async () => { throw Error([SECRET, localPath, RAW].join(" ")); } } });
  const { dir } = await f.seed();
  const peer = f.peer();
  const lines: string[] = [];
  const removeSink = addSink({ write: line => { lines.push(line); } });
  const { unitId: _unitId, ...run } = IDS;
  try {
    const invoke = createVoiceIpc((a, b) => f.service.voice(a, b), f.notify);
    const result = await invoke("voice:sessionOpen", peer, { ...run, sessionVoiceId: "warm-private" });
    expect(result).toMatchObject({ ok: false, error: { code: E.ANSWER_WRITE, detail: null } });
    expect(f.notify).toHaveBeenCalledTimes(1);
    await f.service.close(IDS.subjectId, IDS.sessionId);
    const rows = await readFile(join(dir, "session-log.jsonl"), "utf8");
    expect(rows).toContain('"voice.failure"');
    const observed = JSON.stringify([result, peer.send.mock.calls, f.notify.mock.calls,
      f.notify.mock.calls.map(([fault]) => fault.message), rows, lines]);
    for (const marker of [SECRET, localPath, RAW]) expect(observed).not.toContain(marker);
  } finally { removeSink(); await f.service.closeAll(); }
});

it("keeps warm PCM and transcript out of failure diagnostics when background formatting fails", async () => {
  const localPath = "/offline-private/formatter-fixture";
  const format = vi.fn(async () => { throw Error([SECRET, RAW, FINAL, localPath].join(" ")); });
  const f = await voiceFixture({ host: { format } });
  const { dir } = await f.seed();
  const peer = f.peer();
  const lines: string[] = [];
  const removeSink = addSink({ write: line => { lines.push(line); } });
  const { unitId, ...run } = IDS;
  const session = { ...run, sessionVoiceId: "warm-private" };
  const hold = { ...session, utteranceId: "utterance-private" };
  const pcm = new TextEncoder().encode("PCM_CANARY_AUDIO").buffer;
  try {
    const invoke = createVoiceIpc((a, b) => f.service.voice(a, b), f.notify);
    const opened = await invoke("voice:sessionOpen", peer, session);
    expect(opened.ok).toBe(true);
    const started = await invoke("voice:holdStart", peer, { ...hold, unitId });
    expect(started.ok).toBe(true);
    const chunk = await invoke("voice:holdChunk", peer, { ...hold, seq: 0, pcm });
    expect(chunk).toEqual({ ok: true, value: { ackSeq: 0 } });
    const cut = await invoke("voice:holdCut", peer, { ...hold, lastSeq: 0, mode: "commit", reason: "release" });
    expect(cut.ok).toBe(true);
    await vi.waitFor(() => expect(peer.send).toHaveBeenCalledWith("voice:pipeline", expect.objectContaining({ state: "failed" })));
    expect(format).toHaveBeenCalledOnce();
    // Only the authorized live transcript event should carry spoken content.
    expect(peer.send).toHaveBeenCalledWith("voice:utteranceTranscript", expect.objectContaining({ text: RAW, isFinal: true }));
    const closed = await invoke("voice:sessionClose", peer, { ...session, reason: "leave" });
    expect(closed.ok).toBe(true);
    await f.service.close(IDS.subjectId, IDS.sessionId);
    const rows = await readFile(join(dir, "session-log.jsonl"), "utf8");
    expect(rows).toContain('"voice.failure"');
    const diagnostics = peer.send.mock.calls.filter(([channel]) => channel !== "voice:utteranceTranscript");
    const observed = JSON.stringify([opened, started, chunk, cut, closed, diagnostics, f.notify.mock.calls,
      f.notify.mock.calls.map(([fault]) => fault.message), rows, lines]);
    for (const marker of [SECRET, RAW, FINAL, localPath, "PCM_CANARY_AUDIO", '"pcm"']) expect(observed).not.toContain(marker);
  } finally { removeSink(); await f.service.closeAll(); }
});
