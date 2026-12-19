/**
 * Staleness in the PRODUCT path (contract §10.2; review finding 5).
 *
 * The review's finding was that `computeStaleness` existed only as a unit-tested helper with
 * no product caller, so `analysis:state` reported a replaced PDF's analysis as current for
 * ever. These tests commit a manifest through real Durable storage, then change the files on
 * disk and assert what the product reports.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import { SessionAnalysisService } from "./session-analysis.js";
import type { PartialPageTaskDeps } from "./session-analysis.js";
import { AnalysisManifestDoc, PageAnalysisDoc, RunStateDocToken } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { visionSchema } from "../test-support/vision-page.js";

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);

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
    },
    loadPrompt: async () => ({
      role: "vision",
      text: "x",
      promptHash: "e".repeat(64),
      source: "bundled",
      path: "/x",
    }),
    resolveTarget: async () => {
      throw new Error("no model in a staleness test");
    },
    logEvent: () => {},
  };
}

async function openSession() {
  const root = await trackTempDir("spm-3bi-stale-");
  const paths = appPaths(root);
  const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(join(sessionDirectory, "question.pdf"), "question-bytes-v1");
  await writeFile(join(sessionDirectory, "scheme.pdf"), "scheme-bytes-v1");

  const service = new SessionAnalysisService(paths);
  await service.open({
    subjectId: SUBJECT,
    sessionId: SESSION,
    deps: deps(),
    resolveTarget: deps().resolveTarget,
    resolveApiKey: async () => null,
  });
  return { root, sessionDirectory, service };
}

/** Seed a manifest describing a completed run over the CURRENT file bytes. */
async function recordManifest(service: SessionAnalysisService, sessionDirectory: string): Promise<void> {
  const harness = await service.harnessForTest(SUBJECT, SESSION);
  const hash = async (name: string): Promise<string> =>
    createHash("sha256").update(await readFile(join(sessionDirectory, name))).digest("hex");

  const questionSha256 = await hash("question.pdf");
  const schemeSha256 = await hash("scheme.pdf");

  await harness.commit(async (tx) => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    manifest.runId = "run-seeded";
    manifest.status = "complete";
    manifest.questionSha256 = questionSha256;
    manifest.schemeSha256 = schemeSha256;
    manifest.pageRanges = { question: null, scheme: null };
  }, BACKGROUND_CONTEXT);
}

