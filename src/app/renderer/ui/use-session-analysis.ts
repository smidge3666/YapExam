/**
 * The session screen's analysis state (Gate 4): status, progress, estimates and the overlay's
 * evidence, bound to one subject + session + run.
 *
 * The binding rules are the whole reason this is a hook rather than fields in a component, and
 * each one has been a defect elsewhere in this project:
 *
 * 1. **Everything is keyed by subject + session.** A reply that arrives after the user switched
 *    sessions is discarded, not applied to the new session's state.
 * 2. **Progress is keyed by run.** `seq` is compared **only** within the same run (contract §9.5).
 *    A new run may start at a lower `seq`, so comparing blindly across runs would freeze the
 *    display; comparing without any run identity would let run A's last event paint run B.
 * 3. **Late replies are refused.** Every async read carries the identity it was issued for and
 *    checks it against the identity current at the moment it lands.
 * 4. **One unsubscribe.** The progress listener is removed on unmount and on switch, so a dead
 *    tree cannot be written to.
 *
 * It is a read-only view of main's decisions. It never starts anything, and every action it
 * exposes is an explicit user gesture passed in by the caller.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisEstimate, AnalysisStatus } from "@shared/analysis.js";
import type { PairingStatus } from "@shared/pairing.js";
import type { IpcRequest } from "@shared/ipc.js";
import type { QuestionUnitView } from "@shared/question-unit.js";
import { acceptProgress, bindingStillCurrent, type ProgressMark } from "./progress-binding.js";

/** The status main reports plus the staleness reasons it derived on the same read. */
export interface AnalysisStateView {
  readonly status: AnalysisStatus;
  readonly runId: string | null;
  readonly pagesTotal: number;
  readonly pagesDone: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly stale: boolean;
  readonly staleReasons: readonly string[];
  /** The current run's failed pages, so Retry names pages the run actually recorded (Gate 4). */
  readonly failedPages?: readonly {
    readonly pageKey: string;
    readonly pageNumber: number;
    readonly slot: "question" | "scheme";
    readonly error: string | null;
  }[];
}

/** One run's live progress, as last accepted. */
export interface RunProgressView {
  readonly runId: string;
  readonly status: string;
  readonly pagesDone: number;
  readonly pagesTotal: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly currentPageKey: string | null;
  readonly pairing: PairingStatus;
  readonly pairingCoverage: string;
  readonly pairingReasons: readonly string[];
}

export interface SessionAnalysisView {
  readonly state: AnalysisStateView | null;
  readonly progress: RunProgressView | null;
  readonly estimate: AnalysisEstimate | null;
  readonly estimateError: string | null;
  readonly loading: boolean;
  /** The current run's stitched units, for the overlay (Gate 4). Empty until a run commits. */
  readonly units: readonly QuestionUnitView[];
  /** Re-read `analysis:state` (after start/stop/retry/slot change). */
  refresh(): Promise<void>;
  /** Re-read the units — after a run settles or a schema edit re-tags them. */
  refreshUnits(): Promise<void>;
  /** Ask main for a fresh estimate for these ranges. Starts nothing. */
  loadEstimate(ranges: { question: string | null; scheme: string | null }): Promise<void>;
}

const EMPTY: AnalysisStateView = {
  status: "not_started",
  runId: null,
  pagesTotal: 0,
  pagesDone: 0,
  pagesFailed: 0,
  modelCalls: 0,
  stale: false,
  staleReasons: [],
};

/**
 * Read one session's analysis state and follow its progress.
 *
 * `enabled` is false for the scheme viewer's *scheme-only* case and for a session with no PDFs;
 * when false the hook does no I/O at all. It is a parameter rather than a guard inside the effect
 * so the effect's dependency list stays honest about what it reads.
 */
