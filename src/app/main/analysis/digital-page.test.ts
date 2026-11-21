/**
 * The digital path end to end, in a real Durable Harness (contract §3.3, §16j).
 *
 * The properties this suite exists for, each of which the gate names explicitly:
 *
 * - **a digital page sends no image** — the fake caller records what it was given, and the
 *   structure call's input type has no image field at all;
 * - **the model contributes structure only** — the reply carries identifiers, and the page
 *   that is committed is built from the file's own items;
 * - **the page is a page** — transcript, boxes in PDF points, bold and underline taken from
 *   the file, with the page's own height recorded;
 * - **the four ID failure classes** settle as a visible, retryable page failure;
 * - **a re-tag needs no model call** — the section tag is derived from the committed page's
 *   own text, so a second derivation makes zero calls.
 *
 * No network, no paid call, no PDF: the page is a fixture with the same shape a real page
 * produces, which is what lets this run in the default suite.
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { PageAnalysisDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { BitmapBroker } from "./bitmap-broker.js";
import {
  AnalyzePageTask,
  __resetInvocationCachesForTest,
  type PageTaskDeps,
} from "./page-task.js";
import { __clearPageTaskDepsForTest } from "./analysis-host.js";
import type { PageCallInput, PageCallResult, PageModelCaller, PageTextCallInput } from "./page-model-caller.js";
import type { RolePrompt } from "./role-prompt.js";
import { buildNativePage, type NativePage } from "./native-page.js";
import { nativeExtractionConfigFrom } from "./native-extract.js";
import { countAnchors } from "./page-validation.js";
import { parseSchema } from "./schema-parser.js";
import { retagPage } from "./retag.js";

const ctx: Context = BACKGROUND_CONTEXT;
const RULES = nativeExtractionConfigFrom(ANALYSIS_CONFIG);

const VISION_PROMPT: RolePrompt = {
  role: "vision",
  text: "vision prompt",
  promptHash: "a".repeat(64),
  source: "bundled",
  path: "/fixture/vision.md",
};

const STRUCTURE_PROMPT: RolePrompt = {
  role: "structure",
  text: "structure prompt",
  promptHash: "b".repeat(64),
  source: "bundled",
  path: "/fixture/structure.md",
};

/** A digital scheme page: a bold scheme line, an underlined body run, a mark cell, a figure. */
function schemePage(): NativePage {
  return buildNativePage({
    pageNumber: 2,
    widthPt: 595.32,
    heightPt: 953.92,
    items: [
      { index: 0, text: "BAHAGIAN A", bold: true, x: 258, baselineY: 840, width: 78, height: 12 },
      { index: 1, text: "1", bold: true, x: 72, baselineY: 800, width: 6, height: 12 },
      { index: 2, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
      { index: 3, text: "Dapat menyatakan", bold: false, x: 133, baselineY: 760, width: 90, height: 12 },
      { index: 4, text: "dua", bold: true, x: 226, baselineY: 760, width: 19, height: 12 },
      { index: 5, text: "fungsi.", bold: false, x: 248, baselineY: 760, width: 40, height: 12 },
      { index: 6, text: "2", bold: false, x: 533, baselineY: 760, width: 6, height: 12 },
      // `(b)` is printed on its own item, so a reply may name it.
      { index: 7, text: "(b)", bold: false, x: 79, baselineY: 700, width: 13, height: 12 },
      { index: 8, text: "Causes sickle cell anemia", bold: false, x: 174, baselineY: 700, width: 123.6, height: 12 },
      { index: 9, text: "1", bold: false, x: 482, baselineY: 700, width: 6, height: 12 },
      // The printed TOTAL for `(b)`: a `maximum`, distinct from the criterion `1` above.
      { index: 10, text: "3", bold: false, x: 533, baselineY: 700, width: 6, height: 12 },
    ],
    rules: [{ x: 167, y: 696.3, width: 139, height: 0.48, paint: "fill", colour: "#000000" }],
    pictures: [{ x: 400, y: 686, width: 60, height: 40 }],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });
}

/** An assignment that covers every item of `schemePage()` exactly once. */
const GOOD_REPLY = JSON.stringify({
  sectionItemIds: ["i:0"],
  blocks: [
    {
      number: "(a)",
      bodyItemIds: ["i:2", "i:3", "i:4", "i:5"],
      markItemIds: ["i:6"],
      totalItemIds: [],
    },
    {
      number: "(b)",
      bodyItemIds: ["i:7", "i:8"],
      markItemIds: ["i:9"],
      totalItemIds: ["i:10"],
    },
  ],
  unassignedItemIds: ["i:1"],
  confidence: 0.88,
});

interface Calls {
  readonly vision: number;
  readonly structure: number;
  /** The prompt text each structure call was given — proof of what crossed the wire. */
  readonly structurePrompts: string[];
  /** True if any call was given image bytes. */
  readonly anyImage: boolean;
}

async function openHarness(input: {
  readonly structureReplies?: readonly string[];
  /** Replaces the configured retry cap, so a test can prove the cap itself. */
  readonly retryCap?: number;
  /** How many text runs the renderer reports for this page (routing input). */
  readonly textRuns?: number;
  readonly producers?: { vision: boolean; digital: boolean };
  readonly page?: NativePage;
}): Promise<{
  readonly harness: Harness;
  readonly calls: Calls;
  readonly rootId: string;
  readonly runPage: (pageKey: string, pageNumber: number) => Promise<unknown>;
  close(): Promise<void>;
}> {
  const dir = await mkdtemp(join(tmpdir(), "spm-3bii-"));
  const storagePath = join(dir, "session.sqlite");
  __resetInvocationCachesForTest();
  __clearPageTaskDepsForTest();

  const registry = createRegistry();
  registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });
  const harness = await Harness.open(
    await openNodeSqliteStorage(storagePath),
    { models: () => ({}) as never, registry },
    ctx,
  );
  const root = await harness.root(ctx);

  const calls = { vision: 0, structure: 0, structurePrompts: [] as string[], anyImage: false };
  const replies = [...(input.structureReplies ?? [GOOD_REPLY])];
  const page = input.page ?? schemePage();

  const broker = new BitmapBroker({
    imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
    fallbackLongEdgePx: ANALYSIS_CONFIG.imageBytesFallbackLongEdgePx,
    requestTimeoutMs: 2_000,
    isCommitted: async (runId, pageKey) =>
      (await harness.snapshot(PageAnalysisDoc, pageDocKey(runId, pageKey), ctx))?.status === "committed",
    isSelected: async () => true,
  });

  const caller: PageModelCaller = {
    async call(_target: PageModelTargetLike, callInput: PageCallInput): Promise<PageCallResult> {
      calls.vision += 1;
      if (callInput.image.bytes.byteLength > 0) calls.anyImage = true;
      // A vision reply is valid so a misrouted page is visible as "vision was used", not as
      // a coincidental failure.
      return {
        text: JSON.stringify({ sectionHeading: null, confidence: 0.9, transcript: "vision text", blocks: [], figures: [] }),
        stopReason: "stop",
        errorMessage: null,
        usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
        latencyMs: 1,
        status: 200,
        retryAfterMs: null,
        timedOut: false,
      };
    },
    async callText(_target: PageModelTargetLike, callInput: PageTextCallInput): Promise<PageCallResult> {
      calls.structure += 1;
      calls.structurePrompts.push(callInput.promptText);
      const text = replies.shift() ?? replies[replies.length - 1] ?? "";
      return {
        text,
        stopReason: "stop",
        errorMessage: null,
        usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
        latencyMs: 1,
        status: 200,
        retryAfterMs: null,
        timedOut: false,
      };
    },
  };

  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      retryCap: input.retryCap ?? 0,
      backoffBaseMs: 1,
      backoffMaxMs: 1,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      structureCallMaxItems: ANALYSIS_CONFIG.structureCallMaxItems,
        nativeMarkLabelMaxChars: ANALYSIS_CONFIG.nativeMarkLabelMaxChars,
    },
    producers: input.producers ?? { vision: true, digital: true },
    loadPrompt: async () => VISION_PROMPT,
    loadStructurePrompt: async () => STRUCTURE_PROMPT,
    // The renderer always invites a render (routing needs its text-run count); a digital
    // page's bytes are then dropped here and never travel to a model.
    inspectPage: async ({ slot, pageNumber }) => ({
      pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
      textRuns: input.textRuns ?? 95,
      widthPt: 595.32,
      heightPt: 953.92,
      rotation: 0,
    }),
    requestBitmap: async (request) => ({
      pageKey: request.pageKey,
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: "image/png",
      pixelWidth: 1600,
      pixelHeight: 1064,
      longEdgePx: request.longEdgePx,
      // 95 `showText` runs by default: well over the threshold, so a digital page.
      textRuns: input.textRuns ?? 95,
    }),
    releaseBitmap: async (outcome) => broker.markOutcome(outcome),
    extractNative: async () => page,
    resolveTarget: async () => ({
      target: {
        providerId: "fixture",
        baseUrl: "http://127.0.0.1:1/v1",
        modelId: "fixture-model",
        inputModalities: ["text", "image"],
        contextLength: 1,
        thinking: "off",
        maxOutputTokens: 1,
        temperature: null,
      },
      modelId: "fixture-model",
      providerId: "fixture",
      thinking: "off",
      maxOutputTokens: 1,
      temperature: null,
    }),
    caller,
    resolveSectionTag: async (heading) => (heading === null ? "unspecified" : "Bahagian A"),
    logEvent: () => {},
    now: () => 1_000,
  };

  const { registerPageTaskDeps } = await import("./analysis-host.js");
  registerPageTaskDeps(String(root.id), deps);

  return {
    harness,
    calls,
    rootId: String(root.id),
    async runPage(pageKey, pageNumber) {
      const id = await root.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "run-1", pageKey, slot: "scheme", pageNumber },
            { ownership: { kind: "conversation" }, conversationId: root.id },
          ),
        ctx,
      );
      harness.resume();
      return harness.waitForTask(id as never, ctx);
    },
    async close() {
      await harness.close(ctx);
    },
  };
}

