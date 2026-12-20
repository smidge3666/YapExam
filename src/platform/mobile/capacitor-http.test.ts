import { describe, expect, it, vi } from "vitest";
import { createCapacitorNativePlugin } from "./capacitor-native-plugin.js";
import { bytes, base64, status, tick, fixture } from "./test-support/capacitor-drivers.js";

describe("Capacitor native HTTP", () => {
  it("returns headers before body, reads only on demand and never eagerly buffers the SSE body", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const pending = native.httpOpen(new Request("https://example.invalid/stream", { method: "POST", body: "test", redirect: "error" }));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledOnce());
    const request = f.rpc.httpOpen.mock.calls[0]![0];
    expect(request.body).toBe("dGVzdA==");
    f.emit("http:headers", { id: request.id, ...status });
    const response = await pending;
    expect(response.status).toBe(200);
    expect(response.headers.get("x-test")).toBe("first, second");
    expect(f.rpc.httpPull).not.toHaveBeenCalled();
    const reader = response.body!.getReader();
    const read = reader.read();
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledWith({ id: request.id }));
    f.emit("http:chunk", { id: "other", data: base64 });
    f.emit("http:chunk", { id: request.id, data: base64 });
    expect(await read).toEqual({ done: false, value: bytes });
    expect(f.rpc.httpPull).toHaveBeenCalledTimes(1);
    const last = reader.read();
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledTimes(2));
    f.emit("http:end", { id: request.id });
    expect(await last).toEqual({ done: true, value: undefined });
    await tick();
    expect(f.listenerCount()).toBe(0);
  });

  it("honors abort before admission and while waiting for headers", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const early = new AbortController(); early.abort();
    await expect(native.httpOpen(new Request("https://example.invalid", { signal: early.signal }))).rejects.toMatchObject({ name: "AbortError" });
    expect(f.rpc.httpOpen).not.toHaveBeenCalled();
    const controller = new AbortController();
    const open = native.httpOpen(new Request("https://example.invalid", { signal: controller.signal }));
    const failure = expect(open).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledOnce());
    controller.abort();
    await failure;
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id: f.rpc.httpOpen.mock.calls[0]![0].id });
    expect(f.listenerCount()).toBe(0);
  });

  it("aborts an outstanding pull after headers and cancels native calls when body is canceled", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const ctrl = new AbortController();
    const pending = native.httpOpen(new Request("https://example.invalid", { signal: ctrl.signal }));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(1));
    const id = f.rpc.httpOpen.mock.calls[0]![0].id;
    f.emit("http:headers", { id, ...status });
    const reader = (await pending).body!.getReader();
    const read = reader.read();
    const rejection = expect(read).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledTimes(1));
    ctrl.abort(); await rejection;
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id });
    const next = native.httpOpen(new Request("https://example.invalid"));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(2));
    const id2 = f.rpc.httpOpen.mock.calls[1]![0].id;
    f.emit("http:headers", { id: id2, ...status });
    await (await next).body!.cancel();
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id: id2 });
    expect(f.listenerCount()).toBe(0);
  });

  it("does not redundantly abort when native reports a terminal HTTP error", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const first = native.httpOpen(new Request("https://example.invalid"));
    const failure = expect(first).rejects.toThrow();
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(1));
    f.emit("http:error", { id: f.rpc.httpOpen.mock.calls[0]![0].id });
    await failure;
    const second = native.httpOpen(new Request("https://example.invalid"));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(2));
    const id = f.rpc.httpOpen.mock.calls[1]![0].id;
    f.emit("http:headers", { id, ...status });
    const reader = (await second).body!.getReader();
    const read = expect(reader.read()).rejects.toThrow();
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledWith({ id }));
    f.emit("http:error", { id });
    await read;
    expect(f.rpc.httpAbort).not.toHaveBeenCalled();
    expect(f.listenerCount()).toBe(0);
  });

  it("rejects redirects and insecure URLs, and handles bodyless responses", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    await expect(native.httpOpen(new Request("http://example.invalid"))).rejects.toThrow();
    expect(f.rpc.httpOpen).not.toHaveBeenCalled();
    const open = native.httpOpen(new Request("https://example.invalid", { redirect: "error" }));
    const rejection = expect(open).rejects.toThrow();
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledOnce());
    const id = f.rpc.httpOpen.mock.calls[0]![0].id;
    f.emit("http:headers", { id, status: 302, statusText: "Found", headers: { location: ["https://other.invalid"] } });
    await rejection;
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id });
    const empty = native.httpOpen(new Request("https://example.invalid", { method: "HEAD" }));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(2));
    f.emit("http:headers", { id: f.rpc.httpOpen.mock.calls[1]![0].id, status: 204, statusText: "No Content", headers: {} });
    expect((await empty).body).toBeNull();
    expect(f.listenerCount()).toBe(0);
  });
});
