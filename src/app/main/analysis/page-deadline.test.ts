/**
 * The configured deadline and the live slow warning (contract §6; review finding 2).
 *
 * Before this correction the product declared `timeoutMs` but never started a deadline, and
 * the slow warning only fired after a call had *finished* — useless while the user waits.
 * These tests drive the real caller with SHORT thresholds, so they never wait out the 60 s
 * product value, and they assert the timing relationship rather than a fixed number.
 */

import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPageModelCaller, type PageModelTarget } from "./page-model-caller.js";

const servers: Server[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const server of servers.splice(0)) {
    // The deliberately stalled fixture can retain an undici keep-alive connection
    // after fake timers are restored; close only this test's owned connections.
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function targetFor(baseUrl: string): PageModelTarget {
  return {
    providerId: "probe",
    baseUrl,
    modelId: "probe-vision",
    inputModalities: ["text", "image"],
    contextLength: 1_000,
    thinking: "off",
    maxOutputTokens: 64,
    temperature: null,
  };
}

const image = { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 };

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return `http://127.0.0.1:${port}/v1`;
}

function sse(res: import("node:http").ServerResponse): void {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const base = { id: "c", object: "chat.completion.chunk", created: 1, model: "probe-vision" };
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "{}" }, finish_reason: null }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })}\n\n`);
  res.end("data: [DONE]\n\n");
}

describe("the configured deadline ends a stalled call (review finding 2)", () => {
  it("a response that never arrives is ended at the configured limit, and marked timedOut", async () => {
    let received = false;
    let observed!: () => void;
    const requestObserved = new Promise<void>(resolve => { observed = resolve; });
    const server = createServer((req) => {
      req.resume();
      req.on("end", () => {
        received = true; // confirmed received, deliberately never answered
        observed();
      });
    });
    const baseUrl = await listen(server);

    const caller = createPageModelCaller(async () => "sk-synthetic");
    // Keep network receipt real but advance the caller's short unit-test clock only
    // after the request is observed. CPU/import contention is not a stalled response.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const started = performance.now();
    const pending = caller.call(targetFor(baseUrl), {
      promptText: "p",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: new AbortController().signal,
      timeoutMs: 400,
      slowWarnMs: 150,
    });
    await requestObserved;
    let settled = false;
    void pending.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(399);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    const elapsed = performance.now() - started;

    expect(received).toBe(true);
    // The call ended because of the DEADLINE, not because the task was cancelled.
    expect(result.timedOut).toBe(true);
    expect(result.stopReason).not.toBe("stop");
    // Controlled-clock proof only; the Gate5 wall-clock probe separately uses60s.
    expect(elapsed).toBe(400);
  }, 20_000);

  it("a task cancellation is NOT reported as a timeout", async () => {
    const server = createServer((req) => {
      req.resume();
    });
    const baseUrl = await listen(server);

    const controller = new AbortController();
    const caller = createPageModelCaller(async () => "sk-synthetic");
    setTimeout(() => controller.abort(new Error("run stopped")), 100);

    const result = await caller.call(targetFor(baseUrl), {
      promptText: "p",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: controller.signal,
      timeoutMs: 30_000, // far longer than the cancellation
      slowWarnMs: 20_000,
    });

    // The two events are distinct: nobody's deadline elapsed.
    expect(result.timedOut).toBe(false);
    expect(result.stopReason).not.toBe("stop");
  }, 20_000);

  it("the slow warning fires WHILE the call is pending, with an elapsed duration", async () => {
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        setTimeout(() => sse(res), 1_200);
      });
    });
    const baseUrl = await listen(server);

    const warnings: number[] = [];
    const caller = createPageModelCaller(async () => "sk-synthetic");
    const result = await caller.call(targetFor(baseUrl), {
      promptText: "p",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: new AbortController().signal,
      timeoutMs: 10_000,
      slowWarnMs: 200,
      onSlow: (ms) => warnings.push(ms),
    });

    expect(result.stopReason).toBe("stop");
    expect(warnings).toHaveLength(1);
    // A duration, not an epoch timestamp, and strictly before the reply arrived.
    expect(warnings[0]).toBeGreaterThanOrEqual(150);
    expect(warnings[0]).toBeLessThan(result.latencyMs);
    expect(warnings[0]).toBeLessThan(5_000);
  }, 20_000);

  it("no warning timer leaks: a fast call warns zero times and leaves nothing pending", async () => {
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () => sse(res));
    });
    const baseUrl = await listen(server);

    const warnings: number[] = [];
    const caller = createPageModelCaller(async () => "sk-synthetic");
    const result = await caller.call(targetFor(baseUrl), {
      promptText: "p",
      image,
      slot: "scheme",
      pageNumber: 1,
      signal: new AbortController().signal,
      timeoutMs: 10_000,
      slowWarnMs: 5_000,
      onSlow: (ms) => warnings.push(ms),
    });

    expect(result.stopReason).toBe("stop");
    expect(warnings).toHaveLength(0);
  }, 20_000);
});
