import { Buffer as NodeBuffer } from "node:buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "./fs-backend.js";
import { createMobileFetch, installMobileGlobals } from "./globals.js";
import type { YapExamNativePlugin } from "./native-plugin.js";

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};

describe("mobile globals and native fetch", () => {
  let restore: (() => void) | undefined;
  afterEach(() => { restore?.(); restore = undefined; });

  it("installs an isolated process and Node-compatible base64url Buffer; restores originals", () => {
    const originalProcess = globalThis.process;
    const originalBuffer = globalThis.Buffer;
    const originalFetch = globalThis.fetch;
    const source = Uint8Array.of(0xfb, 0xff, 0xfe, 0x61);
    const expected = NodeBuffer.from(source).toString("base64url");
    let encoded: string, decoded: number[], encoding: boolean, length: number, isolated: unknown;
    restore = installMobileGlobals({ httpOpen: vi.fn(), loopbackListen: vi.fn() } as unknown as YapExamNativePlugin);
    try {
      isolated = globalThis.process;
      encoded = Buffer.from(source).toString("base64url");
      decoded = [...Buffer.from(expected, "base64url")];
      encoding = Buffer.isEncoding("BASE64URL");
      length = Buffer.byteLength(expected, "base64url");
    } finally {
      restore(); restore = undefined;
    }
    expect(isolated).toEqual({ pid: 1, env: {}, argv: [], versions: {} });
    expect(encoded).toBe(expected);
    expect(decoded).toEqual([...source]);
    expect(encoding).toBe(true);
    expect(length).toBe(NodeBuffer.byteLength(expected, "base64url"));
    expect(globalThis.process).toBe(originalProcess);
    expect(globalThis.Buffer).toBe(originalBuffer);
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it("keeps local WebView assets on WebView fetch and refuses insecure external URLs", async () => {
    const native = vi.fn();
    const web = vi.fn(async () => new Response("local"));
    const fetcher = createMobileFetch({ httpOpen: native }, web);
    for (const path of [
      "/_yapexam_pdf/subject/session?slot=question", "/pdf-assets/pdf.worker.mjs",
      "https://localhost/foo", "http://localhost/foo", "capacitor://localhost/foo", "blob:foo", "data:text/plain,x",
    ]) {
      expect(await (await fetcher(path)).text()).toBe("local");
    }
    expect(web).toHaveBeenCalledTimes(7);
    expect(native).not.toHaveBeenCalled();
    await expect(fetcher("http://example.invalid")).rejects.toThrow("Unsupported");
    expect(native).not.toHaveBeenCalled();
  });

  it("preserves custom headers, request body, status and incremental response chunks", async () => {
    const body = deferred<Uint8Array>();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const httpOpen = vi.fn(async (request: Request) => {
      expect(request.method).toBe("POST");
      expect(request.redirect).toBe("error");
      expect(request.headers.get("authorization")).toBe("Bearer synthetic");
      expect(await request.text()).toBe("request");
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) { stream = controller; controller.enqueue(Uint8Array.of(1, 2)); },
        async pull(controller) { controller.enqueue(await body.promise); controller.close(); },
      }), { status: 429, statusText: "Quota", headers: { "retry-after": "7", "content-type": "text/event-stream" } });
    });
    const fetcher = createMobileFetch({ httpOpen }, vi.fn());
    const response = await fetcher(new Request("https://example.invalid/api", {
      method: "POST", body: "request", headers: { authorization: "Bearer synthetic" },
    }));
    expect(response.status).toBe(429);
    expect(response.statusText).toBe("Quota");
    expect(response.headers.get("retry-after")).toBe("7");
    const reader = response.body!.getReader();
    expect(await reader.read()).toEqual({ done: false, value: Uint8Array.of(1, 2) });
    body.resolve(Uint8Array.of(3));
    expect(await reader.read()).toEqual({ done: false, value: Uint8Array.of(3) });
    expect(await reader.read()).toEqual({ done: true, value: undefined });
  });

  it("aborts pending opens promptly, cancels late bodies, and propagates body abort", async () => {
    const late = deferred<Response>();
    const cancelLate = vi.fn();
    const controller = new AbortController();
    const open = vi.fn(async () => late.promise);
    const fetcher = createMobileFetch({ httpOpen: open }, vi.fn());
    const pending = fetcher("https://example.invalid/api", { signal: controller.signal });
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    late.resolve(new Response(new ReadableStream({ cancel: cancelLate })));
    await vi.waitFor(() => expect(cancelLate).toHaveBeenCalledOnce());
    const preAborted = AbortSignal.abort();
    await expect(fetcher("https://example.invalid/api", { signal: preAborted })).rejects.toMatchObject({ name: "AbortError" });
    expect(open).toHaveBeenCalledOnce();

    const cancelStream = vi.fn();
    const response = new Response(new ReadableStream<Uint8Array>({ cancel: cancelStream }));
    const reading = new AbortController();
    const fetchBody = createMobileFetch({ httpOpen: async () => response }, vi.fn());
    const reader = (await fetchBody("https://example.invalid/api", { signal: reading.signal })).body!.getReader();
    const next = reader.read();
    reading.abort();
    await expect(next).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelStream).toHaveBeenCalledOnce();
  });

  it("refuses redirect responses and cancels bodies when consumers stop reading", async () => {
    const cancelRedirect = vi.fn();
    const redirect = new Response(new ReadableStream({ cancel: cancelRedirect }), {
      status: 302, headers: { location: "https://other.invalid" },
    });
    const fetcher = createMobileFetch({ httpOpen: async () => redirect }, vi.fn());
    await expect(fetcher("https://example.invalid/api", { redirect: "follow" })).rejects.toThrow("redirect");
    expect(cancelRedirect).toHaveBeenCalledOnce();
    const cancelStream = vi.fn();
    const response = new Response(new ReadableStream({ cancel: cancelStream }));
    const fetchBody = createMobileFetch({ httpOpen: async () => response }, vi.fn());
    await (await fetchBody("https://example.invalid/api")).body!.cancel("stop");
    expect(cancelStream).toHaveBeenCalledWith("stop");
  });
});

