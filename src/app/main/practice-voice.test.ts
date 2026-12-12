import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { PracticeVoice } from "./practice-voice.js";
import type { OpenSpeechSocket } from "./voice/deepgram-stream.js";

const address = { id: "a".repeat(32), revision: 1, captureId: "b".repeat(32) };
const finish = { ...address, mode: "finish" as const, reason: "release" as const, lastSeq: 0 };
const cancel = { ...address, mode: "cancel" as const, reason: "leave" as const, lastSeq: null };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function setup(current?: () => Promise<boolean>) {
  let valid = true;
  let depart: (() => void) | undefined;
  const push = vi.fn();
  const release = vi.fn();
  const notify = vi.fn();
  const sent: unknown[] = [];
  const peer = { identity: {}, live: () => true, send: vi.fn(), push, departure: (fn: () => void) => { depart = fn; return () => { depart = undefined; }; } };
  class FakeSocket extends EventTarget {
    readyState = 0;
    bufferedAmount = 0;
    constructor() { super(); queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); }); }
    close() { this.readyState = 3; queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("close"), { code: 1000 }))); }
    send(data: unknown) {
      sent.push(data);
      if (typeof data === "string") {
        queueMicrotask(() => {
          this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type:"Results", start:0, is_final:true, channel:{ alternatives:[{ transcript:"test answer", words:[{word:"test",start:0,end:0.1},{word:"answer",start:0.1,end:0.2}] }] } }) }));
          this.close();
        });
      }
    }
  }
  const credential = vi.fn(async () => ({ credential: "offline", profile: "nova-3-multilingual" as const }));
  const socket: OpenSpeechSocket = () => { const ws = new FakeSocket(); return { ws: ws as unknown as WebSocket, status: () => 101, terminate: () => ws.close(), dispose: () => {} }; };
  const voice = new PracticeVoice({ current: current ?? (r => valid && r.id === address.id && r.revision === 1), credential, acquire: () => release, notify, socket });
  return { voice, peer, push, release, credential, notify, sent, depart: () => depart?.(), invalidate: () => {valid = false;} };
}
describe("practice voice lifecycle", () => {
  it("reserves async card admission and cancels a departed peer before requesting credentials", async () => {
    let resolve!: (value: boolean) => void;
    const pending = new Promise<boolean>(settle => { resolve = settle; });
    const { voice, peer, credential, release, depart } = setup(() => pending);
    const first = voice.start(address, peer);
    expect(voice.busy).toBe(true);
    expect(() => voice.start({...address,captureId:"c".repeat(32)},peer)).toThrow(expect.objectContaining({code:E.ANSWER_BUSY}));
    depart();
    resolve(false);
    await expect(first).rejects.toMatchObject({code:E.VOICE_INTERRUPTED});
    expect(credential).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(voice.busy).toBe(false);
  });
  it("keeps the previous receipt and allows retry after false async admission without a fault event", async () => {
    let valid = true;
    const { voice, peer, credential, push, notify, release } = setup(async () => valid);
    await voice.start(address, peer);
    await voice.chunk({...address,seq:0,pcm:new ArrayBuffer(2)}, peer);
    const receipt = await voice.stop(finish, peer);
    const next = {...address,captureId:"c".repeat(32)};
    valid = false;
    push.mockClear();
    credential.mockClear();
    await expect(voice.start(next, peer)).rejects.toMatchObject({code:E.ANSWER_STALE});
    expect(credential).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(2);
    expect(voice.busy).toBe(false);
    await expect(voice.stop(finish, peer)).resolves.toEqual(receipt);
    valid = true;
    await expect(voice.start(next, peer)).resolves.toMatchObject({captureId:next.captureId});
    await expect(voice.stop({...cancel,captureId:next.captureId}, peer)).resolves.toMatchObject({state:"cancelled"});
  });
  it("preserves rejected local admission errors without provider notifications or receipts", async () => {
    const error = Object.assign(new Error("local store read failed"), {code:E.INTERNAL});
    let reject = true;
    const { voice, peer, credential, release, push, notify } = setup(async () => {
      if (reject) throw error;
      return true;
    });
    await expect(voice.start(address, peer)).rejects.toBe(error);
    expect(credential).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(() => voice.stop(cancel, peer)).toThrow(expect.objectContaining({code:E.ANSWER_STALE}));
    reject = false;
    await voice.start(address, peer);
    await voice.stop(cancel, peer);
  });
  it("serializes overlapping async chunk checks and drains both chunks before immediate finish", async () => {
    const checks: ReturnType<typeof deferred<boolean>>[] = [];
    let delay = false;
    const { voice, peer, sent } = setup(() => {
      if (!delay) return Promise.resolve(true);
      const check = deferred<boolean>();
      checks.push(check);
      return check.promise;
    });
    await voice.start(address, peer);
    delay = true;
    const pcm0 = new Uint8Array([1, 0]).buffer;
    const pcm1 = new Uint8Array([2, 0]).buffer;
    const first = voice.chunk({...address,seq:0,pcm:pcm0}, peer);
    const second = voice.chunk({...address,seq:1,pcm:pcm1}, peer);
    const stopped = voice.stop({...finish,lastSeq:1}, peer);
    expect(checks).toHaveLength(1);
    expect(sent).toEqual([]);
    expect(() => voice.chunk({...address,seq:2,pcm:new ArrayBuffer(2)}, peer)).toThrow(expect.objectContaining({code:E.ANSWER_STALE}));
    checks[0]!.resolve(true);
    await expect(first).resolves.toEqual({ackSeq:0});
    await vi.waitFor(() => expect(checks).toHaveLength(2));
    expect(sent).toEqual([pcm0]);
    delay = false;
    checks[1]!.resolve(true);
    await expect(second).resolves.toEqual({ackSeq:1});
    await expect(stopped).resolves.toMatchObject({state:"finished"});
    expect(sent).toEqual([pcm0, pcm1, '{"type":"CloseStream"}']);
  });
  it("cancels immediately during a queued finish and never sends the pending PCM", async () => {
    const check = deferred<boolean>();
    let delay = false;
    const { voice, peer, sent, release } = setup(() => delay ? check.promise : Promise.resolve(true));
    await voice.start(address, peer);
    delay = true;
    const chunk = voice.chunk({...address,seq:0,pcm:new ArrayBuffer(2)}, peer);
    const stopped = voice.stop(finish, peer);
    await expect(voice.stop(cancel, peer)).resolves.toMatchObject({state:"cancelled"});
    await expect(stopped).resolves.toMatchObject({state:"cancelled"});
    expect(release).toHaveBeenCalledTimes(1);
    check.resolve(true);
    await expect(chunk).rejects.toMatchObject({code:E.ANSWER_STALE});
    expect(sent).toEqual([]);
  });
  it("rejects an unknown revision without requesting credentials or microphone", () => {
    const {voice, peer, credential} = setup();
    expect(() => voice.start({...address,revision:2},peer)).toThrow(expect.objectContaining({code:E.ANSWER_STALE}));
    expect(credential).not.toHaveBeenCalled();
  });
  it("uses practice-only events, exact owner and one capture, and releases on finish", async () => {
    const {voice,peer,push,release} = setup();
    await voice.start(address,peer);
    expect(() => voice.start({...address,captureId:"c".repeat(32)},peer)).toThrow(expect.objectContaining({code:E.ANSWER_BUSY}));
    expect(() => voice.chunk({...address,seq:0,pcm:new ArrayBuffer(2)}, {...peer,identity:{}})).toThrow(expect.objectContaining({code:E.ANSWER_STALE}));
    expect(voice.chunk({...address,seq:0,pcm:new ArrayBuffer(2)},peer)).toEqual({ackSeq:0});
    const stop = {...address,mode:"finish" as const,reason:"release" as const,lastSeq:0};
    await expect(voice.stop(stop,peer)).resolves.toMatchObject({state:"finished"});
    await expect(voice.stop(stop,peer)).resolves.toMatchObject({state:"finished"});
    expect(push).toHaveBeenCalledWith("practice:voiceTranscript",expect.objectContaining({...address,text:"test answer",isFinal:true}));
    expect(push).toHaveBeenCalledWith("practice:voiceState",expect.objectContaining({...address,state:"finished"}));
    expect(release).toHaveBeenCalledTimes(1);
    expect(voice.busy).toBe(false);
  });
  it("cancels on departure and refuses stale chunks", async () => {
    const {voice,peer,release,depart,invalidate} = setup();
    await voice.start(address,peer);
    invalidate();
    expect(() => voice.chunk({...address,seq:0,pcm:new ArrayBuffer(2)},peer)).toThrow(expect.objectContaining({code:E.ANSWER_STALE}));
    depart();
    await expect(voice.stop({...address,mode:"cancel",reason:"leave",lastSeq:null},peer)).resolves.toMatchObject({state:"cancelled"});
    expect(release).toHaveBeenCalledTimes(1);
    expect(voice.busy).toBe(false);
  });
});
