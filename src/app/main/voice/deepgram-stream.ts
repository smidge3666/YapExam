import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { E } from "@shared/errors.js";
import type { DeepgramProfile } from "@shared/types.js";
import type { SpokenSegment } from "@shared/voice.js";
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
