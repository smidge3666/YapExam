/**
 * Gate 3c round-2 regressions: the five findings, each reproduced then fixed.
 *
 * Every test here **fails on `2ee5a9c`** and passes on the correction. They exist because the
 * first round's tests were satisfied by helpers and by fixtures that hid the defects: the IPC
 * handler was asserted through a service method, a scheme parent's maximum was set to the value
 * the bug produced, and the evidence builder was called directly.
 *
 * R1 handler registration · R2 coverage/identity/scope · R3 mark and box preservation ·
 * R4 printed totals in the product · R5 run-owned progress.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import {
  AnalysisManifestDoc,
  PageAnalysisDoc,
  RunStateDocToken,
  type PageDoc,
} from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { registerAnalysisIpc } from "./analysis-ipc.js";
import { INVOKABLE_CHANNELS, PUSH_CHANNELS } from "@shared/ipc.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const SUBJECT = "e".repeat(32);
const SESSION = "f".repeat(32);

function deps(): PartialPageTaskDeps {
  return {
    config: {
      renderLongEdgePx: 1600,
      timeoutMs: 60_000,
      slowEndpointWarnMs: 40_000,
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 1,
      lowConfidenceThreshold: 0.8,
      digitalTextRunMin: 20,
      structureCallMaxItems: 400,
      nativeMarkUnits: ["markah", "mark", "marks"],
      nativeMarkLabelMaxChars: 24,
    },
    producers: { vision: true, digital: false },
    inspectPage: async ({ slot, pageNumber }) => ({
      pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
      textRuns: 95,
      widthPt: 595.32,
      heightPt: 953.92,
      rotation: 0,
    }),
    extractNative: async () => {
      throw new Error("this fixture commits its pages directly");
    },
    loadStructurePrompt: async () => ({
      role: "structure",
      text: "x",
      promptHash: "f".repeat(64),
      source: "bundled",
      path: "/x",
    }),
    loadPrompt: async () => ({ role: "vision", text: "x", promptHash: "e".repeat(64), source: "bundled", path: "/x" }),
    resolveTarget: async () => {
      throw new Error("no model in a Gate 3c regression test");
    },
    resolveSectionTag: async () => "unspecified",
    logEvent: () => {},
  };
}

async function openSession() {
  const root = await trackTempDir("spm-3c-r2-");
  const paths = appPaths(root);
  const dir = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "question.pdf"), "q");
  await writeFile(join(dir, "scheme.pdf"), "s");
  const service = new SessionAnalysisService(paths);
  await service.open({
    subjectId: SUBJECT,
    sessionId: SESSION,
    deps: deps(),
    resolveTarget: deps().resolveTarget,
    resolveApiKey: async () => null,
  });
  return { service, root, paths };
}

function pageDoc(input: {
  runId?: string;
  slot: "question" | "scheme";
  pageNumber: number;
  status?: "committed" | "failed";
  sectionTag?: string;
  blocks: readonly {
    number: string;
    role?: string;
    value?: number | null;
    criteria?: readonly number[];
    y?: number;
  }[];
}): PageDoc {
  const prefix = input.slot === "question" ? "q" : "s";
  const blocks = input.blocks.map((block, blockIndex) => ({
    number: block.number,
    box: { unit: "pdf-points", x: 10, y: block.y ?? 20, width: 100, height: 12 },
    text: null,
    children: [],
    observations: [
      ...(block.role === undefined
        ? []
        : [
            {
              observationId: `obs:${input.pageNumber}:${blockIndex}:own`,
              role: block.role,
              label: String(block.value),
              value: block.value ?? null,
            },
          ]),
      // Criteria: components of an answer, never a question total (decisions §9).
      ...(block.criteria ?? []).map((value, index) => ({
        observationId: `obs:${input.pageNumber}:${blockIndex}:crit${index}`,
        role: "criterion",
        label: String(value),
        value,
      })),
    ],
    stimulusRefs: [],
    figureRefs: [],
  }));
  return {
    pageKey: `${prefix}:${String(input.pageNumber).padStart(2, "0")}`,
    runId: input.runId ?? "run-r2",
    slot: input.slot,
    pageNumber: input.pageNumber,
    producer: "digital",
    status: input.status ?? "committed",
    approachEvidence: { textRuns: 95 },
    pageHeightPt: 953.92,
    nativeEvidence: null,
    transcript: "",
    sectionHeading: null,
    sectionTag: input.sectionTag ?? "unspecified",
    blocks,
    figures: [],
    confidence: 0.95,
    prompt: { promptHash: "h", promptSource: "bundled" },
    modelId: "m",
    providerId: "p",
    renderSettings: { longEdgePx: 1600, pixelWidth: 10, pixelHeight: 10, mimeType: "image/png", encodedBytes: 1 },
    requestSettings: { thinking: "high", maxOutputTokens: null, temperature: null },
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
    latencyMs: 1,
    attempts: 1,
    flags: [],
    error: input.status === "failed" ? { code: "page_failed", message: "failed" } : null,
    committedAt: 1,
  } as unknown as PageDoc;
}

/**
 * Seed pages AND the run's recorded page set.
 *
 * `runPageKeys` is deliberately separate from `pages`: R2 is precisely the case where the run was
 * asked for more pages than it produced, and the first version could not express that.
 */
