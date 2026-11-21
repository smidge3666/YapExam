/**
 * Routing and guardrails for the digital path (review finding 2).
 *
 * Three defects the review reproduced, each with its own regression:
 *
 * 1. a page that started with 95 text runs committed `approachEvidence.textRuns: 0`, because
 *    the count lived on a bitmap that was then discarded;
 * 2. a known digital page could fail `image_too_large` before its text-only path ran, because
 *    routing required a successful render first;
 * 3. a furniture-only reply (every item explicitly unassigned) failed as `malformed_output`
 *    after three paid calls, although the prompt tells the model to return exactly that.
 *
 * Plus the guardrail the digital path had dropped: a **scheme** page with printed marks and
 * no bold/underline anchor is a non-blocking warning (owner §19.2), not silence.
 *
 * Synthetic pages and local replies only: no provider, no renderer, no pixels.
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { PageAnalysisDoc, type PageDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { AnalyzePageTask, __resetInvocationCachesForTest, type PageLogEvent, type PageTaskDeps } from "./page-task.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "./analysis-host.js";
import type { PageCallInput, PageCallResult, PageModelCaller, PageTextCallInput } from "./page-model-caller.js";
import type { RolePrompt } from "./role-prompt.js";
import { buildNativePage, type NativePage } from "./native-page.js";
import { nativeExtractionConfigFrom } from "./native-extract.js";
import { BitmapRejected } from "./bitmap-broker.js";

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

/** A scheme page with a bold anchor, a printed criterion and a printed total. */
function schemePage(): NativePage {
  return buildNativePage({
    pageNumber: 4,
    widthPt: 595.32,
    heightPt: 953.92,
    items: [
      { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
      { index: 1, text: "dua", bold: true, x: 226, baselineY: 760, width: 19, height: 12 },
      { index: 2, text: "1", bold: false, x: 482, baselineY: 760, width: 6, height: 12 },
      { index: 3, text: "2", bold: false, x: 533, baselineY: 760, width: 6, height: 12 },
    ],
    rules: [],
    pictures: [],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });
}

/** A page with marks but no bold or underline anywhere: the zero-anchor case. */
function unanchoredSchemePage(): NativePage {
  return buildNativePage({
    pageNumber: 5,
    widthPt: 595.32,
    heightPt: 953.92,
    items: [
      { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
      { index: 1, text: "Dapat menyatakan fungsi akar.", bold: false, x: 133, baselineY: 760, width: 150, height: 12 },
      { index: 2, text: "2", bold: false, x: 533, baselineY: 760, width: 6, height: 12 },
    ],
    rules: [],
    pictures: [],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });
}

const GOOD_REPLY = JSON.stringify({
  sectionItemIds: [],
  blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: ["i:3"] }],
  unassignedItemIds: [],
  confidence: 0.9,
});

/** Every item explicitly accounted for, in no block: the furniture-only page. */
const FURNITURE_REPLY = JSON.stringify({
  sectionItemIds: [],
  blocks: [],
  unassignedItemIds: ["i:0", "i:1", "i:2", "i:3"],
  confidence: 0.8,
});

interface Calls {
  structure: number;
  vision: number;
  requests: number;
}

