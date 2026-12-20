import { once } from "node:events";
import type { Server, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { onTestFinished } from "vitest";

/** Own only this test's sockets, including stalled calls and WebSocket upgrades. */
export async function listenLoopback(server: Server) {
  const connections = new Set<Socket>();
  server.on("connection", socket => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  let closing: Promise<void> | undefined;
  const close = () => closing ??= new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    for (const socket of connections) socket.destroy();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(close);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a loopback TCP port");
  return { port: address.port, baseUrl: `http://127.0.0.1:${address.port}/v1`, connections, close };
}

export function requestGate() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  return { pending, release };
}

export function eventStream(...events: (object | string)[]): Response {
  return new Response(events.map(dataFrame).join(""), { headers: { "content-type": "text/event-stream" } });
}

function dataFrame(event: object | string) {
  return "data: " + (typeof event === "string" ? event : JSON.stringify(event)) + "\n\n";
}

type ChatReply = {
  id: string;
  model: string;
  text: string;
  finish?: string;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens?: number };
};

export function chatEvents({ id, model, text, finish = "stop", usage }: ChatReply) {
  const base = { id, model, object: "chat.completion.chunk", created: 1 };
  return [
    { ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage },
    "[DONE]",
  ];
}

export function streamChat(response: ServerResponse, reply: ChatReply) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of chatEvents(reply)) response.write(dataFrame(event));
  response.end();
}
