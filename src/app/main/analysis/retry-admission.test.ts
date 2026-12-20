import { describe, expect, it } from "vitest";
import { SUBJECT, SESSION, setup, SUBJECT_TEST_TIMEOUT } from "../test-support/retry-fixture.js";

describe("state and retry agree about staleness (review round 5, finding 1)", () => {
  /**
   * The reviewer reproduced this in the real service: a one-page run failed, then saving ALL
   * pages (`{question: null, scheme: null}`) made `analysis:state` say `stale`, but retry still
   * called the stub and marked the old run complete.
   *
   * The cause was that `{null, null}` is a legitimate selection ("All") AND the initial value, so
   * retry treated an explicitly saved All as "never recorded" and skipped the comparison. State
   * and retry now share one comparison keyed on an explicit saved flag.
   */
  it("narrow -> All is stale, and retry is refused with zero calls", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-narrow", questionPages: [1], questionRange: "1" });

      // The user widens the selection to ALL pages. This IS a change from "1".
      await f.service.setPageRanges(SUBJECT, SESSION, { question: null, scheme: null });

      // State must call the run stale.
      const state = await f.service.state(SUBJECT, SESSION);
      expect(state.stale).toBe(true);
      expect(state.staleReasons).toContain("page_range_changed");

      // And retry must refuse it, with no model call.
      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-narrow-2",
        }),
      ).rejects.toThrow(/selection changed/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("All -> narrow is stale, and retry is refused with zero calls", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      // A run made with ALL pages selected.
      await f.startRun({ runId: "run-all", questionPages: [1, 2, 3], questionRange: null });

      // The user narrows to one page.
      await f.service.setPageRanges(SUBJECT, SESSION, { question: "1", scheme: null });

      const state = await f.service.state(SUBJECT, SESSION);
      expect(state.stale).toBe(true);

      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-all-2",
        }),
      ).rejects.toThrow(/selection changed/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("an UNCHANGED All selection is not stale, and a repair is allowed", async () => {
    // The complement: if the flag is confused, the fix would refuse every retry after an
    // explicit All, which is the opposite failure.
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-all-2", questionPages: [1], questionRange: null });
      await f.service.setPageRanges(SUBJECT, SESSION, { question: null, scheme: null });

      const state = await f.service.state(SUBJECT, SESSION);
      expect(state.stale).toBe(false);

      f.setFailing(false);
      const before = f.calls.length;
      await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-all-3",
      });
      // Allowed, and exactly one call: the repair actually ran.
      expect(f.calls.length - before).toBe(1);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});

describe("two overlapping retries: exactly one wins, the loser changes nothing (review round 6)", () => {
  /**
   * The reviewer reproduced this with a controlled pause in the real service: two pages had
   * failed, retry A (`q:01`) was held at its first snapshot, retry B (`q:02`) reached its bitmap
   * request, then A was released. A correctly reported "already in progress" — but had ALREADY
   * replaced `session.selected`, so B's valid bitmap was rejected as `page_out_of_range`.
   *
   * The fix claims the run slot synchronously before the preflight's first await, so the loser
   * throws having mutated nothing. These tests assert that outcome directly, on the state the
   * product reads, rather than by re-deriving it from a model-call count.
   */
  it("a second retry started while the first is in preflight is refused, and the first still runs", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      // Two pages fail, so both are retryable.
      const seeded = await f.startRun({
        runId: "run-two",
        questionPages: [1, 2],
        questionRange: "1-2",
      });
      expect(seeded.pagesFailed).toBe(2);

      f.setFailing(false);

      // Start A. Its claim is taken synchronously, so it already owns the slot the moment this
      // call begins — no pause hook is needed, and no sleep decides the outcome.
      const a = f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-two-a",
      });

      // B arrives while A is in preflight. It must be refused with nothing changed.
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:02",
          runId: "run-two-b",
        }),
      ).rejects.toThrow(/already in progress/);

      // A completes normally: the refusal did not disturb it.
      const progress = await a;
      expect(progress.runId).toBe("run-two");
      // A repaired q:01 and left q:02's failed record alone.
      const repaired = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(repaired?.status).toBe("committed");
      const untouched = await f.service.readPage(SUBJECT, SESSION, "q:02");
      expect(untouched?.status).toBe("failed");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("the LOSER's bitmap is still accepted, because the winner's selection is intact", async () => {
    // This is the concrete symptom the reviewer saw: B's bitmap rejected as `page_out_of_range`
    // because A had replaced the selection with its own single page.
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-sel", questionPages: [1, 2], questionRange: "1-2" });
      f.setFailing(false);

      const a = f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-sel-a",
      });
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:02",
          runId: "run-sel-b",
        }),
      ).rejects.toThrow(/already in progress/);
      await a;

      // After the winner's run has settled, the page that was selected for A must not have been
      // left behind as a narrower "active selection" that refuses other pages forever.
      const before = f.calls.length;
      const second = await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:02",
        runId: "run-sel-c",
      });
      expect(second.runId).toBe("run-sel");
      // The second repair actually ran (a model call was made for q:02), proving its bitmap was
      // accepted rather than refused as out of range.
      expect(f.calls.length).toBeGreaterThan(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("Start during a retry preflight is refused, and the retry still completes", async () => {
    // The reviewer also asked for Start-versus-retry coverage. `start` claims through the same
    // slot, so whichever arrives first wins and the other changes nothing.
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-mixed", questionPages: [1], questionRange: "1" });
      f.setFailing(false);

      const retrying = f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-mixed-r",
      });

      await expect(
        f.startRun({ runId: "run-mixed-s", questionPages: [1, 2, 3], questionRange: "1-3" }),
      ).rejects.toThrow(/already in progress/);

      const progress = await retrying;
      expect(progress.runId).toBe("run-mixed");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});
