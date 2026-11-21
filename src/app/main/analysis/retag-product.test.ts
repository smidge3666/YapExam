/**
 * The product read path re-tags, and a committed digital page is never re-charged
 * (review finding 4).
 *
 * Two claims, both about the **product** rather than a helper:
 *
 * 1. `readPage()` — the method `analysis:page` calls — re-derives a committed page's section
 *    tag against the session's current schema, with no PDF read, no model call and no rewrite
 *    of committed evidence. Before this, `retagPage` was tested but never invoked, so a schema
 *    edit had no effect on the page the overlay shows.
 * 2. A committed digital page is **not** re-analysed after a close and reopen. Extraction is
 *    free, but a second *structure call* would cost money, so the runner must skip it exactly
 *    as it skips a committed vision page.
 */

import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, type PageDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { parseSchema } from "./schema-parser.js";
import { buildNativePage } from "./native-page.js";
import { nativeExtractionConfigFrom } from "./native-extract.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { registerAnalysisIpc } from "./analysis-ipc.js";
import { loadSchemaResult } from "./schema-parser.js";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { AnalysisRunner } from "./analysis-runner.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "./analysis-host.js";
import { __resetInvocationCachesForTest, type PageTaskDeps } from "./page-task.js";

const SUBJECT = "c".repeat(32);
const SESSION = "d".repeat(32);
const RULES = nativeExtractionConfigFrom(ANALYSIS_CONFIG);

/** A committed digital page whose heading the test's schema can recognise. */
function pageDoc(overrides: Partial<PageDoc> = {}): PageDoc {
  const page = buildNativePage({
    pageNumber: 2,
    widthPt: 595.32,
    heightPt: 953.92,
    items: [
      { index: 0, text: "BAHAGIAN A", bold: true, x: 258, baselineY: 840, width: 78, height: 12 },
      { index: 1, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
      { index: 2, text: "dua", bold: true, x: 226, baselineY: 760, width: 19, height: 12 },
    ],
    rules: [],
    pictures: [],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });
  const doc = {
    pageKey: "s:02",
    runId: "run-1",
    slot: "scheme",
    pageNumber: 2,
    producer: "digital",
    status: "committed",
    approachEvidence: { textRuns: 95 },
    pageHeightPt: page.heightPt,
    nativeEvidence: { ...page.evidence },
    transcript: "<b>BAHAGIAN A</b>\n(a)\n<b>dua</b>",
    sectionHeading: "BAHAGIAN A",
    // Committed against a schema that did not know this heading.
    sectionTag: "unspecified",
    blocks: [
      {
        number: "(a)",
        box: { unit: "pdf-points", x: 79, y: 181.92, width: 166, height: 12 },
        text: "dua",
        children: [],
        observations: [{ observationId: "obs:i:2", role: "criterion", label: "2", value: 2 }],
        stimulusRefs: [],
        figureRefs: [],
      },
    ],
    figures: [],
    confidence: 1,
    prompt: { promptHash: "b".repeat(64), promptSource: "bundled" },
    modelId: "fixture",
    providerId: "fixture",
    renderSettings: { longEdgePx: 0, pixelWidth: 0, pixelHeight: 0, mimeType: "image/png", encodedBytes: 0 },
    requestSettings: { thinking: "off", maxOutputTokens: null, temperature: null },
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
    latencyMs: 1,
    attempts: 1,
    flags: [],
    error: null,
    committedAt: 1_000,
    ...overrides,
  };
  // The store representation is `JsonObject`; the literal above carries the shared readonly
  // shapes, which are JSON-identical. One cast at the fixture boundary keeps the rest typed.
  return doc as unknown as PageDoc;
}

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
      throw new Error("no model in a read-path test");
    },
    resolveSectionTag: async () => "unspecified",
    logEvent: () => {},
  };
}

async function openSession() {
  const root = await mkdtemp(join(tmpdir(), "spm-3bii-read-"));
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
  // The session's own paths go back to the caller: a test that registers the production
  // handler set must give it the SAME paths the service was opened with, or the loader it
  // installs reads a different directory and the test proves nothing.
  return { service, root, paths };
}

