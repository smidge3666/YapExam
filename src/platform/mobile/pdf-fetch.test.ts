import { describe, expect, it, vi } from "vitest";
import { fsError, MemoryMobileFsBackend, MOBILE_DATA_ROOT, type MobileFsBackend, type MobileFsMetadata } from "./fs-backend.js";
import { createMobileFetch } from "./globals.js";
import { mobilePdfPath } from "./pdf-fetch.js";

const subject = "a".repeat(32), session = "b".repeat(32);
const route = `/_yapexam_pdf/${subject}/${session}?slot=question`;
const path = `${MOBILE_DATA_ROOT}/subjects/${subject}/sessions/${session}/question.pdf`;
const bytes = Uint8Array.from({ length: 600_000 }, (_, i) => i % 251);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function fixture() {
  const fs = new MemoryMobileFsBackend();
  let dir = MOBILE_DATA_ROOT;
  for (const part of ["subjects", subject, "sessions", session]) {
    dir += "/" + part;
    fs.mkdir(dir, 0o700);
  }
  fs.writeFile(path, bytes, 0o600);
  fs.writeFile(dir + "/scheme.pdf", Uint8Array.of(9, 8, 7), 0o600);
  const read = vi.spyOn(fs as MobileFsBackend, "readRange");
  const stat = vi.spyOn(fs as MobileFsBackend, "stat");
  const whole = vi.spyOn(fs, "readFile");
  const httpOpen = vi.fn(async () => { throw new Error("provider HTTP forbidden"); });
  const web = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));
  const fetch = createMobileFetch({ httpOpen }, web, fs);
  return { fs, read, stat, whole, httpOpen, web, fetch };
}

