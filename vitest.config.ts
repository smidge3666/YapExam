import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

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
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/*.test.mjs"],
    /**
     * Removes each test's temp directories whether it passed, failed or threw.
     * Before this, ~200 `/tmp/spm-*` directories and 40+ MB were left behind by
     * a single run (413 had accumulated). See `src/app/main/test-support/temp-dirs.ts`.
     */
    setupFiles: ["vitest.setup.ts"],
  },
});
