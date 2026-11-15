import type { HarnessApi } from "@shared/ipc.js";

declare global {
  interface Window {
    readonly harness: HarnessApi;
  }
}

export {};
