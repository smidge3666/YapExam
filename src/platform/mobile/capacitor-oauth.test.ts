import { describe, expect, it, vi } from "vitest";
import { createCapacitorNativePlugin } from "./capacitor-native-plugin.js";
import { createServer, setMobileHttpPlugin } from "./shims/node-http.js";
import { status, deferred, tick, fixture } from "./test-support/capacitor-drivers.js";

describe("Capacitor OAuth", () => {
  it("maps ephemeral port and request/response; waits for response flush before closing both connections and listener", async () => {
    const write = deferred();
    const respond = vi.fn(async () => write.promise);
    const f = fixture({ loopbackRespond: respond });
    const native = createCapacitorNativePlugin(f.bridge);
    const server = await native.loopbackListen({ host: "localhost", port: 0 }, async req => ({ status: 200, headers: { "x-test": ["1", "2"] }, body: req.url }));
    const id = f.rpc.loopbackListen.mock.calls[0]![0].id;
    expect(server.port).toBe(48001);
    expect(f.rpc.loopbackListen).toHaveBeenCalledWith({ id, host: "localhost", port: 0 });
    f.emit("loopback:request", { id, requestId: "request", method: "GET", url: "/callback?code=fixture" });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ id, requestId: "request", status: 200, headers: { "x-test": ["1", "2"] }, body: "/callback?code=fixture" }));
    const drop = server.closeAllConnections();
    const close = server.close();
    await tick();
    expect(f.rpc.loopbackClose).not.toHaveBeenCalled();
    expect(f.rpc.loopbackCloseAllConnections).not.toHaveBeenCalled();
    write.resolve();
    await Promise.all([drop, close]);
    expect(f.rpc.loopbackClose).toHaveBeenCalledWith({ id });
    expect(f.rpc.loopbackCloseAllConnections).toHaveBeenCalledWith({ id });
    expect(f.listenerCount()).toBe(0);
  });

  it("preserves the Phase 2 Node loopback shim's response-end then close sequence", async () => {
    const f = fixture();
    const restore = setMobileHttpPlugin(createCapacitorNativePlugin(f.bridge));
    try {
      const ready = deferred(), closed = deferred();
      const server = createServer((_req, response) => {
        response.writeHead(200).end("success");
        server.close(() => closed.resolve());
        server.closeAllConnections();
      });
      server.listen(0, "127.0.0.1", () => ready.resolve());
      await ready.promise;
      const id = f.rpc.loopbackListen.mock.calls[0]![0].id;
      f.emit("loopback:request", { id, requestId: "request", method: "GET", url: "/" });
      await closed.promise;
      expect(f.rpc.loopbackRespond).toHaveBeenCalledWith({ id, requestId: "request", status: 200, headers: {}, body: "success" });
      expect(f.rpc.loopbackRespond.mock.invocationCallOrder[0]).toBeLessThan(f.rpc.loopbackClose.mock.invocationCallOrder[0]!);
    } finally { restore(); }
  });

});
