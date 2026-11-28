/**
 * Digital recovery across a REAL reopen (review round 3, blocker 4).
 *
 * The review's objection to the round-2 recovery test: both `start()` calls used the **same open
 * Harness**, so it proved the runner's skip rule but not a reopen. And the crash drivers are
 * vision-only, so "a committed digital page is never charged again" had no reopen evidence.
 *
 * This suite therefore:
 *
 * 1. runs a multi-page DIGITAL run with a structure caller that counts its calls;
 * 2. stops it with pages committed and pages still unfinished;
 * 3. **closes** the session, releasing SQLite storage;
 * 4. reopens through the read path and resumes the run;
 * 5. asserts that ONLY the unfinished pages were sent — by counting structure calls, which is
 *    the cost unit for a digital page (extraction itself is free).
 *
 * 0 paid calls: every structure reply is a local fixture, and PDF extraction is injected.
 */

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import { buildNativePage } from "./native-page.js";
import { nativeExtractionConfigFrom } from "./native-extract.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import type { PageCallResult, PageModelCaller } from "./page-model-caller.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);
const RULES = nativeExtractionConfigFrom(ANALYSIS_CONFIG);

/** A digital scheme page with one sub-part: enough for a valid structure reply. */
function nativePage(pageNumber: number) {
  return buildNativePage({
    pageNumber,
    widthPt: 595.32,
    heightPt: 953.92,
    items: [
      { index: 0, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
      { index: 1, text: `Answer for page ${pageNumber}.`, bold: false, x: 100, baselineY: 760, width: 150, height: 12 },
      { index: 2, text: "2", bold: false, x: 500, baselineY: 760, width: 6, height: 12 },
    ],
    rules: [],
    pictures: [],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });
}

/** The reply for a page: its two body items and its printed total. */
function replyFor(pageNumber: number): PageCallResult {
  void pageNumber;
  return {
    text: JSON.stringify({
      sectionItemIds: [],
      blocks: [{ bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: ["i:2"] }],
      unassignedItemIds: [],
      confidence: 0.9,
    }),
    stopReason: "stop",
    errorMessage: null,
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
    latencyMs: 1,
    status: 200,
    retryAfterMs: null,
    timedOut: false,
  };
}

/**
 * A structure caller that answers every page and can be made to BLOCK, so a run can be stopped
 * with work genuinely outstanding.
 */
function countingCaller(): PageModelCaller & {
  readonly textCalls: string[];
  /** When set, every call waits for this promise before answering. */
  gate: Promise<void> | null;
} {
  const textCalls: string[] = [];
  const caller = {
    textCalls,
    gate: null as Promise<void> | null,
    async call() {
      throw new Error("a digital page must never make a vision call");
    },
    async callText(input: { readonly items?: unknown }) {
      void input;
      textCalls.push(`call-${textCalls.length + 1}`);
      if (caller.gate) await caller.gate;
      return replyFor(0);
    },
  };
  return caller as unknown as PageModelCaller & {
    readonly textCalls: string[];
    gate: Promise<void> | null;
  };
}

function deps(caller: PageModelCaller): PartialPageTaskDeps {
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
      nativeMarkLabelMaxChars: 24,
    },
    producers: { vision: true, digital: true },
    // Every page is measured as digital; no bitmap is ever requested.
    inspectPage: async ({ slot, pageNumber }) => ({
      pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
      textRuns: 95,
      widthPt: 595.32,
      heightPt: 953.92,
      rotation: 0,
    }),
    extractNative: async ({ pageNumber }) => nativePage(pageNumber),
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
    caller,
    resolveSectionTag: async () => "A",
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  };
}

async function setup() {
  const root = await trackTempDir("spm-3bii-dig-reopen-");
  const paths = appPaths(root);
  await mkdir(join(paths.subjectsDir, SUBJECT, "sessions", SESSION), { recursive: true });
  const caller = countingCaller();
  const taskDeps = deps(caller);
  const service = new SessionAnalysisService(paths);
  return {
    root,
    paths,
    service,
    caller,
    taskDeps,
    async openForWork() {
      await service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: taskDeps,
        resolveTarget: taskDeps.resolveTarget,
        resolveApiKey: async () => null,
      });
    },
    async close() {
      await service.close(SUBJECT, SESSION).catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    },
  };
}

const START = {
  subjectId: SUBJECT,
  sessionId: SESSION,
  runId: "run-digital-reopen",
  questionPages: [] as number[],
  schemePages: [1, 2, 3, 4, 5],
  questionSha256: "q",
  schemeSha256: "s",
  pageRanges: { question: null, scheme: null },
};

describe("a digital run resumes across a real reopen without re-charging committed pages", () => {
  it("only the unfinished pages are sent, after close and reopen", async () => {
    const f = await setup();
    try {
      await f.openForWork();

      // Block the structure call after the FIRST page, so the run stops with work outstanding.
      let release!: () => void;
      f.caller.gate = new Promise<void>((resolve) => {
        release = resolve;
      });

      const started = f.service.start(START);
      // Wait until one call is in flight — deterministic: the caller records before it blocks.
      for (let i = 0; i < 2_000 && f.caller.textCalls.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      expect(f.caller.textCalls.length).toBe(1);

      // Stop, let the in-flight call finish, and wait for the run to settle.
      f.service.stop(SUBJECT, SESSION);
      f.caller.gate = null;
      release();
      const first = await started;
      // Stopped is the correct outcome: the run was interrupted deliberately.
      expect(first.status === "stopped" || first.status === "complete").toBe(true);

      const callsBeforeClose = f.caller.textCalls.length;
      // At least one page is committed and at least one is not: otherwise this test proves
      // nothing about skipping.
      const committedBefore = await f.service.readPageStates(
        SUBJECT,
        SESSION,
        ["s:01", "s:02", "s:03", "s:04", "s:05"],
      );
      const doneBefore = committedBefore.filter((entry) => entry.status === "committed").length;
      expect(doneBefore).toBeGreaterThan(0);
      expect(doneBefore).toBeLessThan(5);

      // REALLY close: releases SQLite and drops the host registration.
      await f.service.close(SUBJECT, SESSION);
      expect(f.service.isOpen(SUBJECT, SESSION)).toBe(false);

      // Reopen through the READ path, exactly as `analysis:state` does.
      await f.service.ensureOpenForRead(SUBJECT, SESSION);
      const state = await f.service.state(SUBJECT, SESSION);
      expect(state.runId).toBe(START.runId);
      expect(state.pagesDone).toBe(doneBefore);

      // Resume the SAME run through the product path.
      await f.openForWork();
      const second = await f.service.start(START);
      expect(second.status).toBe("complete");

      // The cost claim, in calls: after the reopen the run made exactly enough calls for the
      // pages that were still outstanding — no committed page was charged again.
      const newCalls = f.caller.textCalls.length - callsBeforeClose;
      expect(newCalls).toBe(5 - doneBefore);

      // And every page is committed at the end.
      const after = await f.service.readPageStates(
        SUBJECT,
        SESSION,
        ["s:01", "s:02", "s:03", "s:04", "s:05"],
      );
      expect(after.every((entry) => entry.status === "committed")).toBe(true);
    } finally {
      await f.close();
    }
  }, 120_000);
});
