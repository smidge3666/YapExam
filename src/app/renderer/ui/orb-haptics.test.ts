import { afterEach, expect, it, vi } from "vitest";
import { configureOrbHaptics, orbHaptic } from "./orb-haptics.js";

afterEach(() => configureOrbHaptics(undefined));

it("preserves tick and warning on partial adapters and tolerates missing native support", () => {
  const native = { tick: vi.fn(async () => {}), warning: vi.fn(async () => {}) };
  orbHaptic("success");
  configureOrbHaptics(native);
  for (const kind of ["success", "boundary", "error", "tick", "warning"] as const) orbHaptic(kind);
  expect(native.tick).toHaveBeenCalledOnce();
  expect(native.warning).toHaveBeenCalledOnce();
});

it("keeps synchronous failures and rejected notifications out of UI actions", () => {
  const reject = vi.fn(async () => { throw new Error("unavailable"); });
  configureOrbHaptics({ tick: reject, warning: reject, success: reject, error: reject, boundary() { throw new Error(); } });
  orbHaptic("success"); orbHaptic("error"); orbHaptic("boundary");
  expect(reject).toHaveBeenCalledTimes(2);
});
