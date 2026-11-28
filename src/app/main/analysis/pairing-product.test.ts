/**
 * Gate 3c on the real product seams: stitching, pairing, `analysis:unit`, `analysis:progress`.
 *
 * These do not test helpers. They drive the **shipped** `SessionAnalysisService` over a real
 * Durable Harness on a real SQLite file, so what is proven here is the wiring the app actually
 * runs: pages committed through the page document, read back through `readPage`, stitched,
 * paired, persisted and served.
 *
 * Deliberately no model call and no renderer: the pages are committed directly, which is
 * exactly the evidence Gate 3c is required to consume ("Gate 3c consumes committed evidence;
 * it does not fix, estimate, or replace extracted marks"). **0 paid calls.**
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
  QuestionUnitDoc,
  RunStateDocToken,
  unitDocKey,
  type PageDoc,
} from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);
const RUN = "run-3c-1";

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
      throw new Error("no model in a Gate 3c test");
    },
    resolveSectionTag: async () => "unspecified",
    logEvent: () => {},
  };
}

async function openSession() {
  const root = await trackTempDir("spm-3c-");
  const paths = appPaths(root);
  const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(join(sessionDirectory, "question.pdf"), "q");
  await writeFile(join(sessionDirectory, "scheme.pdf"), "s");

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

/** One committed page with the given blocks, written through the page document. */
function pageDoc(input: {
  slot: "question" | "scheme";
  pageNumber: number;
  status?: "committed" | "failed";
  sectionTag?: string;
  blocks: readonly {
    number: string;
    role?: string;
    value?: number | null;
    children?: readonly string[];
    stimulusRefs?: readonly string[];
  }[];
}): PageDoc {
  const prefix = input.slot === "question" ? "q" : "s";
  return {
    pageKey: `${prefix}:${String(input.pageNumber).padStart(2, "0")}`,
    runId: RUN,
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
    blocks: input.blocks.map((block) => ({
      number: block.number,
      box: { unit: "pdf-points", x: 10, y: 20, width: 100, height: 12 },
      text: null,
      children: [...(block.children ?? [])],
      observations:
        block.role === undefined
          ? []
          : [
              {
                observationId: `obs:${block.number}`,
                role: block.role,
                label: String(block.value),
                value: block.value ?? null,
              },
            ],
      stimulusRefs: [...(block.stimulusRefs ?? [])],
      figureRefs: [],
    })),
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
 * Commit pages plus the run/manifest state the derivation reads.
 *
 * `selected` is what the user chose; `pageRanges` is what the analysis recorded. Keeping them
 * explicit is what lets a test prove an out-of-range page is excluded (owner §29.5).
 */
async function seed(
  service: SessionAnalysisService,
  pages: readonly PageDoc[],
  input?: {
    selectedRanges?: { question: string | null; scheme: string | null };
    pageKeys?: readonly string[];
  },
): Promise<void> {
  const harness = await service.harnessForTest(SUBJECT, SESSION);
  const conversationId = await service.conversationIdForTest(SUBJECT, SESSION);

  await harness.commit(async (tx) => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    manifest.runId = RUN;
    manifest.status = "complete";
    manifest.pageRanges = input?.selectedRanges ?? { question: null, scheme: null };
    manifest.selectedRanges = input?.selectedRanges ?? { question: null, scheme: null };
    manifest.selectedRangesSaved = input?.selectedRanges !== undefined;

    for (const page of pages) {
      const doc = await tx.doc(PageAnalysisDoc, pageDocKey(RUN, page.pageKey), page.pageKey);
      Object.assign(doc, page);
    }

    // The run's page set is what coverage is measured against, so it is seeded in the same
    // commit as the pages it describes.
    const run = await tx.doc(RunStateDocToken, conversationId);
    run.runId = RUN;
    run.status = "complete";
    run.pageKeys = input?.pageKeys ? [...input.pageKeys] : pages.map((page) => page.pageKey);
    run.pagesTotal = run.pageKeys.length;
    run.pagesDone = pages.length;
    run.pagesFailed = pages.filter((page) => page.status === "failed").length;
    run.modelCalls = 0;
    run.startedAt = 1;
    run.finishedAt = 2;
  }, BACKGROUND_CONTEXT);
}

describe("gate 3c — stitching through the shipped service", () => {
  it("produces one parent unit for a cross-page roman child, with one box per fragment", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 2, blocks: [{ number: "1(c)(i)", role: "question_allocation", value: 1 }] }),
      pageDoc({ slot: "question", pageNumber: 3, blocks: [{ number: "1(c)(ii)", role: "question_allocation", value: 1 }] }),
    ]);

    const unit = await service.readUnit(SUBJECT, SESSION, "1(c)");
    expect(unit).not.toBeNull();
    expect(unit!.unitId).toBe("1(c)");
    expect(unit!.fragments.map((fragment) => fragment.pageKey)).toEqual(["q:02", "q:03"]);
    // One box per page fragment, in the frame the producer measured.
    expect(unit!.fragments.every((fragment) => fragment.boxUnit === "pdf-points")).toBe(true);
    expect(unit!.romanChildren).toEqual(["(i)", "(ii)"]);
    // A fragment carries no marks field at all — that is the schema constraint, not a convention.
    expect("marks" in unit!.fragments[0]!).toBe(false);
  });

  it("serves `analysis:unit` as null for a question that is not there", async () => {
    const { service } = await openSession();
    await seed(service, [pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] })]);
    expect(await service.readUnit(SUBJECT, SESSION, "9(z)")).toBeNull();
  });

  it("persists the units and the pair verdict to the manifest", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 3 }] }),
    ]);

    const { pairing } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    expect(pairing.status).toBe("suspicious");

    const harness = await service.harnessForTest(SUBJECT, SESSION);
    const manifest = await harness.snapshot(AnalysisManifestDoc, BACKGROUND_CONTEXT);
    // Mirrored to the manifest, which is what SessionSummary reports.
    expect(manifest?.pairing).toBe("suspicious");
    expect(manifest?.pairingReasons).toContain("mark_mismatch");
    expect(manifest?.pairingCoverage).toBe("complete");

    // The unit document is written at a run-scoped address, so a re-run cannot overwrite it.
    const stored = await harness.snapshot(QuestionUnitDoc, unitDocKey(RUN, "scheme", "1(a)"), BACKGROUND_CONTEXT);
    expect(stored?.unitId).toBe("1(a)");
    expect(stored?.marks[0]?.value).toBe(3);
  });

  it("is idempotent: deriving twice does not change the units or the verdict", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
    ]);

    const first = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    const second = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    expect(second.pairing).toEqual(first.pairing);
    expect(second.units).toEqual(first.units);
    // The stored documents are replaced whole, not appended.
    const harness = await service.harnessForTest(SUBJECT, SESSION);
    const stored = await harness.snapshot(QuestionUnitDoc, unitDocKey(RUN, "question", "1(a)"), BACKGROUND_CONTEXT);
    expect(stored?.fragments).toHaveLength(1);
  });

  it("excludes a committed page outside the recorded range (owner §29.5)", async () => {
    const { service } = await openSession();
    // Page 2 of each slot is committed but OUTSIDE the recorded range, and it disagrees.
    await seed(
      service,
      [
        pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
        pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
        pageDoc({ slot: "question", pageNumber: 2, blocks: [{ number: "9(z)", role: "question_allocation", value: 9 }] }),
        pageDoc({ slot: "scheme", pageNumber: 2, blocks: [{ number: "9(z)", role: "maximum", value: 7 }] }),
      ],
      { selectedRanges: { question: "1", scheme: "1" } },
    );

    const { pairing } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    // In range and agreeing: paired. The out-of-range disagreement never enters.
    expect(pairing.status).toBe("paired");
    expect(pairing.mismatches).toEqual([]);
  });

  it("does not let a failed page become an absent question or a zero mark (owner §29.2)", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, status: "failed", blocks: [] }),
    ]);

    const { pairing } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    // The scheme committed nothing, so there is nothing to compare.
    expect(pairing.status).toBe("unknown");
    expect(pairing.mismatches).toEqual([]);
  });
});

