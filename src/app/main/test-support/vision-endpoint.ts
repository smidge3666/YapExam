import { listenLoopback, streamChat } from "./loopback.js";
import { visionPage, visionReply } from "./vision-page.js";
import { createServer } from "node:http";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { type PageModelTarget } from "../analysis/page-model-caller.js";

export const ctx: Context = BACKGROUND_CONTEXT;

interface FakeEndpoint {
  readonly baseUrl: string;
  readonly requests: {
    readonly authorization: string | null;
    readonly body: Record<string, unknown>;
  }[];
}

/**
 * A minimal OpenAI-compatible chat-completions endpoint that streams SSE.
 *
 * Streaming is required, not cosmetic: pi-ai's adapter needs a `finish_reason` to
 * finish a message, so a non-streaming body makes it report
 * "Stream ended without finish_reason" — measured in this gate before the fake was
 * written as SSE.
 */
export async function startFakeEndpoint(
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

      response.setHeader("cache-control", "no-cache");
      streamChat(response, { id: "chatcmpl-synthetic", model: "synthetic-vision", text: outcome.text ?? "",
        usage: { prompt_tokens: 1234, completion_tokens: 56, total_tokens: 1290 } });
    });
  });
  const { baseUrl } = await listenLoopback(server);
  return { baseUrl, requests };
}

export function targetFor(baseUrl: string): PageModelTarget {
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

export const goodReply = visionReply(visionPage("scheme"));

export const image = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  mimeType: "image/png",
  pixelWidth: 1064,
  pixelHeight: 1600,
};
