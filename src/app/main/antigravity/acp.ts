/** Desktop-only ACP v1: discovery opens a session, never a model turn. */
import { client, methods, ndJsonStream, RequestError, type ContentBlock, type SessionConfigOption } from "@agentclientprotocol/sdk";
import { Readable, Writable } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { qaBudgetEnabled } from "../qa-budget.js";

type SafeFault = "unavailable" | "authentication" | "model" | "unsupported" | "interrupted" | "timeout" | "response";
export class AcpFault extends Error {
  constructor(readonly kind: SafeFault) { super(kind); }
}
export type AcpModel = { id: string; name: string };
export type AcpCatalog = { models: AcpModel[]; acceptsImages: boolean; version: string };
export type AcpTurn = {
  model: string; content: ContentBlock[]; maxOutputBytes: number;
  beforeSend?: () => Promise<void>;
};
export type AcpProcess = {
  child: ChildProcessWithoutNullStreams; cwd: string; close(): Promise<void>;
};
export type AcpLaunch = () => Promise<AcpProcess>;

const textId = (value: unknown): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
function findModelConfigOption(options: SessionConfigOption[] | null | undefined) {
  return options?.find(option => option.id === "model" || (option as { category?: string }).category === "model");
}
function catalog(options: SessionConfigOption[] | null | undefined) {
  const model = findModelConfigOption(options);
  if (model?.type !== "select" || !Array.isArray(model.options)) throw new AcpFault("model");
  const models: AcpModel[] = [];
  const ids = new Set<string>();
  for (const entry of model.options) {
    for (const row of "options" in entry ? entry.options : [entry]) {
      if (!textId(row.value) || !textId(row.name) || ids.has(row.value) || models.length >= 512) throw new AcpFault("model");
      ids.add(row.value); models.push({ id: row.value, name: row.name });
    }
  }
  if (!models.length || !ids.has(model.currentValue)) throw new AcpFault("model");
  return { models, current: model.currentValue, configId: model.id };
}
function cancellation(signal: AbortSignal) {
  return new AcpFault(signal.reason?.name === "TimeoutError" ? "timeout" : "interrupted");
}
/** The caller supplies a fresh, isolated process with the trusted role prompt loaded.
 * There is intentionally no credential parameter, shell string, fallback or retry. */
