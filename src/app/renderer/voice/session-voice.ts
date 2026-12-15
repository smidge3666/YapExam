import type { HarnessApi } from "@shared/ipc.js";
import type {
  AnswerAddress, AnswerRun, VoiceHoldCut, VoicePipelineEvent, VoiceSessionAddress, VoiceSessionClose,
  VoiceSessionEvent, VoiceUtteranceTranscript,
} from "@shared/voice.js";
import { appendWaveform, openWarmMicrophone, registerSessionCapture, WAVEFORM_BARS } from "./capture.js";
import type { Fault, WarmMicrophone } from "./capture.js";

type Api = Pick<HarnessApi, "voice:sessionOpen" | "voice:holdStart" | "voice:holdChunk" | "voice:holdCut" |
  "voice:sessionClose" | "onVoiceSessionState" | "onVoiceUtteranceTranscript" | "onVoicePipeline">;
type MicFactory = (pcm: (frame: ArrayBuffer) => void, fault: (reason: Fault) => void) => WarmMicrophone;
type CloseReason = VoiceSessionClose["reason"];
type CutReason = VoiceHoldCut["reason"];
type Mode = "hold" | "toggle";
export type VoicePipelineStatus = VoicePipelineEvent;
export type ActiveVoice = {
  unitId: string; utteranceId: string; mode: Mode; fresh: boolean;
  final: string; interim: string; waveform: readonly number[];
};
export type SessionVoiceSnapshot = {
  sessionState: "cold" | VoiceSessionEvent["state"];
  active: ActiveVoice | null;
  pipelines: ReadonlyMap<string, VoicePipelineStatus>;
};
export type SessionVoiceCallbacks = {
  onUnitSaved?(unitId: string, revision: number, finalText: string, draftRevision: number | undefined): void;
  onPipeline?(event: VoicePipelineEvent): void;
};
const INITIAL: SessionVoiceSnapshot = { sessionState: "cold", active: null, pipelines: new Map() };
const sameRun = (a: AnswerRun, b: AnswerRun) =>
  a.subjectId === b.subjectId && a.sessionId === b.sessionId && a.runId === b.runId;
type Take = {
  view: ActiveVoice; seq: number; eventSeq: number; finals: Map<string, string>; interimStart: number; started: boolean; autoEnded: boolean;
};
type WarmSession = {
  address: VoiceSessionAddress; release: () => void; mic?: WarmMicrophone;
  tail: Promise<void>; closed: boolean; openSent: boolean; opened: boolean;
  opening?: ReturnType<Api["voice:sessionOpen"]>;
  close?: Promise<void>; pending: number; controls: number; eventSeq: number;
};
type PendingStart = { attachment: object; idleState: SessionVoiceSnapshot["sessionState"] };

