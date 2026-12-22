import { visionPage, visionReply } from "../test-support/vision-page.js";
import { describe, expect, it } from "vitest";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily, RunStateDocToken } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey } from "./run-manifest.js";
import { pageTaskDeps } from "./analysis-host.js";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/types.js";
import { createPageModelCaller, type PageCallInput } from "./page-model-caller.js";
import { ctx, PROMPT, schemeReply, questionReply, openFixture, runPage, selectPages } from "../test-support/page-task-fixture.js";

describe("one Durable Task per page commits an immutable PageAnalysis", () => {
  it("commits a vision page with transcript, blocks, marks and provenance", async () => {
    const fixture = await openFixture();
    try {
      await runPage(fixture, { runId: "run-1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });

      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:01"), ctx);
      expect(page).toBeDefined();
      expect(page!.status).toBe("committed");
      expect(page!.pageKey).toBe("s:01");
      expect(page!.runId).toBe("run-1");
      expect(page!.producer).toBe("vision");
      expect(page!.sectionHeading).toBe("BAHAGIAN A");
      expect(page!.sectionTag).toBe("bahagian a");
      expect(page!.transcript).toContain("**dua**");
      expect(page!.units).toHaveLength(1);
      expect(page!.units[0]!.schemeMaxMarks).toBe(2);
      expect(page!.prompt?.promptHash).toBe(PROMPT.promptHash);
      expect(page!.prompt?.promptSource).toBe("bundled");
      expect(page!.modelId).toBe("fake-vision");
      expect(page!.providerId).toBe("fake-provider");
      expect(page!.requestSettings?.thinking).toBe("medium");
      expect(page!.renderSettings?.pixelWidth).toBe(1064);
      expect(page!.attempts).toBe(1);
      expect(page!.error).toBeNull();
    } finally {
      await fixture.close();
    }
  });

  it("the page and its attempt record are written in one commit; counters are the runner's job", async () => {
    // The Task used to increment
    // the run's counters, which double-counted a repaired page. Counters are now DERIVED by the
    // runner from committed pages, so what this test proves is the Task's own contract: one
    // commit writes the page and its attempt evidence, and it does not touch the projection.
    const fixture = await openFixture();
    try {
      const root = await fixture.harness.root(ctx);
      await root.commit(async (tx) => {
        const run = await tx.doc(RunStateDocToken, root.id);
        run.runId = "run-1";
        run.pageKeys = ["q:01", "q:02"];
        run.pagesTotal = 2;
        run.status = "running";
        run.startedAt = 1;
      }, ctx);

      await runPage(fixture, { runId: "run-1", pageKey: "q:01", slot: "question", pageNumber: 1 });

      // The page exists…
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "q:01"), ctx);
      expect(page?.status).toBe("committed");
      expect(page?.attempts).toBe(1);

      // …and so does its attempt evidence at its own immutable address.
      const { PageAttemptDocFamily } = await import("./analysis-docs.js");
      const { attemptDocKey } = await import("./run-manifest.js");
      const attempt = await fixture.harness.snapshot(
        PageAttemptDocFamily,
        attemptDocKey(pageDocKey("run-1", "q:01"), 1),
        ctx,
      );
      expect(attempt?.status).toBe("committed");
      expect(attempt?.attempt).toBe(1);

      // The Task leaves the projection alone; only the runner recomputes it.
      const run = await fixture.harness.snapshot(RunStateDocToken, root.id, ctx);
      expect(run?.pagesDone).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  it("a second run writes its own address and cannot erase the first run's page", async () => {
    const fixture = await openFixture({ replies: [schemeReply(), questionReply()] });
    try {
      await runPage(fixture, { runId: "run-1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const first = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:01"), ctx);

      await runPage(fixture, { runId: "run-2", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const second = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-2", "s:01"), ctx);

      expect(first!.runId).toBe("run-1");
      expect(second!.runId).toBe("run-2");

      // The addresses differ, so run 2 cannot erase run 1's evidence.
      // Both records exist and keep their own transcript.
      expect(second!.transcript).not.toBe(first!.transcript);

      // Re-reading run 1 after run 2 committed still returns run 1's page, unchanged.
      const firstAgain = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:01"), ctx);
      expect(firstAgain!.runId).toBe("run-1");
      expect(firstAgain!.transcript).toBe(first!.transcript);
    } finally {
      await fixture.close();
    }
  });

  it("the manifest document exists with the contract §2.3 initial shape", async () => {
    const fixture = await openFixture();
    try {
      // A session singleton is created on first read.
      const root = await fixture.harness.root(ctx);
      await root.commit(async (tx) => {
        await tx.doc(AnalysisManifestDoc);
      }, ctx);
      const manifest = await fixture.harness.snapshot(AnalysisManifestDoc, ctx);
      expect(manifest).toMatchObject({
        runId: null,
        status: "not_started",
        questionSha256: null,
        schemeSha256: null,
        pageRanges: { question: null, scheme: null },
        previous: [],
      });
    } finally {
      await fixture.close();
    }
  });
});

describe("benchmark P0 durable evidence", () => {
  it("supplies closed Q9(c) context while retrying an incorrectly inherited sibling on Q10's first page", async () => {
    const closed = { ...visionPage("question", { unitId: "9(c)", questionText: "9 (c) Explain the result." }), openUnitAtPageEnd: null };
    const wrong = visionPage("question", { unitId: "(a)", questionText: "(a) (i) State the observation." });
    const next = visionPage("question", { unitId: "10(a)", questionText: "10 (a) (i) State the observation." });
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: [closed, wrong, next].map(p => visionReply(p)),
      configOverrides: { retryCap: 1 }, onCall: i => calls.push(i) });
    const runId = "closed-q9";
    try {
      await selectPages(f, runId, ["q:20", "q:21"]);
      await runPage(f, { runId, slot: "question", pageKey: "q:20", pageNumber: 20 });
      await runPage(f, { runId, slot: "question", pageKey: "q:21", pageNumber: 21 });
      expect(calls).toHaveLength(3);
      expect(calls[0]?.previousClosedUnitId).toBeUndefined();
      for (const call of calls.slice(1)) {
        expect(call).toMatchObject({ previousOpenUnitId: null, previousClosedUnitId: "9(c)" });
        expect(JSON.stringify(call)).not.toContain("Explain the result.");
      }
      expect(calls[2]?.validationFeedback).toEqual({ checkName: "repeated or reversed question unit", fieldPath: "units[0].unitId" });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:21"), ctx))
        .toMatchObject({ status: "committed", attempts: 2, units: [{ unitId: "10(a)", questionText: "10 (a) (i) State the observation." }] });
    } finally { await f.close(); }
  });

  it("passes only the immediately preceding same-page validation check and path to an automatic retry", async () => {
    const bad = visionPage("scheme");
    Object.assign(bad.units[0]!, { schemeMaxMarks: "PRIVATE_REPLY", schemeText: "PRIVATE_SPAN" });
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: [visionReply(bad), "", schemeReply(), schemeReply()],
      configOverrides: { retryCap: 2 }, onCall: i => calls.push(i) });
    try {
      await runPage(f, { runId: "feedback", slot: "scheme", pageKey: "s:04", pageNumber: 4 });
      await runPage(f, { runId: "feedback", slot: "scheme", pageKey: "s:05", pageNumber: 5 });
      expect(calls.map(c => c.validationFeedback)).toEqual([
        undefined, { checkName: "unit.schemeMaxMarks", fieldPath: "units[0].schemeMaxMarks" },
        { checkName: "empty reply", fieldPath: "$" }, undefined,
      ]);
      expect(JSON.stringify(calls)).not.toContain("PRIVATE_");
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey("feedback", "s:04"), ctx))
        .toMatchObject({ status: "committed", attempts: 3, modelCalls: 3 });
    } finally { await f.close(); }
  });

  it("uses the immediately preceding terminal validation failure in explicit failed-page repair", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: ["invalid PRIVATE_REPLY", schemeReply()],
      configOverrides: { retryCap: 0 }, onCall: i => calls.push(i) });
    try {
      await runPage(f, { runId: "manual-feedback", slot: "scheme", pageKey: "s:04", pageNumber: 4 });
      await runPage(f, { runId: "manual-feedback", slot: "scheme", pageKey: "s:04", pageNumber: 4, priorAttempts: 1, failedPageRepair: true });
      expect(calls.map(c => c.validationFeedback)).toEqual([undefined, { checkName: "JSON syntax", fieldPath: "$" }]);
      expect(calls[1]?.failedPageRepair).toEqual({ neighbors: [] });
    } finally { await f.close(); }
  });

  it("does not send older validation feedback past an interrupted attempt", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: ["null", schemeReply()],
      configOverrides: { retryCap: 0 }, onCall: i => calls.push(i) });
    const runId = "interrupted-feedback", pageKey = "s:04";
    try {
      await runPage(f, { runId, slot: "scheme", pageKey, pageNumber: 4 });
      const root = await f.harness.root(ctx);
      await root.commit(async tx => {
        const record = await tx.doc(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, pageKey), 2), pageKey);
        Object.assign(record, { runId, pageKey, slot: "scheme", pageNumber: 4, attempt: 2,
          status: "interrupted", modelCalled: true, errorCode: "empty_model_result",
          validation: { checkName: "empty reply", fieldPath: "$", summary: "null" } });
      }, ctx);
      await runPage(f, { runId, slot: "scheme", pageKey, pageNumber: 4, priorAttempts: 2, failedPageRepair: true });
      expect(calls.map(c => c.validationFeedback)).toEqual([undefined, undefined]);
    } finally { await f.close(); }
  });

  it("recovers N9 q:17 as provisional after q:16 duplicate, without passing stale context", async () => {
    const first = visionPage("question", { unitId: "7(b)" });
    const typo = visionPage("question", { unitId: "7(b)", isContinuation: true });
    typo.units.push(...visionPage("question", { unitId: "(b)" }).units);
    const next = visionPage("question", { unitId: "(d)", questionText: "(d) Refer to Diagram 7.2." });
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: [first, typo, next].map(p => visionReply(p)),
      configOverrides: { retryCap: 0 }, onCall: i => calls.push(i) });
    const runId = "n9";
    try {
      await selectPages(f, runId, ["q:15", "q:16", "q:17"]);
      for (const n of [15,16,17]) await runPage(f, { runId, slot: "question", pageNumber: n, pageKey: "q:" + n });
      expect(calls[2]).toMatchObject({ previousPageFailed: true, previousOpenUnitId: null, previousSectionHeading: null });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:16"), ctx)).toMatchObject({
        status: "failed", error: { validation: { checkName: "duplicate unit ID" } } });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:17"), ctx)).toMatchObject({
        status: "committed", units: [{ unitId: "7(d)", provisionalFamily: true, questionMarks: 2 }] });
    } finally { await f.close(); }
  });

  it("stores fixed field path and safe summary in the attempt, not the event stream", async () => {
    const bad = visionPage("scheme");
    Object.assign(bad.units[0]!, { schemeMaxMarks: "PRIVATE_REPLY", schemeText: "PRIVATE_SPAN" });
    const f = await openFixture({ replies: [visionReply(bad)], configOverrides: { retryCap: 0 } });
    try {
      await runPage(f, { runId: "d", slot: "scheme", pageKey: "s:04", pageNumber: 4 });
      const record = await f.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey("d", "s:04"), 1), ctx);
      expect(record?.validation).toEqual({ checkName: "unit.schemeMaxMarks", fieldPath: "units[0].schemeMaxMarks", summary: "string" });
      expect(JSON.stringify([record, f.logEvents])).not.toContain("PRIVATE_");
      expect(JSON.stringify(f.logEvents)).not.toContain("fieldPath");
    } finally { await f.close(); }
  });
});

