import {
  ANTIGRAVITY_PROVIDER_ID,
  type AntigravityLoginStatus,
  type AntigravityProviderSummary,
  type DiscoveredModel,
} from "@shared/types.js";
import { AcpFault, runAcp, type AcpLaunch } from "./acp.js";
import {
  executableDigest,
  findAntigravityExecutable,
  launchAntigravity,
  launchAntigravityLogin,
  readAntigravityAccountEmail,
  type AcpLoginProcess,
} from "./process.js";
import { log } from "../logger.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import type { DispatchAcp } from "../voice/formatter-caller.js";
import { qaBudgetEnabled } from "../qa-budget.js";

export type AntigravityRuntime = {
  exe: string;
  digest: string;
  launch(instructions: string): AcpLaunch;
  launchLogin?: () => Promise<AcpLoginProcess>;
  readAccountEmail?: (signal: AbortSignal) => Promise<string | null>;
};

const LOGIN_TIMEOUT_MS = 300_000;
const ALLOWED_LOGIN_HOSTS = new Set(["accounts.google.com", "antigravity.google"]);

function extractLoginUrl(text: string): string | null {
  const matches = text.match(/https:\/\/[^\s"'<>]+(?=\s)/g);
  if (!matches) return null;
  for (const candidate of matches) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "https:" && ALLOWED_LOGIN_HOSTS.has(parsed.hostname)) return parsed.toString();
    } catch { /* ignore malformed URLs */ }
  }
  return null;
}

export function createDesktopAntigravity() {
  const supported = process.platform === "linux" || process.platform === "darwin";
  return new AntigravityProvider(supported ? "disconnected" : "unavailable", async () => {
    const exe = await findAntigravityExecutable();
    if (!exe) throw new AcpFault("unavailable");
    const digest = await executableDigest(exe);
    return {
      exe,
      digest,
      launch: instructions => () => launchAntigravity(exe, instructions, undefined, digest),
      launchLogin: () => launchAntigravityLogin(exe),
      readAccountEmail: signal => readAntigravityAccountEmail(exe, signal, undefined, digest),
    };
  });
}

type State = AntigravityProviderSummary["connectionState"];
type CheckedCli = { runtime: AntigravityRuntime; version: string };
type ActiveLogin = {
  controller: AbortController;
  url: string | null;
  done: Promise<void>;
};

/** Only the current explicit catalog is usable; never discover or sign in on
 * startup. Persisted role selections are inert until the catalog is refreshed. */
export class AntigravityProvider {
  private state: State;
  private revision = 0;
  private models: DiscoveredModel[] = [];
  private accountEmail: string | null = null;
  private last: AntigravityProviderSummary["lastDiscovery"] = null;
  private checked?: CheckedCli;
  private readonly created = new Date().toISOString();
  private discovering = false;
  private activeLogin: ActiveLogin | null = null;
  private lastError: AntigravityLoginStatus["error"] = null;
  private scope = new AbortController();

  constructor(private readonly initial: State, private readonly verify: () => Promise<AntigravityRuntime>) {
    this.state = initial;
  }

  summary(): AntigravityProviderSummary {
    return {
      kind: "antigravity-acp",
      id: ANTIGRAVITY_PROVIDER_ID,
      label: "Google Antigravity",
      connectionState: this.state,
      catalogRevision: this.revision,
      ...(this.accountEmail ? { accountEmail: this.accountEmail } : {}),
      models: this.models,
      modelConfigs: [],
      createdAt: this.created,
      updatedAt: this.last?.at ?? this.created,
      lastDiscovery: this.last,
    };
  }

  loginStatus(): AntigravityLoginStatus {
    return {
      summary: this.summary(),
      canOpenBrowser: !!this.activeLogin?.url,
      error: this.lastError,
    };
  }

  loginUrl(): string | null {
    return this.activeLogin?.url ?? null;
  }

  private clear(state: State) {
    this.state = state;
    this.checked = undefined;
    this.models = [];
    this.accountEmail = null;
    this.revision++;
  }

