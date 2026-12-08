import { createHash, randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ConversationId, Harness, TaskId } from "@earendil-works/pi-durable";
import { E } from "@shared/errors.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { DeepgramProfile, SubjectSettings } from "@shared/types.js";
import type * as V from "@shared/voice.js";
import { AnalysisManifestDoc } from "../analysis/analysis-docs.js";
import { isFinalAnalysis } from "../analysis/manual-scheme.js";
import { AnalyzePageTask } from "../analysis/page-task.js";
import { SchemaParseError, type ParsedSchema } from "../analysis/schema-parser.js";
import { log } from "../logger.js";
import { AnswerDoc, OperationDoc, answerKey } from "./answer-docs.js";
import { DeepgramStream, type OpenSpeechSocket } from "./deepgram-stream.js";
import { type FormatInput, FormatterTask, clearOperation } from "./formatter-task.js";
import type { Formatter } from "./formatter-caller.js";
import { SPEECH_POLICY_VERSION, speechEvidence } from "./language-policy.js";
import { VOICE_CONFIG as C, CancelledStart, VoiceFault, asVoiceFault } from "./voice-config.js";
import { HandwritingFault, validateInk } from "./handwriting.js";

export type VoicePeer = {
  identity: object;
  live(): boolean;
  onDeparture?(cancel: () => void): () => void;
  send(...event: ["voice:transcript", V.VoiceTranscript] | ["voice:state", V.VoiceState]): void;
};
export type VoicePolicy =
  | { schema: ParsedSchema; language: string; digest: string; schemaDigest: string; unavailable?: never }
  | { schema: null; language: null; digest: string; schemaDigest: null; unavailable: "absent" | "invalid" };

/** The policy identity is separate from the raw schema digest used by Practice. */
export async function resolveVoicePolicy(settings: Pick<SubjectSettings, "schemaId">,
  load: (id: string) => Promise<ParsedSchema>): Promise<VoicePolicy> {
  const { schemaId } = settings;
  const digest = (...parts: unknown[]) => createHash("sha256")
    .update(JSON.stringify([SPEECH_POLICY_VERSION, ...parts])).digest("hex");
  const unavailable = (reason: "absent" | "invalid", failureCode?: string): VoicePolicy => ({
    schema: null, language: null, schemaDigest: null, unavailable: reason,
    digest: digest("unavailable", reason, schemaId, failureCode),
  });
  if (!schemaId) return unavailable("absent");
  try {
    const schema = await load(schemaId);
    return { schema, language: schema.language, schemaDigest: schema.digest,
      digest: digest("available", schema.schemaId, schema.digest, schema.language) };
  } catch (error) {
    // The loader exposes a bounded code, never raw schema text or filesystem paths.
    return unavailable("invalid", error instanceof SchemaParseError ? error.code : "unreadable");
  }
}

