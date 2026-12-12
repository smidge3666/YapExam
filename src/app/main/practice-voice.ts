import { randomUUID } from "node:crypto";
import type { PracticeVoiceAddress, PracticeVoiceState, PracticeVoiceStop, PracticeVoiceTranscript } from "@shared/practice.js";
import type { DeepgramProfile } from "@shared/types.js";
import type { VoiceStart, VoiceStopped } from "@shared/voice.js";
import { E } from "@shared/errors.js";
import { DeepgramStream, type OpenSpeechSocket } from "./voice/deepgram-stream.js";
import { VOICE_CONFIG as C, VoiceFault, asVoiceFault } from "./voice/voice-config.js";
import type { VoicePeer } from "./voice/answer-service.js";
import { assertId } from "./paths.js";
import { log } from "./logger.js";

type Peer = VoicePeer & {
  push(...event: ["practice:voiceTranscript", PracticeVoiceTranscript] | ["practice:voiceState", PracticeVoiceState]): void;
  departure(cancel: () => void): () => void;
};
type Capture = {
  address: PracticeVoiceAddress; peer: Peer; draftId: string; seq: number; cancelled: boolean;
  stream?: DeepgramStream; done: Promise<VoiceStopped>;
  chunkTail?: Promise<void>; finishing?: boolean;
};
const invalid = () => new VoiceFault(E.ANSWER_STALE);
const interrupted = () => new VoiceFault(E.VOICE_INTERRUPTED);
const valid = (r: PracticeVoiceAddress) => {
  if (!r || typeof r.id !== "string" || !Number.isSafeInteger(r.revision) || r.revision < 1 ||
      typeof r.captureId !== "string" || !/^[a-f0-9-]{32,36}$/i.test(r.captureId)) throw invalid();
  try { assertId(r.id); } catch { throw invalid(); }
};
const same = (a: PracticeVoiceAddress, b: PracticeVoiceAddress) => a.id === b.id && a.revision === b.revision && a.captureId === b.captureId;

/** Practice-specific address; shares the same main-owned microphone lease and bounded
 * Deepgram transport as Sessions. No session, recording file or persistent transcript log. */
