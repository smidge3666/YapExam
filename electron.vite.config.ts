import { resolve } from "node:path";
import { rasterScheduling } from "./scripts/pdf-raster-scheduling.js";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

/**
 * Three separate builds. The split is what makes the security posture in
 * docs/architecture.md enforceable: the renderer bundle never sees `node:*`,
 * and the main bundle never sees React.
 */
export default defineConfig({
  main: {
    build: {
      // Load Pi Durable through the main-process ESM import boundary
      // (spec §22.6, docs/architecture.md). Bundling it would
      // defeat that boundary and pull node:sqlite into the bundle.
      externalizeDeps: true,
      rollupOptions: {
        input: { index: resolve("src/app/main/index.ts") },
        output: {
          format: "es",
          entryFileNames: "[name].mjs",
        },
      },
    },
    resolve: {
      alias: { "@shared": resolve("src/shared") },
    },
  },
  preload: {
    build: {
      // The preload is the only bridge. It is bundled (no external deps) so its
      // contents are auditable in one file.
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve("src/app/preload/index.ts") },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
    resolve: {
      alias: { "@shared": resolve("src/shared") },
    },
  },
  renderer: {
    root: resolve("src/app/renderer"),
    build: {
      rollupOptions: {
        input: { index: resolve("src/app/renderer/index.html") },
      },
    },
    resolve: {
      alias: {
        "@shared": resolve("src/shared"),
        "@renderer": resolve("src/app/renderer"),
      },
    },
    optimizeDeps: { exclude: ["pdfjs-dist"] },
    plugins: [react(), {
      name: "pdf-raster-scheduling",
      enforce: "pre",
      transform(code, id) {
        if (/[/\\]pdfjs-dist[/\\]build[/\\]pdf\.mjs(?:\?|$)/.test(id)) return rasterScheduling(code);
      },
    }],
  },
});
