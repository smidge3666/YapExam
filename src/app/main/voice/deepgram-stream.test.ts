import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { DeepgramStream, WarmDeepgramStream, openSpeechSocket } from "./deepgram-stream.js";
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

/** Deterministic peer for timer and ordering tests; no provider traffic. */
class FakeSpeechSocket extends EventTarget {
  readyState = 0;
  bufferedAmount = 0;
  send = vi.fn<(data: string | ArrayBuffer) => void>();
  close = vi.fn(() => { this.readyState = 2; });
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
  peerClose(code = 1000) {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }
  message(data: string) { this.dispatchEvent(new MessageEvent("message", { data })); }
}

const markedFinal = (start: number, text: string) => JSON.stringify({
  ...JSON.parse(final(start, text, ["en"], text ? ["en"] : [])),
  from_finalize: true,
});
const warmLimits = { ...limits, keepAliveMs: 50, idleSleepMs: 500, maxUtteranceMs: 200, maxSessionMs: 2000 };
function warm(overrides: Partial<Record<keyof typeof warmLimits, number>> = {}) {
  const ws = new FakeSpeechSocket();
  const events = { transcript: vi.fn(), sessionState: vi.fn() };
  const dispose = vi.fn();
  const terminate = vi.fn();
  const stream = new WarmDeepgramStream("nova-3-multilingual", "synthetic", events,
    () => ({ ws: ws as unknown as WebSocket, status: () => undefined, dispose, terminate }), { ...warmLimits, ...overrides });
  return { stream, ws, events, dispose, terminate };
}

