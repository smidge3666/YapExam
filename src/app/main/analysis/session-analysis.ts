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

import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { ConversationId, Harness } from "@earendil-works/pi-durable";
import type { AnalysisStatus, PageAnalysis, PaperSlot } from "@shared/analysis.js";
import type { PageInspection } from "./renderer-inspection.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { createRealHarness, SessionHarnessManager } from "./harness-manager.js";
import { openSessionLog, type SessionLog } from "./session-log.js";
import { AnalysisManifestDoc, PageAnalysisDoc, RunStateDocToken, fromBlockDocs, fromFigureDocs } from "./analysis-docs.js";
import { AnalysisRunner, type RunClaim, type RunProgress } from "./analysis-runner.js";
import { BitmapBroker, type BitmapAcceptance, type PageBitmap } from "./bitmap-broker.js";
import { computeStaleness, pageDocKey, pageKeyFor, parsePageKey } from "./run-manifest.js";
import { retagPage } from "./retag.js";
import type { ParsedSchema } from "./schema-parser.js";
import { sha256File } from "../fs.js";
import type { PageTaskDeps } from "./page-task.js";
import { createPageModelCaller } from "./page-model-caller.js";
import { registerPageTaskDeps, unregisterPageTaskDeps } from "./analysis-host.js";
import { join } from "node:path";
import { assertId, sessionDir } from "../paths.js";
import type { AppPaths } from "../paths.js";
import { log } from "../logger.js";

/**
 * The host pieces the session service does **not** own.
 *
 * `caller` and `requestBitmap` are deliberately absent: this service creates the model
 * caller (so the credential stays in its closure) and the bitmap broker (so a renderer
 * submission is paired with a waiting request). Everything else comes from the caller.
 */
export type PartialPageTaskDeps = Omit<
  PageTaskDeps,
  "caller" | "requestBitmap" | "releaseBitmap" | "inspectPage"
> & {
  /**
   * A host-supplied page inspector, when the renderer is not the source of the count.
   *
   * The product uses the renderer's measurement (only its PDF.js has the page open). A test
   * supplies one so the routing, digital and recovery rules can be exercised without a
   * window — the same seam shape as `caller`.
   */
  readonly inspectPage?: PageTaskDeps["inspectPage"];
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
}