/** The target shape, imported lazily so this file stays readable. */
type PageModelTargetLike = Parameters<PageModelCaller["call"]>[0];

describe("a digital page is analysed from the file, and no image is sent", () => {
  it("commits a page built from the source items, with no vision call at all", async () => {
    const fixture = await openHarness({});
    try {
      await fixture.runPage("s:02", 2);
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);

      expect(page?.status).toBe("committed");
      expect(page?.producer).toBe("digital");
      // The whole point: the structure call ran, the vision call did not, and nothing was
      // handed to a model as an image.
      expect(fixture.calls).toMatchObject({ vision: 0, structure: 1, anyImage: false });

      // The page's own text, formatting and geometry.
      expect(page?.transcript).toContain("<b>dua</b>");
      expect(page?.transcript).toContain("<u>Causes sickle cell anemia</u>");
      expect(page?.pageHeightPt).toBe(953.92);
      expect(page?.blocks[0]?.box).toMatchObject({ unit: "pdf-points" });
      expect(page?.blocks.map((block) => block.number)).toEqual(["(a)", "(b)"]);
      expect(page?.sectionHeading).toBe("BAHAGIAN A");
      expect(page?.sectionTag).toBe("Bahagian A");
      // 9 non-empty items (the empty placement point is not one), 3 bold, 1 figure.
      expect(page?.nativeEvidence).toMatchObject({ items: 11, boldItems: 3, figures: 1 });
      // The figure was attached to `(b)`, whose anchor item sits beside the picture.
      expect(page?.blocks[1]?.figureRefs).toEqual(["fig-1"]);
      // Nothing was rendered, so the recorded render settings are empty rather than fake.
      expect(page?.renderSettings.encodedBytes).toBe(0);
      expect(page?.renderSettings.longEdgePx).toBe(0);
      // Provenance is the structure prompt, not a fabricated vision hash.
      expect(page?.prompt.promptHash).toBe(STRUCTURE_PROMPT.promptHash);
    } finally {
      await fixture.close();
    }
  });

  it("keeps printed marks as observed numbers and anchors from the file", async () => {
    const fixture = await openHarness({});
    try {
      await fixture.runPage("s:02", 2);
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
      const observations = page!.blocks.flatMap((block) => block.observations);
      // Printed cells, read from the file's own text rather than from anything the model
      // said: `(a)`'s criterion `2`, `(b)`'s criterion `1`, and `(b)`'s printed total `3`.
      // Totals are recorded before criteria, so a reader sees the printed maximum first;
      // within a list the page's own item order is kept.
      expect(observations.map((observation) => [observation.role, observation.label, observation.value])).toEqual([
        ["criterion", "2", 2],
        ["maximum", "3", 3],
        ["criterion", "1", 1],
      ]);
      // Formatting evidence survives into the stored transcript as the anchors a grader needs.
      expect(countAnchors(page!.transcript)).toBeGreaterThanOrEqual(2);
    } finally {
      await fixture.close();
    }
  });

  it("sends no mark value and no image in the structure prompt", async () => {
    const fixture = await openHarness({});
    try {
      await fixture.runPage("s:02", 2);
      const prompt = fixture.calls.structurePrompts[0]!;
      // The digest carries text and formatting, and nothing else about the item.
      expect(prompt).toContain('"itemId"');
      expect(prompt).toContain('"underline":true');
      expect(prompt).not.toContain("image");
      expect(prompt).not.toContain("data:image");
      // The prompt file itself, prepended unchanged.
      expect(prompt.startsWith(STRUCTURE_PROMPT.text)).toBe(true);
    } finally {
      await fixture.close();
    }
  });

  it("records a digital page in the broker so a late bitmap cannot be accepted", async () => {
    const broker = new BitmapBroker({
      imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
      fallbackLongEdgePx: ANALYSIS_CONFIG.imageBytesFallbackLongEdgePx,
      requestTimeoutMs: 50,
      isCommitted: async () => false,
      isSelected: async () => true,
    });
    broker.markOutcome({ pageKey: "s:02", digital: true });
    const refused = await broker.accept({
      runId: "run-1",
      pageKey: "s:02",
      bytes: new Uint8Array([1]),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
      textRuns: 95,
    });
    expect(refused).toMatchObject({ accepted: false, code: "digital_page" });
    // A fresh request re-opens routing, so a retried page is not prejudged.
    expect(broker.isDigital("s:02")).toBe(true);
  });
});

