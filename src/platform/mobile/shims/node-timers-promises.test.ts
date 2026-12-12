import { setTimeout as nodeDelay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { setTimeout } from "./node-timers-promises.js";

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
