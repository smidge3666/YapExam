import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { E } from "@shared/errors.js";
import type { DeepgramProfile } from "@shared/types.js";
import type { SpokenSegment, VoiceCode } from "@shared/voice.js";
import { listenUrl, VOICE_CONFIG as C, VoiceFault } from "./voice-config.js";

type Transport = { ws: WebSocket; status(): number | undefined; terminate(): void; dispose(): void; released?(): boolean };
export type OpenSpeechSocket = (url: URL, headers: Record<string, string>) => Transport;
type Destroyable = { destroyed: boolean; destroy(): void };
const scope = new AsyncLocalStorage<object>();

/** Node's WebSocket hides upgrade status and has no terminate(). Observe only the
 * request created in this constructor's async scope. Never read diagnostic headers. */
export const openSpeechSocket: OpenSpeechSocket = (url, headers) => {
  const owner = {};
  const requests = new WeakSet<object>();
  const sockets = new WeakMap<object, Destroyable>();
  let upgraded: Destroyable | undefined;
  let handshake: Destroyable | undefined;
  let status: number | undefined;
  const create = channel("undici:request:create");
  const sending = channel("undici:client:sendHeaders");
  const received = channel("undici:request:headers");
  const onCreate = (event: unknown) => {
    if (scope.getStore() === owner) requests.add((event as { request: object }).request);
  };
  const onSend = (event: unknown) => {
    const { request, socket } = event as { request: object; socket: Destroyable };
    if (requests.has(request)) { sockets.set(request, socket); handshake = socket; }
  };
  const onResponse = (event: unknown) => {
    const { request, response } = event as { request: object; response: { statusCode: number } };
    if (!requests.has(request)) return;
    status = response.statusCode;
    if (status === 101) upgraded = sockets.get(request);
  };
  create.subscribe(onCreate);
  sending.subscribe(onSend);
  received.subscribe(onResponse);
  const dispose = () => {
    create.unsubscribe(onCreate);
    sending.unsubscribe(onSend);
    received.unsubscribe(onResponse);
  };
  try {
    // Electron's pinned main-process Node runtime accepts a header-options object.
    const NodeWebSocket = WebSocket as unknown as new (url: URL, options: { headers: Record<string, string> }) => WebSocket;
    const ws = scope.run(owner, () => new NodeWebSocket(url, { headers }));
    return { ws, status: () => status,
      terminate: () => (upgraded ?? (status === undefined ? handshake : undefined))?.destroy(), dispose,
      // A refused HTTP handshake does not own an upgraded socket. Older Node versions
      // emit only error on a discarded handshake, even once its fetch has been aborted.
      released: () => ws.readyState === 3 || !!upgraded?.destroyed ||
        !upgraded && status !== 101 && (status !== undefined || !handshake || handshake.destroyed),
    };
  } catch (error) {
    dispose();
    throw error;
  }
};

type Result = { state: "finished"; segments: SpokenSegment[] } | { state: "cancelled" } | { state: "failed"; fault: VoiceFault };
type Limits = { connectMs: number; drainMs: number; maxHoldMs: number; closeMs: number };
const bytesPerMs = C.sampleRateHz * C.channels * 2 / 1000;
const protocol = () => new VoiceFault(E.VOICE_PROTOCOL);
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw protocol();
  return v as Record<string, unknown>;
};
const time = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > C.maxHoldMs / 1000 + 1) throw protocol();
  return Math.round(v * 1000);
};
const languageTag = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 64) return null;
  try { return new Intl.Locale(v).toString(); } catch { return null; }
};

/** One transport and bounded in-memory PCM/evidence accounting. No retry or replay. */
export class DeepgramStream {
  readonly ready: Promise<boolean>;
  readonly result: Promise<Result>;
  readonly closed: Promise<boolean>;
  #ready!: (ok: boolean) => void;
  #result!: (value: Result) => void;
  #closed!: (ok: boolean) => void;
  readonly #transport: Transport;
  #phase: "connecting" | "listening" | "finalizing" | "closed" = "connecting";
  #outcome: Result | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #force: ReturnType<typeof setTimeout> | undefined;
  #next = 0;
  #bytes = 0;
  #text = 0;
  #words = 0;
  #started = 0;
  #finals = new Map<string, SpokenSegment>();
  #interim?: { start: number; end: number | null };

