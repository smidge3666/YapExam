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

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  ActivePageKeyLists,
  ActivePageKeys,
  AnalysisEstimate,
  AnalysisEta,
  RemainingPages,
  SettledPage,
  SlowPageKeyLists,
  SlowPageKeys,
  StructureState,
} from "@shared/analysis.js";
import type { PairingStatus } from "@shared/pairing.js";
import type { IpcRequest, IpcResponse } from "@shared/ipc.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { acceptProgress, bindingStillCurrent, type ProgressMark } from "./progress-binding.js";
import { applyPageSettlements, type PageSettlement } from "./page-map-state.js";

/** The status main reports plus the staleness reasons it derived on the same read. */
export type AnalysisStateView = IpcResponse<"analysis:state">;

/** A v4 run exposes units only after the verified structure is durable. */
export function structureAllowsUnits(state: AnalysisStateView | null, progress?: Pick<RunProgressView, "runId" | "status" | "structureState"> | null): boolean {
  const current = progress && (state?.runId == null || progress.runId === state.runId) ? progress : null;
  if (!state?.structure) return !current?.structureState; // historical v3 behavior; a v4 push alone is not durable
  return (state.structure.state === "ready" || state.structure.state === "review") &&
    state.status !== "running" && state.status !== "stopping" &&
    !(current && (current.status === "running" || current.status === "stopping" || current.structureState === "extracting" || current.structureState === "structuring" || current.structureState === "interrupted"));
}

/** One run's live progress, as last accepted. */
export interface RunProgressView {
  readonly runId: string;
  readonly seq: number;
  readonly status: string;
  readonly structureState?: StructureState;
  readonly pagesDone: number;
  readonly pagesTotal: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly currentPageKey: string | null;
  readonly currentPageKeys: ActivePageKeys;
  readonly activePageKeysBySlot?: ActivePageKeyLists;
  readonly remainingPages: RemainingPages;
  readonly eta: AnalysisEta | null;
  readonly settledPage: SettledPage | null;
  readonly slowPages: SlowPageKeys;
  readonly slowPageKeys?: SlowPageKeyLists;
  readonly pairing: PairingStatus;
  readonly pairingCoverage: string;
  readonly pairingReasons: readonly string[];
}

interface BoundEstimate {
  readonly key: string;
  readonly value: AnalysisEstimate | null;
  readonly error: string | null;
}

export interface SessionAnalysisView {
  readonly state: AnalysisStateView | null;
  readonly progress: RunProgressView | null;
  readonly estimate: BoundEstimate | null;
  readonly loading: boolean;
  /** The current run's stitched units, for the overlay (Gate 4). Empty until a run commits. */
  readonly units: readonly GradableUnit[];
  readonly structureAction?: "extracting" | "structuring" | null;
  /** Mask the prior projection immediately when an explicit action changes evidence. */
  beginStructureAction?(phase: "extracting" | "structuring"): () => void;
  /** Is this screen still bound? Re-check after every awaited user action before starting another. */
  isActive(): boolean;
  /** Re-read `analysis:state` (after start/stop/retry/slot change). */
  refresh(): Promise<void>;
  /** Re-read the units — after a run settles or a schema edit re-tags them. */
  refreshUnits(): Promise<void | readonly GradableUnit[]>;
  /** Ask main for a fresh estimate for these ranges. Starts nothing. */
  loadEstimate(ranges: { question: string | null; scheme: string | null }, key: string): Promise<void>;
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
  promptChanged: false,
  failedPages: [],
  pageStates: [],
  pageProgressSeq: 0,
  activePageKeys: { question: null, scheme: null },
  activePageKeysBySlot: { question: [], scheme: [] },
};

/**
 * Read one session's analysis state and follow its progress.
 *
 * `enabled` is false while leaving the session; when false the hook does no I/O. It is a parameter rather than a guard inside the effect
 * so the effect's dependency list stays honest about what it reads.
 */
