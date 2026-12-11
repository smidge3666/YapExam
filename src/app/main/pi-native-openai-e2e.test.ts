import { describe, expect, it, vi } from "vitest";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { RoleRoutingTable } from "@shared/types.js";
import type { StoredAnswer } from "@shared/voice.js";
import { appPaths } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { PiNativeService, type PiNativeStorageAdapter } from "./pi-native-service.js";
import { createPageModelCaller, type PageModelTarget, type PageCallInput } from "./analysis/page-model-caller.js";
import { createFormatterCaller, type RoleChatDeps } from "./voice/formatter-caller.js";
import { preparePaperStructureCaller } from "./analysis/paper-structure-caller.js";
import { createGrader, type GradeInput, type LinkedDiagram } from "./grading/grader.js";

vi.mock("electron", () => ({ safeStorage: {} }));

// A real SDK stream, not a stub of Models.completeSimple or a role caller.
function sse(text: string) {
  const item = { id: "msg_fixture", type: "message", role: "assistant", status: "completed",
    content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [], status: "in_progress" } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_fixture", status: "completed", output: [item],
      usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } },
  ];
  return new Response(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""), { headers: { "Content-Type": "text/event-stream" } });
}

function storage(): PiNativeStorageAdapter {
  const key = randomBytes(32);
  return {
    describe: async () => ({ available: true, backend: "not_linux", weak: false }),
    encrypt: async plaintext => {
      const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
      return { blob: Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]) };
    },
    decrypt: async blob => {
      const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
      decipher.setAuthTag(blob.subarray(-16));
      return { plaintext: Buffer.concat([decipher.update(blob.subarray(12, -16)), decipher.final()]).toString(), shouldReEncrypt: false };
    },
  };
}

