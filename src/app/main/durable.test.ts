import { describe, expect, it, vi } from "vitest";
import { loadDurable, registerDurableRuntimeFactory } from "./durable.js";

describe("Durable runtime factory", () => {
  it("injects a runtime without Node storage, caches it, recovers from rejection and restores defaults", async () => {
    const original = await loadDurable();
    const { openNodeSqliteStorage: _node, ...shared } = original;
    const openStorage = vi.fn(async (_path: string) => ({}));
    const factory = vi.fn(async () => ({ ...shared, version: "custom", openStorage }));
    try {
      registerDurableRuntimeFactory(factory);
      const loading = loadDurable();
      expect(loadDurable()).toBe(loading);
      const runtime = await loading;
      expect(runtime.version).toBe("custom");
      expect(runtime.openStorage).toBe(openStorage);
      await expect(runtime.openNodeSqliteStorage("unused")).rejects.toThrow("unavailable");
      expect(factory).toHaveBeenCalledTimes(1);

      const error = new Error("factory failed");
      factory.mockRejectedValueOnce(error);
      registerDurableRuntimeFactory(factory);
      await expect(loadDurable()).rejects.toBe(error);
      expect((await loadDurable()).version).toBe("custom");
      expect(factory).toHaveBeenCalledTimes(3);
    } finally {
      registerDurableRuntimeFactory(null);
    }
    const restored = await loadDurable();
    expect(restored.version).toBe(original.version);
    expect(restored.openNodeSqliteStorage).toBe(original.openNodeSqliteStorage);
    expect(restored.openStorage).toBe(restored.openNodeSqliteStorage);
  });

  it("does not let a superseded factory rejection evict the current cache", async () => {
    const original = await loadDurable();
    let reject!: (error: Error) => void;
    const pending = new Promise<typeof original>((_, fail) => { reject = fail; });
    try {
      registerDurableRuntimeFactory(() => pending);
      const old = loadDurable();
      const rejected = expect(old).rejects.toThrow("old failure");
      registerDurableRuntimeFactory(async () => original);
      const current = loadDurable();
      reject(new Error("old failure"));
      await rejected;
      expect(loadDurable()).toBe(current);
      await current;
    } finally {
      registerDurableRuntimeFactory(null);
    }
  });
});