async function seed(
  service: SessionAnalysisService,
  pages: readonly PageDoc[],
  options?: {
    runId?: string;
    runPageKeys?: readonly string[];
    ranges?: { question: string | null; scheme: string | null };
    selectRun?: boolean;
  },
): Promise<void> {
  const runId = options?.runId ?? "run-r2";
  const harness = await service.harnessForTest(SUBJECT, SESSION);
  const conversationId = await service.conversationIdForTest(SUBJECT, SESSION);
  await harness.commit(async (tx) => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    manifest.runId = runId;
    manifest.status = "complete";
    if (options?.ranges) {
      manifest.pageRanges = options.ranges;
      manifest.selectedRanges = options.ranges;
      manifest.selectedRangesSaved = true;
    }
    for (const page of pages) {
      const doc = await tx.doc(PageAnalysisDoc, pageDocKey(runId, page.pageKey), page.pageKey);
      Object.assign(doc, page);
    }
    const run = await tx.doc(RunStateDocToken, conversationId);
    run.runId = runId;
    run.status = "complete";
    run.pageKeys = options?.runPageKeys ? [...options.runPageKeys] : pages.map((page) => page.pageKey);
    run.pagesTotal = run.pageKeys.length;
    run.pagesDone = pages.length;
    run.pagesFailed = pages.filter((page) => page.status === "failed").length;
    run.modelCalls = 0;
    run.startedAt = 1;
    run.finishedAt = 2;
  }, BACKGROUND_CONTEXT);
}

describe("R1 — analysis:unit is actually registered and projected", () => {
  /** Register the shipped handler set over a real service and capture the handlers it installs. */
  async function installedHandlers(service: SessionAnalysisService) {
    const handlers = new Map<string, (request: unknown, window: null) => Promise<unknown>>();
    registerAnalysisIpc(
      (channel, fn) => {
        handlers.set(channel, fn as never);
      },
      {
        paths: { subjectsDir: "/tmp/unused" } as never,
        resourcesDir: "/tmp/unused",
        clerk: { notify: () => {} },
        hasProvider: () => true,
        resolveVisionTarget: (async () => {
          throw new Error("unused");
        }) as never,
        resolveVisionModelId: async () => null,
        resolveApiKey: async () => null,
        activeSchemaId: async () => null,
        sessionService: service,
      },
    );
    return handlers;
  }

  it("registers a handler for every allowlisted analysis invoke, and pushes stay unregistered", async () => {
    const { service } = await openSession();
    const handlers = await installedHandlers(service);
    const allowlistedInvokes = INVOKABLE_CHANNELS.filter((channel) => channel.startsWith("analysis:"));
    for (const channel of allowlistedInvokes) {
      expect(handlers.has(channel), `${channel} is allowlisted but no handler is registered`).toBe(true);
    }
    // A push is main -> renderer: a handler for one would be meaningless and is refused by type.
    for (const channel of PUSH_CHANNELS) {
      expect(handlers.has(channel), `${channel} is a push and must not be invokable`).toBe(false);
    }
  });

  it("serves a real unit over the channel, projected onto the declared fields", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 2, blocks: [{ number: "1(c)(i)", role: "question_allocation", value: 1 }] }),
      pageDoc({ slot: "question", pageNumber: 3, blocks: [{ number: "1(c)(ii)", role: "question_allocation", value: 1 }] }),
    ]);
    const handlers = await installedHandlers(service);
    const unit = (await handlers.get("analysis:unit")!(
      { subjectId: SUBJECT, sessionId: SESSION, unitId: "1(c)" },
      null,
    )) as Record<string, unknown> | null;

    expect(unit).not.toBeNull();
    // Only declared fields: the projection is an allowlist, not a passthrough.
    expect(Object.keys(unit!).sort()).toEqual(
      ["drift", "duplicateMarks", "figureRefs", "fragments", "identity", "marks", "romanChildren", "runId", "sectionTag", "stimulusRefs", "slot", "unitId"].sort(),
    );
    expect(unit!.unitId).toBe("1(c)");
    expect((unit!.fragments as unknown[]).length).toBe(2);
  });

  it("returns null for an absent unit and refuses a malformed one", async () => {
    const { service } = await openSession();
    await seed(service, [pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] })]);
    const handlers = await installedHandlers(service);
    const unit = handlers.get("analysis:unit")!;

    await expect(unit({ subjectId: SUBJECT, sessionId: SESSION, unitId: "9(z)" }, null)).resolves.toBeNull();
    await expect(unit({ subjectId: SUBJECT, sessionId: SESSION, unitId: "" }, null)).rejects.toThrow();
    await expect(unit({ subjectId: SUBJECT, sessionId: SESSION, unitId: "x".repeat(65) }, null)).rejects.toThrow();
    await expect(unit({ subjectId: SUBJECT, sessionId: SESSION, unitId: "1\u0000a" }, null)).rejects.toThrow();
  });
});

