import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import { rasterScheduling } from "./scripts/pdf-raster-scheduling.js";
import react from "@vitejs/plugin-react";
import { transformMobileCodexOAuth, transformMobileCodexResponses } from "./scripts/mobile-oauth-transform.js";

const shim = (name: string) => resolve("src/platform/mobile/shims", name + ".ts");
const unavailable = shim("electron-unavailable");
const pdfWorker = "\0mobile-pdf-worker-url";
const pdfNodeDetection = /const isNodeJS = typeof process === "object"[^\n]+;/;
function browserPdfSource(code: string): string {
  if (!pdfNodeDetection.test(code)) throw new Error("Pinned PDF.js platform detection changed.");
  return code.replace(pdfNodeDetection, "const isNodeJS = false;");
}
const platformConfig = (web: boolean) => defineConfig({
  base: web ? "./" : "/",
  root: resolve(web ? "src/platform/web" : "src/platform/mobile"),
  optimizeDeps: { exclude: ["pdfjs-dist"] },
  publicDir: resolve("src/app/renderer/public"),
  plugins: [react(), {
    name: "mobile-bundle-boundary",
    enforce: "pre",
    resolveId(source, importer) {
      if (web && source === "@earendil-works/pi-ai/providers/all" && importer?.endsWith("/pi-native-inventory.ts")) {
        return resolve("src/platform/web/providers.ts");
      }
      if (source === "pdfjs-dist/build/pdf.worker.mjs?url") return pdfWorker;
      if (source === "pdfjs-dist/legacy/build/pdf.mjs" && importer?.endsWith("/src/app/main/analysis/pdf-page-count.ts")) {
        return shim("pdf-page-count-mobile");
      }
      if (importer?.includes("/pi-ai/dist/") &&
          (/(?:^|\/)provider-env\.js$/.test(source) || /(?:^|\/)auth\/context\.js$/.test(source))) {
        return shim("pi-auth-mobile");
      }
      // Relative imports are resolved here before Vite can load the desktop module.
      if (importer?.includes("/src/app/main/")) {
        if (source === "./file-digest.js") return shim("node-fs-promises");
        if (/(?:^|\/)(?:safe-storage|sql-database-node)\.(?:js|ts)$/.test(source)) return unavailable;
        if (/(?:^|\/)qa-budget\.(?:js|ts)$/.test(source)) return shim("qa-budget-disabled");
      }
      if (/(?:^|\/)bedrock-converse-stream\.(?:js|ts)$/.test(source)) return unavailable;
    },
    async load(id) {
      if (id !== pdfWorker) return;
      const source = browserPdfSource(await readFile(resolve("node_modules/pdfjs-dist/build/pdf.worker.mjs"), "utf8"));
      const reference = this.emitFile({ type: "asset", name: "pdf.worker.mjs", source });
      return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
    },
    transform(code, id) {
      if (/\/pdfjs-dist\/(?:legacy\/)?build\/pdf\.mjs$/.test(id)) return rasterScheduling(browserPdfSource(code));
      // The existing core capture routine imports a synchronous desktop image
      // API inside an async function. Adapt only that call in this build.
      if (id.endsWith("/src/app/main/analysis/practice-capture.ts")) {
        const original = 'const page = nativeImage.createFromBuffer(Buffer.from(bytes));';
        if (!code.includes(original)) this.error("Mobile image adapter contract changed.");
        return code.replace(original, 'const page = await nativeImage.createFromBuffer(Buffer.from(bytes));');
      }
      // Use the secure RNG shim directly in Pi's pinned Codex OAuth flow and
      // normalize base64url JWT payloads in both OAuth and Responses requests.
      if (id.endsWith("/pi-ai/dist/auth/oauth/openai-codex.js")) {
        return transformMobileCodexOAuth(code);
      }
      if (id.endsWith("/pi-ai/dist/api/openai-codex-responses.js")) {
        return transformMobileCodexResponses(code);
      }
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk") continue;
        for (const id of Object.keys(item.modules)) {
          if (id.includes("__vite-browser-external") || /\/node_modules\/(?:electron(?:\/|$)|@aws-sdk\/|http-proxy-agent\/)/.test(id)) {
            this.error("Forbidden desktop dependency in mobile bundle: " + id);
          }
        }
        for (const id of [...item.imports, ...item.dynamicImports]) {
          if (/^(?:node:|electron(?:\/|$)|@aws-sdk\/|http-proxy-agent(?:\/|$)|pdfjs-dist(?:\/|$))/.test(id)) {
            this.error("Forbidden external import in mobile bundle: " + id);
          }
        }
      }
    },
  }],
  resolve: {
    alias: [
      ...["crypto", "path", "zlib", "util", "timers/promises", "http", "fs", "fs/promises", "async_hooks", "diagnostics_channel"]
        .map(name => ({ find: new RegExp("^node:" + name + "$"), replacement: shim("node-" + name.replace("/", "-").replaceAll("_", "-")) })),
      { find: "node:sqlite", replacement: unavailable },
      { find: /^electron$/, replacement: shim("native-image-mobile") },
      { find: "@earendil-works/pi-durable/storage/sqlite/node", replacement: unavailable },
      { find: "@earendil-works/pi-ai/dist/api/bedrock-converse-stream.js", replacement: unavailable },
      { find: "@shared", replacement: resolve("src/shared") },
      { find: "@renderer", replacement: resolve("src/app/renderer") },
    ],
  },
  build: {
    outDir: resolve(web ? "dist-pages/app" : "dist-mobile"),
    emptyOutDir: true,
    target: "es2023",
    rollupOptions: { output: { chunkFileNames: "assets/chunk-[hash].js" } },
  },
});

export default defineConfig(({ mode }) => platformConfig(mode === "web"));