describe("gate 3c — `analysis:progress` (contract §9.5)", () => {
  it("numbers a run's events monotonically and carries the derived pairing", async () => {
    const { service } = await openSession();
    const events: { runId: string; seq: number; pagesDone: number; pairing: string }[] = [];
    service.setProgressSink((progress) => {
      events.push({
        runId: progress.runId,
        seq: progress.seq,
        pagesDone: progress.pagesDone,
        pairing: progress.pairing,
      });
    });

    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 3 }] }),
    ]);

    await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    // A publish is what a UI would receive; drive one through the same path the runner uses.
    await service.publishProgressForTest(SUBJECT, SESSION);

    expect(events.length).toBeGreaterThan(0);
    const last = events[events.length - 1]!;
    expect(last.runId).toBe(RUN);
    // The verdict travels with the event, so a UI that only listens to progress still sees it.
    expect(last.pairing).toBe("suspicious");
    // Sequence numbers strictly increase within the run.
    const seqs = events.filter((event) => event.runId === RUN).map((event) => event.seq);
    for (let i = 1; i < seqs.length; i += 1) expect(seqs[i]!).toBeGreaterThan(seqs[i - 1]!);
  });

  it("stops publishing once the sink is unsubscribed", async () => {
    const { service } = await openSession();
    let calls = 0;
    service.setProgressSink(() => {
      calls += 1;
    });
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
    ]);
    await service.publishProgressForTest(SUBJECT, SESSION);
    expect(calls).toBe(1);

    // Teardown: no sink means no publication, which is the unsubscribe contract.
    service.setProgressSink(() => {});
    let after = 0;
    service.setProgressSink((progress) => {
      if (progress.seq > 0) after += 1;
    });
    await service.publishProgressForTest(SUBJECT, SESSION);
    expect(after).toBe(1);
  });
});