/**
 * Commit a page document at the run-scoped address the reader looks up first.
 *
 * The manifest is written too: `readPage` resolves "the current run" from it, so a page
 * without one is a page the app does not yet consider current — which is exactly what the
 * reader reports as `null`, and not what this suite is testing.
 */
async function commitPage(service: SessionAnalysisService, page: PageDoc): Promise<void> {
  const harness = await service.harnessForTest(SUBJECT, SESSION);
  await harness.commit(async (tx) => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    manifest.runId = page.runId;
    manifest.status = "complete";
    manifest.questionSha256 = null;
    manifest.schemeSha256 = null;
    const doc = await tx.doc(PageAnalysisDoc, pageDocKey(page.runId, page.pageKey), page.pageKey);
    Object.assign(doc, page);
  }, BACKGROUND_CONTEXT);
}

const SCHEMA = parseSchema(`---
id: read-path
name: Read path
sections:
  - id: bahagian-a
    heading_pattern: ["BAHAGIAN A", "Section A"]
---
`);

describe("readPage re-derives the section tag locally (owner §15b.7)", () => {
  it("applies the session's current schema to a page committed against an older one", async () => {
    const { service } = await openSession();
    await commitPage(service, pageDoc());
    if (!SCHEMA.ok) throw new Error("fixture schema did not parse");
    service.setSchemaLoader(async () => SCHEMA.schema);

    const page = await service.readPage(SUBJECT, SESSION, "s:02");
    expect(page).not.toBeNull();
    // The stored tag was `unspecified`; the read path re-derived it from the page's own
    // recorded heading, with no model call and no re-read of the PDF.
    expect(page!.sectionTag).toBe("bahagian-a");
    expect(page!.sectionHeading).toBe("BAHAGIAN A");
  });

  it("leaves every observation and box exactly as committed", async () => {
    const { service } = await openSession();
    const committed = pageDoc();
    await commitPage(service, committed);
    if (!SCHEMA.ok) throw new Error("fixture schema did not parse");
    service.setSchemaLoader(async () => SCHEMA.schema);

    const page = await service.readPage(SUBJECT, SESSION, "s:02");
    expect(page!.blocks).toEqual(committed.blocks as never);
    expect(page!.figures).toEqual(committed.figures as never);
    expect(page!.transcript).toBe(committed.transcript);
    expect(page!.prompt).toEqual(committed.prompt);
    expect(page!.committedAt).toBe(committed.committedAt);
    expect(page!.attempts).toBe(committed.attempts);
  });

  it("does not alter the committed document: evidence stays as it was written", async () => {
    const { service } = await openSession();
    await commitPage(service, pageDoc());
    if (!SCHEMA.ok) throw new Error("fixture schema did not parse");
    service.setSchemaLoader(async () => SCHEMA.schema);

    await service.readPage(SUBJECT, SESSION, "s:02");

    const harness = await service.harnessForTest(SUBJECT, SESSION);
    const { BACKGROUND_CONTEXT } = await import("@earendil-works/chord/context");
    const stored = await harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:02"), BACKGROUND_CONTEXT);
    // A read re-derives; it never rewrites. The page is immutable evidence.
    expect(stored?.sectionTag).toBe("unspecified");
  });

  it("without a schema the stored tag is returned unchanged", async () => {
    const { service } = await openSession();
    await commitPage(service, pageDoc());

    const page = await service.readPage(SUBJECT, SESSION, "s:02");
    expect(page!.sectionTag).toBe("unspecified");
  });

  it("a schema that cannot be read does not hide a page that was already committed", async () => {
    const { service } = await openSession();
    await commitPage(service, pageDoc());
    service.setSchemaLoader(async () => {
      throw new Error("invalid YAML");
    });

    const page = await service.readPage(SUBJECT, SESSION, "s:02");
    expect(page).not.toBeNull();
    expect(page!.sectionTag).toBe("unspecified");
  });

  it("a page whose heading the new schema does not know becomes unspecified, not guessed", async () => {
    const { service } = await openSession();
    await commitPage(service, pageDoc({ id: undefined } as never));
    await commitPage(service, pageDoc());
    const other = parseSchema(`---
id: other
name: Other
sections:
  - id: part-one
    heading_pattern: ["Part I"]
---
`);
    if (!other.ok) throw new Error("fixture schema did not parse");
    service.setSchemaLoader(async () => other.schema);

    const page = await service.readPage(SUBJECT, SESSION, "s:02");
    expect(page!.sectionTag).toBe("unspecified");
  });
});

