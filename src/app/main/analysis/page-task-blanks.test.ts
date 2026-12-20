import { visionPage, visionReply } from "../test-support/vision-page.js";
import { describe, expect, it } from "vitest";
import { PageAnalysisDoc, PageAttemptDocFamily } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey, pageKeyFor } from "./run-manifest.js";
import { initialPage } from "./page-task.js";
import { type PageCallInput } from "./page-model-caller.js";
import { ctx, questionReply, openFixture, runPage, blankBitmap, selectPages } from "../test-support/page-task-fixture.js";

describe("durable exact-white blank results", () => {
  for (const slot of ["question", "scheme"] as const) {
    it(`carries context and continuation through two local blanks in ${slot}`, async () => {
      const calls: PageCallInput[] = [];
      const first = { ...visionPage(slot), ...(slot === "question" ? { sectionInstruction: "Answer all." } : {}) };
      const continuation = { ...visionPage(slot, { isContinuation: true,
        ...(slot === "question" ? { questionText: "(ii) State a reason." } : {
          schemeText: "is <u>stronger</u>.", schemeMaxMarks: null,
        }) }), openUnitAtPageEnd: null, ...(slot === "scheme" ? {parentTotals: [{unitId:"1",marks:9}]} : {}) };
      const fixture = await openFixture({
        replies: [visionReply(first), visionReply(continuation)],
        onCall: input => calls.push(input),
        bitmapOverride: request => [2, 3].includes(request.pageNumber) ? blankBitmap(request) : null,
      });
      const runId = "blank-chain";
      const keys = [1, 2, 3, 4].map(n => pageKeyFor(slot, n));
      try {
        await selectPages(fixture, runId, keys);
        for (let n = 1; n <= 4; n++) await runPage(fixture, { runId, slot, pageNumber: n, pageKey: keys[n-1]! });
        expect(calls).toHaveLength(2);
        expect(calls[1]).toMatchObject({ previousOpenUnitId: "1(a)", previousSectionHeading: "BAHAGIAN A",
          ...(slot === "question" ? { previousSectionInstruction: "Answer all." } : {}) });
        expect(calls[1]?.previousClosedUnitId).toBeUndefined();
        for (const pageKey of keys.slice(1, 3)) {
          const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, pageKey), ctx);
          expect(page).toMatchObject({
            producer: "local_blank", status: "committed", pageKind: "cover_or_blank",
            sectionHeading: "BAHAGIAN A", sectionTag: "bahagian a", openUnitAtPageEnd: "1(a)",
            ...(slot === "question" ? { sectionInstruction: "Answer all." } : {}),
            transcript: "", units: [], figures: [], confidence: null, flags: [], attempts: 1, modelCalls: 0,
            prompt: null, modelId: null, providerId: null, renderSettings: null, requestSettings: null, usage: null, latencyMs: null,
          });
          const attempt = await fixture.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, pageKey), 1), ctx);
          expect(attempt).toMatchObject({ producer: "local_blank", modelCalled: false, inputTokens: null, outputTokens: null, modelId: null, latencyMs: null });
          expect(fixture.logEvents.filter(e => e.pageKey === pageKey)).toEqual([
            { event: "analysis.task.commit", pageKey, runId, attempt: 1, status: "committed", imageCount: 0, rasterMs: expect.any(Number) },
          ]);
        }
        const last = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, keys[3]!), ctx);
        expect(last).toMatchObject({ producer: "vision", status: "committed", modelCalls: 1 });
        if (slot === "scheme") expect(last).toMatchObject({ transcript: "is <u>stronger</u>.", flags: [],
          units: [{ schemeText: "is <u>stronger</u>.", schemeMaxMarks: null }], parentTotals: [{unitId:"1",marks:9}] });
      } finally { await fixture.close(); }
    });
  }

  it.each(["unselected", "failed", "foreign", "ordinary-empty"] as const)("does not inherit adjacent unit evidence across a %s page", async boundary => {
    const calls: PageCallInput[] = [];
    const fixture = await openFixture({ onCall: i => calls.push(i), configOverrides: { retryCap: 0 },
      replies: [questionReply(), visionReply(visionPage("question", { isContinuation: true }))],
      bitmapOverride: request => request.pageNumber === 3 ? blankBitmap(request) : null });
    const runId = "boundary";
    try {
      await selectPages(fixture, runId, boundary === "unselected" ? ["q:01", "q:03", "q:04"] : ["q:01", "q:02", "q:03", "q:04"]);
      await runPage(fixture, { runId, slot: "question", pageKey: "q:01", pageNumber: 1 });
      if (boundary !== "unselected") {
        const root = await fixture.harness.root(ctx);
        await root.commit(async tx => {
          const page = await tx.doc(PageAnalysisDoc, pageDocKey(runId, "q:02"), "q:02");
          Object.assign(page, initialPage({ runId, pageKey: "q:02", slot: "question", pageNumber: 2 }, 1),
            boundary === "ordinary-empty" ? { status: "committed" } :
            boundary === "foreign" ? { status: "committed", producer: "local_blank", runId: "another-run" } : {});
        }, ctx);
      }
      await runPage(fixture, { runId, slot: "question", pageKey: "q:03", pageNumber: 3 });
      await runPage(fixture, { runId, slot: "question", pageKey: "q:04", pageNumber: 4 });
      expect(calls[1]).toMatchObject({ previousOpenUnitId: null, previousSectionHeading: null });
      expect(calls[1]?.previousClosedUnitId).toBeUndefined();
      const last = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:04"), ctx);
      expect(last?.status).toBe("failed");
    } finally { await fixture.close(); }
  });

  it("settles a blank without loading a prompt or model and counts no preflight calls", async () => {
    let local = false;
    const fixture = await openFixture({
      beforePrompt: () => { throw new Error("missing prompt"); },
      beforeTarget: () => { throw new Error("model must not be resolved"); },
      bitmapOverride: request => local ? blankBitmap(request) : null,
      onCall: () => { throw new Error("must not call model"); },
    });
    const runId = "retry-local-no-call";
    try {
      await selectPages(fixture, runId, ["q:01"]);
      await runPage(fixture, { runId, slot: "question", pageKey: "q:01", pageNumber: 1 });
      expect(await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:01"), ctx)).toMatchObject({
        status: "failed", attempts: 1, modelCalls: 0, error: { code: "missing_role_prompt" },
      });
      local = true;
      await runPage(fixture, { runId, slot: "question", pageKey: "q:01", pageNumber: 1, priorAttempts: 1 });
      expect(await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:01"), ctx)).toMatchObject({
        status: "committed", producer: "local_blank", attempts: 2, modelCalls: 0,
        prompt: null, requestSettings: null, error: null,
      });
    } finally { await fixture.close(); }
  });

  it.each([undefined, null] as const)("preserves sectionInstruction %s rather than inventing an instruction", async instruction => {
    const first = { ...visionPage("question"), ...(instruction === undefined ? {} : { sectionInstruction: instruction }) };
    const calls: PageCallInput[] = [];
    const fixture = await openFixture({
      replies: [visionReply(first), visionReply(visionPage("question", { isContinuation: true }))],
      bitmapOverride: request => request.pageNumber === 2 ? blankBitmap(request) : null,
      onCall: i => calls.push(i),
    });
    const runId = "instruction";
    try {
      await selectPages(fixture, runId, ["q:01", "q:02", "q:03"]);
      for (let n = 1; n <= 3; n++) await runPage(fixture, { runId, slot: "question", pageKey: pageKeyFor("question", n), pageNumber: n });
      const blank = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:02"), ctx);
      expect(blank?.sectionInstruction).toBe(instruction);
      expect(Object.hasOwn(blank!, "sectionInstruction")).toBe(instruction !== undefined);
      expect(calls[1]?.previousSectionInstruction).toBe(instruction);
      expect(Object.hasOwn(calls[1]!, "previousSectionInstruction")).toBe(instruction !== undefined);
    } finally { await fixture.close(); }
  });

  it("uses both full-manifest bounds across local blanks when retrying a failed page", async () => {
    const replies = [
      visionReply(visionPage("question", { unitId: "1(a)" })),
      "malformed",
      visionReply(visionPage("question", { unitId: "3(a)" })),
      visionReply(visionPage("question", { unitId: "1(b)" })),
      visionReply(visionPage("question", { unitId: "2(a)" })),
    ];
    const fixture = await openFixture({ replies, configOverrides: { retryCap: 0 },
      bitmapOverride: request => [2, 4].includes(request.pageNumber) ? blankBitmap(request) : null });
    const runId = "retry-bounds";
    try {
      await selectPages(fixture, runId, [1, 2, 3, 4, 5].map(n => pageKeyFor("question", n)));
      for (let n = 1; n <= 5; n++) await runPage(fixture, { runId, slot: "question", pageKey: pageKeyFor("question", n), pageNumber: n });
      const failed = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:03"), ctx);
      expect(failed).toMatchObject({ status: "failed", modelCalls: 1, attempts: 1 });
      await runPage(fixture, { runId, slot: "question", pageKey: "q:03", pageNumber: 3, priorAttempts: 1 });
      const invalid = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:03"), ctx);
      expect(invalid).toMatchObject({ status: "failed", modelCalls: 2, attempts: 2 });
      await runPage(fixture, { runId, slot: "question", pageKey: "q:03", pageNumber: 3, priorAttempts: 2 });
      const repaired = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:03"), ctx);
      expect(repaired).toMatchObject({ status: "committed", modelCalls: 3, attempts: 3 });
      expect(fixture.bitmapRequests.map(r => r.pageKey)).toEqual(["q:01", "q:02", "q:03", "q:04", "q:05", "q:03", "q:03"]);
    } finally { await fixture.close(); }
  });
});