describe("R2 — coverage and identity come from the right evidence", () => {
  it("a selected page that was never attempted makes the run partial, not paired", async () => {
    const { service } = await openSession();
    // The run was asked for THREE pages; only two produced records. `s:02` was never attempted.
    await seed(
      service,
      [
        pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
        pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
      ],
      { runPageKeys: ["q:01", "s:01", "s:02"] },
    );

    const { pairing } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    // The two existing pages agree, but the selection is not covered.
    expect(pairing.status).toBe("unknown");
    expect(pairing.coverage).toBe("partial");
    expect(pairing.missingPageKeys).toEqual(["s:02"]);
  });

  it("a scheme entry with criteria but no printed maximum is present, not missing", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(b)", role: "question_allocation", value: 2 }] }),
      // Sejarah 1(b) shape: criteria printed, no explicit maximum.
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(b)", criteria: [1] }] }),
    ]);

    const { pairing, units } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    // Both slots print 1(b), so the ID is shared and the pair is not `unknown` for identity.
    expect(pairing.sharedQuestionIds).toContain("1(b)");
    expect(pairing.schemeOnlyIds).toEqual([]);
    expect(pairing.questionOnlyIds).toEqual([]);
    // A missing maximum is absence, not a disagreement (owner §29.4).
    expect(pairing.mismatches).toEqual([]);
    expect(pairing.status).toBe("paired");
    // No spurious drift on the unit either.
    const schemeUnit = units.find((unit) => unit.slot === "scheme");
    expect(schemeUnit?.drift).toEqual([]);
  });

  it("an excluded page produces no unit and no drift", async () => {
    const { service } = await openSession();
    await seed(
      service,
      [
        pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
        pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
        // Committed, disagreeing, and OUTSIDE the selected range.
        pageDoc({ slot: "question", pageNumber: 2, blocks: [{ number: "9(z)", role: "question_allocation", value: 9 }] }),
        pageDoc({ slot: "scheme", pageNumber: 2, blocks: [{ number: "9(z)", role: "maximum", value: 7 }] }),
      ],
      { ranges: { question: "1", scheme: "1" } },
    );

    const { pairing, units } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    expect(pairing.status).toBe("paired");
    // The decisive assertion: the excluded question must not exist as a derived unit at all.
    expect(units.map((unit) => unit.unitId)).not.toContain("9(z)");
  });
});

