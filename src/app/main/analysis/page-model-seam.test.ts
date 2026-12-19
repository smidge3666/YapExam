import { visionPage, visionReply, visionSchema } from "../test-support/vision-page.js";
/**
 * The real call seam against a **local** OpenAI-compatible endpoint (owner §21.1).
 *
 * This suite is the one that proves the product's actual `models.completeSimple(...)`
 * path works — not a fake object shaped like it. What is real here: pi-ai's provider
 * factory, its OpenAI-completions adapter, its SSE parsing, its auth resolution, the
 * page Task, and the Durable commit. What is local: the HTTP server, on `127.0.0.1`
 * with a dummy key.
 *
 * **No paid call.** Nothing leaves the host and no configured provider is contacted.
 * Nothing here validates the 60 s cap, the provider's image behaviour, or real-paper
 * accuracy: those stay Gate 5 measurements (owner §21.1).
 */

import { createServer, type Server } from "node:http";

import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { createPageModelCaller, type PageModelTarget } from "./page-model-caller.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const ctx: Context = BACKGROUND_CONTEXT;

interface FakeEndpoint {
  readonly server: Server;
  readonly baseUrl: string;
  readonly requests: {
    readonly authorization: string | null;
    readonly body: Record<string, unknown>;
  }[];
  close(): Promise<void>;
}

/**
 * A minimal OpenAI-compatible chat-completions endpoint that streams SSE.
 *
 * Streaming is required, not cosmetic: pi-ai's adapter needs a `finish_reason` to
 * finish a message, so a non-streaming body makes it report
 * "Stream ended without finish_reason" — measured in this gate before the fake was
 * written as SSE.
 */
