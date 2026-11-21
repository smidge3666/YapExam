import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  type Registry,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc, RunStateDocToken } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { BitmapBroker, type BitmapRequest } from "./bitmap-broker.js";
import { AnalyzePageTask, __resetInvocationCachesForTest, type PageTaskDeps, type PageLogEvent } from "./page-task.js";
import { decideApproach } from "./page-routing.js";
import { createFakeModelCaller, type PageCallInput } from "./page-model-caller.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "./analysis-host.js";
import type { RolePrompt } from "./role-prompt.js";
import { parsePageRange } from "./page-range.js";

const ctx: Context = BACKGROUND_CONTEXT;

// --- fixtures ---------------------------------------------------------------

const PROMPT: RolePrompt = {
  role: "vision",
  text: "synthetic vision prompt",
  promptHash: "0".repeat(64),
  source: "bundled",
  path: "/synthetic/vision.md",
};

/** The structure role prompt, as this fixture supplies it. */
const STRUCTURE_PROMPT: RolePrompt = {
  role: "structure",
  text: "synthetic structure prompt",
  promptHash: "1".repeat(64),
  source: "bundled",
  path: "/synthetic/structure.md",
};

/** A valid reply for a scheme page with one block, one mark and one bold anchor. */
export function schemeReply(): string {
  return JSON.stringify({
    sectionHeading: "BAHAGIAN A",
    confidence: 0.93,
    transcript: "SOALAN 1 <b>dua</b>",
    blocks: [
      {
        number: "1(a)",
        box: { x: 0.1, y: 0.2, width: 0.5, height: 0.1 },
        children: [],
        observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
        stimulusRefs: [],
        figureRefs: [],
      },
    ],
    figures: [],
  });
}

/** A valid reply for a question page with sub-parts and a figure placeholder. */
export function questionReply(): string {
  return JSON.stringify({
    sectionHeading: "Section A",
    confidence: 0.95,
    transcript: "1(a) State the type of cell. <figure id=\"fig-1\"/>",
    blocks: [
      {
        number: "1(a)",
        box: { x: 0.05, y: 0.1, width: 0.9, height: 0.2 },
        children: [],
        observations: [{ role: "question_allocation", label: "[2 marks]", value: 2 }],
        stimulusRefs: ["stim-1"],
        figureRefs: ["fig-1"],
      },
    ],
    figures: [{ figureId: "fig-1", box: { x: 0.2, y: 0.3, width: 0.4, height: 0.3 }, caption: null, shared: false }],
  });
}

export interface HarnessFixture {
  readonly harness: Harness;
  readonly registry: Registry;
  readonly storagePath: string;
  readonly logEvents: PageLogEvent[];
  readonly bitmapRequests: BitmapRequest[];
  close(): Promise<void>;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);