describe("mobile PDF fetch recovery", () => {
  it("preserves a successful WebView range response without native reads", async () => {
    const f = fixture();
    const result = new Response(bytes.slice(0, 10), { status: 206, headers: { "Content-Type": "application/pdf" } });
    f.web.mockResolvedValue(result);
    const request = new Request("https://localhost" + route, { headers: { Range: "bytes=0-9" } });
    expect(await f.fetch(request)).toBe(result);
    expect(f.web).toHaveBeenCalledWith(request, undefined);
    expect(f.stat).not.toHaveBeenCalled();
  });
  it("streams the full PDF in bounded reads when WebView rejects", async () => {
    const f = fixture();
    const result = await f.fetch(route);
    expect(result.status).toBe(200);
    expect(result.url).toBe("https://localhost" + route);
    expect(result.headers.get("Content-Length")).toBe(String(bytes.length));
    expect(result.headers.get("Accept-Ranges")).toBe("bytes");
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(result.headers.get("Content-Type")).toBe("application/pdf");
    expect(f.read).not.toHaveBeenCalled();
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
    expect(f.read.mock.calls).toEqual([[path, 0, 262144], [path, 262144, 262144], [path, 524288, 75712]]);
    expect(f.whole).not.toHaveBeenCalled();
    expect(f.httpOpen).not.toHaveBeenCalled();
  });
  it.each([["bytes=2-7", 2, 7], ["bytes=599998-", 599998, 599999], ["bytes=-3", 599997, 599999], ["bytes=599998-900000", 599998, 599999]])(
    "serves range %s", async (range, start, end) => {
      const f = fixture();
      const result = await f.fetch(new URL("https://localhost" + route), { headers: { Range: range } });
      expect(result.status).toBe(206);
      expect(result.headers.get("Content-Range")).toBe(`bytes ${start}-${end}/${bytes.length}`);
      expect(result.headers.get("Content-Length")).toBe(String(end - start + 1));
      expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes.slice(start, end + 1));
      expect(f.read).toHaveBeenCalledExactlyOnceWith(path, start, end - start + 1);
    });
  it.each(["bytes=600000-", "bytes=5-2", "bytes=-0", "bytes=0-1,3-4", "bytes=-", "items=0-1"])("rejects invalid range %s", async range => {
    const f = fixture();
    const result = await f.fetch(route, { headers: { Range: range } });
    expect(result.status).toBe(416);
    expect(result.headers.get("Content-Range")).toBe("bytes */600000");
    expect(f.read).not.toHaveBeenCalled();
  });
  it("recovers the scheme slot from an unexpected HTML app shell", async () => {
    const f = fixture();
    const cancel = vi.fn();
    f.web.mockResolvedValue(new Response(new ReadableStream({ cancel }), { headers: { "Content-Type": "text/html" } }));
    const result = await f.fetch(route.replace("question", "scheme"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(Uint8Array.of(9, 8, 7));
    expect(f.httpOpen).not.toHaveBeenCalled();
  });
  it.each([400, 404, 416, 500])("never overrides WebView HTTP status %s", async status => {
    const f = fixture();
    const result = new Response(null, { status });
    f.web.mockResolvedValue(result);
    expect(await f.fetch(route)).toBe(result);
    expect(f.stat).not.toHaveBeenCalled();
  });
  it.each([route.replace(subject, "../" + subject), route.replace(subject, "%2e%2e"), route.replace("question", "other"), route + "&x=1", route + "\n", "http://localhost" + route])(
    "does not use native recovery for noncanonical URL %s", async invalid => {
      const f = fixture();
      expect(mobilePdfPath(invalid)).toBeUndefined();
      await expect(f.fetch(invalid)).rejects.toThrow("Failed to fetch");
      expect(f.stat).not.toHaveBeenCalled();
      expect(f.httpOpen).not.toHaveBeenCalled();
    });
  it("does not recover non-GET or PDF assets", async () => {
    const f = fixture();
    await expect(f.fetch(route, { method: "POST" })).rejects.toThrow("Failed to fetch");
    await expect(f.fetch("/pdf-assets/wasm/jbig2.wasm")).rejects.toThrow("Failed to fetch");
    expect(f.stat).not.toHaveBeenCalled();
    expect(f.httpOpen).not.toHaveBeenCalled();
  });
  it.each([false, true])("passes non-GET Request bodies untouched (init override: %s)", async override => {
    const f = fixture();
    const request = override
      ? new Request("https://localhost" + route)
      : new Request("https://localhost" + route, { method: "POST", body: "original PDF request" });
    const init = override ? { method: "post", body: "override PDF request" } : undefined;
    f.web.mockImplementationOnce(async (input, options) => {
      expect(input).toBe(request);
      expect(options).toBe(init);
      expect(request.bodyUsed).toBe(false);
      const body = new Request(input, options);
      expect(body.method).toBe("POST");
      expect(await body.text()).toBe(override ? "override PDF request" : "original PDF request");
      return new Response(null, { status: 400 });
    });
    expect((await f.fetch(request, init)).status).toBe(400);
    expect(f.stat).not.toHaveBeenCalled();
    expect(f.httpOpen).not.toHaveBeenCalled();
  });
  it.each([false, true])("aborts pending WebView fetch and disposes late completion (reject: %s)", async rejectLate => {
    const f = fixture();
    const late = deferred<Response>();
    const cancel = vi.fn();
    const abort = new AbortController();
    f.web.mockReturnValueOnce(late.promise);
    const pending = f.fetch(route, { signal: abort.signal });
    // Capture the rejection before the underlying transport settles.
    await vi.waitFor(() => expect(f.web).toHaveBeenCalledOnce());
    abort.abort();
    await expect(pending).rejects.toBe(abort.signal.reason);
    expect(abort.signal.reason).toMatchObject({ name: "AbortError" });
    expect(f.stat).not.toHaveBeenCalled();
    if (rejectLate) {
      late.reject(new TypeError("late WebView failure"));
      await Promise.resolve();
    } else {
      late.resolve(new Response(new ReadableStream({ cancel }), { headers: { "Content-Type": "application/pdf" } }));
      await vi.waitFor(() => expect(cancel).toHaveBeenCalledExactlyOnceWith(abort.signal.reason));
    }
    expect(f.stat).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.httpOpen).not.toHaveBeenCalled();
  });
  it.each([false, true])("aborts pending native stat before it settles (reject: %s)", async rejectLate => {
    const f = fixture();
    const metadata = f.fs.stat(path);
    f.stat.mockClear();
    const late = deferred<MobileFsMetadata>();
    const abort = new AbortController();
    f.stat.mockReturnValueOnce(late.promise);
    const pending = f.fetch(route, { signal: abort.signal });
    await vi.waitFor(() => expect(f.stat).toHaveBeenCalledOnce());
    abort.abort();
    await expect(pending).rejects.toBe(abort.signal.reason);
    expect(abort.signal.reason).toMatchObject({ name: "AbortError" });
    expect(f.read).not.toHaveBeenCalled();
    if (rejectLate) late.reject(fsError("EIO"));
    else late.resolve(metadata);
    await late.promise.catch(() => undefined);
    expect(f.read).not.toHaveBeenCalled();
  });
  it("rejects a pending range read immediately and ignores late native bytes", async () => {
    const f = fixture();
    const late = deferred<Uint8Array>();
    const abort = new AbortController();
    f.read.mockReturnValueOnce(late.promise);
    const reader = (await f.fetch(route, { signal: abort.signal })).body!.getReader();
    const pending = reader.read();
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledExactlyOnceWith(path, 0, 262144));
    abort.abort();
    await expect(pending).rejects.toBe(abort.signal.reason);
    expect(abort.signal.reason).toMatchObject({ name: "AbortError" });
    late.resolve(bytes.subarray(0, 262144));
    await late.promise;
    await expect(reader.read()).rejects.toBe(abort.signal.reason);
    expect(f.read).toHaveBeenCalledOnce();
  });
  it.each(["file", "directory"] as const)("rejects unusable native %s metadata with 404", async kind => {
    const f = fixture();
    f.stat.mockReturnValueOnce({ ...f.fs.stat(path), kind, size: kind === "file" ? 0 : 1024 });
    expect((await f.fetch(route)).status).toBe(404);
    expect(f.read).not.toHaveBeenCalled();
  });
  it("propagates unexpected native stat errors rather than hiding them as missing files", async () => {
    const f = fixture();
    const error = fsError("EIO");
    f.stat.mockRejectedValueOnce(error);
    await expect(f.fetch(route)).rejects.toBe(error);
    expect(f.read).not.toHaveBeenCalled();
  });
  it("keeps mixed WebView 200 and native 206 origins equal and returns exactly bounded chunks", async () => {
    const f = fixture();
    const url = "https://localhost" + route;
    const full = new Response(bytes, { headers: {
      "Content-Type": "application/pdf", "Content-Length": String(bytes.length), "Accept-Ranges": "bytes",
    } });
    Object.defineProperty(full, "url", { value: url });
    f.web.mockResolvedValueOnce(full);
    const initial = await f.fetch(url);
    expect(initial).toBe(full);
    expect(initial.status).toBe(200);
    expect(f.read).not.toHaveBeenCalled();
    // Model a native driver returning views into a larger backing buffer.
    f.read.mockImplementation((_path, offset, length) => bytes.subarray(offset, offset + length));
    const range = await f.fetch(url, { headers: { Range: "bytes=10-300000" } });
    expect(range.status).toBe(206);
    expect(range.headers.get("Content-Range")).toBe("bytes 10-300000/600000");
    expect(new URL(range.url).origin).toBe(new URL(initial.url).origin);
    const reader = range.body!.getReader();
    let offset = 10;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      expect(chunk.value.byteOffset).toBe(0);
      expect(chunk.value.byteLength).toBe(chunk.value.buffer.byteLength);
      expect(chunk.value).toEqual(bytes.slice(offset, offset + chunk.value.byteLength));
      offset += chunk.value.byteLength;
    }
    expect(offset).toBe(300001);
    expect(f.read.mock.calls).toEqual([[path, 10, 262144], [path, 262154, 37847]]);
    expect(f.whole).not.toHaveBeenCalled();
  });
  it.each(["ENOENT", "EACCES"])("fails closed when native stat returns %s", async code => {
    const f = fixture();
    f.stat.mockImplementationOnce(() => { throw fsError(code); });
    expect((await f.fetch(route)).status).toBe(404);
    expect(f.read).not.toHaveBeenCalled();
  });
  it("honors pre-abort and cancellation without additional reads", async () => {
    const f = fixture();
    const abort = new AbortController();
    abort.abort();
    await expect(f.fetch(route, { signal: abort.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(f.web).not.toHaveBeenCalled();
    const reader = (await f.fetch(route)).body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(f.read).toHaveBeenCalledOnce();
  });
  it("aborts the response body and rejects short native reads", async () => {
    const f = fixture();
    const abort = new AbortController();
    const reader = (await f.fetch(route, { signal: abort.signal })).body!.getReader();
    abort.abort();
    await expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
    expect(f.read).not.toHaveBeenCalled();
    f.read.mockReturnValueOnce(Uint8Array.of(1));
    await expect((await f.fetch(route)).arrayBuffer()).rejects.toThrow("Incomplete native PDF range");
  });
});
