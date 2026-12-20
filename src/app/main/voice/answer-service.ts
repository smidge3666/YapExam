import { createHash, randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ConversationId, Harness, TaskId, Tx } from "@earendil-works/pi-durable";
import { E } from "@shared/errors.js";
import { availableChoices, choiceAnswerRevision, type GradableUnit } from "@shared/gradable-unit.js";
import type { DeepgramProfile, SubjectSettings } from "@shared/types.js";
import type * as V from "@shared/voice.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type ManifestDoc } from "../analysis/analysis-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { projectCommittedUnits } from "../analysis/structure-projection.js";
import { activeScheme, isFinalAnalysis } from "../analysis/manual-scheme.js";
import { activeQuestionRepairs } from "../analysis/manual-question.js";
import { deriveAnalysis } from "../analysis/pairing.js";
import { AnalyzePageBatchTask } from "../analysis/page-batch-task.js";
import { AnalyzePageTask } from "../analysis/page-task.js";
import { SchemaParseError, type ParsedSchema } from "../analysis/schema-parser.js";
import { log } from "../logger.js";
import { AnswerDoc, AnswerDraftDoc, OperationDoc, answerKey, type AnswerDraftCell, type SpokenDraft } from "./answer-docs.js";
import { DeepgramStream, WarmDeepgramStream, type UtteranceResult, type OpenSpeechSocket } from "./deepgram-stream.js";
import { type FormatInput, FormatterTask, clearOperation } from "./formatter-task.js";
import type { Formatter } from "./formatter-caller.js";
import { SPEECH_POLICY_VERSION, speechEvidence } from "./language-policy.js";
import { VOICE_CONFIG as C, CancelledStart, VoiceFault, asVoiceFault } from "./voice-config.js";
import { hasAnswerContent, validateInk } from "./handwriting.js";
import { draftStructureRevision, sameDraftStroke, validateDraftInk, validateDraftOwnership } from "./draft-ink.js";

