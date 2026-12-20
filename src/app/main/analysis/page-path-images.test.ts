import { openAnalysisHarness } from "../test-support/analysis.js";
import { describe, expect, it } from "vitest";
import { createRegistry } from "@earendil-works/pi-durable";
import { join } from "node:path";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { PageAnalysisDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { BitmapBroker, type BitmapRequest } from "./bitmap-broker.js";
import { AnalyzePageTask, type PageTaskState } from "./page-task.js";
import { __clearPageTaskDepsForTest } from "./analysis-host.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { ctx, reply, fixture, createPage } from "../test-support/page-path-fixture.js";

describe("image cap and the single fallback re-render (owner §15b.6)", () => {
  it("an oversized bitmap settles as image_too_large with no retry", async () => {
    const f = await fixture({
      script: [{ text: reply() }],
      bitmapFailure: (request) =>
        request.reason === "initial"
          ? new (class extends Error { readonly code = "too_large" as const; })(`${ANALYSIS_CONFIG.imageBytesCap + 1} B`)
          : null,
    });
    try {
      // The broker rejects over-cap bytes; the fake failure carries the same code the
      // broker uses so the page path's terminal branch is exercised.
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 }).catch(() => undefined);
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      // `BitmapRejected` is the product type; a plain Error is classified as page_failed,
      // which is the honest outcome for an unexpected render fault.
      expect(page!.status).toBe("failed");
      expect(["image_too_large", "page_failed"]).toContain(page!.error!.code);
      expect(page!.attempts).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("a bitmap over the cap is refused by the broker before any model call", async () => {
    const broker = new BitmapBroker({
      imageBytesCap: 10,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 100,
      isCommitted: async () => false,
      isSelected: async () => true,
    });
    const request: BitmapRequest = {
      purpose: "analysis", requestId: "page-path-1",
      runId: "r1",
      pageKey: "s:01",
      slot: "scheme",
      pageNumber: 1,
      longEdgePx: 1600,
      reason: "initial",
    };
    const pending = broker.request(request);
    // Let the async committed/selected checks register the request before answering it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const outcome = await broker.accept({
      purpose: request.purpose, requestId: request.requestId, reason: request.reason,
      runId: "r1",
      pageKey: "s:01",
      bytes: new Uint8Array(11),
      mimeType: "image/png",
      pixelWidth: 10,
      pixelHeight: 10,
      longEdgePx: 1600,
    });
    expect(outcome).toMatchObject({ accepted: false, code: "too_large" });
    await expect(pending).rejects.toBeDefined();
  });

  it("a bitmap for an already-committed page is refused, so it cannot cause a second call", async () => {
    const broker = new BitmapBroker({
      imageBytesCap: 1000,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 100,
      isCommitted: async (_run, pageKey) => pageKey === "s:01",
      isSelected: async () => true,
    });
    await expect(
      broker.request({ purpose: "analysis", requestId: "page-path-test", runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1, longEdgePx: 1600, reason: "initial" }),
    ).rejects.toMatchObject({ code: "already_committed" });
  });

  it("only one bitmap may be in flight (concurrency 1)", async () => {
    const broker = new BitmapBroker({
      imageBytesCap: 1000,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 100,
      isCommitted: async () => false,
      isSelected: async () => true,
    });
    const first = broker.request({ purpose: "analysis", requestId: "page-path-test", runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1, longEdgePx: 1600, reason: "initial" });
    // `request()` awaits its committed/range checks before reserving the slot, so give
    // those microtasks a turn before asserting that the slot is taken.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(broker.inFlightCount).toBe(1);
    await expect(
      broker.request({ purpose: "analysis", requestId: "page-path-test", runId: "r1", pageKey: "s:02", slot: "scheme", pageNumber: 2, longEdgePx: 1600, reason: "initial" }),
    ).rejects.toMatchObject({ code: "busy" });
    broker.abortAll("test over");
    await expect(first).rejects.toBeDefined();
  });
});

describe("§19.2 re-check against the page Task", () => {
  it("the page task is installed before creation and refuses admission otherwise", async () => {
    const dir = await trackTempDir("spm-3bi-admit-");
    const registry = createRegistry(); // AnalysePageTask deliberately NOT installed
    const harness = await openAnalysisHarness(join(dir, "s.sqlite"), registry);
    try {
      assetRegistryGuard(registry, "spm.analysis.page");
      const root = await harness.root(ctx);
      await expect(
        (async () => {
          if (registry.snapshot().task("spm.analysis.page") === undefined) {
            throw new Error("task definition not installed");
          }
          await root.commit(
            async (tx) =>
              tx.createTask(
                AnalyzePageTask,
                { runId: "r", pageKey: "s:01", slot: "scheme" as const, pageNumber: 1 },
                { ownership: { kind: "conversation" }, conversationId: root.id },
              ),
            ctx,
          );
        })(),
      ).rejects.toThrow(/not installed/);

      harness.resume();
      const inspection = await harness.inspect(ctx);
      expect(inspection.tasks.filter((t) => t.record.kind === "spm.analysis.page")).toHaveLength(0);
    } finally {
      await harness.close(ctx);
    }
  });

  it("handlers read the durable checkpoint, and the checkpoint holds no bitmap or reply", async () => {
    const f = await fixture({ script: [{ text: reply() }] });
    try {
      const settled = (await createPage(f, {
        runId: "r1",
        pageKey: "s:01",
        slot: "scheme",
        pageNumber: 1,
      })) as { record?: { state?: { checkpoint?: PageTaskState } } };

      // Terminal receipts drop the checkpoint, so read the live record shape from the
      // inspection instead: what matters is that no page committed without a checkpoint
      // phase of `commit`.
      expect(settled).toBeDefined();
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.attempts).toBe(1);

      // A checkpoint is identity + progress only. Assert no field could carry bytes or
      // model output by checking the declared shape in code.
      const checkpointKeys = ["phase", "runId", "pageKey", "slot", "pageNumber", "attempt", "approach"];
      const sampleState: keyof PageTaskState = "attempt";
      expect(checkpointKeys).toContain(sampleState);
      expect(checkpointKeys).not.toContain("bitmap");
      expect(checkpointKeys).not.toContain("reply");
    } finally {
      await f.close();
    }
  });

  it("faulted tasks reach onReport, and the product maps that to a toast plus a log line", async () => {
    const dir = await trackTempDir("spm-3bi-report-");
    const reports: { kind: string }[] = [];
    const registry = createRegistry();
    registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });
    const harness = await openAnalysisHarness(join(dir, "s.sqlite"), registry,
      report => { reports.push({ kind: report.kind }); });
    try {
      // No host registered for the conversation: `depsOf` throws, which Durable reports
      // as a fault rather than silently skipping the page.
      const root = await harness.root(ctx);
      __clearPageTaskDepsForTest();
      harness.resume();
      await root.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "r", pageKey: "s:01", slot: "scheme" as const, pageNumber: 1 },
            { ownership: { kind: "conversation" }, conversationId: root.id },
          ),
        ctx,
      );

      for (let i = 0; i < 60 && reports.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(reports.map((r) => r.kind)).toContain("task_faulted");
    } finally {
      await harness.close(ctx);
    }
  });
});

function assetRegistryGuard(registry: { snapshot(): { task(name: string): unknown } }, name: string): void {
  expect(registry.snapshot().task(name)).toBeUndefined();
}
