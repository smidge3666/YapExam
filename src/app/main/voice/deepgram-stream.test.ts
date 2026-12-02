import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { DeepgramStream, openSpeechSocket } from "./deepgram-stream.js";
import { VOICE_CONFIG as C } from "./voice-config.js";

function frame(op: number, data: Buffer | string, fin = true) {
  const bytes = Buffer.from(data);
  const header = bytes.length < 126 ? Buffer.from([0, bytes.length]) : Buffer.from([0, 126, bytes.length >> 8, bytes.length & 255]);
  header[0] = (fin ? 128 : 0) | op;
  return Buffer.concat([header, bytes]);
}
const final = (start: number, transcript: string, languages: string[], tags: (string | null)[], is_final = true) => JSON.stringify({
  type: "Results", start, is_final, speech_final: true, channel: { alternatives: [{ transcript, languages, words: tags.map((language, i) => ({
    word: transcript.split(" ")[i], language, start: start + i / 10, end: start + (i+1) / 10,
  })) }] },
});
const cleaners: (() => Promise<void>)[] = [];
afterEach(async () => { for (const clean of cleaners.splice(0)) await clean(); });

async function loopback(opts: { deny?: number; stall?: boolean; onBinary?: (bytes: Buffer) => void;
  onFinish?: (socket: Socket) => void; ignoreClose?: boolean } = {}) {
  const requests: IncomingMessage[] = [];
  const connections = new Set<Socket>();
  const server = createServer((_rq, res) => { res.writeHead(opts.deny ?? 500, { Connection: "close" }); res.end("synthetic provider body"); });
  server.on("connection", (socket: Socket) => {
    connections.add(socket); socket.once("close", () => connections.delete(socket));
  });
  server.on("upgrade", (req, raw) => {
    const socket = raw as Socket;
    requests.push(req);
    if (opts.deny) { socket.end(`HTTP/1.1 ${opts.deny} Denied\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); return; }
    if (opts.stall) return;
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let pending = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("end", () => socket.end());
    socket.on("data", (buf: Buffer) => {
      pending = Buffer.concat([pending, buf]);
      while (pending.length >= 6) {
        const tag = pending[1]! & 127;
        const offset = tag === 126 ? 4 : 2;
        if (pending.length < offset + 4) return;
        const length = tag === 126 ? pending.readUInt16BE(2) : tag;
        if (pending.length < offset + 4 + length) return;
        const data = Buffer.from(pending.subarray(offset + 4, offset + 4 + length));
        for (let i = 0; i < length; i++) data[i] = data[i]! ^ pending[offset + (i % 4)]!;
        const op = pending[0]! & 15;
        pending = pending.subarray(offset + 4 + length);
        if (op === 2) opts.onBinary?.(data);
        if (op === 1 && data.toString() === '{"type":"CloseStream"}') opts.onFinish?.(socket);
        if (op === 8 && !opts.ignoreClose) socket.end(frame(8, Buffer.from([3, 232])));
      }
    });
  });
  await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
  const port = (server.address() as { port: number }).port;
  cleaners.push(() => new Promise<void>(resolve => { for (const c of connections) c.destroy(); server.close(() => resolve()); }));
  return { requests, connections, socket: (url: URL, headers: Record<string, string>) => {
    const local = new URL(url.pathname + url.search, `ws://127.0.0.1:${port}`);
    return openSpeechSocket(local, headers);
  } };
}
const close1000 = frame(8, Buffer.from([3, 232]));
const limits = { ...C, connectMs: 500, drainMs: 80, closeMs: 80 };
const events = () => ({ transcript: vi.fn(), state: vi.fn() });
const code = (stream: DeepgramStream, code: string) => expect(stream.result).resolves.toMatchObject({ state: "failed", fault: { code } });

describe("Deepgram stream on loopback (native main-process WebSocket)", () => {
  it("sends header auth, explicit PCM profile and binary/control; keeps final evidence once across fragmented frames", async () => {
    const binary = vi.fn();
    const loop = await loopback({ onBinary: binary, onFinish: socket => {
      const a = final(0, "ayat campur", ["ms", "en"], ["ms", "en"]);
      const interim = final(0, "ayat", ["ms"], ["ms"], false);
      const b = final(1, "unknown", ["en"], [null]);
      socket.write(Buffer.concat([frame(1, interim), frame(1, a.slice(0, 32), false), frame(0, a.slice(32)), frame(1, a), frame(1, b), close1000]));
    } });
    const out = events();
    const stream = new DeepgramStream("nova-3-multilingual", "synthetic-auth-canary", out, loop.socket, limits);
    expect(await stream.ready).toBe(true);
    const request = loop.requests[0]!;
    expect(request.headers.authorization).toBe("Token synthetic-auth-canary");
    expect(request.url).not.toContain("synthetic-auth-canary");
    const parsed = new URL(request.url!, "http://127.0.0.1");
    expect(parsed.pathname).toBe("/v1/listen");
    expect(Object.fromEntries(parsed.searchParams)).toEqual({ model: "nova-3", language: "multi", channels: "1", encoding: "linear16", sample_rate: "16000", interim_results: "true" });
    stream.push(0, new Uint8Array([1, 2, 3, 4]).buffer);
    stream.finish(0);
    expect(await stream.result).toMatchObject({ state: "finished", segments: [
      { text: "ayat campur", language: null, words: [{ language: "ms" }, { language: "en" }] },
      { text: "unknown", language: null, words: [{ language: null }] },
    ] });
    expect(binary).toHaveBeenCalledWith(Buffer.from([1, 2, 3, 4]));
    expect(out.transcript).toHaveBeenCalledTimes(3);
    expect(out.state.mock.calls).toEqual([["listening"], ["finalizing"]]);
    expect(await stream.closed).toBe(true);
  });

  it.each([[401, E.VOICE_AUTH], [429, E.VOICE_QUOTA], [503, E.VOICE_SERVER]])("classifies an HTTP %s upgrade rejection without exposing provider details", async (deny, errorCode) => {
    const loop = await loopback({ deny });
    const stream = new DeepgramStream("nova-3-multilingual", "synthetic", events(), loop.socket, limits);
    expect(await stream.ready).toBe(false);
    await code(stream, errorCode);
    expect(await stream.closed).toBe(true);
  });

  it.each([["malformed", "{broken", E.VOICE_PROTOCOL], ["silence", null, E.VOICE_NO_SPEECH],
    ["only interim", final(0, "ayat", [], [null], false), E.VOICE_NO_SPEECH]])("rejects a %s result", async (_label, response, errorCode) => {
    const loop = await loopback({ onFinish: socket => {
      if (response) socket.write(frame(1, response));
      socket.write(close1000);
    } });
    const stream = new DeepgramStream("nova-3-multilingual", "synthetic", events(), loop.socket, limits);
    expect(await stream.ready).toBe(true);
    stream.finish(null);
    await code(stream, errorCode);
  });

  it("refuses a clean close with earlier finals but an unresolved trailing interim", async () => {
    const loop = await loopback({ onFinish: socket => socket.write(Buffer.concat([
      frame(1, final(0, "ayat", [], ["ms"])), frame(1, final(1, "unresolved", [], [null], false)), close1000,
    ])) });
    const stream = new DeepgramStream("nova-3-multilingual", "synthetic", events(), loop.socket, limits);
    expect(await stream.ready).toBe(true);
    stream.finish(null);
    await code(stream, E.VOICE_PROTOCOL);
  });

  it.each([["covering", 0.5, "finished"], ["short", 0.1, "failed"]])(
    "handles a %s empty final without accepting the tentative words", async (_case, duration, state) => {
      const span = (is_final: boolean, length: number, transcript: string) => JSON.stringify({
        type: "Results", start: 1, duration: length, is_final,
        channel: { alternatives: [{ transcript, words: transcript ? [{ word: transcript, start: 1, end: 1.2 }] : [] }] },
      });
      const loop = await loopback({ onFinish: socket => socket.write(Buffer.concat([
        frame(1, final(0, "ayat", ["ms"], ["ms"])), frame(1, span(false, 0.5, "maybe")),
        frame(1, span(true, duration, "")), frame(1, '{"type":"Metadata"}'), close1000,
      ])) });
      const out = events();
      const stream = new DeepgramStream("nova-3-multilingual", "synthetic", out, loop.socket, limits);
      expect(await stream.ready).toBe(true);
      stream.finish(null);
      if (state === "finished") {
        expect(await stream.result).toMatchObject({ state, segments: [{ text: "ayat" }] });
        expect(out.transcript).toHaveBeenLastCalledWith(expect.objectContaining({ text: "" }), true);
      } else await code(stream, E.VOICE_PROTOCOL);
    },
  );

  it("bounds handshake and final drain; force-releases a peer ignoring the WS close", async () => {
    const handshake = await loopback({ stall: true });
    const pending = new DeepgramStream("nova-3-multilingual", "synthetic", events(), handshake.socket, { ...limits, connectMs: 30 });
    await code(pending, E.VOICE_TIMEOUT);
    expect(await pending.closed).toBe(true);
    const drain = await loopback({ ignoreClose: true });
    const stream = new DeepgramStream("nova-3-multilingual", "synthetic", events(), drain.socket, limits);
    expect(await stream.ready).toBe(true);
    stream.finish(null);
    await code(stream, E.VOICE_TIMEOUT);
    expect(await stream.closed).toBe(true);
    await vi.waitFor(() => expect(drain.connections.size).toBe(0));
  });

  it.each([["gap", 1, 2, E.VOICE_PCM], ["odd", 0, 3, E.VOICE_PCM], ["oversize", 0, 32770, E.VOICE_PCM],
    ["backlog", 0, 32768, E.VOICE_BACKPRESSURE]])("refuses %s PCM without finalizing partial audio", async (_label, seq, bytes, errorCode) => {
    const loop = await loopback();
    const stream = new DeepgramStream("nova-3-multilingual", "synthetic", events(), loop.socket, limits);
    expect(await stream.ready).toBe(true);
    expect(() => stream.push(seq, new ArrayBuffer(bytes))).toThrow(expect.objectContaining({ code: errorCode }));
    await code(stream, errorCode);
  });

  it("ends the hold without a renderer stop and cancels an active capture without accepting late data", async () => {
    const loop = await loopback({ onFinish: s => s.write(Buffer.concat([frame(1, final(0, "ayat", [], ["ms"])), close1000])) });
    const stream = new DeepgramStream("nova-3-multilingual", "synthetic", events(), loop.socket, { ...limits, maxHoldMs: 15 });
    expect(await stream.ready).toBe(true);
    await expect(stream.result).resolves.toMatchObject({ state: "finished" });
    const cancelled = new DeepgramStream("nova-3-multilingual", "synthetic", events(), loop.socket, limits);
    expect(await cancelled.ready).toBe(true);
    cancelled.cancel();
    expect(() => cancelled.push(0, new ArrayBuffer(4))).toThrow();
    await expect(cancelled.result).resolves.toEqual({ state: "cancelled" });
  });
});
