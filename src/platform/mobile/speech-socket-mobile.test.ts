import { describe, expect, it, vi } from "vitest";
import type { NativeSpeechEvents } from "./native-plugin.js";
import { createOpenSpeechSocket } from "./speech-socket-mobile.js";

function setup() {
  let events!: NativeSpeechEvents;
  let releaseSend!: () => void;
  let releaseTermination!: () => void;
  const send = vi.fn(async (_data: string | ArrayBuffer): Promise<void> => undefined);
  send.mockImplementationOnce(() => new Promise<void>(resolve => { releaseSend = resolve; }));
  const close = vi.fn(async () => undefined);
  const terminate = vi.fn(() => new Promise<void>(resolve => { releaseTermination = resolve; }));
  const speechOpen = vi.fn((_url: string, _headers: Record<string, string>, callbacks: NativeSpeechEvents) => {
    events = callbacks;
    return { send, close, terminate };
  });
  const open = createOpenSpeechSocket({ speechOpen });
  const transport = open(new URL("wss://speech.invalid/listen"), { Authorization: "Token synthetic" });
  return { transport, speechOpen, send, close, terminate, events, releaseSend: () => releaseSend(), releaseTermination: () => releaseTermination() };
}

describe("mobile speech socket", () => {
  it("passes headers, delivers text messages, serializes PCM and control frames, and drains before close", async () => {
    const f = setup(), ws = f.transport.ws;
    expect(f.speechOpen).toHaveBeenCalledWith("wss://speech.invalid/listen", { Authorization: "Token synthetic" }, expect.any(Object));
    const opened = vi.fn(), message = vi.fn(), closed = vi.fn();
    ws.addEventListener("open", opened);
    ws.addEventListener("message", message);
    ws.addEventListener("close", closed);
    f.events.open(101);
    await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce());
    f.events.message('{"type":"Metadata"}');
    await vi.waitFor(() => expect(message.mock.calls[0]?.[0].data).toBe('{"type":"Metadata"}'));
    const pcm = Uint8Array.of(1, 2).buffer;
    ws.send(pcm);
    ws.send('{"type":"Finalize"}');
    ws.close();
    expect(ws.readyState).toBe(2);
    expect(ws.bufferedAmount).toBe(21);
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce());
    expect(f.close).not.toHaveBeenCalled();
    f.releaseSend();
    await vi.waitFor(() => expect(f.close).toHaveBeenCalledOnce());
    expect(f.send.mock.calls.map(([data]) => data)).toEqual([pcm, '{"type":"Finalize"}']);
    expect(ws.bufferedAmount).toBe(0);
    expect(f.transport.released?.()).toBe(false);
    f.events.close(1000);
    await vi.waitFor(() => expect(closed.mock.calls[0]?.[0].code).toBe(1000));
    expect(f.transport.released?.()).toBe(true);
    f.transport.dispose();
    expect(f.terminate).not.toHaveBeenCalled();
  });

  it("reports handshake status and only marks cancellation released after native acknowledgement", async () => {
    const f = setup(), ws = f.transport.ws;
    const errors = vi.fn(), opens = vi.fn(), closed = vi.fn();
    ws.addEventListener("error", errors);
    ws.addEventListener("open", opens);
    ws.addEventListener("close", closed);
    f.events.error(429);
    await vi.waitFor(() => expect(errors).toHaveBeenCalledOnce());
    expect(f.transport.status()).toBe(429);
    f.transport.terminate();
    f.events.open(101);
    await vi.waitFor(() => expect(f.terminate).toHaveBeenCalledOnce());
    expect(opens).not.toHaveBeenCalled();
    expect(f.transport.released?.()).toBe(false);
    f.releaseTermination();
    await vi.waitFor(() => expect(closed.mock.calls[0]?.[0].code).toBe(1006));
    expect(f.transport.released?.()).toBe(true);
    expect(ws.readyState).toBe(3);
  });

  it("does not transmit queued PCM after termination or claim release while native termination is pending", async () => {
    const f = setup(), ws = f.transport.ws;
    f.events.open(101);
    await vi.waitFor(() => expect(ws.readyState).toBe(1));
    ws.send(Uint8Array.of(1, 2).buffer);
    ws.send(Uint8Array.of(3, 4).buffer);
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce());
    f.transport.terminate();
    await vi.waitFor(() => expect(f.terminate).toHaveBeenCalledOnce());
    f.releaseSend();
    await vi.waitFor(() => expect(ws.bufferedAmount).toBe(0));
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.transport.released?.()).toBe(false);
    f.releaseTermination();
    await vi.waitFor(() => expect(f.transport.released?.()).toBe(true));
  });
});