export class PracticeVoice {
  #active?: Capture;
  #last?: Capture;
  #unsafe = false;
  constructor(private readonly deps: {
    current(address: PracticeVoiceAddress): boolean | Promise<boolean>;
    credential(): Promise<{credential:string;profile:DeepgramProfile}>;
    acquire(peer: VoicePeer, eligible: () => boolean): () => void;
    notify(fault: VoiceFault): void;
    socket?: OpenSpeechSocket;
  }) {}
  get busy() { return !!this.#active || this.#unsafe; }
  isCard(id: string) { return this.#active?.address.id === id; }
  #event(c: Capture) { return { ...c.address, draftId: c.draftId, eventSeq: ++c.seq }; }
  #state(c: Capture, state: PracticeVoiceState["state"], code: PracticeVoiceState["code"] = null) {
    if (this.#active === c && c.peer.live()) c.peer.push("practice:voiceState", { ...this.#event(c), state, code });
  }
  start(r: PracticeVoiceAddress, peer: Peer): Promise<VoiceStart> {
    valid(r);
    if (this.busy) throw new VoiceFault(E.ANSWER_BUSY);
    if (!peer.live() || this.#last && same(this.#last.address, r)) throw invalid();
    const current = this.deps.current(r);
    if (current === false) throw invalid();
    // Reserve capture before the asynchronous card check. A second start cannot
    // interleave, and a departure or cancellation can still interrupt admission.
    if (typeof current !== "boolean") void current.catch(() => {});
    let resolve!: (v: VoiceStart) => void, reject!: (e: unknown) => void;
    const ready = new Promise<VoiceStart>((res, rej) => { resolve = res; reject = rej; });
    const c = { address: { id: r.id, revision: r.revision, captureId: r.captureId }, peer, draftId: randomUUID(), seq: 0, cancelled: false } as Capture;
    const release = this.deps.acquire(peer, () => this.#active === c && !c.cancelled && c.stream?.active === true);
    this.#active = c;
    const detach = peer.departure(() => { c.cancelled = true; c.stream?.cancel(); });
    let admitted = false;
    c.done = (async () => {
      try {
        const checkLive = () => {
          if (c.cancelled || !peer.live()) throw interrupted();
        };
        const exists = await current;
        checkLive();
        if (!exists) throw invalid();
        admitted = true;
        this.#last = undefined;
        const { credential, profile } = await this.deps.credential();
        checkLive();
        if (!await this.deps.current(c.address)) throw interrupted();
        checkLive();
        log.info("practice.voice", "Practice capture admitted", { cardId: r.id });
        const stream = c.stream = new DeepgramStream(profile, credential, {
          transcript: (segment, isFinal) => {
            if (this.#active === c && !c.cancelled && peer.live()) peer.push("practice:voiceTranscript", { ...this.#event(c), ...segment, isFinal });
          },
          state: state => this.#state(c, state),
        }, this.deps.socket);
        const opened = await stream.ready;
        if (opened && !c.cancelled && peer.live() && await this.deps.current(c.address) && !c.cancelled && peer.live()) resolve({ captureId: r.captureId, draftId: c.draftId, sampleRateHz: C.sampleRateHz, channels: C.channels });
        else stream.cancel();
        const result = await stream.result;
        if (!await stream.closed) { this.#unsafe = true; throw new VoiceFault(E.VOICE_TIMEOUT); }
        if (result.state === "failed") throw result.fault;
        if (result.state === "finished" && !c.cancelled && peer.live() && await this.deps.current(c.address) && !c.cancelled && peer.live()) {
          this.#state(c, "finished");
          log.info("practice.voice", "Practice capture finished", { cardId: r.id });
          return { state: "finished", draftId: c.draftId } as const;
        }
        c.cancelled = true;
        reject(interrupted());
        this.#state(c, "cancelled");
        return { state: "cancelled", draftId: c.draftId } as const;
      } catch (error) {
        if (!admitted) {
          // Local admission is not a provider failure. Keep the preceding receipt
          // available and allow a retry of this capture ID when its card is valid.
          if (c.cancelled || !peer.live()) {
            reject(interrupted());
            return { state: "cancelled", draftId: c.draftId } as const;
          }
          reject(error);
          throw error;
        }
        const fault = asVoiceFault(error, E.VOICE_NETWORK);
        reject(fault);
        // A card read can also fail after the socket opens. Do not release the
        // microphone lease until that socket has positively closed.
        if (c.stream) {
          c.stream.cancel();
          if (!await c.stream.closed) this.#unsafe = true;
        }
        if (c.cancelled && fault.code === E.VOICE_INTERRUPTED) {
          this.#state(c, "cancelled");
          return { state: "cancelled", draftId: c.draftId } as const;
        }
        this.#state(c, "failed", fault.code);
        this.deps.notify(fault);
        throw fault;
      } finally {
        detach();
        if (!this.#unsafe) release();
        if (this.#active === c) this.#active = undefined;
        c.stream = undefined;
        if (admitted) this.#last = c;
      }
    })();
    void c.done.catch(() => {});
    return ready;
  }
  #owned(r: PracticeVoiceAddress, peer: Peer, includeLast = false) {
    valid(r);
    const c = this.#active ?? (includeLast ? this.#last : undefined);
    if (!c || !same(c.address, r) || c.peer.identity !== peer.identity || !peer.live()) throw invalid();
    return c;
  }
  chunk(r: PracticeVoiceAddress & { seq:number;pcm:ArrayBuffer }, peer: Peer) {
    const c = this.#owned(r, peer);
    if (!c.stream || c.cancelled || c.finishing) throw invalid();
    const check = () => {
      if (this.#owned(r, peer) !== c || !c.stream || c.cancelled) throw invalid();
      const push = (current: boolean) => {
        if (!current || this.#owned(r, peer) !== c || !c.stream || c.cancelled) throw invalid();
        c.stream.push(r.seq, r.pcm);
        return { ackSeq: r.seq };
      };
      const current = this.deps.current(r);
      return typeof current === "boolean" ? push(current) : current.then(push);
    };
    // Keep both the validity reads and PCM submission in invocation order. A
    // rejected chunk still settles the queue; Deepgram enforces exact sequence.
    const result = c.chunkTail ? c.chunkTail.then(check) : check();
    if (result instanceof Promise) {
      const tail = result.then(() => {}, () => {});
      c.chunkTail = tail;
      void tail.then(() => { if (c.chunkTail === tail) c.chunkTail = undefined; });
    }
    return result;
  }
  stop(r: PracticeVoiceStop, peer: Peer): Promise<VoiceStopped> {
    const c = this.#owned(r, peer, true);
    if (r.mode !== "finish" && r.mode !== "cancel" || r.lastSeq !== null && (!Number.isSafeInteger(r.lastSeq) || r.lastSeq < 0) ||
      (r.mode === "finish" ? r.reason !== "release" : !["leave", "mic_denied", "device_lost", "error", "release"].includes(r.reason))) throw invalid();
    if (c === this.#active) {
      if (r.mode === "finish" && c.stream?.active && !c.finishing && !c.cancelled) {
        c.finishing = true;
        const finish = () => {
          if (this.#active !== c || c.cancelled || !c.stream?.active) return;
          if (!peer.live()) { c.cancelled = true; c.stream.cancel(); }
          else c.stream.finish(r.lastSeq);
        };
        if (c.chunkTail) void c.chunkTail.then(finish);
        else finish();
      }
      else if (r.mode === "cancel") {
        c.cancelled = true;
        if (r.reason === "mic_denied" || r.reason === "device_lost" || r.reason === "error") c.stream?.fail(new VoiceFault(r.reason === "mic_denied" ? E.VOICE_PERMISSION : r.reason === "device_lost" ? E.VOICE_DEVICE : E.VOICE_PCM));
        else c.stream?.cancel();
      }
    }
    return c.done;
  }
  cancel(id?: string) {
    const c = this.#active;
    if (!c || id !== undefined && c.address.id !== id) return;
    c.cancelled = true;
    c.stream?.cancel();
  }
}
