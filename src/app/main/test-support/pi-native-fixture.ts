import { eventStream as sse } from "../test-support/loopback.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSupportedThinkingLevels, type Api, type Model, type OAuthCredential } from "@earendil-works/pi-ai";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { describe, vi } from "vitest";
import { appPaths, chatGPTPlanHostFile } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { PiNativeService } from "../pi-native-service.js";
import { PiNativeCredentialStore, type PiNativeStorageAdapter } from "../pi-native-credentials.js";
import type { NativeModelInput } from "../pi-native-transport.js";

export const key = "sk-synthetic-native-key-sentinel";
export const other = "sk-synthetic-replacement-key";
export const providers = builtinProviders();
export const choose = (provider: string, api?: Api, image = true) => providers.find(p => p.id === provider)!.getModels()
  .find(m => (!api || m.api === api) && m.input.includes(image ? "image" : "text"))!;
export const model = choose("openai");
export const access = "synthetic-oauth-access-token";
export const expired = { type: "oauth" as const, access: "synthetic-expired", refresh: "synthetic-refresh", expires: 1 };
export const oauth = { ...expired, access, expires: Date.now() + 3_600_000 };
export const device = "f14a9e2f-3461-4235-9c51-d4265f83b56b";
export function storageFixture() {
  const secret = randomBytes(32);
  let weak = false;
  let fail = false;
  let gate: Promise<void> | undefined;
  let started: (() => void) | undefined;
  const storage: PiNativeStorageAdapter = {
    describe: async () => ({ available: true, backend: weak ? "basic_text" : "not_linux", weak }),
    encrypt: vi.fn(async (plaintext: string) => {
      started?.();
      await gate;
      if (fail) throw new Error(key);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      return { blob: Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]) };
    }),
    decrypt: vi.fn(async (blob: Buffer) => {
      const decipher = createDecipheriv("aes-256-gcm", secret, blob.subarray(0, 12));
      decipher.setAuthTag(blob.subarray(-16));
      return { plaintext: Buffer.concat([decipher.update(blob.subarray(12, -16)), decipher.final()]).toString(), shouldReEncrypt: false };
    }),
  };
  return { storage, weak: () => { weak = true; }, fail: () => { fail = true; }, pause: () => {
    let resume!: () => void;
    gate = new Promise<void>(resolve => { resume = resolve; });
    const entered = new Promise<void>(resolve => { started = resolve; });
    return { entered, resume };
  } };
}


export function requestInput(selected: Model<Api> = model, signal = new AbortController().signal, images = false): NativeModelInput {
  return { model: selected.id, instructions: "synthetic instructions", content: "synthetic question", thinking: getSupportedThinkingLevels(selected)[0]!,
    maxOutputTokens: 128, temperature: 0.3, signal, maxOutputBytes: 1024,
    ...(images ? { images: [{ data: "AQID", mimeType: "image/png" }] } : {}) };
}

export function responsesSse(text = "verified answer"): Response {
  const item = { type: "message", id: "msg_synthetic", role: "assistant", content: [{ type: "output_text", text }], status: "completed" };
  return sse({ type: "response.created", response: { id: "resp_synthetic" } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [], status: "in_progress" } },
    { type: "response.output_text.delta", output_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_synthetic", status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } });
}
export function wireResponse(api: Api): Response {
  if (api === "openai-responses" || api === "openai-codex-responses") return responsesSse();
  if (api === "openai-completions" || api === "mistral-conversations") {
    return sse({ id: "synthetic", model: "synthetic", object: "chat.completion.chunk", created: 1,
      choices: [{ index: 0, delta: { role: "assistant", content: "verified answer" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }, "[DONE]");
  }
  if (api === "anthropic-messages") {
    const events = [
      { type: "message_start", message: { id: "synthetic", model: "synthetic", role: "assistant", type: "message", content: [], usage: { input_tokens: 10, output_tokens: 0 }, stop_reason: null, stop_sequence: null } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "verified answer" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } },
      { type: "message_stop" },
    ];
    return new Response(events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""), { headers: { "content-type": "text/event-stream" } });
  }
  if (api === "google-generative-ai") return sse({ candidates: [{ content: { role: "model", parts: [{ text: "verified answer" }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } });
  if (api === "pi-messages") return sse({ type: "start" }, { type: "text_start", contentIndex: 0 },
    { type: "text_delta", contentIndex: 0, delta: "verified answer" }, { type: "text_end", contentIndex: 0, content: "verified answer" },
    { type: "done", reason: "stop", usage: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 12, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
  throw new Error("Unimplemented synthetic wire protocol");
}

export async function fixture(legacy?: string) {
  const paths = appPaths(await trackTempDir("yapexam-native-auth-"));
  if (legacy !== undefined) await writeFile(chatGPTPlanHostFile(paths), legacy);
  const f = storageFixture();
  const fetcher = vi.fn<typeof fetch>(async () => responsesSse());
  const service = new PiNativeService(paths, f.storage, fetcher);
  await service.initialize();
  return { ...f, paths, fetcher, service };
}
export type Fixture = Awaited<ReturnType<typeof fixture>>;
export async function seed(f: Fixture, upstream: string, credential: OAuthCredential) {
  const store = new PiNativeCredentialStore(f.paths, f.storage);
  await store.initialize(providers.map(p => p.id));
  await store.modify(upstream, async () => credential);
  const service = new PiNativeService(f.paths, f.storage, f.fetcher);
  await service.initialize();
  return { service, id: store.metadata().find(row => row.upstreamId === upstream)!.id };
}