async function startFakeEndpoint(
  behaviour: (body: Record<string, unknown>) => { status: number; text?: string; retryAfter?: string } | "hang",
): Promise<FakeEndpoint> {
  const requests: FakeEndpoint["requests"] = [];

  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      const body = raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {};
      requests.push({ authorization: request.headers.authorization ?? null, body });

      const outcome = behaviour(body);
      // "hang" means the server never answers: the client must abort on its own timeout.
      if (outcome === "hang") return;
      if (outcome.status !== 200) {
        response.writeHead(outcome.status, {
          "content-type": "application/json",
          ...(outcome.retryAfter ? { "retry-after": outcome.retryAfter } : {}),
        });
        response.end(JSON.stringify({ error: { message: "synthetic failure" } }));
        return;
      }

      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const base = {
        id: "chatcmpl-synthetic",
        object: "chat.completion.chunk",
        created: 1,
        model: "synthetic-vision",
      };
      response.write(
        `data: ${JSON.stringify({
          ...base,
          choices: [{ index: 0, delta: { role: "assistant", content: outcome.text ?? "" }, finish_reason: null }],
        })}\n\n`,
      );
      response.write(
        `data: ${JSON.stringify({
          ...base,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 1234, completion_tokens: 56, total_tokens: 1290 },
        })}\n\n`,
      );
      response.write("data: [DONE]\n\n");
      response.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  return {
    server,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

const targets: FakeEndpoint[] = [];
afterEach(async () => {
  for (const endpoint of targets.splice(0)) await endpoint.close();
});

function targetFor(baseUrl: string): PageModelTarget {
  return {
    providerId: "synthetic-provider",
    baseUrl,
    modelId: "synthetic-vision",
    inputModalities: ["text", "image"],
    contextLength: 128_000,
    thinking: "medium",
    maxOutputTokens: 8_192,
    temperature: null,
  };
}

const goodReply = visionReply(visionPage("scheme"));

const image = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  mimeType: "image/png",
  pixelWidth: 1064,
  pixelHeight: 1600,
};

describe("the real pi-ai call seam against 127.0.0.1", () => {
  it.each(["question","scheme"] as const)("v4 %s sends only physical target data even with legacy hints supplied", async slot => {
    const endpoint = await startFakeEndpoint(() => ({status:200,text:'{"version":4,"fragments":[],"figures":[]}'}));
    targets.push(endpoint);
    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      extractionVersion:4,promptText:"physical-only prompt",image,slot,pageNumber:2,
      schemaBody:"LEGACY_SCHEMA",previousClosedUnitId:"1(a)",previousOpenUnitId:"1(b)",previousPageFailed:true,
      previousSectionHeading:"LEGACY_SECTION",previousSectionInstruction:"LEGACY_INSTRUCTION",
      failedPageRepair:{neighbors:[{pageNumber:1,image}]},
      validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"},
      signal:AbortSignal.timeout(5000),timeoutMs:60000,slowWarnMs:40000,
    });
    expect(result.stopReason).toBe("stop");
    const messages=endpoint.requests[0]!.body.messages as {role:string;content:string|{type:string;text?:string}[]}[];
    const parts=messages.find(m=>m.role==="user")!.content as {type:string;text?:string}[];
    expect(parts.map(p=>p.type)).toEqual(["text","image_url"]);
    expect(JSON.parse(parts[0]!.text!)).toEqual({version:4,slot,pageNumber:2,
      validationFeedback:{checkName:"observation.box",fieldPath:"fragments[0].box"}});
    expect(JSON.stringify(messages)).not.toContain("LEGACY_");
  });
  it.each(["question","scheme","retry","manual"] as const)("sends escaped schema reference on %s in data content", async mode => {
    const endpoint = await startFakeEndpoint(() => ({status:200,text:goodReply}));
    targets.push(endpoint);
    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const schema = visionSchema();
    const slot = mode === "question" ? "question" : "scheme";
    await caller.call(targetFor(endpoint.baseUrl), {
      promptText:"synthetic prompt",schemaBody:schema.body,image,slot,pageNumber:2,
      ...(mode === "retry" ? {failedPageRepair:{neighbors:[]}} : {}),
      ...(mode === "manual" ? {manualScheme:{unitId:"2",questionText:"Question",pages:[2],images:[image]}} : {}),
      signal:AbortSignal.timeout(5000),timeoutMs:60000,slowWarnMs:40000,
    });
    const messages=endpoint.requests[0]!.body.messages as {role:string;content:string|{type:string;text?:string}[]}[];
    const user=messages.find(m=>m.role==="user")!;
    expect(Array.isArray(user.content)).toBe(true);
    expect(user.content).toContainEqual({type:"text",text:"<exam_schema_context>\nFixture guide &amp; &lt;/exam_schema_context&gt;\n</exam_schema_context>"});
    expect(JSON.stringify(messages.filter(m=>m.role!=="user"))).not.toContain("Fixture guide");
  });
  it("sends failed-page repair with distinct target/context labels, including a locally blank neighbor", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));
    targets.push(endpoint);
    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const contextImage = { ...image, bytes: new Uint8Array([1,2,3]) };
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt", image, slot: "scheme", pageNumber: 2,
      failedPageRepair: { neighbors: [{ pageNumber:1,image:contextImage },{ pageNumber:3,image:null }] },
      signal: AbortSignal.timeout(5000), timeoutMs: 60000, slowWarnMs: 40000,
    });
    expect(result.stopReason).toBe("stop");
    const messages = endpoint.requests[0]!.body.messages as { content: { type: string; text?: string; image_url?: { url:string } }[] }[];
    const parts = messages.at(-1)!.content;
    expect(JSON.parse(parts[0]!.text!)).toMatchObject({ mode:"failed_page_repair",slot:"scheme",targetPageNumber:2,contextPageNumbers:[1,3] });
    expect(parts.slice(1).map(p=>p.type === "text" ? JSON.parse(p.text!) : p.image_url!.url)).toEqual([
      {role:"extraction_target",slot:"scheme",pageNumber:2}, `data:image/png;base64,${Buffer.from(image.bytes).toString("base64")}`,
      {role:"context_only",slot:"scheme",pageNumber:1}, "data:image/png;base64,AQID",
      {role:"context_only",slot:"scheme",pageNumber:3,blank:true},
    ]);
  });
  it("sends the key in an Authorization header and the image as an image part", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));
    targets.push(endpoint);

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.stopReason).toBe("stop");
    expect(result.text).toBe(goodReply);
    expect(endpoint.requests).toHaveLength(1);

    const sent = endpoint.requests[0]!;
    expect(sent.authorization).toBe("Bearer sk-synthetic-dummy-key");
    // The images arrive as an OpenAI `image_url` content part carrying a data URL.
    const messages = sent.body.messages as { content: { type: string; image_url?: { url: string } }[] }[];
    const parts = messages.at(-1)!.content;
    expect(parts.map((part) => part.type)).toEqual(["text", "image_url"]);
    expect(parts[1]!.image_url!.url.startsWith("data:image/png;base64,")).toBe(true);

    // Usage comes from the endpoint's own numbers, and cost stays null because this
    // endpoint reports no pricing.
    expect(result.usage?.inputTokens).toBe(1234);
    expect(result.usage?.outputTokens).toBe(56);
    expect(result.usage?.cost).toBeNull();
    expect(result.status).toBe(200);
  });

  it("classifies a 401 as unauthorized and does not retry it", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 401 }));
    targets.push(endpoint);

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.stopReason).toBe("error");
    expect(result.status).toBe(401);
    expect(result.text).toBe("");
    expect(endpoint.requests).toHaveLength(1);
  });

  it("reports a 429 with its status so the taxonomy can back off", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 429, retryAfter: "1" }));
    targets.push(endpoint);

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.status).toBe(429);
    expect(result.stopReason).toBe("error");
  });

  it("an aborted signal surfaces as a timeout-classified stop, not a success", async () => {
    const endpoint = await startFakeEndpoint(() => "hang");
    targets.push(endpoint);

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(150),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    });

    expect(result.stopReason).not.toBe("stop");
  });

  it("a missing credential fails the call rather than sending an empty header", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));
    targets.push(endpoint);

    const caller = createPageModelCaller(async () => null);
    const result = await caller.call(targetFor(endpoint.baseUrl), {
      promptText: "synthetic prompt",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: AbortSignal.timeout(5_000),
      timeoutMs: 60_000,
      slowWarnMs: 40_000,
    }).catch((error: unknown) => ({ thrown: error }));

    // Either a thrown auth error or an error stop is acceptable; a 200 with the model
    // text would not be. The endpoint must not have been reached with a bad header.
    if ("thrown" in result) {
      expect(result.thrown).toBeDefined();
    } else {
      expect(result.stopReason).not.toBe("stop");
    }
    expect(endpoint.requests.every((r) => r.authorization !== "Bearer ")).toBe(true);
  });
});

