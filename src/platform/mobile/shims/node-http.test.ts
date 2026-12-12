import { afterEach, describe, expect, it, vi } from "vitest";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import type { NativeLoopbackRequest, NativeLoopbackResponse } from "../native-plugin.js";
import { createServer, setMobileHttpPlugin } from "./node-http.js";
import type { startOAuthCallbackServer } from "../../../../node_modules/@earendil-works/pi-ai/dist/auth/oauth/callback-server.js";

function installFixture(setPlugin = setMobileHttpPlugin) {
  let handler!: (request: NativeLoopbackRequest) => Promise<NativeLoopbackResponse>;
  const close = vi.fn(async () => undefined);
  const closeAllConnections = vi.fn(async () => undefined);
  const loopbackListen = vi.fn(async (
    options: { port: number; host: "127.0.0.1" | "localhost" },
    callback: typeof handler,
  ) => {
    handler = callback;
    return { port: options.port || 43210, close, closeAllConnections };
  });
  const restore = setPlugin({ loopbackListen });
  return { restore, close, closeAllConnections, loopbackListen, redirect: (url: string, method = "GET") => handler({ method, url }) };
}

describe("mobile node:http loopback shim", () => {
  let restore: (() => void) | undefined;
  afterEach(() => { restore?.(); restore = undefined; });

  it.each([0, 1455, 1456, 53692])("binds requested port %s and closes native listener and connections", async port => {
    const f = installFixture(); restore = f.restore;
    const server = createServer((_req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("ok"); });
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
    expect(server.address()).toEqual({ address: "127.0.0.1", family: "IPv4", port: port || 43210 });
    expect(f.loopbackListen).toHaveBeenCalledWith({ port, host: "127.0.0.1" }, expect.any(Function));
    expect(await f.redirect("/")).toEqual({ status: 200, headers: { "content-type": "text/plain" }, body: "ok" });
    const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await closed;
    expect(server.address()).toBeNull();
    expect(f.close).toHaveBeenCalledOnce();
    expect(f.closeAllConnections).toHaveBeenCalledOnce();
  });

  it("rejects non-loopback hosts before native dispatch and preserves bind failure codes", async () => {
    const f = installFixture(); restore = f.restore;
    const server = createServer(() => undefined);
    for (const host of ["0.0.0.0", "::", "example.invalid", "127.0.0.2", "localhost.example.invalid"]) {
      expect(() => server.listen(0, host)).toThrow("EACCES");
    }
    expect(f.loopbackListen).not.toHaveBeenCalled();
    f.loopbackListen.mockRejectedValueOnce(Object.assign(new Error("in use"), { code: "EADDRINUSE" }));
    const error = new Promise<Error>(resolve => server.once("error", resolve));
    server.listen(1455, "localhost");
    await expect(error).resolves.toMatchObject({ code: "EADDRINUSE" });
    expect(server.address()).toBeNull();
  });

  it("runs Pi's actual OAuth callback exchange, rejecting wrong state and duplicate redirects", async () => {
    // Vitest externalizes the dependency, so a vi.mock("node:http") would
    // exercise the real Node server instead. Bundle the exact pinned module
    // with the same static alias as the browser build, in memory.
    const project = fileURLToPath(new URL("../../../../", import.meta.url));
    const shim = fileURLToPath(new URL("./node-http.ts", import.meta.url));
    const bundled = await build({
      stdin: {
        contents: 'export { startOAuthCallbackServer } from "./node_modules/@earendil-works/pi-ai/dist/auth/oauth/callback-server.js"; export { setMobileHttpPlugin } from "./src/platform/mobile/shims/node-http.ts";',
        resolveDir: project,
      },
      alias: { "node:http": shim },
      bundle: true, platform: "browser", format: "esm", write: false,
    });
    const dataUrl = "data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0]!.text).toString("base64");
    const actual = await import(/* @vite-ignore */ dataUrl) as {
      startOAuthCallbackServer: typeof startOAuthCallbackServer;
      setMobileHttpPlugin: typeof setMobileHttpPlugin;
    };
    const f = installFixture(actual.setMobileHttpPlugin); restore = f.restore;
    const complete = vi.fn(async (code: string) => ({ token: "synthetic:" + code }));
    const callback = await actual.startOAuthCallbackServer({
      providerName: "Fixture", host: "127.0.0.1", port: 0,
      path: "/callback", state: "expected", complete,
    });
    try {
      expect(callback.redirectUri).toBe("http://127.0.0.1:43210/callback");
      expect((await f.redirect("/callback?state=wrong&code=discarded")).status).toBe(400);
      expect(complete).not.toHaveBeenCalled();
      expect((await f.redirect("/other?state=expected&code=discarded")).status).toBe(404);
      expect((await f.redirect("/callback?state=expected&code=synthetic")).status).toBe(200);
      expect(await callback.wait()).toEqual({ token: "synthetic:synthetic" });
      expect((await f.redirect("/callback?state=expected&code=duplicate")).status).toBe(409);
      expect(complete).toHaveBeenCalledOnce();
    } finally {
      callback.close();
    }
    await vi.waitFor(() => expect(f.closeAllConnections).toHaveBeenCalledOnce());
    expect(f.close).toHaveBeenCalledOnce();
  });
});
