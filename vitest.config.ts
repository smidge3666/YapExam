import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const benchmark = process.env.YAPEXAM_BENCH === "1" || process.env.YAPEXAM_SCAN_ONLY === "1";
const archive = process.env.YAPEXAM_HISTORY === "1";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@shared": resolve("src/shared"),
      "@renderer": resolve("src/app/renderer"),
    },
  },
  test: {
    environment: "node",
    include: benchmark ? ["scripts/performance.test.mjs"]
      : archive ? ["scripts/historical.test.mjs"]
      : ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/*.test.mjs"],
    ...(!benchmark && !archive && { exclude: ["scripts/performance.test.mjs", "scripts/historical.test.mjs"] }),
    /**
     * Removes each test's temp directories whether it passed, failed or threw.
     * Before this, ~200 `/tmp/spm-*` directories and 40+ MB were left behind by
     * a single run (413 had accumulated). See `src/app/main/test-support/temp-dirs.ts`.
     */
    setupFiles: ["vitest.setup.ts"],
  },
});