describe("the page Task drives the real seam end to end", () => {
  it("commits a page whose reply came through pi-ai over HTTP", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));
    targets.push(endpoint);

    const dir = await trackTempDir("spm-3bi-seam-");
    const registry = createRegistry();
    const { AnalyzePageTask } = await import("./page-task.js");
    const { __clearPageTaskDepsForTest, registerPageTaskDeps } = await import("./analysis-host.js");
    const { BitmapBroker } = await import("./bitmap-broker.js");

    __clearPageTaskDepsForTest();

    registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });
    const storage = await openNodeSqliteStorage(join(dir, "session.sqlite"));
    const harness = await Harness.open(storage, { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
    const root = await harness.root(ctx);

    const broker = new BitmapBroker({
      imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 2_000,
      isCommitted: async () => false,
      isSelected: async () => true,
    });

    registerPageTaskDeps(String(root.id), {
      config: {
        renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
        timeoutMs: ANALYSIS_CONFIG.timeoutMs,
        retryCap: ANALYSIS_CONFIG.retryCap,
        backoffBaseMs: 1,
        backoffMaxMs: 2,
        slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
        lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      },
      loadPrompt: async () => ({
        role: "vision",
        text: "synthetic prompt",
        promptHash: "b".repeat(64),
        source: "bundled",
        path: "/synthetic/vision.md",
      }),
      resolveTarget: async () => ({
        target: targetFor(endpoint.baseUrl),
        modelId: "synthetic-vision",
        providerId: "synthetic-provider",
        thinking: "medium",
        maxOutputTokens: 8_192,
        temperature: null,
      }),
      // The real seam: the product's own caller, with a local key resolver.
      caller: createPageModelCaller(async () => "sk-synthetic-dummy-key"),
    requestBitmap: async (request) => {
        void (async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
          await broker.accept({
            runId: request.runId,
            pageKey: request.pageKey,
            requestId: request.requestId,
            purpose: request.purpose,
            reason: request.reason,
            bytes: image.bytes,
            mimeType: image.mimeType,
            pixelWidth: image.pixelWidth,
            pixelHeight: image.pixelHeight,
            longEdgePx: request.longEdgePx,
          });
        })();
        return broker.request(request);
      },
      logEvent: () => {},
      sleep: async () => {},
      now: () => 1_700_000_000_000,
    });

    harness.resume();
    try {
      const schema = visionSchema();
      await root.commit(async tx => {
        Object.assign(await tx.doc(AnalysisManifestDoc), { runId:"seam-run", schemaSnapshot:schema });
      }, ctx);
      const id = await root.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "seam-run", pageKey: "s:01", slot: "scheme" as const, pageNumber: 1 },
            { ownership: { kind: "conversation" }, conversationId: root.id },
          ),
        ctx,
      );
      await harness.waitForTask(id as never, ctx);

      const page = await harness.snapshot(PageAnalysisDoc, pageDocKey("seam-run", "s:01"), ctx);
      expect(page?.status).toBe("committed");
      expect(page?.transcript).toBe("**dua** [2]");
      expect(page?.units[0]?.schemeMaxMarks).toBe(2);
      expect(page?.usage?.inputTokens).toBe(1234);
      expect(page?.usage?.cost).toBeNull();
      expect(page?.modelId).toBe("synthetic-vision");
      expect(page).toMatchObject({schemaId:schema.schemaId,schemaDigest:schema.digest});
      expect(JSON.stringify(endpoint.requests[0]!.body)).toContain("Fixture guide &amp; &lt;/exam_schema_context&gt;");
      // One HTTP request for one page: the seam did not double-send.
      expect(endpoint.requests).toHaveLength(1);
    } finally {
      await harness.close(ctx);
      __clearPageTaskDepsForTest();
    }
  });
});

