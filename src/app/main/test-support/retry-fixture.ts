import { fakeVisionTarget } from "./analysis.js";
import { visionPage, visionReply } from "./vision-page.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "../analysis/session-analysis.js";
import { createFakeModelCaller, type PageCallInput } from "../analysis/page-model-caller.js";
import { trackTempDir } from "./temp-dirs.js";
import { type PaperStructureCaller } from "../analysis/paper-structure-caller.js";

export const ctx: Context = BACKGROUND_CONTEXT;
export const SUBJECT = "c".repeat(32);
export const SESSION = "d".repeat(32);
const PNG = Buffer.alloc(33);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(PNG);
PNG.writeUInt32BE(13, 8); PNG.write("IHDR", 12);
PNG.writeUInt32BE(1200, 16); PNG.writeUInt32BE(1600, 20);


/** A minimal valid PDF; only its bytes matter here (the count check is a separate unit). */
export function buildPdf(pageCount: number): Buffer {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const leaves = Array.from({ length: pageCount }, (_v, i) => 3 + i);
  objects.push(`<< /Type /Pages /Kids [${leaves.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageCount} >>`);
  for (let index = 0; index < pageCount; index += 1) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>`);
  }
  const header = "%PDF-1.7\n";
  let body = "";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(header + body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(header + body, "latin1");
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) tail += `${String(offset).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(header + body + tail, "latin1");
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A session on disk plus a service, with recording call counters.
 *
 * `openedForRead` reproduces the reviewer's case: the session was opened through the READ path
 * first, which installs dependencies that throw if a page call is ever attempted.
 */
export async function setup(options?: { readonly openedForRead?: boolean; readonly respond?: (slot: string, page: number) => string;
  readonly prepareStructure?: () => Promise<PaperStructureCaller>; readonly v4?: boolean }) {
  const root = await trackTempDir("spm-3bi-retry-");
  const paths = appPaths(root);
  const dir = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(dir, { recursive: true });

  const question = buildPdf(3);
  const scheme = buildPdf(3);
  await writeFile(join(dir, "question.pdf"), question);
  await writeFile(join(dir, "scheme.pdf"), scheme);

  const questionSha256 = sha256(question);
  const schemeSha256 = sha256(scheme);
  const calls: string[] = [];
  const repairContext: PageCallInput["failedPageRepair"][] = [];
  const bitmapRequests: string[] = [];
  const contexts: (string | null | undefined)[][] = [];
  const sectionContexts: (string | null | undefined)[] = [];
  let failing = true;
  const service = new SessionAnalysisService(paths);

  /** The runnable dependencies the IPC handler builds before a start/retry. */
  const runnableDeps = (): PartialPageTaskDeps => ({
    config: {
      renderLongEdgePx: 1600,
      timeoutMs: 5_000,
      slowEndpointWarnMs: 4_000,
      retryCap: 1,
      backoffBaseMs: 1,
      backoffMaxMs: 2,
      lowConfidenceThreshold: 0.8,
    },
    loadPrompt: async () => ({
      role: "vision",
      text: "synthetic prompt",
      promptHash: "e".repeat(64),
      source: "bundled",
      path: "/synthetic/vision.md",
    }),
    resolveTarget: async () => fakeVisionTarget(),
    // The counters the assertions read.
    caller: createFakeModelCaller((input) => {
      repairContext.push(input.failedPageRepair);
      contexts.push([input.previousOpenUnitId, input.previousSectionHeading]);
      sectionContexts.push(input.previousSectionInstruction);
      calls.push(`${input.slot}:${input.pageNumber}`);
      return { text: options?.respond ? options.respond(input.slot, input.pageNumber) : failing ? "" : visionReply(visionPage(input.slot, { unitId: `${input.pageNumber}(a)` })) };
    }),
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  });

  // The renderer seam: the service asks for a page, and this answers through the service's own
  // broker exactly as the real bridge does. Supplying `requestBitmap` in the deps would bypass
  // the broker the product uses, which is why it is NOT provided here.
  service.setPageRequester((request) => {
    bitmapRequests.push(request.pageKey);
    void (async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await service
        .submitBitmap({
          senderId: 1,
          subjectId: SUBJECT,
          sessionId: SESSION,
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          purpose: request.purpose,
          reason: request.reason,
          kind: "image", mimeType: "image/png", bytes: PNG,
          longEdgePx: request.longEdgePx,
          pixelWidth: 1200,
          pixelHeight: 1600,
          sha256: sha256(Buffer.from(PNG)),
        })
        .catch(() => undefined);
    })();
    return 1;
  });

  /** Start a run the way the blast-handler does: record the selection, then run. */
  const startRun = async (input: {
    readonly runId: string;
    readonly questionPages: readonly number[];
    readonly schemePages?: readonly number[];
    readonly questionRange: string | null;
    readonly schemeRange?: string | null;
  }) => {
    await service.setPageRanges(SUBJECT, SESSION, {
      question: input.questionRange,
      scheme: input.schemeRange ?? null,
    });
    return service.start({
      subjectId: SUBJECT,
      sessionId: SESSION,
      runId: input.runId,
      questionPages: input.questionPages,
      schemePages: input.schemePages ?? [],
      questionSha256,
      schemeSha256,
      pageRanges: { question: input.questionRange, scheme: input.schemeRange ?? null },
      ...(options?.v4 ? { extractionVersion: 4 as const, pageCounts: { question: 3, scheme: 3 } } : {}),
    });
  };

  const openForWork = () =>
    service.open({
      subjectId: SUBJECT,
      sessionId: SESSION,
      deps: runnableDeps(),
      resolveTarget: runnableDeps().resolveTarget,
      resolveApiKey: async () => "sk-synthetic-dummy-key",
      prepareStructure: options?.prepareStructure,
    });

  if (options?.openedForRead) {
    // The reviewer's starting point: a READ-ONLY open, whose deps throw on any page call.
    await service.ensureOpenForRead(SUBJECT, SESSION);
  }

  return {
    root,
    paths,
    service,
    calls, contexts, sectionContexts, repairContext, bitmapRequests,
    openForWork,
    setFailing: (value: boolean) => {
      failing = value;
    },
    questionSha256,
    schemeSha256,
    runnableDeps,
    startRun,
    close: () => service.closeForDeletion(SUBJECT, SESSION),
  };
}

export const SUBJECT_TEST_TIMEOUT = 30_000;
