import { expect, it, vi } from "vitest";
import { TestDomEventTarget } from "./test-dom-event-target.js";

it.each([true, { capture: true, passive: false }])("matches capture when registered with %j", options => {
  const target = new TestDomEventTarget();
  const listener = vi.fn();
  target.addEventListener("sample", listener, options);
  target.removeEventListener("sample", listener, false);
  target.dispatchEvent(new Event("sample"));
  expect(listener).toHaveBeenCalledTimes(1);
  target.removeEventListener("sample", listener, true);
  target.dispatchEvent(new Event("sample"));
  expect(listener).toHaveBeenCalledTimes(1);
});
