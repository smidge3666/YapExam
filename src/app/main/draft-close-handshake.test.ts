import { afterEach, describe, expect, it, vi } from "vitest";
import { DraftCloseHandshake } from "./draft-close-handshake.js";

afterEach(() => vi.useRealTimers());
describe("native draft close handshake", () => {
  it("waits for the matching trusted target and request, and coalesces simultaneous close and quit", async () => {
    vi.useFakeTimers();
    const handshake = new DraftCloseHandshake<object>(100);
    const target = {}, send = vi.fn();
    const result = handshake.request(target, send);
    expect(handshake.request(target, send)).toBe(result);
    expect(send).toHaveBeenCalledTimes(1);
    const id = send.mock.calls[0]![0];
    expect(handshake.acknowledge({}, id, true)).toBe(false);
    expect(handshake.acknowledge(target, "old", true)).toBe(false);
    expect(handshake.acknowledge(target, id, true)).toBe(true);
    expect(await result).toBe("saved");
    expect(handshake.acknowledge(target, id, true)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("reports write failure distinctly and allows a new request", async () => {
    const handshake = new DraftCloseHandshake<object>(), target = {}, send = vi.fn();
    const result = handshake.request(target, send);
    expect(handshake.acknowledge(target, send.mock.calls[0]![0], false)).toBe(true);
    expect(await result).toBe("failed");
    const retry = handshake.request(target, send);
    expect(handshake.acknowledge(target, send.mock.calls[1]![0], true)).toBe(true);
    expect(await retry).toBe("saved");
  });
  it("bounds an unresponsive renderer and ignores its late reply", async () => {
    vi.useFakeTimers();
    const handshake = new DraftCloseHandshake<object>(100), target = {}, send = vi.fn();
    const result = handshake.request(target, send);
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toBe("timeout");
    expect(handshake.acknowledge(target, send.mock.calls[0]![0], true)).toBe(false);
    expect(await handshake.request(target, () => { throw Error("crashed"); })).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
  });
});
