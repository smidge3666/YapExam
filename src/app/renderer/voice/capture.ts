import type { HarnessApi } from "@shared/ipc.js";
import type { AnswerAddress, CaptureAddress, DraftAddress, VoiceEvent, VoiceState, VoiceStop, VoiceTranscript } from "@shared/voice.js";
import workletUrl from "./pcm-worklet.ts?worker&url";

export const sameAnswer = (a: AnswerAddress, b: AnswerAddress) => a.subjectId === b.subjectId &&
  a.sessionId === b.sessionId && a.runId === b.runId && a.unitId === b.unitId;

/** Only one take can own local tracks/permission at a time. All session exits use this latch. */
type CaptureOwner = { address: Pick<AnswerAddress, "subjectId" | "sessionId">; cancel(reason: "leave"): Promise<void> | undefined };
let activeCapture: CaptureOwner | undefined;
export function registerSessionCapture(owner: CaptureOwner): (() => void) | undefined {
  if (activeCapture) return;
  activeCapture = owner;
  return () => { if (activeCapture === owner) activeCapture = undefined; };
}
export function stopSessionCapture(session: Pick<AnswerAddress, "subjectId" | "sessionId">) {
  if (activeCapture?.address.subjectId === session.subjectId && activeCapture.address.sessionId === session.sessionId) {
    return activeCapture.cancel("leave");
  }
}

export type Fault = "mic_denied" | "device_lost" | "error";
export type Microphone = { start(): Promise<boolean>; stop(flush: boolean): Promise<void>; };
type MicFactory = (pcm: (frame: ArrayBuffer) => void, fault: (reason: Fault) => void) => Microphone;
type MicEnvironment = {
  media(): Promise<MediaStream>;
  context(): AudioContext;
  node(context: AudioContext): AudioWorkletNode;
};
const browser: MicEnvironment = {
  media: () => navigator.mediaDevices.getUserMedia({ audio: true, video: false }),
  context: () => new AudioContext(),
  node: ctx => new AudioWorkletNode(ctx, "answer-pcm", { outputChannelCount: [1] }),
};
export function openMicrophone(pcm: (frame: ArrayBuffer) => void, fault: (reason: Fault) => void, env = browser): Microphone {
  let stopped = false, cleaned = false;
  let tracks: MediaStreamTrack[] = [];
  let ctx: AudioContext | undefined, node: AudioWorkletNode | undefined, source: MediaStreamAudioSourceNode | undefined;
  let flushed: ((ok: boolean) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lost = () => { if (!stopped) fault("device_lost"); };
  const stopTracks = () => {
    for (const track of tracks.splice(0)) { track.removeEventListener("ended", lost); track.stop(); }
  };
  const disconnect = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timer);
    source?.disconnect();
    node?.disconnect();
    if (node) { node.onprocessorerror = null; node.port.onmessage = null; node.port.close(); }
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
  };
  return {
    async start() {
      let stream: MediaStream;
      try { stream = await env.media(); }
      catch (error) {
        if (!stopped) fault(["NotAllowedError", "SecurityError"].includes((error as Error)?.name) ? "mic_denied" : "device_lost");
        return false;
      }
      tracks = stream.getTracks();
      if (stopped) { stopTracks(); return false; } // Chromium may resolve a permission prompt after release.
      if (!tracks.length || tracks.some(track => track.kind !== "audio" || track.readyState !== "live")) {
        stopTracks(); fault("device_lost"); return false;
      }
      for (const track of tracks) track.addEventListener("ended", lost);
      try {
        ctx = env.context();
        await ctx.audioWorklet.addModule(workletUrl);
        if (stopped) return false;
        node = env.node(ctx);
        node.port.onmessage = ({ data }) => {
          if (data === "flushed") flushed?.(true);
          else if (data instanceof ArrayBuffer && (!stopped || flushed)) pcm(data);
        };
        node.onprocessorerror = () => { if (flushed) flushed(false); else if (!stopped) fault("error"); };
        source = ctx.createMediaStreamSource(stream);
        source.connect(node).connect(ctx.destination);
        await ctx.resume();
        return !stopped;
      } catch {
        if (!stopped) fault("error");
        return false;
      }
    },
    async stop(flush) {
      const first = !stopped;
      stopped = true;
      stopTracks(); // Synchronous, including during flush, blur and session navigation.
      if (!flush || !first || !node) { flushed?.(false); disconnect(); return; }
      try {
        const ok = await new Promise<boolean>(resolve => {
          flushed = resolve;
          timer = setTimeout(() => resolve(false), 500);
          node!.port.postMessage("flush");
        });
        if (!ok) throw new Error("Microphone flush cancelled or timed out");
      } finally { flushed = undefined; disconnect(); }
    },
  };
}