export type VoiceHost = {
  policy(subjectId: string): Promise<VoicePolicy>;
  credential(): Promise<{ credential: string; profile: DeepgramProfile }>;
  acquireCapture(peer: VoicePeer, eligible: () => boolean): () => void;
  acquireFormat(): () => void;
  format: Formatter;
  recognizeHandwriting?(subjectId: string, pngBytes: ArrayBuffer, signal: AbortSignal): Promise<V.HandwritingReading>;
  notify(fault: VoiceFault, context: V.VoiceFaultContext): void;
  socket?: OpenSpeechSocket;
};
type Session = Pick<V.AnswerAddress, "subjectId" | "sessionId">;
type Draft = {
  addr: V.AnswerAddress; owner: object; draftId: string; segments: V.SpokenSegment[]; raw: string;
  basis: V.Assessment["basis"]; assessment?: V.Assessment; review?: { id: string; text: string; assessment: V.Assessment };
  normalized?: V.NormalizedAnswer; formatRequest?: { id: string; text: string; reviewId: string; assessment: V.Assessment };
};
type Capture = {
  addr: V.AnswerAddress; peer: VoicePeer; captureId: string; draftId: string; seq: number;
  cancelled: boolean; userCancelled?: boolean; stream?: DeepgramStream; done: Promise<V.VoiceStopped>; ready: Promise<V.VoiceStart>;
  finishSeq?: number | null;
};
type Formatting = {
  controller: AbortController; input: FormatInput; text: string; target: string; result?: V.NormalizedAnswer;
  done: Promise<V.NormalizedAnswer>; admittedAt?: number; abortTask?: () => Promise<unknown>; peer: VoicePeer; admitted: boolean; settled: boolean;
};
const same = (a: V.AnswerAddress, b: V.AnswerAddress) => a.subjectId === b.subjectId && a.sessionId === b.sessionId && a.runId === b.runId && a.unitId === b.unitId;
const address = ({ subjectId, sessionId, runId, unitId }: V.AnswerAddress): V.AnswerAddress => ({ subjectId, sessionId, runId, unitId });
const hashPayload = (r: V.SendAnswer) => createHash("sha256").update(JSON.stringify([
  r.draftId, r.expectedRevision, r.reviewId, r.finalText, r.formatId, r.proceedWrong,
])).digest("hex");
type Submission = V.AnswerAddress & { submissionId: string; expectedRevision: number };
type ReceiptCell = { receipts: { submissionId: string; digest: string; revision: number }[] };
function submissionReceipt(cell: ReceiptCell | undefined, req: Submission, digest: string): V.AnswerReceipt | undefined {
  const row = cell?.receipts.find(r => r.submissionId === req.submissionId);
  if (!row) return;
  if (row.digest !== digest) throw new VoiceFault(E.ANSWER_CONFLICT);
  return { unitId: req.unitId, revision: row.revision, answered: true };
}
const stale = () => new VoiceFault(E.ANSWER_STALE);
const busy = () => new VoiceFault(E.ANSWER_BUSY);
const interrupted = () => new VoiceFault(E.VOICE_INTERRUPTED);
const textRequired = (text: string) => {
  if (typeof text !== "string" || text.length > C.maxText || !text.trim()) throw new VoiceFault(E.ANSWER_REVIEW);
};

/** Per live Harness; includes unsent draft and the teardown barrier, not just storage. */
export class AnswerService {
  readonly #epoch = randomUUID();
  readonly #reads = new Set<Promise<unknown>>();
  readonly #mutations = new Set<Promise<unknown>>();
  #readGeneration = 0;
  readonly #reported = new WeakSet<VoiceFault>();
  #draft?: Draft;
  #capture?: Capture;
  #last?: Capture;
  #format?: Formatting;
  #recognition?: { request: V.HandwritingCancel; owner: object; controller: AbortController };
  #invalidating?: Promise<void>;
  #closing = false;
  #socketUnsafe = false;
  #formatUnsafe = false;
  #warnedPolicy?: string;

  constructor(private readonly deps: {
    ids: Session; harness: Harness; conversationId: ConversationId; host: VoiceHost;
    units(runId: string): Promise<readonly GradableUnit[]>;
    visionBusy(): boolean;
  }) {}