export async function openFixture(options?: {
  readonly replies?: readonly string[];
  readonly textRuns?: number;
  readonly producers?: { vision: boolean; digital: boolean };
  readonly bitmapOverride?: (request: BitmapRequest) => Promise<never> | null;
  readonly configOverrides?: Partial<PageTaskDeps["config"]>;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<HarnessFixture> {
  const dir = await mkdtemp(join(tmpdir(), "spm-3bi-"));
  const storagePath = join(dir, "session.sqlite");

  const logEvents: PageLogEvent[] = [];
  const bitmapRequests: BitmapRequest[] = [];
  const replies = [...(options?.replies ?? [schemeReply()])];

  const broker = new BitmapBroker({
    imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
    fallbackLongEdgePx: 1024,
    requestTimeoutMs: 2_000,
    isCommitted: async () => false,
    isSelected: async () => true,
  });

  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      retryCap: ANALYSIS_CONFIG.retryCap,
      backoffBaseMs: ANALYSIS_CONFIG.backoffBaseMs,
      backoffMaxMs: ANALYSIS_CONFIG.backoffMaxMs,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      structureCallMaxItems: ANALYSIS_CONFIG.structureCallMaxItems,
        nativeMarkLabelMaxChars: ANALYSIS_CONFIG.nativeMarkLabelMaxChars,
      ...options?.configOverrides,
    },
    producers: options?.producers ?? { vision: true, digital: false },
    loadPrompt: async () => PROMPT,
    // A vision-only fixture: a task that somehow routed to the digital path fails here
    // rather than silently analysing a page nobody set up.
    extractNative: async () => {
      throw new Error("this fixture answers vision pages only");
    },
    loadStructurePrompt: async () => STRUCTURE_PROMPT,
    releaseBitmap: async () => {},
    resolveTarget: async () => ({
      target: {
        providerId: "fake-provider",
        baseUrl: "http://127.0.0.1:1/v1",
        modelId: "fake-vision",
        inputModalities: ["text", "image"],
        contextLength: 128_000,
        thinking: "medium",
        maxOutputTokens: 8_192,
        temperature: null,
      },
      modelId: "fake-vision",
      providerId: "fake-provider",
      thinking: "medium",
      maxOutputTokens: 8_192,
      temperature: null,
    }),
    caller: createFakeModelCaller(
      (() => {
        let call = 0;
        return (_input: PageCallInput) => {
          const text = replies[Math.min(call, replies.length - 1)]!;
          call += 1;
          return { text };
        };
      })(),
    ),
    inspectPage: async ({ slot, pageNumber }) => ({
      pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
      textRuns: options?.textRuns ?? 95,
      widthPt: 595.32,
      heightPt: 953.92,
      rotation: 0,
    }),
    requestBitmap: async (request) => {
      bitmapRequests.push(request);
      const override = options?.bitmapOverride?.(request) ?? null;
      if (override) return override;
      // Supply the bytes asynchronously, exactly as the renderer would.
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await broker.accept({
          runId: request.runId,
          pageKey: request.pageKey,
          bytes: PNG,
          mimeType: "image/png",
          pixelWidth: 1064,
          pixelHeight: 1600,
          longEdgePx: request.longEdgePx,
          textRuns: options?.textRuns ?? 0,
        });
      })();
      return broker.request(request);
    },
    resolveSectionTag: async (heading) => (heading === null ? "unspecified" : "A"),
    logEvent: (event) => logEvents.push(event),
    sleep: options?.sleep ?? (async () => {}),
    now: () => 1_700_000_000_000,
  };

  const registry = createRegistry();
  registry.install({
    name: "spm.analysis",
    tasks: [AnalyzePageTask] as never,
  });

  const storage = await openNodeSqliteStorage(storagePath);
  const harness = await Harness.open(
    storage,
    {
      models: () => ({}) as never,
      registry,
      onReport: () => {},
    },
    ctx,
  );

  // Dependencies are registered per conversation, not through HarnessOptions.settings.
  const root = await harness.root(ctx);
  __clearPageTaskDepsForTest();
  registerPageTaskDeps(String(root.id), deps);

  harness.resume();

  return {
    harness,
    registry,
    storagePath,
    logEvents,
    bitmapRequests,
    async close() {
      await harness.close(ctx);
    },
  };
}

/** Create one page task and wait for the terminal receipt. */
export async function runPage(
  fixture: HarnessFixture,
  page: { runId: string; pageKey: string; slot: "question" | "scheme"; pageNumber: number },
): Promise<unknown> {
  const root = await fixture.harness.root(ctx);
  const id = await root.commit(
    async (tx) =>
      tx.createTask(AnalyzePageTask, page, {
        ownership: { kind: "conversation" },
        conversationId: root.id,
      }),
    ctx,
  );
  fixture.harness.resume();
  return fixture.harness.waitForTask(id as never, ctx);
}

// --- tests ------------------------------------------------------------------