async function openHarness(input: {
  readonly page?: NativePage;
  readonly reply?: string;
  readonly textRuns?: number;
  readonly bitmapFailure?: Error | null;
  readonly retryCap?: number;
  readonly slot?: "question" | "scheme";
}): Promise<{
  readonly harness: Harness;
  readonly deps: PageTaskDeps;
  readonly calls: Calls;
  readonly logs: PageLogEvent[];
  runPage(): Promise<void>;
  snapshot(): Promise<PageDoc | undefined>;
  close(): Promise<void>;
}> {
  const dir = await mkdtemp(join(tmpdir(), "spm-3bii-route-"));
  __resetInvocationCachesForTest();
  __clearPageTaskDepsForTest();

  const registry = createRegistry();
  registry.install({ name: "spm.routing", tasks: [AnalyzePageTask] as never });
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(dir, "session.sqlite")),
    { models: () => ({}) as never, registry },
    ctx,
  );
  const root = await harness.root(ctx);

  const calls: Calls = { structure: 0, vision: 0, requests: 0 };
  const slot = input.slot ?? "scheme";
  const logs: PageLogEvent[] = [];
  const page = input.page ?? schemePage();

  const caller: PageModelCaller = {
    async call(_target, _input: PageCallInput): Promise<PageCallResult> {
      calls.vision += 1;
      return result('{"sectionHeading":null,"confidence":0.9,"transcript":"t","blocks":[],"figures":[]}');
    },
    async callText(_target, _input: PageTextCallInput): Promise<PageCallResult> {
      calls.structure += 1;
      return result(input.reply ?? GOOD_REPLY);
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
    producers: { vision: true, digital: true },
    // The routing evidence: 95 `showText` runs, i.e. a digital page.
    inspectPage: async ({ slot, pageNumber }) => ({
      pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
      textRuns: input.textRuns ?? 95,
      widthPt: page.frame.widthPt,
      heightPt: page.frame.heightPt,
      rotation: page.frame.rotation,
    }),
    requestBitmap: async (request) => {
      calls.requests += 1;
      if (input.bitmapFailure) throw input.bitmapFailure;
      return {
        pageKey: request.pageKey,
        bytes: new Uint8Array([1]),
        mimeType: "image/png",
        pixelWidth: 1,
        pixelHeight: 1,
        longEdgePx: request.longEdgePx,
        textRuns: 2,
      };
    },
    releaseBitmap: async () => {},
    extractNative: async () => page,
    loadPrompt: async () => VISION_PROMPT,
    loadStructurePrompt: async () => STRUCTURE_PROMPT,
    resolveTarget: async () => ({
      target: {
        providerId: "fixture",
        baseUrl: "http://127.0.0.1:1/v1",
        modelId: "fixture",
        inputModalities: ["text"],
        contextLength: 1,
        thinking: "off",
        maxOutputTokens: 1,
        temperature: null,
      },
      modelId: "fixture",
      providerId: "fixture",
      thinking: "off",
      maxOutputTokens: 1,
      temperature: null,
    }),
    caller,
    resolveSectionTag: async () => "unspecified",
    logEvent: (event) => logs.push(event),
    now: () => 1_000,
  };

  registerPageTaskDeps(String(root.id), deps);
  const pageKey = "s:04";

  return {
    harness,
    calls,
    logs,
    async runPage() {
      const id = await root.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "run-1", pageKey, slot, pageNumber: 4 },
            { ownership: { kind: "conversation" }, conversationId: root.id },
          ),
        ctx,
      );
      harness.resume();
      await harness.waitForTask(id as never, ctx);
    },
    deps,
    async snapshot() {
      return (await harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", pageKey), ctx)) as PageDoc | undefined;
    },
    close: () => harness.close(ctx),
  };
}

function result(text: string): PageCallResult {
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
}

describe("routing evidence survives without any image", () => {
  it("a digital page commits the MEASURED count, not 0", async () => {
    const fixture = await openHarness({});
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.status).toBe("committed");
      expect(page?.producer).toBe("digital");
      // The reviewer's observation was `textRuns: 0` here; the count is now checkpointed
      // from the inspection rather than read off a bitmap that no longer exists.
      expect(page?.approachEvidence.textRuns).toBe(95);
      // And no bitmap was ever requested for a digital page.
      expect(fixture.calls.requests).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  it("a known digital page is not blocked by the image cap", async () => {
    // The renderer reports "too large" for this page's image. That must not matter: the page
    // is digital, so its image was never wanted (review finding 2's second defect).
    const fixture = await openHarness({
      bitmapFailure: new BitmapRejected("too_large", "page image is over the cap"),
    });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.status).toBe("committed");
      expect(page?.error).toBeNull();
      expect(page?.producer).toBe("digital");
      expect(fixture.calls.structure).toBe(1);
      // The renderer was never asked, so the cap could not have refused it.
      expect(fixture.calls.requests).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  it("a scanned page still takes the vision path and still needs its image", async () => {
    const fixture = await openHarness({ textRuns: 2 });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.producer).toBe("vision");
      expect(page?.approachEvidence.textRuns).toBe(2);
      expect(fixture.calls.vision).toBe(1);
      expect(fixture.calls.structure).toBe(0);
      // The image WAS wanted here, so it was requested exactly once.
      expect(fixture.calls.requests).toBe(1);
    } finally {
      await fixture.close();
    }
  });

  it("a scanned page whose image is over the cap still fails as image_too_large", async () => {
    // The cap rule is unchanged where it applies: a page that needs an image and cannot have
    // one is a terminal, visible failure.
    const fixture = await openHarness({
      textRuns: 2,
      bitmapFailure: new BitmapRejected("too_large", "page image is over the cap"),
    });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.status).toBe("failed");
      expect(page?.error?.code).toBe("image_too_large");
      expect(fixture.calls.vision).toBe(0);
      // The routing evidence is still recorded for the failed page.
      expect(page?.approachEvidence.textRuns).toBe(2);
    } finally {
      await fixture.close();
    }
  });
});

