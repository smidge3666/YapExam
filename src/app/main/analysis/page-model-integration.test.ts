import { openAnalysisHarness } from "../test-support/analysis.js";
import { visionSchema } from "../test-support/vision-page.js";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRegistry } from "@earendil-works/pi-durable";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { createPageModelCaller } from "./page-model-caller.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { ctx, startFakeEndpoint, targetFor, goodReply, image } from "../test-support/vision-endpoint.js";

describe("the page Task drives the real seam end to end", () => {
  it("commits a page whose reply came through pi-ai over HTTP", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));

    const dir = await trackTempDir("spm-3bi-seam-");
    const registry = createRegistry();
    const { AnalyzePageTask } = await import("./page-task.js");
    const { __clearPageTaskDepsForTest, registerPageTaskDeps } = await import("./analysis-host.js");
    const { BitmapBroker } = await import("./bitmap-broker.js");

    __clearPageTaskDepsForTest();

    registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });
    const harness = await openAnalysisHarness(join(dir, "session.sqlite"), registry);
    const root = await harness.root(ctx);

    const broker = new BitmapBroker({
      imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 2_000,
      isCommitted: async () => false,
      isSelected: async () => true,
    });

    registerPageTaskDeps(String(root.id), {
      config: {
        renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
        timeoutMs: ANALYSIS_CONFIG.timeoutMs,
        retryCap: ANALYSIS_CONFIG.retryCap,
        backoffBaseMs: 1,
        backoffMaxMs: 2,
        slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
        lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      },
      loadPrompt: async () => ({
        role: "vision",
        text: "synthetic prompt",
        promptHash: "b".repeat(64),
        source: "bundled",
        path: "/synthetic/vision.md",
      }),
      resolveTarget: async () => ({
        target: targetFor(endpoint.baseUrl),
        modelId: "synthetic-vision",
        providerId: "synthetic-provider",
        thinking: "medium",
        maxOutputTokens: 8_192,
        temperature: null,
      }),
      // The real seam: the product's own caller, with a local key resolver.
      caller: createPageModelCaller(async () => "sk-synthetic-dummy-key"),
    requestBitmap: async (request) => {
        void (async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
          await broker.accept({
            runId: request.runId,
            pageKey: request.pageKey,
            requestId: request.requestId,
            purpose: request.purpose,
            reason: request.reason,
            bytes: image.bytes,
            mimeType: image.mimeType,
            pixelWidth: image.pixelWidth,
            pixelHeight: image.pixelHeight,
            longEdgePx: request.longEdgePx,
          });
        })();
        return broker.request(request);
      },
      logEvent: () => {},
      sleep: async () => {},
      now: () => 1_700_000_000_000,
    });

    harness.resume();
    try {
      const schema = visionSchema();
      await root.commit(async tx => {
        Object.assign(await tx.doc(AnalysisManifestDoc), { runId:"seam-run", schemaSnapshot:schema });
      }, ctx);
      const id = await root.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "seam-run", pageKey: "s:01", slot: "scheme" as const, pageNumber: 1 },
            { ownership: { kind: "conversation" }, conversationId: root.id },
          ),
        ctx,
      );
      await harness.waitForTask(id as never, ctx);

      const page = await harness.snapshot(PageAnalysisDoc, pageDocKey("seam-run", "s:01"), ctx);
      expect(page?.status).toBe("committed");
      expect(page?.transcript).toBe("**dua** [2]");
      expect(page?.units[0]?.schemeMaxMarks).toBe(2);
      expect(page?.usage?.inputTokens).toBe(1234);
      expect(page?.usage?.cost).toBeNull();
      expect(page?.modelId).toBe("synthetic-vision");
      expect(page).toMatchObject({schemaId:schema.schemaId,schemaDigest:schema.digest});
      expect(JSON.stringify(endpoint.requests[0]!.body)).toContain("Fixture guide &amp; &lt;/exam_schema_context&gt;");
      // One HTTP request for one page: the seam did not double-send.
      expect(endpoint.requests).toHaveLength(1);
    } finally {
      await harness.close(ctx);
      __clearPageTaskDepsForTest();
    }
  });
});

describe("a subject-only model assignment reaches the real request (review round 3, finding 5)", () => {
  /**
   * Round 3's finding: subject overrides were bound in the code but never PROVEN at the call
   * seam, so "wired" was an assertion rather than evidence. This drives the real pi-ai adapter
   * against a loopback endpoint and asserts on the model name in the outgoing request body.
   *
   * Still 0 paid calls: the endpoint is a local fake.
   */
  it("the subject's own role override selects the model the request asks for", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));

    const { resolveRole } = await import("./role-resolution.js");

    // Global routing says one thing; the SUBJECT says another. Only the subject may win.
    const globalRouting = {
      vision: {
        model: { providerId: "p-global", modelId: "global-vision" },
        thinking: { kind: "preset" as const, level: "low" as const },
        temperature: null,
        maxOutputTokens: 4_096,
      },
    };
    // A role override is partial: only the model differs, the rest falls back to global.
    const subjectOverrides = {
      vision: { model: { providerId: "p-subject", modelId: "subject-only-vision" } },
    } as unknown as Parameters<typeof resolveRole>[2];

    const resolved = resolveRole("vision", globalRouting, subjectOverrides);
    expect(resolved.model?.modelId).toBe("subject-only-vision");

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    // The seam is told which model was resolved for this subject, exactly as the page Task
    // passes the target it resolved.
    const result = await caller.call(
      { ...targetFor(endpoint.baseUrl), modelId: resolved.model?.modelId ?? "" },
      {
        promptText: "synthetic prompt",
        image,
        slot: "question",
        pageNumber: 3,
        signal: AbortSignal.timeout(5_000),
        timeoutMs: 60_000,
        slowWarnMs: 40_000,
      },
    );

    expect(result.stopReason).toBe("stop");
    expect(endpoint.requests).toHaveLength(1);
    // The decisive assertion: the subject's model is the one actually requested.
    expect(endpoint.requests[0]?.body.model).toBe("subject-only-vision");
    expect(endpoint.requests[0]?.body.model).not.toBe("global-vision");
  });

  it("without the subject override the global model is requested, so the test can fail", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));

    const { resolveRole } = await import("./role-resolution.js");
    const globalRouting = {
      vision: {
        model: { providerId: "p-global", modelId: "global-vision" },
        thinking: { kind: "preset" as const, level: "low" as const },
        temperature: null,
        maxOutputTokens: 4_096,
      },
    };
    const resolved = resolveRole("vision", globalRouting, {});
    expect(resolved.model?.modelId).toBe("global-vision");

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    await caller.call(
      { ...targetFor(endpoint.baseUrl), modelId: resolved.model?.modelId ?? "" },
      {
        promptText: "synthetic prompt",
        image,
        slot: "question",
        pageNumber: 3,
        signal: AbortSignal.timeout(5_000),
        timeoutMs: 60_000,
        slowWarnMs: 40_000,
      },
    );

    expect(endpoint.requests[0]?.body.model).toBe("global-vision");
  });
});
