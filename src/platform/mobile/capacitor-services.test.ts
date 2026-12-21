import { describe, expect, it, vi } from "vitest";
import { createCapacitorNativePlugin, sanitizeJsonFilename } from "./capacitor-native-plugin.js";
import { decodeBase64 } from "./capacitor-bridge.js";
import { MOBILE_DATA_ROOT } from "./fs-backend.js";
import { bytes, base64, status, deferred, tick, fixture } from "./test-support/capacitor-drivers.js";

describe("Capacitor speech", () => {
  it("reports upgrade status, preserves binary PCM, and confirms release before terminate resolves", async () => {
    const termination = deferred();
    const f = fixture({ speechTerminate: vi.fn(async () => termination.promise) });
    const native = createCapacitorNativePlugin(f.bridge);
    const events = { open: vi.fn(), message: vi.fn(), error: vi.fn(), close: vi.fn() };
    const conn = native.speechOpen("wss://example.invalid", { Authorization: "Token fixture" }, events);
    await vi.waitFor(() => expect(f.rpc.speechOpen).toHaveBeenCalledOnce());
    const id = f.rpc.speechOpen.mock.calls[0]![0].id;
    expect(f.rpc.speechOpen).toHaveBeenCalledWith({ id, url: "wss://example.invalid", headers: { Authorization: "Token fixture" } });
    f.emit("speech:open", { id, status: 101 });
    expect(events.open).toHaveBeenCalledWith(101);
    await conn.send(bytes.buffer);
    expect(f.rpc.speechSend).toHaveBeenCalledWith({ id, data: base64 });
    await conn.send("Finalize");
    expect(f.rpc.speechSend).toHaveBeenCalledWith({ id, text: "Finalize" });
    f.emit("speech:message", { id, data: base64 });
    expect(new Uint8Array(events.message.mock.calls[0]![0])).toEqual(bytes);
    f.emit("speech:message", { id, text: "transcript" });
    expect(events.message).toHaveBeenCalledWith("transcript");
    let done = false;
    const ended = conn.terminate().then(() => { done = true; });
    await tick();
    expect(done).toBe(false);
    expect(f.bridge.speechTerminate).toHaveBeenCalledWith({ id });
    f.emit("speech:close", { id, code: 1006 });
    expect(events.close).toHaveBeenCalledOnce();
    termination.resolve();
    await ended;
    expect(done).toBe(true);
    expect(f.listenerCount()).toBe(0);
  });

  it("reports rejected upgrade status and cancels a pending handshake", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const events = { open: vi.fn(), message: vi.fn(), error: vi.fn(), close: vi.fn() };
    native.speechOpen("wss://example.invalid", { Authorization: "Token fixture" }, events);
    await vi.waitFor(() => expect(f.rpc.speechOpen).toHaveBeenCalledTimes(1));
    const id = f.rpc.speechOpen.mock.calls[0]![0].id;
    f.emit("speech:error", { id, status: 401 });
    f.emit("speech:close", { id, code: 1006 });
    expect(events.error).toHaveBeenCalledWith(401);
    expect(events.close).toHaveBeenCalledWith(1006);
    const pending = native.speechOpen("wss://example.invalid", {}, events);
    await vi.waitFor(() => expect(f.rpc.speechOpen).toHaveBeenCalledTimes(2));
    const id2 = f.rpc.speechOpen.mock.calls[1]![0].id;
    await pending.terminate();
    expect(f.rpc.speechTerminate).toHaveBeenCalledWith({ id: id2 });
    expect(events.close).toHaveBeenCalledTimes(2);
    expect(f.listenerCount()).toBe(0);
  });
});