export function useSessionAnalysis(
  subjectId: string | null,
  sessionId: string | null,
  enabled: boolean,
): SessionAnalysisView {
  const [state, setState] = useState<AnalysisStateView | null>(null);
  const [progress, setProgress] = useState<RunProgressView | null>(null);
  const [estimate, setEstimate] = useState<AnalysisEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [units, setUnits] = useState<readonly QuestionUnitView[]>([]);
  const [loading, setLoading] = useState(false);

  /**
   * The identity current at any moment, readable from an async continuation.
   *
   * A `ref` rather than state because it must be read synchronously after an await: React state
   * read in a closure is the value from the render that created it, which is exactly how a late
   * reply gets applied to the wrong session.
   */
  const identity = useRef<{ subjectId: string; sessionId: string } | null>(null);
  /**
   * The run the screen is currently DISPLAYING, readable from the progress listener.
   *
   * A `ref` for the same reason `identity` is: the listener is installed once per binding, so a
   * closure over `state` would see the run from the render that created it and would judge every
   * later event against a stale run. This is what rejects a superseded run's late event
   * (`progress-binding.ts` clause 2), and it is set from the authoritative `analysis:state` read.
   */
  const displayedRun = useRef<string | null>(null);
  /**
   * The last settlement whose units were loaded (`runId:status:pagesDone:pagesFailed`).
   *
   * A read that reports the same settlement loads nothing, which is what stops the
   * read → units → render → read loop.
   */
  const settledSignature = useRef<string | null>(null);
  /** The last accepted progress event, so a stale or duplicated `seq` is dropped. */
  const lastProgress = useRef<ProgressMark | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshUnits = useCallback(async () => {
    const target = identity.current;
    if (!target) return;
    const result = await window.harness["analysis:units"](target);
    // Same identity rule as every other read: a reply for a session the user left is discarded.
    if (!mounted.current || !bindingStillCurrent(target, identity.current)) return;
    setUnits(result.ok ? result.value : []);
  }, []);

  const read = useCallback(async (target: { subjectId: string; sessionId: string }) => {
    setLoading(true);
    const result = await window.harness["analysis:state"](target);
    // Discard a reply for a session the user has left. Without this, opening session B while A's
    // read is in flight would paint A's counters onto B.
    if (!mounted.current || !bindingStillCurrent(target, identity.current)) return;
    setLoading(false);
    if (!result.ok) return;
    const value = result.value as AnalysisStateView & { status: AnalysisStatus };
    setState(value);
    // The authoritative run for this session, used to reject a superseded run's late push. Only a
    // read sets it: a push can tell us a run exists, but not that it is still the current one.
    if (displayedRun.current !== value.runId) {
      displayedRun.current = value.runId;
      lastProgress.current = null;
      setProgress(null);
      // A run change is the one moment the unit set must be re-read: the boxes on screen belong
      // to the run that produced them, and a superseded run's units are dropped by `boxesByPage`.
      void refreshUnits();
    } else if (value.status === "complete" || value.status === "complete_with_failures") {
      // A settled run's units are re-read once per settlement, not once per read.
      //
      // Without this guard the sequence is a loop: the terminal-status push calls `refresh()`, which
      // reads state, which re-reads the units, which re-renders, which ... — and `readUnits`
      // re-renders the whole derivation on every call. The signature is (run, status, counts), i.e.
      // the things a settlement changes; a read that changes none of them is a no-op.
      const signature = `${value.runId ?? "none"}:${value.status}:${value.pagesDone}:${value.pagesFailed}`;
      if (settledSignature.current !== signature) {
        settledSignature.current = signature;
        void refreshUnits();
      }
    }
  }, [refreshUnits]);

  const refresh = useCallback(async () => {
    const target = identity.current;
    if (!target) return;
    await read(target);
  }, [read]);

  const loadEstimate = useCallback(    async (ranges: { question: string | null; scheme: string | null }) => {
      const target = identity.current;
      if (!target) return;
      setEstimateError(null);
      const result = await window.harness["analysis:estimate"]({
        ...target,
        questionPageRange: ranges.question,
        schemePageRange: ranges.scheme,
      });
      if (!mounted.current || !bindingStillCurrent(target, identity.current)) return;
      if (result.ok) setEstimate(result.value);
      else {
        setEstimate(null);
        setEstimateError(result.error.message);
      }
    },
    [],
  );

  // Bind (or unbind) to one session. The identity is set BEFORE any read is issued, so a read can
  // never land against an identity it was not issued for.
  useEffect(() => {
    if (!enabled || !subjectId || !sessionId) {
      identity.current = null;
      displayedRun.current = null;
      lastProgress.current = null;
      setState(null);
      setProgress(null);
      setEstimate(null);
      setEstimateError(null);
      setUnits([]);
      return;
    }
    const target = { subjectId, sessionId };
    identity.current = target;
    lastProgress.current = null;
    displayedRun.current = null;
    settledSignature.current = null;
    setProgress(null);
    setEstimate(null);
    setEstimateError(null);
    setUnits([]);
    void read(target);
    return () => {
      // Leaving this session stops it receiving progress. The listener below removes itself, and
      // any in-flight read is discarded by the identity check.
      identity.current = null;
    };
  }, [enabled, subjectId, sessionId, read]);

  // One listener for the whole binding, removed on switch and unmount.
  useEffect(() => {
    if (!enabled || !subjectId || !sessionId) return;
    const binding = { subjectId, sessionId, runId: displayedRun.current };
    const unsubscribe = window.harness.onAnalysisProgress(
      (event: IpcRequest<"analysis:progress">) => {
        // One decision, tested separately with the run A → B case (progress-binding.test.ts).
        // `binding.runId` is read at accept time, not captured at install time, so a run that the
        // state read has since established is the one enforced.
        const verdict = acceptProgress(event, { ...binding, runId: displayedRun.current }, lastProgress.current);
        if (!verdict.accept) return;
        lastProgress.current = verdict.mark;
        setProgress({
          runId: event.runId,
          status: event.status,
          pagesDone: event.pagesDone,
          pagesTotal: event.pagesTotal,
          pagesFailed: event.pagesFailed,
          modelCalls: event.modelCalls,
          currentPageKey: event.currentPageKey,
          pairing: event.pairing,
          pairingCoverage: event.pairingCoverage,
          pairingReasons: event.pairingReasons,
        });
        // A terminal status is also worth a state read: the manifest is authoritative for
        // staleness and the button set, and a push cannot derive staleness.
        if (event.status !== "running" && event.status !== "stopping") void refresh();
      },
    );
    return unsubscribe;
  }, [enabled, subjectId, sessionId, refresh]);

  // Re-read when the window regains focus: a run may have settled while the app was in the
  // background, and a stale button is worse than a slightly late one. Cheap: one durable read.
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [enabled, refresh]);

  const resolved = state ?? (enabled && subjectId && sessionId && loading ? EMPTY : null);
  return { state: resolved, progress, estimate, estimateError, loading, units, refresh, refreshUnits, loadEstimate };
}
