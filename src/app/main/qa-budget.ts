import { PLUGIN_ROLE_KEY_PATTERN } from "@shared/plugin-paths.js";
import { createHash } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

// Opt-in campaign-only admission. The harness owns the immutable config and
// pre-created receipt directory; ordinary application calls are unchanged.
type Role = "vision" | "grader" | "formatter" | `plugin:${string}:${string}`;
type Route = { providerId: string; modelId: string; endpoint: string };
type CreditRoute = Route & { maxCreditsPerSend: number; liabilityBasis: "provider-guaranteed-per-request" };
type CommonConfig = { version: 1; cap: number; deadlineMs: number };
type RawConfig = CommonConfig & { mode?: "credit-bound" | "request-count-only"; creditCap?: number;
  routes: Record<Role, Route & Partial<CreditRoute>> };
type Config = CommonConfig & (
  { mode: "credit-bound"; creditCap: number; routes: Record<Role, CreditRoute> } |
  { mode: "request-count-only"; routes: Record<Role, Route> }
);
type ValidatedConfig = Config & { configSha256: string };
type Receipt = { role: Role; ordinal: number; timestampMs: number; liabilityCredits: number | null };
type State = { version: 1; count: number; liabilityCredits: number | null; configSha256: string };
const roles: readonly Role[] = ["vision", "grader", "formatter"];
type Fault = "config" | "route" | "stopped" | "deadline" | "exhausted" | "credit-exhausted" | "ledger";
export class QaBudgetFault extends Error {
  constructor(readonly kind: Fault) { super("QA budget: " + kind); }
}
const deny = (kind: Fault): never => { throw new QaBudgetFault(kind); };
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const exists = (path: string) => {
  try { lstatSync(path); return true; } catch (error) { if (absent(error)) return false; return deny("ledger"); }
};
const configPath = () => process.env.YAPEXAM_QA_BUDGET_FILE;
export const qaBudgetEnabled = () => configPath() !== undefined;

function config(path: string): ValidatedConfig {
  try {
    if (!isAbsolute(path) || !lstatSync(path).isFile() || lstatSync(path).size > 32_768) return deny("config");
    const raw = readFileSync(path);
    const value = JSON.parse(raw.toString("utf8")) as RawConfig;
    const mode = value.mode === undefined ? "credit-bound" : value.mode;
    if (value.version !== 1 || !Number.isSafeInteger(value.cap) || value.cap < 1 || value.cap > 999999 ||
      !Number.isSafeInteger(value.deadlineMs) || value.deadlineMs < 1 || !value.routes ||
      roles.some(role => !Object.hasOwn(value.routes, role)) ||
      (mode !== "credit-bound" && mode !== "request-count-only")) return deny("config");
    if (mode === "credit-bound") {
      if (typeof value.creditCap !== "number" || !Number.isSafeInteger(value.creditCap) || value.creditCap < 1) return deny("config");
    } else if (value.creditCap !== undefined) return deny("config");
    for (const [role, route] of Object.entries(value.routes)) {
      if (!roles.includes(role as Role) && !PLUGIN_ROLE_KEY_PATTERN.test(role)) return deny("config");
      if (!route || typeof route.providerId !== "string" || !route.providerId ||
        typeof route.modelId !== "string" || !route.modelId || typeof route.endpoint !== "string") return deny("config");
      if (mode === "credit-bound") {
        if (typeof route.maxCreditsPerSend !== "number" || !Number.isSafeInteger(route.maxCreditsPerSend) ||
          route.maxCreditsPerSend < 1 || route.maxCreditsPerSend > value.creditCap! ||
          route.liabilityBasis !== "provider-guaranteed-per-request") return deny("config");
      } else if (route.maxCreditsPerSend !== undefined || route.liabilityBasis !== undefined) return deny("config");
      const url = new URL(route.endpoint);
      if (url.href !== route.endpoint || url.username || url.password || url.hash || url.search ||
        !(url.protocol === "https:" || url.protocol === "http:" && url.hostname === "127.0.0.1") ||
        !url.pathname.endsWith("/chat/completions")) return deny("config");
    }
    if (!lstatSync(path + ".receipts").isDirectory()) return deny("ledger");
    return { ...value, mode, configSha256: createHash("sha256").update(raw).digest("hex") } as ValidatedConfig;
  } catch (error) { if (error instanceof QaBudgetFault) throw error; return deny("config"); }
}

function active(path: string, value: Config, signal: AbortSignal): void {
  signal.throwIfAborted();
  if (exists(path + ".stop")) deny("stopped");
  if (Date.now() >= value.deadlineMs) deny("deadline");
}