  // Answer display reads must not contend with admission of a draft or other work.
  get busy() { return !!(this.#invalidating || this.#capture || this.#format || this.#mutations.size); }
  get capturing() { return !!this.#capture; }
  latchDeparture() { this.#closing = true; this.#recognition?.controller.abort(); }
  discardIdleDraft(addr?: V.AnswerAddress) {
    // Analysis admission and unit removal can change what a pending read describes.
    this.#readGeneration++;
    if (!addr || (this.#recognition && same(this.#recognition.request, addr))) this.#recognition?.controller.abort();
    if (!addr || (this.#draft && same(this.#draft.addr, addr))) this.#draft = undefined;
    if (!addr || (this.#last && same(this.#last.addr, addr))) this.#last = undefined;
  }
  private get harness() { return this.deps.harness; }
  private get host() { return this.deps.host; }

  report(fault: VoiceFault, operation: string, runId?: string, scope?: Partial<V.CaptureAddress & V.DraftAddress>) {
    if (this.#reported.has(fault)) return;
    this.#reported.add(fault);
    log.warn("voice.failure", "Voice operation failed", { ...this.deps.ids, ...(runId ? { runId } : {}), operation, code: fault.code });
    if (operation === "format" || operation === "answer:normalize")
      log.warn("voice.format.failure", "Formatter operation failed", { ...this.deps.ids, code: fault.code });
    this.host.notify(fault, { ...this.deps.ids, ...scope, runId, operation });
  }

  async recover() {
    const saved = (await this.harness.snapshot(OperationDoc, ctx))?.current;
    if (!saved || saved.ownerEpoch === this.#epoch) return;
    await this.harness.commit(async tx => {
      const op = await tx.doc(OperationDoc);
      if (op.current?.id === saved.id) op.current.state = "interrupted";
    }, ctx);
    this.report(interrupted(), saved.kind, saved.runId, { unitId: saved.unitId });
    await this.harness.commit(tx => clearOperation(tx, saved.ownerEpoch, saved.id), ctx);
  }

  #available(peer: VoicePeer) {
    if (this.#invalidating || this.#closing || this.#socketUnsafe || this.#formatUnsafe || !peer.live()) throw stale();
  }
  async #unit(addr: V.AnswerAddress) {
    const unit = (await this.deps.units(addr.runId)).find(u => u.unitId === addr.unitId);
    if (!unit) throw stale();
    return unit;
  }
  #track<T>(peer: VoicePeer, pending: Set<Promise<unknown>>, fn: () => Promise<T>): Promise<T> {
    this.#available(peer);
    const work = Promise.resolve().then(fn);
    pending.add(work);
    return work.finally(() => pending.delete(work));
  }
  #read<T>(peer: VoicePeer, fn: () => Promise<T>): Promise<T> {
    const generation = this.#readGeneration;
    return this.#track(peer, this.#reads, async () => {
      const result = await fn();
      this.#available(peer);
      if (generation !== this.#readGeneration) throw stale();
      return result;
    });
  }
  #mutate<T>(peer: VoicePeer, fn: () => Promise<T>): Promise<T> {
    return this.#track(peer, this.#mutations, fn);
  }
  get(peer: VoicePeer, addr: V.AnswerAddress) {
    return this.#read(peer, async () => {
      await this.#unit(addr);
      const saved = await this.harness.snapshot(AnswerDoc, answerKey(addr), ctx);
      this.#available(peer);
      return { answer: saved?.current ?? null };
    });
  }
  list(peer: VoicePeer, addr: V.AnswerRun) {
    return this.#read(peer, async () => {
      const units = await this.deps.units(addr.runId);
      const answered: { unitId: string; revision: number }[] = [];
      for (const { unitId } of units) {
        const saved = await this.harness.snapshot(AnswerDoc, answerKey({ ...addr, unitId }), ctx);
        if (saved?.current) answered.push({ unitId, revision: saved.current.revision });
      }
      this.#available(peer);
      return answered;
    });
  }

  #event(c: Capture) { return { ...c.addr, captureId: c.captureId, draftId: c.draftId, eventSeq: ++c.seq }; }
  #pushState(c: Capture, state: V.VoiceState["state"], code: V.VoiceCode | null = null) {
    if (this.#capture === c && !this.#invalidating && !this.#closing && c.peer.live()) c.peer.send("voice:state", { ...this.#event(c), state, code });
  }
  start(peer: VoicePeer, addr: V.VoiceStartRequest): Promise<V.VoiceStart> {
    this.#available(peer);
    if (this.busy) throw busy();
    if (this.#last && addr.captureId === this.#last.captureId) throw stale();
    let ready!: (v: V.VoiceStart) => void, reject!: (error: VoiceFault) => void;
    const c = {
      peer, addr: address(addr), captureId: addr.captureId ?? randomUUID(), draftId: randomUUID(), seq: 0, cancelled: false,
      ready: new Promise<V.VoiceStart>((res, rej) => { ready = res; reject = rej; }),
    } as Capture;
    const release = this.host.acquireCapture(peer, () =>
      this.#capture === c && !c.cancelled && !this.#closing && !this.#invalidating && c.stream?.active === true);
    this.#last = this.#draft = undefined;
    this.#capture = c;
    c.done = this.#record(c, ready).catch(error => {
      if (error instanceof CancelledStart) {
        reject(error);
        this.#pushState(c, "cancelled");
        return { state: "cancelled", draftId: c.draftId } as const;
      }
      const fault = asVoiceFault(error, E.ANSWER_WRITE);
      this.#pushState(c, "failed", fault.code);
      this.report(fault, "capture", addr.runId, { ...c.addr, captureId: c.captureId, draftId: c.draftId });
      reject(fault);
      throw fault;
    }).finally(() => {
      if (!this.#socketUnsafe) release();
      this.#capture = undefined;
      this.#last = c;
    });
    void c.done.catch(() => {}); // failure may arrive before a Stop invoke
    return c.ready;
  }
  async #record(c: Capture, ready: (v: V.VoiceStart) => void): Promise<V.VoiceStopped> {
    let marked = false;
    const cancelled = () => {
      if (c.userCancelled) throw new CancelledStart();
      if (c.cancelled || !c.peer.live()) throw interrupted();
      this.#available(c.peer);
    }
    try {
      await this.#unit(c.addr);
      cancelled();
      const { credential, profile } = await this.host.credential();
      cancelled();
      await this.harness.commit(async tx => {
        cancelled();
        const op = await tx.doc(OperationDoc);
        op.current = { runId: c.addr.runId, unitId: c.addr.unitId, id: c.captureId, kind: "capture", ownerEpoch: this.#epoch, state: "active", startedAt: Date.now() };
      }, ctx);
      marked = true;
      cancelled();
      const stream = c.stream = new DeepgramStream(profile, credential, {
        transcript: (segment, isFinal) => {
          if (!c.cancelled && this.#capture === c && !this.#closing && !this.#invalidating && c.peer.live())
            c.peer.send("voice:transcript", { ...this.#event(c), ...segment, isFinal });
        },
        state: state => this.#pushState(c, state),
      }, this.host.socket);
      const opened = await stream.ready;
      const usable = opened && !c.cancelled && !this.#closing && !this.#invalidating && c.peer.live();
      if (usable) ready({ captureId: c.captureId, draftId: c.draftId, sampleRateHz: C.sampleRateHz, channels: C.channels });
      else stream.cancel();
      const result = await stream.result;
      if (!await stream.closed) { this.#socketUnsafe = true; throw new VoiceFault(E.VOICE_TIMEOUT); }
      await this.harness.commit(tx => clearOperation(tx, this.#epoch, c.captureId), ctx);
      marked = false;
      if (result.state === "failed") throw result.fault;
      if (!c.cancelled && result.state === "finished") {
        this.#draft = { addr: c.addr, owner: c.peer.identity, draftId: c.draftId, segments: result.segments, basis: "spoken_final",
          raw: result.segments.map(s => s.text).join(" ") };
        this.#pushState(c, "finished");
        return { state: "finished", draftId: c.draftId };
      }
      if (!usable) { cancelled(); throw interrupted(); } // no usable lease to acknowledge
      this.#pushState(c, "cancelled");
      return { state: "cancelled", draftId: c.draftId };
    } finally {
      if (marked && !this.#socketUnsafe) await this.harness.commit(tx => clearOperation(tx, this.#epoch, c.captureId), ctx);
    }
  }
  #owned(c: Capture | undefined, peer: VoicePeer, addr: V.CaptureAddress): c is Capture {
    return !!c && c.peer.identity === peer.identity && c.captureId === addr.captureId && same(c.addr, addr);
  }
  chunk(peer: VoicePeer, req: V.VoiceChunk) {
    this.#available(peer);
    const c = this.#capture;
    if (!this.#owned(c, peer, req) || !c.stream) throw stale();
    try { c.stream.push(req.seq, req.pcm); }
    catch (error) { const fault = asVoiceFault(error, E.VOICE_PCM); this.report(fault, "capture", req.runId, { ...c.addr, captureId: c.captureId, draftId: c.draftId }); throw fault; }
    return { ackSeq: req.seq };
  }
  stop(peer: VoicePeer, req: V.VoiceStop) {
    this.#available(peer);
    const c = this.#capture ?? this.#last;
    if (!this.#owned(c, peer, req)) throw stale();
    if (c !== this.#capture) return c.done;
    if (req.mode === "finish") {
      if (c.finishSeq !== undefined && req.lastSeq !== c.finishSeq) throw new VoiceFault(E.VOICE_PCM);
      c.finishSeq = req.lastSeq;
      c.stream?.finish(req.lastSeq);
    } else {
      c.cancelled = true;
      if (req.reason === "mic_denied" || req.reason === "device_lost" || req.reason === "error") {
        c.stream?.fail(new VoiceFault(req.reason === "mic_denied" ? E.VOICE_PERMISSION : req.reason === "device_lost" ? E.VOICE_DEVICE : E.VOICE_PCM));
      } else {
        c.userCancelled = true;
        c.stream?.cancel();
      }
    }
    return c.done;
  }

  #draftFor(peer: VoicePeer, addr: V.DraftAddress) {
    this.#available(peer);
    const d = this.#draft;
    if (!d || !same(d.addr, addr) || d.owner !== peer.identity || d.draftId !== addr.draftId) throw stale();
    return d;
  }
  async #policy(d: Draft) {
    const { language, digest, unavailable } = await this.host.policy(d.addr.subjectId);
    if (unavailable === "invalid") {
      const key = digest;
      if (this.#warnedPolicy !== key) {
        this.#warnedPolicy = key;
        this.report(new VoiceFault(E.ANSWER_SCHEMA), "answer:policy", d.addr.runId);
      }
    } else this.#warnedPolicy = undefined;
    if (d.assessment?.policyDigest !== digest || d.assessment.language !== language) {
      const evidence = d.basis === "spoken_final"
        ? speechEvidence(language, d.segments.flatMap(s => s.words))
        : { status: "unassessed" as const, totalWords: 0, taggedWords: 0, foreignWords: 0 };
      d.assessment = { ...evidence, basis: d.basis, policyDigest: digest, language, proceeded: false };
      d.review = undefined;
      d.normalized = undefined;
      // Retain the previous request identity so a stale retry cannot dispatch again.
    }
    return { assessment: d.assessment, target: language };
  }
  review(peer: VoicePeer, req: V.ReviewAnswer): Promise<V.ReviewedAnswer> {
    const existing = req.draftId === null ? null : { ...req, draftId: req.draftId };
    this.#available(peer);
    if (!existing && this.busy) throw busy();
    return this.#mutate(peer, async () => {
      textRequired(req.text);
      const d: Draft = existing ? this.#draftFor(peer, existing) : {
        addr: address(req), owner: peer.identity, draftId: randomUUID(), segments: [], raw: "", basis: "typed_only",
      };
      await this.#unit(req);
      const { assessment } = await this.#policy(d);
      this.#available(peer);
      if (existing) {
        if (this.#draftFor(peer, existing) !== d) throw stale();
      } else this.#draft = d;
      d.review = { id: randomUUID(), text: req.text, assessment };
      return { draftId: d.draftId, assessment, policyDigest: assessment.policyDigest, formatId: d.normalized?.formatId ?? null, reviewId: d.review.id };
    });
  }
  #review(d: Draft, id: string, text: string, assessment: V.Assessment) {
    if (d.review?.id !== id || d.review.text !== text || d.review.assessment !== assessment) throw new VoiceFault(E.ANSWER_REVIEW);
  }
  send(peer: VoicePeer, req: V.SendAnswer): Promise<V.AnswerReceipt> {
    return this.#mutate(peer, async () => {
      textRequired(req.finalText);
      await this.#unit(req);
      const key = answerKey(req), digest = hashPayload(req);
      const duplicate = submissionReceipt(await this.harness.snapshot(AnswerDoc, key, ctx), req, digest);
      this.#available(peer);
      if (duplicate) return duplicate;
      if (this.#format || this.#capture || this.#recognition) throw busy();
      const d = this.#draftFor(peer, req);
      const { assessment } = await this.#policy(d);
      return this.#commitAnswer(peer, req, digest, async () => {
        const current = await this.#policy(d);
        if (current.assessment !== assessment) throw new VoiceFault(E.ANSWER_REVIEW);
        if (this.#draftFor(peer, req) !== d) throw stale();
        this.#review(d, req.reviewId, req.finalText, assessment);
        if (req.formatId !== (d.normalized?.formatId ?? null) || (assessment.status === "wrong" && !req.proceedWrong)) throw new VoiceFault(E.ANSWER_REVIEW);
        return { rawTranscript: d.raw, segments: d.segments, normalizedText: d.normalized?.normalizedText ?? null, finalText: req.finalText,
          formatId: req.formatId, language: { ...assessment, proceeded: assessment.status === "wrong" && req.proceedWrong } };
      });
    });
  }

  #commitAnswer(peer: VoicePeer, req: Submission, digest: string, content: () => Promise<Pick<V.StoredAnswer, "rawTranscript" | "segments" | "normalizedText" | "finalText" | "formatId" | "language" | "inputBasis">>): Promise<V.AnswerReceipt> {
    return this.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      if (manifest.runId !== req.runId || manifest.removedUnitIds?.includes(req.unitId)) throw stale();
      const cell = await tx.doc(AnswerDoc, answerKey(req), { runId: req.runId, unitId: req.unitId });
      this.#available(peer);
      const retry = submissionReceipt(cell, req, digest);
      if (retry) return retry;
      if ((cell.current?.revision ?? 0) !== req.expectedRevision) throw new VoiceFault(E.ANSWER_CONFLICT);
      const revision = req.expectedRevision + 1;
      const current = await content();
      this.#available(peer);
      cell.current = { ...current, runId: req.runId, unitId: req.unitId, revision, submissionId: req.submissionId, answered: true, committedAt: Date.now() };
      cell.receipts.push({ submissionId: req.submissionId, digest, revision });
      return { unitId: req.unitId, revision, answered: true };
    }, ctx);
  }

  recognizeHandwriting(peer: VoicePeer, req: V.HandwritingRecognize): Promise<V.HandwritingReading> {
    this.#available(peer);
    validateInk(req.pngBytes);
    if (this.busy || this.deps.visionBusy()) throw busy();
    if (!this.host.recognizeHandwriting) throw new HandwritingFault("Configure an available Vision model that accepts images.");
    const job = { request: { ...address(req), requestId: req.requestId }, owner: peer.identity, controller: new AbortController() };
    this.#recognition = job;
    const signal = job.controller.signal;
    const unsubscribe = peer.onDeparture?.(() => job.controller.abort());
    return this.#mutate(peer, async () => {
      try {
        await this.#unit(req);
        this.#available(peer);
        signal.throwIfAborted();
        const result = await this.host.recognizeHandwriting!(req.subjectId, req.pngBytes, signal);
        signal.throwIfAborted();
        await this.#unit(req);
        this.#available(peer);
        signal.throwIfAborted();
        return result;
      } catch (error) {
        if (signal.aborted) throw new CancelledStart();
        throw error;
      }
    }).finally(() => {
      unsubscribe?.();
      if (this.#recognition === job) this.#recognition = undefined;
    });
  }
  cancelHandwriting(peer: VoicePeer, req: V.HandwritingCancel) {
    const job = this.#recognition;
    if (job?.owner === peer.identity && same(job.request, req) && job.request.requestId === req.requestId) job.controller.abort();
  }
  saveHandwriting(peer: VoicePeer, req: V.HandwritingSave): Promise<V.AnswerReceipt> {
    return this.#mutate(peer, async () => {
      textRequired(req.text);
      await this.#unit(req);
      const digest = createHash("sha256").update(JSON.stringify(["handwriting", req.expectedRevision, req.text])).digest("hex");
      const duplicate = submissionReceipt(await this.harness.snapshot(AnswerDoc, answerKey(req), ctx), req, digest);
      this.#available(peer);
      if (duplicate) return duplicate;
      if (this.#format || this.#capture || this.#recognition || this.deps.visionBusy()) throw busy();
      return this.#commitAnswer(peer, req, digest, async () => {
        const policy = await this.host.policy(req.subjectId);
        if (this.#format || this.#capture || this.#recognition || this.deps.visionBusy()) throw busy();
        return { inputBasis: "handwriting", rawTranscript: "", segments: [], normalizedText: null, finalText: req.text, formatId: null,
          language: { status: "unassessed", basis: "typed_only", policyDigest: policy.digest, language: policy.language,
            totalWords: 0, taggedWords: 0, foreignWords: 0, proceeded: false } };
      });
    });
  }

  normalize(peer: VoicePeer, req: V.NormalizeAnswer): Promise<V.NormalizedAnswer> {
    const d = this.#draftFor(peer, req);
    if (this.busy || this.deps.visionBusy()) throw busy();
    const release = this.host.acquireFormat();
    const f = { controller: new AbortController(), peer, admitted: false, settled: false } as Formatting;
    this.#format = f;
    f.done = this.#normalize(f, d, req).finally(() => {
      if (f.admitted && !f.settled) {
        this.#formatUnsafe = true;
        this.report(new VoiceFault(E.ANSWER_WRITE), "format", req.runId);
      }
      this.#format = undefined;
      if (!this.#formatUnsafe) release();
    });
    return f.done;
  }
  async #normalize(f: Formatting, d: Draft, req: V.NormalizeAnswer) {
    textRequired(req.text);
    await this.#unit(req);
    const { assessment, target } = await this.#policy(d);
    if (!target) throw new VoiceFault(E.ANSWER_SCHEMA);
    if (d.formatRequest?.id === req.requestId) {
      this.#draftFor(f.peer, req);
      if (d.formatRequest.text !== req.text || d.formatRequest.reviewId !== req.reviewId) throw new VoiceFault(E.ANSWER_CONFLICT);
      if (d.formatRequest.assessment !== assessment) throw new VoiceFault(E.ANSWER_REVIEW);
      return d.normalized!;
    }
    this.#review(d, req.reviewId, req.text, assessment);
    const inspection = await this.harness.inspect(ctx);
    const manifest = await this.harness.snapshot(AnalysisManifestDoc, ctx);
    if (manifest?.runId !== req.runId) throw stale();
    if (this.deps.visionBusy() || !isFinalAnalysis(manifest) ||
        inspection.tasks.some(t => t.record.kind === AnalyzePageTask.definition.name)) throw busy();
    this.#draftFor(f.peer, req);
    f.input = { runId: req.runId, unitId: req.unitId, draftId: req.draftId, requestId: req.requestId, ownerEpoch: this.#epoch, policyDigest: assessment.policyDigest };
    f.text = req.text;
    f.target = target;
    const id = await this.harness.commit(async tx => {
      this.#draftFor(f.peer, req);
      const current = await tx.doc(AnalysisManifestDoc);
      if (current.runId !== req.runId) throw stale();
      const op = await tx.doc(OperationDoc);
      if (this.deps.visionBusy() || !isFinalAnalysis(current) || f.controller.signal.aborted || op.current) throw busy();
      op.current = { runId: req.runId, unitId: req.unitId, ownerEpoch: this.#epoch, id: req.requestId, kind: "format", startedAt: Date.now(), state: "active" };
      return tx.createTask(FormatterTask, f.input, { conversationId: this.deps.conversationId, ownership: { kind: "conversation" }, abandonOnRestart: true });
    }, ctx);
    f.admitted = true;
    f.admittedAt = Date.now();
    const meta = { ...this.deps.ids, runId: req.runId, taskId: String(id), operation: "format", attempt: 1 };
    log.info("voice.format.admit", "Formatter task admitted", meta);
    let abort: Promise<unknown> | undefined;
    f.abortTask = () => abort ??= this.harness.abortTask(id as TaskId, ctx);
    if (f.controller.signal.aborted) await f.abortTask();
    const receipt = await this.harness.waitForTask(id, ctx);
    f.settled = true;
    const outcome = receipt.state.outcome;
    const ok = outcome.status === "completed" && outcome.result.status === "ok";
    log.info("voice.format.settle", "Formatter task settled", { ...meta, status: ok ? "committed" :
      outcome.status === "aborted" ? "aborted" : "failed", ms: Date.now() - f.admittedAt,
      ...(!ok ? { code: outcome.status === "completed" && outcome.result.status === "failed" ? outcome.result.code : E.VOICE_INTERRUPTED } : {}) });
    if (outcome.status !== "completed" || outcome.result.status !== "ok" || !f.result || outcome.result.formatId !== f.result.formatId) {
      throw new VoiceFault(outcome.status === "completed" && outcome.result.status === "failed" ? outcome.result.code : E.VOICE_INTERRUPTED);
    }
    await this.#policy(d);
    this.#draftFor(f.peer, req);
    if (d.review?.id !== req.reviewId) throw new VoiceFault(E.ANSWER_REVIEW);
    d.normalized = f.result;
    d.formatRequest = { id: req.requestId, text: req.text, reviewId: req.reviewId, assessment };
    return f.result;
  }
  async runFormatter(input: FormatInput, signal: AbortSignal): Promise<string> {
    const f = this.#format;
    if (!f || f.input?.ownerEpoch !== input.ownerEpoch || f.input.requestId !== input.requestId ||
        f.input.runId !== input.runId || f.input.unitId !== input.unitId || f.input.draftId !== input.draftId ||
        f.input.policyDigest !== input.policyDigest || this.#closing || this.#invalidating || !f.peer.live()) throw interrupted();
    const abort = AbortSignal.any([signal, f.controller.signal]);
    abort.throwIfAborted();
    const beforeDispatch = async () => {
      const d = this.#draft;
      if (!d || d.draftId !== input.draftId) throw interrupted();
      const policy = await this.#policy(d);
      this.#available(f.peer);
      abort.throwIfAborted();
      if (policy.target !== f.target || policy.assessment.policyDigest !== input.policyDigest) throw new VoiceFault(E.ANSWER_REVIEW);
    };
    await beforeDispatch();
    const normalizedText = await this.host.format(this.deps.ids.subjectId, f.text, f.target, abort,
      (phase, metadata) => log.info(`voice.format.${phase}`, "Formatter request metadata", { ...metadata, ...this.deps.ids, runId: input.runId, operation: "format", attempt: 1 }),
      beforeDispatch);
    if (abort.aborted) throw interrupted();
    await beforeDispatch();
    if (!normalizedText.trim() || normalizedText.length > C.maxText) throw new VoiceFault(E.ANSWER_FORMAT);
    f.result = { normalizedText, formatId: randomUUID() };
    return f.result.formatId;
  }

  /** Disable new work immediately; close socket first, then abort/drain format and commits. */
  invalidate(closing = false): Promise<void> {
    this.#closing ||= closing;
    this.#recognition?.controller.abort();
    if (this.#invalidating) return this.#invalidating;
    const c = this.#capture, f = this.#format;
    if (c) c.cancelled = true; // stop capture lease synchronously before touching transport
    const work = Promise.resolve().then(async () => {
      c?.stream?.cancel();
      await c?.done.catch(() => {});
      if (this.#socketUnsafe) throw new VoiceFault(E.VOICE_TIMEOUT);
      if (f) {
        f.controller.abort();
        try { await f.abortTask?.(); }
        finally { await f.done.catch(() => {}); }
      }
      await Promise.allSettled([...this.#reads, ...this.#mutations]);
      if (this.#formatUnsafe) throw new VoiceFault(E.ANSWER_WRITE);
      this.#draft = this.#last = undefined;
    });
    this.#invalidating = work;
    return work.finally(() => { this.#invalidating = undefined; });
  }
}