export type VoicePeer = {
  identity: object;
  live(): boolean;
  onDeparture?(cancel: () => void): () => void;
  send(...event: ["voice:transcript", V.VoiceTranscript] | ["voice:state", V.VoiceState] |
    ["voice:sessionState", V.VoiceSessionEvent] | ["voice:utteranceTranscript", V.VoiceUtteranceTranscript] |
    ["voice:pipeline", V.VoicePipelineEvent]): void;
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
  notify(fault: VoiceFault, context: V.VoiceFaultContext): void;
  socket?: OpenSpeechSocket;
};
type Session = Pick<V.AnswerAddress, "subjectId" | "sessionId">;
type Draft = {
  addr: V.AnswerAddress; owner: object; draftId: string; segments: V.SpokenSegment[]; raw: string;
  evidenceId?: string;
  basis: V.Assessment["basis"]; assessment?: V.Assessment; review?: { id: string; text: string; assessment: V.Assessment };
  normalized?: V.NormalizedAnswer; formatRequest?: { id: string; text: string; reviewId: string; assessment: V.Assessment };
};
type Capture = {
  addr: V.AnswerAddress; peer: VoicePeer; captureId: string; draftId: string; seq: number;
  cancelled: boolean; userCancelled?: boolean; stream?: DeepgramStream; done: Promise<V.VoiceStopped>; ready: Promise<V.VoiceStart>;
  finishSeq?: number | null;
};
type Formatting = {
  addr: V.AnswerAddress;
  controller: AbortController; input: FormatInput; text: string; target: string; result?: V.NormalizedAnswer;
  done: Promise<V.NormalizedAnswer>; admittedAt?: number; abortTask?: () => Promise<unknown>; peer: VoicePeer; admitted: boolean; settled: boolean;
};
type UtteranceBinding = { addr: V.AnswerAddress; unit: GradableUnit; fresh: boolean; generation: number; readGeneration: number };
type WarmSession = {
  addr: V.VoiceSessionAddress; peer: VoicePeer; seq: number; bindings: Map<string, UtteranceBinding>;
  work: Set<Promise<unknown>>;
  microphoneOpened: boolean;
  active?: string; stream?: WarmDeepgramStream; ready: boolean; closing: boolean; release: () => void;
  removeDeparture?: () => void; opened?: Promise<V.VoiceSessionOpen>; done?: Promise<void>;
  closeFault?: VoiceFault;
};
type QueuedVoiceUnit = {
  peer: VoicePeer; draft: Draft; text: string; draftRevision: number; answerRevision: number; structureRevision: string;
  controller: AbortController;
};
const same = (a: V.AnswerAddress, b: V.AnswerAddress) => a.subjectId === b.subjectId && a.sessionId === b.sessionId && a.runId === b.runId && a.unitId === b.unitId;
const address = ({ subjectId, sessionId, runId, unitId }: V.AnswerAddress): V.AnswerAddress => ({ subjectId, sessionId, runId, unitId });
const hashPayload = (r: V.SendAnswer) => createHash("sha256").update(JSON.stringify([
  r.draftId, r.expectedRevision, r.reviewId, r.finalText, r.formatId, r.proceedWrong,
  ...(r.submittedDraftRevision === undefined ? [] : [r.submittedDraftRevision]),
])).digest("hex");
type Submission = V.AnswerAddress & { submissionId: string; expectedRevision: number; submittedDraftRevision?: number };
type ReceiptCell = { receipts: { submissionId: string; digest: string; revision: number; draftRevision?: number }[] };
function submissionReceipt(cell: ReceiptCell | undefined, req: Submission, digest: string): V.AnswerReceipt | undefined {
  const row = cell?.receipts.find(r => r.submissionId === req.submissionId);
  if (!row) return;
  if (row.digest !== digest) throw new VoiceFault(E.ANSWER_CONFLICT);
  return { unitId: req.unitId, revision: row.revision, answered: true,
    ...(row.draftRevision === undefined ? {} : { draftRevision: row.draftRevision }) };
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
  readonly #draftOperations = new Set<Promise<unknown>>();
  readonly #draftQueues = new Map<string, Promise<unknown>>();
  #readGeneration = 0;
  readonly #reported = new WeakSet<VoiceFault>();
  readonly #drafts = new Map<string, Draft>();
  readonly #restored = new Map<string, Draft>();
  #capture?: Capture;
  #last?: Capture;
  #format?: Formatting;
  #warmSession?: WarmSession;
  readonly #unitGeneration = new Map<string, number>();
  readonly #freshConsumed = new Map<string, number>();
  readonly #voiceQueue = new Map<string, QueuedVoiceUnit>();
  readonly #utteranceWork = new Map<Promise<unknown>, UtteranceBinding>();
  readonly #mutationUnits = new Map<string, number>();
  #activeVoiceJob?: QueuedVoiceUnit;
  #voiceDrain?: Promise<void>;
  #pipelineSeq = 0;
  #invalidating?: Promise<void>;
  #closing = false;
  #socketUnsafe = false;
  #formatUnsafe = false;
  #warnedPolicy?: string;

  constructor(private readonly deps: {
    ids: Session; harness: Harness; conversationId: ConversationId; host: VoiceHost;
    units(runId: string): Promise<readonly GradableUnit[]>;
    sourcesCurrent(runId: string): Promise<boolean>;
    localSaveBusy(): boolean;
    gradingCapture?(): Promise<unknown> | undefined;
    visionBusy(): boolean;
  }) {}

  // Answer display reads must not contend with admission of a draft or other work.
  get busy() { return !!(this.#invalidating || this.#capture || this.#warmSession?.active ||
    this.#format || this.#voiceQueue.size || this.#activeVoiceJob || this.#mutations.size ||
    this.#utteranceWork.size || (this.#warmSession && !this.#warmSession.ready)); }
  get capturing() { return !!(this.#capture || this.#warmSession?.active); }
  latchDeparture() { this.#closing = true; }
  discardIdleDraft(addr?: V.AnswerAddress) {
    // Analysis admission and unit removal can change what a pending read describes.
    this.#readGeneration++;
    if (!addr && this.#warmSession) {
      const warm = this.#warmSession;
      void this.#closeWarm(warm, "leave").catch(() => {});
    }
    if (addr) {
      this.#drafts.delete(answerKey(addr));
      this.#restored.delete(answerKey(addr));
    } else {
      // Keep persisted/spoken draft leases alive across analysis starts/retries so saved
      // spoken drafts don't immediately go stale, while clearing cached review/format state.
      for (const map of [this.#drafts, this.#restored]) {
        for (const [key, d] of map) {
          if (d.basis === "spoken_final") {
            d.review = undefined;
            d.normalized = undefined;
            d.formatRequest = undefined;
          } else map.delete(key);
        }
      }
    }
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
  async #unit(addr: V.AnswerAddress, readOnly = false) {
    if (addr.subjectId !== this.deps.ids.subjectId || addr.sessionId !== this.deps.ids.sessionId) throw stale();
    const unit = (await this.deps.units(addr.runId)).find(u => u.unitId === addr.unitId);
    if (!unit || (!readOnly && unit.structureReview)) throw stale();
    return unit;
  }
  /** Recheck v4 admission against the same transaction that writes the answer
   * or admits provider work. A repair/structure change cannot race a prior read. */
  async #writableInTx(tx: Tx, manifest: ManifestDoc, addr: V.AnswerAddress, expected?: GradableUnit, draft = false) {
    if (manifest.runId !== addr.runId || manifest.removedUnitIds?.includes(addr.unitId)) throw stale();
    const v4 = manifest.extractionVersion === 4;
    if (!v4 && !draft) return expected!;
    if (v4 && (!isFinalAnalysis(manifest) || (manifest.structure?.state !== "ready" && manifest.structure?.state !== "review"))) throw stale();
    const pages = [];
    for (const key of manifest.pageKeys) {
      const page = await tx.doc(PageAnalysisDoc, pageDocKey(addr.runId, key), key);
      if (page.runId === addr.runId && page.status === "committed") pages.push(page);
    }
    if (!v4) {
      const selected = { question: manifest.pageKeys.filter(k => k.startsWith("q:")), scheme: manifest.pageKeys.filter(k => k.startsWith("s:")) };
      const { units } = deriveAnalysis(addr.runId, selected, pages, isFinalAnalysis(manifest), manifest.removedUnitIds, activeQuestionRepairs(manifest));
      const current = units.find(u => u.unitId === addr.unitId && u.fragments.length);
      if (!current) throw stale();
      return activeScheme(current, manifest, this.harness, ctx, tx);
    }
    const { units } = await projectCommittedUnits(manifest, pages, this.harness, ctx, tx);
    const current = units.find(u => u.unitId === addr.unitId);
    if (!current || current.structureReview || !current.structureRevision ||
        (expected && current.structureRevision !== expected.structureRevision)) throw stale();
    return current;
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
  #voiceUnitBusy(addr: V.AnswerAddress) {
    const key = answerKey(addr);
    return this.#voiceQueue.has(key) ||
      (this.#activeVoiceJob && answerKey(this.#activeVoiceJob.draft.addr) === key && !this.#activeVoiceJob.controller.signal.aborted) ||
      [...this.#utteranceWork.values()].some(binding => same(binding.addr, addr) &&
        binding.generation === (this.#unitGeneration.get(key) ?? 0));
  }
  #manualUnitBusy(addr: V.AnswerAddress) {
    // Legacy capture still owns the single durable operation. A warm session
    // and its formatter need only exclude manual work on their own unit.
    return !!(this.#capture || this.#voiceUnitBusy(addr) ||
      (this.#format && same(this.#format.addr, addr)));
  }
  #unitMutation<T>(peer: VoicePeer, addr: V.AnswerAddress, fn: () => Promise<T>): Promise<T> {
    this.#available(peer);
    const key = answerKey(addr);
    this.#mutationUnits.set(key, (this.#mutationUnits.get(key) ?? 0) + 1);
    return this.#mutate(peer, fn).finally(() => {
      const remaining = (this.#mutationUnits.get(key) ?? 1) - 1;
      if (remaining) this.#mutationUnits.set(key, remaining);
      else this.#mutationUnits.delete(key);
    });
  }
  /** Draft I/O participates in departure drain but cannot block unrelated answer work. */
  #draftOperation<T>(peer: VoicePeer, addr: V.AnswerAddress, fn: (check: () => void) => Promise<T>, settlement = false): Promise<T> {
    const key = answerKey(addr), previous = this.#draftQueues.get(key);
    const generation = this.#readGeneration;
    const check = () => {
      // A previously admitted, finalized utterance may still checkpoint its
      // draft during departure. It cannot admit a new recording or Formatter.
      if (!settlement) this.#available(peer);
      if (generation !== this.#readGeneration) throw stale();
    };
    const run = async () => {
      await previous?.catch(() => {});
      check();
      return fn(check);
    };
    if (!settlement) this.#available(peer);
    const pending = Promise.resolve().then(run);
    this.#draftOperations.add(pending);
    const work = pending.finally(() => this.#draftOperations.delete(pending));
    this.#draftQueues.set(key, work);
    return work.finally(() => {
      if (this.#draftQueues.get(key) === work) this.#draftQueues.delete(key);
    });
  }
  #restoreVoice(peer: VoicePeer, addr: V.AnswerAddress, voice: SpokenDraft): { draftId: string } {
    const key = answerKey(addr);
    const existing = [this.#drafts.get(key), this.#restored.get(key)].find(d =>
      d?.owner === peer.identity && d.basis === "spoken_final" && (d.evidenceId ?? d.draftId) === voice.evidenceId);
    if (existing) return { draftId: existing.draftId };
    const d: Draft = { addr: address(addr), owner: peer.identity, draftId: randomUUID(), evidenceId: voice.evidenceId,
      raw: voice.raw, segments: voice.segments, basis: "spoken_final" };
    this.#restored.set(key, d);
    return { draftId: d.draftId };
  }
  #forgetVoice(addr: V.AnswerAddress, evidenceId: string) {
    const key = answerKey(addr);
    for (const map of [this.#drafts, this.#restored]) {
      const d = map.get(key);
      if (d?.basis === "spoken_final" && (d.evidenceId ?? d.draftId) === evidenceId) map.delete(key);
    }
  }
  #draftValue(peer: VoicePeer, addr: V.AnswerAddress, structureRevision: string, cell?: AnswerDraftCell): V.AnswerDraft {
    return { revision: cell?.revision ?? 0, structureRevision, text: cell?.text ?? "",
      ink: cell?.structureRevision === structureRevision ? cell.ink : [],
      ...(cell?.voice ? { voice: this.#restoreVoice(peer, addr, cell.voice) } : {}) };
  }
  draftList(peer: VoicePeer, addr: V.AnswerRun): Promise<V.AnswerDraftSummary[]> {
    return this.#read(peer, async () => {
      if (addr.subjectId !== this.deps.ids.subjectId || addr.sessionId !== this.deps.ids.sessionId) throw stale();
      const manifest = await this.harness.snapshot(AnalysisManifestDoc, ctx);
      if (!manifest || manifest.runId !== addr.runId) throw stale();
      const hasStructure = manifest.extractionVersion === 4 || !!manifest.structure;
      const units = await this.deps.units(addr.runId);
      const summaries: V.AnswerDraftSummary[] = [];
      for (const unit of units) {
        if (unit.structureReview || manifest.removedUnitIds?.includes(unit.unitId)) continue;
        const structureRevision = draftStructureRevision(unit, manifest.questionSha256, hasStructure);
        const cell = await this.harness.snapshot(AnswerDraftDoc, answerKey({ ...addr, unitId: unit.unitId }), ctx);
        const hasInk = !!cell && cell.structureRevision === structureRevision && cell.ink.length > 0;
        const hasDraft = !!cell && (cell.text.length > 0 || hasInk || !!cell.voice);
        summaries.push({ unitId: unit.unitId, revision: cell?.revision ?? 0, structureRevision, hasDraft });
      }
      this.#available(peer);
      return summaries;
    });
  }
  draftGet(peer: VoicePeer, addr: V.AnswerAddress): Promise<V.AnswerDraft> {
    return this.#draftOperation(peer, addr, async check => {
      const unit = await this.#unit(addr);
      const manifest = await this.harness.snapshot(AnalysisManifestDoc, ctx);
      if (!manifest || manifest.runId !== addr.runId || manifest.removedUnitIds?.includes(addr.unitId)) throw stale();
      const hasStructure = manifest.extractionVersion === 4 || !!manifest.structure;
      const cell = await this.harness.snapshot(AnswerDraftDoc, answerKey(addr), ctx);
      check();
      return this.#draftValue(peer, addr, draftStructureRevision(unit, manifest.questionSha256, hasStructure), cell);
    });
  }
  draftSave(peer: VoicePeer, req: V.AnswerDraftSave): Promise<V.AnswerDraft> {
    this.#available(peer);
    return this.#draftOperation(peer, req, async check => {
      if (req.subjectId !== this.deps.ids.subjectId || req.sessionId !== this.deps.ids.sessionId) throw stale();
      if (typeof req.text !== "string" || req.text.length > C.maxText || !Number.isSafeInteger(req.expectedRevision) ||
          req.expectedRevision < 0 || req.expectedRevision >= Number.MAX_SAFE_INTEGER ||
          (req.resetText !== undefined && (req.resetText !== true || req.text !== "" || req.voiceDraftId !== undefined))) throw stale();
      validateDraftInk(req.ink);
      let voice: SpokenDraft | undefined;
      if (req.voiceDraftId !== undefined) {
        const d = this.#draftFor(peer, { ...req, draftId: req.voiceDraftId });
        if (d.basis !== "spoken_final") throw stale();
        voice = { evidenceId: d.evidenceId ?? d.draftId, raw: d.raw, segments: d.segments };
      }
      const result = await this.harness.commit(async tx => {
        const manifest = await tx.doc(AnalysisManifestDoc);
        const current = await this.#writableInTx(tx, manifest, req, undefined, true);
        if (current.choice) throw stale();
        const hasStructure = manifest.extractionVersion === 4 || !!manifest.structure;
        const structureRevision = draftStructureRevision(current, manifest.questionSha256, hasStructure);
        if (structureRevision !== req.structureRevision) throw stale();
        validateDraftOwnership(req.ink, current, hasStructure);
        const cell = await tx.doc(AnswerDraftDoc, answerKey(req), { runId: req.runId, unitId: req.unitId });
        if (cell.revision !== req.expectedRevision) throw new VoiceFault(E.ANSWER_CONFLICT);
        check();
        if (req.voiceDraftId !== undefined) this.#draftFor(peer, { ...req, draftId: req.voiceDraftId });
        const previousVoice = cell.voice?.evidenceId;
        const textChanged = req.resetText === true || cell.text !== req.text || previousVoice !== voice?.evidenceId ||
          cell.voice?.raw !== voice?.raw;
        if (textChanged) this.#cancelVoiceUnit(answerKey(req));
        cell.revision++;
        if (cell.structureRevision !== structureRevision) cell.structureRevision = structureRevision;
        if (cell.text !== req.text) cell.text = req.text;
        const samePrefix = cell.ink.length <= req.ink.length &&
          cell.ink.every((stroke, i) => sameDraftStroke(stroke, req.ink[i]!));
        if (samePrefix) {
          for (let i = cell.ink.length; i < req.ink.length; i++) {
            const s = req.ink[i]!;
            cell.ink.push(structuredClone({ ...s, points: [...s.points] }));
          }
        } else {
          cell.ink = structuredClone(req.ink.map(s => ({ ...s, points: [...s.points] })));
        }
        if (voice) {
          if (cell.voice?.evidenceId !== voice.evidenceId || cell.voice?.raw !== voice.raw) cell.voice = structuredClone(voice);
        } else if (cell.voice) delete cell.voice;
        // Durable transaction documents are proxies; build the receipt from the
        // already validated input rather than cloning a live transaction object.
        const saved: AnswerDraftCell = { runId: req.runId, unitId: req.unitId,
          revision: cell.revision, structureRevision, text: req.text,
          ink: req.ink.map(s => ({ ...s, points: [...s.points] })),
          ...(voice ? { voice } : {}) };
        return { cell: saved, previousVoice, textChanged };
      }, ctx);
      if (result.previousVoice && result.previousVoice !== voice?.evidenceId) this.#forgetVoice(req, result.previousVoice);
      check();
      if (result.textChanged) this.#pipeline(peer, address(req), "cancelled", { draftRevision: result.cell.revision });
      else {
        // Ink-only saves advance the shared draft revision without replacing
        // the text or speech evidence consumed by a queued Formatter.
        const key = answerKey(req);
        const queued = this.#voiceQueue.get(key);
        const active = this.#activeVoiceJob;
        if (queued) queued.draftRevision = result.cell.revision;
        if (active && answerKey(active.draft.addr) === key) active.draftRevision = result.cell.revision;
      }
      return this.#draftValue(peer, req, req.structureRevision, result.cell);
    });
  }
  get(peer: VoicePeer, addr: V.AnswerAddress) {
    return this.#read(peer, async () => {
      await this.#unit(addr, true);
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
        if (saved?.current && hasAnswerContent(saved.current)) answered.push({ unitId, revision: saved.current.revision });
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
    if (this.busy || this.#warmSession) throw busy();
    if (this.#last && addr.captureId === this.#last.captureId) throw stale();
    let ready!: (v: V.VoiceStart) => void, reject!: (error: VoiceFault) => void;
    const c = {
      peer, addr: address(addr), captureId: addr.captureId ?? randomUUID(), draftId: randomUUID(), seq: 0, cancelled: false,
      ready: new Promise<V.VoiceStart>((res, rej) => { ready = res; reject = rej; }),
    } as Capture;
    const release = this.host.acquireCapture(peer, () =>
      this.#capture === c && !c.cancelled && !this.#closing && !this.#invalidating && c.stream?.active === true);
    this.#last = undefined;
    this.#drafts.delete(answerKey(addr));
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
      const unit = await this.#unit(c.addr);
      if (unit.choice) throw stale();
      cancelled();
      const { credential, profile } = await this.host.credential();
      cancelled();
      await this.harness.commit(async tx => {
        cancelled();
        await this.#writableInTx(tx, await tx.doc(AnalysisManifestDoc), c.addr, unit);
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
        this.#drafts.set(answerKey(c.addr), { addr: c.addr, owner: c.peer.identity, draftId: c.draftId, segments: result.segments, basis: "spoken_final",
          raw: result.segments.map(s => s.text).join(" ") });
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

  #sessionState(s: WarmSession, state: V.VoiceSessionEvent["state"], code: V.VoiceCode | null = null) {
    if (this.#warmSession === s && s.peer.live() && !this.#closing && !this.#invalidating)
      s.peer.send("voice:sessionState", { ...s.addr, eventSeq: ++s.seq, state, code });
  }
  #ownedSession(peer: VoicePeer, addr: V.VoiceSessionAddress) {
    const s = this.#warmSession;
    if (!s || s.peer.identity !== peer.identity || s.addr.sessionVoiceId !== addr.sessionVoiceId ||
        s.addr.subjectId !== addr.subjectId || s.addr.sessionId !== addr.sessionId || s.addr.runId !== addr.runId) throw stale();
    return s;
  }
  #checkWarm(s: WarmSession) {
    this.#available(s.peer);
    if (s.closing || this.#warmSession !== s) throw new CancelledStart();
  }
  sessionOpen(peer: VoicePeer, req: V.VoiceSessionOpenRequest): Promise<V.VoiceSessionOpen> {
    this.#available(peer);
    if (req.subjectId !== this.deps.ids.subjectId || req.sessionId !== this.deps.ids.sessionId) throw stale();
    if (this.#warmSession || this.#capture || this.deps.visionBusy()) throw busy();
    const s: WarmSession = {
      addr: { subjectId: req.subjectId, sessionId: req.sessionId, runId: req.runId, sessionVoiceId: req.sessionVoiceId ?? randomUUID() },
      peer, microphoneOpened: false, seq: 0, bindings: new Map(), work: new Set(), ready: false, closing: false,
      release: () => {},
    };
    s.release = this.host.acquireCapture(peer, () =>
      this.#warmSession === s && s.ready && !s.microphoneOpened && !s.closing && !this.#closing && !this.#invalidating);
    this.#warmSession = s;
    s.removeDeparture = peer.onDeparture?.(() => { void this.#closeWarm(s, "leave").catch(() => {}); });
    this.#sessionState(s, "connecting");
    s.opened = this.#openWarm(s);
    return s.opened;
  }
  async #openWarm(s: WarmSession): Promise<V.VoiceSessionOpen> {
    try {
      await this.deps.units(s.addr.runId);
      this.#checkWarm(s);
      const manifest = await this.harness.snapshot(AnalysisManifestDoc, ctx);
      if (manifest?.runId !== s.addr.runId || !isFinalAnalysis(manifest)) throw stale();
      const { credential, profile } = await this.host.credential();
      this.#checkWarm(s);
      const stream = s.stream = new WarmDeepgramStream(profile, credential, {
        transcript: (utteranceId, segment, isFinal) => {
          const binding = s.bindings.get(utteranceId);
          if (binding && this.#warmSession === s && s.peer.live() && !this.#closing && !this.#invalidating)
            s.peer.send("voice:utteranceTranscript", { ...s.addr, unitId: binding.addr.unitId,
              utteranceId, eventSeq: ++s.seq, ...segment, isFinal });
        },
        sessionState: (state, code) => {
          if (state !== "streaming") s.active = undefined;
          s.ready = state === "warm" || state === "streaming";
          this.#sessionState(s, state, code);
          if (state === "disconnected" && !s.closing && !this.#closing && s.stream?.fault)
            this.report(s.stream.fault, "capture", s.addr.runId);
        },
      }, this.host.socket);
      s.done = stream.closed.then(released => {
        if (!released) this.#socketUnsafe = true;
        this.#releaseWarm(s);
        if (!released) throw new VoiceFault(E.VOICE_TIMEOUT);
      });
      void s.done.catch(fault => this.report(asVoiceFault(fault, E.VOICE_TIMEOUT), "capture", s.addr.runId));
      const ready = await stream.ready;
      if (!ready && !s.closing) throw stream.fault ?? new VoiceFault(E.VOICE_NETWORK);
      this.#checkWarm(s);
      if (!ready) throw new VoiceFault(E.VOICE_NETWORK);
      return { sessionVoiceId: s.addr.sessionVoiceId, sampleRateHz: C.sampleRateHz, channels: C.channels };
    } catch (error) {
      s.stream?.close("error");
      if (s.done) await s.done;
      else this.#releaseWarm(s);
      if (s.closing || error instanceof CancelledStart) throw new CancelledStart();
      throw error;
    }
  }
  #releaseWarm(s: WarmSession) {
    if (this.#warmSession !== s) return;
    s.removeDeparture?.();
    if (!this.#socketUnsafe) s.release();
    this.#warmSession = undefined;
  }
  async #closeWarm(s: WarmSession, reason: V.VoiceSessionClose["reason"]) {
    if (!s.closing && !s.closeFault && reason !== "idle" && reason !== "leave") {
      s.closeFault = s.stream?.fault ?? new VoiceFault(reason === "mic_denied" ? E.VOICE_PERMISSION :
        reason === "device_lost" ? E.VOICE_DEVICE : E.VOICE_PCM);
      this.report(s.closeFault, "capture", s.addr.runId);
    }
    s.closing = true;
    s.stream?.close(reason);
    await s.opened?.catch(() => {});
    await s.done;
    await Promise.allSettled([...s.work]);
  }
  async sessionClose(peer: VoicePeer, req: V.VoiceSessionClose): Promise<void> {
    // An automatic sleep may have won the race with the renderer's close.
    if (!this.#warmSession) return;
    await this.#closeWarm(this.#ownedSession(peer, req), req.reason);
  }
  async #binding(s: WarmSession, unitId: string, fresh = false): Promise<UtteranceBinding> {
    const addr = address({ ...s.addr, unitId });
    const generation = this.#unitGeneration.get(answerKey(addr)) ?? 0;
    const readGeneration = this.#readGeneration;
    const unit = await this.#unit(addr);
    if (unit.choice) throw stale();
    this.#checkWarm(s);
    if (readGeneration !== this.#readGeneration) throw stale();
    return { addr, unit, fresh, generation, readGeneration };
  }
  #watchUtterance(s: WarmSession, id: string, result: Promise<UtteranceResult>) {
    const binding = s.bindings.get(id)!;
    // Register on start, including transport-initiated maximum-duration cuts.
    const work = result.then(async settled => {
      if (settled.state === "failed") {
        if (!s.closing && !this.#closing) this.report(settled.fault, "capture", binding.addr.runId, binding.addr);
      } else if (settled.state === "finished" && settled.segments.length) {
        await this.#appendVoice(s.peer, binding, settled.segments);
      }
    }).catch(error => {
      if (this.#closing || this.#invalidating || !s.peer.live()) return;
      const fault = asVoiceFault(error, E.ANSWER_WRITE);
      this.report(fault, "voice:append", binding.addr.runId, binding.addr);
      this.#pipeline(s.peer, binding.addr, "failed", { code: fault.code });
    }).finally(() => {
      this.#utteranceWork.delete(work);
      s.work.delete(work);
      s.bindings.delete(id);
      if (s.active === id) s.active = undefined;
    });
    this.#utteranceWork.set(work, binding);
    s.work.add(work);
  }
  async holdStart(peer: VoicePeer, req: V.VoiceHoldStart): Promise<void> {
    const s = this.#ownedSession(peer, req);
    this.#checkWarm(s);
    // The renderer starts its one microphone graph before the first hold.
    // Subsequent holds reuse that graph without requesting another stream.
    s.microphoneOpened = true;
    const binding = await this.#binding(s, req.unitId, req.fresh);
    if (!s.stream || s.active || s.bindings.has(req.utteranceId) || this.#mutationUnits.has(answerKey(binding.addr))) throw busy();
    s.bindings.set(req.utteranceId, binding);
    s.active = req.utteranceId;
    try { this.#watchUtterance(s, req.utteranceId, s.stream.startUtterance(req.utteranceId)); }
    catch (error) { s.active = undefined; s.bindings.delete(req.utteranceId); throw error; }
  }
  holdChunk(peer: VoicePeer, req: V.VoiceHoldChunk) {
    const s = this.#ownedSession(peer, req);
    this.#checkWarm(s);
    if (!s.stream || s.active !== req.utteranceId) throw stale();
    s.stream.push(req.utteranceId, req.seq, req.pcm);
    return { ackSeq: req.seq };
  }
  async holdCut(peer: VoicePeer, req: V.VoiceHoldCut): Promise<V.VoiceHoldCutResult> {
    const s = this.#ownedSession(peer, req);
    this.#checkWarm(s);
    const next = req.nextUnitId ? await this.#binding(s, req.nextUnitId, req.nextFresh) : undefined;
    if (!s.stream || s.active !== req.utteranceId) throw stale();
    if (next && this.#mutationUnits.has(answerKey(next.addr))) throw busy();
    if (req.reason === "mic_denied" || req.reason === "device_lost" || req.reason === "error") {
      await this.#closeWarm(s, req.reason);
      return { utteranceId: req.utteranceId, state: "cancelled" };
    }
    if (next && req.nextUtteranceId) {
      if (s.bindings.has(req.nextUtteranceId)) throw stale();
      s.bindings.set(req.nextUtteranceId, next);
    }
    try {
      // Finalize is dispatched synchronously; the old result is already watched.
      void s.stream.cutUtterance(req.utteranceId, req.lastSeq, req.mode, req.nextUtteranceId);
      s.active = req.nextUtteranceId;
      if (next && req.nextUtteranceId) this.#watchUtterance(s, req.nextUtteranceId, s.stream.resultFor(req.nextUtteranceId));
    } catch (error) {
      if (req.nextUtteranceId) s.bindings.delete(req.nextUtteranceId);
      throw error;
    }
    return { utteranceId: req.utteranceId, state: req.mode === "cancel" ? "cancelled" : req.lastSeq === null ? "empty" : "committed" };
  }

  #pipeline(peer: VoicePeer, addr: V.AnswerAddress, state: V.VoicePipelineEvent["state"],
    details: Partial<Pick<V.VoicePipelineEvent, "revision" | "finalText" | "draftRevision" | "code">> = {}) {
    if (peer.live() && !this.#closing && !this.#invalidating)
      peer.send("voice:pipeline", { ...addr, eventSeq: ++this.#pipelineSeq, state, code: null, ...details });
  }
  #abortVoiceJob(job: QueuedVoiceUnit) {
    job.controller.abort();
    if (this.#activeVoiceJob === job && this.#format?.controller === job.controller) {
      this.#format.controller.abort();
      void this.#format.abortTask?.().catch(() => {});
    }
  }
  #cancelVoiceUnit(key: string) {
    this.#unitGeneration.set(key, (this.#unitGeneration.get(key) ?? 0) + 1);
    const queued = this.#voiceQueue.get(key);
    if (queued) { queued.controller.abort(); this.#voiceQueue.delete(key); }
    const active = this.#activeVoiceJob;
    if (active && answerKey(active.draft.addr) === key) this.#abortVoiceJob(active);
  }
  async #appendVoice(peer: VoicePeer, binding: UtteranceBinding, segments: V.SpokenSegment[]) {
    const { addr, generation, fresh } = binding, key = answerKey(addr);
    const current = () => this.#readGeneration === binding.readGeneration && (this.#unitGeneration.get(key) ?? 0) === generation;
    if (!current()) return;
    const spokenText = segments.map(s => s.text).join(" ").trim();
    if (!spokenText) return;
    // Abort the older job before waiting for the durable writer. Its commit
    // may already hold the writer while awaiting the schema policy.
    const activeAtSettlement = this.#activeVoiceJob;
    if (activeAtSettlement && answerKey(activeAtSettlement.draft.addr) === key) this.#abortVoiceJob(activeAtSettlement);
    const queuedAtSettlement = this.#voiceQueue.get(key);
    if (queuedAtSettlement) {
      queuedAtSettlement.controller.abort();
    }
    await this.#draftOperation(peer, addr, async check => {
      if (!current()) return;
      // The binding already passed source/run admission. The transaction
      // verifies the bound unit against durable documents even during teardown.
      const unit = binding.unit;
      if (!await this.deps.sourcesCurrent(addr.runId)) throw stale();
      if (!current()) return;
      const startFresh = fresh && this.#freshConsumed.get(key) !== generation;
      const active = this.#activeVoiceJob;
      if (active && answerKey(active.draft.addr) === key) this.#abortVoiceJob(active);
      const appended = await this.harness.commit(async tx => {
        const manifest = await tx.doc(AnalysisManifestDoc);
        const writable = await this.#writableInTx(tx, manifest, addr, unit, true);
        const saved = (await tx.doc(AnswerDoc, key, { runId: addr.runId, unitId: addr.unitId })).current;
        const cell = await tx.doc(AnswerDraftDoc, key, { runId: addr.runId, unitId: addr.unitId });
        check();
        if (!current()) return;
        const handwriting = saved?.inputBasis === "handwriting";
        const hasDraft = !!cell.text.trim();
        const baseText = startFresh ? "" : hasDraft ? cell.text : !handwriting ? saved?.finalText ?? "" : "";
        const baseSegments = startFresh ? [] : hasDraft ? cell.voice?.segments ?? [] : !handwriting ? saved?.segments ?? [] : [];
        const baseRaw = startFresh ? "" : hasDraft ? cell.voice?.raw ?? "" : !handwriting ? saved?.rawTranscript ?? "" : "";
        const text = [baseText, spokenText].filter(Boolean).join(" ");
        const mergedSegments = [...baseSegments, ...segments].map(s => ({
          segmentId: s.segmentId, text: s.text, language: s.language, languages: [...s.languages],
          words: s.words.map(w => ({ text: w.text, startMs: w.startMs, endMs: w.endMs, language: w.language })),
        }));
        const voice: SpokenDraft = {
          evidenceId: randomUUID(), raw: [baseRaw, spokenText].filter(Boolean).join(" "),
          segments: mergedSegments,
        };
        // Keep the same bounded evidence contract across repeated voice takes.
        if (text.length > C.maxText || voice.raw.length > C.maxText || voice.segments.length > C.maxSegments ||
            voice.segments.reduce((n, s) => n + s.words.length, 0) > C.maxWords) throw new VoiceFault(E.ANSWER_REVIEW);
        const structureRevision = draftStructureRevision(writable, manifest.questionSha256, manifest.extractionVersion === 4 || !!manifest.structure);
        if (cell.structureRevision !== structureRevision) { cell.structureRevision = structureRevision; cell.ink = []; }
        cell.revision++;
        cell.text = text;
        cell.voice = voice;
        return { text, voice, draftRevision: cell.revision, answerRevision: saved?.revision ?? 0, handwriting, structureRevision };
      }, ctx);
      if (!appended || !current()) return;
      if (startFresh) this.#freshConsumed.set(key, generation);
      const { text, voice, draftRevision, answerRevision, handwriting, structureRevision } = appended;
      if (this.#closing || this.#invalidating || !peer.live()) return;
      const draft: Draft = { addr, owner: peer.identity, draftId: randomUUID(), ...voice, basis: "spoken_final" };
      this.#drafts.set(key, draft);
      this.#restored.delete(key);
      const old = this.#voiceQueue.get(key);
      old?.controller.abort();
      const running = this.#activeVoiceJob;
      if (running && answerKey(running.draft.addr) === key) this.#abortVoiceJob(running);
      if (handwriting) {
        this.#voiceQueue.delete(key);
        this.#pipeline(peer, addr, "handwriting_conflict", { draftRevision });
        return;
      }
      this.#voiceQueue.set(key, { peer, draft, text, draftRevision, answerRevision, structureRevision, controller: new AbortController() });
      this.#pipeline(peer, addr, "queued", { draftRevision });
      this.#kickVoiceQueue();
    }, true);
  }
  #kickVoiceQueue() {
    if (this.#voiceDrain || this.#closing || this.#invalidating) return;
    const work = Promise.resolve().then(() => this.#drainVoiceQueue());
    this.#voiceDrain = work;
    void work.finally(() => {
      if (this.#voiceDrain === work) this.#voiceDrain = undefined;
      if (this.#voiceQueue.size) this.#kickVoiceQueue();
    }).catch(() => {});
  }
  async #drainVoiceQueue() {
    while (this.#voiceQueue.size && !this.#closing && !this.#invalidating) {
      const [key, job] = this.#voiceQueue.entries().next().value!;
      this.#voiceQueue.delete(key);
      this.#activeVoiceJob = job;
      const { peer, draft: d, text, draftRevision, answerRevision } = job;
      const check = () => {
        this.#available(peer);
        if (job.controller.signal.aborted || this.#activeVoiceJob !== job) throw interrupted();
      };
      try {
        check();
        this.#pipeline(peer, d.addr, "formatting", { draftRevision });
        const { assessment, target } = await this.#policy(d);
        if (!target) throw new VoiceFault(E.ANSWER_SCHEMA);
        check();
        if (this.#format || this.deps.visionBusy()) throw busy();
        d.review = { id: randomUUID(), text, assessment };
        const format = await this.#startFormat(peer, d, { ...d.addr, draftId: d.draftId, text,
          requestId: randomUUID(), reviewId: d.review.id }, job.controller);
        check();
        const unit = await this.#unit(d.addr);
        check();
        this.#pipeline(peer, d.addr, "saving", { draftRevision });
        const submission: V.SendAnswer = { ...d.addr, draftId: d.draftId, submissionId: randomUUID(),
          expectedRevision: answerRevision, submittedDraftRevision: draftRevision, reviewId: d.review.id,
          finalText: format.normalizedText, formatId: format.formatId, proceedWrong: assessment.status === "wrong" };
        const receipt = await this.#commitAnswer(peer, submission, hashPayload(submission), unit, "text", async () => {
          const policy = await this.#policy(d);
          check();
          if (policy.assessment !== assessment) throw new VoiceFault(E.ANSWER_REVIEW);
          return { rawTranscript: d.raw, segments: d.segments, normalizedText: format.normalizedText,
            finalText: format.normalizedText, formatId: format.formatId, language: { ...assessment, proceeded: assessment.status === "wrong" } };
        }, { job, check });
        this.#pipeline(peer, d.addr, "saved", { revision: receipt.revision, finalText: format.normalizedText, draftRevision: receipt.draftRevision });
      } catch (error) {
        if (!job.controller.signal.aborted && !this.#closing && !this.#invalidating && peer.live()) {
          const fault = asVoiceFault(error, E.ANSWER_WRITE);
          this.report(fault, "format", d.addr.runId, d.addr);
          this.#pipeline(peer, d.addr, "failed", { code: fault.code, draftRevision });
        }
      } finally {
        if (this.#activeVoiceJob === job) this.#activeVoiceJob = undefined;
      }
    }
  }

  #draftFor(peer: VoicePeer, addr: V.DraftAddress) {
    this.#available(peer);
    const key = answerKey(addr);
    const d = [this.#drafts.get(key), this.#restored.get(key)].find(d => d?.draftId === addr.draftId);
    if (!d || !same(d.addr, addr) || d.owner !== peer.identity || d.draftId !== addr.draftId) throw stale();
    return d;
  }
  async #policy(d: Draft) {
    const { language, digest, unavailable } = await this.host.policy(d.addr.subjectId);
    if (unavailable === "invalid" && this.#activeVoiceJob?.draft !== d) {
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
    if (!existing && (this.#manualUnitBusy(req) || this.#mutationUnits.has(answerKey(req)))) throw busy();
    return this.#unitMutation(peer, req, async () => {
      textRequired(req.text);
      const d: Draft = existing ? this.#draftFor(peer, existing) : {
        addr: address(req), owner: peer.identity, draftId: randomUUID(), segments: [], raw: "", basis: "typed_only",
      };
      if (this.#manualUnitBusy(req)) throw busy();
      if ((await this.#unit(req)).choice) throw stale();
      const { assessment } = await this.#policy(d);
      this.#available(peer);
      if (this.#manualUnitBusy(req)) throw busy();
      if (existing) {
        if (this.#draftFor(peer, existing) !== d) throw stale();
      } else this.#drafts.set(answerKey(req), d);
      d.review = { id: randomUUID(), text: req.text, assessment };
      return { draftId: d.draftId, assessment, policyDigest: assessment.policyDigest, formatId: d.normalized?.formatId ?? null, reviewId: d.review.id };
    });
  }
  #review(d: Draft, id: string, text: string, assessment: V.Assessment) {
    if (d.review?.id !== id || d.review.text !== text || d.review.assessment !== assessment) throw new VoiceFault(E.ANSWER_REVIEW);
  }
  send(peer: VoicePeer, req: V.SendAnswer): Promise<V.AnswerReceipt> {
    return this.#unitMutation(peer, req, async () => {
      textRequired(req.finalText);
      const unit = await this.#unit(req);
      const key = answerKey(req), digest = hashPayload(req);
      const duplicate = submissionReceipt(await this.harness.snapshot(AnswerDoc, key, ctx), req, digest);
      this.#available(peer);
      if (duplicate) return duplicate;
      if (this.#manualUnitBusy(req)) throw busy();
      const d = this.#draftFor(peer, req);
      const { assessment } = await this.#policy(d);
      return this.#commitAnswer(peer, req, digest, unit, "text", async () => {
        const current = await this.#policy(d);
        if (this.#manualUnitBusy(req)) throw busy();
        if (current.assessment !== assessment) throw new VoiceFault(E.ANSWER_REVIEW);
        if (this.#draftFor(peer, req) !== d) throw stale();
        this.#review(d, req.reviewId, req.finalText, assessment);
        if (req.formatId !== (d.normalized?.formatId ?? null) || (assessment.status === "wrong" && !req.proceedWrong)) throw new VoiceFault(E.ANSWER_REVIEW);
        return { rawTranscript: d.raw, segments: d.segments, normalizedText: d.normalized?.normalizedText ?? null, finalText: req.finalText,
          formatId: req.formatId, language: { ...assessment, proceeded: assessment.status === "wrong" && req.proceedWrong } };
      });
    });
  }

  saveChoice(peer: VoicePeer, req: V.SaveChoice) {
    return this.#unitMutation(peer, req, async () => {
      const unit = await this.#unit(req);
      if (!unit.choice || unit.structureRevision !== req.structureRevision ||
          (req.choice !== null && !availableChoices(unit.choice).includes(req.choice))) throw stale();
      if (this.#manualUnitBusy(req)) throw busy();
      const digest = createHash("sha256").update(JSON.stringify(["choice", req.choice, req.expectedRevision, req.structureRevision])).digest("hex");
      const receipt = await this.#commitAnswer(peer, req, digest, unit, req.choice === null ? "clear-choice" : "choice", async () => ({
        inputBasis: "choice", choiceRevision: choiceAnswerRevision(unit), finalText: req.choice ?? "",
        rawTranscript: "", segments: [], normalizedText: null, formatId: null, language: null,
      }));
      return { unitId: receipt.unitId, revision: receipt.revision, answered: req.choice !== null };
    });
  }

  async #commitAnswer(peer: VoicePeer, req: Submission, digest: string, unit: GradableUnit, modality: "text" | "ink" | "choice" | "clear-choice", content: () => Promise<Pick<V.StoredAnswer, "rawTranscript" | "segments" | "normalizedText" | "finalText" | "formatId" | "language" | "inputBasis" | "handwritingImage" | "choiceRevision">>, strictDraft?: { job: QueuedVoiceUnit; check: () => void }): Promise<V.AnswerReceipt> {
    let clearedVoice: string | undefined;
    const choice = modality === "choice" || modality === "clear-choice";
    // Wait only for the read-only startup snapshot. Check again after every
    // await so a new batch cannot slip between capture and queuing this commit.
    for (let capture = this.deps.gradingCapture?.(); capture; capture = this.deps.gradingCapture?.())
      await capture.catch(() => {});
    const receipt = await this.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      const target = await this.#writableInTx(tx, manifest, req, unit);
      if (!!target.choice !== choice) throw stale();
      const cell = await tx.doc(AnswerDoc, answerKey(req), { runId: req.runId, unitId: req.unitId });
      this.#available(peer);
      const retry = submissionReceipt(cell, req, digest);
      if (retry) return retry;
      // Legacy manual repairs could leave a written answer under a restored
      // MCQ. Only an explicit clear may replace that older modality.
      if (modality !== "clear-choice" && cell.current && (cell.current.inputBasis === "choice") !== choice)
        throw new VoiceFault(E.ANSWER_CONFLICT);
      if ((cell.current?.revision ?? 0) !== req.expectedRevision) throw new VoiceFault(E.ANSWER_CONFLICT);
      const strictCell = strictDraft ? await tx.doc(AnswerDraftDoc, answerKey(req), { runId: req.runId, unitId: req.unitId }) : undefined;
      if (strictCell && (strictCell.text !== strictDraft!.job.text ||
          strictCell.voice?.evidenceId !== strictDraft!.job.draft.evidenceId ||
          strictCell.structureRevision !== strictDraft!.job.structureRevision || cell.current?.inputBasis === "handwriting"))
        throw new VoiceFault(E.ANSWER_CONFLICT);
      const revision = req.expectedRevision + 1;
      const current = await content();
      this.#available(peer);
      strictDraft?.check();
      cell.current = { ...current, runId: req.runId, unitId: req.unitId, revision, submissionId: req.submissionId, answered: !choice || !!current.finalText, committedAt: Date.now() };
      let draftRevision: number | undefined;
      if (req.submittedDraftRevision !== undefined) {
        const draft = strictCell ?? await tx.doc(AnswerDraftDoc, answerKey(req), { runId: req.runId, unitId: req.unitId });
        if (strictCell || draft.revision === req.submittedDraftRevision) {
          if (modality === "text") {
            draft.text = "";
            clearedVoice = draft.voice?.evidenceId;
            delete draft.voice;
          } else draft.ink = [];
          draft.revision++;
        }
        draftRevision = draft.revision;
      }
      const draftReceipt = draftRevision === undefined ? {} : { draftRevision };
      cell.receipts.push({ submissionId: req.submissionId, digest, revision, ...draftReceipt });
      return { unitId: req.unitId, revision, answered: true as const, ...draftReceipt };
    }, ctx);
    if (clearedVoice) this.#forgetVoice(req, clearedVoice);
    return receipt;
  }

  saveHandwriting(peer: VoicePeer, req: V.HandwritingSave): Promise<V.AnswerReceipt> {
    return this.#unitMutation(peer, req, async () => {
      validateInk(req.pngBytes);
      const bytes = Buffer.from(new Uint8Array(req.pngBytes));
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const handwritingImage = { pngBase64: bytes.toString("base64"), sha256 };
      const unit = await this.#unit(req);
      const digest = createHash("sha256").update(JSON.stringify(["handwriting-image", req.expectedRevision, sha256,
        ...(req.submittedDraftRevision === undefined ? [] : [req.submittedDraftRevision])])).digest("hex");
      const duplicate = submissionReceipt(await this.harness.snapshot(AnswerDoc, answerKey(req), ctx), req, digest);
      this.#available(peer);
      if (duplicate) return duplicate;
      if (this.#manualUnitBusy(req) || this.deps.localSaveBusy()) throw busy();
      return this.#commitAnswer(peer, req, digest, unit, "ink", async () => {
        const policy = await this.host.policy(req.subjectId);
        if (this.#manualUnitBusy(req) || this.deps.localSaveBusy()) throw busy();
        return { inputBasis: "handwriting", handwritingImage, rawTranscript: "", segments: [], normalizedText: null, finalText: "", formatId: null,
          language: { status: "unassessed", basis: "typed_only", policyDigest: policy.digest, language: policy.language,
            totalWords: 0, taggedWords: 0, foreignWords: 0, proceeded: false } };
      });
    });
  }

  normalize(peer: VoicePeer, req: V.NormalizeAnswer): Promise<V.NormalizedAnswer> {
    const d = this.#draftFor(peer, req);
    if (this.busy || this.deps.visionBusy()) throw busy();
    return this.#startFormat(peer, d, req);
  }
  #startFormat(peer: VoicePeer, d: Draft, req: V.NormalizeAnswer, controller = new AbortController()): Promise<V.NormalizedAnswer> {
    const release = this.host.acquireFormat();
    const f = { controller, peer, addr: address(req), admitted: false, settled: false } as Formatting;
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
    const unit = await this.#unit(req);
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
        inspection.tasks.some(t => t.record.kind === AnalyzePageTask.definition.name || t.record.kind === AnalyzePageBatchTask.definition.name)) throw busy();
    this.#draftFor(f.peer, req);
    f.input = { runId: req.runId, unitId: req.unitId, draftId: req.draftId, requestId: req.requestId, ownerEpoch: this.#epoch, policyDigest: assessment.policyDigest };
    f.text = req.text;
    f.target = target;
    const id = await this.harness.commit(async tx => {
      this.#draftFor(f.peer, req);
      const current = await tx.doc(AnalysisManifestDoc);
      await this.#writableInTx(tx, current, req, unit);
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
      const d = this.#draftFor(f.peer, { ...this.deps.ids, runId: input.runId, unitId: input.unitId, draftId: input.draftId });
      await this.#unit(d.addr);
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
    if (this.#invalidating) return this.#invalidating;
    const c = this.#capture, f = this.#format, warm = this.#warmSession;
    if (c) c.cancelled = true; // stop capture lease synchronously before touching transport
    const work = Promise.resolve().then(async () => {
      if (warm) await this.#closeWarm(warm, "leave");
      c?.stream?.cancel();
      await c?.done.catch(() => {});
      if (this.#socketUnsafe) throw new VoiceFault(E.VOICE_TIMEOUT);
      for (const job of this.#voiceQueue.values()) job.controller.abort();
      this.#voiceQueue.clear();
      if (this.#activeVoiceJob) this.#abortVoiceJob(this.#activeVoiceJob);
      if (f) {
        f.controller.abort();
        try { await f.abortTask?.(); }
        finally { await f.done.catch(() => {}); }
      }
      await this.#voiceDrain;
      await Promise.allSettled([...this.#utteranceWork.keys()]);
      await Promise.allSettled([...this.#reads, ...this.#mutations, ...this.#draftOperations]);
      if (this.#formatUnsafe) throw new VoiceFault(E.ANSWER_WRITE);
      this.#drafts.clear();
      this.#restored.clear();
      this.#last = undefined;
      this.#unitGeneration.clear();
      this.#freshConsumed.clear();
    });
    this.#invalidating = work;
    return work.finally(() => { this.#invalidating = undefined; });
  }
}