describe("R3 — stitching preserves distinct marks and does not multiply boxes", () => {
  it("two distinct one-mark children make a two-mark parent and do not create a mismatch", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 2, blocks: [{ number: "1(c)(i)", role: "question_allocation", value: 1 }] }),
      pageDoc({ slot: "question", pageNumber: 3, blocks: [{ number: "1(c)(ii)", role: "question_allocation", value: 1 }] }),
      pageDoc({ slot: "scheme", pageNumber: 2, blocks: [{ number: "1(c)", role: "maximum", value: 2 }] }),
    ]);

    const { pairing, units } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    const unit = units.find((entry) => entry.slot === "question")!;
    // Both children are kept: one mark each, neither demoted to a duplicate of the other.
    expect(unit.marks).toHaveLength(2);
    expect(unit.marks.map((mark) => mark.value)).toEqual([1, 1]);
    expect(unit.duplicateMarks).toEqual([]);
    // 1 + 1 = 2 against the scheme's 2: agreement, not a manufactured mismatch.
    expect(pairing.mismatches).toEqual([]);
    expect(pairing.status).toBe("paired");
  });

  it("a repeated parent allocation on a continuation page is a duplicate, not a second mark", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "scheme", pageNumber: 2, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 3, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
    ]);
    const { units } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    const unit = units[0]!;
    expect(unit.marks).toHaveLength(1);
    expect(unit.duplicateMarks).toHaveLength(1);
  });

  it("two child blocks on one page produce one parent fragment", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({
        slot: "question",
        pageNumber: 2,
        blocks: [
          { number: "1(c)(i)", role: "question_allocation", value: 1 },
          { number: "1(c)(ii)", role: "question_allocation", value: 1 },
        ],
      }),
    ]);
    const { units } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    const unit = units.find((entry) => entry.unitId === "1(c)")!;
    expect(unit.fragments).toHaveLength(1);
    expect(unit.fragments[0]).toMatchObject({ pageKey: "q:02", box: { x: 10, y: 20, width: 100, height: 12 } });
    expect(unit.fragments[0]?.sources.map((source) => source.printedNumber)).toEqual(["1(c)(i)", "1(c)(ii)"]);
  });
});

describe("Round 2 — unresolved evidence is preserved, not compared", () => {
  it("keeps two bare labels separate and does not strip an ambiguous Roman-looking suffix", async () => {
    const { service } = await openSession();
    try {
      await seed(service, [
        pageDoc({ slot: "question", pageNumber: 1, blocks: [
          { number: "1", role: "question_allocation", value: 2 },
          { number: "1 (i)", role: "question_allocation", value: 3 },
          { number: "(a)", role: "question_allocation", value: 4 },
        ] }),
        pageDoc({ slot: "question", pageNumber: 2, blocks: [{ number: "(a)", role: "question_allocation", value: 5 }] }),
        pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1", role: "maximum", value: 2 }] }),
      ]);
      const { pairing, units } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
      expect(pairing).toMatchObject({ status: "unknown", coverage: "complete", sharedQuestionIds: ["1"], mismatches: [], questionOnlyIds: [] });
      const unresolved = units.filter((unit) => unit.identity === "unresolved");
      expect(unresolved.map((unit) => unit.unitId)).toEqual(pairing.unresolvedUnitIds);
      expect(unresolved.map((unit) => unit.marks[0]?.printedNumber)).toEqual(["1 (i)", "(a)", "(a)"]);
      expect(unresolved.map((unit) => unit.marks[0]?.value)).toEqual([3, 4, 5]);
    } finally { await service.close(SUBJECT, SESSION); }
  });

  it("retains the source fragments but refuses a union across a shared figure", async () => {
    const { service } = await openSession();
    try {
      const q = pageDoc({ slot: "question", pageNumber: 1, blocks: [
        { number: "1(c)(i)", y: 20 }, { number: "1(c)(ii)", y: 80 },
      ] });
      q.figures.push({ figureId: "shared", box: { unit: "pdf-points", x: 10, y: 40, width: 100, height: 20 }, caption: null, shared: true });
      await seed(service, [q]);
      const { units } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
      expect(units[0]?.fragments).toHaveLength(1);
      expect(units[0]?.fragments[0]?.box).toBeNull();
      expect(units[0]?.fragments[0]?.sources.map(({ box }) => box.y)).toEqual([20, 80]);
    } finally { await service.close(SUBJECT, SESSION); }
  });

  it("does not deduplicate equal scheme criteria or choose between conflicting maxima", async () => {
    const { service } = await openSession();
    try {
      await seed(service, [
        pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2, criteria: [1, 1] }] }),
        pageDoc({ slot: "scheme", pageNumber: 2, blocks: [{ number: "1(a)", role: "maximum", value: 3 }] }),
        pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      ]);
      const { units, pairing } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
      expect(pairing).toMatchObject({ status: "unknown", mismatches: [] });
      const scheme = units.find((unit) => unit.slot === "scheme");
      expect(scheme?.marks.map((mark) => mark.value)).toEqual([2, 1, 1, 3]);
      expect(scheme?.drift.map((flag) => flag.kind)).toContain("mark_scope_conflict");
    } finally { await service.close(SUBJECT, SESSION); }
  });
});