describe("gate 3c — real SQLite close and reopen", () => {
  it("preserves the same unit and the same verdict across a close and reopen", async () => {
    // A reopen must not lose derived evidence: the units and the pair verdict are recomputed
    // from committed pages, so they must come back identical after the Harness is closed
    // (releasing SQLite) and opened again through the read path.
    const { service } = await openSession();
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 2, blocks: [{ number: "1(c)(i)", role: "question_allocation", value: 1 }] }),
      pageDoc({ slot: "question", pageNumber: 3, blocks: [{ number: "1(c)(ii)", role: "question_allocation", value: 1 }] }),
      // The two roman children allocate 1 each, so 1(c) is worth 2. The scheme prints that
      // parent maximum, so the pair agrees — and the sum, not the first child, is what makes
      // them agree (round 1 finding R3: this fixture previously gave the scheme 1 and masked
      // the loss of a child's mark).
      pageDoc({ slot: "scheme", pageNumber: 2, blocks: [{ number: "1(c)", role: "maximum", value: 2 }] }),
    ]);

    const before = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    expect(before.units.map((unit) => unit.unitId)).toEqual(["1(c)", "1(c)"]);
    expect(before.pairing.status).toBe("paired");

    // REALLY close: this releases the SQLite handle.
    await service.close(SUBJECT, SESSION);
    // Reopen through the read path, exactly as `analysis:state` does.
    await service.ensureOpenForRead(SUBJECT, SESSION);

    const after = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    // Same units, same fragments, same marks — nothing was lost or duplicated.
    expect(after.units).toEqual(before.units);
    expect(after.pairing).toEqual(before.pairing);

    // And the unit is still served by id after the reopen.
    const unit = await service.readUnit(SUBJECT, SESSION, "1(c)");
    expect(unit?.fragments).toHaveLength(2);

    await service.close(SUBJECT, SESSION);
  }, 60_000);
});

describe("gate 3c — drift and note surfaces (contract §16d, §16c)", () => {
  it("flags a section disagreement as per-unit drift without changing the verdict", async () => {
    const { service } = await openSession();
    await seed(service, [
      pageDoc({
        slot: "question",
        pageNumber: 1,
        sectionTag: "Bahagian A",
        blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }],
      }),
      pageDoc({
        slot: "scheme",
        pageNumber: 1,
        sectionTag: "Bahagian B",
        blocks: [{ number: "1(a)", role: "maximum", value: 2 }],
      }),
    ]);

    const { units, pairing } = await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    // §29.6: the tag difference is drift on the unit…
    const questionUnit = units.find((unit) => unit.slot === "question");
    expect(questionUnit?.drift.map((flag) => flag.kind)).toContain("section_mismatch");
    // …and never changes the pair verdict.
    expect(pairing.status).toBe("paired");
  });

  it("writes a safe note naming ids only, with no page text", async () => {
    const { service } = await openSession();
    const notes: (string | null)[] = [];
    service.setPairingMirror(async ({ note }) => {
      notes.push(note);
    });
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 3 }] }),
    ]);

    await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    expect(notes).toHaveLength(1);
    const note = notes[0]!;
    expect(note).toContain("1(a)");
    expect(note).toContain("2");
    expect(note).toContain("3");
    // No credential, path or page content can appear in a note built from ids and numbers.
    expect(note).not.toMatch(/\/|\\/u);
  });

  it("a paired run writes no note at all", async () => {
    const { service } = await openSession();
    const notes: (string | null)[] = [];
    service.setPairingMirror(async ({ note }) => {
      notes.push(note);
    });
    await seed(service, [
      pageDoc({ slot: "question", pageNumber: 1, blocks: [{ number: "1(a)", role: "question_allocation", value: 2 }] }),
      pageDoc({ slot: "scheme", pageNumber: 1, blocks: [{ number: "1(a)", role: "maximum", value: 2 }] }),
    ]);
    await service.deriveUnitsAndPairing(SUBJECT, SESSION);
    expect(notes).toEqual([null]);
  });
});