it("reserves an ACP page turn durably immediately before send, and never automatically replays invalid output", async () => {
  const f = await openFixture({ configOverrides: { retryCap: 2 } });
  try {
    const deps = pageTaskDeps(String((await f.harness.root(ctx)).id));
    const page = { runId: "acp-once", pageKey: "q:01", slot: "question", pageNumber: 1 } as const;
    const address = pageDocKey(page.runId, page.pageKey), key = attemptDocKey(address, 1);
    const target = { providerId: ANTIGRAVITY_PROVIDER_ID, modelId: "synthetic", thinking: "off", maxOutputTokens: null,
      temperature: null, kind: "antigravity-acp", contextLength: null, inputModalities: ["text", "image"] } as const;
    deps.resolveTarget = async () => ({ ...target, target });
    const evidence: unknown[] = [];
    deps.caller = createPageModelCaller(async () => { throw Error("must not access credentials"); }, undefined, async (_input, admit) => {
      evidence.push(await f.harness.snapshot(PageAttemptDocFamily, key, ctx));
      await admit!();
      evidence.push(await f.harness.snapshot(PageAttemptDocFamily, key, ctx));
      return "invalid";
    });
    await runPage(f, page);
    expect(evidence).toEqual([undefined, expect.objectContaining({ providerId: ANTIGRAVITY_PROVIDER_ID, modelCalled: true,
      status: "interrupted", inputTokens: null, outputTokens: null })]);
    expect(await f.harness.snapshot(PageAnalysisDoc, address, ctx)).toMatchObject({ status: "failed", attempts: 1, modelCalls: 1, usage: null });
  } finally { await f.close(); }
});

it("settles a recovered ACP reservation without sending even if the current route changed", async () => {
  const f = await openFixture({ configOverrides: { retryCap: 2 }, beforeTarget: () => { throw Error("must not resolve another route"); } });
  try {
    const page = { runId: "acp-recovery", pageKey: "s:01", slot: "scheme", pageNumber: 1 } as const;
    const address = pageDocKey(page.runId, page.pageKey), key = attemptDocKey(address, 1);
    const root = await f.harness.root(ctx);
    await root.commit(async tx => {
      Object.assign(await tx.doc(PageAttemptDocFamily, key, page.pageKey), { ...page, attempt: 1, modelId: "synthetic",
        providerId: ANTIGRAVITY_PROVIDER_ID, status: "interrupted", modelCalled: true });
    }, ctx);
    await runPage(f, page);
    expect(await f.harness.snapshot(PageAnalysisDoc, address, ctx)).toMatchObject({ status: "failed", attempts: 1, modelCalls: 1,
      usage: null, error: { code: "plan_interrupted" }, modelId: "synthetic", providerId: ANTIGRAVITY_PROVIDER_ID });
    expect(f.bitmapRequests).toHaveLength(0);
  } finally { await f.close(); }
});