describe("a subject-only model assignment reaches the real request (review round 3, finding 5)", () => {
  /**
   * Round 3's finding: subject overrides were bound in the code but never PROVEN at the call
   * seam, so "wired" was an assertion rather than evidence. This drives the real pi-ai adapter
   * against a loopback endpoint and asserts on the model name in the outgoing request body.
   *
   * Still 0 paid calls: the endpoint is a local fake.
   */
  it("the subject's own role override selects the model the request asks for", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));
    targets.push(endpoint);

    const { resolveRole } = await import("./role-resolution.js");

    // Global routing says one thing; the SUBJECT says another. Only the subject may win.
    const globalRouting = {
      vision: {
        model: { providerId: "p-global", modelId: "global-vision" },
        thinking: { kind: "preset" as const, level: "low" as const },
        temperature: null,
        maxOutputTokens: 4_096,
      },
    };
    // A role override is partial: only the model differs, the rest falls back to global.
    const subjectOverrides = {
      vision: { model: { providerId: "p-subject", modelId: "subject-only-vision" } },
    } as unknown as Parameters<typeof resolveRole>[2];

    const resolved = resolveRole("vision", globalRouting, subjectOverrides);
    expect(resolved.model?.modelId).toBe("subject-only-vision");

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    // The seam is told which model was resolved for this subject, exactly as the page Task
    // passes the target it resolved.
    const result = await caller.call(
      { ...targetFor(endpoint.baseUrl), modelId: resolved.model?.modelId ?? "" },
      {
        promptText: "synthetic prompt",
        image,
        slot: "question",
        pageNumber: 3,
        signal: AbortSignal.timeout(5_000),
        timeoutMs: 60_000,
        slowWarnMs: 40_000,
      },
    );

    expect(result.stopReason).toBe("stop");
    expect(endpoint.requests).toHaveLength(1);
    // The decisive assertion: the subject's model is the one actually requested.
    expect(endpoint.requests[0]?.body.model).toBe("subject-only-vision");
    expect(endpoint.requests[0]?.body.model).not.toBe("global-vision");
  });

  it("without the subject override the global model is requested, so the test can fail", async () => {
    const endpoint = await startFakeEndpoint(() => ({ status: 200, text: goodReply }));
    targets.push(endpoint);

    const { resolveRole } = await import("./role-resolution.js");
    const globalRouting = {
      vision: {
        model: { providerId: "p-global", modelId: "global-vision" },
        thinking: { kind: "preset" as const, level: "low" as const },
        temperature: null,
        maxOutputTokens: 4_096,
      },
    };
    const resolved = resolveRole("vision", globalRouting, {});
    expect(resolved.model?.modelId).toBe("global-vision");

    const caller = createPageModelCaller(async () => "sk-synthetic-dummy-key");
    await caller.call(
      { ...targetFor(endpoint.baseUrl), modelId: resolved.model?.modelId ?? "" },
      {
        promptText: "synthetic prompt",
        image,
        slot: "question",
        pageNumber: 3,
        signal: AbortSignal.timeout(5_000),
        timeoutMs: 60_000,
        slowWarnMs: 40_000,
      },
    );

    expect(endpoint.requests[0]?.body.model).toBe("global-vision");
  });
});

