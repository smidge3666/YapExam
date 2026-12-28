import type { HarnessApi } from "@shared/ipc.js";

declare global {
  interface Window {
    readonly harness: HarnessApi;
    readonly installSamplePaper?: () => Promise<string>;
  }
}

export {};
