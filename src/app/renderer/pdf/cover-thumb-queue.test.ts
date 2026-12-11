import { describe, expect, it, vi } from "vitest";
import type { CoverAddress } from "@shared/cover-preview.js";
import { CoverThumbQueue } from "./cover-thumb-queue.js";
import { SlotReaders } from "./slot-readers.js";

const address = (sessionId: string): CoverAddress => ({ subjectId: "subject", sessionId, sha256: "a".repeat(64) });
const bytes = () => new Uint8Array([1, 2, 3]).buffer;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function setup(limit = 32) {
  const slots = new SlotReaders();
  let next = 0;
  const deps = {
    slots, read: vi.fn(async (_a: CoverAddress): Promise<ArrayBuffer | null> => null),
    render: vi.fn(async (_a: CoverAddress) => bytes()),
    save: vi.fn(async (_a: CoverAddress, _bytes: ArrayBuffer) => true),
    url: vi.fn((_bytes: ArrayBuffer) => `blob:${++next}`), revoke: vi.fn(),
  };
  const queue = new CoverThumbQueue(deps, limit);
  return { queue, deps, slots };
}

describe("sidebar cover thumbnail queue", () => {
  it("renders only subscribed misses, serializes renders, and skips offscreen queued rows", async () => {
    const { queue, deps } = setup();
    const first = deferred<ArrayBuffer>();
    deps.render.mockImplementationOnce(() => first.promise);
    const a = vi.fn(), b = vi.fn(), c = vi.fn();
    queue.watch(address("a"), a);
    const unwatchB = queue.watch(address("b"), b);
    queue.watch(address("c"), c);
    unwatchB();
    await vi.waitFor(() => expect(deps.render).toHaveBeenCalledTimes(1));
    expect(deps.render).toHaveBeenCalledWith(address("a"));
    first.resolve(bytes());
    await vi.waitFor(() => expect(c).toHaveBeenLastCalledWith("blob:2"));
    expect(deps.render.mock.calls.map(([x]) => x.sessionId)).toEqual(["a", "c"]);
    expect(deps.read.mock.calls.map(([x]) => x.sessionId)).toEqual(["a", "c"]);
    expect(a).toHaveBeenLastCalledWith("blob:1");
  });

  it("joins an active thumbnail save before slot mutation", async () => {
    const { queue, deps, slots } = setup();
    const saved = deferred<boolean>();
    deps.save.mockImplementationOnce(() => saved.promise);
    const listener = vi.fn();
    queue.watch(address("a"), listener);
    await vi.waitFor(() => expect(deps.save).toHaveBeenCalledTimes(1));
    const mutate = vi.fn(async () => queue.forget("subject", "a"));
    const removing = slots.withClosed("subject/a/question", mutate);
    expect(mutate).not.toHaveBeenCalled();
    saved.resolve(true);
    await removing;
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(deps.url).not.toHaveBeenCalled();
    expect(listener).toHaveBeenLastCalledWith(null);
  });

  it("revokes unpinned LRU URLs, avoids PDF rendering for disk hits, and reloads after clear", async () => {
    const { queue, deps } = setup(1);
    deps.read.mockResolvedValue(bytes());
    const a = vi.fn(), b = vi.fn();
    const stopA = queue.watch(address("a"), a);
    await vi.waitFor(() => expect(a).toHaveBeenLastCalledWith("blob:1"));
    stopA();
    queue.watch(address("b"), b);
    await vi.waitFor(() => expect(b).toHaveBeenLastCalledWith("blob:2"));
    expect(deps.revoke).toHaveBeenCalledWith("blob:1");
    expect(deps.render).not.toHaveBeenCalled();
    await queue.suspend();
    expect(deps.revoke).toHaveBeenCalledWith("blob:2");
    expect(b).toHaveBeenLastCalledWith(undefined);
    deps.read.mockResolvedValue(null);
    queue.resume();
    await vi.waitFor(() => expect(b).toHaveBeenLastCalledWith("blob:3"));
    expect(deps.render).toHaveBeenCalledWith(address("b"));
  });

  it("drains an in-flight render before cache clear and does not save its invalidated result", async () => {
    const { queue, deps } = setup();
    const render = deferred<ArrayBuffer>();
    deps.render.mockImplementationOnce(() => render.promise);
    const a = vi.fn();
    queue.watch(address("a"), a);
    await vi.waitFor(() => expect(deps.render).toHaveBeenCalledTimes(1));
    const suspended = queue.suspend();
    render.resolve(bytes());
    await suspended;
    expect(deps.save).not.toHaveBeenCalled();
    queue.resume();
    await vi.waitFor(() => expect(a).toHaveBeenLastCalledWith("blob:1"));
    expect(deps.save).toHaveBeenCalledTimes(1);
  });

  it("retries a visible row after a temporary slot barrier releases", async () => {
    const { queue, deps, slots } = setup();
    const mutation = deferred<void>();
    const started = vi.fn(() => mutation.promise);
    const blocked = slots.withClosed("subject/a/question", started);
    await vi.waitFor(() => expect(started).toHaveBeenCalled());
    const listener = vi.fn();
    queue.watch(address("a"), listener);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(deps.read).not.toHaveBeenCalled();
    expect(listener).toHaveBeenLastCalledWith(undefined);
    mutation.resolve();
    await blocked;
    await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith("blob:1"));
  });

  it("uses an opportunistic viewer capture without opening another PDF and releases its canvas", async () => {
    const { queue, deps } = setup();
    const drawImage = vi.fn();
    const canvas = {
      width: 0, height: 0,
      getContext: () => ({ fillStyle: "", fillRect: vi.fn(), drawImage }),
      toBlob: (callback: (blob: Blob) => void) => callback(new Blob([bytes()], { type: "image/png" })),
    };
    const source = { width: 800, height: 400 } as HTMLCanvasElement;
    vi.stubGlobal("document", { createElement: () => canvas });
    try {
      queue.capture(address("a"), source);
      expect(drawImage).toHaveBeenCalledWith(source, 0, 0, 360, 180);
      const listener = vi.fn();
      queue.watch(address("a"), listener);
      await vi.waitFor(() => expect(canvas.width).toBe(0));
      expect(canvas.height).toBe(0);
      expect(listener).toHaveBeenLastCalledWith("blob:1");
      expect(deps.render).not.toHaveBeenCalled();
      expect(deps.save).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});
