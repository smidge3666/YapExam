// Gate 5: wall-clock proof of the shipped caller's 40 s warning and 60 s cutoff.
// Uses synthetic input and a counting loopback endpoint only. No owner profile or keys.
// The compiled entry is disposable; the product modules and configuration are unchanged.
// Usage: node scripts/gate-5-deadline.mjs (about 61 seconds; no Electron required).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

await mkdir(resolve("tmp"), { recursive: true });
const folder = await mkdtemp(resolve("tmp/gate5-deadline-"));
try {
  const source = join(folder, "entry.ts");
  const output = join(folder, "entry.mjs");
  await writeFile(source, `
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ANALYSIS_CONFIG } from "../../src/app/main/analysis/analysis-config.js";
import { createPageModelCaller } from "../../src/app/main/analysis/page-model-caller.js";

export async function measure() {
  assert.equal(ANALYSIS_CONFIG.timeoutMs, 60_000);
  assert.equal(ANALYSIS_CONFIG.slowEndpointWarnMs, 40_000);
  let received = 0;
  const sockets = new Set();
  const server = createServer((req) => {
    // Count request modality, then discard the synthetic body. Never answer.
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const parsed = JSON.parse(body);
      const image = parsed.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url" || p.type === "image"));
      assert.ok(image); received++;
      body = "";
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const target = {
    providerId: "gate5-loopback", modelId: "synthetic-deadline", thinking: "off",
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
    inputModalities: ["text", "image"], contextLength: 1000,
    maxOutputTokens: 64, temperature: null,
  };
  const caller = createPageModelCaller(async () => "synthetic-not-a-provider-key");
  try {

      const warnings = [];
      let settled = false;
      const started = performance.now();
      const input = {
        promptText: "Synthetic deadline proof; not a real paper.",
        signal: new AbortController().signal,
        timeoutMs: ANALYSIS_CONFIG.timeoutMs,
        slowWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
        onSlow: (elapsedMs) => warnings.push({ elapsedMs, beforeSettlement: !settled }),
      };
      const result = await caller.call(target, { ...input, slot: "question", pageNumber: 1,
            image: { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 } });
      settled = true;
      const elapsedMs = Math.round(performance.now() - started);
      assert.equal(result.timedOut, true);
      assert.notEqual(result.stopReason, "stop");
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].beforeSettlement, true);
      // Scheduling tolerance is a measurement assertion, not a changed product deadline.
      assert.ok(warnings[0].elapsedMs >= 40_000 && warnings[0].elapsedMs < 45_000);
      assert.ok(elapsedMs >= 60_000 && elapsedMs < 65_000);
      assert.equal(received, 1, "no hidden transport retry");
      const results = { elapsedMs, warnings, timedOut: result.timedOut };
    console.log(JSON.stringify({ timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      slowWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs, results, endpoint: "loopback", requestsReceived: received }));
  } finally {
    const closed = new Promise((resolve) => server.close(resolve));
    for (const socket of sockets) socket.destroy();
    await closed;
  }
}
`);
  const compiled = spawnSync(resolve("node_modules/.bin/esbuild"), [source,
    "--bundle", "--platform=node", "--format=esm", "--packages=external", `--outfile=${output}`],
    { encoding: "utf8" });
  assert.equal(compiled.status, 0, `Failed to compile deadline instrument: ${compiled.stderr}`);
  await (await import(pathToFileURL(output).href)).measure();
} finally {
  await rm(folder, { recursive: true, force: true });
}
