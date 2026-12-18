import { expect, it, vi } from "vitest";
import { TestDomEventTarget } from "./test-dom-event-target.js";

it("removes a listener only when the capture flag matches", () => {
  const target = new TestDomEventTarget();
  const listener = vi.fn();
  target.addEventListener("sample", listener, true);
  target.removeEventListener("sample", listener, false);
  target.dispatchEvent(new Event("sample"));
  expect(listener).toHaveBeenCalledTimes(1);
  target.removeEventListener("sample", listener, true);
  target.dispatchEvent(new Event("sample"));
  expect(listener).toHaveBeenCalledTimes(1);
});
