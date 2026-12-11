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
    expect(handshake.acknowledge({}, id, "saved")).toBe(false);
    expect(handshake.acknowledge(target, "old", "saved")).toBe(false);
    expect(handshake.acknowledge(target, id, "timeout" as never)).toBe(false);
    expect(handshake.acknowledge(target, id, "saved")).toBe(true);
    expect(await result).toBe("saved");
    expect(handshake.acknowledge(target, id, "saved")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("reports write failure and busy distinctly and allows a new request", async () => {
    const handshake = new DraftCloseHandshake<object>(), target = {}, send = vi.fn();
    const result = handshake.request(target, send);
    expect(handshake.acknowledge(target, send.mock.calls[0]![0], "failed")).toBe(true);
    expect(await result).toBe("failed");
    const busy = handshake.request(target, send);
    expect(handshake.acknowledge(target, send.mock.calls[1]![0], "busy")).toBe(true);
    expect(await busy).toBe("busy");
    const retry = handshake.request(target, send);
    expect(handshake.acknowledge(target, send.mock.calls[2]![0], "saved")).toBe(true);
    expect(await retry).toBe("saved");
  });
  it("bounds an unresponsive renderer and ignores its late reply", async () => {
    vi.useFakeTimers();
    const handshake = new DraftCloseHandshake<object>(100), target = {}, send = vi.fn();
    const result = handshake.request(target, send);
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toBe("timeout");
    expect(handshake.acknowledge(target, send.mock.calls[0]![0], "saved")).toBe(false);
    expect(await handshake.request(target, () => { throw Error("crashed"); })).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
  });
});