  constructor(profile: DeepgramProfile, credential: string,
    private readonly events: { transcript(segment: SpokenSegment, isFinal: boolean): void; state(state: "listening" | "finalizing"): void },
    open: OpenSpeechSocket = openSpeechSocket, private readonly limits: Limits = C) {
    if (!/^[\x21-\x7e]{1,4096}$/.test(credential)) throw new VoiceFault(E.VOICE_AUTH);
    const url = listenUrl(profile);
    try { this.#transport = open(url, { Authorization: `Token ${credential}` }); }
    catch { throw new VoiceFault(E.VOICE_NETWORK); }
    this.ready = new Promise(resolve => { this.#ready = resolve; });
    this.result = new Promise(resolve => { this.#result = resolve; });
    this.closed = new Promise(resolve => { this.#closed = resolve; });
    const { ws } = this.#transport;
    ws.addEventListener("open", this.#onOpen);
    ws.addEventListener("message", this.#onMessage);
    ws.addEventListener("error", this.#onError);
    ws.addEventListener("close", this.#onClose);
    this.#arm(limits.connectMs, () => this.fail(new VoiceFault(E.VOICE_TIMEOUT)));
  }

  #arm(ms: number, fn: () => void) { clearTimeout(this.#timer); this.#timer = setTimeout(fn, ms); }
  get active() { return !this.#outcome && this.#phase === "listening"; }
  push(seq: number, pcm: ArrayBuffer): void {
    if (!this.active) throw new VoiceFault(E.ANSWER_STALE);
    if (!(pcm instanceof ArrayBuffer) || pcm.byteLength === 0 || pcm.byteLength % 2 || pcm.byteLength > C.maxChunkBytes || seq !== this.#next) {
      const error = new VoiceFault(E.VOICE_PCM); this.fail(error); throw error;
    }
    if (this.#bytes + pcm.byteLength > this.limits.maxHoldMs * bytesPerMs ||
        this.#bytes + pcm.byteLength > (performance.now() - this.#started + C.backlogMs) * bytesPerMs ||
        this.#transport.ws.bufferedAmount + pcm.byteLength > C.backlogMs * bytesPerMs) {
      const error = new VoiceFault(E.VOICE_BACKPRESSURE); this.fail(error); throw error;
    }
    try { this.#transport.ws.send(pcm); }
    catch { const error = new VoiceFault(E.VOICE_NETWORK); this.fail(error); throw error; }
    this.#next++; this.#bytes += pcm.byteLength;
  }
  finish(lastSeq: number | null = this.#next ? this.#next - 1 : null): void {
    if (!this.active) return;
    if (lastSeq !== (this.#next ? this.#next - 1 : null)) return this.fail(new VoiceFault(E.VOICE_PCM));
    this.#phase = "finalizing";
    this.events.state("finalizing");
    try { this.#transport.ws.send('{"type":"CloseStream"}'); }
    catch { return this.fail(new VoiceFault(E.VOICE_NETWORK)); }
    this.#arm(this.limits.drainMs, () => this.fail(new VoiceFault(E.VOICE_TIMEOUT)));
  }
  fail(fault: VoiceFault) { this.#end({ state: "failed", fault }); }
  cancel() { this.#end({ state: "cancelled" }); }
  #end(result: Result) {
    if (this.#outcome || this.#phase === "closed") return;
    this.#outcome = result;
    clearTimeout(this.#timer);
    this.#ready(false);
    if (this.#transport.ws.readyState < 2) this.#transport.ws.close();
    if (this.#phase === "connecting") this.#transport.terminate();
    if ((this.#phase as string) !== "closed") this.#force = setTimeout(() => {
      this.#transport.terminate();
      if ((this.#phase as string) !== "closed") this.#force = setTimeout(() => {
        // Without positive release evidence for an established socket, the owner refuses
        // departure rather than letting a potentially live connection outlast its Harness.
        this.#complete(this.#transport.ws.readyState === 3 ||
          (this.#phase === "connecting" && this.#transport.released?.() === true));
      }, this.limits.closeMs);
    }, this.limits.closeMs);
  }
  #onOpen = () => {
    if (this.#outcome) return;
    this.#phase = "listening";
    this.#started = performance.now();
    this.#arm(this.limits.maxHoldMs, () => this.finish());
    this.events.state("listening");
    this.#ready(true);
  };
  #onError = () => this.fail(this.#transportFault());
  #transportFault() {
    const status = this.#transport.status();
    return new VoiceFault(status === 401 || status === 403 ? E.VOICE_AUTH : status === 429 ? E.VOICE_QUOTA :
      status !== undefined && status >= 500 ? E.VOICE_SERVER : E.VOICE_NETWORK);
  }
  #onClose = (event: { code: number }) => {
    if (!this.#outcome) {
      if (event.code === 1000 && this.#phase === "finalizing") {
        const segments = [...this.#finals.values()].sort((a, b) => Number(a.segmentId) - Number(b.segmentId));
        this.#outcome = !segments.length ? { state: "failed", fault: new VoiceFault(E.VOICE_NO_SPEECH) } :
          this.#interim !== undefined ? { state: "failed", fault: protocol() } : { state: "finished", segments };
      } else this.#outcome = { state: "failed", fault: this.#transportFault() };
    }
    this.#complete(true);
  };
  #complete(closed: boolean) {
    this.#phase = "closed";
    clearTimeout(this.#timer); clearTimeout(this.#force);
    const { ws } = this.#transport;
    ws.removeEventListener("open", this.#onOpen);
    ws.removeEventListener("message", this.#onMessage);
    ws.removeEventListener("error", this.#onError);
    ws.removeEventListener("close", this.#onClose);
    this.#transport.dispose();
    this.#ready(false);
    this.#result(this.#outcome!);
    this.#closed(closed);
    this.#finals.clear();
  }
  #onMessage = (event: MessageEvent) => {
    if (this.#outcome) return;
    try {
      if (typeof event.data !== "string" || Buffer.byteLength(event.data) > C.maxMessageBytes) throw protocol();
      const frame = record(JSON.parse(event.data));
      if (["Metadata", "UtteranceEnd", "SpeechStarted"].includes(frame.type as string)) return;
      if (frame.type !== "Results" || typeof frame.is_final !== "boolean") throw protocol();
      const segmentId = String(time(frame.start));
      const alternatives = record(frame.channel).alternatives;
      if (!Array.isArray(alternatives) || !alternatives.length) throw protocol();
      const a = record(alternatives[0]);
      if (typeof a.transcript !== "string" || a.transcript.length > C.maxText || !Array.isArray(a.words) || a.words.length > C.maxWords) throw protocol();
      const text = a.transcript.trim();
      if (!text) {
        const start = Number(segmentId);
        // An empty final can retract a tentative result without contributing text.
        if (frame.is_final && this.#interim && typeof frame.duration === "number" && frame.duration >= 0 &&
            this.#interim.end !== null && start <= this.#interim.start &&
            time((frame.start as number) + frame.duration) >= this.#interim.end) {
          this.#interim = undefined;
          this.events.transcript({ segmentId, text: "", words: [], languages: [], language: null }, true);
        }
        return;
      }
      const languages = Array.isArray(a.languages) ? [...new Set(a.languages.slice(0, 16).map(languageTag).filter((x): x is string => x !== null))] : [];
      const words = a.words.map(value => {
        const w = record(value);
        if (typeof w.word !== "string" || !w.word.trim() || w.word.length > 256) throw protocol();
        const startMs = time(w.start), endMs = time(w.end);
        if (endMs < startMs) throw protocol();
        return { text: w.word, startMs, endMs, language: languageTag(w.language) };
      });
      const language = words[0]?.language ?? null;
      const segment = { segmentId, text, languages, words, language: words.every(w => w.language === language) ? language : null };
      const prior = this.#finals.get(segmentId);
      if (prior) {
        if (frame.is_final && JSON.stringify(prior) !== JSON.stringify(segment)) throw protocol();
        return;
      }
      if (frame.is_final) {
        this.#text += text.length + 1; this.#words += words.length;
        if (this.#text > C.maxText || this.#words > C.maxWords || this.#finals.size >= C.maxSegments) throw protocol();
        this.#finals.set(segmentId, segment);
        if (this.#interim && this.#interim.start <= Number(segmentId)) this.#interim = undefined;
      } else if (!this.#interim || this.#interim.start <= Number(segmentId)) {
        this.#interim = { start: Number(segmentId), end: typeof frame.duration === "number" && frame.duration >= 0 ? time((frame.start as number) + frame.duration) : null };
      }
      this.events.transcript(segment, frame.is_final);
    } catch { this.fail(protocol()); }
  };
}

export type UtteranceResult = { state: "finished"; segments: SpokenSegment[] } | { state: "empty" } |
  { state: "cancelled" } | { state: "failed"; fault: VoiceFault };
type WarmLimits = {
  connectMs: number; drainMs: number; closeMs: number; keepAliveMs: number;
  idleSleepMs: number; maxUtteranceMs: number; maxSessionMs: number;
};
type WarmEvents = {
  transcript(id: string, segment: SpokenSegment, isFinal: boolean): void;
  sessionState(state: "warm" | "streaming" | "sleeping" | "disconnected", code: VoiceCode | null): void;
};
type UtteranceRecord = {
  id: string;
  state: "active" | "finalizing" | "cancelled" | "settled";
  finals: Map<string, SpokenSegment>;
  textLen: number;
  wordCount: number;
  bytes: number;
  started: number;
  seq: number;
  drainTimer?: ReturnType<typeof setTimeout>;
  result: Promise<UtteranceResult>;
  resolve(result: UtteranceResult): void;
};

/** One socket for a paper visit. PCM is admitted only for the current utterance.
 * Finalize boundaries are processed in send order, including cancelled takes. */
export class WarmDeepgramStream {
  readonly ready: Promise<boolean>;
  readonly closed: Promise<boolean>;
  #ready!: (ok: boolean) => void;
  #closed!: (ok: boolean) => void;
  readonly #transport: Transport;
  readonly #limits: WarmLimits;
  #phase: "connecting" | "idle_warm" | "streaming" | "closing" | "closed" = "connecting";
  #active?: UtteranceRecord;
  #finalizing: UtteranceRecord[] = [];
  #fault?: VoiceFault;
  #closeFault?: VoiceFault;
  #opened = false;
  #connectTimer?: ReturnType<typeof setTimeout>;
  #sessionTimer?: ReturnType<typeof setTimeout>;
  #keepAliveTimer?: ReturnType<typeof setInterval>;
  #idleTimer?: ReturnType<typeof setTimeout>;
  #utteranceTimer?: ReturnType<typeof setTimeout>;
  #closeTimer?: ReturnType<typeof setTimeout>;
  #force?: ReturnType<typeof setTimeout>;

  constructor(profile: DeepgramProfile, credential: string, private readonly events: WarmEvents,
    open: OpenSpeechSocket = openSpeechSocket, limits: Partial<WarmLimits> = C) {
    if (!/^[\x21-\x7e]{1,4096}$/.test(credential)) throw new VoiceFault(E.VOICE_AUTH);
    const url = listenUrl(profile);
    try { this.#transport = open(url, { Authorization: `Token ${credential}` }); }
    catch { throw new VoiceFault(E.VOICE_NETWORK); }
    this.#limits = { ...C, ...limits };
    this.ready = new Promise(resolve => { this.#ready = resolve; });
    this.closed = new Promise(resolve => { this.#closed = resolve; });
    const { ws } = this.#transport;
    ws.addEventListener("open", this.#onOpen);
    ws.addEventListener("message", this.#onMessage);
    ws.addEventListener("error", this.#onError);
    ws.addEventListener("close", this.#onClose);
    this.#connectTimer = setTimeout(() => this.#fail(new VoiceFault(E.VOICE_TIMEOUT)), this.#limits.connectMs);
  }

  get active() { return this.#phase === "streaming"; }
  get fault() { return this.#closeFault ?? this.#fault; }

  startUtterance(id: string): Promise<UtteranceResult> {
    if (this.#phase !== "idle_warm" || this.#finalizing.some(u => u.id === id)) throw new VoiceFault(E.ANSWER_STALE);
    return this.#start(id);
  }

  resultFor(id: string): Promise<UtteranceResult> {
    const u = this.#active?.id === id ? this.#active : this.#finalizing.find(u => u.id === id);
    if (!u) throw new VoiceFault(E.ANSWER_STALE);
    return u.result;
  }

  #start(id: string): Promise<UtteranceResult> {
    this.#clearIdle();
    let resolve!: UtteranceRecord["resolve"];
    const result = new Promise<UtteranceResult>(r => { resolve = r; });
    this.#active = { id, state: "active", finals: new Map(), textLen: 0, wordCount: 0, bytes: 0,
      started: performance.now(), seq: 0, result, resolve };
    this.#phase = "streaming";
    this.#utteranceTimer = setTimeout(() => {
      const u = this.#active;
      if (u) {
        try { this.cutUtterance(u.id, u.seq ? u.seq - 1 : null, "commit"); }
        catch (error) { this.#fail(error instanceof VoiceFault ? error : protocol()); }
      }
    }, this.#limits.maxUtteranceMs);
    this.events.sessionState("streaming", null);
    return result;
  }

  push(id: string, seq: number, pcm: ArrayBuffer): void {
    const u = this.#active;
    if (!this.active || !u || u.id !== id) throw new VoiceFault(E.ANSWER_STALE);
    if (!(pcm instanceof ArrayBuffer) || !pcm.byteLength || pcm.byteLength % 2 || pcm.byteLength > C.maxChunkBytes || seq !== u.seq) {
      const fault = new VoiceFault(E.VOICE_PCM); this.#fail(fault); throw fault;
    }
    if (u.bytes + pcm.byteLength > this.#limits.maxUtteranceMs * bytesPerMs ||
        u.bytes + pcm.byteLength > (performance.now() - u.started + C.backlogMs) * bytesPerMs ||
        this.#transport.ws.bufferedAmount + pcm.byteLength > C.backlogMs * bytesPerMs) {
      const fault = new VoiceFault(E.VOICE_BACKPRESSURE); this.#fail(fault); throw fault;
    }
    try { this.#transport.ws.send(pcm); }
    catch { const fault = new VoiceFault(E.VOICE_NETWORK); this.#fail(fault); throw fault; }
    u.seq++; u.bytes += pcm.byteLength;
  }

  cutUtterance(id: string, lastSeq: number | null, mode: "commit" | "cancel", nextId?: string): Promise<UtteranceResult> {
    const u = this.#active;
    if (!this.active || !u || u.id !== id || nextId === id ||
        nextId !== undefined && this.#finalizing.some(pending => pending.id === nextId)) throw new VoiceFault(E.ANSWER_STALE);
    if (mode === "commit" && lastSeq !== (u.seq ? u.seq - 1 : null)) {
      const fault = new VoiceFault(E.VOICE_PCM); this.#fail(fault); throw fault;
    }
    clearTimeout(this.#utteranceTimer);
    this.#active = undefined;
    if (mode === "cancel") {
      u.state = "cancelled";
      u.finals.clear();
      u.resolve({ state: "cancelled" });
    }
    if (!u.bytes) {
      if (mode === "commit") this.#settle(u, { state: "empty" });
    } else {
      if (this.#finalizing.length >= C.maxSegments) {
        const fault = new VoiceFault(E.VOICE_BACKPRESSURE);
        this.#settle(u, { state: "failed", fault }); this.#fail(fault); throw fault;
      }
      if (mode === "commit") u.state = "finalizing";
      // Even cancelled audio needs a boundary. Keep its discard record until
      // the marker arrives so none of its delayed results enter another unit.
      this.#finalizing.push(u);
      try { this.#transport.ws.send('{"type":"Finalize"}'); }
      catch { const fault = new VoiceFault(E.VOICE_NETWORK); this.#fail(fault); throw fault; }
      u.drainTimer = setTimeout(() => {
        if (!this.#finalizing.includes(u)) return;
        if (this.#finalizing[0] === u) {
          this.#finalizing.shift();
          this.#settle(u, this.#collected(u));
        }
        // A missing marker makes subsequent frames ambiguous. Preserve the
        // confirmed finals, but never attribute late audio to the next unit.
        this.#fail(new VoiceFault(E.VOICE_TIMEOUT));
      }, this.#limits.drainMs);
    }
    if (nextId !== undefined) this.#start(nextId);
    else this.#idle();
    return u.result;
  }

  #collected(u: UtteranceRecord): UtteranceResult {
    if (u.state === "cancelled") return { state: "cancelled" };
    const segments = [...u.finals.values()].sort((a, b) => Number(a.segmentId) - Number(b.segmentId));
    return segments.length ? { state: "finished", segments } : { state: "empty" };
  }

  #settle(u: UtteranceRecord, result: UtteranceResult) {
    clearTimeout(u.drainTimer);
    if (u.state !== "cancelled" && u.state !== "settled") u.resolve(result);
    u.state = "settled";
    u.finals.clear();
  }

  #clearIdle() { clearInterval(this.#keepAliveTimer); clearTimeout(this.#idleTimer); }

  #idle() {
    this.#phase = "idle_warm";
    this.#clearIdle();
    this.#keepAliveTimer = setInterval(() => {
      try { this.#transport.ws.send('{"type":"KeepAlive"}'); }
      catch { this.#fail(new VoiceFault(E.VOICE_NETWORK)); }
    }, this.#limits.keepAliveMs);
    this.#idleTimer = setTimeout(() => this.close("idle"), this.#limits.idleSleepMs);
    this.events.sessionState("warm", null);
  }

  #onOpen = () => {
    if (this.#phase !== "connecting") return;
    this.#opened = true;
    clearTimeout(this.#connectTimer);
    this.#sessionTimer = setTimeout(() => this.close("session_limit"), this.#limits.maxSessionMs);
    this.#idle();
    this.#ready(true);
  };

  #transportFault() {
    const status = this.#transport.status();
    return new VoiceFault(status === 401 || status === 403 ? E.VOICE_AUTH : status === 429 ? E.VOICE_QUOTA :
      status !== undefined && status >= 500 ? E.VOICE_SERVER : E.VOICE_NETWORK);
  }

  #onError = () => {
    // Closing a pending upgrade deliberately can emit an error instead of
    // a close event. Keep release verification armed without inventing a fault.
    if (this.#phase === "closing" && !this.#opened) return;
    this.#fail(this.#transportFault());
  };
  #onClose = (event: { code: number }) => {
    if (this.#phase !== "closing" || this.#opened && event.code !== 1000) this.#fault ??= this.#transportFault();
    this.#complete(true);
  };

  close(reason?: "idle" | "leave" | "session_limit" | "mic_denied" | "device_lost" | "error"): void {
    if (this.#phase === "closed" || this.#phase === "closing") return;
    const code = reason === "mic_denied" ? E.VOICE_PERMISSION :
      reason === "device_lost" ? E.VOICE_DEVICE : reason === "error" ? E.VOICE_PCM : null;
    if (code) this.#closeFault = new VoiceFault(code);
    this.#beginClose();
    if (this.#active) {
      this.#settle(this.#active, this.#closeFault ? { state: "failed", fault: this.#closeFault } : { state: "cancelled" });
      this.#active = undefined;
    }
    if (this.#opened && this.#transport.ws.readyState === 1) {
      try { this.#transport.ws.send('{"type":"CloseStream"}'); }
      catch { this.#fail(new VoiceFault(E.VOICE_NETWORK)); return; }
      this.#closeTimer = setTimeout(() => this.#release(), this.#limits.drainMs);
    } else this.#release();
  }

  #beginClose() {
    this.#phase = "closing";
    clearTimeout(this.#connectTimer); clearTimeout(this.#sessionTimer); clearTimeout(this.#utteranceTimer);
    this.#clearIdle();
    this.#ready(false);
  }

  #fail(fault: VoiceFault) {
    if (this.#phase === "closed") return;
    this.#fault ??= fault;
    this.#beginClose();
    if (this.#active) this.#settle(this.#active, { state: "failed", fault });
    this.#active = undefined;
    for (const u of this.#finalizing.splice(0)) this.#settle(u, { state: "failed", fault });
    this.#release();
  }

  #release() {
    clearTimeout(this.#closeTimer);
    if (this.#phase === "closed" || this.#force !== undefined) return;
    const { ws } = this.#transport;
    if (ws.readyState === 3) { this.#complete(true); return; }
    try { if (ws.readyState < 2) ws.close(); } catch { /* force release below */ }
    if (!this.#opened) this.#transport.terminate();
    if ((this.#phase as string) === "closed") return;
    this.#force = setTimeout(() => {
      this.#transport.terminate();
      if ((this.#phase as string) !== "closed") this.#force = setTimeout(() => {
        this.#complete(ws.readyState === 3 || !this.#opened && this.#transport.released?.() === true);
      }, this.#limits.closeMs);
    }, this.#limits.closeMs);
  }

  #complete(released: boolean) {
    if (this.#phase === "closed") return;
    this.#beginClose();
    this.#phase = "closed";
    clearTimeout(this.#closeTimer); clearTimeout(this.#force);
    const fault = this.#fault ?? this.#closeFault ?? new VoiceFault(E.VOICE_NETWORK);
    if (this.#active) this.#settle(this.#active, { state: "failed", fault });
    this.#active = undefined;
    // Only the FIFO head has safely attributable finals if CloseStream ends
    // the connection before all explicit markers arrive.
    const head = this.#finalizing.shift();
    if (head) this.#settle(head, this.#fault ? { state: "failed", fault } : this.#collected(head));
    for (const u of this.#finalizing.splice(0)) this.#settle(u, { state: "failed", fault });
    const { ws } = this.#transport;
    ws.removeEventListener("open", this.#onOpen);
    ws.removeEventListener("message", this.#onMessage);
    ws.removeEventListener("error", this.#onError);
    ws.removeEventListener("close", this.#onClose);
    this.#transport.dispose();
    if (!released) this.#fault ??= new VoiceFault(E.VOICE_TIMEOUT);
    this.#closed(released);
    this.events.sessionState(this.fault ? "disconnected" : "sleeping", this.fault?.code ?? null);
  }

  #onMessage = (event: MessageEvent) => {
    if (this.#phase === "closed" || this.#fault) return;
    try {
      if (typeof event.data !== "string" || Buffer.byteLength(event.data) > C.maxMessageBytes) throw protocol();
      const frame = record(JSON.parse(event.data));
      if (["Metadata", "UtteranceEnd", "SpeechStarted"].includes(frame.type as string)) return;
      if (frame.type !== "Results" || typeof frame.is_final !== "boolean" ||
          frame.from_finalize !== undefined && typeof frame.from_finalize !== "boolean") throw protocol();
      if (frame.from_finalize === true && (!this.#finalizing.length || !frame.is_final)) throw protocol();
      const sessionTime = (v: unknown) => {
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > this.#limits.maxSessionMs / 1000 + 1) throw protocol();
        return Math.round(v * 1000);
      };
      const segmentId = String(sessionTime(frame.start));
      const alternatives = record(frame.channel).alternatives;
      if (!Array.isArray(alternatives) || !alternatives.length) throw protocol();
      const a = record(alternatives[0]);
      if (typeof a.transcript !== "string" || a.transcript.length > C.maxText || !Array.isArray(a.words) || a.words.length > C.maxWords) throw protocol();
      const text = a.transcript.trim();
      const u = this.#finalizing[0] ?? this.#active;
      if (u && u.state !== "cancelled" && text) {
        const languages = Array.isArray(a.languages) ? [...new Set(a.languages.slice(0, 16).map(languageTag).filter((x): x is string => x !== null))] : [];
        const words = a.words.map(value => {
          const w = record(value);
          if (typeof w.word !== "string" || !w.word.trim() || w.word.length > 256) throw protocol();
          const startMs = sessionTime(w.start), endMs = sessionTime(w.end);
          if (endMs < startMs) throw protocol();
          return { text: w.word, startMs, endMs, language: languageTag(w.language) };
        });
        const language = words[0]?.language ?? null;
        const segment = { segmentId, text, languages, words, language: words.every(w => w.language === language) ? language : null };
        const prior = u.finals.get(segmentId);
        if (prior) {
          if (frame.is_final && JSON.stringify(prior) !== JSON.stringify(segment)) throw protocol();
        } else if (frame.is_final) {
          u.textLen += text.length + 1; u.wordCount += words.length;
          if (u.textLen > C.maxText || u.wordCount > C.maxWords || u.finals.size >= C.maxSegments) throw protocol();
          u.finals.set(segmentId, segment);
          this.events.transcript(u.id, segment, true);
        } else if (u.state === "active") this.events.transcript(u.id, segment, false);
      } else if (u?.state === "active" && frame.is_final && !text) {
        this.events.transcript(u.id, { segmentId, text: "", words: [], languages: [], language: null }, true);
      }
      if (frame.from_finalize === true) {
        const head = this.#finalizing.shift()!;
        this.#settle(head, this.#collected(head));
      }
    } catch { this.#fail(protocol()); }
  };
}
