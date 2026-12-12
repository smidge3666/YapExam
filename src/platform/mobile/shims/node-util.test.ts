import { isDeepStrictEqual as nodeEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { isDeepStrictEqual } from "./node-util.js";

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