describe("staleness is computed by the product, not just a helper", () => {
  it("ignores local blank provenance and offers rerun only for a changed real Vision hash", async () => {
    const { sessionDirectory, service } = await openSession();
    try {
      await recordManifest(service, sessionDirectory);
      const harness = await service.harnessForTest(SUBJECT, SESSION);
      const root = await harness.root(BACKGROUND_CONTEXT);
      const runId = "run-seeded";
      const current = vi.fn(async () => "a".repeat(64));
      service.setPromptHashLoader(current);
      await harness.commit(async tx => {
        const run = await tx.doc(RunStateDocToken, root.id);
        run.runId = runId; run.pageKeys = ["q:01", "q:02"]; run.pagesTotal = 2; run.status = "complete";
        const blank = await tx.doc(PageAnalysisDoc, pageDocKey(runId, "q:01"), "q:01");
        Object.assign(blank, { runId, pageKey: "q:01", pageNumber: 1, status: "committed", producer: "local_blank", prompt: null,
          modelId: null, providerId: null, renderSettings: null, requestSettings: null, usage: null, latencyMs: null, confidence: null, modelCalls: 0 });
      }, BACKGROUND_CONTEXT);
      expect(await service.state(SUBJECT, SESSION)).toMatchObject({ status: "complete", stale: false, promptChanged: false,
        pageStates: [{ pageKey: "q:01", status: "committed" }, { pageKey: "q:02", status: "pending" }] });
      expect(current).not.toHaveBeenCalled();
      await harness.commit(async tx => {
        const page = await tx.doc(PageAnalysisDoc, pageDocKey(runId, "q:02"), "q:02");
        Object.assign(page, { runId, pageKey: "q:02", pageNumber: 2, status: "committed", producer: "vision", prompt: { promptHash: "b".repeat(64), promptSource: "bundled" } });
      }, BACKGROUND_CONTEXT);
      expect(await service.state(SUBJECT, SESSION)).toMatchObject({ status: "complete", stale: false, promptChanged: true,
        pageStates: [{ pageKey: "q:01", status: "committed" }, { pageKey: "q:02", status: "committed" }] });
      expect(current).toHaveBeenCalledOnce();
      current.mockResolvedValue("b".repeat(64));
      expect(await service.state(SUBJECT, SESSION)).toMatchObject({ stale: false, promptChanged: false });
      expect(await service.readPage(SUBJECT, SESSION, "q:01")).toMatchObject({ producer: "local_blank", prompt: null, renderSettings: null, usage: null });
      expect(await service.readPage(SUBJECT, SESSION, "q:02")).toMatchObject({ producer: "vision", prompt: { promptHash: "b".repeat(64) } });
    } finally { await service.closeForDeletion(SUBJECT, SESSION); }
  });

  it("a session with no run is not stale", async () => {
    const { root, service } = await openSession();
    try {
      const verdict = await service.staleness(SUBJECT, SESSION);
      expect(verdict).toEqual({ stale: false, reasons: [] });
    } finally {
      await service.closeForDeletion(SUBJECT, SESSION);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("a recorded run over unchanged files is not stale", async () => {
    const { root, sessionDirectory, service } = await openSession();
    try {
      await recordManifest(service, sessionDirectory);
      expect((await service.staleness(SUBJECT, SESSION)).stale).toBe(false);
    } finally {
      await service.closeForDeletion(SUBJECT, SESSION);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("replacing the question PDF makes the recorded analysis stale", async () => {
    const { root, sessionDirectory, service } = await openSession();
    try {
      await recordManifest(service, sessionDirectory);
      await writeFile(join(sessionDirectory, "question.pdf"), "question-bytes-v2");

      const verdict = await service.staleness(SUBJECT, SESSION);
      expect(verdict.stale).toBe(true);
      expect(verdict.reasons).toContain("pdf_replaced_or_removed");
    } finally {
      await service.closeForDeletion(SUBJECT, SESSION);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("removing the scheme PDF makes it stale", async () => {
    const { root, sessionDirectory, service } = await openSession();
    try {
      await recordManifest(service, sessionDirectory);
      await rm(join(sessionDirectory, "scheme.pdf"));

      const verdict = await service.staleness(SUBJECT, SESSION);
      expect(verdict.stale).toBe(true);
      expect(verdict.reasons).toContain("pdf_replaced_or_removed");
    } finally {
      await service.closeForDeletion(SUBJECT, SESSION);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("a changed page range is PDF staleness, independent of schema context", async () => {
    const { root, sessionDirectory, service } = await openSession();
    try {
      await recordManifest(service, sessionDirectory);

      expect((await service.staleness(SUBJECT, SESSION, { question: null, scheme: null })).stale).toBe(false);

      const changed = await service.staleness(SUBJECT, SESSION, { question: "1-5", scheme: null });
      expect(changed.stale).toBe(true);
      expect(changed.reasons).toContain("page_range_changed");

      // And the SESSION's own record is enough: no caller-supplied range needed, which is the
      // product path (review round 2, finding 3). Before this, omitting the argument compared
      // the manifest to itself and never reported a change.
      await service.setPageRanges(SUBJECT, SESSION, { question: "1-5", scheme: null });
      const viaSession = await service.staleness(SUBJECT, SESSION);
      expect(viaSession.stale).toBe(true);
      expect(viaSession.reasons).toContain("page_range_changed");

      // Schema identity is a separate admission flag, not a PDF-staleness reason.
      expect(changed.reasons).not.toContain("schema_changed");
      expect(["pdf_replaced_or_removed", "page_range_changed"]).toContain(changed.reasons[0]);
    } finally {
      await service.closeForDeletion(SUBJECT, SESSION);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("detects a changed or unavailable schema without altering committed pages and blocks retry", async () => {
    const {sessionDirectory, service} = await openSession();
    try {
      await recordManifest(service,sessionDirectory);
      const harness=await service.harnessForTest(SUBJECT,SESSION);
      const pinned=visionSchema("Original");
      const runId="run-seeded";
      await harness.commit(async tx=>{
        Object.assign(await tx.doc(AnalysisManifestDoc),{schemaSnapshot:pinned,pageKeys:["q:01","q:02"]});
        Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(runId,"q:01"),"q:01"),{runId,pageKey:"q:01",pageNumber:1,status:"committed",schemaId:pinned.schemaId,schemaDigest:pinned.digest,transcript:"Original evidence"});
        Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(runId,"q:02"),"q:02"),{runId,pageKey:"q:02",pageNumber:2,status:"failed"});
      },BACKGROUND_CONTEXT);
      const before=await service.readPage(SUBJECT,SESSION,"q:01");
      const resolve=vi.fn(async ()=>pinned);
      service.setSchemaResolver(resolve);
      expect(await service.state(SUBJECT,SESSION)).toMatchObject({stale:false,schemaContextChanged:false});
      resolve.mockResolvedValue(visionSchema("Changed prose only"));
      expect(await service.state(SUBJECT,SESSION)).toMatchObject({stale:false,schemaContextChanged:true,runId});
      await expect(service.retryPage({subjectId:SUBJECT,sessionId:SESSION,runId,pageKey:"q:02"})).rejects.toThrow(/schema context changed/i);
      resolve.mockRejectedValue(new Error("invalid selected schema"));
      expect(await service.state(SUBJECT,SESSION)).toMatchObject({stale:false,schemaContextChanged:true,runId});
      expect(await service.readPage(SUBJECT,SESSION,"q:01")).toEqual(before);
      expect((await harness.snapshot(AnalysisManifestDoc,BACKGROUND_CONTEXT))?.schemaSnapshot).toEqual(pinned);
    } finally { await service.closeForDeletion(SUBJECT,SESSION); }
  });

  it("analysis:state reports `stale` rather than the stored terminal status, keeping the run", async () => {
    const { root, sessionDirectory, service } = await openSession();
    try {
      await recordManifest(service, sessionDirectory);

      const fresh = await service.state(SUBJECT, SESSION);
      expect(fresh.status).toBe("complete");
      expect(fresh.stale).toBe(false);

      await writeFile(join(sessionDirectory, "scheme.pdf"), "scheme-bytes-v2");

      const stale = await service.state(SUBJECT, SESSION);
      expect(stale.status).toBe("stale");
      expect(stale.stale).toBe(true);
      expect(stale.staleReasons).toContain("pdf_replaced_or_removed");
      // The old data is kept until a new analysis commits (contract §10.2).
      expect(stale.runId).toBe("run-seeded");
    } finally {
      await service.closeForDeletion(SUBJECT, SESSION);
      await rm(root, { recursive: true, force: true });
    }
  });
});

it("accepts mixed v4 prompt hashes and isolates batch-only edits", async () => {
  const { sessionDirectory, service } = await openSession();
  try {
    await recordManifest(service, sessionDirectory);
    const harness = await service.harnessForTest(SUBJECT, SESSION);
    const root = await harness.root(BACKGROUND_CONTEXT);
    const runId = "run-seeded";
    const single = "a".repeat(64);
    let batch = "b".repeat(64);
    service.setPromptHashLoader(async (_version, _objective, paired) => paired ? batch : single);
    const seed = (hash: string) => harness.commit(async tx => {
      const keys = ["q:01","q:02","q:03"];
      Object.assign(await tx.doc(AnalysisManifestDoc), {extractionVersion:4,pageKeys:keys});
      Object.assign(await tx.doc(RunStateDocToken, root.id), {runId,pageKeys:keys,pagesTotal:3,status:"complete"});
      for (const [i,pageKey] of keys.entries()) {
        Object.assign(await tx.doc(PageAnalysisDoc, pageDocKey(runId,pageKey),pageKey), {
          runId,pageKey,pageNumber:i+1,extractionVersion:4,status:"committed",producer:"vision",
          prompt:{promptHash:i===2 ? single : hash,promptSource:"bundled"},
        });
      }
    }, BACKGROUND_CONTEXT);
    const changed = async () => (await service.state(SUBJECT, SESSION)).promptChanged;
    await seed(batch);
    expect(await changed()).toBe(false);
    batch = "c".repeat(64);
    expect(await changed()).toBe(true);
    await seed(single);
    expect(await changed()).toBe(false);
  } finally { await service.closeForDeletion(SUBJECT, SESSION); }
});