/** One capture owner per paper visit; unit selection changes the utterance, not the microphone. */
export class SessionVoiceController {
  #snapshot = INITIAL;
  #listeners = new Set<() => void>();
  #subscriptions: (() => void)[] = [];
  #attachment?: object;
  #pipelineSeq = new Map<string, number>();
  #session?: WarmSession;
  #active?: Take;
  #pendingStart?: PendingStart;
  constructor(readonly run: AnswerRun, private readonly api: Api, private readonly callbacks: SessionVoiceCallbacks = {},
    private readonly microphone: MicFactory = openWarmMicrophone) {}
  /** Attach only after React commits. Cleanup is reversible for StrictMode effect replay. */
  attach(): () => void {
    if (this.#attachment) throw new Error("Voice controller already attached");
    const attachment = {};
    this.#attachment = attachment;
    const current = () => this.#attachment === attachment;
    this.#subscriptions = [
      this.api.onVoiceSessionState(event => { if (current()) this.#state(event); }),
      this.api.onVoiceUtteranceTranscript(event => { if (current()) this.#transcript(event); }),
      this.api.onVoicePipeline(event => { if (current()) this.#pipeline(event); }),
    ];
    return () => { if (current()) this.dispose(); };
  }
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  };
  getSnapshot = () => this.#snapshot;
  getServerSnapshot = () => INITIAL;
  get isStreaming() { return !!this.#active; }
  #publish(update: Partial<SessionVoiceSnapshot>) {
    this.#snapshot = { ...this.#snapshot, ...update };
    for (const listener of this.#listeners) listener();
  }
  #setActive(take?: Take) {
    this.#active = take;
    this.#publish({ active: take?.view ?? null });
  }
  #take(address: AnswerAddress, mode: Mode, fresh: boolean): Take {
    return { view: { unitId: address.unitId, utteranceId: crypto.randomUUID(), mode, fresh,
      final: "", interim: "", waveform: Array<number>(WAVEFORM_BARS).fill(0) },
      seq: 0, eventSeq: 0, finals: new Map(), interimStart: -1, started: false, autoEnded: false };
  }
  #enqueue(s: WarmSession, action: () => Promise<void>, control = false): Promise<void> {
    if (control) s.controls++;
    const work = s.tail.then(async () => { if (!s.closed) await action(); }).catch(() => {
      if (!s.closed) void this.#shutdown(s, "error");
    }).finally(() => { if (control) s.controls--; });
    s.tail = work;
    return work;
  }
  #newSession(): WarmSession | undefined {
    const release = registerSessionCapture({ address: this.run, cancel: () => this.close("leave") });
    if (!release) return;
    const s: WarmSession = { address: { ...this.run, sessionVoiceId: crypto.randomUUID() }, release,
      tail: Promise.resolve(), closed: false, openSent: false, opened: false, pending: 0, controls: 0, eventSeq: 0 };
    this.#session = s;
    this.#publish({ sessionState: "connecting" });
    void this.#enqueue(s, async () => {
      s.openSent = true;
      const result = await (s.opening = this.api["voice:sessionOpen"](s.address));
      if (!result.ok || result.value.sessionVoiceId !== s.address.sessionVoiceId ||
          result.value.sampleRateHz !== 16000 || result.value.channels !== 1) throw new Error("Voice open failed");
      s.opened = true;
      if (s.closed) return;
      s.mic = this.microphone(frame => this.#pcm(s, frame), reason => {
        if (!s.closed) void this.#shutdown(s, reason);
      });
      if (!await s.mic.start()) {
        if (!s.closed) throw new Error("Voice microphone failed");
        return;
      }
      if (!s.closed && !this.#active) this.#publish({ sessionState: "warm" });
    }, true);
    return s;
  }
  async startStreaming(address: AnswerAddress, mode: Mode, fresh = false): Promise<void> {
    if (!this.#attachment || !sameRun(this.run, address) || this.#active) return Promise.resolve();
    const take = this.#take(address, mode, fresh);
    const closing = this.#session?.closed ? this.#session : undefined;
    if (closing) {
      // Preserve a user's new hold while the old capture lease is draining. No
      // microphone or IPC may start until the close and its lease release settle.
      const pending: PendingStart = { attachment: this.#attachment, idleState: this.#snapshot.sessionState };
      this.#pendingStart = pending;
      this.#active = take;
      this.#publish({ active: take.view, sessionState: "connecting" });
      await closing.close;
      if (this.#pendingStart !== pending || this.#attachment !== pending.attachment || !this.#active) return;
      // Navigation can change the target during the wait, without cutting an
      // utterance which has never actually been admitted.
      this.#pendingStart = undefined;
      const next = this.#active;
      const s = this.#session ?? this.#newSession();
      if (!s || s.closed) {
        this.#active = undefined;
        this.#publish({ active: null, sessionState: pending.idleState });
        return;
      }
      return this.#startTake(s, next);
    }
    const s = this.#session ?? this.#newSession();
    if (!s || s.closed) return Promise.resolve();
    this.#setActive(take);
    return this.#startTake(s, take);
  }
  #startTake(s: WarmSession, take: Take): Promise<void> {
    // On a warm graph, start receiving frames immediately; the FIFO admits them only after holdStart.
    s.mic?.setStreaming(true);
    return this.#enqueue(s, async () => {
      const result = await this.api["voice:holdStart"]({ ...s.address, unitId: take.view.unitId,
        utteranceId: take.view.utteranceId, fresh: take.view.fresh });
      if (!result.ok) throw new Error("Voice start failed");
      take.started = true;
      if (!s.closed && this.#active) {
        s.mic?.setStreaming(true);
        this.#publish({ sessionState: "streaming" });
      }
    }, true);
  }
  #pcm(s: WarmSession, pcm: ArrayBuffer) {
    const take = this.#active;
    if (s.closed || this.#session !== s || !take) return;
    if (s.pending >= 10) { void this.#shutdown(s, "error"); return; }
    const seq = take.seq++;
    take.view = { ...take.view, waveform: appendWaveform(take.view.waveform, pcm) };
    this.#publish({ active: take.view });
    s.pending++;
    void this.#enqueue(s, async () => {
      if (take.autoEnded) return;
      const result = await this.api["voice:holdChunk"]({ ...s.address, utteranceId: take.view.utteranceId, seq, pcm });
      if (take.autoEnded) return;
      if (!result.ok || result.value.ackSeq !== seq) throw new Error("Voice chunk not acknowledged");
    }).finally(() => { s.pending--; });
  }
  switchUnit(address: AnswerAddress, nextFresh = false): Promise<void> {
    const s = this.#session, previous = this.#active;
    if (!previous || !sameRun(this.run, address) || previous.view.unitId === address.unitId) return Promise.resolve();
    const next = this.#take(address, previous.view.mode, nextFresh);
    if (this.#pendingStart) {
      this.#setActive(next);
      return Promise.resolve();
    }
    if (!s || s.closed) return Promise.resolve();
    const lastSeq = previous.seq ? previous.seq - 1 : null;
    // Swap routing synchronously. Already queued frames keep the old take ID.
    this.#setActive(next);
    return this.#enqueue(s, async () => {
      const result = await this.api["voice:holdCut"]({ ...s.address, utteranceId: previous.view.utteranceId,
        lastSeq, mode: "commit", reason: "switch", nextUnitId: next.view.unitId, nextUtteranceId: next.view.utteranceId, nextFresh });
      if (!result.ok || result.value.utteranceId !== previous.view.utteranceId) throw new Error("Voice cut failed");
      next.started = true;
    }, true);
  }
  stopStreaming(mode: "commit" | "cancel", reason: CutReason = "release"): Promise<void> {
    const s = this.#session, take = this.#active;
    if (reason === "leave" || reason === "mic_denied" || reason === "device_lost" || reason === "error") return this.close(reason);
    if (this.#cancelPendingStart()) return Promise.resolve();
    if (!s || s.closed || !take) return Promise.resolve();
    s.mic?.setStreaming(false);
    this.#setActive();
    this.#publish({ sessionState: s.opened ? "warm" : "connecting" });
    const lastSeq = take.seq ? take.seq - 1 : null;
    return this.#enqueue(s, async () => {
      const result = await this.api["voice:holdCut"]({ ...s.address, utteranceId: take.view.utteranceId, lastSeq, mode, reason });
      if (!result.ok || result.value.utteranceId !== take.view.utteranceId) throw new Error("Voice cut failed");
      if (!s.closed && !this.#active) this.#publish({ sessionState: "warm" });
    }, true);
  }
  #state(event: VoiceSessionEvent) {
    const s = this.#session;
    if (!s || s.closed || !sameRun(s.address, event) || s.address.sessionVoiceId !== event.sessionVoiceId ||
        event.eventSeq <= s.eventSeq) return;
    s.eventSeq = event.eventSeq;
    if (event.state === "sleeping" || event.state === "disconnected") {
      void this.#shutdown(s, event.state === "sleeping" ? "idle" : "error", false);
      return;
    }
    // Main may auto-cut a long hold. Ignore intermediate warm events from the ordered start/cut queue.
    if (event.state === "warm" && this.#active?.started && !s.controls) {
      this.#active.autoEnded = true;
      s.mic?.setStreaming(false);
      this.#setActive();
    }
    if (event.state === "streaming" && this.#active) this.#publish({ sessionState: "streaming" });
    else if (event.state === "warm" && !this.#active && s.opened) this.#publish({ sessionState: "warm" });
  }
  #transcript(event: VoiceUtteranceTranscript) {
    const s = this.#session, take = this.#active;
    if (!s || s.closed || !take || !sameRun(s.address, event) || s.address.sessionVoiceId !== event.sessionVoiceId ||
        take.view.unitId !== event.unitId || take.view.utteranceId !== event.utteranceId || event.eventSeq <= take.eventSeq) return;
    take.eventSeq = event.eventSeq;
    let { interim } = take.view;
    const start = Number(event.segmentId);
    if (event.isFinal) {
      if (event.text) take.finals.set(event.segmentId, event.text);
      if (!event.text || start >= take.interimStart) interim = "";
    } else { interim = event.text; take.interimStart = start; }
    take.view = { ...take.view, interim,
      final: [...take.finals].sort(([a], [b]) => Number(a) - Number(b)).map(([, text]) => text).join(" ") };
    this.#publish({ active: take.view });
  }
  #pipeline(event: VoicePipelineEvent) {
    if (!this.#attachment || !sameRun(this.run, event)) return;
    if (event.eventSeq <= (this.#pipelineSeq.get(event.unitId) ?? 0)) return;
    this.#pipelineSeq.set(event.unitId, event.eventSeq);
    if (event.state === "cancelled") this.clearPipeline(event.unitId);
    else {
      const pipelines = new Map(this.#snapshot.pipelines);
      pipelines.set(event.unitId, event);
      this.#publish({ pipelines });
    }
    this.callbacks.onPipeline?.(event);
    if (event.state === "saved" && event.revision !== undefined && event.finalText !== undefined) {
      this.callbacks.onUnitSaved?.(event.unitId, event.revision, event.finalText, event.draftRevision);
    }
  }
  /** Clear only the presentation. Main's revision-checked draftSave cancels stale jobs. */
  clearPipeline(unitId: string) {
    if (!this.#snapshot.pipelines.has(unitId)) return;
    const pipelines = new Map(this.#snapshot.pipelines);
    pipelines.delete(unitId);
    this.#publish({ pipelines });
  }
  #cancelPendingStart(): boolean {
    const pending = this.#pendingStart;
    if (!pending) return false;
    this.#pendingStart = undefined;
    this.#active = undefined;
    this.#publish({ active: null, sessionState: pending.idleState });
    return true;
  }
  #shutdown(s: WarmSession, reason: CloseReason, notify = true): Promise<void> {
    if (s.close) return s.close;
    s.closed = true;
    void s.mic?.close();
    const wasCurrent = this.#session === s;
    if (!notify || !s.openSent) {
      s.release();
      if (this.#session === s) this.#session = undefined;
      s.close = Promise.resolve();
    } else {
      // Close immediately rather than waiting for a hung PCM acknowledgement or media prompt.
      const closeRemote = async () => {
        try { await this.api["voice:sessionClose"]({ ...s.address, reason }); } catch { /* main owns socket release */ }
      };
      const pendingOpen = !s.opened ? s.opening : undefined;
      s.close = (async () => {
        // Main may not yet have admitted sessionOpen when sessionClose reaches it.
        const immediate = closeRemote();
        const late = await pendingOpen?.catch(() => undefined);
        await immediate;
        if (late?.ok) await closeRemote();
      })().finally(() => {
        s.release();
        if (this.#session === s) this.#session = undefined;
      });
    }
    if (wasCurrent) {
      this.#active = undefined;
      this.#publish({ active: null, sessionState: reason === "idle" || reason === "leave" ? "sleeping" : "disconnected" });
    }
    return s.close;
  }
  async finishForChoice() {
    const session = this.#session;
    await this.stopStreaming("commit", "release");
    // Navigation may already have queued the outgoing cut and cleared #active.
    if (session) await session.tail;
    if (session && this.#session === session && !this.#active && !this.#pendingStart)
      await this.close("idle");
  }
  close(reason: CloseReason = "leave"): Promise<void> {
    this.#cancelPendingStart();
    return this.#session ? this.#shutdown(this.#session, reason) : Promise.resolve();
  }
  dispose() {
    this.#attachment = undefined;
    for (const off of this.#subscriptions.splice(0)) off();
    void this.close("leave");
  }
}
