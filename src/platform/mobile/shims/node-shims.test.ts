import { describe, expect, it, vi } from "vitest";
import { AsyncLocalStorage } from "./node-async-hooks.js";
import { channel } from "./node-diagnostics-channel.js";
import { isDeepStrictEqual as nodeEqual } from "node:util";
import { isDeepStrictEqual } from "./node-util.js";
import { setTimeout as nodeDelay } from "node:timers/promises";
import { setTimeout } from "./node-timers-promises.js";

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

describe("mobile deep equality for persisted JSON data", () => {
  it("matches Node for ordered arrays, unordered object keys and strict primitive values", () => {
    const pairs: [unknown, unknown][] = [
      [{ a: [1, { b: null }], c: "2" }, { c: "2", a: [1, { b: null }] }],
      [{ a: [1, 2] }, { a: [2, 1] }],
      [{ a: undefined }, {}],
      [[undefined], Array(1)],
      [[], Array(1)],
      [1, "1"],
      [NaN, NaN],
      [0, -0],
      [null, {}],
      [Object.create(null), {}],
      [JSON.parse('{"__proto__":{"a":1}}'), {}],
    ];
    for (const [a, b] of pairs) expect(isDeepStrictEqual(a, b)).toBe(nodeEqual(a, b));
  });
});

describe("mobile timer promise parity", () => {
  it("resolves to the supplied value or undefined", async () => {
    const value = { ready: true };
    expect(await setTimeout(1, value)).toBe(await nodeDelay(1, value));
    expect(await setTimeout(1)).toBe(await nodeDelay(1));
  });

  it("rejects an already-aborted or pending delay with the same error identity", async () => {
    const reason = new Error("cancelled");
    const controller = new AbortController();
    const pending = setTimeout(10000, undefined, { signal: controller.signal });
    const native = nodeDelay(10000, undefined, { signal: controller.signal });
    controller.abort(reason);
    const expected = { name: "AbortError", code: "ABORT_ERR", cause: reason };
    await Promise.all([expect(pending).rejects.toMatchObject(expected), expect(native).rejects.toMatchObject(expected)]);
    await expect(setTimeout(1, undefined, { signal: controller.signal })).rejects.toMatchObject(expected);
  });
});