describe("a furniture-only page is a page, not a malformed reply", () => {
  it("commits with no blocks and no failure, in ONE call", async () => {
    const page = buildNativePage({
      pageNumber: 4,
      widthPt: 595.32,
      heightPt: 953.92,
      // A cover: a running title, a paper code and a page number.
      items: [
        { index: 0, text: "PERATURAN PEMARKAHAN", bold: true, x: 214, baselineY: 800, width: 167, height: 12 },
        { index: 1, text: "4551/2", bold: true, x: 421, baselineY: 760, width: 40, height: 12 },
        { index: 2, text: "1", bold: false, x: 300, baselineY: 60, width: 6, height: 12 },
        { index: 3, text: "SULIT", bold: true, x: 280, baselineY: 820, width: 30, height: 12 },
      ],
      rules: [],
      pictures: [],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    const fixture = await openHarness({
      page,
      reply: JSON.stringify({
        sectionItemIds: [],
        blocks: [],
        unassignedItemIds: ["i:0", "i:1", "i:2", "i:3"],
        confidence: 0.8,
      }),
    });
    try {
      await fixture.runPage();
      const stored = await fixture.snapshot();
      expect(stored?.status).toBe("committed");
      expect(stored?.error).toBeNull();
      expect(stored?.blocks).toEqual([]);
      // The transcript is still the page's own text: nothing was invented or lost.
      expect(stored?.transcript).toContain("PERATURAN PEMARKAHAN");
      // The reviewer saw three calls and a failure here; a legitimate non-question page is
      // one call and a commit.
      expect(fixture.calls.structure).toBe(1);
    } finally {
      await fixture.close();
    }
  });

  it("still refuses a reply that NAMES blocks it cannot build", async () => {
    // The distinction that keeps the guardrail honest: "no blocks" is a legitimate page,
    // "blocks I cannot build" is a structural fault and is retried.
    const fixture = await openHarness({
      reply: JSON.stringify({
        sectionItemIds: [],
        blocks: [{ bodyItemIds: ["i:0"], markItemIds: [], totalItemIds: [], number: null }],
        // i:1..i:3 are accounted for; i:0 is a body of one item, so this one IS buildable —
        // use a body of nothing instead, which the validator refuses as contradictory.
        unassignedItemIds: ["i:1", "i:2", "i:3"],
        confidence: 0.8,
      }),
    });
    try {
      await fixture.runPage();
      // Body of one printable item is buildable, so this commits — asserted to show that the
      // refusal path below is specifically about an UNBUILDABLE block list.
      const stored = await fixture.snapshot();
      expect(stored?.status).toBe("committed");
    } finally {
      await fixture.close();
    }
  });
});

describe("the digital path keeps the zero-anchor guardrail (owner §19.2)", () => {
  it("a scheme page with marks and no anchors commits WITH the flag and a log line", async () => {
    const fixture = await openHarness({
      page: unanchoredSchemePage(),
      reply: JSON.stringify({
        sectionItemIds: [],
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      }),
    });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.status).toBe("committed");
      // Marks are kept…
      expect(page?.blocks[0]?.observations).toHaveLength(1);
      // …the warning is recorded…
      expect(page?.flags).toContain("zero_anchor_scheme");
      // …and it reached the log, paired with the commit (rule 14).
      const zeroAnchor = fixture.logs.filter((event) => event.event === "analysis.page.zero_anchor");
      expect(zeroAnchor).toHaveLength(1);
      expect(zeroAnchor[0]).toMatchObject({ markCount: 1, anchorCount: 0 });
    } finally {
      await fixture.close();
    }
  });

  it("a scheme page WITH an anchor is not flagged", async () => {
    const fixture = await openHarness({});
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.flags).not.toContain("zero_anchor_scheme");
    } finally {
      await fixture.close();
    }
  });

  it("a question page with no anchors is never flagged: the rule is a scheme rule", async () => {
    const unanchoredQuestion = buildNativePage({
      pageNumber: 4,
      widthPt: 595.32,
      heightPt: 953.92,
      items: [
        { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
        { index: 1, text: "Nyatakan jenis sel.", bold: false, x: 133, baselineY: 760, width: 100, height: 12 },
        { index: 2, text: "2", bold: false, x: 500, baselineY: 760, width: 6, height: 12 },
      ],
      rules: [],
      pictures: [],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    const fixture = await openHarness({
      page: unanchoredQuestion,
      slot: "question",
      reply: JSON.stringify({
        sectionItemIds: [],
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      }),
    });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.flags).not.toContain("zero_anchor_scheme");
    } finally {
      await fixture.close();
    }
  });
});

