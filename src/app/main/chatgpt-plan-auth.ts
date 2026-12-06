import { createHash, createPublicKey, randomBytes, randomUUID, verify, type JsonWebKey } from "node:crypto";
import { createServer } from "node:http";
import { renameSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { shell } from "electron";
import type { ChatGPTPlanStatus } from "@shared/types.js";
import { ensureDir, readJson, writeJsonAtomic, newId } from "./fs.js";
import { chatGPTPlanAuthFile, chatGPTPlanHostFile, type AppPaths } from "./paths.js";
import { describeSafeStorage, encryptKey, decryptKey } from "./safe-storage.js";
import { readPlanBody } from "./chatgpt-plan-transport.js";

const issuer = "https://auth.openai.com";
const authorize = issuer + "/api/accounts/authorize";
const tokenEndpoint = issuer + "/api/accounts/oauth/token";
const discoveryEndpoint = issuer + "/.well-known/openid-configuration";
const resource = "https://api.openai.com/v1";
const dynamicClient = "dynamic_agent_client";
const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const callbackPath = "/auth/callback";
const messages = {
  storage: "ChatGPT requires protected OS key storage. Enable or unlock your keyring and retry.",
  interrupted: "ChatGPT sign-in or request was cancelled.",
  timeout: "ChatGPT sign-in or request timed out.",
  network: "Could not connect to ChatGPT. Try again.",
  bad_response: "ChatGPT returned an invalid authorization response. Try reconnecting.",
  permission: "ChatGPT did not grant the required permissions. Reconnect ChatGPT.",
  route: "Connect the selected ChatGPT account before making a request.",
  account_mismatch: "The selected ChatGPT account does not match the existing connection. Disconnect first to change accounts.",
  denied: "ChatGPT authorization was declined.",
} as const;
export type PlanAuthKind = keyof typeof messages;
export class PlanAuthFault extends Error {
  constructor(readonly kind: PlanAuthKind) { super(messages[kind]); this.name = "PlanAuthFault"; }
}
export interface PlanAuthDeps {
  fetcher: typeof fetch;
  openExternal: (url: string) => Promise<void>;
  storage: { describe: typeof describeSafeStorage; encrypt: typeof encryptKey; decrypt: typeof decryptKey };
}
type RecordObject = Record<string, unknown>;
type Grant = { providerId: string; subject: string; idToken: string; accessToken: string; refreshToken: string | null; scopes: string[]; expiresAt: number; revoked: boolean };
type Registration = { clientId: string; grant: Grant | null };
const fault = (kind: PlanAuthKind): never => { throw new PlanAuthFault(kind); };
const obj = (value: unknown): RecordObject => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fault("bad_response");
  return value as RecordObject;
};
const nonempty = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 65536 && !/[^\x21-\x7e]/.test(v);
const clientIdValid = (v: unknown): v is string => nonempty(v) && v !== dynamicClient && /^[A-Za-z0-9_-]{1,256}$/.test(v);
const allowed = (scopes: readonly string[]): boolean => scopes.includes("resource.invoke") && scopes.includes("chatgpt.tokens.use.direct");
const renewable = (grant: Grant): boolean => grant.scopes.includes("offline_access") && !!grant.refreshToken;
const needsRenewal = (grant: Grant): boolean => grant.expiresAt - Date.now() <= 60_000;
const random = () => randomBytes(32).toString("base64url");
function check(signal: AbortSignal): void {
  if (signal.aborted) {
    if (signal.reason instanceof PlanAuthFault) throw signal.reason;
    fault(signal.reason instanceof DOMException && signal.reason.name === "TimeoutError" ? "timeout" : "interrupted");
  }
}
function safeError(error: unknown, signal?: AbortSignal): never {
  if (signal) check(signal);
  if (error instanceof PlanAuthFault) throw error;
  return fault("network");
}
function waitAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  check(signal);
  return new Promise((resolve, reject) => {
    const abort = () => { try { check(signal); } catch (error) { reject(error); } };
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort)).catch(() => {});
  });
}
function authUrl(value: unknown): string {
  if (typeof value !== "string") return fault("bad_response");
  try {
    const url = new URL(value);
    if (url.origin !== issuer || url.username || url.password || url.search || url.hash) return fault("bad_response");
    return url.href;
  } catch { return fault("bad_response"); }
}
function validateRecord(input: unknown): Registration {
  const r = obj(input);
  if (!clientIdValid(r.clientId)) return fault("storage");
  if (r.grant === null) return { clientId: r.clientId, grant: null };
  const g = obj(r.grant);
  if (typeof g.providerId !== "string" || !/^[0-9a-f]{32}$/.test(g.providerId) || !nonempty(g.subject) ||
      !nonempty(g.idToken) || !nonempty(g.accessToken) || !(g.refreshToken === null || nonempty(g.refreshToken)) ||
      !Array.isArray(g.scopes) || !g.scopes.every(s => typeof s === "string") || !allowed(g.scopes) ||
      typeof g.expiresAt !== "number" || !Number.isFinite(g.expiresAt) || typeof g.revoked !== "boolean") return fault("storage");
  return { clientId: r.clientId, grant: { providerId: g.providerId, subject: g.subject, idToken: g.idToken,
    accessToken: g.accessToken, refreshToken: g.refreshToken, scopes: g.scopes, expiresAt: g.expiresAt, revoked: g.revoked } };
}
type Callback = { code: string; clientId: string };
async function listener(state: string, existingId: string | undefined, signal: AbortSignal) {
  let settle!: (value: Callback) => void;
  let reject!: (error: unknown) => void;
  const result = new Promise<Callback>((res, rej) => { settle = res; reject = rej; });
  void result.catch(() => {});
  let consumed = false;
  const server = createServer((req, res) => {
    const address = server.address();
    const expectedHost = typeof address === "object" && address ? "127.0.0.1:" + address.port : "";
    const respond = (status: number, message: string) => {
      res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'" });
      res.end(message);
    };
    try {
      const url = new URL(req.url ?? "", "http://" + expectedHost);
      if (req.method !== "GET" || req.headers.host !== expectedHost || url.origin !== "http://" + expectedHost || url.pathname !== callbackPath) {
        respond(404, "Unknown callback."); return;
      }
      if (consumed || signal.aborted || url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== state) {
        respond(400, "Invalid callback."); return;
      }
      consumed = true;
      if (url.searchParams.has("error")) {
        respond(400, "Authorization was not completed."); reject(new PlanAuthFault("denied")); return;
      }
      const code = url.searchParams.get("code");
      const returned = url.searchParams.get("client_id");
      const id = returned ?? existingId;
      if (url.searchParams.getAll("code").length !== 1 || url.searchParams.getAll("client_id").length > 1 ||
          !nonempty(code) || !clientIdValid(id) || existingId && id !== existingId) {
        respond(400, "Invalid callback."); reject(new PlanAuthFault("bad_response")); return;
      }
      respond(200, "Authorization received. Return to YapExam to finish connecting.");
      settle({ code, clientId: id });
    } catch { respond(400, "Invalid callback."); }
  });
  const close = () => { server.close(); server.closeAllConnections(); };
  const abort = () => { close(); try { check(signal); } catch (error) { reject(error); } };
  signal.addEventListener("abort", abort, { once: true });
  try {
    await new Promise<void>((resolve, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", () => { server.removeListener("error", rej); server.on("error", reject); resolve(); });
    });
    check(signal);
    const address = server.address();
    if (!address || typeof address === "string") return fault("network");
    return { uri: "http://127.0.0.1:" + address.port + callbackPath, result, close: () => {
      signal.removeEventListener("abort", abort); close();
    } };
  } catch (error) { signal.removeEventListener("abort", abort); close(); return safeError(error, signal); }
}

