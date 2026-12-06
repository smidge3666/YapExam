import { generateKeyPairSync, sign, createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { ChatGptPlanAuth, type PlanAuthDeps } from "./chatgpt-plan-auth.js";
import { appPaths, chatGPTPlanAuthFile, chatGPTPlanHostFile } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

vi.mock("electron", () => ({ shell: { openExternal: vi.fn() }, safeStorage: {} }));
const origin = "https://auth.openai.com";
const tokenUrl = origin + "/api/accounts/oauth/token";
const discovery = origin + "/.well-known/openid-configuration";
const keysUrl = origin + "/test-jwks";
const revokeUrl = origin + "/test-revoke";
const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256", use: "sig" };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
function jwt(claims: Record<string, unknown>): string {
  const head = Buffer.from(JSON.stringify({ alg: "RS256", kid: "fixture" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return head + "." + payload + "." + sign("RSA-SHA256", Buffer.from(head + "." + payload), keys.privateKey).toString("base64url");
}
async function fixture() {
  const paths = appPaths(await trackTempDir("yapexam-plan-auth-"));
  const secret = randomBytes(32);
  let nonce = "", challenge = "", redirect = "";
  let identity = "fixture-user", badNonce = false, failExchange = false, weak = false, wrongState = false;
  let expires = 3600, granted = scopes, refresh = true, refreshCount = 0, revokeCount = 0, callbackCount = 0;
  let failRefresh = false, deny = false, redirectDiscovery = false;
  let refreshGate: Promise<void> | undefined, onRefresh: (() => void) | undefined;
  let failRevoke = false;
  const authQueries: URLSearchParams[] = [];
  const tokenForms: URLSearchParams[] = [];
  const storage: PlanAuthDeps["storage"] = {
    describe: async () => ({ available: true, backend: weak ? "basic_text" : "not_linux", weak }),
    encrypt: async plaintext => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      return { blob: Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]) };
    },
    decrypt: async blob => {
      const decipher = createDecipheriv("aes-256-gcm", secret, blob.subarray(0, 12));
      decipher.setAuthTag(blob.subarray(-16));
      return { plaintext: Buffer.concat([decipher.update(blob.subarray(12, -16)), decipher.final()]).toString(), shouldReEncrypt: false };
    },
  };
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    expect(init?.redirect).toBe("error");
    expect(init?.credentials).toBe("omit");
    if (url === discovery) return json({ issuer: origin, jwks_uri: redirectDiscovery ? "https://example.invalid/keys" : keysUrl, revocation_endpoint: revokeUrl });
    if (url === keysUrl) return json({ keys: [jwk] });
    if (url === revokeUrl) { ++revokeCount; expect((init?.body as URLSearchParams).get("token_type_hint")).toBe("refresh_token"); return new Response(null, { status: failRevoke ? 400 : 200 }); }
    if (url !== tokenUrl) throw new Error("Unexpected fixture URL");
    const form = new URLSearchParams(init?.body as URLSearchParams);
    tokenForms.push(form);
    expect(form.get("client_id")).toBe("oaiapp_fixture");
    expect(form.get("resource")).toBe("https://api.openai.com/v1");
    if (form.get("grant_type") === "refresh_token") {
      ++refreshCount;
      onRefresh?.();
      await refreshGate;
      if (failRefresh) return json({ error: "invalid_grant" }, 400);
      return json({ token_type: "Bearer", access_token: "synthetic-rotated", refresh_token: "synthetic-rotated-refresh", expires_in: 3600 });
    }
    expect(form.get("redirect_uri")).toBe(redirect);
    expect(createHash("sha256").update(form.get("code_verifier")!).digest("base64url")).toBe(challenge);
    if (failExchange) return json({ error: "invalid_grant" }, 400);
    return json({ token_type: "Bearer", access_token: "synthetic-access", ...(refresh ? { refresh_token: "synthetic-refresh" } : {}),
      expires_in: expires, scope: granted, id_token: jwt({ iss: origin, aud: "oaiapp_fixture", sub: identity,
      exp: Math.floor(Date.now() / 1000) + 3600, nonce: badNonce ? "incorrect" : nonce }) });
  };
  const openExternal = async (url: string) => {
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(origin + "/api/accounts/authorize");
    const query = parsed.searchParams;
    authQueries.push(query);
    nonce = query.get("nonce")!; challenge = query.get("code_challenge")!; redirect = query.get("redirect_uri")!;
    const target = new URL(redirect);
    expect(target.hostname).toBe("127.0.0.1"); expect(target.pathname).toBe("/auth/callback");
    if (wrongState) {
      const invalid = new URL(target);
      invalid.search = new URLSearchParams({ state: "wrong", error: "access_denied" }).toString();
      expect((await fetch(invalid)).status).toBe(400);
    }
    target.search = new URLSearchParams({ state: query.get("state")!, ...(deny ? { error: "access_denied" } : { code: "fixture-code", ...(query.get("client_id") === "dynamic_agent_client" ? { client_id: "oaiapp_fixture" } : {}) }) }).toString();
    ++callbackCount;
    const response = await fetch(target);
    expect(response.status).toBe(deny ? 400 : 200);
  };
  const make = (overrides: Partial<PlanAuthDeps> = {}) => new ChatGptPlanAuth(paths, { storage, fetcher, openExternal, ...overrides });
  const auth = make();
  await auth.initialize();
  return { auth, make, paths, authQueries, tokenForms,
    get refreshCount() { return refreshCount; }, get revokeCount() { return revokeCount; }, get callbackCount() { return callbackCount; },
    set badNonce(v: boolean) { badNonce = v; }, set failExchange(v: boolean) { failExchange = v; },
    set weak(v: boolean) { weak = v; }, set wrongState(v: boolean) { wrongState = v; },
    set identity(v: string) { identity = v; }, set expires(v: number) { expires = v; },
    set granted(v: string) { granted = v; }, set refresh(v: boolean) { refresh = v; },
    set failRefresh(v: boolean) { failRefresh = v; }, set deny(v: boolean) { deny = v; },
    set redirectDiscovery(v: boolean) { redirectDiscovery = v; },
    set refreshGate(v: Promise<void>) { refreshGate = v; }, set onRefresh(v: () => void) { onRefresh = v; },
    set failRevoke(v: boolean) { failRevoke = v; } };
}

