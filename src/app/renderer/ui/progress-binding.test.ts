/**
 * The progress-binding rule, tested with the exact race the handoff names.
 *
 * The scenario: run A is reporting, the user starts run B (a new run, whose first event carries a
 * LOW `seq` because each run numbers its own events), and A's last event arrives late. Both naive
 * orderings fail it — comparing `seq` alone freezes the display at B's start, and applying every
 * event lets A repaint B — so the rule is stated once and pinned here.
 */

import { describe, expect, it } from "vitest";
import { acceptProgress, bindingStillCurrent } from "./progress-binding.js";

const BINDING = { subjectId: "s".repeat(32), sessionId: "b".repeat(32), runId: null as string | null };
const RUN_A = "run-A";
const RUN_B = "run-B";

function event(input: { runId: string; seq: number; sessionId?: string; subjectId?: string }) {
  return {
    subjectId: input.subjectId ?? BINDING.subjectId,
    sessionId: input.sessionId ?? BINDING.sessionId,
    runId: input.runId,
    seq: input.seq,
  };
}

describe("progress binding — run A → run B with a lower B sequence", () => {
  it("accepts B's first event even though its seq is lower than A's last", () => {
    // A has been displayed and reported up to seq 40.
    const shown = { ...BINDING, runId: RUN_B };
    const afterA = acceptProgress(event({ runId: RUN_A, seq: 40 }), { ...BINDING, runId: RUN_A }, null);
    expect(afterA.accept).toBe(true);

    // The screen switches to B. B legitimately starts at seq 1.
    const firstB = acceptProgress(event({ runId: RUN_B, seq: 1 }), shown, null);
    // A seq-only comparison would reject this and leave the screen showing A's counters forever.
    expect(firstB.accept).toBe(true);
    expect(firstB.accept && firstB.mark).toEqual({ runId: RUN_B, seq: 1 });
  });

  it("refuses A's late event once B is the displayed run, even though A's seq is higher", () => {
    const shown = { ...BINDING, runId: RUN_B };
    const afterB = acceptProgress(event({ runId: RUN_B, seq: 1 }), shown, null);
    expect(afterB.accept).toBe(true);
    if (!afterB.accept) return;

    // The defect this test was written to catch: with a per-run seq comparison only, A's seq 41 is
    // a "different run", so it would be accepted as a new baseline and repaint B's counters.
    expect(acceptProgress(event({ runId: RUN_A, seq: 41 }), shown, afterB.mark)).toEqual({
      accept: false,
      reason: "other_run",
    });
  });

  it("accepts the first event while no run is displayed yet, so the screen cannot deadlock", () => {
    // Before the first `analysis:state` reply there is no displayed run. Refusing everything would
    // stall until a read landed; accepting lets the screen show live progress immediately, and the
    // read that follows confirms the run id.
    const verdict = acceptProgress(event({ runId: RUN_A, seq: 1 }), BINDING, null);
    expect(verdict.accept).toBe(true);
  });

  it("drops a duplicate and an out-of-order delivery within one run", () => {
    const shown = { ...BINDING, runId: RUN_A };
    const first = acceptProgress(event({ runId: RUN_A, seq: 5 }), shown, null);
    expect(first.accept).toBe(true);
    if (!first.accept) return;
    expect(acceptProgress(event({ runId: RUN_A, seq: 5 }), shown, first.mark)).toEqual({
      accept: false,
      reason: "stale_seq",
    });
    expect(acceptProgress(event({ runId: RUN_A, seq: 4 }), shown, first.mark)).toEqual({
      accept: false,
      reason: "stale_seq",
    });
    expect(acceptProgress(event({ runId: RUN_A, seq: 6 }), shown, first.mark).accept).toBe(true);
  });

  it("refuses an event for a different subject or session outright", () => {
    expect(acceptProgress(event({ runId: RUN_A, seq: 1, sessionId: "c".repeat(32) }), BINDING, null)).toEqual({
      accept: false,
      reason: "other_session",
    });
    expect(acceptProgress(event({ runId: RUN_A, seq: 1, subjectId: "d".repeat(32) }), BINDING, null)).toEqual({
      accept: false,
      reason: "other_session",
    });
  });

  it("refuses a read whose binding has been left, and accepts one still current", () => {
    expect(bindingStillCurrent(BINDING, BINDING)).toBe(true);
    expect(bindingStillCurrent(BINDING, null)).toBe(false);
    expect(bindingStillCurrent(BINDING, { ...BINDING, sessionId: "z".repeat(32) })).toBe(false);
  });

  it("NEGATIVE CONTROL: dropping the displayed-run check re-admits the superseded run", () => {
    // The first draft of this module compared `seq` per run and nothing else. Reproduce that rule
    // here and show the case it fails, so the third clause cannot be deleted as "redundant".
    const naive = (
      incoming: { subjectId: string; sessionId: string; runId: string; seq: number },
      mark: { runId: string; seq: number } | null,
    ): boolean => {
      if (incoming.subjectId !== BINDING.subjectId || incoming.sessionId !== BINDING.sessionId) return false;
      if (mark && mark.runId === incoming.runId && incoming.seq <= mark.seq) return false;
      return true;
    };
    const mark = { runId: RUN_B, seq: 1 };
    // The naive rule accepts the late A event; the shipped rule refuses it.
    expect(naive(event({ runId: RUN_A, seq: 41 }), mark)).toBe(true);
    expect(acceptProgress(event({ runId: RUN_A, seq: 41 }), { ...BINDING, runId: RUN_B }, mark).accept).toBe(false);
  });
});
