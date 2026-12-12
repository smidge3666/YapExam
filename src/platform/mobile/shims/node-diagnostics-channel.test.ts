import { describe, expect, it, vi } from "vitest";
import { AsyncLocalStorage } from "./node-async-hooks.js";
import { channel } from "./node-diagnostics-channel.js";

describe("mobile desktop-only diagnostic stubs", () => {
  it("loads without diagnostics and refuses accidental desktop async-scope use", () => {
    const storage = new AsyncLocalStorage<object>(), callback = vi.fn();
    expect(storage.getStore()).toBeUndefined();
    expect(() => storage.run({}, callback)).toThrow(/unavailable on mobile/);
    const diagnostic = channel("undici:request:create");
    diagnostic.subscribe(callback);
    expect(diagnostic.unsubscribe(callback)).toBe(false);
    expect(callback).not.toHaveBeenCalled();
  });
});