  /** Remove the local connection, not the CLI login. Outstanding operations may not restore it. */
  reset() {
    const login = this.activeLogin;
    this.activeLogin = null;
    login?.controller.abort();
    this.scope.abort();
    this.scope = new AbortController();
    this.discovering = false;
    this.last = null;
    this.lastError = null;
    this.clear(this.initial);
  }

  async cancelLogin() {
    const login = this.activeLogin;
    if (!login) return;
    login.controller.abort();
    await login.done.catch(() => {});
  }

  async startLogin(openExternal: (url: string) => Promise<void>, onConnected?: () => Promise<void>) {
    if (qaBudgetEnabled() || this.initial === "unavailable") throw new AcpFault("unavailable");
    if (this.activeLogin || this.discovering) return;
    const scope = this.scope;
    this.lastError = null;
    let runtime: AntigravityRuntime;
    try {
      runtime = await this.verify();
    } catch (error) {
      if (scope === this.scope) {
        this.lastError = "unavailable";
        this.clear("unavailable");
      }
      throw error instanceof AcpFault ? error : new AcpFault("unavailable");
    }
    if (!runtime.launchLogin) {
      if (scope === this.scope) {
        this.lastError = "unavailable";
        this.clear("unavailable");
      }
      throw new AcpFault("unavailable");
    }
    const proc = await runtime.launchLogin();
    if (scope !== this.scope) {
      await proc.close().catch(() => {});
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, scope.signal, AbortSignal.timeout(LOGIN_TIMEOUT_MS)]);
    this.clear("connecting");
    const login: ActiveLogin = { controller, url: null, done: Promise.resolve() };
    this.activeLogin = login;

    let stdoutBuf = "";
    let stderrBuf = "";
    const onAbort = () => { void proc.close().catch(() => {}); };
    signal.addEventListener("abort", onAbort, { once: true });