describe("OpenAI API-key native integration across actual role callers and Pi wire transport", () => {
  it("uses the same encrypted connection for extraction, repairs, structuring, formatting and grading", async () => {
    const paths = appPaths(await trackTempDir("native-openai-e2e-"));
    const key = "sk-synthetic-e2e-only";
    const model = openaiProvider().getModels().find(m => m.api === "openai-responses" && m.input.includes("image") && getSupportedThinkingLevels(m).includes("off"))!;
    expect(model).toBeDefined();
    const requests: Record<string, unknown>[] = [];
    let output = "{}";
    const send = vi.fn<typeof fetch>(async (resource, init) => {
      const req = new Request(resource, init);
      expect(req.url).toBe("https://api.openai.com/v1/responses");
      expect(req.method).toBe("POST");
      expect(req.redirect).toBe("error");
      expect(req.headers.get("authorization")).toBe("Bearer " + key);
      const body = await req.json() as Record<string, unknown>;
      expect(body.model).toBe(model.id);
      expect(body.stream).toBe(true);
      requests.push(body);
      return sse(output);
    });
    const service = new PiNativeService(paths, storage(), send);
    const unexpectedFetch = vi.fn(async () => { throw new Error("Unexpected global fetch refused"); });
    vi.stubGlobal("fetch", unexpectedFetch);
    try {
      await service.initialize();
      const connection = await service.saveKey("openai", key);
      const role = { model: { providerId: connection.id, modelId: model.id }, thinking: { kind: "preset" as const, level: "off" as const }, temperature: null, maxOutputTokens: 512 };
      const routing: RoleRoutingTable = { vision: role, formatter: role, grader: role };
      const credential = vi.fn(async () => { throw new Error("custom credential route must not be reached"); });
      const deps: RoleChatDeps = { paths, resourcesDir: join(process.cwd(), "resources"), global: () => routing,
        subject: async () => ({ roleOverrides: {} }), provider: id => service.get(id), credential,
        dispatchNative: (id, input, before) => service.dispatch(id, input, before) };
      const signal = new AbortController().signal;
      const target: PageModelTarget = { kind: "pi-native", upstreamId: "openai", providerId: connection.id, modelId: model.id,
        thinking: "off", inputModalities: model.input, contextLength: model.contextWindow, temperature: null, maxOutputTokens: 512 };
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64");
      const image = { bytes: png, mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 };
      const page: PageCallInput = { promptText: "synthetic extraction", image, slot: "question", pageNumber: 1, signal, timeoutMs: 5000, slowWarnMs: 4000 };
      const caller = createPageModelCaller(credential, deps.dispatchNative);
      for (const input of [
        { ...page, extractionVersion: 4 as const },
        { ...page, manualQuestion: { question: [{ pageNumber: 1, image }], stimulus: [{ pageNumber: 2, image }] } },
        { ...page, slot: "scheme" as const, manualScheme: { unitId: "1(a)", questionText: "Synthetic question", pages: [1], images: [image] } },
        { ...page, failedPageRepair: { neighbors: [{ pageNumber: 2, image }] } },
      ]) expect(await caller.call(target, input)).toMatchObject({ text: "{}", stopReason: "stop" });
      const structure = await preparePaperStructureCaller(deps, "subject");
      const receipt = vi.fn(async () => {});
      expect(await structure.call(JSON.stringify({ input: { pages: [{ fragments: [{ markdown: "synthetic question" }] }] }, repair: null }), signal, receipt, () => {})).toBe("{}");
      expect(receipt).toHaveBeenCalledOnce();
      output = "normalized answer";
      expect(await createFormatterCaller(deps)("subject", "spoken answer", "en", signal, () => {})).toBe(output);

      const marks = { status: "resolved" as const, maximum: 1, source: "agreement" as const, children: [], shared: false, questionMaximum: 1, schemeMaximum: 1, childrenMaximum: null };
      const unit: GradableUnit = { ...emptyUnit("1(a)"), runId: "run", sectionTag: "B", questionText: "Explain.", requiresVisualGrading: false,
        marks, rubric: { contractVersion: 3, unitId: "1(a)", schemeText: "P1: light energy [1]", fragments: [], completeness: "complete", marks } };
      const answer: StoredAnswer = { runId: "run", unitId: "1(a)", revision: 1, finalText: "light energy", answered: true, submissionId: "submission",
        rawTranscript: "", normalizedText: "", segments: [], formatId: null, committedAt: 1,
        language: { status: "unassessed", basis: "typed_only", policyDigest: "synthetic", language: "en", totalWords: 0, taggedWords: 0, foreignWords: 0, proceeded: false } };
      const input: GradeInput = { subjectId: "subject", unit, answer, schemaId: "spm-science-en" };
      output = JSON.stringify({ status: "graded", items: [{ id: "P1", awardedMarks: 1, availableMarks: 1, scope: null, reason: "Correct" }], totalAward: 1, confidence: .8 });
      const grader = createGrader(deps);
      expect(await grader(input, signal, () => {})).toMatchObject({ finalMarks: 1 });
      const diagrams: LinkedDiagram[] = [{ figureId: "source-q", pageKey: "q:01", bytes: png, mimeType: "image/png", evidenceKind: "question" },
        { figureId: "source-s", pageKey: "s:01", bytes: png, mimeType: "image/png", evidenceKind: "scheme" }];
      expect(await grader({ ...input, unit: { ...unit, requiresVisualGrading: true }, diagrams }, signal, () => {})).toMatchObject({ finalMarks: 1 });
      const imageCounts = requests.map(body => (JSON.stringify(body).match(/"type":"input_image"/g) ?? []).length);
      expect(imageCounts).toEqual([1, 2, 1, 2, 0, 0, 0, 2]);
      expect(send).toHaveBeenCalledTimes(8);
      expect(credential).not.toHaveBeenCalled();
      expect(unexpectedFetch).not.toHaveBeenCalled();
      expect(JSON.stringify(service.list())).not.toContain(key);
    } finally { service.dispose(); vi.unstubAllGlobals(); }
  });
});
