import { vi } from "vitest";
import type { AndroidAgy } from "../antigravity.js";
import { deferred } from "./capacitor-drivers.js";

export function mockAgy(drop = false) {
  const methods: string[] = [];
  const replies = new Map<string, ReturnType<typeof deferred<{ bytes: string }>>>();
  const agyLogin = vi.fn<AndroidAgy["agyLogin"]>(async () => ({ outcome: "connected" }));
  const agyStart = vi.fn<AndroidAgy["agyStart"]>(async ({ id }) => { replies.set(id, deferred()); });
  const agyClose = vi.fn<AndroidAgy["agyClose"]>(async ({ id }) => {
    replies.get(id)?.resolve({ bytes: "" });
    replies.delete(id);
  });
  const options = (currentValue: string) => [{ type: "select", id: "model", name: "Model", currentValue,
    options: ["A", "B"].map(value => ({ value, name: value })) }];
  const agyRequest = vi.fn<AndroidAgy["agyRequest"]>(async ({ id, request }) => {
    methods.push(request.method);
    const result = request.method === "initialize"
      ? { protocolVersion: 1, agentInfo: { name: "Antigravity ACP Server", version: "fixture" },
          agentCapabilities: { promptCapabilities: { image: true } } }
      : request.method === "session/new" ? { sessionId: "test", configOptions: options("A") }
      : request.method === "session/set_config_option" ? { configOptions: options("B") }
      : { stopReason: "end_turn" };
    const line = (msg: object) => JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n";
    const answer = line({ method: "session/update", params: { sessionId: "test", update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Test answer" } } } });
    const prompt = request.method === "session/prompt";
    const payload = prompt && drop ? "" : (prompt ? answer : "") + line({ id: request.id, result });
    replies.get(id)!.resolve({ bytes: btoa(payload) });
  });
  const agyRead: AndroidAgy["agyRead"] = async ({ id }) => {
    const reply = await replies.get(id)!.promise;
    if (replies.has(id)) replies.set(id, deferred());
    return reply;
  };
  return { methods, replies, bridge: { agyLogin, agyStart, agyClose, agyRequest, agyRead } };
}