describe("R4 — printed total evidence is preserved in the product", () => {
  it("reads a committed standalone scheme total and compares it", async () => {
    const { service } = await openSession();
    // A standalone total: a block with NO question number carrying the paper's maximum.
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 12 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 12 }] }),
      pageDoc({
        slot: "scheme",
        pageNumber: 2,
        sectionTag: "Bahagian A",
        blocks: [{ number: "", role: "maximum", value: 12 }],
      }),
    ]);

    await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    const harness = await service.harnessForTest(SUBJECT, SESSION);
    const manifest = await harness.snapshot(AnalysisManifestDoc, BACKGROUND_CONTEXT);

    // The standalone total was READ (it used to be dropped before the empty-number guard).
    expect(manifest?.printedTotals).toEqual([
      { slot: "scheme", value: 12, pageKey: "s:02", observationId: "obs:2:0:own", label: "12", sectionTag: "Bahagian A" },
    ]);
    expect(manifest?.totalsDetected).toBe(12);
    expect(manifest?.totalsKind).toBe("not_comparable");
    expect(manifest?.totalsReason).toBe("choice_rules_unknown");
  });

  it("reports not_comparable with a reason when there is no printed total", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
    ]);
    await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    const harness = await service.harnessForTest(SUBJECT, SESSION);
    const manifest = await harness.snapshot(AnalysisManifestDoc, BACKGROUND_CONTEXT);
    expect(manifest?.totalsKind).toBe("not_comparable");
    expect(manifest?.totalsReason).toBe("no_printed_total");
  });
});

describe("R5 — progress and finalisation are owned by an exact run", () => {
  it("a new run with no committed evidence does not inherit the previous run's verdict", async () => {
    const { service } = await openSession();
    const events: { runId: string; seq: number; pairing: string }[] = [];
    service.setProgressSink((progress) => {
      events.push({ runId: progress.runId, seq: progress.seq, pairing: progress.pairing });
    });

    // Run A: a genuine disagreement.
    await seed(service, [
      pageDoc({ runId: "run-A", slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ runId: "run-A", slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 5 }] }),
    ], { runId: "run-A" });
    const a = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    expect(a.pairing.status).toBe("suspicious");
    await service.publishProgressForTest(SUBJECT, SESSION);

    // Run B becomes current with NO committed pages at all. This is the real sequence: A is
    // published while it is current, THEN B supersedes it — which is what makes the inheritance
    // bug possible, and the test meaningless if the order is reversed.
    await seed(service, [], { runId: "run-B", runPageKeys: ["q:01", "s:01"] });
    await service.publishProgressForTest(SUBJECT, SESSION);

    const bEvent = events.find((event) => event.runId === "run-B");
    expect(bEvent).toBeDefined();
    // Run A's verdict must not appear in run B's first event.
    expect(bEvent!.pairing).toBe("unknown");
  });

  it("drops a superseded run's late progress event", async () => {
    const { service } = await openSession();
    const seen: string[] = [];
    service.setProgressSink((progress) => {
      seen.push(progress.runId);
    });
    await seed(service, [
      pageDoc({ runId: "run-B", slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ runId: "run-B", slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
    ], { runId: "run-B" });

    await service.publishProgressForTest(SUBJECT, SESSION);
    expect(seen).toEqual(["run-B"]);

    // A late event for an OLDER run must not become the display.
    await service.publishProgressForTest(SUBJECT, SESSION, "run-A");
    expect(seen).toEqual(["run-B"]);
  });
});