describe("a committed digital page is never re-analysed, so its structure call is never repeated", () => {
  /**
   * The claim the review asked to see proven: a digital page's extraction is free, but a
   * second **structure call** costs money. So "committed → skipped" has to hold for a digital
   * page, at the address the runner checks, through the real runner and real Durable storage.
   */
  it("re-running the same run makes zero further structure calls for a committed digital page", async () => {
    const root = await mkdtemp(join(tmpdir(), "spm-3bii-recover-"));
    const storagePath = join(root, "session.sqlite");

    __resetInvocationCachesForTest();
    __clearPageTaskDepsForTest();

    const registry = AnalysisRunner.registry();
    const harness = await Harness.open(
      await openNodeSqliteStorage(storagePath),
      { models: () => ({}) as never, registry },
      BACKGROUND_CONTEXT,
    );
    const conversation = await harness.root(BACKGROUND_CONTEXT);

    // A digital page read from a synthetic file model: two items and a printed mark.
    const nativePage = buildNativePage({
      pageNumber: 1,
      widthPt: 595.32,
      heightPt: 953.92,
      items: [
        { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
        { index: 1, text: "Nyatakan jenis sel.", bold: false, x: 133, baselineY: 760, width: 120, height: 12 },
        { index: 2, text: "2", bold: false, x: 500, baselineY: 760, width: 6, height: 12 },
      ],
      rules: [],
      pictures: [],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    const structureReply = JSON.stringify({
      sectionItemIds: [],
      blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: ["i:2"], totalItemIds: [] }],
      unassignedItemIds: [],
      confidence: 0.9,
    });

    const calls = { structure: 0 };
    const deps: PageTaskDeps = {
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
      producers: { vision: true, digital: true },
      inspectPage: async ({ slot, pageNumber }) => ({
        pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
        textRuns: 95,
        widthPt: 595.32,
        heightPt: 953.92,
        rotation: 0,
      }),
      requestBitmap: async (request) => ({
        pageKey: request.pageKey,
        bytes: new Uint8Array([1]),
        mimeType: "image/png",
        pixelWidth: 1,
        pixelHeight: 1,
        longEdgePx: request.longEdgePx,
        textRuns: 95,
      }),
      releaseBitmap: async () => {},
      extractNative: async () => nativePage,
      loadPrompt: async () => ({ role: "vision", text: "x", promptHash: "e".repeat(64), source: "bundled", path: "/x" }),
      loadStructurePrompt: async () => ({
        role: "structure",
        text: "x",
        promptHash: "f".repeat(64),
        source: "bundled",
        path: "/x",
      }),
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
      caller: {
        async call() {
          throw new Error("a digital page must not make a vision call");
        },
        async callText() {
          calls.structure += 1;
          return {
            text: structureReply,
            stopReason: "stop",
            errorMessage: null,
            usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
            latencyMs: 1,
            status: 200,
            retryAfterMs: null,
            timedOut: false,
          };
        },
      },
      resolveSectionTag: async () => "A",
      logEvent: () => {},
      sleep: async () => {},
      now: () => 1_700_000_000_000,
    };
    registerPageTaskDeps(String(conversation.id), deps);

    const runInput = {
      subjectId: "e".repeat(32),
      sessionId: "f".repeat(32),
      conversationId: conversation.id,
      runId: "run-digital",
      questionPages: [],
      schemePages: [1],
      fingerprint: { questionSha256: "q", schemeSha256: "s", pageRanges: { question: null, scheme: null } },
      context: BACKGROUND_CONTEXT,
    };

    try {
      const first = await new AnalysisRunner({ harness }).start(runInput, deps);
      expect(first.status).toBe("complete");
      // One page, one structure call.
      expect(calls.structure).toBe(1);

      // A SECOND start on the same run — what a reopen-and-resume does. The page is
      // committed at this run's address, so the runner must skip it.
      const second = await new AnalysisRunner({ harness }).start(runInput, deps);
      expect(second.status).toBe("complete");
      expect(second.pagesDone).toBe(1);
      // The page was not re-charged: the structure call count did not move.
      expect(calls.structure).toBe(1);

      // And with a NEW run id, the page IS analysed again, because a new run is new work.
      const third = await new AnalysisRunner({ harness }).start({ ...runInput, runId: "run-digital-2" }, deps);
      expect(third.status).toBe("complete");
      expect(calls.structure).toBe(2);
    } finally {
      await harness.close(BACKGROUND_CONTEXT);
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// The registration the PRODUCT makes, not the seam a test can call.
// ---------------------------------------------------------------------------

/**
 * Review round 2 found `setSchemaLoader` called **only in tests**: every seam-level test above
 * passed while the shipped app returned stale tags, because nothing registered the loader at
 * startup. This suite therefore goes through `registerAnalysisIpc` — the same function
 * `ipc-handlers.ts` calls — and asks the registered handlers to read a page.
 */
describe("registerAnalysisIpc wires the schema loader the product uses", () => {
  it("a schema edit changes what an existing page read returns, with no model call", async () => {
    const { service, paths } = await openSession();
    await commitPage(service, pageDoc());

    // The schema the product's loader will find. `loadSchema` reads
    // `<userData>/schemas/<id>.md`, so it is written exactly there, under the SAME userData
    // the opened session uses — a second temp root would make this test prove nothing.
    const schemaText = `---
id: read-path
name: Read path
sections:
  - id: bahagian-a
    heading_pattern: ["BAHAGIAN A", "Section A"]
---
`;
    await mkdir(paths.userSchemasDir, { recursive: true });
    await writeFile(join(paths.userSchemasDir, "read-path.md"), schemaText, "utf8");
    // The file is what the loader reads, so a failure to find it must fail the test loudly
    // rather than looking like "the tag did not change".
    const loaded = await loadSchemaResult(paths, join(paths.userData, "resources"), "read-path");
    expect(loaded.ok, loaded.ok ? "" : loaded.message).toBe(true);

    // Before registration, the read returns exactly what was committed.
    const before = await service.readPage(SUBJECT, SESSION, "s:02");
    expect(before!.sectionTag).toBe("unspecified");

    // Register the PRODUCT's handler set — the same call `ipc-handlers.ts` makes. This is the
    // step review round 2 found missing: every seam test passed while the app installed no
    // loader, so a schema edit changed nothing on screen.
    const handlers = new Map<string, (request: unknown) => Promise<unknown>>();
    registerAnalysisIpc(((channel: string, fn: (request: unknown) => Promise<unknown>) => {
      handlers.set(channel, fn);
    }) as never, {
      paths,
      resourcesDir: join(paths.userData, "resources"),
      clerk: { notify: () => {} },
      hasProvider: () => false,
      resolveVisionTarget: async () => {
        throw new Error("reading a committed page needs no model");
      },
      resolveVisionModelId: () => null,
      resolveApiKey: async () => null,
      activeSchemaId: async () => "read-path",
      sessionService: service,
    });
    // Registration really happened (a table was built), so the assertion below cannot pass
    // because nothing ran.
    expect(handlers.size).toBeGreaterThan(0);

    // The same read, after registration: the stored tag re-derives from the page's own
    // recorded heading. No model call, no storage rewrite.
    const page = await service.readPage(SUBJECT, SESSION, "s:02");
    expect(page!.sectionTag).toBe("bahagian-a");
    // And nothing else about the page changed: an observation is never rewritten.
    expect(page!.blocks[0]!.observations).toEqual([
      { observationId: "obs:i:2", role: "criterion", label: "2", value: 2 },
    ]);
    expect(page!.transcript).toBe(before!.transcript);
    expect(page!.blocks[0]!.box).toEqual(before!.blocks[0]!.box);
  }, 60_000);
});