/** Main-only lifecycle. The renderer receives only summary(), never this record. */
export class ChatGptPlanAuth {
  #record: Registration | null = null;
  #host: string | null = null;
  #attempt: AbortController | null = null;
  #generation = 0;
  #generationAbort = new AbortController();
  #shutdown = new AbortController();
  #refresh: Promise<void> | null = null;
  #writes: Promise<void> = Promise.resolve();
  #disconnecting = false;
  #disposed = false;
  #loaded = false;
  #storageBlocked = false;
  readonly #deps: PlanAuthDeps;
  readonly #file: string;
  readonly #hostFile: string;

  constructor(paths: AppPaths, deps: Partial<PlanAuthDeps> = {}) {
    this.#deps = { fetcher: fetch, openExternal: url => shell.openExternal(url),
      storage: { describe: describeSafeStorage, encrypt: encryptKey, decrypt: decryptKey }, ...deps };
    this.#file = chatGPTPlanAuthFile(paths);
    this.#hostFile = chatGPTPlanHostFile(paths);
  }

  async #protected(): Promise<void> {
    try {
      const status = await this.#deps.storage.describe();
      if (!status.available || status.weak || status.backend === "basic_text") fault("storage");
    } catch { fault("storage"); }
  }
  async initialize(): Promise<void> {
    if (this.#loaded) return;
    this.#loaded = true;
    try {
      const host = await readJson<unknown>(this.#hostFile, null);
      if (host !== null && (typeof host !== "string" || !/^urn:uuid:[0-9a-f-]{36}$/.test(host))) fault("storage");
      this.#host = host as string | null;
      const saved = await readJson<unknown>(this.#file, null);
      if (saved === null) return;
      await this.#protected();
      const encoded = obj(saved).encrypted;
      if (typeof encoded !== "string" || !encoded) fault("storage");
      const decrypted = await this.#deps.storage.decrypt(Buffer.from(encoded as string, "base64"));
      this.#record = validateRecord(JSON.parse(decrypted.plaintext));
      if (decrypted.shouldReEncrypt) await this.#save(this.#record, this.#generation);
    } catch { this.#storageBlocked = true; throw new PlanAuthFault("storage"); }
  }
  summary(): ChatGPTPlanStatus {
    if (this.#disconnecting || this.#disposed) return { providerId: null, state: "disconnected" };
    const grant = this.#record?.grant;
    return { providerId: grant?.providerId ?? null, ...(grant ? { renewalRequired: needsRenewal(grant) } : {}), state: this.#attempt ? "connecting" : this.#storageBlocked ||
      grant && (grant.revoked || grant.expiresAt <= Date.now() && !renewable(grant)) ? "reconnect-required" : grant ? "connected" : "disconnected" };
  }
  #bump(kind: PlanAuthKind = "interrupted"): void {
    this.#generationAbort.abort(new PlanAuthFault(kind));
    this.#generationAbort = new AbortController();
    ++this.#generation;
  }
  #enqueue(work: () => Promise<void>): Promise<void> {
    const result = this.#writes.then(work, work);
    this.#writes = result.catch(() => {});
    return result;
  }
  async #save(record: Registration, generation: number, signal?: AbortSignal, onCommit?: () => void): Promise<void> {
    await this.#enqueue(async () => {
      if (signal) check(signal);
      if (this.#generation !== generation || this.#disposed || this.#disconnecting) fault("interrupted");
      const temp = this.#file + "." + randomBytes(16).toString("hex") + ".tmp";
      try {
        await this.#protected();
        const encrypted = await this.#deps.storage.encrypt(JSON.stringify(record));
        await ensureDir(dirname(this.#file));
        await writeFile(temp, JSON.stringify({ encrypted: encrypted.blob.toString("base64") }), { mode: 0o600, flag: "wx" });
        if (signal) check(signal);
        if (this.#generation !== generation || this.#disposed || this.#disconnecting) fault("interrupted");
        // The final rename and in-memory publication are one synchronous commit.
        // Cancellation/invalidation cannot interleave and restore a stale grant.
        renameSync(temp, this.#file);
        this.#record = record;
        onCommit?.();
      } catch (error) { if (error instanceof PlanAuthFault) throw error; fault("storage"); }
      finally { await rm(temp, { force: true }).catch(() => {}); }
    });
  }
  async #fetch(url: string, signal: AbortSignal, body?: URLSearchParams): Promise<Response> {
    check(signal);
    try {
      const res = await this.#deps.fetcher(authUrl(url), { method: body ? "POST" : "GET", body, signal,
        redirect: "error", credentials: "omit", headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) } });
      check(signal);
      if (res.redirected || res.status >= 300 && res.status < 400 || res.url && res.url !== url) fault("bad_response");
      return res;
    } catch (error) { return safeError(error, signal); }
  }
  async #json(response: Response, signal: AbortSignal): Promise<RecordObject> {
    try { return obj(JSON.parse(await readPlanBody(response, signal, 1024 * 1024))); }
    catch { check(signal); return fault("bad_response"); }
  }
  async #token(body: URLSearchParams, signal: AbortSignal): Promise<RecordObject> {
    const response = await this.#fetch(tokenEndpoint, signal, body);
    if (response.status >= 500 || response.status === 429) fault("network");
    const data = await this.#json(response, signal);
    if (!response.ok) return fault(data.error === "invalid_grant" || response.status === 401 ? "permission" : "bad_response");
    return data;
  }
  async #identity(idToken: string, clientId: string, signal: AbortSignal, nonce?: string): Promise<string> {
    const parts = idToken.split(".");
    if (parts.length !== 3 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) return fault("bad_response");
    try {
      const header = obj(JSON.parse(Buffer.from(parts[0]!, "base64url").toString()));
      const claims = obj(JSON.parse(Buffer.from(parts[1]!, "base64url").toString()));
      if (header.alg !== "RS256" || !nonempty(header.kid) || header.crit !== undefined) fault("bad_response");
      const metadataResponse = await this.#fetch(discoveryEndpoint, signal);
      if (!metadataResponse.ok) fault("network");
      const metadata = await this.#json(metadataResponse, signal);
      if (metadata.issuer !== issuer) fault("bad_response");
      const jwksResponse = await this.#fetch(authUrl(metadata.jwks_uri), signal);
      if (!jwksResponse.ok) fault("network");
      const jwks = await this.#json(jwksResponse, signal);
      if (!Array.isArray(jwks.keys)) fault("bad_response");
      const keys = (jwks.keys as unknown[]).map(obj).filter(k => k.kid === header.kid && k.kty === "RSA" &&
        (k.use === undefined || k.use === "sig") && (k.alg === undefined || k.alg === "RS256"));
      if (keys.length !== 1) fault("bad_response");
      const key = createPublicKey({ key: keys[0] as JsonWebKey, format: "jwk" });
      if (!verify("RSA-SHA256", Buffer.from(parts[0] + "." + parts[1]), key, Buffer.from(parts[2]!, "base64url"))) fault("bad_response");
      const aud = claims.aud;
      const audMatches = aud === clientId || Array.isArray(aud) && aud.includes(clientId) && (aud.length === 1 || claims.azp === clientId);
      if (claims.iss !== issuer || !audMatches || claims.azp !== undefined && claims.azp !== clientId ||
          typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now() ||
          claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf * 1000 > Date.now()) ||
          nonce !== undefined && claims.nonce !== nonce || !nonempty(claims.sub)) return fault("bad_response");
      return claims.sub as string;
    } catch (error) { check(signal); if (error instanceof PlanAuthFault) throw error; return fault("bad_response"); }
  }
  #grant(data: RecordObject, idToken: string, subject: string, previous?: Grant): Grant {
    const scopes = typeof data.scope === "string" ? data.scope.split(/\s+/).filter(Boolean) : previous?.scopes;
    if (!scopes || !allowed(scopes)) return fault("permission");
    if (!nonempty(data.access_token) || typeof data.token_type !== "string" || data.token_type.toLowerCase() !== "bearer" ||
        typeof data.expires_in !== "number" || !Number.isFinite(data.expires_in) || data.expires_in <= 0) return fault("bad_response");
    const expiresAt = Date.now() + data.expires_in * 1000;
    if (!Number.isSafeInteger(Math.ceil(expiresAt))) return fault("bad_response");
    const refreshToken = scopes.includes("offline_access") ? nonempty(data.refresh_token) ? data.refresh_token : data.refresh_token === undefined ? previous?.refreshToken ?? null : null : null;
    return { providerId: previous?.providerId ?? newId(), subject, idToken, accessToken: data.access_token,
      refreshToken, scopes, expiresAt, revoked: false };
  }
  async connect(callerSignal?: AbortSignal): Promise<void> {
    if (this.#attempt || this.#disconnecting || this.#disposed || !this.#loaded) fault("route");
    const controller = new AbortController();
    this.#attempt = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000), ...(callerSignal ? [callerSignal] : [])]);
    let callback: Awaited<ReturnType<typeof listener>> | undefined;
    try {
      await this.#protected();
      // If initialization failed, reload the protected record before any new registration.
      if (this.#storageBlocked) { this.#loaded = false; await this.initialize(); this.#storageBlocked = false; }
      if (!this.#host) {
        const host = "urn:uuid:" + randomUUID();
        try { await writeJsonAtomic(this.#hostFile, host); } catch { fault("storage"); }
        this.#host = host;
      }
      check(signal);
      // Finish any in-flight rotation before starting reauthorization.
      if (this.#refresh) await waitAbort(this.#refresh.catch(() => {}), signal);
      const generation = this.#generation;
      const previous = this.#record;
      const state = random(), nonce = random(), verifier = random();
      callback = await listener(state, previous?.clientId, signal);
      const uri = callback.uri;
      const url = new URL(authorize);
      url.search = new URLSearchParams({ client_id: previous?.clientId ?? dynamicClient,
        ...(!previous ? { agent_name_hint: "YapExam" } : {}),
        ...(previous?.grant ? { id_token_hint: previous.grant.idToken } : {}),
        ext_agent_host_id: this.#host, response_type: "code", redirect_uri: uri, scope, resource, state, nonce,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }).toString();
      await waitAbort(this.#deps.openExternal(url.href), signal);
      const returned = await waitAbort(callback.result, signal);
      callback.close(); callback = undefined;
      if (!previous) await this.#save({ clientId: returned.clientId, grant: null }, generation, signal);
      const data = await this.#token(new URLSearchParams({ grant_type: "authorization_code", client_id: returned.clientId,
        code: returned.code, code_verifier: verifier, redirect_uri: uri, resource }), signal);
      if (!nonempty(data.id_token)) fault("bad_response");
      const idToken = data.id_token as string;
      const subject = await this.#identity(idToken, returned.clientId, signal, nonce);
      if (previous?.grant && previous.grant.subject !== subject) fault("account_mismatch");
      const grant = this.#grant(data, idToken, subject, previous?.grant ? { ...previous.grant, refreshToken: null } : undefined);
      // Sign-in must explicitly return granted scopes, not inherit them from the prior grant.
      if (typeof data.scope !== "string") fault("permission");
      await this.#save({ clientId: returned.clientId, grant }, generation, signal, () => this.#bump());
    } catch (error) { return safeError(error, signal); }
    finally { callback?.close(); if (this.#attempt === controller) this.#attempt = null; }
  }
  cancel(): void { this.#attempt?.abort(); }
  dispose(): void { this.#disposed = true; this.#shutdown.abort(); this.cancel(); this.#bump(); }
  async markRevoked(providerId: string, generation: number): Promise<void> {
    const record = this.#record;
    if (!record?.grant || record.grant.providerId !== providerId || generation !== this.#generation) return;
    this.#bump("permission");
    const next = { ...record, grant: { ...record.grant, revoked: true } };
    this.#record = next;
    await this.#save(next, this.#generation);
  }
  async #rotate(record: Registration & { grant: Grant }, generation: number, signal: AbortSignal): Promise<void> {
    try {
      const data = await this.#token(new URLSearchParams({ grant_type: "refresh_token", client_id: record.clientId,
        refresh_token: record.grant.refreshToken!, resource }), signal);
      const idToken = data.id_token === undefined ? record.grant.idToken : data.id_token;
      if (!nonempty(idToken)) fault("bad_response");
      if (data.id_token !== undefined && await this.#identity(idToken as string, record.clientId, signal) !== record.grant.subject) fault("account_mismatch");
      const grant = this.#grant(data, idToken as string, record.grant.subject, record.grant);
      await this.#save({ clientId: record.clientId, grant }, generation, signal, () => { ++this.#generation; });
    } catch (error) {
      if (error instanceof PlanAuthFault && (error.kind === "permission" || error.kind === "account_mismatch")) await this.markRevoked(record.grant.providerId, generation);
      return safeError(error, signal);
    }
  }
  async withAccessToken<T>(providerId: string, callerSignal: AbortSignal | undefined,
    operation: (token: string, signal: AbortSignal, generation: number) => Promise<T>): Promise<T> {
    const record = this.#record;
    if (this.#disposed || this.#disconnecting || this.#attempt || this.#storageBlocked ||
        !record?.grant || record.grant.providerId !== providerId || record.grant.revoked) return fault("route");
    const signal = AbortSignal.any([this.#generationAbort.signal, ...(callerSignal ? [callerSignal] : [])]);
    check(signal);
    if (renewable(record.grant) && needsRenewal(record.grant)) {
      if (!this.#refresh) {
        const rotation = this.#rotate(record as Registration & { grant: Grant }, this.#generation,
          AbortSignal.any([this.#generationAbort.signal, AbortSignal.timeout(30_000)]));
        this.#refresh = rotation;
        void rotation.finally(() => { if (this.#refresh === rotation) this.#refresh = null; }).catch(() => {});
      }
      await waitAbort(this.#refresh, signal);
    }
    check(signal);
    const grant = this.#record?.grant;
    if (!grant || grant.providerId !== providerId || grant.revoked || grant.expiresAt <= Date.now()) return fault("permission");
    const result = await operation(grant.accessToken, signal, this.#generation);
    check(signal);
    return result;
  }
  async disconnect(): Promise<{ revocation: "confirmed" | "unconfirmed" | "not-applicable" }> {
    if (this.#disconnecting || this.#disposed) return fault("route");
    this.#disconnecting = true;
    const interruptedRotation = this.#refresh !== null;
    this.cancel();
    this.#bump();
    let revocation: "confirmed" | "unconfirmed" | "not-applicable" = this.#storageBlocked ? "unconfirmed" : "not-applicable";
    try {
      await this.#writes;
      const record = this.#record;
      this.#record = null;
      if (record?.grant?.refreshToken) {
        revocation = "unconfirmed";
        const signal = AbortSignal.any([this.#shutdown.signal, AbortSignal.timeout(12_000)]);
        try {
          const metaResponse = await this.#fetch(discoveryEndpoint, signal);
          if (!metaResponse.ok) fault("network");
          const metadata = await this.#json(metaResponse, signal);
          if (metadata.issuer !== issuer) fault("bad_response");
          const url = authUrl(metadata.revocation_endpoint);
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const res = await this.#fetch(url, signal, new URLSearchParams({ token: record.grant.refreshToken, token_type_hint: "refresh_token", client_id: record.clientId }));
              // If rotation was interrupted, the server may already have issued
              // a replacement token we never received. Revoking the old token
              // alone cannot confirm that the replacement was revoked.
              if (res.status === 200) { if (!interruptedRotation) revocation = "confirmed"; break; }
              if (res.status < 500) break;
            } catch (error) { if (!(error instanceof PlanAuthFault) || error.kind !== "network") break; }
            await waitAbort(new Promise<void>(resolve => setTimeout(resolve, 200 * 2 ** attempt)), signal);
          }
        } catch { /* local removal still required */ }
      }
      try { await rm(this.#file, { force: true }); } catch { fault("storage"); }
      this.#storageBlocked = false;
      return { revocation };
    } finally { this.#disconnecting = false; }
  }
}