describe("with both producers installed, a scanned page still takes the vision path", () => {
  it("routes below the threshold, sends the image to the vision call, and never reads the file's text", async () => {
    // This is the shipped configuration (`producers: { vision: true, digital: true }`). A
    // page with 2 text runs — a watermark-only scan — must route to vision, and the digital
    // extractor must not even be consulted.
    const fixture = await openHarness({ textRuns: 2 });
    try {
      await fixture.runPage("q:03", 3);
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "q:03"), ctx);
      expect(page?.producer).toBe("vision");
      expect(fixture.calls.vision).toBe(1);
      expect(fixture.calls.structure).toBe(0);
      // The vision call is the one that saw an image, which is correct for this page.
      expect(fixture.calls.anyImage).toBe(true);
      // A vision page has no file-read evidence: nothing was extracted for it.
      expect(page?.nativeEvidence).toBeNull();
    } finally {
      await fixture.close();
    }
  });
});

describe("an unusable structure reply is a visible page failure, never a silent page", () => {
  it("an empty delivery is empty_model_result and is not retried at all", async () => {
    // Owner guardrail §19.3, unchanged for this wire: nothing was delivered, so asking
    // again is not a repair. Terminal, with one call.
    const fixture = await openHarness({ structureReplies: [""], retryCap: ANALYSIS_CONFIG.retryCap });
    try {
      await fixture.runPage("s:02", 2);
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
      expect(page?.status).toBe("failed");
      expect(page?.error?.code).toBe("empty_model_result");
      expect(fixture.calls.structure).toBe(1);
    } finally {
      await fixture.close();
    }
  });
  const cases: { readonly name: string; readonly reply: string }[] = [
    {
      name: "an unknown identifier",
      reply: JSON.stringify({ sectionItemIds: [], blocks: [{ number: "(a)", bodyItemIds: ["i:999"], markItemIds: [], totalItemIds: [] }], unassignedItemIds: [], confidence: 0.5 }),
    },
    {
      name: "a duplicated identifier",
      reply: JSON.stringify({ sectionItemIds: [], blocks: [{ number: "(a)", bodyItemIds: ["i:2", "i:3"], markItemIds: [], totalItemIds: [] }, { number: "(b)", bodyItemIds: ["i:3"], markItemIds: [], totalItemIds: [] }], unassignedItemIds: ["i:0", "i:1", "i:4", "i:5", "i:6", "i:7", "i:8", "i:9"], confidence: 0.5 }),
    },
    {
      name: "an omitted identifier",
      reply: JSON.stringify({ sectionItemIds: [], blocks: [{ number: "(a)", bodyItemIds: ["i:2"], markItemIds: [], totalItemIds: [] }], unassignedItemIds: [], confidence: 0.5 }),
    },
  ];

  for (const testCase of cases) {
    it(`${testCase.name} settles as a failed page with a typed code`, async () => {
      const fixture = await openHarness({ structureReplies: [testCase.reply] });
      try {
        await fixture.runPage("s:02", 2);
        const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
        expect(page?.status).toBe("failed");
        expect(page?.error?.code).toBeDefined();
        // A structural mistake is retryable up to the cap; either way it is visible and
        // never committed as a page with content.
        expect(page?.error?.code).toBe("malformed_output");
        expect(page?.transcript).toBe("");
      } finally {
        await fixture.close();
      }
    });
  }

  it("retries a structural mistake up to the cap, then settles", async () => {
    // A roman child promoted to a block: structurally wrong every time. With the config's
    // retry cap the page takes 1 + retryCap attempts and then settles.
    const bad = JSON.stringify({ sectionItemIds: [], blocks: [{ number: "1(a)(ii)", bodyItemIds: ["i:2"], markItemIds: [], totalItemIds: [] }], unassignedItemIds: ["i:0", "i:1", "i:3", "i:4", "i:5", "i:6", "i:7", "i:8"], confidence: 0.5 });
    const fixture = await openHarness({
      structureReplies: [bad, bad, bad, bad],
      retryCap: ANALYSIS_CONFIG.retryCap,
    });
    try {
      await fixture.runPage("s:02", 2);
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
      expect(page?.status).toBe("failed");
      expect(page?.error?.code).toBe("malformed_output");
      // 1 first attempt + retryCap retries, and not one more.
      expect(fixture.calls.structure).toBe(1 + ANALYSIS_CONFIG.retryCap);
      expect(page?.attempts).toBe(1 + ANALYSIS_CONFIG.retryCap);
    } finally {
      await fixture.close();
    }
  });
});

