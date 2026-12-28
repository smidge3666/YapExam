// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "../mobile/fs-backend.js";
import { browserDrivers } from "./drivers.js";

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("fixture")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the picker mounted until selection or cancellation and tolerates repeated release", async () => {
  const fs = new MemoryMobileFsBackend();
  const drivers = await browserDrivers(fs);
  const pending = drivers.pickPdfFile("question");
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.hidden).toBe(true);
  Object.defineProperty(input, "files", { value: [{ name: "paper.pdf", size: 1, arrayBuffer: async () => Uint8Array.of(5).buffer }] });
  input.dispatchEvent(new Event("change"));
  const file = await pending;
  expect(input.isConnected).toBe(false);
  expect(input.onchange).toBeNull();
  expect(input.oncancel).toBeNull();
  if (!file || typeof file === "string" || !file.release) throw new Error("Missing release");
  expect(fs.readFile(file.path)).toEqual(Uint8Array.of(5));
  await file.release();
  await file.release();
  expect(fs.readdir(MOBILE_DATA_ROOT)).toEqual([]);
  const cancel = drivers.pickPdfFile("scheme");
  document.querySelector("input")!.dispatchEvent(new Event("cancel"));
  expect(await cancel).toBeNull();
  expect(document.querySelector("input")).toBeNull();
});

it("labels JSON logs and binary Anki downloads correctly", async () => {
  const drivers = await browserDrivers(new MemoryMobileFsBackend());
  vi.useFakeTimers();
  const createObjectURL = vi.fn((_blob: Blob) => "blob:fixture");
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  for (const name of ["log.json", "cards.apkg"]) {
    const sink = await drivers.beginLogShare(name);
    await sink.write(Uint8Array.of(1));
    await sink.finish();
  }
  expect(createObjectURL.mock.calls.map(([blob]) => blob.type)).toEqual(["application/json", "application/octet-stream"]);
  vi.runAllTimers();
});

it("restricts HTTP transport to HTTPS and speech to authenticated Deepgram listen sockets", async () => {
  const drivers = await browserDrivers(new MemoryMobileFsBackend());
  await expect(drivers.httpOpen(new Request("http://example.invalid"))).rejects.toThrow("HTTPS required");
  expect(fetch).not.toHaveBeenCalled();
  const request = new Request("https://example.invalid");
  await drivers.httpOpen(request);
  expect(fetch).toHaveBeenCalledWith(request, expect.objectContaining({ redirect: "error", credentials: "omit" }));
  const socket = vi.fn(class {});
  vi.stubGlobal("WebSocket", socket);
  const events = { open: vi.fn(), close: vi.fn(), error: vi.fn(), message: vi.fn() };
  const listen = "wss://api.deepgram.com/v1/listen";
  const headers = { Authorization: "Token fixture" };
  for (const url of ["ws://api.deepgram.com/v1/listen", "wss://example.invalid/v1/listen", listen + "/other"]) {
    expect(() => drivers.speechOpen(url, headers, events)).toThrow("Unsupported speech");
  }
  expect(() => drivers.speechOpen(listen, { Authorization: "Bearer fixture" }, events)).toThrow("Unsupported speech");
  expect(socket).not.toHaveBeenCalled();
  drivers.speechOpen(listen, headers, events);
  expect(socket).toHaveBeenCalledWith(listen, ["token", "fixture"]);
});
