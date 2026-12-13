import { describe, expect, it, vi } from "vitest";
import { SlotReaders } from "./slot-readers.js";

const question = "subject/session/question";
const scheme = "subject/session/scheme";

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

describe("PDF slot removal barrier", () => {
  it("joins both readers, rejects new opens during unlink and does not close the other slot", async () => {
    const slots = new SlotReaders();
    const viewer = barrier();
    const analysis = barrier();
    const unlink = barrier();
    const mutating = barrier();
    const viewerClose = vi.fn(() => viewer.wait);
    const analysisClose = vi.fn(() => analysis.wait);
    const otherClose = vi.fn();
    const scheduledClose = slots.register(question, viewerClose)!;
    slots.register(question, analysisClose);
    slots.register(scheme, otherClose);
    void scheduledClose(); // e.g. a lazy viewer already unmounting
    const mutate = vi.fn(async () => { mutating.release(); await unlink.wait; return 42; });
    const result = slots.withClosed(question, mutate);
    expect(slots.register(question, vi.fn())).toBeNull();
    await expect(slots.withClosed(question, vi.fn())).rejects.toThrow("already in progress");
    expect(viewerClose).toHaveBeenCalledTimes(1);
    expect(analysisClose).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
    viewer.release();
    await scheduledClose();
    expect(mutate).not.toHaveBeenCalled();
    analysis.release();
    await mutating.wait;
    expect(slots.register(question, vi.fn())).toBeNull();
    expect(otherClose).not.toHaveBeenCalled();
    unlink.release();
    await expect(result).resolves.toBe(42);
    expect(slots.register(question, vi.fn())).not.toBeNull();
  });

  it("never unlinks after failed teardown, including a repeated Remove", async () => {
    const slots = new SlotReaders();
    const close = vi.fn(() => Promise.reject(new Error("worker failure")));
    slots.register(question, close);
    const unlink = vi.fn();
    await expect(slots.withClosed(question, unlink)).rejects.toThrow("did not release");
    await expect(slots.withClosed(question, unlink)).rejects.toThrow("did not release");
    expect(close).toHaveBeenCalledTimes(1);
    expect(unlink).not.toHaveBeenCalled();
  });

  it("holds both session slots throughout a whole-session mutation and refuses deletion if either slot fails", async () => {
    const slots = new SlotReaders();
    const other = vi.fn();
    slots.register("subject/other/question", other);
    const closeQuestion = vi.fn();
    const closeScheme = vi.fn();
    slots.register(question, closeQuestion);
    slots.register(scheme, closeScheme);
    const mutate = vi.fn(async () => {
      expect(slots.isBlocked(question)).toBe(true);
      expect(slots.isBlocked(scheme)).toBe(true);
      expect(slots.register(question, vi.fn())).toBeNull();
      expect(slots.register(scheme, vi.fn())).toBeNull();
      return "deleted";
    });
    await expect(slots.withSessionClosed("subject", "session", mutate)).resolves.toBe("deleted");
    expect(closeQuestion).toHaveBeenCalledOnce();
    expect(closeScheme).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
    for (const failedKey of [question, scheme]) {
      const failing = new SlotReaders();
      const unlink = vi.fn();
      failing.register(failedKey, () => { throw Error("synthetic teardown failure"); });
      await expect(failing.withSessionClosed("subject", "session", unlink)).rejects.toThrow("did not release");
      await expect(failing.withSessionClosed("subject", "session", unlink)).rejects.toThrow("did not release");
      expect(unlink).not.toHaveBeenCalled();
      expect(failing.isBlocked(question)).toBe(false);
      expect(failing.isBlocked(scheme)).toBe(false);
    }
  });

  it("blocks and closes both slots together, joining even a slower sibling after failure", async () => {
    const slots = new SlotReaders();
    const pending = barrier(), started = barrier();
    slots.register(question, async () => { await pending.wait; });
    slots.register(scheme, () => { started.release(); throw Error("failed"); });
    const mutate = vi.fn();
    const result = slots.withSessionClosed("subject", "session", mutate);
    expect(slots.isBlocked(scheme)).toBe(true);
    await started.wait;
    expect(slots.isBlocked(question)).toBe(true);
    pending.release();
    await expect(result).rejects.toThrow("did not release");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("permits a new reader after the authoritative mutation fails", async () => {
    const slots = new SlotReaders();
    slots.register(scheme, vi.fn());
    await expect(slots.withClosed(scheme, async () => { throw new Error("file busy"); })).rejects.toThrow("file busy");
    expect(slots.register(scheme, vi.fn())).not.toBeNull();
  });
});