describe("re-tagging a committed page needs no model call", () => {
  it("re-derives the section tag from the committed page alone, idempotently", async () => {
    const fixture = await openHarness({});
    try {
      await fixture.runPage("s:02", 2);
      const committed = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
      const callsAfterRun = fixture.calls.structure;

      // A schema authored here, with no SPM vocabulary in the interpreter: `Bahagian A`
      // appears only in this test's data.
      const parsed = parseSchema(`---
id: retag-fixture
name: Retag fixture
sections:
  - id: section-one
    heading_pattern: ["BAHAGIAN A", "Section A"]
---
`);
      if (!parsed.ok) throw new Error("fixture schema did not parse");

      // The page as the read side exposes it, so `retagPage` sees the real shape.
      const readResult = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
      const asPageAnalysis = {
        ...readResult,
        approachEvidence: { ...readResult!.approachEvidence },
        blocks: readResult!.blocks.map((block) => ({
          number: block.number,
          box: { unit: "pdf-points" as const, x: block.box.x, y: block.box.y, width: block.box.width, height: block.box.height },
          children: [...block.children],
          observations: block.observations.map((observation) => ({
            observationId: observation.observationId,
            role: observation.role as "criterion",
            label: observation.label,
            value: observation.value,
          })),
          stimulusRefs: [...block.stimulusRefs],
          figureRefs: [...block.figureRefs],
          ...(block.text === null ? {} : { text: block.text }),
        })),
        figures: readResult!.figures.map((figure) => ({
          figureId: figure.figureId,
          box: { unit: "pdf-points" as const, x: figure.box.x, y: figure.box.y, width: figure.box.width, height: figure.box.height },
          caption: figure.caption,
          shared: figure.shared,
        })),
      };

      const retagged = retagPage(asPageAnalysis as never, parsed.schema);
      // The new schema recognises the heading the committed page recorded, and the tag is
      // re-derived from that recorded text — no re-read of the PDF, no model call.
      expect(retagged.sectionTag).toBe("section-one");
      expect(retagged.sectionHeading).toBe(committed!.sectionHeading);

      // Nothing else moved, and nothing was paid for.
      expect(retagPage(retagged, parsed.schema)).toBe(retagged);
      expect(fixture.calls.structure).toBe(callsAfterRun);
      expect(fixture.calls.vision).toBe(0);

      // The committed evidence itself is untouched: the stored page still has its own tag.
      const unchanged = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), ctx);
      expect(unchanged!.sectionTag).toBe(committed!.sectionTag);
    } finally {
      await fixture.close();
    }
  });
});