describe("browser fetch routing", () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    vi.stubGlobal("document", { documentElement: { dataset: { platform: "web" } } });
    vi.stubGlobal("location", new URL("https://pages.invalid/YapExam/app/"));
    const httpOpen = vi.fn(async () => new Response("provider"));
    const web = vi.fn(async () => new Response("asset"));
    const fs = new MemoryMobileFsBackend();
    return { fs, httpOpen, web, fetcher: createMobileFetch({ httpOpen }, web, fs) };
  }

  it("serves PDF ranges locally and never sends private paths to the static host", async () => {
    const { fs, fetcher, web, httpOpen } = setup();
    const subject = "a".repeat(32), session = "b".repeat(32);
    let path = MOBILE_DATA_ROOT;
    for (const part of ["subjects", subject, "sessions", session]) {
      path += "/" + part;
      fs.mkdir(path, 0o700);
    }
    fs.writeFile(path + "/question.pdf", Uint8Array.of(1, 2, 3), 0o600);
    const route = "/_yapexam_pdf/" + subject + "/" + session + "?slot=question";
    const response = await fetcher(route, { headers: { Range: "bytes=1-2" } });
    expect(response.status).toBe(206);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(Uint8Array.of(2, 3));
    await expect(fetcher(route + "x")).rejects.toThrow("Invalid local PDF");
    await expect(fetcher(route, { method: "POST" })).rejects.toThrow("Invalid local PDF");
    expect(web).not.toHaveBeenCalled();
    expect(httpOpen).not.toHaveBeenCalled();
  });

  it("only serves credential-free GETs under the app path and requires HTTPS for providers", async () => {
    const { fetcher, web, httpOpen } = setup();
    expect(await (await fetcher("./worker.js")).text()).toBe("asset");
    await expect(fetcher("../worker.js")).rejects.toThrow("Invalid static asset");
    await expect(fetcher("./worker.js", { method: "POST" })).rejects.toThrow("Invalid static asset");
    for (const key of ["Authorization", "X-Api-Key"]) {
      const request = new Request(new URL("./worker.js", location.href), { headers: { [key]: "fixture" } });
      await expect(fetcher(request)).rejects.toThrow("Invalid static asset");
    }
    await expect(fetcher("http://example.invalid/api")).rejects.toThrow("HTTPS required");
    expect(web).toHaveBeenCalledOnce();
    expect(httpOpen).not.toHaveBeenCalled();
    expect(await (await fetcher("https://example.invalid/api")).text()).toBe("provider");
    expect(httpOpen).toHaveBeenCalledOnce();
  });
});