/** Keep the audio graph running, but only pass full frames while a take is active. */
export type WarmMicrophone = { start(): Promise<boolean>; setStreaming(streaming: boolean): void; close(): Promise<void> };
export function openWarmMicrophone(pcm: (frame: ArrayBuffer) => void, fault: (reason: Fault) => void, env = browser): WarmMicrophone {
  let streaming = false, closed = false;
  const mic = openMicrophone(frame => { if (streaming && !closed) pcm(frame); }, reason => {
    void close();
    fault(reason);
  }, env);
  const close = () => {
    streaming = false;
    closed = true;
    return mic.stop(false); // Synchronously stops tracks, including permission races.
  };
  return {
    start: () => closed ? Promise.resolve(false) : mic.start(),
    setStreaming: value => { streaming = value && !closed; },
    close,
  };
}

export class CaptureEvidence {
  #seq = 0;
  #draftId?: string;
  #finals = new Map<string, string>();
  #interim = "";
  #interimStart = -1;
  constructor(readonly address: CaptureAddress) {}
  accept(event: VoiceEvent): boolean {
    if (!sameAnswer(this.address, event) || this.address.captureId !== event.captureId ||
        event.eventSeq <= this.#seq || this.#draftId && this.#draftId !== event.draftId) return false;
    this.#seq = event.eventSeq;
    this.#draftId = event.draftId;
    return true;
  }
  transcript(event: VoiceTranscript): boolean {
    if (!this.accept(event)) return false;
    const start = Number(event.segmentId);
    if (event.isFinal) {
      if (event.text) this.#finals.set(event.segmentId, event.text);
      if (!event.text || start >= this.#interimStart) this.#interim = "";
    } else { this.#interim = event.text; this.#interimStart = start; }
    return true;
  }
  get final() { return [...this.#finals].sort(([a], [b]) => Number(a) - Number(b)).map(([, text]) => text).join(" "); }
  get interim() { return this.#interim; }
}

/** A short rolling envelope of the existing 16-bit PCM stream, never raw audio. */
export const WAVEFORM_BARS = 36;
export function appendWaveform(previous: readonly number[], frame: ArrayBuffer): number[] {
  const samples = Math.floor(frame.byteLength / 2);
  const data = new DataView(frame);
  const levels: number[] = [];
  // 20 ms windows at the existing 16 kHz wire sample rate.
  for (let start = 0; start < samples; start += 320) {
    const end = Math.min(start + 320, samples);
    let energy = 0;
    for (let i = start; i < end; i++) {
      const sample = data.getInt16(i * 2, true) / 32768;
      energy += sample * sample;
    }
    levels.push(Math.min(1, Math.sqrt(energy / (end - start)) * 3));
  }
  return [...previous, ...levels].slice(-WAVEFORM_BARS);
}

export type CaptureView = { phase: "idle" | "connecting" | "recording" | "finishing"; captureId?: string; final: string; interim: string; waveform?: readonly number[] };
export type CaptureOutcome = "delivered" | "cancelled" | "failed" | "idle";
const DEFAULT_VIEW: CaptureView = { phase: "idle", final: "", interim: "" };
type Attempt = {
  address: CaptureAddress; evidence: CaptureEvidence; phase: Exclude<CaptureView["phase"], "idle">;
  intent: "hold" | "finish" | "cancel"; mic?: Microphone; queue: Promise<void>; seq: number; pending: number;
  auto: boolean; terminal: boolean; ack?: string; finish?: Promise<void>; cancel?: Promise<void>; waveform: readonly number[];
  settled: Promise<CaptureOutcome>; resolve: (outcome: CaptureOutcome) => void;
};

/** The hold owns a capture identity from pointer-down, before a socket can open. */
export class VoiceCapture {
  #active?: Attempt;
  #subscriptions: (() => void)[] = [];
  #disposed = false;
  constructor(readonly address: AnswerAddress, private readonly harness: Pick<HarnessApi,
    "voice:start" | "voice:chunk" | "voice:stop" | "onVoiceTranscript" | "onVoiceState">,
    private readonly update: (view: CaptureView) => void,
    private readonly take: (draft: DraftAddress, text: string) => void,
    private readonly microphone: MicFactory = openMicrophone,
  ) {
    this.#subscriptions.push(harness.onVoiceTranscript(event => {
      const a = this.#active;
      if (a && a.intent !== "cancel" && a.evidence.transcript(event)) this.#publish(a);
    }), harness.onVoiceState(event => this.#state(event)));
  }
  #publish(a: Attempt) {
    if (!this.#disposed && this.#active === a) this.update({ phase: a.phase, captureId: a.address.captureId,
      final: a.evidence.final, interim: a.evidence.interim, waveform: a.waveform });
  }
  whenSettled(): Promise<CaptureOutcome> { return this.#active?.settled ?? Promise.resolve("idle"); }
  #settle(a: Attempt, outcome: CaptureOutcome) {
    if (this.#active !== a) return;
    this.#active = undefined;
    if (activeCapture === this) activeCapture = undefined;
    void a.mic?.stop(false);
    if (!this.#disposed) this.update({ ...DEFAULT_VIEW, captureId: a.address.captureId });
    a.resolve(outcome);
  }
  start(): boolean {
    if (this.#disposed || activeCapture) return false;
    const address = { ...this.address, captureId: crypto.randomUUID() };
    let resolve!: Attempt["resolve"];
    const settled = new Promise<CaptureOutcome>(done => { resolve = done; });
    const a: Attempt = { address, evidence: new CaptureEvidence(address), phase: "connecting", intent: "hold",
      queue: Promise.resolve(), seq: 0, pending: 0, auto: false, terminal: false, waveform: Array<number>(WAVEFORM_BARS).fill(0), settled, resolve };
    activeCapture = this;
    this.#active = a;
    this.#publish(a);
    void this.#open(a);
    return true;
  }
  async #open(a: Attempt) {
    try {
      const result = await this.harness["voice:start"](a.address);
      if (this.#active !== a || a.intent !== "hold") return;
      if (!result.ok) { this.#settle(a, "failed"); return; }
      a.mic = this.microphone(frame => this.#pcm(a, frame), reason => { if (this.#active === a) void this.cancel(reason); });
      const started = await a.mic.start();
      if (this.#active !== a || a.intent !== "hold") return;
      if (!started) { void this.cancel("error"); return; }
      a.phase = "recording";
      this.#publish(a);
    } catch { if (this.#active === a && a.intent === "hold") void this.cancel("error"); }
  }
  #pcm(a: Attempt, pcm: ArrayBuffer) {
    if (this.#active !== a || a.intent === "cancel" || a.auto) return;
    if (a.pending >= 10) { void this.cancel("error"); return; }
    if (a.phase === "recording" && a.intent === "hold") {
      a.waveform = appendWaveform(a.waveform, pcm);
      this.#publish(a);
    }
    const seq = a.seq++;
    a.pending++;
    a.queue = a.queue.then(async () => {
      if (this.#active !== a || a.intent === "cancel" || a.auto) return;
      const result = await this.harness["voice:chunk"]({ ...a.address, seq, pcm });
      if (!result.ok || result.value.ackSeq !== seq) throw new Error("PCM not acknowledged");
    }).catch(() => {
      if (this.#active === a && !a.auto && a.intent !== "cancel") void this.cancel("error");
    }).finally(() => { a.pending--; });
  }
  release() {
    const a = this.#active;
    if (!a || a.intent !== "hold") return;
    if (a.phase !== "recording") return this.cancel("release");
    return this.#finish(a, false);
  }
  #finish(a: Attempt, auto: boolean) {
    a.intent = "finish";
    a.phase = "finishing";
    a.auto = auto;
    this.#publish(a);
    return a.finish = (async () => {
      try {
        await a.mic?.stop(!auto);
        await a.queue;
        if (this.#active !== a || a.intent !== "finish") return;
        const result = await this.harness["voice:stop"]({ ...a.address, mode: "finish", reason: "release", lastSeq: a.seq ? a.seq - 1 : null });
        if (this.#active !== a || a.intent !== "finish") return;
        if (!result.ok || result.value.state !== "finished") { this.#settle(a, "failed"); return; }
        a.ack = result.value.draftId;
        this.#deliver(a);
      } catch { if (this.#active === a && a.intent === "finish") void this.cancel("error"); }
    })();
  }
  #state(event: VoiceState) {
    const a = this.#active;
    if (!a || !a.evidence.accept(event)) return;
    if (a.intent === "cancel") return;
    if (event.state === "failed" || event.state === "cancelled") this.#settle(a, event.state);
    if (event.state === "finalizing" && a.intent === "hold") void this.#finish(a, true);
    if (event.state === "finished") { a.terminal = true; this.#deliver(a); }
  }
  #deliver(a: Attempt) {
    if (a.intent !== "finish" || !a.ack || !a.terminal) return;
    const draftId = a.ack;
    const text = a.evidence.final;
    // Resolve only after handing the final transcript to its original answer.
    if (!this.#disposed && text) {
      try { this.take({ ...this.address, draftId }, text); }
      finally { this.#settle(a, "delivered"); }
    } else this.#settle(a, "failed");
  }
  cancel(reason: VoiceStop["reason"] = "release"): Promise<void> | undefined {
    const a = this.#active;
    if (!a) return;
    if (a.cancel) return a.cancel;
    a.intent = "cancel";
    a.phase = "finishing";
    void a.mic?.stop(false);
    this.#publish(a);
    const outcome = reason === "error" || reason === "device_lost" || reason === "mic_denied" ? "failed" : "cancelled";
    return a.cancel = this.harness["voice:stop"]({ ...a.address, mode: "cancel", reason, lastSeq: null })
      .then(result => this.#settle(a, result.ok ? outcome : "failed"), () => this.#settle(a, "failed"));
  }
  dispose() {
    this.#disposed = true;
    void this.cancel("leave");
    for (const off of this.#subscriptions.splice(0)) off();
  }
}