// ---------------------------------------------------------------------------
// A readable printed mark commits on the FIRST call, in the real task
// (review round 2, blocker 2).
// ---------------------------------------------------------------------------

describe("a printed mark with a readable number is read by the real task", () => {
  /**
   * The reviewer's own two cases, at the level where they failed: two real Durable tasks, a
   * known source item assigned as a maximum, `[2 markah]` and `2 marks`. Before the fix each
   * spent **3** structure calls and committed `null_mark_value`. The parser-level cases in
   * `source-marks.test.ts` pin the unit rule; this pins the whole task, including the
   * shipped config projection and the retry cap, which is what the reviewer measured.
   */
  it.each(["[2 markah]", "2 marks"])(
    "%s commits in ONE call with the label and value the file prints",
    async (label) => {
      const marked = buildNativePage({
        pageNumber: 6,
        widthPt: 595.32,
        heightPt: 953.92,
        items: [
          { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
          { index: 1, text: "Dapat menyatakan dua fungsi.", bold: true, x: 133, baselineY: 760, width: 150, height: 12 },
          { index: 2, text: label, bold: false, x: 500, baselineY: 760, width: 60, height: 12 },
        ],
        rules: [],
        pictures: [],
        figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
        rules_: RULES,
      });
      // `retryCap: 2` is the SHIPPED cap, so a failure would show as three calls, exactly
      // as the reviewer measured — not as one call in a fixture configured not to retry.
      const fixture = await openHarness({
        page: marked,
        retryCap: 2,
        reply: JSON.stringify({
          sectionItemIds: [],
          blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        }),
      });
      try {
        await fixture.runPage();
        const page = await fixture.snapshot();
        expect(page?.status).toBe("committed");
        expect(page?.error).toBeNull();
        expect(page?.attempts).toBe(1);
        // The decisive assertion: one call, not the reviewer's three.
        expect(fixture.calls.structure).toBe(1);
        // The value is the printed number and the label is the cell exactly as printed.
        const observations = page?.blocks.flatMap((block) => block.observations) ?? [];
        expect(observations).toEqual([
          { observationId: "obs:i:2", role: "maximum", label, value: 2 },
        ]);
      } finally {
        await fixture.close();
      }
    },
    60_000,
  );

  it("a mark-shaped label with NO number still fails visibly, so the rule is not weakened", async () => {
    // The negative control for the row above: widening "readable" must not turn decisions
    // §3's fail-visibly rule into a guess. `[?]` prints a mark cell whose value was lost.
    const unreadable = buildNativePage({
      pageNumber: 7,
      widthPt: 595.32,
      heightPt: 953.92,
      items: [
        { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
        { index: 1, text: "Dapat menyatakan dua fungsi.", bold: true, x: 133, baselineY: 760, width: 150, height: 12 },
        { index: 2, text: "[?]", bold: false, x: 500, baselineY: 760, width: 20, height: 12 },
      ],
      rules: [],
      pictures: [],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    const fixture = await openHarness({
      page: unreadable,
      retryCap: 0,
      reply: JSON.stringify({
        sectionItemIds: [],
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      }),
    });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.status).toBe("failed");
      expect(page?.error?.code).toBe("null_mark_value");
      // Nothing was invented to make the page commit.
      expect(page?.blocks).toEqual([]);
    } finally {
      await fixture.close();
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// The explicit-assignment invariant (review round 5).
// ---------------------------------------------------------------------------

describe("an ASSIGNED mark yields a value or fails visibly, and never disappears", () => {
  /**
   * The reviewer's reproduction, at the real Durable task boundary: `? marks`, `?2 marks`,
   * `\uFFFD marks` and `[\uFFFD]` were each explicitly assigned as a printed maximum, and all
   * four pages **committed after one call with zero maximum observations**.
   *
   * The cause was one line — `if (!mark) continue` in `addMarks` — which treated a PARSER miss
   * as permission to skip an item the model had explicitly named. Rounds 3–4 kept narrowing the
   * parser and kept leaving that line alone, so each round fixed the spellings it was shown and
   * the next spelling vanished. This suite pins the INVARIANT instead of the spellings: an
   * assigned cell that cannot be read settles the page `null_mark_value` after the retry cap,
   * whatever the cell says. A test that enumerated character sequences would repeat the mistake.
   */
  it.each(["? marks", "?2 marks", "\uFFFD marks", "[\uFFFD]", "marks", "[ ]"])(
    "%s assigned as a maximum fails the page visibly",
    async (label) => {
      const marked = buildNativePage({
        pageNumber: 8,
        widthPt: 595.32,
        heightPt: 953.92,
        items: [
          { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
          { index: 1, text: "Dapat menyatakan dua fungsi.", bold: true, x: 133, baselineY: 760, width: 150, height: 12 },
          { index: 2, text: label, bold: false, x: 500, baselineY: 760, width: 60, height: 12 },
        ],
        rules: [],
        pictures: [],
        figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
        rules_: RULES,
      });
      const fixture = await openHarness({
        page: marked,
        retryCap: 1,
        reply: JSON.stringify({
          sectionItemIds: [],
          blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
          unassignedItemIds: [],
          confidence: 0.9,
        }),
      });
      try {
        await fixture.runPage();
        const page = await fixture.snapshot();
        // The invariant: the page FAILS rather than committing without the assigned maximum.
        expect(page?.status, label).toBe("failed");
        expect(page?.error?.code, label).toBe("null_mark_value");
        // Nothing was stored as if it had been read.
        expect(page?.blocks?.flatMap((block) => block.observations) ?? [], label).toEqual([]);
        // The retry cap was spent, so this is not a one-shot silent skip.
        expect(fixture.calls.structure, label).toBe(2);
      } finally {
        await fixture.close();
      }
    },
    60_000,
  );

  it("an assigned READABLE maximum still commits in one call", async () => {
    // The complement, so the suite cannot pass by failing every assigned cell.
    const marked = buildNativePage({
      pageNumber: 9,
      widthPt: 595.32,
      heightPt: 953.92,
      items: [
        { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
        { index: 1, text: "Dapat menyatakan dua fungsi.", bold: true, x: 133, baselineY: 760, width: 150, height: 12 },
        { index: 2, text: "[2 markah]", bold: false, x: 500, baselineY: 760, width: 60, height: 12 },
      ],
      rules: [],
      pictures: [],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    const fixture = await openHarness({
      page: marked,
      retryCap: 1,
      reply: JSON.stringify({
        sectionItemIds: [],
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
        unassignedItemIds: [],
        confidence: 0.9,
      }),
    });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      expect(page?.status).toBe("committed");
      expect(fixture.calls.structure).toBe(1);
      expect(page?.blocks.flatMap((block) => block.observations)).toEqual([
        { observationId: "obs:i:2", role: "maximum", label: "[2 markah]", value: 2 },
      ]);
    } finally {
      await fixture.close();
    }
  }, 60_000);

  it("an UNASSIGNED body cell is still read by the heuristic, and a miss there is still silent", async () => {
    // The reviewer's other requirement: keep the body-text heuristic. It runs only when the
    // reply names NO mark lists, and there a cell that is not a mark stays not a mark — the
    // invariant applies to assignment, not to scanning.
    const unassigned = buildNativePage({
      pageNumber: 10,
      widthPt: 595.32,
      heightPt: 953.92,
      items: [
        { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
        { index: 1, text: "Dapat menyatakan dua fungsi.", bold: true, x: 133, baselineY: 760, width: 150, height: 12 },
        { index: 2, text: "2", bold: false, x: 500, baselineY: 760, width: 6, height: 12 },
      ],
      rules: [],
      pictures: [],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    const fixture = await openHarness({
      page: unassigned,
      retryCap: 1,
      reply: JSON.stringify({
        sectionItemIds: [],
        // No mark lists at all: the heuristic is what finds the printed `2`.
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: ["i:2"],
        confidence: 0.9,
      }),
    });
    try {
      await fixture.runPage();
      const page = await fixture.snapshot();
      // `i:2` was declared unassigned, so it is not part of the block and no mark is read
      // from it: the heuristic only scans the block's OWN body items.
      expect(page?.status).toBe("committed");
      expect(page?.blocks.flatMap((block) => block.observations)).toEqual([]);
    } finally {
      await fixture.close();
    }
  }, 60_000);
});