describe("ChatGPT plan main OAuth lifecycle (synthetic fixtures only)", () => {
  it("registers, verifies signed identity, restarts without network, reauthorizes and disconnects", async () => {
    const f = await fixture();
    f.wrongState = true;
    await f.auth.connect();
    const status = f.auth.summary();
    expect(status.state).toBe("connected");
    expect(status.providerId).toMatch(/^[0-9a-f]{32}$/);
    expect(f.authQueries[0]!.get("client_id")).toBe("dynamic_agent_client");
    expect(f.authQueries[0]!.get("agent_name_hint")).toBe("YapExam");
    const bytes = await readFile(chatGPTPlanAuthFile(f.paths), "utf8");
    expect(bytes).not.toContain("synthetic-access");
    expect(bytes).not.toContain("fixture-user");
    expect((await stat(chatGPTPlanAuthFile(f.paths))).mode & 0o777).toBe(0o600);
    f.auth.dispose();
    const restarted = f.make();
    await restarted.initialize();
    expect(restarted.summary()).toEqual(status);
    expect(f.tokenForms).toHaveLength(1);
    await restarted.connect();
    expect(restarted.summary()).toEqual(status);
    expect(f.authQueries[1]!.get("client_id")).toBe("oaiapp_fixture");
    expect(f.authQueries[1]!.has("agent_name_hint")).toBe(false);
    expect(f.authQueries[1]!.get("ext_agent_host_id")).toBe(f.authQueries[0]!.get("ext_agent_host_id"));
    expect(await restarted.disconnect()).toEqual({ revocation: "confirmed" });
    expect(f.revokeCount).toBe(1);
    expect(restarted.summary()).toEqual({ providerId: null, state: "disconnected" });
    await expect(readFile(chatGPTPlanAuthFile(f.paths))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(chatGPTPlanHostFile(f.paths), "utf8")).toContain("urn:uuid:");
    await restarted.connect();
    expect(restarted.summary().providerId).not.toBe(status.providerId);
    expect(f.authQueries[2]!.get("client_id")).toBe("dynamic_agent_client");
    restarted.dispose();
  });
  it("distinguishes a renewable connection from a fresh access token without performing I/O", async () => {
    const f = await fixture();
    await f.auth.connect();
    const saved = await readFile(chatGPTPlanAuthFile(f.paths));
    const now = Date.now();
    const clock = vi.spyOn(Date, "now");
    try {
      for (const [elapsed, required] of [[0, false], [3_541_000, true], [3_601_000, true]] as const) {
        clock.mockReturnValue(now + elapsed);
        expect(f.auth.summary().state).toBe("connected");
        expect(f.auth.summary().renewalRequired).toBe(required);
      }
      expect(f.refreshCount).toBe(0);
      expect(await readFile(chatGPTPlanAuthFile(f.paths))).toEqual(saved);
    } finally { clock.mockRestore(); f.auth.dispose(); }
  });
  it("retains pending issued registration after failed exchange across restart", async () => {
    const f = await fixture(); f.failExchange = true;
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "permission" });
    expect(f.auth.summary().providerId).toBeNull();
    f.auth.dispose();
    const restarted = f.make(); await restarted.initialize(); f.failExchange = false;
    await restarted.connect();
    expect(f.authQueries[1]!.get("client_id")).toBe("oaiapp_fixture");
    expect(restarted.summary().state).toBe("connected");
    restarted.dispose();
  });
  it("rejects incorrect nonce, account mismatch and missing permission without replacing a grant", async () => {
    const f = await fixture(); f.badNonce = true;
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "bad_response" });
    expect(f.auth.summary().providerId).toBeNull();
    f.badNonce = false; await f.auth.connect();
    const initial = f.auth.summary();
    f.identity = "other-user";
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "account_mismatch" });
    expect(f.auth.summary()).toEqual(initial);
    f.identity = "fixture-user"; f.granted = "openid offline_access resource.invoke";
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "permission" });
    expect(f.auth.summary()).toEqual(initial);
    f.auth.dispose();
  });
  it("refuses weak storage, denial and foreign JWKS origin", async () => {
    const f = await fixture(); f.weak = true;
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "storage" });
    expect(f.callbackCount).toBe(0);
    f.weak = false; f.deny = true;
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "denied" });
    expect(f.tokenForms).toHaveLength(0);
    f.deny = false; f.redirectDiscovery = true;
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "bad_response" });
    expect(f.auth.summary().providerId).toBeNull();
    f.auth.dispose();
  });
  it("shares refresh across concurrent callers and rejects stale generation revocation", async () => {
    const f = await fixture(); f.expires = 1;
    await f.auth.connect();
    const id = f.auth.summary().providerId!;
    const values = await Promise.all([1, 2].map(() => f.auth.withAccessToken(id, undefined, async (token, _signal, generation) => ({ token, generation }))));
    expect(f.refreshCount).toBe(1);
    expect(values[0]).toEqual(values[1]); expect(values[0]!.token).toBe("synthetic-rotated");
    await f.auth.markRevoked(id, values[0]!.generation - 1);
    expect(f.auth.summary().state).toBe("connected");
    await f.auth.markRevoked(id, values[0]!.generation);
    expect(f.auth.summary().state).toBe("reconnect-required");
    f.auth.dispose();
  });
  it("blocks invalidated refresh and does not refresh without renewable grant", async () => {
    const f = await fixture(); f.expires = 1; f.failRefresh = true;
    await f.auth.connect();
    await expect(f.auth.withAccessToken(f.auth.summary().providerId!, undefined, async () => "unexpected")).rejects.toMatchObject({ kind: "permission" });
    expect(f.auth.summary().state).toBe("reconnect-required");
    await f.auth.disconnect(); f.failRefresh = false; f.refresh = false;
    f.granted = "openid resource.invoke chatgpt.tokens.use.direct";
    await f.auth.connect();
    const count = f.refreshCount;
    expect(await f.auth.withAccessToken(f.auth.summary().providerId!, undefined, async token => token)).toBe("synthetic-access");
    expect(f.refreshCount).toBe(count);
    f.auth.dispose();
  });
  it("cancels a pending browser flow and aborts active resource work on disconnect", async () => {
    const f = await fixture();
    let opened!: () => void;
    const ready = new Promise<void>(resolve => { opened = resolve; });
    const cancelled = f.make({ openExternal: async () => { opened(); } });
    await cancelled.initialize();
    const pending = cancelled.connect();
    await ready;
    cancelled.cancel();
    await expect(pending).rejects.toMatchObject({ kind: "interrupted" });
    expect(cancelled.summary().providerId).toBeNull();
    cancelled.dispose();
    await f.auth.connect();
    const id = f.auth.summary().providerId!;
    let started!: () => void;
    const active = new Promise<void>(resolve => { started = resolve; });
    const call = f.auth.withAccessToken(id, undefined, async (_token, signal) => {
      started(); await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true })); return "late";
    });
    await active;
    const rejection = expect(call).rejects.toMatchObject({ kind: "interrupted" });
    await f.auth.disconnect(); await rejection;
    expect(f.auth.summary().providerId).toBeNull();
    f.auth.dispose();
  });
  it("cannot resurrect credentials when a refresh response arrives after disconnect", async () => {
    const f = await fixture(); f.expires = 1;
    await f.auth.connect();
    let release!: () => void, started!: () => void;
    f.refreshGate = new Promise<void>(resolve => { release = resolve; });
    const dispatched = new Promise<void>(resolve => { started = resolve; });
    f.onRefresh = started;
    const work = vi.fn(async () => "unexpected");
    const pending = f.auth.withAccessToken(f.auth.summary().providerId!, undefined, work);
    const rejected = expect(pending).rejects.toMatchObject({ kind: "interrupted" });
    await dispatched;
    expect(await f.auth.disconnect()).toEqual({ revocation: "unconfirmed" });
    release(); await rejected;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(work).not.toHaveBeenCalled();
    expect(f.auth.summary()).toEqual({ providerId: null, state: "disconnected" });
    await expect(readFile(chatGPTPlanAuthFile(f.paths))).rejects.toMatchObject({ code: "ENOENT" });
    f.auth.dispose();
  });
  it("reports remote revocation failure but removes credentials locally", async () => {
    const f = await fixture(); await f.auth.connect(); f.failRevoke = true;
    expect(await f.auth.disconnect()).toEqual({ revocation: "unconfirmed" });
    expect(f.auth.summary()).toEqual({ providerId: null, state: "disconnected" });
    await expect(readFile(chatGPTPlanAuthFile(f.paths))).rejects.toMatchObject({ code: "ENOENT" });
    f.auth.dispose();
  });
  it("rejects overflowed token expiry without publishing a usable registration", async () => {
    const f = await fixture(); f.expires = 1e300;
    await expect(f.auth.connect()).rejects.toMatchObject({ kind: "bad_response" });
    expect(f.auth.summary().providerId).toBeNull(); f.auth.dispose();
  });
});