it("sends separate ordered images with labels and bounded batch feedback", async () => {
  const endpoint = await startFakeEndpoint(() => ({status:200,text:"{}"}));
  targets.push(endpoint);
  const slot = "scheme";
  const validationFeedback = {checkName:"observation.box",fieldPath:"pages[1].fragments[0].box"};
  await createPageModelCaller(async () => "synthetic").call(targetFor(endpoint.baseUrl), {
    extractionVersion:4,promptText:"fixture",image,slot,pageNumber:2,validationFeedback,
    batchPages:[{pageNumber:2,image},{pageNumber:4,image:{...image,bytes:Uint8Array.of(4,5,6)}}],
    signal:AbortSignal.timeout(5000),timeoutMs:5000,slowWarnMs:4000,
  });
  const messages = endpoint.requests[0]!.body.messages as {content:{type:string;text?:string;image_url?:{url:string}}[]}[];
  expect(messages.at(-1)!.content.map(p => p.text ? JSON.parse(p.text) : p.image_url?.url)).toEqual([
    {version:4,mode:"page_batch",slot,pageNumbers:[2,4],validationFeedback},
    {slot,pageNumber:2},"data:image/png;base64,"+Buffer.from(image.bytes).toString("base64"),
    {slot,pageNumber:4},"data:image/png;base64,BAUG",
  ]);
});

it.each([
  ["observation.pageNumber", "$"],
  ["observation.pages", "$"],
  ["observation batch fields", "$"],
  ["observation.box", "pages[1].fragments[0].box"],
  ["observation.box", "pages[0]"],
])("omits batch-only feedback %s at %s from a single v4 request", async (checkName, fieldPath) => {
  const endpoint = await startFakeEndpoint(() => ({status:200,text:"{}"}));
  targets.push(endpoint);
  await createPageModelCaller(async () => "synthetic").call(targetFor(endpoint.baseUrl), {
    extractionVersion:4, promptText:"fixture", image, slot:"question", pageNumber:2,
    validationFeedback:{checkName,fieldPath}, signal:AbortSignal.timeout(5000), timeoutMs:5000, slowWarnMs:4000,
  });
  const messages = endpoint.requests[0]!.body.messages as {content:{text:string}[]}[];
  expect(JSON.parse(messages.at(-1)!.content[0]!.text)).toEqual({version:4,slot:"question",pageNumber:2});
});