describe("one Durable Task per page commits an immutable PageAnalysis", () => {
  it("commits a vision page with transcript, blocks, marks and provenance", async () => {
    __resetInvocationCachesForTest();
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
      expect(page!.sectionTag).toBe("A");
      expect(page!.transcript).toContain("<b>dua</b>");
      expect(page!.blocks).toHaveLength(1);
      expect(page!.blocks[0]!.observations[0]).toMatchObject({ role: "maximum", value: 2 });
      expect(page!.prompt.promptHash).toBe(PROMPT.promptHash);
      expect(page!.prompt.promptSource).toBe("bundled");
      expect(page!.modelId).toBe("fake-vision");
      expect(page!.providerId).toBe("fake-provider");
      expect(page!.requestSettings.thinking).toBe("medium");
      expect(page!.renderSettings.pixelWidth).toBe(1064);
      expect(page!.attempts).toBe(1);
      expect(page!.error).toBeNull();
    } finally {
      await fixture.close();
    }
  });

  it("the page and its attempt record are written in one commit; counters are the runner's job", async () => {
    // Changed in the correction round (review round 2, finding 1). The Task used to increment
    // the run's counters, which double-counted a repaired page. Counters are now DERIVED by the
    // runner from committed pages, so what this test proves is the Task's own contract: one
    // commit writes the page and its attempt evidence, and it does not touch the projection.
    __resetInvocationCachesForTest();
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
    __resetInvocationCachesForTest();
    const fixture = await openFixture({ replies: [schemeReply(), questionReply()] });
    try {
      await runPage(fixture, { runId: "run-1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const first = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:01"), ctx);

      await runPage(fixture, { runId: "run-2", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const second = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-2", "s:01"), ctx);

      expect(first!.runId).toBe("run-1");
      expect(second!.runId).toBe("run-2");

      // The addresses differ, so run 2 cannot erase run 1's evidence (review finding 3).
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

describe("shared page shape: the digital producer feeds the same document", () => {
  it("routing prefers digital only when a digital producer is installed", async () => {
    expect(
      decideApproach({ textRuns: 0, digitalTextRunMin: 20, producers: { vision: true, digital: true } }),
    ).toEqual({ approach: "vision", reason: "no_text_layer" });

    expect(
      decideApproach({ textRuns: 120, digitalTextRunMin: 20, producers: { vision: true, digital: true } }),
    ).toEqual({ approach: "digital", reason: "digital_text_layer" });

    // Gate 3b-i has no digital producer; the fallback is recorded, not silent.
    expect(
      decideApproach({ textRuns: 120, digitalTextRunMin: 20, producers: { vision: true, digital: false } }),
    ).toEqual({ approach: "vision", reason: "digital_path_not_built" });
  });

  it("a digital-looking page still commits through the same shape in this gate", async () => {
    __resetInvocationCachesForTest();
    const fixture = await openFixture({ textRuns: 120 });
    try {
      await runPage(fixture, { runId: "run-1", pageKey: "s:02", slot: "scheme", pageNumber: 2 });
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
      // Vision produced it because no digital producer exists yet, and the evidence
      // records the real text-run count so the report can show it.
      expect(page!.producer).toBe("vision");
      expect(page!.approachEvidence.textRuns).toBe(120);
    } finally {
      await fixture.close();
    }
  });
});

describe("page ranges: pages outside the selection are never requested", () => {
  it("parses and validates a range spec", () => {
    expect(parsePageRange(null, 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange("2-3", 3)).toEqual({ ok: true, pages: [2, 3] });
    expect(parsePageRange(" 3 , 1-2 ", 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange("", 3)).toMatchObject({ ok: false, code: "empty" });
    expect(parsePageRange("4", 3)).toMatchObject({ ok: false, code: "out_of_range" });
    expect(parsePageRange("3-1", 3)).toMatchObject({ ok: false, code: "malformed" });
    expect(parsePageRange("1,,2", 3)).toMatchObject({ ok: false, code: "malformed" });
  });
});
