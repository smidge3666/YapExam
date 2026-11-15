import { describe, expect, it, vi } from "vitest";
import { providerErrorKindFromCause, providerErrorKindFromStatus } from "@shared/errors.js";
import { redact, redactString } from "./logger.js";

// Provider tests exercise the classification/redaction contract without making
// a network call. End-to-end discovery is scripts/smoke.mjs against a real
// local HTTP server.
describe("provider error classification", () => {
  it.each([
    [401, "unauthorized"], [403, "unauthorized"], [404, "unsupported"],
    [429, "rate_limited"], [500, "server"], [503, "server"], [400, "bad_response"],
  ] as const)("maps HTTP %s to %s", (status, expected) => {
    expect(providerErrorKindFromStatus(status)).toBe(expected);
  });

  it("maps abort to timeout and other failures to network", () => {
    expect(providerErrorKindFromCause(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBe("timeout");
    expect(providerErrorKindFromCause(new TypeError("fetch failed"))).toBe("network");
  });
});

describe("log redaction", () => {
  it("redacts key-shaped values", () => {
    expect(redactString("request key sk-test-secret-123456")).not.toContain("sk-test-secret");
    expect(redactString("Authorization: Bearer very-secret-token-123")).not.toContain("very-secret-token");
  });

  it("redacts secret fields recursively", () => {
    const result = redact({ label: "safe", apiKey: "sk-test-secret-123456", nested: { authorization: "Bearer secret" } });
    expect(result).toEqual({ label: "safe", apiKey: "[REDACTED]", nested: { authorization: "[REDACTED]" } });
  });
});