/**
 * What the analysis service needs beyond the lifecycle guard.
 *
 * The Harness itself is owned by `SessionHarnessManager` (the reviewed Gate 3a guard), so
 * opening, shared shutdown, failed-close protection and close-before-delete are its
 * responsibility and not re-implemented here — the review found the first version had
 * bypassed it and could open one session twice.
 */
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
  /** The private session log, attached per session (contract §20; decisions §20.7). */
  sessionLog: SessionLog;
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

  constructor(private readonly paths: AppPaths) {
    this.#guard = new SessionHarnessManager<Harness>(paths, {
      createHarness: async (storagePath, identity) => {
        const created = await createRealHarness(
          storagePath,
          {
            models: () => ({}) as never,
            registry: AnalysisRunner.registry(),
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
  async ensureOpenForRead(subjectId: string, sessionId: string): Promise<void> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    if (this.#sessions.has(this.#key(subjectId, sessionId))) return;
    await this.open({
      subjectId,
      sessionId,
      deps: {
        config: {
          renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
          timeoutMs: ANALYSIS_CONFIG.timeoutMs,
          slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
          retryCap: ANALYSIS_CONFIG.retryCap,
          backoffBaseMs: ANALYSIS_CONFIG.backoffBaseMs,
          backoffMaxMs: ANALYSIS_CONFIG.backoffMaxMs,
          lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
          digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
          structureCallMaxItems: ANALYSIS_CONFIG.structureCallMaxItems,
          nativeMarkLabelMaxChars: ANALYSIS_CONFIG.nativeMarkLabelMaxChars,
          nativeMarkUnits: ANALYSIS_CONFIG.nativeMarkUnits,
        },
        // A read-only harness runs no pages at all, so both producers are absent: nothing
        // can be routed to a path that would need a model.
        producers: { vision: false, digital: false },
        loadPrompt: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        loadStructurePrompt: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        extractNative: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        resolveTarget: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        resolveSectionTag: async () => "unspecified",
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
      }
      return { opened: false };
    }

    // Another caller is already opening this session: join it and report "not newly opened".
    const inFlight = this.#opening.get(key);
    if (inFlight) {
      await inFlight.catch(() => undefined);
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

    try {
      const context = input.context ?? this.#context;

      // The guard registers its entry before its own await, so concurrent opens share one
      // open operation and one handle.
      // Opened PAUSED: recovered work must not start before this service has installed the
      // page-task host and the run's page selection (round 3, finding 2). `resume()` is called
      // below, once both exist.
      const harness = await this.#guard.open(input.subjectId, input.sessionId, context, {
        resume: false,
      });

      // The private session log is attached per session and drained on close (contract §20).
      const sessionLog = await openSessionLog(this.paths, input.subjectId, input.sessionId);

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
        isSelected: async (_runId, pageKey) => this.#sessions.get(key)?.selected.has(pageKey) ?? false,
      });

      const deps: PageTaskDeps = {
        ...input.deps,
        resolveTarget: input.resolveTarget,
        // A caller supplied by the host wins (a test seam, or a future local endpoint). The
        // product supplies none, so the real pi-ai caller is built here with the key resolved
        // inside its closure.
        caller: input.deps.caller ?? createPageModelCaller(input.resolveApiKey),
        releaseBitmap: async (outcome) => {
          // The page has been routed. A digital page's image is discarded here and the
          // broker refuses any later submission for it, so "no image is sent" is a property
          // of this pipeline rather than of the model call's good behaviour (§4.1).
          broker.markOutcome({ pageKey: outcome.pageKey, digital: outcome.digital });
        },
        inspectPage: (request) => {
          // Routing evidence needs the page's operators and size, not its pixels. A host
          // that supplied its own inspector wins (a test seam); otherwise the renderer is
          // asked, so no image is produced for a page that turns out to be digital
          // (review finding 2).
          if (input.deps.inspectPage) return input.deps.inspectPage(request);
          return this.#requestInspection(input.subjectId, input.sessionId, request);
        },
        requestBitmap: (request: Parameters<PageTaskDeps["requestBitmap"]>[0]) => {
          // Publish the request first so a renderer receiver can answer it, then wait for
          // THAT renderer's reply.
          const senderId = this.#onRequestPage?.({
            subjectId: input.subjectId,
            sessionId: input.sessionId,
            runId: request.runId,
            pageKey: request.pageKey,
            slot: request.slot,
            pageNumber: request.pageNumber,
            longEdgePx: request.longEdgePx,
            reason: request.reason,
          }) ?? null;
          return broker.request(request, senderId);
        },
      };

      this.#sessions.set(key, {
        harness,
        conversationId: root.id,
        runner: new AnalysisRunner({ harness }),
        broker,
        selected: new Set<string>(),
        pageRanges: { question: null, scheme: null },
        // Written and read synchronously, so no await can slip between the check and the set.
        admissions: 0,
        closing: false,
        deps,
        sessionLog,
      });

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
      // A failed open must not leave the claim behind, or the session could never be
      // opened again.
      this.#sessions.delete(key);
      throw error;
    } finally {
      this.#opening.delete(key);
      claim.release();
    }
  }

  /**
   * Close the session's Harness and drop its extras.
   *
   * The guard owns the shared shutdown (one operation, joined by late arrivals) and it also
   * drains the session log it was given, so a delete that follows cannot race a pending
   * append.
   */
  async close(subjectId: string, sessionId: string, context: Context = this.#context): Promise<void> {
    // Validated even though nothing is open: an early return must not become a way to
    // probe whether an arbitrary path exists (the IDs are the traversal guard).
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    const key = this.#key(subjectId, sessionId);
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

    // Publish the closing operation BEFORE the first await. Everything below — including
    // `waitForIdle` — is inside this promise, so a caller that arrives while the run is
    // draining joins it instead of mutating live state.
    const shutdown = (async () => {
      // Wait for admissions that were already authorised when closing began. Bounded, because
      // every admission re-checks the flag after each await and releases in `finally`.
      for (let i = 0; i < 2_000 && extras.admissions > 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      // Stop the live run, then CANCEL any page image it is waiting for, and only then drain.
      //
      // Round 6, finding 2: the old order waited for idle before aborting the broker, so a close
      // blocked behind an outstanding bitmap request for up to `bitmapRequestTimeoutMs` (120 s).
      // Cancelling the wait first makes the page settle immediately and unblocks the drain.
      extras.runner.stop();
      // Cancel the outstanding bitmap BEFORE draining. A page blocked on its image never returns
      // from `requestBitmap`, so `waitForIdle` would sit for up to `bitmapRequestTimeoutMs`.
      extras.broker.abortAll("session closed");
      // The same applies to a pending MEASUREMENT: it has its own timer and no broker entry, so
      // closing used to wait it out (round 3, blocker 1). Cancel before draining, and make the
      // latch refuse any late reply.
      this.#abortInspections(subjectId, sessionId, "session closed");
      await extras.runner.waitForIdle();

      await this.#guard.close(subjectId, sessionId, context);
      await extras.sessionLog.close();
      // Drop the host registration so a stale host cannot outlive its Harness.
      unregisterPageTaskDeps(String(extras.conversationId));

      this.#sessions.delete(key);
      log.info("analysis.harness.close", "Session analysis harness closed", { subjectId, sessionId });
    })();

    extras.shutdown = shutdown;
    return shutdown;
  }

  /** Close before a delete, refusing to continue when the handle may still be live. */
  async closeForDeletion(subjectId: string, sessionId: string, context: Context = this.#context): Promise<void> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    const key = this.#key(subjectId, sessionId);
    const extras = this.#sessions.get(key);

    if (extras) extras.closing = true;

    if (extras?.shutdown) {
      // A close already owns this session's teardown; deleting waits for it, then releases
      // storage. Re-running the drain would race the log the close is still writing.
      await extras.shutdown.catch(() => undefined);
    }

    const shutdown = (async () => {
      if (extras) {
        for (let i = 0; i < 2_000 && extras.admissions > 0; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
      }
      // Stop and drain BEFORE the guard releases storage: the session log is append-only and
      // a delete must not race a queued write (the test caught a pending write keeping the
      // directory non-empty).
      if (extras) {
        // Same order as `close`: cancel the pending bitmap, THEN drain (round 6, finding 2).
        extras.runner.stop();
        extras.broker.abortAll("session deleted");
        // And the pending measurement, for the same reason (round 3, blocker 1).
        this.#abortInspections(subjectId, sessionId, "session deleted");
        await extras.runner.waitForIdle();
        await extras.sessionLog.close();
      }

      // The guard refuses again for a session whose close failed, which is what keeps a
      // half-deleted analysed session from happening.
      await this.#guard.closeForDeletion(subjectId, sessionId, context);
      this.#sessions.delete(key);
    })();

    if (extras) extras.shutdown = shutdown;
    return shutdown;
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
    identity?: { readonly runId?: string; readonly reason?: string },
  ): boolean {
    const extras = this.#sessions.get(this.#key(subjectId, sessionId));
    if (!extras) return false;
    // A session that is shutting down takes no new page work, including settling one.
    if (extras.closing) return false;
    // Identity is REQUIRED from the product path (review round 5, finding 3). A report that
    // cannot name its run and phase is refused rather than allowed to settle whatever request
    // happens to be outstanding for that page.
    if (identity?.runId === undefined || identity.reason === undefined) {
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
    });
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
   * How many page measurements are outstanding for this session, for the teardown proofs.
   *
   * Exposed because the property under test is "teardown CANCELLED the measurement", and the
   * only load-independent way to observe that is the count itself. A wall-clock assertion
   * ("close settled inside 500 ms") is a race: it is green on an idle host and red when the
   * suite runs in parallel, which says nothing about the product (review round 3).
   */
  pendingInspectionsForTest(subjectId: string, sessionId: string): number {
    let count = 0;
    const prefix = `${this.#key(subjectId, sessionId)}/`;
    for (const key of this.#inspections.keys()) {
      if (key.startsWith(prefix)) count += 1;
    }
    return count;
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

  /**
   * Wire the inspection path: main asks the renderer to measure a page, without rendering it.
   *
   * The renderer answers through `analysis:submitInspection`, which calls
   * `settleInspection`. One inspection per page at a time, exactly like a bitmap.
   */
  setPageInspector(
    inspector: (request: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly runId: string;
      readonly slot: "question" | "scheme";
      readonly pageNumber: number;
    }) => number | null,
  ): void {
    this.#onInspectPage = inspector;
  }

  #onInspectPage:
    | ((request: {
        readonly subjectId: string;
        readonly sessionId: string;
        readonly runId: string;
        readonly slot: "question" | "scheme";
        readonly pageNumber: number;
      }) => number | null)
    | null = null;

  /**
   * Inspection waiters, keyed by `subjectId/sessionId/pageKey`.
   *
   * Round 3: each waiter carries the **request identity** it was created for. A reply, a
   * failure report or a cleanup therefore settles only the request it is actually about; a
   * late answer for an older measurement of the same page cannot resolve a newer one.
   */
  readonly #inspections = new Map<
    string,
    {
      readonly resolve: (inspection: PageInspection) => void;
      readonly reject: (error: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
      /** The run this measurement belongs to. */
      readonly runId: string;
      readonly slot: "question" | "scheme";
      readonly pageNumber: number;
      /** The renderer the request was delivered to, when one was identified. */
      readonly senderId: number | null;
    }
  >();

  /**
   * Ask the renderer to measure one page, and wait for the answer.
   *
   * The waiter is registered **before** the request is sent, so a fast renderer cannot reply
   * into nothing. The wait is bounded by the same timer the bitmap broker uses, so a renderer
   * that cannot answer becomes a typed page failure instead of a hang.
   */
  async #requestInspection(
    subjectId: string,
    sessionId: string,
    request: {
      readonly runId: string;
      readonly slot: "question" | "scheme";
      readonly pageNumber: number;
    },
  ): Promise<PageInspection> {
    if (!this.#onInspectPage) throw new Error("no renderer is available to measure a page");
    // A session that is tearing down takes no new measurement, exactly like a bitmap request
    // (round 3, blocker 1: closing used to wait out the inspection's own 120 s timer).
    const extras = this.#sessions.get(this.#key(subjectId, sessionId));
    if (extras?.closing) throw new Error("the session is closing");

    const pageKey = pageKeyFor(request.slot, request.pageNumber);
    const key = `${this.#key(subjectId, sessionId)}/${pageKey}`;
    if (this.#inspections.has(key)) throw new Error("this page is already being measured");

    let senderId: number | null = null;
    const promised = new Promise<PageInspection>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#inspections.delete(key);
        reject(new Error("the renderer did not measure this page in time"));
      }, ANALYSIS_CONFIG.bitmapRequestTimeoutMs);
      this.#inspections.set(key, {
        resolve,
        reject,
        timer,
        runId: request.runId,
        slot: request.slot,
        pageNumber: request.pageNumber,
        senderId: null,
      });
    });

    // Same page, same session, and now the run: the renderer is told which measurement this is
    // so a reply can be bound to it.
    senderId = this.#onInspectPage({
      subjectId,
      sessionId,
      runId: request.runId,
      slot: request.slot,
      pageNumber: request.pageNumber,
    });
    if (senderId === null) {
      this.#settleInspectionError(key, new Error("no renderer received the measurement request"));
    } else {
      // Record who was asked, so a reply from a different window is refused rather than
      // allowed to answer for a page it never measured.
      const waiter = this.#inspections.get(key);
      if (waiter) {
        this.#inspections.set(key, { ...waiter, senderId });
      }
    }
    return promised;
  }

  /**
   * Resolve a pending inspection from the renderer's reply. Returns false when none waits.
   *
   * A reply is accepted only when it matches the waiter's identity: same page, and — when both
   * sides name one — the same run and the same renderer. Round 3 found that a withheld
   * measurement could be delivered after `close()` had already torn the session down, and that
   * an answer carried no run at all.
   */
  settleInspection(
    subjectId: string,
    sessionId: string,
    inspection: PageInspection,
    identity?: { readonly runId?: string; readonly senderId?: number | null },
  ): boolean {
    const key = `${this.#key(subjectId, sessionId)}/${inspection.pageKey}`;
    const waiter = this.#inspections.get(key);
    if (!waiter) return false;
    // A session that is shutting down accepts no measurement, even one that was in flight.
    if (this.#sessions.get(this.#key(subjectId, sessionId))?.closing) return false;
    if (identity?.runId !== undefined && identity.runId !== waiter.runId) return false;
    if (identity?.senderId != null && waiter.senderId != null && identity.senderId !== waiter.senderId) {
      return false;
    }
    clearTimeout(waiter.timer);
    this.#inspections.delete(key);
    waiter.resolve(inspection);
    return true;
  }

  /**
   * Fail a pending measurement, from the renderer's own report.
   *
   * Symmetric with `settleInspection`, and bound to the same identity for the same reason: a
   * late "measurement failed" for an older request must not fail a newer one.
   */
  failInspection(
    subjectId: string,
    sessionId: string,
    pageKey: string,
    message: string,
    identity?: { readonly runId?: string; readonly senderId?: number | null },
  ): boolean {
    const key = `${this.#key(subjectId, sessionId)}/${pageKey}`;
    const waiter = this.#inspections.get(key);
    if (!waiter) return false;
    if (this.#sessions.get(this.#key(subjectId, sessionId))?.closing) return false;
    if (identity?.runId !== undefined && identity.runId !== waiter.runId) return false;
    if (identity?.senderId != null && waiter.senderId != null && identity.senderId !== waiter.senderId) {
      return false;
    }
    this.#settleInspectionError(key, new Error(message));
    return true;
  }

  /**
   * Cancel every pending measurement for this session.
   *
   * Called from both teardown paths *before* draining, exactly like `broker.abortAll`. A page
   * blocked on a renderer that has gone away would otherwise sit on the inspection's own
   * timer for up to 120 s and hold the close open (round 3, blocker 1).
   */
  #abortInspections(subjectId: string, sessionId: string, reason: string): number {
    let aborted = 0;
    const prefix = `${this.#key(subjectId, sessionId)}/`;
    for (const [key, waiter] of this.#inspections) {
      if (!key.startsWith(prefix)) continue;
      clearTimeout(waiter.timer);
      this.#inspections.delete(key);
      waiter.reject(new Error(reason));
      aborted += 1;
    }
    return aborted;
  }

  #settleInspectionError(key: string, error: Error): void {
    const waiter = this.#inspections.get(key);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    this.#inspections.delete(key);
    waiter.reject(error);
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
  async start(
    input: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly runId: string;
      readonly questionPages: readonly number[];
      readonly schemePages: readonly number[];
      readonly questionSha256: string | null;
      readonly schemeSha256: string | null;
      readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
      readonly context?: Context;
    },
  ): Promise<RunProgress> {
    const session = await this.#requireOpen(
      input.subjectId,
      input.sessionId,
      input.context ?? this.#context,
      { forWork: true },
    );
    if (session.runner.isRunning) throw new Error("an analysis run is already in progress");

    const release = this.#reserveAdmission(input.subjectId, input.sessionId);
    let started: Promise<RunProgress>;
    try {
      // Admission covers the PREFLIGHT only. The run itself is not an admission: it is the work
      // `runner.stop()` exists to drain, and holding a reservation for its whole duration would
      // make a close wait for the run it is trying to stop.
      started = this.#startReservedSync(input, session);
    } finally {
      release();
    }
    // `runner.start` has already mutated the session synchronously by the time it returns its
    // promise, so the admission is safely released and the caller awaits the run itself.
    return started;
  }

  /**
   * The synchronous, state-mutating part of `start`.
   *
   * Synchronous on purpose: with no await between the closing check and the admission, there is
   * no window for a shutdown to slip in (review round 5, finding 2).
   */
  #startReservedSync(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly runId: string;
    readonly questionPages: readonly number[];
    readonly schemePages: readonly number[];
    readonly questionSha256: string | null;
    readonly schemeSha256: string | null;
    readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
    readonly context?: Context;
  }, session: SessionExtras): Promise<RunProgress> {
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    session.pageRanges = { question: input.pageRanges.question, scheme: input.pageRanges.scheme };
    session.selected = new Set([
      ...input.questionPages.map((pageNumber) => pageKeyFor("question", pageNumber)),
      ...input.schemePages.map((pageNumber) => pageKeyFor("scheme", pageNumber)),
    ]);

    // The host and this run's selection now exist, so recovered work may be scheduled.
    // Until this point the handle was opened paused, which is what stops a read-only open from
    // settling or sending recovered pages (round 3, finding 2).
    this.#resumeIfPaused(input.subjectId, input.sessionId);

    return session.runner.start(
      {
        subjectId: input.subjectId,
        sessionId: input.sessionId,
        conversationId: session.conversationId,
        runId: input.runId,
        questionPages: input.questionPages,
        schemePages: input.schemePages,
        fingerprint: {
          questionSha256: input.questionSha256,
          schemeSha256: input.schemeSha256,
          pageRanges: input.pageRanges,
        },
        context: input.context ?? this.#context,
      },
      session.deps,
    );
  }

  /**
   * Claim the right to admit work, synchronously.
   *
   * Returns a release function to call in `finally`. Throws when the session is closing, which
   * is the single boundary teardown also uses: closing refuses to start while `admissions > 0`,
   * so admission and shutdown cannot interleave (review round 5, finding 2).
   */
  #reserveAdmission(subjectId: string, sessionId: string): () => void {
    const extras = this.#sessions.get(this.#key(subjectId, sessionId));
    if (!extras) throw new Error("the analysis harness is not open for this session");
    if (extras.closing) throw new Error("the analysis harness is closing for this session");
    extras.admissions += 1;
    let released = false;
    return () => {
      // Idempotent: a double release would let a later close start early.
      if (released) return;
      released = true;
      extras.admissions -= 1;
    };
  }

  /**
   * Re-check an admission after an await.
   *
   * Any await inside an admission is a window where a close could begin. Callers must re-check
   * after every await, so a shutdown that started mid-preflight is observed rather than ignored.
   */
  #assertStillAdmitting(subjectId: string, sessionId: string): void {
    const extras = this.#sessions.get(this.#key(subjectId, sessionId));
    if (!extras) throw new Error("the analysis harness is not open for this session");
    if (extras.closing) throw new Error("the analysis harness is closing for this session");
  }

  /**
   * Enable scheduling for a session opened paused.
   *
   * Safe to call repeatedly: the guard ignores a session that is not open, so a caller racing a
   * close cannot resurrect a closed handle.
   */
  #resumeIfPaused(subjectId: string, sessionId: string): void {
    const resumed = this.#guard.resumeSession(subjectId, sessionId);
    if (!resumed) {
      // Not an error: a session can be open in a state the guard no longer owns if a close
      // started. The run below will fail visibly rather than silently proceed unresumed.
      log.warn("analysis.harness.resume_skipped", "Recovered work was not resumed", {
        subjectId,
        sessionId,
      });
    }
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

  /** Ask the live run to stop after the page in flight. Committed pages are kept. */
  stop(subjectId: string, sessionId: string): void {
    this.#sessions.get(this.#key(subjectId, sessionId))?.runner.stop();
  }

  /** Re-run one failed page only, in a new run id (contract §9 `analysis:retryPage`). */
  async retryPage(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly pageKey: string;
    readonly runId: string;
    readonly context?: Context;
  }): Promise<RunProgress> {
    const session = await this.#requireOpen(
      input.subjectId,
      input.sessionId,
      input.context ?? this.#context,
      { forWork: true },
    );
    const parsed = parsePageKey(input.pageKey);
    if (!parsed) throw new Error("invalid page key");

    // Claim the run slot SYNCHRONOUSLY, before the preflight's first await (round 6, finding 1).
    //
    // Every previous version checked `isRunning` and then awaited snapshots and hashes before
    // mutating `session.selected`. Two retries could both pass that check, and the loser was
    // refused only by `runner.start` — AFTER it had replaced the winner's page selection, so the
    // winner's legitimate bitmap was rejected as `page_out_of_range`. The reviewer reproduced
    // exactly that with a controlled pause. A claim is atomic: the loser throws here having
    // changed nothing.
    const claim = session.runner.claim(input.runId);

    // Admission (the closing boundary) is separate from the run slot: it covers the preflight
    // and is released before the run itself, so a close can still drain a live run.
    let release: () => void;
    try {
      release = this.#reserveAdmission(input.subjectId, input.sessionId);
    } catch (error) {
      // A session that is closing must not hold the run slot either.
      session.runner.abandon(claim);
      throw error;
    }

    let running: Promise<RunProgress>;
    try {
      // The reservation ends AT ADMISSION, not at the end of the run (review round 6, finding 2).
      //
      // The previous `return await` held it for the whole run, so a close polled a reservation
      // that would not clear until the run it was trying to stop had finished. Admission covers
      // the preflight; the run itself is what `runner.stop()` drains.
      const admitted = await this.#retryPreflight(input, session, parsed, claim);
      running = admitted.running;
    } catch (error) {
      // A preflight that failed after claiming must release the slot, or the session would be
      // wedged with no run and no way to start one.
      session.runner.abandon(claim);
      throw error;
    } finally {
      release();
    }
    // Now outside the reservation: the run's own lifetime is the runner's business.
    return running;
  }

  /**
   * The retry PREFLIGHT: everything that must happen before the run starts.
   *
   * Returns the run's promise once admission has happened, so the caller can release its
   * reservation without waiting for the run to finish.
   */
  async #retryPreflight(
    input: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly pageKey: string;
      readonly runId: string;
      readonly context?: Context;
    },
    session: SessionExtras,
    parsed: { readonly slot: PaperSlot; readonly pageNumber: number },
    claim: RunClaim,
  ): Promise<{ readonly running: Promise<RunProgress> }> {
    const context = input.context ?? this.#context;
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    const currentRunId = manifest?.runId ?? null;

    // Read the page at the CURRENT run's address ONLY (round 3, finding 3).
    //
    // `#readPageDoc` searches older runs so the overlay can still show earlier work, but a retry
    // must repair a page of the run the user is looking at. Falling back to a historical run
    // meant retrying a page against another run's inputs and fingerprint.
    const page = currentRunId
      ? await session.harness.snapshot(PageAnalysisDoc, pageDocKey(currentRunId, input.pageKey), context)
      : undefined;
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    if (!page) throw new Error("that page has never been analysed in the current run");
    if (page.status === "committed") throw new Error("that page is already committed");

    // The retry will re-read the CURRENT files, so they must be the files this run was made
    // from, and the user's selection must still be the run's selection. Both checks come from
    // the SAME comparison `analysis:state` uses (review round 5, finding 1), so state and retry
    // can no longer disagree about whether a run is stale.
    const stale = await this.#staleVerdict(
      input.subjectId,
      input.sessionId,
      undefined,
      session.pageRanges,
    );
    // Last check before ANY mutation: a shutdown that began during the hash/snapshot awaits is
    // observed here rather than racing the selection change below.
    this.#assertStillAdmitting(input.subjectId, input.sessionId);
    if (stale.stale) {
      throw new Error(
        stale.reasons.includes("pdf_replaced_or_removed")
          ? "a PDF was replaced or removed since this run; start a new run instead of retrying"
          : "the page selection changed since this run; start a new run instead of retrying",
      );
    }

    const parsedSlot = parsed.slot;
    const [questionPages, schemePages] =
      parsedSlot === "question" ? [[parsed.pageNumber], []] : [[], [parsed.pageNumber]];

    // ---- indivisible commit to work -------------------------------------------------------
    //
    // The claim is still held, so no other preflight can be between its check and its mutation.
    // Everything from here to `claim.begin` is SYNCHRONOUS: no await may be introduced, because
    // an await would reopen the window this round closed.
    if (!claim.isHeld) throw new Error("the analysis run slot was released during preflight");

    // The selection is replaced ONLY now, once this retry is certain to own the run. A refused
    // contender never reaches this line, so it cannot corrupt an active run's selection.
    session.selected = new Set([input.pageKey]);

    // A single-page retry reuses the CURRENT run so it repairs one page in place. Promoting
    // it to a new current run — the review's finding — reset the whole paper's counters to
    // one page and hid every other result behind `previous`. Only a session with no run at
    // all gets a fresh id.
    // The host and this run's selection now exist, so recovered work may be scheduled.
    // Until this point the handle was opened paused, which is what stops a read-only open from
    // settling or sending recovered pages (round 3, finding 2).
    // Resumed work is scheduled only once this run's host and selection are installed, which are
    // both in place at this point.
    this.#resumeIfPaused(input.subjectId, input.sessionId);

    const running = claim.begin(
      {
        subjectId: input.subjectId,
        sessionId: input.sessionId,
        conversationId: session.conversationId,
        runId: currentRunId ?? input.runId,
        questionPages: questionPages as number[],
        schemePages: schemePages as number[],
        fingerprint: {
          questionSha256: manifest?.questionSha256 ?? null,
          schemeSha256: manifest?.schemeSha256 ?? null,
          pageRanges: manifest?.pageRanges ?? { question: null, scheme: null },
        },
        context,
        // A retry repairs one page; it must not rewrite the run's totals.
        preserveRunTotals: true,
      },
      session.deps,
    );
    // Hand the run's promise back so the caller can end its reservation at admission.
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
    if (runId) {
      const current = await session.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, pageKey), context);
      if (current) return current;
    }
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    for (const candidate of manifest?.previous ?? []) {
      const older = await session.harness.snapshot(PageAnalysisDoc, pageDocKey(candidate, pageKey), context);
      if (older) return older;
    }
    return undefined;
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
  ): Promise<{ stale: boolean; reasons: readonly ("pdf_replaced_or_removed" | "page_range_changed")[] }> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, this.#context);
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
    const mapped: PageAnalysis = {
      pageKey: page.pageKey,
      runId: page.runId,
      slot: page.slot,
      pageNumber: page.pageNumber,
      producer: page.producer,
      status: page.status,
      approachEvidence: { ...page.approachEvidence },
      pageHeightPt: page.pageHeightPt,
      nativeEvidence: page.nativeEvidence ? { ...page.nativeEvidence } : null,
      transcript: page.transcript,
      sectionHeading: page.sectionHeading,
      sectionTag: page.sectionTag,
      blocks: fromBlockDocs(page.blocks) as PageAnalysis["blocks"],
      figures: fromFigureDocs(page.figures) as PageAnalysis["figures"],
      confidence: page.confidence,
      prompt: { ...page.prompt },
      modelId: page.modelId,
      providerId: page.providerId,
      renderSettings: { ...page.renderSettings },
      requestSettings: { ...page.requestSettings },
      usage: { ...page.usage },
      latencyMs: page.latencyMs,
      attempts: page.attempts,
      flags: page.flags as PageAnalysis["flags"],
      error: page.error ? { ...page.error } : null,
      committedAt: page.committedAt,
    };

    // A schema edit must re-derive the tag LOCALLY on the read path (owner §15b.7,
    // contract §16k). Until this call existed, `retagPage` was tested but never invoked, so a
    // user's schema change had no effect on a committed page (review finding 4).
    //
    // It re-derives from the page's own recorded heading — no PDF read, no model call, no
    // rewrite of committed evidence — and is skipped entirely when the session has no schema.
    return this.#retagIfSchema(mapped, subjectId);
  }

  /**
   * Re-derive one page's section tag against the session's current schema, if there is one.
   *
   * A page whose tag cannot change is returned by identity, so a caller can tell that nothing
   * happened. A schema problem is not fatal here: a page that was committed can still be
   * displayed, and blocking a read on a broken schema file would hide evidence the user
   * already paid for.
   */
  async #retagIfSchema(page: PageAnalysis, subjectId: string): Promise<PageAnalysis> {
    const loadSchema = this.#loadSchemaForSubject;
    if (!loadSchema) return page;
    try {
      const schema = await loadSchema(subjectId);
      return schema ? retagPage(page, schema) : page;
    } catch {
      // A schema that cannot be read leaves the stored tag in place; analysis is what blocks
      // on it (§15), not the display of pages that are already committed.
      return page;
    }
  }

  /**
   * How a read derives the session's schema.
   *
   * Injected because the schema store belongs to the IPC layer, and because a read must not
   * depend on the file system being reachable to show a committed page.
   */
  setSchemaLoader(loader: (subjectId: string) => Promise<ParsedSchema | null>): void {
    this.#loadSchemaForSubject = loader;
  }

  #loadSchemaForSubject: ((subjectId: string) => Promise<ParsedSchema | null>) | null = null;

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
    readonly bytes: Uint8Array;
    readonly longEdgePx: number;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
    readonly textRuns: number;
    readonly sha256: string;
    /** The renderer that submitted the bytes, when main knows it. */
    readonly senderId?: number | null;
  }): Promise<BitmapAcceptance> {
    const session = await this.#requireOpen(input.subjectId, input.sessionId, this.#context, {
      forWork: true,
    });

    if (!session.selected.has(input.pageKey)) {
      return { accepted: false, code: "page_out_of_range", message: "page is outside the selected range" };
    }

    const digest = createHash("sha256").update(input.bytes).digest("hex");
    if (digest !== input.sha256) {
      return { accepted: false, code: "duplicate", message: "the bitmap did not match its declared digest" };
    }

    const context = this.#context;
    const run = await session.harness.snapshot(RunStateDocToken, session.conversationId, context).catch(() => undefined);
    if (run && run.runId !== "" && run.runId !== input.runId) {
      return { accepted: false, code: "unknown_run", message: "that run is not the live run" };
    }

    return session.broker.accept({
      runId: input.runId,
      pageKey: input.pageKey,
      bytes: input.bytes,
      mimeType: "image/png",
      pixelWidth: input.pixelWidth,
      pixelHeight: input.pixelHeight,
      longEdgePx: input.longEdgePx,
      textRuns: input.textRuns,
      // Review round 2, finding 2: the sender was accepted by this method and then dropped,
      // so the broker's sender binding was never exercised by the product.
      senderId: input.senderId ?? null,
    });
  }

  /** The manifest as stored, or `null` when the session has never been analysed. */
  async manifest(subjectId: string, sessionId: string): Promise<{
    runId: string | null;
    status: AnalysisStatus;
    questionSha256: string | null;
    schemeSha256: string | null;
    pageRanges: { question: string | null; scheme: string | null };
  } | null> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, this.#context);
    if (!manifest) return null;
    return {
      runId: manifest.runId,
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

  /** The run state, for the IPC `analysis:state` response. */
  async state(
    subjectId: string,
    sessionId: string,
    context: Context = this.#context,
  ): Promise<{
    status: AnalysisStatus;
    runId: string | null;
    pagesTotal: number;
    pagesDone: number;
    pagesFailed: number;
    modelCalls: number;
    stale: boolean;
    staleReasons: readonly string[];
  }> {
    const session = await this.#requireOpen(subjectId, sessionId, this.#context);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    const run = await session.harness.snapshot(RunStateDocToken, session.conversationId, context);

    // Staleness is computed HERE, on read, from the live files (contract §10.2). The review
    // found `computeStaleness` existed only as a unit-tested helper with no product caller,
    // so `analysis:state` reported a stale analysis as current forever.
    const staleness = await this.staleness(subjectId, sessionId);

    const stored = manifest?.status ?? "not_started";
    return {
      // A stale analysis reports `stale`, not its stored terminal status: the icon, the
      // overlay and the button all key off this one value.
      status: staleness.stale ? "stale" : stored,
      runId: manifest?.runId ?? null,
      pagesTotal: run?.pagesTotal ?? 0,
      pagesDone: run?.pagesDone ?? 0,
      pagesFailed: run?.pagesFailed ?? 0,
      modelCalls: run?.modelCalls ?? 0,
      stale: staleness.stale,
      staleReasons: staleness.reasons,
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
  async #requireOpen(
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
  ): Promise<SessionExtras> {
    const extras = this.#sessions.get(this.#key(subjectId, sessionId));
    if (!extras) throw new Error("the analysis harness is not open for this session");
    // A session whose shutdown has begun accepts no new WORK (round 4, finding 3). The check is
    // on the flag, which is set synchronously, so it cannot race the drain. Reads stay allowed.
    if (extras.closing && options?.forWork) {
      throw new Error("the analysis harness is closing for this session");
    }
    // The REAL extras object is returned, not a copy: `selected` is reassigned per run and
    // the broker reads it through the map. Returning a spread made every page look
    // "out of range" because the assignment landed on a throwaway object.
    return extras;
  }
}

/** Bitmap a caller may hand straight to the broker (used by the IPC layer). */
export type { BitmapAcceptance, PageBitmap };