describe("session-warm Deepgram stream", () => {
  afterEach(() => vi.useRealTimers());

  it("sends only KeepAlive while idle, pauses it while streaming, then sleeps and verifies release", async () => {
    vi.useFakeTimers();
    const { stream, ws, events, dispose } = warm();
    ws.open();
    expect(await stream.ready).toBe(true);
    vi.advanceTimersByTime(100);
    expect(ws.send.mock.calls).toEqual([['{"type":"KeepAlive"}'], ['{"type":"KeepAlive"}']]);
    const result = stream.startUtterance("a");
    const pcm = new ArrayBuffer(4);
    stream.push("a", 0, pcm);
    vi.advanceTimersByTime(100);
    expect(ws.send.mock.calls.at(-1)).toEqual([pcm]);
    expect(stream.cutUtterance("a", 0, "commit")).toBe(result);
    expect(ws.send.mock.calls.at(-1)).toEqual(['{"type":"Finalize"}']);
    ws.message(markedFinal(0, "one"));
    expect(await result).toMatchObject({ state: "finished", segments: [{ text: "one" }] });
    expect(ws.readyState).toBe(1);
    vi.advanceTimersByTime(500);
    expect(ws.send.mock.calls.at(-1)).toEqual(['{"type":"CloseStream"}']);
    ws.peerClose();
    expect(await stream.closed).toBe(true);
    expect(events.sessionState.mock.calls).toEqual([["warm", null], ["streaming", null], ["warm", null], ["sleeping", null]]);
    expect(dispose).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("routes multiple outstanding Finalize boundaries in FIFO order while next PCM streams immediately", async () => {
    vi.useFakeTimers();
    const { stream, ws, events } = warm({ maxSessionMs: C.maxSessionMs });
    ws.open();
    const a = stream.startUtterance("a");
    stream.push("a", 0, new ArrayBuffer(4));
    stream.cutUtterance("a", 0, "commit", "b");
    const b = stream.resultFor("b");
    stream.push("b", 0, new ArrayBuffer(4));
    stream.cutUtterance("b", 0, "commit", "c");
    const c = stream.resultFor("c");
    stream.push("c", 0, new ArrayBuffer(4));
    ws.message(final(121, "first", ["en"], ["en"]));
    ws.message(markedFinal(121.2, ""));
    ws.message(markedFinal(122, "second"));
    ws.message(final(123, "third", ["en"], ["en"], false));
    stream.cutUtterance("c", 0, "commit");
    ws.message(markedFinal(123, "third"));
    expect(await a).toMatchObject({ state: "finished", segments: [{ text: "first" }] });
    expect(await b).toMatchObject({ state: "finished", segments: [{ text: "second" }] });
    expect(await c).toMatchObject({ state: "finished", segments: [{ text: "third" }] });
    expect(events.transcript.mock.calls.map(([id, segment, isFinal]) => [id, segment.text, isFinal])).toEqual([
      ["a", "first", true], ["b", "second", true], ["c", "third", false], ["c", "third", true],
    ]);
    expect(ws.send.mock.calls.filter(([data]) => data === '{"type":"Finalize"}')).toHaveLength(3);
    stream.close("leave");
    ws.peerClose();
  });

  it("discards delayed cancelled audio until its marker and handles empty takes without a boundary", async () => {
    vi.useFakeTimers();
    const { stream, ws, events } = warm();
    ws.open();
    const empty = stream.startUtterance("empty");
    stream.cutUtterance("empty", null, "commit");
    expect(await empty).toEqual({ state: "empty" });
    expect(ws.send).not.toHaveBeenCalled();
    const a = stream.startUtterance("a");
    stream.push("a", 0, new ArrayBuffer(4));
    stream.cutUtterance("a", 0, "cancel");
    expect(await a).toEqual({ state: "cancelled" });
    const b = stream.startUtterance("b");
    stream.push("b", 0, new ArrayBuffer(4));
    ws.message(final(0, "discard", ["en"], ["en"]));
    ws.message(markedFinal(0.1, ""));
    stream.cutUtterance("b", 0, "commit");
    ws.message(markedFinal(0.2, "keep"));
    expect(await b).toMatchObject({ state: "finished", segments: [{ text: "keep" }] });
    expect(events.transcript.mock.calls.map(([id, segment]) => [id, segment.text])).toEqual([["b", "keep"]]);
    stream.close();
    ws.peerClose();
  });

  it("preserves confirmed finals on drain timeout and refuses ambiguous later frames", async () => {
    vi.useFakeTimers();
    const { stream, ws, events } = warm();
    ws.open();
    const a = stream.startUtterance("a");
    stream.push("a", 0, new ArrayBuffer(4));
    stream.cutUtterance("a", 0, "commit", "b");
    const b = stream.resultFor("b");
    stream.push("b", 0, new ArrayBuffer(4));
    ws.message(final(0, "confirmed", ["en"], ["en"]));
    vi.advanceTimersByTime(limits.drainMs);
    expect(await a).toMatchObject({ state: "finished", segments: [{ text: "confirmed" }] });
    expect(await b).toMatchObject({ state: "failed", fault: { code: E.VOICE_TIMEOUT } });
    ws.message(markedFinal(0.1, "late"));
    expect(events.transcript).toHaveBeenCalledOnce();
    ws.peerClose();
    expect(await stream.closed).toBe(true);
    expect(events.sessionState).toHaveBeenLastCalledWith("disconnected", E.VOICE_TIMEOUT);
  });

  it("auto-cuts long holds, fails pending takes on unexpected drops, and never reports unverified release", async () => {
    vi.useFakeTimers();
    const { stream, ws, events, terminate } = warm();
    ws.open();
    const a = stream.startUtterance("a");
    stream.push("a", 0, new ArrayBuffer(4));
    vi.advanceTimersByTime(warmLimits.maxUtteranceMs);
    expect(ws.send.mock.calls.at(-1)).toEqual(['{"type":"Finalize"}']);
    expect(stream.active).toBe(false);
    ws.message(markedFinal(0, "done"));
    expect(await a).toMatchObject({ state: "finished" });
    const b = stream.startUtterance("b");
    stream.push("b", 0, new ArrayBuffer(4));
    stream.cutUtterance("b", 0, "commit", "c");
    const c = stream.resultFor("c");
    ws.dispatchEvent(new Event("error"));
    expect(await b).toMatchObject({ state: "failed", fault: { code: E.VOICE_NETWORK } });
    expect(await c).toMatchObject({ state: "failed", fault: { code: E.VOICE_NETWORK } });
    vi.advanceTimersByTime(2 * limits.closeMs);
    expect(terminate).toHaveBeenCalledOnce();
    expect(await stream.closed).toBe(false);
    expect(events.sessionState).toHaveBeenLastCalledWith("disconnected", E.VOICE_NETWORK);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("settles a failed automatic cut and bounds the maximum session duration", async () => {
    vi.useFakeTimers();
    const { stream, ws } = warm();
    ws.open();
    const a = stream.startUtterance("a");
    stream.push("a", 0, new ArrayBuffer(4));
    ws.send.mockImplementationOnce(() => { throw new Error("synthetic send failure"); });
    vi.advanceTimersByTime(warmLimits.maxUtteranceMs);
    expect(await a).toMatchObject({ state: "failed", fault: { code: E.VOICE_NETWORK } });
    ws.peerClose();
    expect(await stream.closed).toBe(true);
    const second = warm({ maxSessionMs: 150 });
    second.ws.open();
    const b = second.stream.startUtterance("b");
    vi.advanceTimersByTime(150);
    expect(await b).toEqual({ state: "cancelled" });
    expect(second.ws.send).toHaveBeenLastCalledWith('{"type":"CloseStream"}');
    second.ws.peerClose();
    expect(await second.stream.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["mic_denied", E.VOICE_PERMISSION],
    ["device_lost", E.VOICE_DEVICE],
    ["error", E.VOICE_PCM],
  ] as const)("maps %s to a typed fault while preserving earlier committed cuts", async (reason, code) => {
    vi.useFakeTimers();
    const { stream, ws, events } = warm();
    ws.open();
    const a = stream.startUtterance("a");
    stream.push("a", 0, new ArrayBuffer(4));
    stream.cutUtterance("a", 0, "commit", "b");
    const b = stream.resultFor("b");
    stream.push("b", 0, new ArrayBuffer(4));
    stream.close(reason);
    expect(await b).toMatchObject({ state: "failed", fault: { code } });
    expect(stream.fault?.code).toBe(code);
    expect(ws.send.mock.calls.at(-1)).toEqual(['{"type":"CloseStream"}']);
    ws.message(markedFinal(0, "committed"));
    ws.message(final(1, "abandoned", ["en"], ["en"]));
    expect(await a).toMatchObject({ state: "finished", segments: [{ text: "committed" }] });
    expect(events.transcript).toHaveBeenCalledTimes(1);
    ws.peerClose();
    expect(await stream.closed).toBe(true);
    expect(events.sessionState).toHaveBeenLastCalledWith("disconnected", code);
    expect(events.sessionState.mock.calls.filter(([state]) => state === "disconnected")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not report a deliberately aborted handshake as a provider fault", async () => {
    vi.useFakeTimers();
    const { stream, ws, events } = warm();
    stream.close("leave");
    ws.dispatchEvent(new Event("error"));
    ws.peerClose(1006);
    expect(await stream.ready).toBe(false);
    expect(await stream.closed).toBe(true);
    expect(stream.fault).toBeUndefined();
    expect(events.sessionState.mock.calls).toEqual([["sleeping", null]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retains the initiating device fault if socket shutdown also fails", async () => {
    vi.useFakeTimers();
    const { stream, ws, events } = warm();
    ws.open();
    const result = stream.startUtterance("a");
    stream.close("device_lost");
    const fault = stream.fault;
    expect(await result).toMatchObject({ state: "failed", fault: { code: E.VOICE_DEVICE } });
    ws.dispatchEvent(new Event("error"));
    ws.peerClose(1006);
    expect(await stream.closed).toBe(true);
    expect(stream.fault).toBe(fault);
    expect(events.sessionState).toHaveBeenLastCalledWith("disconnected", E.VOICE_DEVICE);
  });
});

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