function syncDirectory(path: string): void {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function durableExclusive(path: string, value: object): void {
  const fd = openSync(path, "wx", 0o600);
  try { writeFileSync(fd, JSON.stringify(value) + "\n"); fsyncSync(fd); }
  finally { closeSync(fd); }
  syncDirectory(dirname(path));
}

const receiptName = (ordinal: number) => String(ordinal).padStart(6, "0") + ".json";
function reserve(path: string, value: ValidatedConfig, role: Role, signal: AbortSignal): void {
  const directory = path + ".receipts";
  const lock = path + ".lock";
  // A stale lock/partial receipt after a crash fails closed. The exclusive
  // lock serializes total credit liability, not just allocation of ordinals.
  // No amount can be released because a response was absent or unsuccessful.
  let owned = false;
  try {
    active(path, value, signal);
    durableExclusive(lock, { timestampMs: Date.now() });
    owned = true;
    active(path, value, signal);
    if (config(path).configSha256 !== value.configSha256) return deny("ledger");
    const statePath = path + ".state";
    if (!lstatSync(statePath).isFile() || lstatSync(statePath).size > 1024 || exists(statePath + ".next")) return deny("ledger");
    const state = JSON.parse(readFileSync(statePath, "utf8")) as State;
    if (!state || state.version !== 1 || state.configSha256 !== value.configSha256 ||
      !Number.isSafeInteger(state.count) || state.count < 0 || state.count > value.cap) return deny("ledger");
    if (value.mode === "credit-bound") {
      if (typeof state.liabilityCredits !== "number" || !Number.isSafeInteger(state.liabilityCredits) ||
        state.liabilityCredits < 0 || state.liabilityCredits > value.creditCap) return deny("ledger");
    } else if (state.liabilityCredits !== null) return deny("ledger");
    const entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    if (entries.length !== state.count || entries.some((entry, index) => !entry.isFile() || entry.name !== receiptName(index + 1))) return deny("ledger");
    let liability = 0;
    for (const [index, entry] of entries.entries()) {
      const receiptPath = join(directory, entry.name);
      if (lstatSync(receiptPath).size > 1024) return deny("ledger");
      const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as Receipt;
      if (!receipt || typeof receipt.role !== "string" || !Object.hasOwn(value.routes, receipt.role) || receipt.ordinal !== index + 1 ||
        !Number.isSafeInteger(receipt.timestampMs) || receipt.timestampMs < 1) return deny("ledger");
      if (value.mode === "credit-bound") {
        if (receipt.liabilityCredits !== value.routes[receipt.role]!.maxCreditsPerSend ||
          receipt.liabilityCredits > value.creditCap - liability) return deny("ledger");
        liability += receipt.liabilityCredits;
      } else if (receipt.liabilityCredits !== null) return deny("ledger");
    }
    if ((value.mode === "credit-bound" ? liability : null) !== state.liabilityCredits) return deny("ledger");
    if (entries.length >= value.cap) return deny("exhausted");
    const liabilityCredits = value.mode === "credit-bound" ? value.routes[role]!.maxCreditsPerSend : null;
    if (value.mode === "credit-bound" && liabilityCredits !== null &&
      liabilityCredits > value.creditCap - liability) return deny("credit-exhausted");
    const ordinal = entries.length + 1;
    durableExclusive(join(directory, receiptName(ordinal)), { role, ordinal, timestampMs: Date.now(), liabilityCredits });
    durableExclusive(statePath + ".next", { ...state, count: ordinal,
      liabilityCredits: liabilityCredits === null ? null : liability + liabilityCredits });
    renameSync(statePath + ".next", statePath);
    syncDirectory(dirname(statePath));
  } catch (error) {
    if (error instanceof QaBudgetFault || signal.aborted) throw error;
    return deny("ledger");
  } finally {
    if (owned) {
      try { unlinkSync(lock); syncDirectory(dirname(lock)); }
      catch { deny("ledger"); }
    }
  }
}

function stop(path: string, reason: "provider-status" | "transport"): void {
  try { durableExclusive(path + ".stop", { reason, timestampMs: Date.now() }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") return deny("ledger");
  }
}

/**
 * The two approved API-compatible SDK fetch hooks call this at actual handoff.
 * Never inspect or retain authorization headers, prompt text or response bodies.
 * Count admitted requests, including failures and ambiguous transport outcomes;
 * no refunds. A checked request is sent with redirects disabled.
 */
export async function qaBudgetFetch(role: Role, providerId: string, modelId: string,
  fetcher: typeof fetch, input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  const path = configPath();
  if (path === undefined) return fetcher(input, init);
  const value = config(path);
  const route = value.routes[role];
  if (!route || route.providerId !== providerId || route.modelId !== modelId) return deny("route");
  let request: Request;
  try { request = new Request(input, { ...init, redirect: "error" }); }
  catch { return deny("route"); }
  active(path, value, request.signal);
  if (request.method !== "POST" || request.url !== route.endpoint) return deny("route");
  let body: Record<string, unknown>;
  try { body = await request.clone().json() as Record<string, unknown>; }
  catch { return deny("route"); }
  if (!body || typeof body !== "object" || Array.isArray(body) || body.model !== modelId || body.stream !== true ||
    ["models", "route", "providerOptions", "provider", "tools", "tool_choice"].some(key => key in body)) return deny("route");
  // No asynchronous work between final admission check and handoff. A request
  // cancelled after reservation consumes a slot but must never be sent.
  reserve(path, value, role, request.signal);
  active(path, value, request.signal);
  let response: Response;
  try { response = await fetcher(request); }
  catch (error) {
    if (!request.signal.aborted) stop(path, "transport");
    throw error;
  }
  if (response.status === 401 || response.status === 402 || response.status === 403 || response.status === 404 || response.status === 429 ||
    response.status >= 500 || response.redirected || response.status >= 300 && response.status < 400) stop(path, "provider-status");
  return response;
}
