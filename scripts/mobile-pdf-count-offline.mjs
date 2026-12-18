// Exercise the real mobile Vite import graph in a browser, with the filesystem
// shim and a local PDF worker, before any viewer module has initialized.
// Run from the repo root after npm run fixtures; this script builds its own temporary Vite bundle.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve, extname } from "node:path";
import { build } from "vite";
import { connectTestPage, eventually, freePort } from "./test-electron.mjs";

const root = await mkdtemp(join(tmpdir(), "yapexam-mobile-pdf-count-"));
const output = join(root, "dist");
const entry = "virtual:mobile-pdf-count-test";
let browser, page, server, closed;
try {
  await build({
    configFile: resolve("vite.mobile.config.ts"),
    plugins: [{
      name: "mobile-pdf-count-test",
      resolveId(id) { if (id === entry) return "\0" + entry; },
      load(id) {
        if (id !== "\0" + entry) return;
        const modulePath = path => JSON.stringify(resolve(path));
        return `
          import { countPdfPages, trustedPageCount } from ${modulePath("src/app/main/analysis/pdf-page-count.ts")};
          import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from ${modulePath("src/platform/mobile/fs-backend.ts")};
          import { setMobileFsBackend } from ${modulePath("src/platform/mobile/shims/node-fs-promises.ts")};
          globalThis.process = { pid: 1, env: {}, argv: [], versions: {} };
          const fs = new MemoryMobileFsBackend();
          const readRange = fs.readRange.bind(fs);
          let fail = false;
          fs.readFile = () => { throw Error("Unexpected whole-file read"); };
          fs.readRange = (path, offset, length) => {
            if (fail || length > 256 * 1024) throw Error("Range unavailable");
            return readRange(path, offset, length);
          };
          setMobileFsBackend(fs);
          const path = MOBILE_DATA_ROOT + "/question.pdf";
          const invalid = MOBILE_DATA_ROOT + "/invalid.pdf";
          globalThis.runPdfCount = async () => {
            fs.writeFile(path, new Uint8Array(await (await fetch('/fixture.pdf')).arrayBuffer()), 0o600);
            fs.writeFile(invalid, new TextEncoder().encode('not a PDF'), 0o600);
            const count = await countPdfPages(path);
            fail = true;
            const readFailure = await countPdfPages(path);
            fail = false;
            return {
              count, readFailure, openingPage: await countPdfPages(path, { requireFirstPage: true }),
              matches: await trustedPageCount(path, 40),
              mismatch: await trustedPageCount(path, 41),
              invalid: await countPdfPages(invalid),
              missing: await countPdfPages(MOBILE_DATA_ROOT + '/missing.pdf'),
              recovery: await countPdfPages(path),
            };
          };`;
      },
    }],
    build: {
      outDir: output,
      rollupOptions: { input: entry, output: { entryFileNames: "test.js" } },
    },
  });
  await writeFile(join(output, "index.html"), '<script type="module" src="/test.js"></script>');
  const fixture = await readFile("fixtures/40-text.pdf");
  const workerRequests = [];
  server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/fixture.pdf") { response.end(fixture); return; }
    const path = resolve(output, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!path.startsWith(output + "/")) { response.writeHead(404).end(); return; }
    try {
      const data = await readFile(path);
      if (pathname.endsWith(".mjs")) workerRequests.push(pathname);
      response.setHeader("Content-Type", extname(path) === ".html" ? "text/html" : "text/javascript");
      response.end(data);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  const port = await freePort();
  browser = spawn(process.env.CHROMIUM_BIN ?? "chromium", [
    "--headless", "--disable-gpu", "--disable-background-networking", "--disable-sync",
    "--no-first-run", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    `--remote-debugging-port=${port}`, `--user-data-dir=${join(root, "profile")}`,
    `http://127.0.0.1:${server.address().port}/`,
  ], { stdio: "ignore", detached: true });
  browser.on("error", () => {});
  closed = new Promise(accept => browser.once("close", accept));
  page = await connectTestPage(port, browser);
  const browserErrors = [];
  page.listeners.add(message => {
    if (message.method === "Runtime.exceptionThrown") browserErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
  });
  await page.send("Runtime.enable");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  try {
    await eventually(() => page.evaluate("typeof globalThis.runPdfCount === 'function'"), "mobile PDF entry startup");
  } catch (error) {
    throw new Error(`Mobile PDF entry failed: ${await page.evaluate("location.href + ' ' + document.body?.innerText")}\n${browserErrors.join("\n")}`, { cause: error });
  }
  assert.deepEqual(await page.evaluate("globalThis.runPdfCount()"), {
    count: 40, readFailure: null, openingPage: 40, matches: { ok: true, pages: 40 },
    mismatch: { ok: false, reason: "the PDF has 40 pages, not the 41 reported" },
    invalid: null, missing: null, recovery: 40,
  });
  assert.ok(workerRequests.some(path => /pdf\.worker-[^/]+\.mjs$/.test(path)), "local PDF worker was loaded");
  console.log("Mobile browser PDF count: 8/8 results passed; emitted local PDF worker loaded.");
} finally {
  page?.close();
  if (browser?.pid) {
    try { process.kill(-browser.pid, "SIGKILL"); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  if (closed) await closed;
  if (server) { server.closeAllConnections(); await new Promise(accept => server.close(accept)); }
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