describe("Capacitor native credentials and pickers", () => {
  it("round-trips encrypted bytes without exposing a string blob to the core", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    expect(await native.credentials.describe()).toEqual({ available: true, weak: false, backend: "not_linux" });
    const { blob } = await native.credentials.encrypt("synthetic");
    expect(Buffer.isBuffer(blob)).toBe(true);
    expect(blob).toEqual(Buffer.from(bytes));
    expect(await native.credentials.decrypt(blob)).toEqual({ plaintext: "synthetic", shouldReEncrypt: false });
    expect(f.rpc.keystoreDecrypt).toHaveBeenCalledWith({ blob: base64 });
  });

  it("preserves the fixed Anki filename and raw package bytes across native chunks", async () => {
    const f = fixture();
    const sink = await createCapacitorNativePlugin(f.bridge).beginLogShare("YapExam.apkg");
    const bytes = new Uint8Array(256 * 1024 + 3).fill(255);
    bytes.set([80, 75, 0]);
    await sink.write(bytes);
    await sink.publish();
    expect(await sink.finish()).toBe("shared");
    expect(f.rpc.logShareBegin).toHaveBeenCalledWith({ defaultName: "YapExam.apkg" });
    const chunks = f.rpc.logShareWrite.mock.calls.map(([request]) => decodeBase64(request.base64));
    expect(chunks).toHaveLength(2);
    expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
  });

  it("sanitizes share names, accepts canonical PDF path and rejects unsafe native paths", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    expect(sanitizeJsonFilename("..")).toBe("export.json");
    expect(sanitizeJsonFilename("../unsafe/space name.JSON")).toBe("_unsafe_space_name.json");
    expect(sanitizeJsonFilename("a".repeat(200))).toBe("a".repeat(120) + ".json");
    const sink = await native.beginLogShare("../unsafe/space name.JSON");
    expect(f.rpc.logShareBegin).toHaveBeenCalledWith({ defaultName: "_unsafe_space_name.json" });
    // Split transport bytes even if a multibyte character spans a boundary.
    const source = "a".repeat(256 * 1024 - 1) + "化学";
    await sink.write(source);
    const chunks = f.rpc.logShareWrite.mock.calls.map(([request]) => {
      expect(request.id).toBe("log-share");
      const bytes = decodeBase64(request.base64);
      expect(bytes.length).toBeLessThanOrEqual(256 * 1024);
      return bytes;
    });
    expect(chunks).toHaveLength(2);
    expect(Buffer.concat(chunks).toString("utf8")).toBe(source);
    await sink.publish();
    expect(f.rpc.logSharePublish).toHaveBeenCalledWith({ id: "log-share" });
    expect(f.rpc.logShareFinish).not.toHaveBeenCalled();
    expect(await sink.finish()).toBe("shared");
    expect(f.rpc.logShareFinish).toHaveBeenCalledWith({ id: "log-share" });
    const picked = await native.pickPdfFile("question");
    const path = MOBILE_DATA_ROOT + "/.staged-picks/00000000-0000-4000-8000-000000000000.pdf";
    expect(picked).toEqual({ path, fileName: "Kertas Percubaan 化学.PDF", release: expect.any(Function) });
    if (!picked || typeof picked === "string") throw new Error("Expected a private pick");
    await picked.release?.();
    expect(f.rpc.fsRm).toHaveBeenCalledExactlyOnceWith({ path, recursive: false });
    const unsafe = createCapacitorNativePlugin(fixture({ pickPdfFile: async () => ({ path: "/escape", displayName: "valid.pdf" }) }).bridge);
    await expect(unsafe.pickPdfFile("scheme")).rejects.toThrow();
    await native.copyText("synthetic");
    expect(f.rpc.copyText).toHaveBeenCalledWith({ text: "synthetic" });
    await native.openExternalUrl("https://example.invalid");
    expect(f.rpc.openExternalUrl).toHaveBeenCalledWith({ url: "https://example.invalid" });
    await expect(native.openExternalUrl("https://user:secret@example.invalid")).rejects.toThrow();
  });

  it("sanitizes untrusted PDF display names independently of the staged path", async () => {
    const path = MOBILE_DATA_ROOT + "/.staged-picks/00000000-0000-4000-8000-000000000000.pdf";
    for (const [displayName, fileName] of [
      ["../unsafe\\name\u0000\n\u202e.pdf", "_unsafe_name___.pdf"],
      ["Trial Paper", "Trial Paper.pdf"],
      [".pdf", "scheme.pdf"],
      ["...", "scheme.pdf"],
      [null, "scheme.pdf"],
      ["📝".repeat(150) + ".pdf", "📝".repeat(120) + ".pdf"],
    ] as const) {
      const native = createCapacitorNativePlugin(fixture({ pickPdfFile: async () => ({ path, displayName }) }).bridge);
      await expect(native.pickPdfFile("scheme")).resolves.toEqual({ path, fileName, release: expect.any(Function) });
    }
    const cancelled = createCapacitorNativePlugin(fixture({ pickPdfFile: async () => ({ path: null, displayName: null }) }).bridge);
    await expect(cancelled.pickPdfFile("scheme")).resolves.toBeNull();
  });
});
