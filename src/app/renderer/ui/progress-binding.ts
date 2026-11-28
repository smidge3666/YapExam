/**
 * The one decision about whether a progress push may be applied.
 *
 * Extracted from the hook so it can be tested as arithmetic rather than through a React tree. The
 * handoff names the case explicitly: **run A → run B with a lower initial B sequence, plus a later
 * event from A**. Three naive implementations fail it:
 *
 * - comparing `seq` alone freezes the display at B's start, because B's first event is lower than
 *   A's last;
 * - applying every event lets A's late delivery overwrite B's counters (A's `seq` is higher, so a
 *   per-run comparison cannot tell it from B's own next event — this was the real hole in the
 *   first draft of this module);
 * - trusting `seq` without a run ignores that each run numbers its own events.
 *
 * The rule therefore has THREE parts, in this order: the session binding, then the **displayed
 * run**, then `seq` **within that run**.
 */

import type { IpcRequest } from "@shared/ipc.js";

/** The subject + session + run a viewer is currently bound to. */
export interface ProgressBinding {
  readonly subjectId: string;
  readonly sessionId: string;
  /**
   * The run the session screen is displaying.
   *
   * `null` before the first `analysis:state` reply establishes one. An event arriving then is
   * buffered by acceptance, not by being stored: the caller re-reads state, which sets the run,
   * and the next event is judged against it. Accepting the first event is what avoids a deadlock
   * where the screen waits for a run id only a push would provide.
   */
  readonly runId: string | null;
}

/** The last accepted event for one run. */
export interface ProgressMark {
  readonly runId: string;
  readonly seq: number;
}

export type ProgressVerdict =
  /** Not this session's event: discard without touching any state. */
  | { readonly accept: false; readonly reason: "other_session" }
  /** An event from a run the screen is not showing: the superseded-run case. */
  | { readonly accept: false; readonly reason: "other_run" }
  /** Same run, `seq` did not advance: a duplicate or an out-of-order replay. */
  | { readonly accept: false; readonly reason: "stale_seq" }
  | { readonly accept: true; readonly mark: ProgressMark };

/**
 * Decide one push.
 *
 * `mark` is `null` when nothing has been accepted yet. A run change is a NEW baseline rather than
 * a comparison, which is what lets a new run start at any `seq`.
 */
export function acceptProgress(
  event: Pick<IpcRequest<"analysis:progress">, "subjectId" | "sessionId" | "runId" | "seq">,
  binding: ProgressBinding,
  mark: ProgressMark | null,
): ProgressVerdict {
  if (event.subjectId !== binding.subjectId || event.sessionId !== binding.sessionId) {
    return { accept: false, reason: "other_session" };
  }
  // The displayed run, when known, is authoritative. This is the check that rejects a late event
  // from a superseded run: its `seq` may be higher, so sequence alone can never tell it apart from
  // the current run's next event.
  if (binding.runId !== null && event.runId !== binding.runId) {
    return { accept: false, reason: "other_run" };
  }
  // Only compare inside one run.
  if (mark && mark.runId === event.runId && event.seq <= mark.seq) {
    return { accept: false, reason: "stale_seq" };
  }
  return { accept: true, mark: { runId: event.runId, seq: event.seq } };
}

/**
 * Does a read's reply still belong to the binding that issued it?
 *
 * Every async read in the session screen carries the identity it was issued for and checks it
 * here. A `null` current binding means the user left, so nothing may be applied.
 */
export function bindingStillCurrent(
  issued: { readonly subjectId: string; readonly sessionId: string },
  current: { readonly subjectId: string; readonly sessionId: string } | null,
): boolean {
  return current !== null && current.subjectId === issued.subjectId && current.sessionId === issued.sessionId;
}
