import { selection, type CaptureItem, type CapturePin } from "../anki-queue.js";
import type { AnkiSelection, AnkiSource } from "@shared/anki.js";
import type { ManifestDoc, PageDoc } from "./analysis-docs.js";
import { ManualSchemeDoc, repairKey } from "./manual-scheme.js";
import type { PracticeLocator } from "../practice-store.js";
/**
 * Per-session analysis service (contract §9, §16b; owner §4).
 *
 * This is the only object the IPC layer talks to. It owns, per session:
 *
 * - the **Harness** over that session's SQLite file (one per open session, contract §16b);
 * - the **runner** for at most one live run;
 * - the **bitmap broker** that accepts renderer-supplied page images.
 *
 * It exists so the IPC handlers stay thin and validation lives in one place: every
 * request that reaches this service has already had its IDs checked by `assertId` in the
 * caller, and every argument is re-checked against live state here rather than trusted.
 *
 * Two product rules are enforced *here* rather than in the UI, because the UI is a
 * courtesy and this is the control (docs/architecture.md):
 *
 * - a bitmap is refused for a page outside the run's selected range;
 * - a bitmap is refused when its size is over `imageBytesCap` (owner §15b.6).
 */

import { createHash, randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { ConversationId, Harness, Tx } from "@earendil-works/pi-durable";
import type { ExtractionVersion, StructureSummary } from "@shared/analysis.js";
import { StructureCallFault, type PaperStructureCaller } from "./paper-structure-caller.js";
import { canRetryStructureRecord, PaperStructureDoc, PaperStructureTask, paperStructureKey, type PaperStructureLive, type PaperStructureRecord } from "./paper-structure-task.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import { quarantineStructure } from "./paper-structure-validation.js";
import type { AssembledStructure } from "./paper-structure-types.js";
import { reconcileStructure, projectReviewRegions, type StructureManifest } from "./structure-projection.js";
import type {
  ActivePageKeyLists,
  ActivePageKeys,
  AgentLogPage,
  AnalysisStatus,
  PageAnalysis,
  PageMapState,
  PaperSlot,
  SlowPageKeyLists,
} from "@shared/analysis.js";
import type { AnalysisImageFormat } from "@shared/analysis-preferences.js";

import {
  ANALYSIS_CONFIG,
  normalizeAnalysisEncoding,
  resolveAnalysisEncodingProfile,
  type AnalysisEncodingName,
} from "./analysis-config.js";
import { createRealHarness, SessionHarnessManager } from "./harness-manager.js";
import { openSessionLog, validateAgentLogRequest, type SessionLog } from "./session-log.js";
import type { LogShareSink } from "../router-host.js";
import { AnalysisManifestDoc, PageAnalysisDoc, GradableUnitDoc, RunStateDocToken } from "./analysis-docs.js";
import { AnalysisRunner, type RunClaim, type RunProgress } from "./analysis-runner.js";
import { BitmapBroker, BitmapRejected, type BitmapAcceptance, type PageBitmap } from "./bitmap-broker.js";
import { computeStaleness, extractionVersionOf, pageDocKey, pageKeyFor, parsePageKey, usesObjectiveSchemePrompt } from "./run-manifest.js";
import { deriveAnalysis } from "./pairing.js";
import { projectCommittedUnits } from "./structure-projection.js";
import { availableChoices, correctnessOnly, eligibleLocalChoice, isChoice, isUnitKey, type GradableUnit } from "@shared/gradable-unit.js";
import type { PairingCoverage, PairingReason, PairingResult, PairingStatus } from "@shared/pairing.js";
import { sameSchema } from "./schema-context.js";
import type { ParsedSchema } from "./schema-parser.js";
import { exists, readJson, sha256File } from "../fs.js";
import type { PageTaskDeps } from "./page-task.js";
import { createPageModelCaller } from "./page-model-caller.js";
import { registerPageTaskDeps, unregisterPageTaskDeps } from "./analysis-host.js";
import { join } from "node:path";
import { assertId, sessionDir, sessionFile } from "../paths.js";
import type { AppPaths } from "../paths.js";
import { log } from "../logger.js";
import { E, appError } from "@shared/errors.js";
import { AnswerService, type VoiceHost } from "../voice/answer-service.js";
import { createFormatterTask } from "../voice/formatter-task.js";
import { VoiceFault } from "../voice/voice-config.js";
import { createGraderTask, GradeService, type GradeHost } from "../grading/grade-task.js";
import { GradeFault, type DiagramLink, type LinkedDiagram } from "../grading/grader.js";
import { activeScheme, isFinalAnalysis, parseSchemeReply, repairError, saveScheme, validatePieces, validateSchemeContent } from "./manual-scheme.js";
import { activeQuestionRepairs, checkQuestionCollision, parseQuestionReply, printedId, questionRegions, sameQuestionScope, validateQuestionContent } from "./manual-question.js";
import type { QuestionApply, QuestionRead, QuestionPreview, QuestionRepairAddress, ManualQuestion, QuestionContent, SchemeApply, SchemeRead, SchemePreview, SchemeRegion } from "@shared/analysis.js";
import type { AnswerAddress, StoredAnswer } from "@shared/voice.js";
import type { PracticeSaveRequest, PracticeSnapshot } from "@shared/practice.js";
import type { SessionSummary } from "@shared/types.js";
import { SubjectStore } from "../subject-store.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { ankiRegions, assertPracticeStructure, captureEvidence, captureAssets, cropSourceImage, originalGradeSeed, practiceDigest, stableQuestionLocator } from "./practice-capture.js";
import { countPdfPages } from "./pdf-page-count.js";
import { matchesBitmapHeader } from "./bitmap-header.js";

/**
 * One `analysis:progress` payload (contract §9).
 *
 * Declared here rather than in `@shared/ipc.ts` because the sink is main-internal; the wire
 * shape is the contract's `IpcRequest<"analysis:progress">`, and `analysis-ipc.ts` is what maps
 * this into it. Keeping them apart means the service cannot accidentally publish the pairing
 * fields it does not own.
 */
export interface ProgressEvent {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly seq: number;
  readonly status: string;
  readonly pagesDone: number;
  readonly pagesTotal: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly currentPageKey: string | null;
  readonly currentPageKeys: Readonly<Record<PaperSlot, string | null>>;
  readonly activePageKeysBySlot?: ActivePageKeyLists;
  readonly settledPage: RunProgress["settledPage"];
  readonly remainingPages: RunProgress["remainingPages"];
  readonly eta: RunProgress["eta"];
  readonly slowPages: RunProgress["slowPages"];
  readonly slowPageKeys?: SlowPageKeyLists;
  readonly structureState?: RunProgress["structureState"];
  readonly pairing: PairingStatus;
  readonly pairingReasons: readonly PairingReason[];
  readonly pairingCoverage: PairingCoverage;
}

/**
 * The host pieces the session service does **not** own.
 *
 * `caller` and `requestBitmap` are deliberately absent: this service creates the model
 * caller (so the credential stays in its closure) and the bitmap broker (so a renderer
 * submission is paired with a waiting request). Everything else comes from the caller.
 */
export type PartialPageTaskDeps = Omit<
  PageTaskDeps,
  "caller" | "requestBitmap"
> & {
  /**
   * Optional caller override.
   *
   * The product passes none and gets the real pi-ai caller. Tests and local probes pass one so
   * the same wiring can run with a fake, which is what makes the lifecycle tests exercise the
   * real runner instead of a parallel harness.
   */
  readonly caller?: PageTaskDeps["caller"];
};

export interface OpenSessionInput {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly deps: PartialPageTaskDeps;
  /** Resolve the vision role at call time (contract §14). */
  readonly resolveTarget: PageTaskDeps["resolveTarget"];
  readonly resolveApiKey: (providerId: string) => Promise<string | null>;
  /** Main owns scheduling; the renderer never supplies a Context. */
  readonly context?: Context;
  readonly background?: boolean;
  readonly prepareStructure?: () => Promise<PaperStructureCaller>;
}

/**
 * What the analysis service needs beyond the lifecycle guard.
 *
 * The Harness itself is owned by `SessionHarnessManager` (the reviewed Gate 3a guard), so
 * opening, shared shutdown, failed-close protection and close-before-delete are its
 * responsibility and not re-implemented here — the review found the first version had
 * bypassed it and could open one session twice.
 */
class ChangedCapture extends Error {}
const captureHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const paperIdentity = (m: ManifestDoc) => captureHash([m.runId, m.questionSha256, m.schemeSha256,
  m.pageRanges, m.pageKeys, m.schemaSnapshot?.digest, m.structure?.inputDigest, m.paperType]);

interface SessionExtras {
  /**
   * The guard's live handle.
   *
   * A getter, not a stored field: the guard owns the lifecycle, so a stale copy could outlive
   * a close. Reading it always asks the guard.
   */
  readonly harness: Harness;
  readonly conversationId: ConversationId;
  readonly runner: AnalysisRunner;
  readonly broker: BitmapBroker;
  analysisEncoding: AnalysisImageFormat;
  /** Pages the live run selected, so a bitmap outside them is refused. */
  selected: ReadonlySet<string>;
  /**
   * The page ranges the user CURRENTLY has selected, which may differ from the ones the
   * stored analysis was made with.
   *
   * Staleness compares these against the manifest's recorded ranges (review round 2, finding
   * 3). Comparing the manifest to itself was a tautology, so a range change was never
   * detected.
   */
  pageRanges: { question: string | null; scheme: string | null };
  /**
   * Work admissions currently authorised for this session.
   *
   * Round 5, finding 2: a retry checked `closing`/`isRunning`, then awaited snapshots and PDF
   * hashes, and only afterwards changed the selection and started. A shutdown beginning inside
   * that await window found nothing to refuse, so admission and teardown could interleave.
   *
   * Admission now RESERVES synchronously, re-checks after every await, and releases in a
   * `finally`. Closing refuses to begin while a reservation is held, so the two cannot overlap.
   */
  admissions: number;
  /** Anki reads reserve the paper against replacement, but can share it with foreground answers. */
  ankiReads: number;
  /** Detects admission entry/release even when the count returns to zero during a read. */
  admissionRevision: number;
  /** Set the moment a close/delete begins, BEFORE any wait.
   *
   * Round 4, finding 3: `close` awaited runner idle before anything marked the session as
   * closing, and `open`/`#requireOpen` kept accepting callers throughout that window, so new
   * work could be admitted into a session that was already shutting down. A boolean set
   * synchronously closes that window without introducing another await.
   */
  closing: boolean;
  /** The one shutdown operation, published before it is awaited so late callers join it. */
  shutdown?: Promise<void>;
  /** Replaced when a read-only open is upgraded to a real analysis host. */
  deps: PageTaskDeps;
  prepareStructure?: () => Promise<PaperStructureCaller>;
  structureCaller?: PaperStructureCaller;
  structureLive?: PaperStructureLive;
  explicitStructureRetry?: boolean;
  /** The private session log, attached per session (contract §20; decisions §20.7). */
  sessionLog: SessionLog;
  voice?: AnswerService;
  voiceRecovered?: Promise<void>;
  voiceReady?: boolean;
  grading?: GradeService;
  gradingReady?: boolean;
}

const legacySchemeRevision = (unit: GradableUnit) => createHash("sha256").update(JSON.stringify(unit)).digest("hex");

export function gradingNoticeTitle(printedLabel?: string | null): string {
  const label = printedLabel?.trim();
  return label ? `Grading incomplete: ${label}` : "Grading incomplete";
}

export function gradingReviewNotice(localChoiceReview?: string): string {
  return localChoiceReview ? `Your answer is saved. ${localChoiceReview}`
    : "Your answer is saved. The marking scheme and answer need review before marks can be awarded.";
}

export class SessionAnalysisService {
  /** Extras keyed like the guard. The guard owns the handle; this owns the run state. */
  readonly #sessions = new Map<string, SessionExtras>();

  /**
   * Sessions whose open is in progress, claimed before the first await.
   *
   * Presence here means "another caller is opening this session". Without it, two overlapping
   * opens both saw an empty map and both reported `opened: true` (review finding 4).
   */
  readonly #opening = new Map<string, Promise<void>>();
  readonly #estimates = new Map<string, string>();
  readonly #lifecycle = new Map<string, Promise<void>>();
  readonly #departures = new Map<string, number>();
  #closeAllWork?: Promise<void>;
  #permanentShutdown = false;
  get #shuttingDown() { return this.#permanentShutdown || !!this.#closeAllWork; }

  // One foreground paper visit in this single-window app. Background status probes
  // and arbitrary log reads must never select a paper or open its database.
  #logVisit?: { key: string; senderId: number; ready: boolean };
  #repairReads = new Map<string, AbortController>();
  #questionPreviews = new Map<string, { visit: object; address: QuestionRepairAddress; previewId: string; binding: string; evidence: Pick<ManualQuestion, "regions" | "stimulusRegions" | "answerSpaceRegions" | "requiresVisualGrading" | "contextComplete">; content: QuestionContent }>();
  #repairPreviews = new Map<string, { visit: object; address: AnswerAddress; previewId: string; regions: SchemeRegion[]; binding: string; requiresVisualGrading: boolean }>();
  #practiceRaster = new Map<string, {runId: string; pages: ReadonlySet<string>}>();
  #gradeRaster = new Map<string, {runId: string; pages: ReadonlySet<string>}>();
  #practiceGradeReads = new Set<string>();

  /** Resolve the exact same saved-card identity without asking for page rasters. */
  async withPracticeLocator<T>(request: AnswerAddress, senderId: number, read: (identity: PracticeLocator) => Promise<T>|T): Promise<T> {
    const initial = this.#repairVisit(request,senderId);
    return this.withLifecycle(request.subjectId,request.sessionId,async () => {
      const {subjectId,sessionId,runId,unitId} = request;
      const {extras,visit} = this.#repairVisit(request,senderId);
      if (visit !== initial.visit || extras !== initial.extras || extras.runner.isRunning || extras.admissions > extras.ankiReads || extras.grading?.busy) throw repairError("Finish the current paper operation before looking up a saved card.");
      // This is a passive lookup. The lifecycle queue protects source identity
      // without reserving exclusive work or rejecting concurrent answer/grade reads.
      const manifest = await extras.harness.snapshot(AnalysisManifestDoc,this.#context);
      if (!manifest || manifest.runId !== runId || !manifest.questionSha256 || !isFinalAnalysis(manifest) || (await this.#staleVerdict(subjectId,sessionId)).stale) throw repairError("The selected question is not settled.");
      const unit = await this.readUnit(subjectId,sessionId,unitId);
      if (!unit || unit.runId !== runId) throw repairError("The selected question is unavailable.");
      const pages: import("./analysis-docs.js").PageDoc[] = [];
      for (const pageKey of new Set(manifest.extractionVersion === 4 ? manifest.pageKeys : unit.fragments.map(f => f.pageKey))) {
        const page = await this.#readPageDoc(extras,runId,pageKey,this.#context);
        if (page?.runId === runId && (page.status === "committed" || manifest.extractionVersion === 4)) pages.push(page);
      }
      assertPracticeStructure(manifest,pages,unit);
      if (this.#repairVisit(request,senderId).visit !== visit || (await this.#staleVerdict(subjectId,sessionId)).stale) throw repairError("The selected question changed.");
      return await read({practiceSubjectKey:subjectId,questionSha256:manifest.questionSha256,locator:stableQuestionLocator(unit,pages),
        source:manifest.extractionVersion === 4 ? {sessionId,runId,unitId} : undefined});
    });
  }

  async admitAnki(input: AnkiSelection, senderId: number, save: (pins: CapturePin[]) => Promise<number>) {
    const rows = selection(input);
    // Authenticate synchronously. A later normal departure queues behind this
    // metadata read, even if it immediately clears the foreground visit.
    const { extras, key } = this.#repairVisit(rows[0]!, senderId);
    return this.withLifecycle(input.subjectId, input.sessionId, async () => {
      if (this.#sessions.get(key) !== extras || extras.closing || extras.runner.isRunning ||
          this.#pdfMutations.has(key) || extras.voice?.busy || extras.grading?.busy ||
          extras.admissions > extras.ankiReads) throw repairError("Paper busy.");
      extras.admissions++; extras.ankiReads++; extras.admissionRevision++;
      try {
        const manifest = await extras.harness.snapshot(AnalysisManifestDoc, this.#context);
        if (!manifest || manifest.runId !== input.runId || !manifest.questionSha256 || !isFinalAnalysis(manifest))
          throw repairError("Finish analysis before flagging.");
        const paper = paperIdentity(manifest);
        const pins = await Promise.all(rows.map(async row => {
          const { content, answer } = await this.#ankiPin(extras, manifest, row);
          return { ...row, paper, content, revision: answer?.revision ?? null };
        }));
        return await save(pins);
      } finally { extras.admissions--; extras.ankiReads--; extras.admissionRevision++; }
    });
  }

  async #ankiPin(extras: SessionExtras, manifest: ManifestDoc, address: AnswerAddress) {
    const { runId, unitId } = address;
    const [scheme, saved] = await Promise.all([
      extras.harness.snapshot(ManualSchemeDoc, repairKey(runId, unitId), this.#context),
      extras.harness.snapshot(AnswerDoc, answerKey(address), this.#context),
    ]);
    const base = manifest.extractionVersion === 4
      ? manifest.structure?.projection?.units.find(u => u.unitId === unitId)
      : await extras.harness.snapshot(GradableUnitDoc, runId + "/" + unitId, this.#context);
    const repair = manifest.questionRepairs?.[unitId];
    if (manifest.removedUnitIds?.includes(unitId) || (!base && !repair)) throw new ChangedCapture();
    return { content: captureHash([base, repair, scheme?.correction]), answer: saved?.current ?? null };
  }

  #ankiActive?: { key: string; controller: AbortController; reserved: boolean; id: string };
  #ankiCache?: { key: string; batch: string; paper: string; pages: PageDoc[]; pixels: Map<string, PageBitmap>;
    schema: ParsedSchema | null; schemaId: string | null; projection: string; units: GradableUnit[] };
  #ankiExpiry?: ReturnType<typeof setTimeout>;

  hasActiveCapture(subjectId: string, sessionId: string) {
    return this.#ankiActive?.key === this.#key(subjectId, sessionId);
  }
  releaseCaptureSession?: (subjectId: string, sessionId: string) => void;
  interruptCapture() {
    this.#ankiActive?.controller.abort();
    this.releaseCapture();
  }
  releaseCapture() {
    clearTimeout(this.#ankiExpiry);
    this.#ankiCache = undefined;
  }

  async consumeAnki(item: CaptureItem, authorize: () => void, project: (s: PracticeSnapshot, a: StoredAnswer | null) => AnkiSource) {
    const { subjectId, sessionId } = item;
    const key = this.#key(subjectId, sessionId);
    if (this.#ankiActive || this.#departures.has(key) || this.#shuttingDown) return "busy" as const;
    const controller = new AbortController();
    this.#ankiActive = { key, controller, reserved: false, id: item.id };
    const active = this.#ankiActive;
    clearTimeout(this.#ankiExpiry);
    try {
      const extras = await this.withLifecycle(subjectId, sessionId, async () => {
        authorize();
        if (!this.#sessions.has(key)) {
          if (!await this.hasStoredAnalysis(subjectId, sessionId) || !await exists(sessionFile(this.paths,subjectId,sessionId)))
            throw new ChangedCapture();
          await this.ensureOpenForRead(subjectId, sessionId, true);
        }
        const session = this.#sessions.get(key);
        if (!session || session.closing || session.admissions || session.runner.isRunning || session.voice?.busy ||
            session.grading?.busy || this.#pdfMutations.has(key) || this.#repairReads.has(key) || this.#departures.has(key)) return;
        active.reserved = true;
        session.admissions++; session.ankiReads++; session.admissionRevision++;
        return session;
      });
      if (!extras) return "busy" as const;
      // The reservation excludes paper replacement and repairs. Never hold the lifecycle
      // queue while waiting for the renderer to return pixels or save the copy.
      const check = () => {
        controller.signal.throwIfAborted();
        authorize();
        if (extras.closing || this.#departures.has(key) || this.#shuttingDown) throw Error("Interrupted");
      };
      return await this.#captureSnapshot(item, key, extras, check, project, item);
    } catch (error) {
      if (controller.signal.aborted || this.#shuttingDown || this.#departures.has(key)) return "busy" as const;
      return error instanceof ChangedCapture ? "changed" as const : "failed" as const;
    } finally {
      this.#ankiActive = undefined;
      this.releaseCaptureSession?.(subjectId, sessionId);
      if (controller.signal.aborted || this.#shuttingDown) this.releaseCapture();
      else if (this.#ankiCache) this.#ankiExpiry = setTimeout(() => this.releaseCapture(), 10000);
    }
  }

  hasForegroundVisit(subjectId: string, sessionId: string, senderId: number): boolean {
    const key = this.#key(subjectId, sessionId);
    const visit = this.#logVisit;
    const extras = this.#sessions.get(key);
    return !!visit?.ready && visit.key === key && visit.senderId === senderId && !!extras && !extras.closing &&
      !this.#shuttingDown && !this.#departures.has(key) && !this.#pdfMutations.has(key);
  }

  /** Keep the exact current source alive and idle through the caller's durable commit. */
  async withPracticeSnapshot<T>(request: PracticeSaveRequest, senderId: number, commit: (snapshot: PracticeSnapshot) => Promise<T> | T,
    sharedPixels?: { paper?: string; pixels: Map<string, PageBitmap> }): Promise<T> {
    const initial = this.#repairVisit(request, senderId);
    return this.withLifecycle(request.subjectId, request.sessionId, async () => {
      const ensureVisit = () => {
        const current = this.#repairVisit(request, senderId);
        if (current.visit !== initial.visit || current.extras !== initial.extras || current.extras.runner.isRunning || current.extras.voice?.busy || current.extras.grading?.busy || this.#repairReads.has(current.key)) throw repairError("Finish the current paper operation before saving a practice card.");
      };
      ensureVisit();
      const { key, extras } = initial;
      if (extras.admissions) throw repairError("Finish the current paper operation before saving a practice card.");
      extras.admissions++; extras.admissionRevision++;
      return this.#captureSnapshot(request, key, extras, ensureVisit, commit, undefined, sharedPixels);
    });
  }

  async #captureSnapshot<T>(request: PracticeSaveRequest, key: string, extras: SessionExtras, ensureVisit: () => void,
    commit: (snapshot: PracticeSnapshot, answer: StoredAnswer | null) => Promise<T> | T, item?: CaptureItem,
    sharedPixels?: { paper?: string; pixels: Map<string, PageBitmap> }): Promise<T> {
    const {subjectId,sessionId,runId,unitId} = request;
    try {
      ensureVisit();
      const manifest = await extras.harness.snapshot(AnalysisManifestDoc,this.#context);
      if (!manifest || manifest.runId !== runId || !manifest.questionSha256 || !isFinalAnalysis(manifest) || (await this.#staleVerdict(subjectId,sessionId,undefined,undefined,manifest)).stale) {
        if (item) throw new ChangedCapture();
        throw repairError("Finish analysis of the current question paper before saving.");
      }
      const verify = async (current: ManifestDoc, item: CaptureItem) => {
        if (paperIdentity(current) !== item.paper || !isFinalAnalysis(current)) throw new ChangedCapture();
        const { content, answer } = await this.#ankiPin(extras, current, item);
        if (content !== item.content || (answer?.revision ?? null) !== item.revision) throw new ChangedCapture();
        return answer;
      };
      if (item) await verify(manifest, item);
      const cache = item && this.#ankiCache?.key === key && this.#ankiCache.batch === item.batch && this.#ankiCache.paper === item.paper ? this.#ankiCache : undefined;
      const pages: PageDoc[] = cache?.pages ?? [];
      if (!cache) for (const pageKey of manifest.pageKeys) {
        const page = await this.#readPageDoc(extras,runId,pageKey,this.#context);
        if (page?.runId === runId && (page.status === "committed" || manifest.extractionVersion === 4)) pages.push(page);
      }
      const projection = item ? captureHash([manifest.structure?.projection, manifest.questionRepairs, manifest.removedUnitIds]) : "";
      const units = item ? cache?.projection === projection ? cache.units :
        (await projectCommittedUnits(manifest, pages.filter(p => p.status === "committed"), extras.harness, this.#context)).units : [];
      const unit = item ? units.find(u => u.unitId === unitId) : await this.readUnit(subjectId,sessionId,unitId);
      if (!unit || unit.runId !== runId) {
        if (item) throw new ChangedCapture();
        throw repairError("The selected question is no longer available.");
      }
      assertPracticeStructure(manifest,pages,unit);
      const questionKeys = manifest.pageKeys.filter(k => k.startsWith("q:"));
      const schemeKeys = manifest.pageKeys.filter(k => k.startsWith("s:"));
      const schemeComplete = !!manifest.schemeSha256 && schemeKeys.length > 0 && schemeKeys.every(k => pages.some(p => p.pageKey === k && p.slot === "scheme"));
      const manualPageCount = request.regions === undefined ? undefined : await countPdfPages(join(sessionDir(this.paths,subjectId,sessionId),"question.pdf")) ?? undefined;
      const subject = await new SubjectStore(this.paths).get(subjectId);
      const session = await readJson<SessionSummary|null>(sessionFile(this.paths,subjectId,sessionId),null);
      if (!subject || !session || session.id !== sessionId || session.subjectId !== subjectId) throw repairError("The original subject or session is unavailable.");
      const loadCurrentSchema = () => subject.settings.schemaId && this.gradeHost ? this.gradeHost.grader.load(subject.settings.schemaId).then(s => s.schema).catch(() => null) : Promise.resolve(null);
      const loadedSchema = cache && cache.schemaId === subject.settings.schemaId ? cache.schema : await loadCurrentSchema();
      if (sharedPixels) {
        const paper = paperIdentity(manifest);
        if (sharedPixels.paper !== paper) { sharedPixels.pixels.clear(); sharedPixels.paper = paper; }
      }
      const pixels = cache?.pixels ?? sharedPixels?.pixels ?? new Map<string, PageBitmap>();
      if (item) this.#ankiCache = { key, batch: item.batch, paper: item.paper, pages, pixels, schema: loadedSchema,
        schemaId: subject.settings.schemaId, projection, units };
      const pinned = manifest.schemaSnapshot;
      const matchingSchema = !!pinned && !!loadedSchema && pinned.schemaId === subject.settings.schemaId &&
        pinned.schemaId === loadedSchema.schemaId && pinned.digest === loadedSchema.digest && pinned.language === loadedSchema.language;
      const schemaVisionGrading = pinned?.visionGrading === true;
      const evidence = captureEvidence(unit,pages,questionKeys,manifest.extractionVersion === 4 || schemeComplete,request.regions,manualPageCount,manifest.pageRanges.question !== null,schemaVisionGrading);
      if (item) evidence.assets = ankiRegions(unit, pages);
      ensureVisit();
      this.#practiceRaster.set(key,{runId,pages:new Set(evidence.assets.map(a => a.pageKey))});
      const links = evidence.assets.map((a,i) => ({ pageKey: a.pageKey, figureId: a.figureId ?? `practice-region-${i}`,
        box: a.box, evidenceKind: a.evidenceKind }));
      const signal = item ? this.#ankiActive!.controller.signal : new AbortController().signal;
      const images = await this.#gradeBitmaps(extras, subjectId, sessionId, runId, links, signal, pixels);
      const assets = await captureAssets(evidence.assets,images);
      // GradeService.state recomputes the exact current input digest without dispatch.
      // Permit only this read while the source reservation is held; canStart still refuses
      // all grade admissions during capture. No seed is copied from an unverifiable row.
      let gradeRow;
      if (!item) {
        this.#practiceGradeReads.add(key);
        try { gradeRow = extras.gradingReady ? await extras.grading?.state(runId).then(s => s.rows.find(r => r.unitId === unitId && r.state === "committed")).catch(() => undefined) : undefined; }
        finally { this.#practiceGradeReads.delete(key); }
      }
      let answer: StoredAnswer | null;
      if (item) {
        const latest = await extras.harness.snapshot(AnalysisManifestDoc,this.#context);
        if (!latest || (await this.#staleVerdict(subjectId,sessionId,undefined,undefined,latest)).stale) throw new ChangedCapture();
        answer = await verify(latest, item);
        if (item.expectedGrade && (!answer || !await extras.grading?.matchesCapture(latest,
            pages.filter(p => p.status === "committed"), unit, answer, item.expectedGrade))) throw new ChangedCapture();
      } else {
        answer = (await extras.harness.snapshot(AnswerDoc,answerKey(request),this.#context))?.current ?? null;
        const latestUnit = await this.readUnit(subjectId,sessionId,unitId);
        if (JSON.stringify(latestUnit) !== JSON.stringify(unit) || (await this.#staleVerdict(subjectId,sessionId)).stale) throw repairError("The source changed during capture. Retry saving the card.");
        if (manifest.extractionVersion === 4) {
          const latestManifest = await extras.harness.snapshot(AnalysisManifestDoc,this.#context);
          if (!latestManifest || latestManifest.runId !== runId || !isFinalAnalysis(latestManifest) || latestManifest.structure?.inputDigest !== manifest.structure?.inputDigest) throw repairError("The source changed during capture. Retry saving the card.");
        }
        const latestSchema = await loadCurrentSchema();
        if (latestSchema?.digest !== loadedSchema?.digest || latestSchema?.language !== loadedSchema?.language || latestSchema?.schemaId !== loadedSchema?.schemaId) throw repairError("The schema changed during capture. Retry saving the card.");
      }
      const latestSubject = await new SubjectStore(this.paths).get(subjectId);
      if (JSON.stringify(latestSubject) !== JSON.stringify(subject)) throw repairError("The subject changed during capture. Retry saving the card.");
      // Answers can be submitted during the raster or grade check. Make the
      // pinned revision the last asynchronous check before synchronous projection.
      if (item) {
        const saved = await extras.harness.snapshot(AnswerDoc, answerKey(item), this.#context);
        if ((saved?.current?.revision ?? null) !== item.revision) throw new ChangedCapture();
      }
      ensureVisit();
      const verifiedChoice = eligibleLocalChoice(unit);
      const originalGrade = (matchingSchema || verifiedChoice) && gradeRow && gradeRow.revision === answer?.revision ? originalGradeSeed(gradeRow.grade) : null;
      const snapshot: Omit<PracticeSnapshot,"digest"> = {
        ...(manifest.extractionVersion === 4 ? {snapshotVersion:4 as const} : {}),
        practiceSubjectKey:subjectId,liveSubjectId:subjectId,subjectLabel:subject.name,settings:subject.settings,
        source:{subjectId,sessionId,runId,unitId,questionSha256:manifest.questionSha256,schemeSha256:manifest.schemeSha256,sessionLabel:session.name,locator:evidence.locator},
        unit:structuredClone(unit),stimuli:evidence.stimuli,assets,capture:evidence.capture,schemaDigest:matchingSchema ? loadedSchema.digest : null,schemaLanguage:matchingSchema ? loadedSchema.language : null,schemaVisionGrading,gradingBlock:evidence.gradingBlock ?? (!matchingSchema && !verifiedChoice ? "The analysis schema is missing, unavailable or changed. Reanalyse the paper and update this card." : null),originalGrade,
      };
      return await commit({...snapshot,digest:practiceDigest(snapshot)}, answer);
    } finally {
      this.#practiceRaster.delete(key);
      this.#practiceGradeReads.delete(key);
      if (item) extras.ankiReads--;
      extras.admissions -= 1; extras.admissionRevision += 1;
    }
  }

  #repairVisit(address: AnswerAddress, senderId: number) {
    if (!address || typeof address.runId !== "string" || !address.runId || address.runId.length > 128 || !isUnitKey(address.unitId)) throw repairError("Invalid question address.");
    const key = this.#key(assertId(address.subjectId, "subjectId"), assertId(address.sessionId, "sessionId"));
    const visit = this.#logVisit;
    const extras = this.#sessions.get(key);
    if (!visit?.ready || visit.key !== key || visit.senderId !== senderId || !extras || extras.closing || this.#shuttingDown || this.#departures.has(key) || this.#pdfMutations.has(key)) throw repairError("The current paper is unavailable.");
    return { key, visit, extras };
  }
  async #repairTarget(address: AnswerAddress, senderId: number) {
    const current = this.#repairVisit(address, senderId);
    const manifest = await current.extras.harness.snapshot(AnalysisManifestDoc, this.#context);
    if (!manifest || manifest.runId !== address.runId || !manifest.questionSha256 || !isFinalAnalysis(manifest) || current.extras.runner.isRunning || (await this.#staleVerdict(address.subjectId, address.sessionId)).stale) throw repairError("Finish analysis of the current source PDFs before editing the marking scheme.");
    if (await this.#schemaChanged(address.subjectId, manifest.schemaSnapshot)) throw repairError("The schema context changed. Start a fresh analysis.");
    const unit = await this.readUnit(address.subjectId, address.sessionId, address.unitId);
    if (!unit?.fragments.length || unit.runId !== address.runId || this.#repairVisit(address, senderId).visit !== current.visit) throw repairError("The selected question is no longer available.");
    // A page Retry can change the target without changing the run ID or PDF hashes.
    // Bind the preview to the exact current question/scheme projection as well as its sources.
    const binding = createHash("sha256").update(JSON.stringify({
      runId: manifest.runId, questionSha256: manifest.questionSha256, schemeSha256: manifest.schemeSha256,
      pageRanges: manifest.pageRanges, pageKeys: manifest.pageKeys, unit,
    })).digest("hex");
    return { ...current, manifest, unit, binding };
  }
  async readSchemeRepair(request: SchemeRead, senderId: number, invoke: (unit: GradableUnit, signal: AbortSignal, schema: ParsedSchema | null, version: ExtractionVersion) => Promise<string>): Promise<SchemePreview> {
    const initial = this.#repairVisit(request, senderId);
    if (this.#repairReads.has(initial.key)) throw repairError("A marking scheme read is already in progress.");
    const controller = new AbortController();
    this.#repairReads.set(initial.key, controller);
    this.#repairPreviews.delete(initial.key);
    this.#questionPreviews.delete(initial.key);
    try {
      return await this.withLifecycle(request.subjectId, request.sessionId, async () => {
        const target = await this.#repairTarget(request, senderId);
        if (target.visit !== initial.visit || controller.signal.aborted || target.extras.runner.isRunning || target.extras.admissions || target.extras.grading?.busy || target.extras.voice?.busy) throw repairError("Finish the current analysis, answer or grading operation first.");
        if (!target.manifest.schemeSha256) throw repairError("A marking-scheme PDF is required to read a selection.");
        const regions = validatePieces(request.pieces, target.manifest);
        target.extras.admissions += 1; target.extras.admissionRevision += 1;
        try {
          const version = extractionVersionOf(target.manifest);
          const {requiresVisualGrading, ...content} = parseSchemeReply(await invoke(target.unit, controller.signal, target.manifest.schemaSnapshot, version), request.unitId, version);
          const latest = await this.#repairTarget(request, senderId);
          if (controller.signal.aborted || latest.visit !== target.visit || latest.binding !== target.binding) throw repairError("The marking scheme changed during this read.");
          const previewId = randomUUID();
          const { subjectId, sessionId, runId, unitId } = request;
          this.#repairPreviews.set(target.key, { visit: target.visit, address: {subjectId,sessionId,runId,unitId}, previewId, regions, binding: target.binding, requiresVisualGrading });
          return { previewId, content, requiresVisualGrading };
        } finally { target.extras.admissions -= 1; target.extras.admissionRevision += 1; }
      });
    } finally { if (this.#repairReads.get(initial.key) === controller) this.#repairReads.delete(initial.key); }
  }
  async changeSchemeRepair(request: AnswerAddress | SchemeApply, senderId: number, restore: boolean): Promise<void> {
    const initial = this.#repairVisit(request, senderId);
    await this.withLifecycle(request.subjectId, request.sessionId, async () => {
      const target = await this.#repairTarget(request, senderId);
      if (target.visit !== initial.visit || target.extras.runner.isRunning || target.extras.admissions || target.extras.grading?.busy || target.extras.voice?.busy || this.#repairReads.has(target.key)) throw repairError("Finish the current operation first.");
      const apply = restore ? null : request as SchemeApply;
      const preview = apply && !("entry" in apply) ? this.#repairPreviews.get(target.key) : undefined;
      if (apply && "entry" in apply) {
        if ("previewId" in apply || apply.entry !== (target.unit.choice ? "choice" : "text") ||
            !apply.structureRevision || apply.structureRevision !== (target.unit.structureRevision ?? target.unit.legacySchemeRevision))
          throw repairError("The question changed. Reopen the editor.");
      } else if (apply && ("structureRevision" in apply || !preview || preview.visit !== target.visit ||
          preview.previewId !== apply.previewId || preview.address.runId !== request.runId ||
          preview.address.unitId !== request.unitId || preview.binding !== target.binding)) {
        throw repairError("Read the selected area again before applying.");
      }
      const content = apply && validateSchemeContent(apply.content, extractionVersionOf(target.manifest));
      if (apply && content) {
        if (apply.confirmMaximumConflict !== undefined && typeof apply.confirmMaximumConflict !== "boolean")
          throw repairError("Invalid maximum confirmation.");
        if (apply.entry === "choice" && (!target.unit.choice || !isChoice(content.schemeText) ||
            !availableChoices(target.unit.choice).includes(content.schemeText)))
          throw repairError("Select a valid answer key for this question.");
        const evidence = target.unit.marks;
        const manualQuestionMaximum = target.manifest.extractionVersion === 4 && target.unit.manualQuestion?.contextComplete
          ? target.unit.manualQuestion.content.questionMarks : null;
        const differing = content.schemeMaxMarks !== null &&
          [evidence?.questionMaximum ?? manualQuestionMaximum, evidence?.childrenMaximum].some(n => n != null && n !== content.schemeMaxMarks);
        if ((evidence?.status === "conflict" || differing) &&
            (apply.confirmMaximumConflict !== true || content.schemeMaxMarks === null))
          throw repairError("Confirm the printed maximum conflict and enter the reviewed maximum before applying.");
      }
      target.extras.admissions += 1; target.extras.admissionRevision += 1;
      try {
        await target.extras.harness.commit(async tx => {
          const manifest = await tx.doc(AnalysisManifestDoc);
          if (this.#repairVisit(request, senderId).visit !== target.visit || !isFinalAnalysis(manifest) || target.extras.runner.isRunning || manifest.runId !== target.manifest.runId || manifest.questionSha256 !== target.manifest.questionSha256 || manifest.schemeSha256 !== target.manifest.schemeSha256 || JSON.stringify(manifest.selectedRanges) !== JSON.stringify(target.manifest.selectedRanges)) throw repairError("The source paper changed.");
          if (await this.#schemaChanged(request.subjectId, manifest.schemaSnapshot)) throw repairError("The schema context changed. Start a fresh analysis.");
          if (apply?.entry) {
            const pages = [];
            for (const key of manifest.pageKeys) {
              const page = await tx.doc(PageAnalysisDoc, pageDocKey(request.runId, key), key);
              if (page.runId === request.runId && page.status === "committed") pages.push(page);
            }
            const { units } = await projectCommittedUnits(manifest, pages, target.extras.harness, this.#context, tx);
            const current = units.find(unit => unit.unitId === request.unitId);
            if (!current?.fragments.length || (current.structureRevision ?? legacySchemeRevision(current)) !== apply.structureRevision)
              throw repairError("The question changed. Reopen the editor.");
          }
          await saveScheme(tx, manifest, request.unitId, content, preview?.regions ?? [],
            apply?.confirmMaximumConflict === true, preview?.requiresVisualGrading ?? false, apply?.entry);
        }, this.#context);
        this.releaseCapture();
        this.#repairPreviews.delete(target.key);
        this.#questionPreviews.delete(target.key);
        if (target.manifest.extractionVersion === 4) {
          await this.deriveUnitsAndPairing(request.subjectId, request.sessionId, { expectedRunId: request.runId });
        }
      } finally { target.extras.admissions -= 1; target.extras.admissionRevision += 1; }
    });
  }
  #questionVisit(address: QuestionRepairAddress, senderId: number) {
    if (!address || !(address.unitId === null || typeof address.unitId === "string")) throw repairError("Invalid question address.");
    return this.#repairVisit({ ...address, unitId: address.unitId ?? "1" }, senderId);
  }
  async #questionTarget(address: QuestionRepairAddress, senderId: number) {
    const current = this.#questionVisit(address, senderId);
    const manifest = await current.extras.harness.snapshot(AnalysisManifestDoc, this.#context);
    if (!manifest?.questionSha256 || manifest.runId !== address.runId || !isFinalAnalysis(manifest) ||
        current.extras.runner.isRunning || (await this.#staleVerdict(address.subjectId, address.sessionId)).stale)
      throw repairError("Finish analysis of the current question paper before repairing questions.");
    if (await this.#schemaChanged(address.subjectId, manifest.schemaSnapshot)) throw repairError("The schema context changed. Start a fresh analysis.");
    const units = await this.readUnits(address.subjectId, address.sessionId);
    const unit = address.unitId === null ? undefined : units.find(u => u.unitId === address.unitId && u.fragments.length > 0);
    if (address.unitId !== null && !unit || this.#questionVisit(address,senderId).visit !== current.visit) throw repairError("The selected question is no longer available.");
    // Bind to all current source evidence, including pages that have no units.
    const pages = await Promise.all(manifest.pageKeys.map(k => current.extras.harness.snapshot(PageAnalysisDoc,pageDocKey(address.runId,k),this.#context)));
    const binding = createHash("sha256").update(JSON.stringify({ manifest, pages, units })).digest("hex");
    return { ...current, manifest, units, unit, binding };
  }
  async readQuestionRepair(request: QuestionRead, senderId: number, invoke: (signal: AbortSignal, schema: ParsedSchema | null, version: ExtractionVersion) => Promise<string>): Promise<QuestionPreview> {
    const initial = this.#questionVisit(request,senderId);
    if (this.#repairReads.has(initial.key)) throw repairError("A repair read is already in progress.");
    const controller = new AbortController();
    this.#repairReads.set(initial.key,controller);
    this.#questionPreviews.delete(initial.key);
    this.#repairPreviews.delete(initial.key);
    try {
      return await this.withLifecycle(request.subjectId,request.sessionId,async () => {
        const target = await this.#questionTarget(request,senderId);
        if (target.visit !== initial.visit || controller.signal.aborted || target.extras.admissions || target.extras.grading?.busy || target.extras.voice?.busy) throw repairError("Finish the current operation first.");
        const regions = questionRegions(request,target.manifest,target.units);
        target.extras.admissions += 1; target.extras.admissionRevision += 1;
        try {
          const { content, ...classification } = parseQuestionReply(await invoke(controller.signal,target.manifest.schemaSnapshot,extractionVersionOf(target.manifest)), target.manifest.extractionVersion);
          const latest = await this.#questionTarget(request,senderId);
          if (controller.signal.aborted || latest.visit !== target.visit || latest.binding !== target.binding) throw repairError("The question changed during this read.");
          checkQuestionCollision(latest.units,content.printedUnitId,request.unitId, target.manifest.extractionVersion);
          const previewId = randomUUID();
          const { subjectId,sessionId,runId,unitId } = request;
          this.#questionPreviews.set(target.key,{visit:target.visit,address:{subjectId,sessionId,runId,unitId},previewId,binding:target.binding,evidence:{...regions,...classification},content:structuredClone(content)});
          return {previewId,content,...(regions.answerSpaceRegions === undefined ? {} : {answerSpaceRegions:structuredClone(regions.answerSpaceRegions)})};
        } finally { target.extras.admissions -= 1; target.extras.admissionRevision += 1; }
      });
    } finally { if (this.#repairReads.get(initial.key) === controller) this.#repairReads.delete(initial.key); }
  }
  async changeQuestionRepair(request: QuestionApply | AnswerAddress, senderId: number, restore: boolean): Promise<void> {
    const initial = this.#questionVisit(request,senderId);
    await this.withLifecycle(request.subjectId,request.sessionId,async () => {
      const target = await this.#questionTarget(request,senderId);
      if (target.visit !== initial.visit || target.extras.admissions || target.extras.grading?.busy || target.extras.voice?.busy || this.#repairReads.has(target.key)) throw repairError("Finish the current operation first.");
      const preview = this.#questionPreviews.get(target.key);
      const apply = request as QuestionApply;
      if (!restore && (!preview || preview.visit !== target.visit || preview.previewId !== apply.previewId ||
          preview.address.unitId !== request.unitId || preview.address.runId !== request.runId || preview.binding !== target.binding))
        throw repairError("Read the selected area again before applying.");
      if (!restore && apply.answerSpaceRegions !== undefined &&
          JSON.stringify(apply.answerSpaceRegions) !== JSON.stringify(preview!.evidence.answerSpaceRegions))
        throw repairError("Read the selected answer space again before applying.");
      if (restore && !target.unit?.manualQuestion) throw repairError("There is no manual question to restore.");
      const v4 = target.manifest.extractionVersion === 4;
      const content = restore ? null : validateQuestionContent(apply.content, target.manifest.extractionVersion);
      if (content) checkQuestionCollision(target.units,content.printedUnitId,request.unitId, target.manifest.extractionVersion);
      const records = activeQuestionRepairs(target.manifest);
      const revision = randomUUID();
      let unitId = request.unitId;
      if (unitId === null && v4) {
        do { unitId = "unit_" + createHash("sha256").update(randomUUID()).digest("hex"); }
        while (Object.hasOwn(records,unitId) || target.units.some(u => u.unitId === unitId));
      } else if (unitId === null) {
        const firstPage = preview!.evidence.regions[0]!.pageNumber;
        let ordinal = 1;
        do { unitId = content!.printedUnitId + "@" + firstPage + "." + ordinal++; }
        while (Object.hasOwn(records,unitId) || target.units.some(u => u.unitId === unitId));
        if (unitId.length > 64) throw repairError("The printed question ID is too long.");
      }
      const originalUnitId = target.unit?.manualQuestion ? target.unit.manualQuestion.originalUnitId : request.unitId;
      const correction: ManualQuestion | null = content ? {
        revision,unitId,originalUnitId,content,...preview!.evidence,
        // Edited uncertainty cannot be silently converted to reliable evidence.
        contextComplete: preview!.evidence.contextComplete && !/\[unreadable\]/i.test(content.questionText),
      } : null;
      target.extras.admissions += 1; target.extras.admissionRevision += 1;
      try {
        await target.extras.harness.commit(async tx => {
          const manifest = await tx.doc(AnalysisManifestDoc);
          if (this.#questionVisit(request,senderId).visit !== target.visit || target.extras.runner.isRunning ||
              !isFinalAnalysis(manifest) || manifest.runId !== target.manifest.runId ||
              manifest.questionSha256 !== target.manifest.questionSha256 || manifest.schemeSha256 !== target.manifest.schemeSha256 ||
              JSON.stringify(manifest.selectedRanges) !== JSON.stringify(target.manifest.selectedRanges) ||
              JSON.stringify(activeQuestionRepairs(manifest)) !== JSON.stringify(records)) throw repairError("The source paper changed.");
          if (await this.#schemaChanged(request.subjectId,manifest.schemaSnapshot)) throw repairError("The schema context changed. Start a fresh analysis.");
          const structureInputDigest = v4 ? manifest.structure?.inputDigest : null;
          manifest.questionRepairs = { ...records,[unitId!]:{runId:request.runId,questionSha256:manifest.questionSha256!,schemeSha256:manifest.schemeSha256,revision,correction,
            ...(structureInputDigest ? { structureInputDigest } : {})} };
          // A manual scheme for the old printed identity cannot silently follow an ID correction.
          if (v4) {
            // A saved manual rubric follows only a compatible explicit question selection.
            const original = manifest.structure?.projection?.units.find(u => u.unitId === originalUnitId);
            const compatible = correction && target.unit ? sameQuestionScope(target.unit, correction) :
              original && target.unit?.manualQuestion ? sameQuestionScope(original, target.unit.manualQuestion) : false;
            if (target.unit?.manualScheme && !compatible) await saveScheme(tx,manifest,unitId!,null,[]);
          } else {
            const oldPrinted = target.unit && printedId(target.unit);
            const restoredPrinted = originalUnitId?.split("@")[0];
            if (oldPrinted && (content ? content.printedUnitId !== oldPrinted : restoredPrinted !== oldPrinted))
              await saveScheme(tx,manifest,unitId!,null,[]);
          }
        },this.#context);
        this.#questionPreviews.delete(target.key);
        this.releaseCapture();
        this.#repairPreviews.delete(target.key);
        // Derive the same shared projection immediately; no model calls or page status changes.
        await this.deriveUnitsAndPairing(request.subjectId,request.sessionId,{expectedRunId:request.runId});
      } finally { target.extras.admissions -= 1; target.extras.admissionRevision += 1; }
    });
  }
  /** Exclude a complete stitched unit without rewriting raw page or answer evidence. */
  async removeUnit(address: AnswerAddress, senderId: number): Promise<void> {
    const initial = this.#repairVisit(address, senderId);
    const ensureIdle = () => {
      const current = this.#repairVisit(address, senderId);
      if (current.visit !== initial.visit || current.extras.runner.isRunning ||
          current.extras.grading?.busy || current.extras.voice?.busy || this.#repairReads.has(current.key))
        throw repairError("Finish the current operation first.");
      return current;
    };
    if (initial.extras.admissions) throw repairError("Finish the current operation first.");
    await this.withLifecycle(address.subjectId, address.sessionId, async () => {
      const current = ensureIdle();
      if (current.extras.admissions) throw repairError("Finish the current operation first.");
      current.extras.admissions += 1; current.extras.admissionRevision += 1;
      try {
        const manifest = await current.extras.harness.snapshot(AnalysisManifestDoc, this.#context);
        if (!manifest || manifest.runId !== address.runId || !manifest.questionSha256 ||
            !manifest.schemeSha256 || (!isFinalAnalysis(manifest) && manifest.status !== "stopped") ||
            (await this.#staleVerdict(address.subjectId, address.sessionId)).stale)
          throw repairError("The selected question is no longer available in the current analysis.");
        ensureIdle();
        const result = await this.deriveUnitsAndPairing(address.subjectId, address.sessionId, {
          expectedRunId: address.runId,
          removal: { unitId: address.unitId, validate: ensureIdle },
        });
        if (!result.persisted) throw repairError("The current analysis changed.");
        current.extras.voice?.discardIdleDraft(address);
        this.#repairPreviews.delete(current.key);
        this.#questionPreviews.delete(current.key);
        log.info("analysis.unit.remove", "Question removed from current analysis", {
          subjectId: address.subjectId, sessionId: address.sessionId, runId: address.runId, unitId: address.unitId,
        });
      } finally { current.extras.admissions -= 1; current.extras.admissionRevision += 1; }
    });
  }
  beginAgentLogVisit(subjectId: string, sessionId: string, senderId: number): () => void {
    const key = this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
    if (this.#shuttingDown || this.#departures.has(key)) throw appError(E.INVALID, "Agent log session unavailable.");
    if (this.#logVisit?.key !== key || this.#logVisit.senderId !== senderId) {
      if (this.#logVisit) {
        this.#repairReads.get(this.#logVisit.key)?.abort();
        this.#repairPreviews.delete(this.#logVisit.key);
        this.#questionPreviews.delete(this.#logVisit.key);
      }
      this.#logVisit = { key, senderId, ready: false };
    }
    const visit = this.#logVisit;
    return () => {
      if (this.#logVisit === visit && this.#sessions.has(key) && !this.#departures.has(key)) visit.ready = true;
    };
  }

  leaveForeground(subjectId: string, sessionId: string): void {
    const key = this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
    if (this.#logVisit?.key === key) this.#logVisit = undefined;
    this.#repairReads.get(key)?.abort();
    this.#repairPreviews.delete(key);
    this.#questionPreviews.delete(key);
    this.cancelEstimate(subjectId, sessionId);
  }

  isForeground(subjectId: string, sessionId: string): boolean {
    return this.#logVisit?.key === this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
  }

  async closeIfIdleAndDetached(subjectId: string, sessionId: string, hasPendingWork?: () => boolean): Promise<boolean> {
    return this.withLifecycle(subjectId, sessionId, async () => {
      const key = this.#key(subjectId, sessionId);
      const extras = this.#sessions.get(key);
      // The voice busy flag includes finalized utterance writes and queued or
      // active auto-send work; a detached Harness must not close under them.
      if (!extras || this.#ankiActive?.key === key || this.isForeground(subjectId, sessionId) || this.hasActiveAnalysis(subjectId, sessionId) ||
          hasPendingWork?.() || extras.admissions !== 0 || extras.grading?.busy || extras.voice?.busy ||
          this.#repairReads.has(key) || this.#pdfMutations.has(key)) return false;
      await this.close(subjectId, sessionId);
      return true;
    });
  }

  #logAccess(raw: unknown, senderId: number) {
    const request = validateAgentLogRequest(raw);
    const key = this.#key(request.subjectId, request.sessionId);
    const visit = this.#logVisit;
    const valid = () => !!visit?.ready && this.#logVisit === visit && visit.key === key &&
      visit.senderId === senderId && !this.#shuttingDown && !this.#departures.has(key) &&
      !this.#sessions.get(key)?.closing;
    const denied = () => appError(E.INVALID, "Agent log session unavailable.");
    if (!valid()) throw denied();
    const current = () => {
      const extras = this.#sessions.get(key);
      if (!valid() || !extras || this.#opening.has(key)) throw denied();
      return extras.sessionLog;
    };
    return {request, current};
  }
  async readAgentLog(raw: unknown, senderId: number): Promise<AgentLogPage> {
    const {request, current} = this.#logAccess(raw, senderId);
    return this.withLifecycle(request.subjectId, request.sessionId, async () => {
      const result = await current().read(request.cursor, request.limit, request.recent);
      current();
      return result;
    });
  }
  async exportAgentLog(raw: unknown, senderId: number, choose: () => Promise<string | null>, checkFrame: () => void) {
    const {request, current} = this.#logAccess(raw, senderId);
    if (Object.keys(raw as object).length !== 2) throw appError(E.INVALID, "Invalid export request.");
    current(); checkFrame();
    const path = await choose(); // never hold session close/delete behind a native dialog
    if (path === null) return "canceled" as const;
    await this.withLifecycle(request.subjectId, request.sessionId, () => current().exportTo(path, () => { current(); checkFrame(); }));
    return "saved" as const;
  }

  async shareAgentLog(raw: unknown, senderId: number, begin: () => Promise<LogShareSink>, checkFrame: () => void, canLaunch: () => boolean): Promise<"shared" | "canceled"> {
    const {request, current} = this.#logAccess(raw, senderId);
    if (Object.keys(raw as object).length !== 2) throw appError(E.INVALID, "Invalid export request.");
    const ensureCurrent = () => { current(); checkFrame(); };
    ensureCurrent();
    const sink = await begin();
    let shared = false;
    try {
      await this.withLifecycle(request.subjectId, request.sessionId, async () => {
        ensureCurrent();
        await current().writeSnapshot(chunk => sink.write(chunk), ensureCurrent);
        await sink.publish();
        ensureCurrent();
      });
      // Never launch a native chooser while holding the lifecycle queue.
      ensureCurrent();
      if (!canLaunch()) return "canceled";
      const outcome = await sink.finish();
      shared = outcome === "shared";
      return outcome;
    } finally {
      if (!shared) {
        try { await sink.abort(); }
        catch { log.warn("agentLog.export.cleanup", "Could not clean up private log share"); }
      }
    }
  }

  /** Latch at IPC arrival, before a serialized close/delete can start draining. */
  async withDeparture<T>(subjectId: string, sessionId: string, operation: () => Promise<T>): Promise<T> {
    const release = this.#latchDeparture(subjectId, sessionId);
    try { return await this.withLifecycle(subjectId, sessionId, operation, true); }
    finally { release(); }
  }

  #latchDeparture(subjectId: string, sessionId: string): () => void {
    const key = this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
    if (this.#ankiActive?.key === key) this.interruptCapture();
    this.#departures.set(key, (this.#departures.get(key) ?? 0) + 1);
    if (this.#logVisit?.key === key) this.#logVisit = undefined;
    this.#repairReads.get(key)?.abort();
    this.#repairPreviews.delete(key);
    this.#questionPreviews.delete(key);
    this.#sessions.get(key)?.voice?.latchDeparture();
    this.#sessions.get(key)?.grading?.latchDeparture();
    this.#sessions.get(key)?.runner.depart();
    this.#sessions.get(key)?.broker.abortAll("session departure");
    return () => {
      const remaining = (this.#departures.get(key) ?? 1) - 1;
      if (remaining) this.#departures.set(key, remaining);
      else this.#departures.delete(key);
    };
  }

  /** Hold every session latch across subject unlink without nesting per-session queues. */
  async withSubjectDeletion<T>(subjectId: string, sessionIds: readonly string[], remove: () => Promise<T>): Promise<T> {
    const release = [...new Set(sessionIds)].map(id => this.#latchDeparture(subjectId, id));
    try {
      const settled = await Promise.allSettled(sessionIds.map(id =>
        this.withLifecycle(subjectId, id, () => this.closeForDeletion(subjectId, id), true)));
      const failure = settled.find(r => r.status === "rejected");
      if (failure) throw failure.reason;
      return await remove();
    } finally { for (const done of release) done(); }
  }

  voice(subjectId: string, sessionId: string): AnswerService {
    const key = this.#key(subjectId, sessionId);
    const session = this.#sessions.get(key);
    if (this.#shuttingDown || this.#departures.has(key) || this.#pdfMutations.has(key) || session?.closing || !session?.voice || !session.voiceReady || this.#opening.has(key) ||
        session.admissions > session.ankiReads || (this.hasActiveCapture(subjectId, sessionId) && !this.isForeground(subjectId, sessionId)))
      throw new VoiceFault(E.ANSWER_STALE);
    return session.voice;
  }

  grading(subjectId: string, sessionId: string): GradeService {
    const key = this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
    const extras = this.#sessions.get(key);
    if (this.hasActiveCapture(subjectId, sessionId) && !this.isForeground(subjectId, sessionId) || !extras?.grading || !extras.gradingReady || extras.closing || this.#opening.has(key) || this.#departures.has(key) || this.#pdfMutations.has(key) || this.#shuttingDown)
      throw new GradeFault(E.GRADE_STALE);
    return extras.grading;
  }

  async #gradeBitmaps(extras: SessionExtras, subjectId: string, sessionId: string, runId: string,
    links: DiagramLink[], signal: AbortSignal, pages = new Map<string, PageBitmap>()): Promise<LinkedDiagram[]> {
    if (!links.length) return [];
    const key = this.#key(subjectId,sessionId);
    const result: LinkedDiagram[] = [];

    if (extras.closing || signal.aborted || this.#departures.has(key)) throw new GradeFault(E.GRADE_INTERRUPTED);
    const practice = this.#practiceRaster.get(key);
    if (!practice && !extras.grading?.busy || this.#gradeRaster.has(key)) throw new GradeFault(E.GRADE_INTERRUPTED);
    for (const link of links) {
      const parsed = parsePageKey(link.pageKey);
      if (!parsed || (link.evidenceKind ?? "question") !== parsed.slot || link.evidenceKind && !link.box ||
          practice && (practice.runId !== runId || !practice.pages.has(link.pageKey))) throw new GradeFault(E.GRADE_IMAGE);
    }
    if (!practice) this.#gradeRaster.set(key,{runId,pages:new Set(links.map(l => l.pageKey))});
    try {
    extras.broker.reset();
    for (const link of links) {
      if (extras.closing || signal.aborted || this.#departures.has(key)) throw new GradeFault(E.GRADE_INTERRUPTED);
      const parsed = parsePageKey(link.pageKey)!;
      let page = pages.get(link.pageKey);
      if (!page) {
        const request = { runId, pageKey: link.pageKey, ...parsed, longEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
          reason: "initial" as const, purpose: "grading" as const, requestId: randomUUID() };
        try {
          page = await extras.broker.request(request, () => this.#onRequestPage?.({ subjectId, sessionId, ...request,
            ...(this.#ankiActive?.controller.signal === signal && { captureId: this.#ankiActive.id }) }) ?? null, signal);
        } catch { throw new GradeFault(E.GRADE_IMAGE); }
        if (this.#ankiActive?.key === key && pages.size >= 4) pages.delete(pages.keys().next().value!);
        pages.set(link.pageKey, page);
      }
      if (page.mimeType !== "image/png" && page.mimeType !== "image/jpeg") throw new GradeFault(E.GRADE_IMAGE);
      if ((practice || link.evidenceKind) && (page.mimeType !== "image/png" || Math.abs(Math.max(page.pixelWidth,page.pixelHeight)-page.longEdgePx) > 1 || !matchesBitmapHeader(page.bytes,page.mimeType,page.pixelWidth,page.pixelHeight))) throw new GradeFault(E.GRADE_IMAGE);
      if (link.evidenceKind) {
        try {
          const fullPage = link.figureId === `source-page-${link.pageKey}` && link.box!.every((n,i) => n === [0,0,1,1][i]);
          const cropped = await this.cropGradeSource(page.bytes,fullPage ? undefined : link.box!,!fullPage && link.evidenceKind === "question",fullPage || link.evidenceKind === "scheme" || link.figureId.startsWith("manual-") || link.figureId.startsWith("source-answer-space-"));
          if (!cropped.bytes.length || cropped.bytes.length > ANALYSIS_CONFIG.imageBytesCap) throw new GradeFault(E.GRADE_IMAGE);
          result.push({...link,bytes:cropped.bytes,mimeType:"image/png"});
        } catch { throw new GradeFault(E.GRADE_IMAGE); }
      } else result.push({ ...link, bytes: page.bytes, mimeType: page.mimeType });
    }
    if (signal.aborted || extras.closing || this.#departures.has(key)) throw new GradeFault(E.GRADE_INTERRUPTED);
    return result;
    } finally {
      if (!practice) this.#gradeRaster.delete(key);
    }
  }

  closeAll(permanent = false): Promise<void> {
    this.#permanentShutdown ||= permanent;
    this.interruptCapture();
    if (this.#closeAllWork) return this.#closeAllWork;
    this.#closeAllWork = (async () => {
      const results = await Promise.allSettled([...new Set([...this.#sessions.keys(), ...this.#opening.keys(), ...this.#lifecycle.keys()])].map(key => {
        const [subjectId, sessionId] = key.split("/") as [string, string];
        return this.withDeparture(subjectId, sessionId, () => this.close(subjectId, sessionId));
      }));
      if (results.some(result => result.status === "rejected")) {
        log.warn("voice.teardown", "Session shutdown did not release all resources", { code: E.ANSWER_WRITE });
        this.#notify?.("Could not close the session", "Some session work could not be released. Try closing again.", "error");
        throw new VoiceFault(E.ANSWER_WRITE);
      }
    })().finally(() => { this.#closeAllWork = undefined; });
    return this.#closeAllWork;
  }

  /** Serialize IPC storage access with opening, close and deletion for this session. */
  async withLifecycle<T>(subjectId: string, sessionId: string, operation: () => Promise<T>, departing = false): Promise<T> {
    const key = this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
    if (!departing && (this.#shuttingDown || this.#departures.has(key))) throw new VoiceFault(E.ANSWER_STALE);
    const operationResult = (this.#lifecycle.get(key) ?? Promise.resolve()).then(operation);
    const done = operationResult.then(() => {}, () => {});
    this.#lifecycle.set(key, done);
    try {
      return await operationResult;
    } finally {
      if (this.#lifecycle.get(key) === done) this.#lifecycle.delete(key);
    }
  }

  hasStoredAnalysis(subjectId: string, sessionId: string): Promise<boolean> {
    return exists(this.#guard.storagePathFor(subjectId, sessionId));
  }

  storagePathFor(subjectId: string, sessionId: string): string {
    return this.#guard.storagePathFor(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
  }

  isSessionBusy(subjectId: string, sessionId: string): boolean {
    const key = this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
    const extras = this.#sessions.get(key);
    return Boolean(
      this.#shuttingDown ||
      this.#opening.has(key) ||
      this.#departures.has(key) ||
      this.#pdfMutations.has(key) ||
      this.#repairReads.has(key) ||
      extras?.closing ||
      extras?.runner.isRunning ||
      (extras?.admissions ?? 0) > 0 ||
      extras?.voice?.busy ||
      extras?.grading?.busy,
    );
  }

  /** Hold an idle read/export boundary so analysis, voice, grading, repairs, or PDF mutations cannot interleave. */
  async withIdleSessionRead<T>(
    subjectId: string,
    sessionId: string,
    action: () => Promise<T>,
    busyMessage = "Finish the current analysis, voice, grading, or paper operation before exporting this session.",
  ): Promise<T> {
    const sid = assertId(subjectId, "subjectId");
    const ses = assertId(sessionId, "sessionId");
    const key = this.#key(sid, ses);
    return this.withLifecycle(sid, ses, async () => {
      if (this.isSessionBusy(sid, ses)) {
        throw appError(E.ANSWER_BUSY, busyMessage);
      }
      this.#pdfMutations.add(key);
      try {
        return await action();
      } finally {
        this.#pdfMutations.delete(key);
      }
    });
  }

  /** Hold idle read/export boundaries across multiple sessions in canonical sorted order to prevent deadlocks. */
  async withIdleSessionsRead<T>(
    subjectId: string,
    sessionIds: readonly string[],
    action: () => Promise<T>,
    busyMessage = "Finish the current analysis, voice, grading, or paper operation before exporting this subject.",
  ): Promise<T> {
    const sid = assertId(subjectId, "subjectId");
    const ordered = [...new Set(sessionIds.map(id => assertId(id, "sessionId")))].sort();
    const acquire = (index: number): Promise<T> => {
      if (index >= ordered.length) return action();
      return this.withIdleSessionRead(sid, ordered[index]!, () => acquire(index + 1), busyMessage);
    };
    return acquire(0);
  }

  beginEstimate(subjectId: string, sessionId: string): string {
    this.cancelEstimate(subjectId, sessionId);
    const id = `estimate-${randomUUID()}`;
    this.#estimates.set(this.#key(subjectId, sessionId), id);
    return id;
  }

  isCurrentEstimate(subjectId: string, sessionId: string, id: string): boolean {
    return this.#estimates.get(this.#key(subjectId, sessionId)) === id;
  }

  cancelEstimate(subjectId: string, sessionId: string, onlyId?: string): void {
    const key = this.#key(subjectId, sessionId);
    const id = this.#estimates.get(key);
    if (!id || (onlyId !== undefined && id !== onlyId)) return;
    this.#estimates.delete(key);
  }

  /**
   * The reviewed Gate 3a lifecycle guard. `open` joins one open operation, `close` publishes
   * one shared shutdown, a failed close keeps refusing, and `closeForDeletion` refuses to
   * continue while a handle may still be live. Reusing it is the point: the first version
   * of this service re-implemented opening and could open one session twice.
   */
  readonly #guard: SessionHarnessManager<Harness>;

  /**
   * Contexts are created here, in main, because nothing about a background analysis run
   * needs renderer provenance. Using `BACKGROUND_CONTEXT` keeps the run's telemetry honest
   * about where it came from.
   */
  readonly #context: Context = BACKGROUND_CONTEXT;

  /**
   * Report a fault to BOTH surfaces (rule 14).
   *
   * Review round 2, finding 4: the previous handler logged without the session identity and
   * claimed a toast the IPC layer never raised. The identity is passed in from `open()`, and
   * the toast goes through the injected notifier so there is exactly one pairing.
   */
  #reportFault(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly kind: string;
    readonly error: unknown;
  }): void {
    log.error("analysis.harness.fault", "Analysis engine reported a fault", undefined, {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      kind: input.kind,
    });
    this.#notify?.("Analysis engine error", "The analysis engine reported a fault. The run may be incomplete.", "error");
  }

  /** Set by the IPC layer so a fault reaches the user, not only the log. */
  setNotifier(notify: (title: string, message: string, severity: "info" | "warning" | "error") => void): void {
    this.#notify = notify;
  }

  #notify: ((title: string, message: string, severity: "info" | "warning" | "error") => void) | null = null;

  /**
   * How a run's progress reaches the renderer (contract §9, `analysis:progress`).
   *
   * Injected, so the service does not need a `BrowserWindow` and a test can observe the exact
   * events without an Electron process.
   */
  setProgressSink(sink: (progress: ProgressEvent) => void): void {
    this.#emitProgress = sink;
  }

  #emitProgress: ((progress: ProgressEvent) => void) | null = null;

  /**
   * Mirrors the pair verdict onto the session summary (contract §16c).
   *
   * Injected rather than imported: the session summary lives in the session store, which this
   * service must not depend on, and the manifest is the source of truth either way. A missing
   * sink is not an error — the manifest still holds the verdict.
   *
   * The ids travel **with** the verdict instead of being closed over, so one installation serves
   * every session and a mirror can never write to the wrong row.
   */
  setPairingMirror(
    mirror: (input: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly status: PairingStatus;
      readonly paperType?: import("@shared/types.js").PaperType;
      readonly note: string | null;
    }) => Promise<void>,
  ): void {
    this.#mirrorPairing = mirror;
  }

  #mirrorPairing:
    | ((input: {
        readonly subjectId: string;
        readonly sessionId: string;
        readonly status: PairingStatus;
        readonly paperType?: import("@shared/types.js").PaperType;
        readonly note: string | null;
      }) => Promise<void>)
    | null = null;
  /**
   * Per-run progress sequence and the last run seen.
   *
   * `seq` is monotone **per run**, not per session, because a renderer drops a duplicate or an
   * out-of-order event by comparing it with what it already has for that run. Keeping the
   * counter here, next to the run that owns it, is what makes a replayed push harmless rather
   * than a second state change.
   */
  readonly #progressSeq = new Map<string, {
    runId: string;
    seq: number;
    activePageKeys: ActivePageKeys;
    activePageKeysBySlot: ActivePageKeyLists;
  }>();

  /**
   * The last pair verdict derived for each session, so a progress push can carry it.
   *
   * Kept here rather than threaded through every publish call: pairing is a property of the
   * session's committed evidence, and a progress event that reported `unknown` for a session
   * whose pair had already been compared would be actively misleading to a UI that only
   * listens to progress.
   */
  readonly #pairingByRun = new Map<string, { readonly runId: string; readonly pairing: PairingResult }>();

  /**
   * The run each session's runner was last started for.
   *
   * The runner's progress callback is synchronous, so it cannot await the manifest to ask which
   * run is current. Recording the run at start gives the callback the same answer without an
   * await, and `#publishProgress` still refuses anything that disagrees with it (round 1, R5).
   */
  readonly #liveRun = new Map<string, string>();

  /**
   * Publish one progress event, refusing a stale run and numbering the rest.
   *
   * Two filters, both deliberate:
   *
   * 1. **Stale-run filter.** A progress event for run A arriving after the session moved to run
   *    B is dropped, because otherwise a finished old run could overwrite the visible counters
   *    of the run in flight.
   * 2. **Monotone `seq`.** Each run's events are numbered from 1 and never repeat, so a
   *    duplicated IPC delivery is distinguishable from a real advance.
   */
  #publishProgress(input: {
    readonly sessionKey: string;
    readonly subjectId: string;
    readonly sessionId: string;
    readonly progress: RunProgress;
    /** The run the session's manifest points at; an event for any other run is dropped. */
    readonly currentRunId: string;
  }): void {
    const sink = this.#emitProgress;

    /**
     * The run this session is currently on.
     *
     * **Round 1 finding R5.** Two defects were here, and they compounded:
     *
     * 1. `#pairingBySession` was keyed by session alone, so a verdict derived for run A was
     *    still served after run B became current — a brand-new run with no committed evidence
     *    inherited run A's `suspicious` in its very first progress event.
     * 2. A superseded event was not dropped. Switching runs merely deleted the previous run's
     *    sequence entry and adopted whatever run id arrived, so a late event from a finished run
     *    could become "the current run" in the renderer.
     *
     * The current run is now recorded once, and anything else is refused outright. The pairing
     * cache is keyed by session AND carries the run it describes, so a verdict can never be read
     * against a different run.
     */
    /**
     * The authority for "which run is current" is the **manifest**, not the last event seen.
     *
     * Comparing against the last announced run cannot distinguish a late event from a genuinely
     * newer run — both differ from it — so that rule dropped a new run's first event and kept an
     * old run's last one, which is the opposite of what a stale filter must do. The caller
     * supplies the manifest's current run, so an event is published only when it belongs to the
     * run the session is actually on (round 1 finding R5).
     */
    if (input.currentRunId !== input.progress.runId) return;
    const last = this.#progressSeq.get(input.sessionKey);
    const seq = (last?.runId === input.progress.runId ? last.seq : 0) + 1;
    const activePageKeysBySlot: ActivePageKeyLists = input.progress.activePageKeysBySlot ?? {
      question: input.progress.currentPageKeys.question ? [input.progress.currentPageKeys.question] : [],
      scheme: input.progress.currentPageKeys.scheme ? [input.progress.currentPageKeys.scheme] : [],
    };
    this.#progressSeq.set(input.sessionKey, {
      runId: input.progress.runId,
      seq,
      activePageKeys: input.progress.currentPageKeys,
      activePageKeysBySlot,
    });
    if (!sink) return;

    // Only a verdict derived for THIS run is shown; anything else is `unknown`, which is the
    // honest answer for a run with no committed evidence yet (owner §29.2).
    const cached = this.#pairingByRun.get(input.sessionKey);
    const pairing = cached && cached.runId === input.progress.runId ? cached.pairing : null;
    sink({
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      runId: input.progress.runId,
      seq,
      status: input.progress.status,
      pagesDone: input.progress.pagesDone,
      pagesTotal: input.progress.pagesTotal,
      pagesFailed: input.progress.pagesFailed,
      modelCalls: input.progress.modelCalls,
      currentPageKey: input.progress.currentPageKey,
      currentPageKeys: input.progress.currentPageKeys,
      activePageKeysBySlot,
      settledPage: input.progress.settledPage,
      remainingPages: input.progress.remainingPages,
      eta: input.progress.eta,
      slowPages: input.progress.slowPages,
      ...(input.progress.slowPageKeys ? { slowPageKeys: input.progress.slowPageKeys } : {}),
      ...(input.progress.structureState ? { structureState: input.progress.structureState } : {}),
      pairing: pairing?.status ?? "unknown",
      pairingReasons: pairing ? [...pairing.reasons] : [],
      pairingCoverage: pairing?.coverage ?? "none",
    });
  }

  readonly #resolveAnalysisEncoding: () => AnalysisImageFormat;

  constructor(private readonly paths: AppPaths, private readonly voiceHost?: VoiceHost, private readonly gradeHost?: GradeHost,
    analysisEncoding: AnalysisEncodingName | (() => AnalysisImageFormat) = "png",
    private readonly cropGradeSource: typeof cropSourceImage = cropSourceImage) {
    this.#resolveAnalysisEncoding = typeof analysisEncoding === "function"
      ? () => normalizeAnalysisEncoding(analysisEncoding())
      : () => normalizeAnalysisEncoding(analysisEncoding);
    this.#guard = new SessionHarnessManager<Harness>(paths, {
      createHarness: async (storagePath, identity) => {
        const session = () => identity && this.#sessions.get(this.#key(identity.subjectId, identity.sessionId));
        const registry = AnalysisRunner.registry(() => {
          const current = session();
          if (!current) throw new Error("No active analysis host");
          return { ...current.deps, logEvent: event => current.deps.logEvent(current.runner.recordPageEvent(event)) };
        }, () => session()?.structureLive);
        registry.install({ name: "spm.voice", tasks: [createFormatterTask((input, signal) => {
          const voice = session()?.voice;
          if (!voice) throw new VoiceFault(E.VOICE_INTERRUPTED);
          return voice.runFormatter(input, signal);
        })] as never });
        registry.install({ name: "spm.grading", tasks: [createGraderTask(input => session()?.grading?.live(input))] as never });
        const created = await createRealHarness(
          storagePath,
          {
            models: () => ({}) as never,
            registry,
            onReport: (report) => {
              this.#reportFault({
                subjectId: identity?.subjectId ?? "unknown",
                sessionId: identity?.sessionId ?? "unknown",
                kind: report.kind,
                error: report.error,
              });
            },
          },
          this.#context,
        );
        return created;
      },
    });
  }

  activeSessionKeys(): ReadonlySet<string> {
    const active = new Set([...this.#opening.keys(), ...this.#departures.keys(), ...this.#repairReads.keys(), ...this.#pdfMutations.keys()]);
    for (const [key, session] of this.#sessions) {
      if (session.runner.isRunning || session.admissions || session.grading?.busy || session.voice?.busy || session.closing) active.add(key);
    }
    return active;
  }

  #key(subjectId: string, sessionId: string): string {
    return `${subjectId}/${sessionId}`;
  }

  /**
   * Open the session's Harness if it is not already open, for **reading** only.
   *
   * Contract §10.1 needs the durable truth (a crashed run's committed pages, its manifest)
   * to be visible the moment a session is opened, and §10.2 re-checks staleness on session
   * open. Reading must therefore not require an analysis run to be in progress, which is
   * exactly the bug this method fixes: without it `analysis:state` reported `not_started`
   * for a session whose SQLite file held 35 committed pages.
   *
   * The read-only path installs host dependencies that fail loudly if a page call is ever
   * attempted, so "open for read" cannot silently become "run with no model".
   */
  async ensureOpenForRead(subjectId: string, sessionId: string, background = false): Promise<void> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    const existing = this.#sessions.get(this.#key(subjectId, sessionId));
    if (existing) {
      if (!background && !existing.closing) await this.#recoverVoice(existing);
      return;
    }
    await this.open({
      subjectId,
      sessionId,
      background,
      deps: {
        config: ANALYSIS_CONFIG,
        loadPrompt: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        resolveTarget: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        logEvent: () => {},
      },
      resolveTarget: async () => {
        throw new Error("this harness is open for reading; analysis has not been started");
      },
      resolveApiKey: async () => null,
    });
  }

  /** Is a Harness open for this session? */
  isOpen(subjectId: string, sessionId: string): boolean {
    // A malformed ID is never "open": checking the map is not a validation.
    try {
      return this.#sessions.has(this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId")));
    } catch {
      return false;
    }
  }

  /** Open sessions count, for the cycle/leak checks. */
  get openCount(): number {
    return this.#sessions.size;
  }

  /**
   * Open the session's Harness, or join the live one.
   *
   * The lifecycle is delegated to the reviewed Gate 3a guard, so the guarantees the review
   * asked for are the ones that already passed review: one shared open operation, one
   * shared shutdown, a failed close that keeps refusing, and no new admissions during a
   * delete. This method only attaches the analysis extras once the guard has a handle.
   */
  async open(input: OpenSessionInput): Promise<{ opened: boolean }> {
    // Every path below is derived from a validated ID, never from the raw request.
    assertId(input.subjectId, "subjectId");
    assertId(input.sessionId, "sessionId");
    const key = this.#key(input.subjectId, input.sessionId);

    const existing = this.#sessions.get(key);
    if (existing) {
      // A session that is shutting down must not be handed out or upgraded: doing so would
      // admit work into a Harness that is being closed (round 4, finding 3).
      if (existing.closing) throw new Error("the analysis harness is closing for this session");
      // A session opened for reading installs deliberately-failing host dependencies, so
      // starting an analysis on it must **replace** them rather than silently reuse them.
      if (input.deps.config != null) {
        existing.deps = {
          ...existing.deps,
          ...input.deps,
          resolveTarget: input.resolveTarget,
          // A caller supplied by the caller WINS, exactly as on a fresh open. The upgrade path
          // previously always built the pi-ai caller, so a host-supplied caller (the test seam,
          // or a future local endpoint) was silently replaced by a real network client.
          caller: input.deps.caller ?? createPageModelCaller(input.resolveApiKey),
        };
        // Re-register the host that the page task actually reads (round 4, finding 2).
        //
        // Replacing `existing.deps` alone changed nothing that a running page could see: the
        // host is a per-conversation registry populated at open time, so it kept handing out the
        // READ-ONLY dependencies, which throw for prompt/model resolution. Every page then
        // failed `missing_role_prompt` and a repair made zero model calls — precisely the
        // reviewer's finding, reproduced here before the fix.
        registerPageTaskDeps(String(existing.conversationId), existing.deps);
        existing.prepareStructure = input.prepareStructure ?? existing.prepareStructure;
      }
      if (!input.background) await this.#recoverVoice(existing);
      return { opened: false };
    }

    // Another caller is already opening this session: join it and report "not newly opened".
    const inFlight = this.#opening.get(key);
    if (inFlight) {
      await inFlight;
      const joined = this.#sessions.get(key);
      if (!input.background && joined && !joined.closing) await this.#recoverVoice(joined);
      return { opened: false };
    }

    // Claim the slot SYNCHRONOUSLY, before any await.
    //
    // The review reproduced the failure this prevents: two overlapping opens both reported
    // `opened: true`, because the map was only written after `await harness.open(...)`. The
    // guard joined the handle correctly, but the caller was told an open happened twice. The
    // claim below makes the second caller learn "already opening" instead, and it is rolled
    // back if opening throws so a failed open cannot wedge the session.
    const claim = { release: () => {} };
    this.#opening.set(
      key,
      new Promise<void>((resolve) => {
        claim.release = resolve;
      }),
    );

    let openingLog: SessionLog | undefined;
    try {
      const context = input.context ?? this.#context;
      // SQLite creates its parent directory. Never let a stale read recreate a deleted paper.
      if (!await exists(sessionDir(this.paths, input.subjectId, input.sessionId))) throw new VoiceFault(E.ANSWER_STALE);

      // The guard registers its entry before its own await, so concurrent opens share one
      // open operation and one handle.
      // Opened PAUSED: recovered work must not start before this service has installed the
      // page-task host and the run's page selection (round 3, finding 2). `resume()` is called
      // below, once both exist.
      const harness = await this.#guard.open(input.subjectId, input.sessionId, context, {
        resume: false,
      });

      // The private session log is attached per session and drained on close (contract §20).
      const sessionLog = openingLog = await openSessionLog(this.paths, input.subjectId, input.sessionId, () => {
        this.#notify?.("Session log unavailable", "The session log could not be written.", "warning");
      });

      const root = await harness.root(context);

      const broker = new BitmapBroker({
        imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
        // The one smaller size a page may be re-rendered at after an over-cap refusal. Read
        // from config, never written here (spec §22 rule 2): the same value the renderer uses.
        fallbackLongEdgePx: ANALYSIS_CONFIG.imageBytesFallbackLongEdgePx,
        requestTimeoutMs: ANALYSIS_CONFIG.bitmapRequestTimeoutMs,
        isCommitted: async (runId, pageKey) => {
          // Run-scoped address: "committed" is this run's page, not another run's.
          const page = await harness.snapshot(PageAnalysisDoc, pageDocKey(runId, pageKey), context);
          return page !== undefined && page.status === "committed";
        },
        isSelected: async (runId, pageKey) => this.#liveRun.get(key) === runId && this.#sessions.get(key)?.selected.has(pageKey) === true,
        isRepairContextSelected: async request => {
          const live = this.#sessions.get(key);
          const target = request.contextForPageKey && parsePageKey(request.contextForPageKey);
          const neighbor = parsePageKey(request.pageKey);
          if (!live || live.closing || this.#departures.has(key) || this.#liveRun.get(key) !== request.runId ||
              !request.contextForPageKey || !live.selected.has(request.contextForPageKey) || !target || !neighbor ||
              target.slot !== neighbor.slot || neighbor.slot !== request.slot || neighbor.pageNumber !== request.pageNumber ||
              Math.abs(target.pageNumber - neighbor.pageNumber) !== 1) return false;
          const manifest = await harness.snapshot(AnalysisManifestDoc, context);
          const failed = await harness.snapshot(PageAnalysisDoc, pageDocKey(request.runId, request.contextForPageKey), context);
          return manifest?.runId === request.runId && manifest.pageKeys.includes(request.pageKey) &&
            manifest.pageKeys.includes(request.contextForPageKey) && failed?.status === "failed";
        },
        isGradeSelected: async (runId, pageKey) => {
          const live = this.#sessions.get(key);
          const raster = this.#practiceRaster.get(key) ?? this.#gradeRaster.get(key);
          if (!live || live.closing || this.#departures.has(key) || raster?.runId !== runId || !raster.pages.has(pageKey)) return false;
          const manifest = await harness.snapshot(AnalysisManifestDoc, context);
          return manifest?.runId === runId && (manifest.pageKeys.includes(pageKey) || this.#practiceRaster.get(key)?.pages.has(pageKey) === true && pageKey.startsWith("q:"));
        },
        isPracticeSelected: (runId,pageKey) => {
          const live = this.#sessions.get(key), raster = this.#practiceRaster.get(key) ?? this.#gradeRaster.get(key);
          return !!live && !live.closing && !this.#departures.has(key) && raster?.runId === runId && raster.pages.has(pageKey);
        },
      });

      // Serialize Stage 1 bitmap acquisition per slot in main so concurrent v4 Vision
      // workers never collide on BitmapBroker's 1-per-slot invariant or start premature
      // request timers while waiting for the single renderer rasteriser. The permit is
      // released as soon as the bitmap bytes arrive, before the Vision API call starts.
      const rasterQueue = createSlotRasterQueue();
      const deps: PageTaskDeps = {
        ...input.deps,
        resolveTarget: input.resolveTarget,
        // A caller supplied by the host wins (a test seam, or a future local endpoint). The
        // product supplies none, so the real pi-ai caller is built here with the key resolved
        // inside its closure.
        caller: input.deps.caller ?? createPageModelCaller(input.resolveApiKey),
        requestBitmap: (request: Parameters<PageTaskDeps["requestBitmap"]>[0], signal) => rasterQueue(request.slot, signal, () => {
          // Publish the request first so a renderer receiver can answer it, then wait for
          // THAT renderer's reply. Transient retries may retain the session's scan format.
          const format: AnalysisImageFormat = request.forcePng ? "png" : (this.#sessions.get(key)?.analysisEncoding ?? "png");
          const profile = resolveAnalysisEncodingProfile(format);
          const { imageBytesCap, ...encoding } = profile;
          const bound = { ...request, encoding, imageBytesCap };
          return broker.request(bound, () => this.#onRequestPage?.({
            subjectId: input.subjectId,
            sessionId: input.sessionId,
            runId: request.runId,
            pageKey: request.pageKey,
            slot: request.slot,
            pageNumber: request.pageNumber,
            longEdgePx: request.longEdgePx,
            reason: request.reason,
            purpose: request.purpose,
            requestId: request.requestId,
            encoding,
          }) ?? null, signal);
        }),
      };

      this.#sessions.set(key, {
        harness,
        conversationId: root.id,
        runner: new AnalysisRunner({
          harness,
          // Progress reaches the renderer through the injected sink (contract §9). The run's
          // own id travels with every event so a superseded run cannot move the display.
          onProgress: (progress) => {
            this.#publishProgress({
              sessionKey: key,
              subjectId: input.subjectId,
              sessionId: input.sessionId,
              progress,
              // The run this runner was started for; an event for anything else is superseded.
              currentRunId: this.#liveRun.get(key) ?? "",
            });
          },
          onSettled: (progress, signal, scansSettledAt) => this.#derivePairingAfterRun(input.subjectId, input.sessionId, progress, signal, scansSettledAt),
        }),
        broker,
        analysisEncoding: this.#resolveAnalysisEncoding(),
        selected: new Set<string>(),
        pageRanges: { question: null, scheme: null },
        // Written and read synchronously, so no await can slip between the check and the set.
        admissions: 0, ankiReads: 0,
        admissionRevision: 0,
        closing: false,
        deps,
        prepareStructure: input.prepareStructure,
        sessionLog,
      });

      if (this.gradeHost) {
        const extras = this.#sessions.get(key)!;
        extras.grading = new GradeService({ ids: { subjectId: input.subjectId, sessionId: input.sessionId }, harness,
          conversationId: root.id, host: this.gradeHost,
          available: () => !extras.closing && !this.#shuttingDown && !this.#departures.has(key) &&
            !this.#pdfMutations.has(key) && !extras.runner.isRunning && (extras.admissions === extras.ankiReads || this.#practiceGradeReads.has(key)),
          canStart: () => {
            if (extras.admissions > extras.ankiReads || extras.voice?.busy || this.#repairReads.has(key)) return false;
            // A grade or clear takes priority over a local capture. Abort releases
            // the broker request synchronously. The worker retries the pinned item.
            if (this.#ankiActive?.key === key && this.#ankiActive.reserved) {
              this.interruptCapture();
              this.#practiceRaster.delete(key);
            }
            return true;
          },
          stale: async () => (await this.#staleVerdict(input.subjectId, input.sessionId)).stale,
          sourcesCurrent: async manifest => {
            const dir = sessionDir(this.paths, input.subjectId, input.sessionId);
            const [q, s] = await Promise.all([sha256File(join(dir, "question.pdf")).catch(() => null), sha256File(join(dir, "scheme.pdf")).catch(() => null)]);
            return q === manifest.questionSha256 && s === manifest.schemeSha256 &&
              (!manifest.selectedRangesSaved || JSON.stringify(manifest.selectedRanges) === JSON.stringify(manifest.pageRanges));
          },
          resolve: (runId, links, signal) => this.#gradeBitmaps(extras, input.subjectId, input.sessionId, runId, links, signal),
          notify: (code, uncertain, printedLabel, localChoiceReview) => this.#notify?.(gradingNoticeTitle(printedLabel), uncertain ?
            (code === E.GRADE_RESPONSE ? "Check provider usage allowance and rate limits. This attempt may already have been charged; retry explicitly to mark it again." :
              "This attempt may already have been charged. Retry explicitly to mark it again.") : code === E.GRADE_ROUTE ?
            "Check the grading provider connection, account model access and thinking setting in Providers." : code === E.GRADE_SCHEMA ?
            "Choose a matching subject schema and reanalyse the paper before grading the remaining answers." : code === E.GRADE_COVERAGE ?
            "Needs review: the rubric cannot award the printed allocation. Check for missing rows or multipliers." : code === E.GRADE_GROUP ?
            "Needs review: the group allocation or membership is unclear. Check the printed rubric." : code === E.GRADE_IDENTITY ?
            "Needs review: distinct tasks share the same printed label. No grader was called." : code === E.GRADE_FAMILY ?
            "Needs review: the question family could not be confirmed after a failed page." : code === E.GRADE_SCOPE ?
            "Your answer is saved. The marking scheme does not establish which part each criterion marks. Open “View / fix answer scheme” to review the evidence." : code === E.GRADE_CHOICE ?
            "Your answer is saved. The choice of subparts is not supported for automatic grading." : code === E.GRADE_RUBRIC ?
            "Your answer is saved. The grader could not use the complete marking scheme. Open “View / fix answer scheme” to review the transcription." : code === E.GRADE_MAXIMUM ?
            "Your answer is saved. The printed maximum is unknown or conflicting. Review the marking scheme and confirm the maximum." : code === E.GRADE_REVIEW ?
            gradingReviewNotice(localChoiceReview) :
            "The answer was not marked (" + code + "). Check the configuration or evidence and retry.", "warning"),
        });
        if (this.#departures.has(key)) extras.grading.latchDeparture();
      }
      if (this.voiceHost) {
        const extras = this.#sessions.get(key)!;
        const localSaveBusy = () => extras.closing || extras.runner.isRunning || extras.admissions > extras.ankiReads || this.#pdfMutations.has(key);
        extras.voice = new AnswerService({
          ids: { subjectId: input.subjectId, sessionId: input.sessionId }, harness, conversationId: root.id, host: this.voiceHost,
          units: async runId => {
            if (extras.closing || this.#pdfMutations.has(key) ||
                await this.#currentRunId(extras, context) !== runId ||
                (await this.#staleVerdict(input.subjectId, input.sessionId)).stale) throw new VoiceFault(E.ANSWER_STALE);
            const units = await this.readUnits(input.subjectId, input.sessionId, context);
            if (await this.#currentRunId(extras, context) !== runId) throw new VoiceFault(E.ANSWER_STALE);
            return units.filter(u => u.runId === runId && u.fragments.length > 0);
          },
          // A cut admitted before departure may still checkpoint its raw draft
          // while the Harness is draining. Recheck source files without opening
          // new work or bypassing the durable run/structure admission.
          sourcesCurrent: async runId => await this.#currentRunId(extras, context) === runId &&
            !(await this.#staleVerdict(input.subjectId, input.sessionId)).stale,
          localSaveBusy,
          gradingCapture: () => extras.grading?.capturingTargets,
          visionBusy: () => localSaveBusy() || !!extras.grading?.busy,
        });
        if (this.#departures.has(key)) extras.voice.latchDeparture();
        if (!input.background) await this.#recoverVoice(extras);
      }
      if (!input.background) this.#sessions.get(key)!.gradingReady = true;

      // Order matters and is now enforced by the guard rather than by hope:
      //   1. the handle exists but is PAUSED (no recovered task can start),
      //   2. the page-task host is registered,
      //   3. the run's page selection and inputs are installed by `run()`,
      //   4. only then is scheduling enabled.
      //
      // Round 3, finding 2's measurement: `resume()` ran inside the guard before any of this,
      // so a resumed page could begin with no host and no selection and fault.
      registerPageTaskDeps(String(root.id), deps);

      log.info("analysis.harness.open", "Session analysis harness opened", {
        subjectId: input.subjectId,
        sessionId: input.sessionId,
      });
      return { opened: true };
    } catch (error) {
      // A failed bootstrap must not strand the SQLite handle or its sink.
      try { await this.#guard.close(input.subjectId, input.sessionId, input.context ?? this.#context); }
      finally { await openingLog?.close(); this.#sessions.delete(key); }
      throw error;
    } finally {
      this.#opening.delete(key);
      claim.release();
    }
  }

  async #recoverVoice(extras: SessionExtras): Promise<void> {
    if (extras.voice) await (extras.voiceRecovered ??= extras.voice.recover().then(() => { extras.voiceReady = true; }));
    extras.gradingReady = true;
    // Recovery reads/commits markers, never enables scheduling.
  }

  /**
   * Close the session's Harness and drop its extras.
   *
   * The guard owns the shared shutdown (one operation, joined by late arrivals) and it also
   * drains the session log it was given, so a delete that follows cannot race a pending
   * append.
   */
  async close(
    subjectId: string,
    sessionId: string,
    context: Context = this.#context,
    { preserveEstimate = false, preservePendingLogVisit = false }: { preserveEstimate?: boolean; preservePendingLogVisit?: boolean } = {},
  ): Promise<void> {
    // Validated even though nothing is open: an early return must not become a way to
    // probe whether an arbitrary path exists (the IDs are the traversal guard).
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    const key = this.#key(subjectId, sessionId);
    if (!preserveEstimate) this.cancelEstimate(subjectId, sessionId);
    const opening = this.#opening.get(key);
    if (opening) await opening;
    const extras = this.#sessions.get(key);
    if (!extras) return;

    // A late caller joins the shutdown that is already running rather than starting a second
    // one or observing a half-closed session.
    if (extras.shutdown) return extras.shutdown;

    // Set the flag SYNCHRONOUSLY (round 4, finding 3), then wait for any admission already in
    // preflight to finish or observe the flag (round 5, finding 2). Setting the flag first means
    // every admission that has not yet mutated will refuse; waiting for the count to reach zero
    // means teardown cannot begin underneath a reservation that is already past its last check.
    extras.closing = true;
    extras.runner.depart();
    extras.broker.abortAll("session closed");
    this.#repairReads.get(key)?.abort();
    this.#repairPreviews.delete(key);
    this.#questionPreviews.delete(key);
    // A background status probe can have borrowed this handle before a real
    // paper visit arrived. Its serialized temporary close must not revoke the
    // queued, not-yet-ready foreground visit; explicit departure still does.
    if (this.#logVisit?.key === key && (!preservePendingLogVisit || this.#logVisit.ready)) this.#logVisit = undefined;
    extras.grading?.latchDeparture();

    // Publish the closing operation BEFORE the first await. Everything below — including
    // `waitForIdle` — is inside this promise, so a caller that arrives while the run is
    // draining joins it instead of mutating live state.
    const shutdown = (async () => {
      await extras.voice?.invalidate(true);
      await extras.voiceRecovered;
      // Wait for admissions that were already authorised when closing began. Bounded, because
      // every admission re-checks the flag after each await and releases in `finally`.
      for (let i = 0; i < 2_000 && extras.admissions > 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      if (extras.admissions > 0) throw new VoiceFault(E.ANSWER_BUSY);
      // Stop the live run, then CANCEL any page image it is waiting for, and only then drain.
      //
      // Round 6, finding 2: the old order waited for idle before aborting the broker, so a close
      // blocked behind an outstanding bitmap request for up to `bitmapRequestTimeoutMs` (120 s).
      // Cancelling the wait first makes the page settle immediately and unblocks the drain.
      // Cancel the outstanding bitmap BEFORE draining. A page blocked on its image never returns
      // from `requestBitmap`, so `waitForIdle` would sit for up to `bitmapRequestTimeoutMs`.
      extras.grading?.cancel();
      await extras.grading?.drain();
      // The same applies to a pending MEASUREMENT: it has its own timer and no broker entry, so
      // closing used to wait it out (round 3, blocker 1). Cancel before draining, and make the
      // latch refuse any late reply.
      if (extras.runner.isRunning) log.info("analysis.harness.stopping", "Waiting for both analysis lanes to settle before Close", { subjectId, sessionId });
      await extras.runner.waitForIdle();

      await this.#guard.close(subjectId, sessionId, context);
      await extras.sessionLog.close();
      // Drop the host registration so a stale host cannot outlive its Harness.
      unregisterPageTaskDeps(String(extras.conversationId));

      this.#sessions.delete(key);
      this.#liveRun.delete(key);
      this.#pairingByRun.delete(key);
      log.info("analysis.harness.close", "Session analysis harness closed", { subjectId, sessionId });
    })();

    extras.shutdown = shutdown.catch(error => {
      if (error instanceof VoiceFault) extras.voice?.report(error, "close");
      throw error;
    });
    return extras.shutdown;
  }

  /** Close before a delete, refusing to continue when the handle may still be live. */
  async closeForDeletion(subjectId: string, sessionId: string, context: Context = this.#context): Promise<void> {
    await this.close(subjectId, sessionId, context);
    // Do not proceed to the storage guard if the common voice/analysis barrier failed.
    await this.#guard.closeForDeletion(subjectId, sessionId, context);
    this.#progressSeq.delete(this.#key(subjectId, sessionId));
  }

  /**
   * The renderer could not produce a page image: settle it now.
   *
   * Called from the `renderer:log` handler when a bridge reports `page_render_failure`, so a
   * broken render becomes an immediate typed page failure instead of a silent wait for the
   * broker's request timer.
   */
  failPageRender(
    subjectId: string,
    sessionId: string,
    pageKey: string,
    message: string,
    senderId?: number | null,
    /**
     * The request the failure is about, so a LATE report cannot settle a newer one.
     *
     * Round 4: sender + page identified the renderer but not the request. A retry or a fallback
     * render for the same page would be settled by a stale failure report.
     */
    identity?: { readonly runId?: string; readonly reason?: string; readonly requestId?: string; readonly purpose?: "analysis" | "grading" },
  ): boolean {
    const extras = this.#sessions.get(this.#key(subjectId, sessionId));
    if (!extras) return false;
    // A session that is shutting down takes no new page work, including settling one.
    if (extras.closing) return false;
    // Identity is REQUIRED from the product path (review round 5, finding 3). A report that
    // cannot name its run and phase is refused rather than allowed to settle whatever request
    // happens to be outstanding for that page.
    if (typeof identity?.runId !== "string" || typeof identity.requestId !== "string" ||
        (identity.reason !== "initial" && identity.reason !== "fallback_after_cap") ||
        (identity.purpose !== "analysis" && identity.purpose !== "grading")) {
      log.warn("analysis.bitmap.unidentified_failure", "A render failure report had no request identity", {
        subjectId,
        sessionId,
        pageKey,
      });
      return false;
    }
    // The same binding applies to a failure report: it may only settle a page this renderer
    // was asked for, and only the request it is actually about.
    // Narrowed above: both fields are known to be present.
    return extras.broker.failPage(pageKey, "unknown_page", message, senderId ?? null, {
      runId: identity.runId,
      reason: identity.reason,
      requestId: identity.requestId,
      purpose: identity.purpose,
    });
  }

  /** Read-only departure preflight; never opens a database or stops a task. */
  hasActiveAnalysis(subjectId: string, sessionId: string): boolean {
    const extras = this.#sessions.get(this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId")));
    return extras?.runner.isRunning ?? false;
  }

  /**
   * The live runner for a session, for tests that must observe the REAL one.
   *
   * A fixture that constructs its own `AnalysisRunner` over the same Harness sees
   * `isRunning === false` forever, which silently makes a concurrency test meaningless.
   */
  /**
   * The live broker for a session, for tests that must observe outstanding requests.
   *
   * Returns `null` once the session has been torn down, which is itself the answer to "is
   * anything still waiting?".
   */
  brokerForTest(subjectId: string, sessionId: string): BitmapBroker | null {
    return this.#sessions.get(this.#key(subjectId, sessionId))?.broker ?? null;
  }

  runnerForTest(subjectId: string, sessionId: string): AnalysisRunner | null {
    return this.#sessions.get(this.#key(subjectId, sessionId))?.runner ?? null;
  }

  /**
   * The session's private log, for a caller that must read what has been written so far.
   *
   * `flush()` is the documented way to see the file as of this moment (contract §20.8).
   * Reading the file without it races queued writes — a test's bug, not the product's — but
   * the seam belongs to the object that owns the log, so it is exposed here.
   */
  sessionLogForTest(subjectId: string, sessionId: string): SessionLog | null {
    return this.#sessions.get(this.#key(subjectId, sessionId))?.sessionLog ?? null;
  }

  /** Wire the push that asks the renderer for a page (contract §9.1). */
  setPageRequester(
    requester: (request: import("@shared/ipc.js").IpcRequest<"analysis:requestPage">) => number | null,
  ): void {
    this.#onRequestPage = requester;
  }

  /**
   * Returns the `webContents` id that received the request, or `null` when there was no
   * renderer. The id is remembered with the pending request so the reply can be bound to it.
   */
  #onRequestPage:
    | ((request: import("@shared/ipc.js").IpcRequest<"analysis:requestPage">) => number | null)
    | null = null;

  /** The current run's status, or `not_started`. */
  async status(subjectId: string, sessionId: string, context: Context = this.#context): Promise<AnalysisStatus> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    return manifest?.status ?? "not_started";
  }

  /**
   * Start a run.
   *
   * The range validation happens in the caller (pure, unit-tested); this method trusts
   * the page lists it is given but recomputes the selected set so a bitmap outside them
   * is refused at submission time as well.
   */
  async start(input: Parameters<SessionAnalysisService["startAdmitted"]>[0]): Promise<RunProgress> {
    return (await this.startAdmitted(input)).running;
  }

  /** Resolve after local preparation and admission, not after the page run settles. */
  async startAdmitted(
    input: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly runId: string;
      readonly questionPages: readonly number[];
      readonly schemaSnapshot?: ParsedSchema | null;
      readonly paperType?: import("@shared/types.js").PaperType;
      readonly schemePages: readonly number[];
      readonly questionSha256: string | null;
      readonly schemeSha256: string | null;
      readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
      readonly context?: Context;
      readonly stopRequested?: boolean;
      readonly extractionVersion?: ExtractionVersion;
      readonly visionPagesPerCall?: 1 | 2;
      readonly visionConcurrency?: number;
      readonly pageCounts?: Readonly<Record<PaperSlot, number>>;
    },
  ): Promise<{ running: Promise<RunProgress> }> {
    const session = this.#requireOpen(
      input.subjectId,
      input.sessionId,
      input.context ?? this.#context,
      { forWork: true },
    );
    if (session.runner.isRunning) throw new Error("an analysis run is already in progress");

    const release = this.#reserveAdmission(input.subjectId, input.sessionId);
    try {
      // Admission covers the PREFLIGHT only. The run itself is not an admission: it is the work
      // `runner.stop()` exists to drain, and holding a reservation for its whole duration would
      // make a close wait for the run it is trying to stop.
      return await this.#startReserved(input, session);
    } finally {
      release();
    }
  }

  /** Finalize while the runner still owns its claim and shutdown still waits. */
  async #derivePairingAfterRun(subjectId: string, sessionId: string, progress: RunProgress, signal: AbortSignal, scansSettledAt?: number): Promise<RunProgress | void> {
    const sessionKey = this.#key(subjectId, sessionId);
    const { runId } = progress;
    try {
      if (this.#liveRun.get(sessionKey) !== runId) return;
      const session = this.#sessions.get(sessionKey);
      if (!session) return;
      const manifest = await session.harness.snapshot(AnalysisManifestDoc, this.#context);
      if (manifest?.runId === runId && extractionVersionOf(manifest) === 4) {
        progress = await this.#finalizeStructure(session, progress, signal, subjectId, sessionId, scansSettledAt);
      }
      await this.deriveUnitsAndPairing(subjectId, sessionId, { expectedRunId: runId });
      return progress;
    } catch (error) {
      // Rule 14: an error is BOTH a log line and a user notification. Round 1 noted this branch
      // logged only, so a derivation fault was invisible to the user.
      log.error("analysis.pairing.derive", "Could not derive pairing after the run", error, {
        subjectId,
        sessionId,
        runId,
      });
      this.#notify?.(
        "Analysis comparison incomplete",
        "The pages were analysed, but the question paper and scheme could not be compared. The session is still usable.",
        "warning",
      );
    } finally {
      const session = this.#sessions.get(sessionKey);
      if (session) {
        session.structureLive = undefined;
        session.structureCaller = undefined;
        session.explicitStructureRetry = false;
      }
    }
  }

  async #prepareStructure(session: SessionExtras, pageCounts: Readonly<Record<PaperSlot, number>>, identity: { subjectId: string; sessionId: string; runId: string }):
    Promise<Pick<StructureManifest, "pageCounts" | "promptHash" | "routeHash" | "code">> {
    session.structureCaller = undefined;
    try {
      if (!session.prepareStructure) throw new StructureCallFault("route");
      const caller = await session.prepareStructure();
      if (!/^[a-f0-9]{64}$/.test(caller.promptHash) || caller.promptHash !== caller.provenance.promptHash)
        throw new StructureCallFault("prompt");
      session.structureCaller = caller;
      return { pageCounts: { ...pageCounts }, code: null, promptHash: caller.promptHash,
        routeHash: caller.provenance.routeHash };
    } catch (error) {
      const code = error instanceof StructureCallFault ? error.code : "route";
      const message = code === "prompt" ? "The Formatter paper-structure prompt could not be loaded. Check agent settings."
        : "The Formatter is unavailable. Check its model, provider connection and thinking settings.";
      log.warn("analysis.structure.prepare", "Formatter preparation failed", { subjectId: identity.subjectId, sessionId: identity.sessionId, runId: identity.runId, code });
      this.#notify?.("Formatter preparation failed", message, "error");
      throw new StructureCallFault(code, message);
    }
  }

  /** The page claim remains held until the verified proposal and manifest commit together. */
  async #finalizeStructure(session: SessionExtras, progress: RunProgress, signal: AbortSignal,
    subjectId: string, sessionId: string, scansSettledAt?: number): Promise<RunProgress> {
    const { harness, conversationId } = session;
    const context = BACKGROUND_CONTEXT;
    const manifest = await harness.snapshot(AnalysisManifestDoc, context);
    if (manifest?.runId !== progress.runId || !manifest.structure) throw new Error("Missing current paper structure admission.");
    const prior = manifest.structure;
    const allVisionFailed = progress.pagesTotal > 0 && progress.pagesFailed >= progress.pagesTotal;
    if (progress.status === "stopped" || progress.pagesDone !== progress.pagesTotal || allVisionFailed) {
      const nextState = allVisionFailed ? "review" : "interrupted";
      const nextCode = allVisionFailed ? "vision_failed" : "interrupted";
      await harness.commit(async tx => {
        const target = await tx.doc(AnalysisManifestDoc);
        if (target.runId !== progress.runId || !target.structure) return;
        target.structure = { ...target.structure, state: nextState, code: nextCode, canRetry: false };
        target.status = progress.status;
        (await tx.doc(RunStateDocToken, conversationId)).status = progress.status;
      }, context);
      return { ...progress, structureState: nextState };
    }
    session.runner.publishStructuring(progress);
    const pages = (await Promise.all(manifest.pageKeys.map(key =>
      harness.snapshot(PageAnalysisDoc, pageDocKey(progress.runId, key), context)))).filter(page => page !== undefined);
    const caller = session.structureCaller;
    let snapshot: ReturnType<typeof buildStructureSnapshot> | null = null;
    if (prior.promptHash) {
      try { snapshot = buildStructureSnapshot({ manifest, pages, pageCounts: prior.pageCounts, promptHash: prior.promptHash }); }
      catch { /* The raw observations remain available as review regions. */ }
    }
    // This fallback digest binds the review-only projection. It cannot authorize
    // a dispatch; only a validated snapshot digest can do that.
    const inputDigest = snapshot?.input.inputDigest ?? createHash("sha256").update(JSON.stringify([
      progress.runId, manifest.questionSha256, manifest.schemeSha256, manifest.pageKeys, pages,
    ])).digest("hex");
    const fallback = (code: string): AssembledStructure => snapshot
      ? assembleStructure(snapshot, quarantineStructure(snapshot, code))
      : { version: 4, inputDigest, units: [], groups: [], sourceToUnit: {}, pairing: "unknown",
          reviewRegions: pages.flatMap(page => (page.observation?.fragments ?? []).map(fragment => ({
            fragmentId: fragment.fragmentId, slot: page.slot, pageKey: page.pageKey, box: fragment.box,
            reason: code, candidateUnitIds: [],
          }))) };
    const isCurrent = async (tx: Tx) => {
      const target = await tx.doc(AnalysisManifestDoc);
      return target.runId === progress.runId && target.structure?.state === "structuring" &&
        target.structure.inputDigest === inputDigest && target.structure.promptHash === prior.promptHash &&
        target.structure.routeHash === prior.routeHash;
    };
    const publish = async (tx: Tx, record: PaperStructureRecord | undefined, failureCode?: string) => {
      if (!await isCurrent(tx)) throw new Error("Paper structure admission changed.");
      const target = await tx.doc(AnalysisManifestDoc);
      const code = signal.aborted ? "interrupted" : failureCode ?? record?.code ?? null;
      // A task transaction passes a mutable Durable document proxy; detach its
      // JSON projection before reconciliation (structuredClone rejects proxies).
      const raw: AssembledStructure = signal.aborted || !record?.projection
        ? fallback(code ?? "unverified") : JSON.parse(JSON.stringify(record.projection));
      const projection = reconcileStructure(prior.projection, raw);
      const canRetry = record && record.status !== "new" ? canRetryStructureRecord(record) :
        ["oversize", "route", "prompt", "unknown_capacity", "interrupted"].includes(code ?? "");
      const state = signal.aborted ? "interrupted" : record?.status === "ready" && projection.pairing === "paired" &&
        projection.units.length > 0 && !projection.reviewRegions.length &&
        !projection.units.some(unit => unit.structureReview ||
          unit.rubric?.completeness !== "complete") ? "ready" : "review";
      const status = signal.aborted ? "stopped" : progress.status;
      target.structure = { ...prior, inputDigest, state, code, canRetry, projection };
      target.pairing = state === "ready" ? projection.pairing : projection.pairing === "unknown" ? "unknown" : "suspicious";
      target.status = status;
      (await tx.doc(RunStateDocToken, conversationId)).status = status;
    };
    await harness.commit(async tx => {
      const target = await tx.doc(AnalysisManifestDoc);
      if (target.runId !== progress.runId || !target.structure) throw new Error("Paper structure admission changed.");
      target.structure = { ...target.structure, state: "structuring", inputDigest };
    }, context);
    session.runner.publishStructuring(progress);
    const identity = { runId: progress.runId, inputDigest };
    const key = paperStructureKey(identity);
    try {
      const record = snapshot ? await harness.snapshot(PaperStructureDoc, key, context) : undefined;
      const retry = session.explicitStructureRetry && canRetryStructureRecord(record);
      if (record && record.status !== "new" && !retry) {
        await harness.commit(tx => publish(tx, record, record.projection ? undefined : record.code ?? "interrupted"), context);
      } else if (signal.aborted || !caller || !snapshot) {
        await harness.commit(tx => publish(tx, undefined, signal.aborted ? "interrupted" : prior.code ?? "snapshot"), context);
      } else {
        session.structureLive = { snapshot, caller, signal, isCurrent, publish: (tx, record) => publish(tx, record),
          report: (phase, metadata) => log.info("analysis.structure." + phase, "Paper structure " + phase, {
            subjectId, sessionId, runId: progress.runId, ...metadata,
            ...(phase === "dispatch" && metadata.attempt === 1 && scansSettledAt !== undefined ? { scanToFormatterMs: performance.now() - scansSettledAt } : {}),
          }) };
        const id = await harness.commit(tx => tx.createTask(PaperStructureTask,
          { ...identity, attemptId: randomUUID(), retryNotDispatched: retry },
          { ownership: { kind: "conversation" }, conversationId }), context);
        await harness.waitForTask(id, context);
        // A task interrupted before its admission transaction may not have
        // published. Settle review without manufacturing a receipt.
        const current = await harness.snapshot(AnalysisManifestDoc, context);
        if (current?.structure?.state === "structuring") {
          const settled = await harness.snapshot(PaperStructureDoc, key, context);
          await harness.commit(tx => publish(tx, settled, settled?.code ?? "interrupted"), context);
        }
      }
    } catch (error) {
      const current = await harness.snapshot(AnalysisManifestDoc, context);
      if (current?.structure?.state === "structuring") {
        const settled = snapshot ? await harness.snapshot(PaperStructureDoc, key, context) : undefined;
        await harness.commit(tx => publish(tx, settled, "task_failed"), context);
      }
      log.error("analysis.structure.finalize", "Could not finalize paper structure", error, { runId: progress.runId });
    } finally { session.structureLive = undefined; }
    const final = await harness.snapshot(AnalysisManifestDoc, context);
    const code = final?.structure?.code;
    if (code && !signal.aborted) {
      log.warn("analysis.structure.failed", "Paper structuring did not complete", { runId: progress.runId, code });
      this.#notify?.("Paper structuring incomplete",
        `Formatter could not fully structure the paper (${code}). Committed pages are retained. See Analysis for recovery options.`, "warning");
    }
    return { ...progress, status: final?.status ?? progress.status, structureState: final?.structure?.state };
  }

  /** Claim before awaiting Formatter preparation; mutate run selection only on success. */
  async #startReserved(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly runId: string;
    readonly questionPages: readonly number[];
      readonly schemaSnapshot?: ParsedSchema | null;
      readonly paperType?: import("@shared/types.js").PaperType;
    readonly schemePages: readonly number[];
    readonly questionSha256: string | null;
    readonly schemeSha256: string | null;
    readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
    readonly context?: Context;
    readonly stopRequested?: boolean;
    readonly extractionVersion?: ExtractionVersion;
    readonly visionPagesPerCall?: 1 | 2;
    readonly visionConcurrency?: number;
    readonly pageCounts?: Readonly<Record<PaperSlot, number>>;
  }, session: SessionExtras): Promise<{ running: Promise<RunProgress> }> {
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    // Stop may have arrived during the IPC preflight. Claim first so that latch is
    // retained through recovery reservation and prevents all fresh page admissions.
    const claim = session.runner.claim(input.runId);
    if (input.stopRequested) session.runner.stop();
    try {
      if (input.extractionVersion === 4 && !input.pageCounts) throw new Error("Physical page counts are required for v4.");
      const structure = input.extractionVersion === 4 ? await this.#prepareStructure(session, input.pageCounts!, input) : undefined;
      this.#assertStillAdmitting(input.subjectId, input.sessionId);
      // Record which run this session is now on, so the runner's progress events can be filtered
      // against it without the callback awaiting the manifest (round 1, R5).
      const key = this.#key(input.subjectId, input.sessionId);
      this.#liveRun.set(key, input.runId);
      session.analysisEncoding = this.#resolveAnalysisEncoding();
      this.#pairingByRun.delete(key);
      session.pageRanges = { question: input.pageRanges.question, scheme: input.pageRanges.scheme };
      session.selected = new Set([
        ...input.questionPages.map((pageNumber) => pageKeyFor("question", pageNumber)),
        ...input.schemePages.map((pageNumber) => pageKeyFor("scheme", pageNumber)),
      ]);

      // The runner reserves recovered task identities before it enables scheduling.
      const running = claim.begin(
        {
          subjectId: input.subjectId,
          sessionId: input.sessionId,
          conversationId: session.conversationId,
          runId: input.runId,
          questionPages: input.questionPages,
          schemaSnapshot: input.schemaSnapshot ?? null,
          paperType: input.paperType,
          schemePages: input.schemePages,
          fingerprint: {
            questionSha256: input.questionSha256,
            schemeSha256: input.schemeSha256,
            pageRanges: input.pageRanges,
          },
          context: input.context ?? this.#context,
          extractionVersion: input.extractionVersion,
          ...(input.visionPagesPerCall !== undefined ? { visionPagesPerCall: input.visionPagesPerCall } : {}),
          ...(input.visionConcurrency !== undefined ? { visionConcurrency: input.visionConcurrency } : {}),
          structure,
        },
        session.deps,
      );
      void running.catch(() => undefined);
      return { running };
    } finally { session.runner.abandon(claim); }
  }
  /**
   * Claim the right to admit work, synchronously.
   *
   * Returns a release function to call in `finally`. Throws when the session is closing, which
   * is the single boundary teardown also uses: closing refuses to start while `admissions > 0`,
   * so admission and shutdown cannot interleave (review round 5, finding 2).
   */
  #reserveAdmission(subjectId: string, sessionId: string): () => void {
    const key = this.#key(subjectId, sessionId);
    if (this.#pdfMutations.has(key)) throw new Error("A session PDF is being removed.");
    const extras = this.#sessions.get(key);
    if (!extras) throw new Error("the analysis harness is not open for this session");
    if (extras.closing || this.#departures.has(key) || this.#shuttingDown) throw new Error("the analysis harness is closing for this session");
    if (extras.voice?.busy || extras.grading?.busy || extras.admissions > 0 || this.#repairReads.has(key)) throw new VoiceFault(E.ANSWER_BUSY);
    extras.voice?.discardIdleDraft();
    extras.admissions += 1;
    extras.admissionRevision += 1;
    let released = false;
    return () => {
      // Idempotent: a double release would let a later close start early.
      if (released) return;
      released = true;
      extras.admissions -= 1;
      extras.admissionRevision += 1;
    };
  }

  /**
   * Re-check an admission after an await.
   *
   * Any await inside an admission is a window where a close could begin. Callers must re-check
   * after every await, so a shutdown that started mid-preflight is observed rather than ignored.
   */
  #assertStillAdmitting(subjectId: string, sessionId: string): void {
    const key = this.#key(subjectId, sessionId);
    if (this.#pdfMutations.has(key)) throw new Error("A session PDF is being removed.");
    const extras = this.#sessions.get(key);
    if (!extras) throw new Error("the analysis harness is not open for this session");
    if (extras.closing || this.#departures.has(key) || this.#shuttingDown) throw new Error("the analysis harness is closing for this session");
  }

  /**
   * Record the user's current page selection.
   *
   * Called when the session screen changes a range. The selection lives in the session
   * manifest on disk (owner §15b.3) and is mirrored here so staleness can compare the stored
   * analysis against what the user now wants.
   */
  async setPageRanges(
    subjectId: string,
    sessionId: string,
    ranges: { readonly question: string | null; readonly scheme: string | null },
  ): Promise<void> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context, { forWork: true });
    if (session.grading?.busy) throw new GradeFault(E.GRADE_BUSY);
    if (session.pageRanges.question !== ranges.question || session.pageRanges.scheme !== ranges.scheme) await session.voice?.invalidate();
    session.pageRanges = { question: ranges.question, scheme: ranges.scheme };
    // Persist the USER's selection separately from what the analysis was made with, so a
    // restart does not lose it and report a spurious `stale`.
    await session.harness.commit(async (tx) => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.selectedRanges = {
        question: ranges.question,
        scheme: ranges.scheme,
      };
      // An explicit save is recorded as such, so "All" ({null,null}) is distinguishable from
      // "never saved" (review round 5, finding 1).
      manifest.selectedRangesSaved = true;
    }, this.#context);
  }

  readonly #pdfMutations = new Set<string>();

  /** Reserve the idle/write boundary without closing the separately readable SQLite store. */
  async withIdlePdfMutation<T>(subjectId: string, sessionId: string, mutate: () => Promise<T>): Promise<T> {
    const key = this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId"));
    const extras = this.#sessions.get(key);
    if (this.#pdfMutations.has(key) || extras?.closing || extras?.runner.isRunning || extras?.grading?.busy || (extras?.admissions ?? 0) !== 0) {
      throw new Error("The PDF cannot be removed while analysis is active.");
    }
    this.#pdfMutations.add(key);
    try {
      await extras?.voice?.invalidate();
      return await mutate();
    } finally {
      this.#pdfMutations.delete(key);
    }
  }

  /** Latch both lanes against further admissions. Committed pages are kept. */
  stop(subjectId: string, sessionId: string): void {
    this.#sessions.get(this.#key(subjectId, sessionId))?.runner.stop();
  }

  /** Re-run one failed page; legacy callers supply an unused run-id hint. */
  retryPage(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly pageKey: string;
    readonly runId: string;
    readonly context?: Context;
    readonly stopRequested?: () => boolean;
    readonly visionPagesPerCall?: 1 | 2;
    readonly visionConcurrency?: number;
  }): Promise<RunProgress> {
    return this.#retry(input);
  }

  /** Re-run all failed pages in the expected current manifest, with one claim. */
  retryFailed(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly runId: string;
    readonly context?: Context;
    readonly stopRequested?: () => boolean;
    readonly visionPagesPerCall?: 1 | 2;
    readonly visionConcurrency?: number;
  }): Promise<RunProgress> {
    return this.#retry(input);
  }

  /** Reuse the selected, settled observations; never replay a dispatched receipt. */
  async retryStructure(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly runId: string;
    readonly context?: Context;
    readonly stopRequested?: () => boolean;
  }): Promise<RunProgress> {
    const context = input.context ?? this.#context;
    const session = this.#requireOpen(input.subjectId, input.sessionId, context, { forWork: true });
    const claim = session.runner.claim(input.runId);
    let release: (() => void) | undefined;
    try {
      release = this.#reserveAdmission(input.subjectId, input.sessionId);
      if (input.stopRequested?.()) session.runner.stop();
      const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
      const prior = manifest?.structure;
      if (!manifest || manifest.runId !== input.runId || extractionVersionOf(manifest) !== 4 || !prior?.canRetry)
        throw new Error("This paper structure is not eligible for retry.");
      if (prior.inputDigest) {
        const record = await session.harness.snapshot(PaperStructureDoc, paperStructureKey({runId: input.runId, inputDigest: prior.inputDigest}), context);
        if (record && record.status !== "new" && !canRetryStructureRecord(record))
          throw new Error("The paper structure request may already have been dispatched.");
      }
      if ((await this.#staleVerdict(input.subjectId, input.sessionId)).stale ||
          await this.#schemaChanged(input.subjectId, manifest.schemaSnapshot))
        throw new Error("The source evidence changed. Start a fresh analysis.");
      const structure = await this.#prepareStructure(session, prior.pageCounts, input);
      this.#assertStillAdmitting(input.subjectId, input.sessionId);
      if (input.stopRequested?.()) session.runner.stop();
      session.explicitStructureRetry = true;
      session.selected = new Set();
      const key = this.#key(input.subjectId, input.sessionId);
      this.#liveRun.set(key, input.runId);
      this.#pairingByRun.delete(key);
      const running = claim.begin({
        subjectId: input.subjectId, sessionId: input.sessionId, conversationId: session.conversationId,
        runId: input.runId, questionPages: [], schemePages: [], fingerprint: {
          questionSha256: manifest.questionSha256, schemeSha256: manifest.schemeSha256, pageRanges: manifest.pageRanges,
        }, context, preserveRunTotals: true, schemaSnapshot: manifest.schemaSnapshot,
        extractionVersion: 4, structure, retryStructure: true,
      }, session.deps);
      release(); release = undefined;
      return await running;
    } finally {
      release?.();
      session.runner.abandon(claim);
      session.explicitStructureRetry = false;
    }
  }

  async #retry(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly pageKey?: string;
    readonly runId: string;
    readonly context?: Context;
    readonly stopRequested?: () => boolean;
    readonly visionPagesPerCall?: 1 | 2;
    readonly visionConcurrency?: number;
  }): Promise<RunProgress> {
    const session = this.#requireOpen(input.subjectId, input.sessionId, input.context ?? this.#context, { forWork: true });
    if (input.pageKey !== undefined && !parsePageKey(input.pageKey)) throw new Error("invalid page key");

    // Claim before any await. A competing Start/Retry cannot change the selection or
    // admit work between the failed pages of this batch.
    const claim = session.runner.claim(input.runId);
    if (input.stopRequested?.()) session.runner.stop();
    let release: () => void;
    try {
      release = this.#reserveAdmission(input.subjectId, input.sessionId);
    } catch (error) {
      session.runner.abandon(claim);
      throw error;
    }

    let running: Promise<RunProgress>;
    try {
      const admitted = await this.#retryPreflight(input, session, claim);
      running = admitted.running;
    } catch (error) {
      session.runner.abandon(claim);
      throw error;
    } finally {
      // Only the preflight holds this reservation. Close must be able to signal and
      // drain the run independently of the admission/lifecycle queue.
      release();
    }
    return running;
  }

  async #retryPreflight(
    input: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly pageKey?: string;
      readonly runId: string;
      readonly context?: Context;
      readonly stopRequested?: () => boolean;
      readonly visionPagesPerCall?: 1 | 2;
      readonly visionConcurrency?: number;
    },
    session: SessionExtras,
    claim: RunClaim,
  ): Promise<{ readonly running: Promise<RunProgress> }> {
    const context = input.context ?? this.#context;
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    const currentRunId = manifest?.runId;
    if (!manifest || !currentRunId) throw new Error("that page has never been analysed in the current run");
    if (await this.#schemaChanged(input.subjectId, manifest.schemaSnapshot)) throw new Error("The schema context changed. Start a fresh analysis.");
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    if (input.pageKey === undefined && currentRunId !== input.runId) throw new Error("the expected analysis run is no longer current");

    // Select only failed documents belonging to the current manifest. The read-side
    // fallback to prior runs is deliberately not used here.
    const keys = input.pageKey === undefined ? [...new Set(manifest.pageKeys)] : [input.pageKey];
    const targets: string[] = [];
    const questionPages: number[] = [], schemePages: number[] = [];
    for (const key of keys) {
      const parsed = parsePageKey(key);
      if (!parsed || !manifest.pageKeys.includes(key)) throw new Error("that page is outside the current run selection");
      const page = await session.harness.snapshot(PageAnalysisDoc, pageDocKey(currentRunId, key), context);
      this.#assertStillAdmitting(input.subjectId, input.sessionId);
      if (page?.status !== "failed") {
        if (input.pageKey !== undefined) throw new Error(page?.status === "committed" ? "that page is already committed" : "that page has never been analysed in the current run");
        continue;
      }
      targets.push(key);
      (parsed.slot === "question" ? questionPages : schemePages).push(parsed.pageNumber);
    }
    if (!targets.length) throw new Error("the current analysis has no failed pages to retry");

    const stale = await this.#staleVerdict(input.subjectId, input.sessionId, undefined, session.pageRanges);
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    if (stale.stale) throw new Error(stale.reasons.includes("pdf_replaced_or_removed")
      ? "a PDF was replaced or removed since this run; start a new run instead of retrying"
      : "the page selection changed since this run; start a new run instead of retrying");

    if (await this.#schemaChanged(input.subjectId, manifest.schemaSnapshot)) throw new Error("The schema context changed. Start a fresh analysis.");
    this.#assertStillAdmitting(input.subjectId, input.sessionId);

    const structure = extractionVersionOf(manifest) === 4 && manifest.structure
      ? await this.#prepareStructure(session, manifest.structure.pageCounts, { subjectId: input.subjectId, sessionId: input.sessionId, runId: currentRunId }) : undefined;
    this.#assertStillAdmitting(input.subjectId, input.sessionId);

    // Indivisible admission: the claim is still held and there are no awaits from
    // here through begin(). A Stop received before opening/claiming is carried in.
    if (!claim.isHeld) throw new Error("the analysis run slot was released during preflight");
    if (input.stopRequested?.()) session.runner.stop();
    session.selected = new Set(targets);
    const key = this.#key(input.subjectId, input.sessionId);
    this.#liveRun.set(key, currentRunId);
    session.analysisEncoding = this.#resolveAnalysisEncoding();
    this.#pairingByRun.delete(key);
    const running = claim.begin({
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      conversationId: session.conversationId,
      runId: currentRunId,
      questionPages,
      schemePages,
      fingerprint: {
        questionSha256: manifest.questionSha256,
        schemeSha256: manifest.schemeSha256,
        pageRanges: manifest.pageRanges,
      },
      context,
      preserveRunTotals: true,
      schemaSnapshot: manifest.schemaSnapshot,
      extractionVersion: extractionVersionOf(manifest),
      ...(input.visionPagesPerCall !== undefined ? { visionPagesPerCall: input.visionPagesPerCall } : {}),
      ...(input.visionConcurrency !== undefined ? { visionConcurrency: input.visionConcurrency } : {}),
      structure,
    }, session.deps);
    return { running };
  }

  /**
   * Resolve a page at the **current run's** address, falling back to any run that has it.
   *
   * Pages are stored run-scoped so a later run cannot erase earlier evidence (review
   * finding 3). Readers still want "the page for this session", so the current run is tried
   * first — which is what the overlay must show — and older runs are searched only when the
   * current one has not reached that page.
   */
  async #readPageDoc(
    session: SessionExtras,
    runId: string | null,
    pageKey: string,
    context: Context,
  ) {
    return runId ? session.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, pageKey), context) : undefined;
  }

  /**
   * Are the files and selection a run was made from still the ones on disk?
   *
   * Used by retry (round 3, finding 3): re-running a page of an old run against a replaced PDF
   * would mix two documents inside one run's evidence.
   */
  /**
   * The ONE fingerprint comparison, used by `analysis:state` and by retry.
   *
   * Round 5, finding 1: the two paths had separate notions of "changed". `staleness` compared
   * against `selectedRanges` whenever it existed, while retry additionally invented a
   * "never recorded" rule that treated `{null, null}` — a legitimate selection meaning All — as
   * unrecorded. So changing a narrow range to All made state say `stale` while retry happily ran
   * the old page. Both now call this, and "recorded" is an explicit persisted flag rather than
   * inferred from the value.
   */
  /**
   * The ONE staleness comparison, used by `analysis:state` AND by retry.
   *
   * Round 5, finding 1: the two paths had separate notions of "changed". `staleness` compared
   * against `selectedRanges` whenever that object existed, while retry invented a "never
   * recorded" rule that treated `{null, null}` — a legitimate selection meaning All — as
   * unrecorded. Changing a narrow range to All therefore made state report `stale` while retry
   * ran the old page anyway. Both now call this.
   *
   * "Recorded" is an explicit persisted flag, never inferred from the value, because
   * `{null, null}` is a real selection.
   */
  async #staleVerdict(
    subjectId: string,
    sessionId: string,
    current?: { readonly question: string | null; readonly scheme: string | null },
    liveMirror?: { readonly question: string | null; readonly scheme: string | null },
    currentManifest?: ManifestDoc,
  ): Promise<{ stale: boolean; reasons: readonly ("pdf_replaced_or_removed" | "page_range_changed")[] }> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const manifest = currentManifest ?? await session.harness.snapshot(AnalysisManifestDoc, this.#context);
    if (!manifest || manifest.runId === null) return { stale: false, reasons: [] };

    const dir = sessionDir(this.paths, subjectId, sessionId);
    const [questionSha256, schemeSha256] = await Promise.all([
      sha256File(join(dir, "question.pdf")).catch(() => null),
      sha256File(join(dir, "scheme.pdf")).catch(() => null),
    ]);

    // The selection to compare against: the caller's, else the SAVED one, else the live mirror.
    // The saved flag distinguishes an explicit All from "never saved".
    const pageRanges =
      current ??
      (manifest.selectedRangesSaved
        ? { ...manifest.selectedRanges }
        : { ...(liveMirror ?? session.pageRanges) });

    return computeStaleness(
      {
        questionSha256: manifest.questionSha256,
        schemeSha256: manifest.schemeSha256,
        pageRanges: { ...manifest.pageRanges },
      },
      { questionSha256, schemeSha256, pageRanges },
      { hasRun: true },
    );
  }

  /** The current run id for a session, or `null` when it has never run. */
  async #currentRunId(session: SessionExtras, context: Context): Promise<string | null> {
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    return manifest?.runId ?? null;
  }

  /** Read one committed page, mapped back into the shared read-side shape. */
  async readPage(
    subjectId: string,
    sessionId: string,
    pageKey: string,
    context: Context = this.#context,
  ): Promise<PageAnalysis | null> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const page = await this.#readPageDoc(
      session,
      await this.#currentRunId(session, context),
      pageKey,
      context,
    );
    if (!page) return null;
    return page;
  }

  /** Compare current resolved schema against the pinned extraction context. */
  setSchemaResolver(loader: (subjectId: string) => Promise<ParsedSchema | null>): void {
    this.#resolveSchema = loader;
  }
  #resolveSchema: ((subjectId: string) => Promise<ParsedSchema | null>) | null = null;

  async #schemaChanged(subjectId: string, pinned: ParsedSchema | null | undefined): Promise<boolean> {
    if (!this.#resolveSchema) return false;
    try { return !sameSchema(pinned, await this.#resolveSchema(subjectId)); }
    catch { return true; }
  }

  /** Read only: prompt changes offer a new run but never make evidence stale. */
  setPromptHashLoader(loader: (version: ExtractionVersion, objectiveScheme?: boolean, batched?: boolean) => Promise<string>): void {
    this.#loadPromptHash = loader;
  }
  #loadPromptHash: ((version: ExtractionVersion, objectiveScheme?: boolean, batched?: boolean) => Promise<string>) | null = null;

  /** Every committed page for the session, newest last. Gate 4 reads this. */
  async readPageStates(
    subjectId: string,
    sessionId: string,
    pageKeys: readonly string[],
    context: Context = this.#context,
  ): Promise<{ pageKey: string; slot: PaperSlot; pageNumber: number; status: "committed" | "failed" | "pending" }[]> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const out: { pageKey: string; slot: PaperSlot; pageNumber: number; status: "committed" | "failed" | "pending" }[] = [];
    for (const pageKey of pageKeys) {
      const parsed = parsePageKey(pageKey);
      if (!parsed) continue;
      const page = await this.#readPageDoc(
        session,
        await this.#currentRunId(session, context),
        pageKey,
        context,
      );
      out.push({
        pageKey,
        slot: parsed.slot,
        pageNumber: parsed.pageNumber,
        status: page ? (page.status === "committed" ? "committed" : "failed") : "pending",
      });
    }
    return out;
  }

  /**
   * Derive the session's question units and pair verdict, persist both, and return them.
   *
   * One operation because the two are one fact: a unit's drift and the pair's status are both
   * comparisons of the same committed evidence, and computing them separately would let the
   * stored manifest disagree with the units the overlay reads.
   *
   * **Deterministic and idempotent.** No model call, no clock, no randomness: the same committed
   * pages always produce the same units and the same verdict, so this may be re-run on any read
   * (a resume, a schema re-tag, a reviewer replay) without changing an answer.
   *
   * **Never writes to a page.** Committed pages are immutable (contract §2.1); units are derived
   * documents and the manifest fields are derived projections. A write here cannot corrupt the
   * evidence the next derivation reads.
   */
  async deriveUnitsAndPairing(
    subjectId: string,
    sessionId: string,
    /**
     * Suppress the user-facing side effects of a derivation.
     *
     * A **read** re-derives so it can never serve a stale unit, but a read must not repeat the
     * notification and warning that finalising a run already emitted — round 1 noted `readUnit`
     * wrote the whole derivation and re-raised the warning on every call, so opening one unit
     * several times spammed the user. Reads pass `{ quiet: true }`.
     */
    options?: { readonly quiet?: boolean; readonly expectedRunId?: string;
      readonly removal?: { unitId: string; validate: () => void } },
    context: Context = this.#context,
  ): Promise<{ units: readonly GradableUnit[]; pairing: PairingResult; persisted: boolean }> {
    const session = await this.#requireOpen(subjectId, sessionId, context);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    const runId = manifest?.runId ?? null;

    if (!runId || (options?.expectedRunId !== undefined && options.expectedRunId !== runId)) {
      // Nothing analysed: `unknown` is the contract's answer, and there are no units to stitch.
      const { pairing: empty } = deriveAnalysis("", { question: [], scheme: [] }, []);
      return { units: [], pairing: empty, persisted: false };
    }

    // Every committed page of THIS run. Prior runs are deliberately not mixed in: a unit is a
    // statement about one analysis, and combining runs would let an old page's mark survive a
    // new analysis that superseded it.
    const keys = manifest!.pageKeys;
    const selected = { question: keys.filter(k => k.startsWith("q:")), scheme: keys.filter(k => k.startsWith("s:")) };
    const pages: PageAnalysis[] = [];
    for (const pageKey of keys) {
      const page = await session.harness.snapshot(PageAnalysisDoc, pageDocKey(runId,pageKey), context);
      if (page?.status === "committed") pages.push(page);
    }

    if (manifest!.extractionVersion === 4) {
      // v4 reads project only the atomic, committed structure. In particular
      // no quiet read, repair derivation, or reopened session schedules a task.
      const removal = options?.removal;
      const current = await projectCommittedUnits(manifest!, pages, session.harness, context);
      if (removal && !current.units.some(unit => unit.unitId === removal.unitId && unit.fragments.length))
        throw repairError("The selected question is no longer available.");
      if (options?.quiet) return { ...current, persisted: false };
      const next = removal ? { ...manifest!, removedUnitIds: [...new Set([...(manifest!.removedUnitIds ?? []), removal.unitId])] } : manifest!;
      const persisted = await session.harness.commit(async tx => {
        const target = await tx.doc(AnalysisManifestDoc);
        if (target.runId !== runId || target.extractionVersion !== 4 ||
            JSON.stringify(target.structure) !== JSON.stringify(manifest!.structure) ||
            target.status !== manifest!.status ||
            JSON.stringify(target.selectedRanges) !== JSON.stringify(manifest!.selectedRanges) ||
            JSON.stringify(target.removedUnitIds ?? []) !== JSON.stringify(manifest!.removedUnitIds ?? []) ||
            JSON.stringify(activeQuestionRepairs(target)) !== JSON.stringify(activeQuestionRepairs(manifest!))) return false;
        removal?.validate();
        if (removal) target.removedUnitIds = next.removedUnitIds;
        const projected = await projectCommittedUnits(next, pages, session.harness, context, tx);
        target.pairing = projected.pairing.status;
        target.pairingCoverage = projected.pairing.coverage;
        target.pairingReasons = [...projected.pairing.reasons];
        target.pairingMissingPages = [...projected.pairing.missingPageKeys];
        target.parentTotalMarks = {};
        target.parentMaximumConflicts = {};
        removal?.validate();
        return true;
      }, context);
      const effective = persisted && removal ? await projectCommittedUnits(next, pages, session.harness, context) : current;
      if (persisted) {
        this.#pairingByRun.set(this.#key(subjectId,sessionId), { runId, pairing: effective.pairing });
        await this.#mirrorPairing?.({ subjectId, sessionId, status: effective.pairing.status, ...(next.paperType ? { paperType: next.paperType } : {}),
          note: effective.pairing.status === "suspicious" ? effective.pairing.reasons.join(", ") : null }).catch(() => {});
      }
      return { units: effective.units, pairing: effective.pairing, persisted };
    }

    const questionRepairs = activeQuestionRepairs(manifest!);
    const finalized = isFinalAnalysis(manifest) && (!session.runner.isRunning || options?.expectedRunId === runId);
    const existingRemovals = manifest!.removedUnitIds ?? [];
    const removal = options?.removal;
    if (removal && !deriveAnalysis(runId, selected, pages, finalized, existingRemovals, questionRepairs).units.some(
        unit => unit.unitId === removal.unitId && unit.fragments.length > 0))
      throw repairError("The selected question is no longer available.");
    const removedUnitIds = removal ? [...existingRemovals, removal.unitId] : existingRemovals;
    const { units, pairing, parentTotalMarks, parentMaximumConflicts } = deriveAnalysis(runId, selected, pages, finalized, removedUnitIds, questionRepairs);
    /**
     * A **quiet** derivation (a read) does not write at all.
     *
     * Round 1, R5: `readUnit` re-ran the whole derivation including the manifest write, so
     * opening a unit rewrote state that the completed run owns, and a read racing a live run
     * could overwrite the verdict the run had just finalised. Reads therefore compute and return
     * without persisting; only finalisation writes.
     */
    if (options?.quiet === true) {
      const active = await Promise.all(units.map(unit => activeScheme(unit, manifest!, session.harness, context)));
      if (finalized) for (const unit of active) unit.legacySchemeRevision = legacySchemeRevision(unit);
      // Closed local evidence may resolve its maximum even with unrelated failed pages.
      // Incomplete units retain explicit unknown/conflict instead of a fallback display.
      const visible = !finalized && manifest!.status !== "stopped" ? active.map(unit => {
        const { marks: _provisional, ...raw } = unit;
        return { ...raw, driftFlags: raw.driftFlags.filter(f => f !== "mark_mismatch" && f !== "scheme_incomplete") };
      }) : active;
      return { units: visible, pairing, persisted: false };
    }

    // Persist the derived units (run-scoped, so a re-run cannot overwrite the previous run's
    // evidence) and the manifest projection, in one commit.
    const persisted = await session.harness.commit(async (tx) => {
      const target = await tx.doc(AnalysisManifestDoc);
      if (target.runId !== runId) return false;
      if (JSON.stringify(target.removedUnitIds ?? []) !== JSON.stringify(existingRemovals) || JSON.stringify(activeQuestionRepairs(target)) !== JSON.stringify(questionRepairs)) return false;
      if (removal) {
        removal.validate();
        if (target.status !== manifest!.status || target.questionSha256 !== manifest!.questionSha256 ||
            target.schemeSha256 !== manifest!.schemeSha256 ||
            JSON.stringify(target.selectedRanges) !== JSON.stringify(manifest!.selectedRanges)) return false;
        target.removedUnitIds = removedUnitIds;
      }
      for (const unit of units) {
        const doc = await tx.doc(GradableUnitDoc, `${runId}/${unit.unitId}`, unit.unitId);
        // A retry can remove or replace evidence. Clear stale optional projections.
        for (const field of ['requiresVisualGrading', 'questionRequiresVisualGrading', 'schemeRegions', 'manualQuestion', 'questionRepairRevision', 'printedUnitId', 'stimulusSources', 'rubric', 'questionScope', 'schemePages', 'schemeMaximumConflict', 'childCollisions'] as const)
          if (unit[field] === undefined) delete doc[field];
        Object.assign(doc, unit);
      }
      target.parentTotalMarks = parentTotalMarks;
      target.parentMaximumConflicts = parentMaximumConflicts;
      target.pairing = pairing.status;
      target.pairingReasons = [...pairing.reasons];
      target.pairingCoverage = pairing.coverage;
      target.pairingMissingPages = [...pairing.missingPageKeys];
      removal?.validate();
      return true;
    }, context);
    if (!persisted) return { units, pairing, persisted: false };
    this.#pairingByRun.set(this.#key(subjectId, sessionId), { runId, pairing });

    // A mismatch is a **non-blocking notification** (contract §16c): the session stays usable.
    // A partial run says so, because the status alone would overstate the evidence (§29.3).
    const note = pairing.status === "suspicious" ? pairing.reasons.join(", ") : null;

    // Mirror onto the session summary, best-effort: the manifest above is the source of truth,
    // so a summary that cannot be written must not fail a comparison that already succeeded.
    if (this.#mirrorPairing) {
      await this.#mirrorPairing({ subjectId, sessionId, status: pairing.status, note }).catch((error: unknown) => {
        log.error("analysis.pairing.mirror", "Could not mirror the pair verdict to the session summary", error, {
          subjectId,
          sessionId,
        });
        this.#notify?.("Pairing summary not updated", "The comparison was saved, but the session summary could not be updated.", "warning");
      });
    }

    if (pairing.status === "suspicious" && !removal) {
      this.#notify?.("Question paper and scheme disagree", note!, "warning");
      log.warn("analysis.pairing.suspicious", "Unit drift detected", { subjectId, sessionId, runId, reasons: note });
    }
    return { units, pairing, persisted: true };
  }

  /** One stitched unit by id, for `analysis:unit` (contract §9). */
  async readUnit(
    subjectId: string,
    sessionId: string,
    unitId: string,
    context: Context = this.#context,
  ): Promise<GradableUnit | null> {
    // Derived on read rather than served from the stored document, so a unit can never be
    // stale relative to the committed pages it describes. The stored document exists so the
    // pairing evidence survives a run; the read path recomputes for correctness.
    // A read: re-derive for correctness, but quietly — no repeated toast, no repeated warning,
    // and no rewrite of the manifest a completed run owns (round 1, R5).
    const { units } = await this.deriveUnitsAndPairing(subjectId, sessionId, { quiet: true }, context);
    return units.find((unit) => unit.unitId === unitId) ?? null;
  }

  /**
   * Every unit of the current run, for the overlay (Gate 4).
   *
   * The same read path as `readUnit`: one quiet re-derivation, no model call, no manifest rewrite.
   * It exists because a renderer holding only `analysis:unit` would have to guess unit ids from the
   * paper's own wording, which spec §22 rules 3–4 forbid putting in code. The list is bounded by
   * the run's committed questions, not by the paper's length.
   */
  async readUnits(
    subjectId: string,
    sessionId: string,
    context: Context = this.#context,
  ): Promise<readonly GradableUnit[]> {
    const { units } = await this.deriveUnitsAndPairing(subjectId, sessionId, { quiet: true }, context);
    return units;
  }

  /**
   * Accept a page bitmap from the renderer.
   *
   * Re-validates everything the renderer claims: the run must be live, the page must be
   * one the run selected, and the bytes must match the size the broker is told. `sha256`
   * is verified so a stale or swapped buffer cannot be analysed as a different page.
   */
  async submitBitmap(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly runId: string;
    readonly pageKey: string;
    readonly longEdgePx: number;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
    readonly requestId: string;
    readonly purpose: "analysis" | "grading";
    readonly reason: "initial" | "fallback_after_cap";
    /** The renderer that submitted the bytes, when main knows it. */
    readonly senderId?: number | null;
  } & ({ readonly kind: "image"; readonly bytes: Uint8Array; readonly sha256: string; readonly mimeType: string } |
    { readonly kind: "blank"; readonly bytes?: never; readonly sha256?: never; readonly mimeType?: never })): Promise<BitmapAcceptance> {
    const session = await this.#requireOpen(input.subjectId, input.sessionId, this.#context, {
      forWork: true,
    });

    if (input.purpose === "analysis" && !session.selected.has(input.pageKey) &&
        !session.broker.hasRepairContextRequest(input.runId, input.pageKey, input.requestId)) {
      return { accepted: false, code: "page_out_of_range", message: "page is outside the selected range" };
    }

    // Analysis digest/format checks happen in the broker after request identity binding.
    if (input.kind === "image" && input.purpose === "grading" && createHash("sha256").update(input.bytes).digest("hex") !== input.sha256) {
      return { accepted: false, code: "duplicate", message: "the bitmap did not match its declared digest" };
    }

    const context = this.#context;
    const run = await session.harness.snapshot(RunStateDocToken, session.conversationId, context).catch(() => undefined);
    if (input.purpose === "analysis" && run && run.runId !== "" && run.runId !== input.runId) {
      return { accepted: false, code: "unknown_run", message: "that run is not the live run" };
    }

    return session.broker.accept({
      runId: input.runId,
      pageKey: input.pageKey,
      ...(input.kind === "blank" ? { kind: "blank" as const } : { kind: "image" as const, bytes: input.bytes, mimeType: input.mimeType, sha256: input.sha256 }),
      pixelWidth: input.pixelWidth,
      pixelHeight: input.pixelHeight,
      longEdgePx: input.longEdgePx,
      // Review round 2, finding 2: the sender was accepted by this method and then dropped,
      // so the broker's sender binding was never exercised by the product.
      senderId: input.senderId ?? null,
      requestId: input.requestId,
      purpose: input.purpose,
      reason: input.reason,
    });
  }

  /** The manifest as stored, or `null` when the session has never been analysed. */
  async manifest(subjectId: string, sessionId: string): Promise<{
    extractionVersion?: ExtractionVersion;
    runId: string | null;
    paperType?: import("@shared/types.js").PaperType;
    schemaSnapshot: ParsedSchema | null;
    status: AnalysisStatus;
    questionSha256: string | null;
    schemeSha256: string | null;
    pageRanges: { question: string | null; scheme: string | null };
  } | null> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, this.#context);
    if (!manifest) return null;
    return {
      ...(manifest.extractionVersion !== undefined ? { extractionVersion: manifest.extractionVersion } : {}),
      runId: manifest.runId,
      paperType: manifest.paperType,
      schemaSnapshot: manifest.schemaSnapshot,
      status: manifest.status,
      questionSha256: manifest.questionSha256,
      schemeSha256: manifest.schemeSha256,
      pageRanges: { ...manifest.pageRanges },
    };
  }

  /**
   * The guard-held Harness for a session, for tests that must seed or read committed state.
   *
   * Deliberately narrow and clearly named: production code reaches the Harness through the
   * methods above, and this exists so a test can commit a manifest without a model call.
   */
  async harnessForTest(subjectId: string, sessionId: string): Promise<Harness> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    return session.harness;
  }

  /**
   * The session's conversation id, for a test that must write a conversation document.
   *
   * `RunStateDoc` is conversation-scoped, so a test seeding run state needs the id the service
   * itself uses. Exposed for the same reason as `harnessForTest`: to let a suite seed or read
   * committed state without inventing a second code path.
   */
  async conversationIdForTest(subjectId: string, sessionId: string): Promise<ConversationId> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    return session.conversationId;
  }

  /**
   * Publish one progress event from the current run state, for a test of the push seam.
   *
   * Deliberately drives the SAME `#publishProgress` the runner's `onProgress` uses, so a test
   * of sequencing, filtering or teardown exercises the shipped path rather than a copy of it.
   */
  async publishProgressForTest(subjectId: string, sessionId: string, runId?: string): Promise<void> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const run = await session.harness.snapshot(RunStateDocToken, session.conversationId, this.#context);
    if (!run) return;
    // The manifest decides which run is current, exactly as the shipped path does.
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, this.#context);
    this.#publishProgress({
      sessionKey: this.#key(subjectId, sessionId),
      subjectId,
      sessionId,
      progress: {
        // `runId` may name an OLDER run, which is how a superseded event is exercised: the
        // publish path must refuse it rather than adopt it as the current run (R5).
        runId: runId ?? run.runId,
        pagesTotal: run.pagesTotal,
        pagesDone: run.pagesDone,
        pagesFailed: run.pagesFailed,
        modelCalls: run.modelCalls,
        status: run.status,
        currentPageKey: null,
        currentPageKeys: { question: null, scheme: null },
        settledPage: null,
        remainingPages: { question: 0, scheme: 0 },
        eta: null,
        slowPages: { question: null, scheme: null },
      },
      currentRunId: manifest?.runId ?? run.runId,
    });
  }

  /** The run state, for the IPC `analysis:state` response. */
  async state(
    subjectId: string,
    sessionId: string,
    context: Context = this.#context,
    comparePrompt = true,
  ): Promise<{
    status: AnalysisStatus;
    runId: string | null;
    pagesTotal: number;
    pagesDone: number;
    pagesFailed: number;
    modelCalls: number;
    stale: boolean;
    staleReasons: readonly string[];
    promptChanged: boolean;
    schemaContextChanged: boolean;
    structure?: StructureSummary;
    pageStates: readonly PageMapState[];
    pageProgressSeq: number;
    activePageKeys: ActivePageKeys;
    activePageKeysBySlot?: ActivePageKeyLists;
    /** The current run's failed pages, so a Retry control can name them (Gate 4, contract §10.1). */
    failedPages: readonly {
      readonly pageKey: string;
      readonly pageNumber: number;
      readonly slot: PaperSlot;
      readonly error: string | null;
    }[];
  }> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const activityRevision = session.runner.activityRevision;
    const admissionRevision = session.admissionRevision;
    const progressKey = this.#key(subjectId, sessionId);
    const progress = this.#progressSeq.get(progressKey);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    const run = await session.harness.snapshot(RunStateDocToken, session.conversationId, context);

    // Staleness is computed HERE, on read, from the live files (contract §10.2). The review
    // found `computeStaleness` existed only as a unit-tested helper with no product caller,
    // so `analysis:state` reported a stale analysis as current forever.
    const staleness = await this.staleness(subjectId, sessionId);

    // The failed pages of the CURRENT run only. Read from the run's own recorded page set, so a
    // failure from a superseded run cannot appear as a page to retry: retry is confined to this
    // run (contract §16g-quater), and a list built from another run would name pages it refuses.
    const failedPages: { pageKey: string; pageNumber: number; slot: PaperSlot; error: string | null }[] = [];
    const pageStates: PageMapState[] = [];
    const promptHashes = new Map<boolean, Set<string>>();
    if (run && run.runId === manifest?.runId) {
      // A legacy manifest can omit its page list; its matching run document still
      // records the complete selected set. Preserve the existing run-key basis for
      // prompt provenance and retry eligibility even when the projections disagree.
      const runKeys = new Set(run.pageKeys);
      const mapKeys = new Set(manifest.pageKeys.length ? manifest.pageKeys : run.pageKeys);
      for (const pageKey of new Set([...mapKeys, ...runKeys])) {
        const parsed = parsePageKey(pageKey);
        if (!parsed) continue;
        const page = await this.#readPageDoc(session, run.runId, pageKey, context);
        if (mapKeys.has(pageKey)) pageStates.push({ pageKey, ...parsed, status: page?.status ?? "pending" });
        if (!runKeys.has(pageKey)) continue;
        if (comparePrompt && page?.status === "committed" && page.producer === "vision" && /^[a-f0-9]{64}$/i.test(page.prompt?.promptHash ?? "")) {
          const objectiveScheme = usesObjectiveSchemePrompt(extractionVersionOf(manifest), manifest.paperType, parsed.slot);
          const hashes = promptHashes.get(objectiveScheme) ?? new Set<string>();
          hashes.add(page.prompt!.promptHash);
          promptHashes.set(objectiveScheme, hashes);
        }
        if (!page || page.status !== "failed") continue;
        failedPages.push({
          pageKey,
          pageNumber: parsed.pageNumber,
          slot: parsed.slot,
          // The taxonomy code only: a message is already a fixed safe summary, and this list is
          // read, not logged.
          error: page.error?.code ?? null,
        });
      }
    }

    // A blank-only run has no prompt provenance and does not need a prompt read.
    let promptChanged = false;
    if (!staleness.stale && promptHashes.size && this.#loadPromptHash) {
      for (const [objectiveScheme, hashes] of promptHashes) {
        const version = extractionVersionOf(manifest ?? {});
        const single = await this.#loadPromptHash(version, objectiveScheme).catch(() => null);
        const batch = version === 4 ? await this.#loadPromptHash(version, objectiveScheme, true).catch(() => null) : null;
        if (single !== null && [...hashes].some(hash => hash !== single && hash !== batch)) promptChanged = true;
      }
    }

    const schemaContextChanged = !!manifest?.runId && await this.#schemaChanged(subjectId, manifest.schemaSnapshot);

    // Never combine an earlier active-run snapshot with a later released claim: that
    // could expose Continue for a completed run and cause an unconfirmed new analysis.
    // Revisions also detect a full admission/start/finish cycle (idle -> idle) here.
    if (activityRevision !== session.runner.activityRevision || admissionRevision !== session.admissionRevision ||
        progress !== this.#progressSeq.get(progressKey)) {
      return this.state(subjectId, sessionId, context, comparePrompt);
    }
    const stored = manifest?.status ?? "not_started";
    // A durable execution label is not proof that THIS process owns live work. A Harness
    // reopened for reading is paused; projecting idle recovery as stopped exposes the
    // existing explicit Continue action without mutating evidence or scheduling anything.
    // Check the live claim/admission after the awaited reads, not before them (owner §40).
    const recoveredIdle = Boolean(manifest?.runId) &&
      (stored === "running" || stored === "stopping") &&
      !session.runner.isRunning && session.admissions === 0;
    const canProjectStructure = !staleness.stale && manifest?.extractionVersion === 4 &&
      (manifest.structure?.state === "ready" || manifest.structure?.state === "review");
    const structureUnits = canProjectStructure
      ? await this.readUnits(subjectId, sessionId, context) : [];
    const reviewRegions = canProjectStructure && manifest?.structure
      ? projectReviewRegions(manifest, structureUnits) : [];
    const hasPendingUnitReview = structureUnits.some(unit =>
      !!unit.structureReview || (!!unit.choice && !unit.choice.key) ||
      unit.rubric?.completeness !== "complete" ||
      (!correctnessOnly(unit) && (unit.marks?.status !== "resolved" || !Number.isSafeInteger(unit.marks.maximum))));
    const structure = manifest?.extractionVersion === 4 && manifest.structure ? {
      state: recoveredIdle && (manifest.structure.state === "extracting" || manifest.structure.state === "structuring")
        ? "interrupted" as const
        : canProjectStructure && manifest.structure.state === "review" && !manifest.structure.code &&
          failedPages.length === 0 && structureUnits.length > 0 && reviewRegions.length === 0 && !hasPendingUnitReview
          ? "ready" as const
          : manifest.structure.state,
      code: recoveredIdle ? "interrupted" : manifest.structure.code,
      canRetry: !staleness.stale && !session.runner.isRunning && manifest.structure.canRetry,
      paperType: manifest.paperType,
      unitCount: structureUnits.length,
      reviewRegions,
    } : undefined;
    if (activityRevision !== session.runner.activityRevision || admissionRevision !== session.admissionRevision ||
        progress !== this.#progressSeq.get(progressKey)) return this.state(subjectId, sessionId, context, comparePrompt);
    return {
      // Staleness still wins; only current evidence may resume under the existing run.
      status: staleness.stale ? "stale" : session.runner.isStopping ? "stopping" : session.runner.isRunning ? "running" : recoveredIdle ? "stopped" : stored,
      runId: manifest?.runId ?? null,
      pagesTotal: run?.pagesTotal ?? 0,
      pagesDone: run?.pagesDone ?? 0,
      pagesFailed: run?.pagesFailed ?? 0,
      modelCalls: run?.modelCalls ?? 0,
      stale: staleness.stale,
      staleReasons: staleness.reasons,
      promptChanged,
      schemaContextChanged,
      ...(structure ? { structure } : {}),
      failedPages,
      pageStates: staleness.stale ? [] : pageStates,
      pageProgressSeq: progress?.runId === manifest?.runId ? progress?.seq ?? 0 : 0,
      activePageKeys: !staleness.stale && session.runner.isRunning && progress?.runId === manifest?.runId
        ? progress?.activePageKeys ?? { question: null, scheme: null } : { question: null, scheme: null },
      activePageKeysBySlot: !staleness.stale && session.runner.isRunning && progress?.runId === manifest?.runId
        ? progress?.activePageKeysBySlot ?? { question: [], scheme: [] } : { question: [], scheme: [] },
    };
  }

  /**
   * Is the stored analysis still valid for the files on disk?
   *
   * One rule (owner §15b.7): stale ⟺ a PDF was replaced/removed, or the page range changed.
   * Nothing else. Called on every `analysis:state` read, so a replaced PDF is visible as
   * `stale` without needing a run.
   */
  async staleness(
    subjectId: string,
    sessionId: string,
    currentRanges?: { readonly question: string | null; readonly scheme: string | null },
  ): Promise<{ stale: boolean; reasons: readonly ("pdf_replaced_or_removed" | "page_range_changed")[] }> {
    // One implementation, shared with retry (review round 5, finding 1).
    return this.#staleVerdict(subjectId, sessionId, currentRanges);
  }


  /**
   * The session's extras plus the guard's live handle.
   *
   * The handle comes from the guard, so a caller cannot hold a harness the guard has already
   * closed, and an unopened session is a typed error rather than a silent empty read.
   */
  #requireOpen(
    subjectId: string,
    sessionId: string,
    context: Context,
    /**
     * Require a session that can accept NEW WORK.
     *
     * Reads (`analysis:state`, `analysis:page`, staleness) stay available while a shutdown
     * drains, because the renderer still needs to show what was committed. Work — start, retry,
     * range changes — must refuse rather than mutate a session that is being torn down
     * (round 4, finding 3).
     */
    options?: { readonly forWork?: boolean },
  ): SessionExtras {
    const key = this.#key(subjectId, sessionId);
    const extras = this.#sessions.get(key);
    if (!extras) throw new Error("the analysis harness is not open for this session");
    // A session whose shutdown has begun accepts no new WORK (round 4, finding 3). The check is
    // on the flag, which is set synchronously, so it cannot race the drain. Reads stay allowed.
    if ((extras.closing || this.#departures.has(key) || this.#shuttingDown) && options?.forWork) {
      throw new Error("the analysis harness is closing for this session");
    }
    // The REAL extras object is returned, not a copy: `selected` is reassigned per run and
    // the broker reads it through the map. Returning a spread made every page look
    // "out of range" because the assignment landed on a throwaway object.
    return extras;
  }
}

/** Serialize per-slot Stage 1 bitmap acquisition in main while letting Vision HTTP calls run in parallel. */
function createSlotRasterQueue() {
  const tails: Record<PaperSlot, Promise<void>> = {
    question: Promise.resolve(),
    scheme: Promise.resolve(),
  };
  return async <T>(slot: PaperSlot, signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> => {
    if (signal?.aborted) throw new BitmapRejected("unknown_run", "bitmap request interrupted");
    const prior = tails[slot];
    let release!: () => void;
    const turn = new Promise<void>(resolve => { release = resolve; });
    tails[slot] = prior.then(() => turn);
    try {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(new BitmapRejected("unknown_run", "bitmap request interrupted"));
        if (signal?.aborted) { onAbort(); return; }
        signal?.addEventListener("abort", onAbort, { once: true });
        void prior.then(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        });
      });
      if (signal?.aborted) throw new BitmapRejected("unknown_run", "bitmap request interrupted");
      return await work();
    } finally {
      release();
    }
  };
}

/** Bitmap a caller may hand straight to the broker (used by the IPC layer). */
export type { BitmapAcceptance, PageBitmap };