export function useSessionAnalysis(
  subjectId: string | null,
  sessionId: string | null,
  enabled: boolean,
): SessionAnalysisView {
  const [state, setState] = useState<AnalysisStateView | null>(null);
  const [progress, setProgress] = useState<RunProgressView | null>(null);
  const [estimate, setEstimate] = useState<BoundEstimate | null>(null);
  const estimateRevision = useRef(0);
  const stateRevision = useRef(0);
  const unitsRevision = useRef(0);
  const [units, setUnits] = useState<readonly GradableUnit[]>([]);
  const [loading, setLoading] = useState(false);
  const [structureAction, setStructureAction] = useState<"extracting" | "structuring" | null>(null);
  const structureActionRevision = useRef(0);
  const beginStructureAction = useCallback((phase: "extracting" | "structuring") => {
    const revision = ++structureActionRevision.current;
    setStructureAction(phase);
    return () => { if (revision === structureActionRevision.current) setStructureAction(null); };
  }, []);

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
  const unitsSignature = useRef<string | null>(null);
  const unitsAllowed = useRef(true);
  /** The last accepted progress event, so a stale or duplicated `seq` is dropped. */
  const lastProgress = useRef<ProgressMark | null>(null);
  const lastStatus = useRef<string | null>(null);
  const latestPush = useRef<Pick<RunProgressView, "runId" | "seq" | "status" | "structureState"> | null>(null);
  // Keep the latest accepted settlement per page. A durable state response may have
  // been issued before these events; replay only events beyond its snapshot sequence.
  const settlements = useRef(new Map<string, PageSettlement>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshUnits = useCallback(async () => {
    const target = identity.current;
    const runId = displayedRun.current;
    if (!target || !runId || !unitsAllowed.current) return;
    const revision = ++unitsRevision.current;
    const result = await window.harness["analysis:units"](target);
    if (!mounted.current || target !== identity.current || runId !== displayedRun.current || revision !== unitsRevision.current || !unitsAllowed.current) return;
    const next = result.ok ? result.value.filter((unit) => unit.runId === runId) : [];
    setUnits(next);
    return next;
  }, []);

  const read = useCallback(async (target: { subjectId: string; sessionId: string }) => {
    const revision = ++stateRevision.current;
    setLoading(true);
    const result = await window.harness["analysis:state"](target);
    // Bind to this visit and the latest issued read, even when returning to the same session.
    if (!mounted.current || target !== identity.current || revision !== stateRevision.current) return;
    setLoading(false);
    if (!result.ok) return;
    const value = result.value;
    const newer = latestPush.current?.runId === value.runId && latestPush.current.seq > value.pageProgressSeq ? latestPush.current : null;
    unitsAllowed.current = !value.stale && structureAllowsUnits(value, newer);
    if (!unitsAllowed.current) {
      ++unitsRevision.current;
      unitsSignature.current = null;
      setUnits([]);
    }
    setState(applyPageSettlements(value, settlements.current.values()));
    // The authoritative run for this session, used to reject a superseded run's late push. Only a
    // read sets it: a push can tell us a run exists, but not that it is still the current one.
    if (displayedRun.current !== value.runId) {
      displayedRun.current = value.runId;
      if (lastProgress.current?.runId !== value.runId) lastProgress.current = null;
      for (const [pageKey, settlement] of settlements.current) {
        if (settlement.runId !== value.runId) settlements.current.delete(pageKey);
      }
      setUnits([]);
    }
    // Advance the acceptance floor to the durable read's sequence, while retaining a
    // newer event already accepted during that read.
    if (value.runId && (lastProgress.current?.runId !== value.runId ||
        lastProgress.current.seq < value.pageProgressSeq)) {
      lastProgress.current = { runId: value.runId, seq: value.pageProgressSeq };
      lastStatus.current = value.status;
    }
    setProgress(previous => previous?.runId === value.runId && !value.stale &&
      (previous.seq > value.pageProgressSeq || previous.seq === value.pageProgressSeq && (!value.structure || previous.status === value.status)) ? previous : null);
    for (const [pageKey, settlement] of settlements.current) {
      if (settlement.runId === value.runId && settlement.seq <= value.pageProgressSeq) settlements.current.delete(pageKey);
    }
    if (value.runId && unitsAllowed.current) {
      const signature = `${value.runId}:${value.status}:${value.pagesDone}:${value.pagesFailed}:${value.structure?.state ?? "v3"}:${value.structure ? value.pageProgressSeq : ""}`;
      if (unitsSignature.current !== signature) {
        unitsSignature.current = signature;
        void refreshUnits();
      }
    }
  }, [refreshUnits]);

  const refresh = useCallback(async () => {
    const target = identity.current;
    if (!target) return;
    await read(target);
  }, [read]);

  useEffect(() => {
    if (!enabled) return;
    const onSchemaChange = () => { void refresh(); };
    window.addEventListener("yapexam:schema-change", onSchemaChange);
    return () => window.removeEventListener("yapexam:schema-change", onSchemaChange);
  }, [enabled, refresh]);

  const loadEstimate = useCallback(async (ranges: { question: string | null; scheme: string | null }, key: string) => {
    const target = identity.current;
    if (!target) return;
    const revision = ++estimateRevision.current;
    setEstimate(null);
    const result = await window.harness["analysis:estimate"]({
      ...target,
      questionPageRange: ranges.question,
      schemePageRange: ranges.scheme,
    });
    if (revision !== estimateRevision.current || !mounted.current || !bindingStillCurrent(target, identity.current)) return;
    setEstimate(result.ok ? { key, value: result.value, error: null } : { key, value: null, error: result.error.message });
  }, []);

  // Bind (or unbind) to one session. The identity is set BEFORE any read is issued, so a read can
  // never land against an identity it was not issued for.
  useLayoutEffect(() => {
    ++structureActionRevision.current;
    setStructureAction(null);
    if (!enabled || !subjectId || !sessionId) {
      identity.current = null;
      displayedRun.current = null;
      lastProgress.current = null;
      lastStatus.current = null;
      latestPush.current = null;
      settlements.current.clear();
      setState(null);
      setProgress(null);
      setEstimate(null);
      setUnits([]);
      return;
    }
    const target = { subjectId, sessionId };
    identity.current = target;
    lastProgress.current = null;
    lastStatus.current = null;
    latestPush.current = null;
    settlements.current.clear();
    displayedRun.current = null;
    unitsSignature.current = null;
    unitsAllowed.current = true;
    setState(null);
    setProgress(null);
    setEstimate(null);
    setUnits([]);
    void read(target);
    return () => {
      // Leaving this session stops it receiving progress. The listener below removes itself, and
      // any in-flight read is discarded by the identity check.
      ++estimateRevision.current;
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
        if (!bindingStillCurrent(binding, identity.current)) return;
        const verdict = acceptProgress(event, { ...binding, runId: displayedRun.current }, lastProgress.current);
        if (!verdict.accept) return;
        lastProgress.current = verdict.mark;
        const statusChanged = lastStatus.current !== event.status || latestPush.current?.structureState !== event.structureState;
        lastStatus.current = event.status;
        latestPush.current = { runId: event.runId, seq: event.seq, status: event.status, structureState: event.structureState };
        if (event.structureState === "extracting" || event.structureState === "structuring" || event.structureState === "interrupted") {
          unitsAllowed.current = false;
          ++unitsRevision.current;
          unitsSignature.current = null;
          setUnits([]);
        }
        if (event.settledPage) {
          const settlement = { runId: event.runId, seq: event.seq, page: event.settledPage };
          settlements.current.set(`${event.runId}/${event.settledPage.pageKey}`, settlement);
          setState(previous => previous ? applyPageSettlements(previous, [settlement]) : previous);
        }
        setProgress({
          runId: event.runId,
          seq: event.seq,
          status: event.status,
          structureState: event.structureState,
          pagesDone: event.pagesDone,
          pagesTotal: event.pagesTotal,
          pagesFailed: event.pagesFailed,
          modelCalls: event.modelCalls,
          currentPageKey: event.currentPageKey,
          currentPageKeys: event.currentPageKeys,
          ...(event.activePageKeysBySlot ? { activePageKeysBySlot: event.activePageKeysBySlot } : {}),
          remainingPages: event.remainingPages,
          eta: event.eta,
          settledPage: event.settledPage,
          slowPages: event.slowPages,
          ...(event.slowPageKeys ? { slowPageKeys: event.slowPageKeys } : {}),
          pairing: event.pairing,
          pairingCoverage: event.pairingCoverage,
          pairingReasons: event.pairingReasons,
        });
        // Only finalization publishes a full paired projection. Scheme settlements do not
        // trigger units reads while the run is active.
        if (statusChanged || (event.status !== "running" && event.status !== "stopping") || displayedRun.current === null || event.pagesDone === event.pagesTotal) void refresh();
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
  return { state: resolved, progress, estimate, loading, structureAction, beginStructureAction, units: !structureAction && structureAllowsUnits(resolved, progress) ? units : [], isActive: () => identity.current !== null, refresh, refreshUnits, loadEstimate };
}