    const checkLoginUrl = (buffer: string) => {
      if (login.url) return;
      const url = extractLoginUrl(buffer);
      if (url) {
        login.url = url;
        if (this.activeLogin === login && !signal.aborted) void openExternal(url).catch(() => {});
      }
    };
    proc.child.stdout?.on("data", (chunk: Buffer | string) => {
      if (stdoutBuf.length >= 16_384) return;
      stdoutBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      checkLoginUrl(stdoutBuf);
    });
    proc.child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderrBuf.length >= 8_192) return;
      stderrBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      checkLoginUrl(stderrBuf);
    });

    login.done = (async () => {
      const code = await new Promise<number | null>(resolve => {
        proc.child.once("exit", exitCode => resolve(exitCode));
        proc.child.once("error", () => resolve(null));
      });
      signal.removeEventListener("abort", onAbort);
      await proc.close().catch(() => {});
      if (scope !== this.scope || this.activeLogin !== login) return;
      if (controller.signal.aborted || scope.signal.aborted) {
        this.activeLogin = null;
        this.lastError = null;
        this.clear("disconnected");
        return;
      }
      if (code === 0 && !signal.aborted) {
        // Keep the connecting lock and cancel handle active through post-login discovery,
        // while hiding the now-finished OAuth URL.
        login.url = null;
        await this.runDiscovery(AbortSignal.any([controller.signal, scope.signal]), {
          keepConnecting: true,
          login,
          onConnected,
        });
        if (this.activeLogin === login) this.activeLogin = null;
        return;
      }
      this.activeLogin = null;
      this.lastError = /keyring|secret\s*service|keychain/i.test(stderrBuf) ? "keyring" : "login";
      this.clear("authentication");
    })();
  }

  async discover(signal: AbortSignal, onConnected?: () => Promise<void>) {
    if (qaBudgetEnabled() || this.discovering || this.activeLogin || this.initial === "unavailable" || this.initial === "unverified") {
      return this.summary();
    }
    return this.runDiscovery(signal, { onConnected });
  }

  private async runDiscovery(
    callerSignal: AbortSignal,
    options?: { keepConnecting?: boolean; login?: ActiveLogin; onConnected?: () => Promise<void> },
  ) {
    if (qaBudgetEnabled() || this.discovering || this.initial === "unavailable" || this.initial === "unverified") {
      return this.summary();
    }
    const scope = this.scope;
    const signal = AbortSignal.any([callerSignal, scope.signal]);
    this.discovering = true;
    this.lastError = null;
    if (!options?.keepConnecting) this.clear("disconnected");
    try {
      const runtime = await this.verify();
      const { catalog } = await runAcp(runtime.launch(""), signal);
      signal.throwIfAborted();
      if (scope !== this.scope) return this.summary();
      const models: DiscoveredModel[] = catalog.models.map(model => ({
        id: model.id,
        displayName: model.name,
        ownedBy: null,
        contextLength: null,
        reportedThinkingLevelMap: null,
        thinkingLevels: ["off"],
        inputModalities: catalog.acceptsImages ? ["text", "image"] : ["text"],
      }));
      const email = await runtime.readAccountEmail?.(signal).catch(() => null) ?? null;
      signal.throwIfAborted();
      if (scope !== this.scope) return this.summary();
      // Persist provider inclusion before publishing "connected" so the next status poll
      // refreshes a provider list that already contains Google Antigravity.
      await options?.onConnected?.();
      signal.throwIfAborted();
      if (scope !== this.scope) return this.summary();
      if (options?.login && this.activeLogin === options.login) this.activeLogin = null;
      this.models = models;
      this.accountEmail = email;
      this.checked = { runtime, version: catalog.version };
      this.state = "connected";
      this.lastError = null;
      this.revision++;
    } catch (error) {
      if (scope !== this.scope) return this.summary();
      if (options?.login && this.activeLogin === options.login) this.activeLogin = null;
      const kind = error instanceof AcpFault ? error.kind : "unknown";
      if (kind !== "interrupted" && !signal.aborted) {
        log.warn("antigravity.discover.failed", "Antigravity discovery failed", { kind });
      }
      const nextState: State = kind === "authentication" ? "authentication"
        : kind === "interrupted" || signal.aborted ? "disconnected"
        : kind === "unavailable" ? "unavailable"
        : "disconnected";
      this.lastError = kind === "unavailable" ? "unavailable"
        : kind === "timeout" ? "timeout"
        : kind === "authentication" || kind === "interrupted" || signal.aborted ? null
        : "discovery";
      this.clear(nextState);
    } finally {
      if (scope === this.scope) {
        this.last = { at: new Date().toISOString(), ok: this.state === "connected", modelCount: this.models.length };
        this.discovering = false;
      }
    }
    return this.summary();
  }

  readonly dispatch: DispatchAcp = async (input, beforeSend) => {
    const checked = this.checked, rev = this.revision;
    if (!checked || this.state !== "connected" || qaBudgetEnabled()) throw new NativeTransportFault("route");
    const model = this.models.find(row => row.id === input.model);
    if (!model) throw new NativeTransportFault("model");
    if (input.content.some(part => part.type === "image") && !model.inputModalities.includes("image")) {
      throw new NativeTransportFault("unsupported");
    }
    try {
      const { text } = await runAcp(
        checked.runtime.launch(input.instructions),
        AbortSignal.any([input.signal, this.scope.signal]),
        {
          model: input.model,
          content: [...input.content],
          maxOutputBytes: input.maxOutputBytes,
          beforeSend: async () => {
            if (this.revision !== rev || this.checked !== checked || qaBudgetEnabled()) throw new NativeTransportFault("route");
            await beforeSend?.();
            if (this.revision !== rev || this.checked !== checked || qaBudgetEnabled()) throw new NativeTransportFault("route");
          },
        },
        checked.version,
      );
      return text!;
    } catch (error) {
      if (!(error instanceof AcpFault)) throw error; // retain caller's durable admission failure
      if (this.revision === rev && ["authentication", "unavailable", "model", "unsupported"].includes(error.kind)) {
        this.clear(error.kind === "authentication" ? "authentication" : "disconnected");
      }
      throw new NativeTransportFault(error.kind === "authentication" ? "permission" : error.kind === "unavailable" ? "route" : error.kind);
    }
  };
}