export async function runAcp(launch: AcpLaunch, callerSignal: AbortSignal, turn?: AcpTurn, expectedVersion?: string):
    Promise<{ catalog: AcpCatalog; text?: string }> {
  const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(turn ? 180_000 : 45_000)]);
  if (qaBudgetEnabled()) throw new AcpFault("unsupported");
  if (signal.aborted) throw cancellation(signal);
  if (turn && (!textId(turn.model) || !Number.isSafeInteger(turn.maxOutputBytes) || turn.maxOutputBytes <= 0 ||
        turn.maxOutputBytes > 8 * 1024 * 1024 || !Array.isArray(turn.content) || !turn.content.length)) throw new AcpFault("unsupported");
  const content: ContentBlock[] = [];
  if (turn) {
    let mediaBytes = 0, textBytes = 0;
    if (turn.content.length > 256) throw new AcpFault("unsupported");
    for (const part of turn.content) {
      if (part.type === "text") {
        if (typeof part.text !== "string" || (textBytes += Buffer.byteLength(part.text)) > 2 * 1024 * 1024)
          throw new AcpFault("unsupported");
        content.push({ type: "text", text: part.text });
        continue;
      }
      if (part.type !== "image" || !["image/png", "image/jpeg", "image/webp"].includes(part.mimeType) || !part.data)
        throw new AcpFault("unsupported");
      const bytes = Buffer.byteLength(part.data, "base64");
      if (bytes > 20 * 1024 * 1024 || (mediaBytes += bytes) > 30 * 1024 * 1024) throw new AcpFault("unsupported");
      content.push({ type: "image", mimeType: part.mimeType, data: part.data });
    }
  }
  let proc: AcpProcess;
  try { proc = await launch(); } catch { throw new AcpFault("unavailable"); }
  let conn: ReturnType<ReturnType<typeof client>["connect"]> | undefined;
  let session: string | undefined, sending = false, invalid = false, bytes = 0;
  let boundaryError: unknown, boundaryFailed = false;
  const parts: string[] = [];
  const stop = () => {
    if (session && sending) void conn?.agent.notify(methods.agent.session.cancel, { sessionId: session }).catch(() => {});
    conn?.close();
  };
  const fail = () => { invalid = true; conn?.close(); };
  const childError = () => { conn?.close(); };
  proc.child.on("error", childError);
  // npm package handles newline framing and single-message bounds. stderr is never logged.
  proc.child.stderr.resume();
  try {
    if (signal.aborted) throw cancellation(signal);
    const app = client({ name: "YapExam" })
      .onRequest(methods.client.session.requestPermission, () => { fail(); return { outcome: { outcome: "cancelled" as const } }; })
      .onRequest("*", () => { fail(); throw RequestError.methodNotFound("unsupported"); })
      .onNotification(methods.client.session.update, ({ params: { sessionId, update } }) => {
        if (!session || sessionId !== session) return;
        if (["tool_call", "tool_call_update", "plan", "subagent_update"].includes(update.sessionUpdate)) { fail(); return; }
        if (turn && sending && update.sessionUpdate === "config_option_update") {
          if (findModelConfigOption(update.configOptions)) {
            try { if (catalog(update.configOptions).current !== turn.model) fail(); } catch { fail(); }
          }
          return;
        }
        if (!sending || !turn || update.sessionUpdate !== "agent_message_chunk") return;
        if (update.content.type !== "text" || typeof update.content.text !== "string" ||
            (bytes += Buffer.byteLength(update.content.text)) > turn.maxOutputBytes) { fail(); return; }
        if (parts.length >= 65_536) { fail(); return; }
        if (update.content.text) parts.push(update.content.text);
      });
    conn = app.connect(ndJsonStream(Writable.toWeb(proc.child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(proc.child.stdout) as ReadableStream<Uint8Array>, { maxMessageBytes: (turn?.maxOutputBytes ?? 256 * 1024) * 6 + 64 * 1024 }));
    signal.addEventListener("abort", stop, { once: true });
    const peer = conn.agent;
    const ready = await peer.request(methods.agent.initialize, { protocolVersion: 1, clientCapabilities: {} });
    if (ready.protocolVersion !== 1 || ready.agentInfo?.name !== "Antigravity ACP Server" ||
        (!textId(ready.agentInfo.version) || expectedVersion !== undefined && ready.agentInfo.version !== expectedVersion)) throw new AcpFault("unsupported");
    const opened = await peer.request(methods.agent.session.new, { cwd: proc.cwd, mcpServers: [] });
    if (!textId(opened.sessionId)) throw new AcpFault("response");
    session = opened.sessionId;
    const reported = catalog(opened.configOptions);
    const result = { models: reported.models, acceptsImages: ready.agentCapabilities?.promptCapabilities?.image === true,
      version: ready.agentInfo.version };
    if (signal.aborted) throw cancellation(signal);
    if (invalid || conn.signal.aborted) throw new AcpFault("response");
    if (!turn) return { catalog: result };
    if (!reported.models.some(m => m.id === turn.model)) throw new AcpFault("model");
    if (!result.acceptsImages && turn.content.some(part => part.type === "image")) throw new AcpFault("unsupported");
    if (reported.current !== turn.model) {
      const selected = await peer.request(methods.agent.session.setConfigOption, { sessionId: session, configId: reported.configId, value: turn.model });
      if (catalog(selected.configOptions).current !== turn.model) throw new AcpFault("model");
    }
    if (signal.aborted) throw cancellation(signal);
    if (turn.beforeSend) try { await turn.beforeSend(); }
    catch (e) { boundaryFailed = true; boundaryError = e; throw e; }
    if (invalid || conn.signal.aborted) throw new AcpFault("response");
    if (signal.aborted) throw cancellation(signal);
    sending = true;
    const reply = await peer.request(methods.agent.session.prompt, { sessionId: session, prompt: content });
    sending = false;
    if (invalid || reply.stopReason !== "end_turn") throw new AcpFault("response");
    const text = parts.join("").trim();
    if (!text) throw new AcpFault("response");
    return { catalog: result, text };
  } catch (err) {
    if (boundaryFailed) throw boundaryError;
    if (signal.aborted) throw cancellation(signal);
    if (err instanceof AcpFault) throw err;
    throw new AcpFault(err instanceof RequestError && err.code === -32000 ? "authentication" : "response");
  } finally {
    signal.removeEventListener("abort", stop);
    conn?.close();
    try { await proc.close(); } catch { throw new AcpFault("unavailable"); }
    finally { proc.child.off("error", childError); }
  }
}
