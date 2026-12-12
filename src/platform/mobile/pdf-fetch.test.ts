import { describe, expect, it, vi } from "vitest";
import { fsError, MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "./fs-backend.js";
import { createMobileFetch } from "./globals.js";
import { mobilePdfPath } from "./pdf-fetch.js";

const subject = "a".repeat(32), session = "b".repeat(32);
const route = `/_yapexam_pdf/${subject}/${session}?slot=question`;
const path = `${MOBILE_DATA_ROOT}/subjects/${subject}/sessions/${session}/question.pdf`;
const bytes = Uint8Array.from({ length: 600_000 }, (_, i) => i % 251);

function fixture() {
  const fs = new MemoryMobileFsBackend();
  let dir = MOBILE_DATA_ROOT;
  for (const part of ["subjects", subject, "sessions", session]) {
    dir += "/" + part;
    fs.mkdir(dir, 0o700);
  }
  fs.writeFile(path, bytes, 0o600);
  fs.writeFile(dir + "/scheme.pdf", Uint8Array.of(9, 8, 7), 0o600);
  const read = vi.spyOn(fs, "readRange");
  const stat = vi.spyOn(fs, "stat");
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
