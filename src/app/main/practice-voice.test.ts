import { describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { PracticeVoice } from "./practice-voice.js";
import type { OpenSpeechSocket } from "./voice/deepgram-stream.js";

const address = { id: "a".repeat(32), revision: 1, captureId: "b".repeat(32) };
function setup(current?: () => Promise<boolean>) {
  let valid = true;
  let depart: (() => void) | undefined;
  const push = vi.fn();
  const release = vi.fn();
  const peer = { identity: {}, live: () => true, send: vi.fn(), push, departure: (fn: () => void) => { depart = fn; return () => { depart = undefined; }; } };
  class FakeSocket extends EventTarget {
    readyState = 0;
    bufferedAmount = 0;
    constructor() { super(); queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); }); }
    close() { this.readyState = 3; queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("close"), { code: 1000 }))); }
    send(data: unknown) {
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
  const voice = new PracticeVoice({ current: current ?? (r => valid && r.id === address.id && r.revision === 1), credential, acquire: () => release, notify: vi.fn(), socket });
  return { voice, peer, push, release, credential, depart: () => depart?.(), invalidate: () => {valid = false;} };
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
    resolve(true);
    await expect(first).rejects.toMatchObject({code:E.VOICE_INTERRUPTED});
    expect(credential).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(voice.busy).toBe(false);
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
