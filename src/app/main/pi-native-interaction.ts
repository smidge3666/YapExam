import { randomUUID } from "node:crypto";
import type { AuthInteraction } from "@earendil-works/pi-ai";
import type { PiNativePrompt } from "@shared/types.js";

type Owner = { identity: object; live: () => boolean };
type Pending = { owner: Owner; controller: AbortController; id: string; url?: string;
  resolve?: (value: string) => void; reject?: (error: Error) => void };
const cancelled = () => new Error("Native connection cancelled");

/** Only the pinned OpenRouter flow has a reviewed projection. No raw SDK events cross IPC. */
export function validatedOpenRouterBrowserUrl(value: string): string {
  const url = new URL(value);
  if (url.origin !== "https://openrouter.ai" || url.pathname !== "/auth" || url.username || url.password || url.hash ||
      [...url.searchParams.keys()].sort().join(",") !== "callback_url,code_challenge,code_challenge_method" ||
      url.searchParams.get("code_challenge_method") !== "S256" ||
      !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get("code_challenge") ?? "")) throw cancelled();
  const callback = new URL(url.searchParams.get("callback_url") ?? "");
  if (callback.protocol !== "http:" || callback.hostname !== "127.0.0.1" || !callback.port || callback.username || callback.password || callback.search || callback.hash ||
      !/^\/oauth\/callback\/[a-f0-9-]{36}$/.test(callback.pathname)) throw cancelled();
  return url.toString();
}

export class PiNativeInteractionBroker {
  #pending = new Map<string, Pending>();

  begin(upstreamId: string, owner: Owner): AuthInteraction {
    if (upstreamId !== "openrouter" || !owner.live() || this.#pending.has(upstreamId)) throw cancelled();
    const p: Pending = { owner, controller: new AbortController(), id: randomUUID() };
    this.#pending.set(upstreamId, p);
    const active = () => this.#pending.get(upstreamId) === p && owner.live() && !p.controller.signal.aborted;
    return {
      signal: p.controller.signal,
      notify: event => {
        if (!active()) throw cancelled();
        if (event.type === "auth_url") p.url = validatedOpenRouterBrowserUrl(event.url);
        else if (event.type !== "progress") throw cancelled();
      },
      prompt: prompt => new Promise<string>((resolve, reject) => {
        if (!active() || prompt.type !== "manual_code" || p.resolve || prompt.signal?.aborted) { reject(cancelled()); return; }
        const clean = () => { p.resolve = undefined; p.reject = undefined; prompt.signal?.removeEventListener("abort", abort); p.controller.signal.removeEventListener("abort", abort); };
        const abort = () => { clean(); reject(cancelled()); };
        p.resolve = value => { clean(); resolve(value); };
        p.reject = abort;
        prompt.signal?.addEventListener("abort", abort, { once: true });
        p.controller.signal.addEventListener("abort", abort, { once: true });
      }),
    };
  }

  prompt(upstreamId: string, owner: Owner): PiNativePrompt | null {
    const p = this.#pending.get(upstreamId);
    if (!p || p.owner.identity !== owner.identity || !p.owner.live() || !owner.live()) return null;
    if (!p.url && !p.resolve) return null;
    return { id: p.id, kind: p.resolve ? "manual" : "browser", message: p.resolve ? "Complete sign-in in your browser, or paste the authorization code." : "Open your browser to authorize this connection.", canOpenBrowser: !!p.url };
  }

  active(upstreamId: string, owner: Owner): boolean {
    const p = this.#pending.get(upstreamId);
    return !!p && p.owner.identity === owner.identity && p.owner.live() && owner.live() && !p.controller.signal.aborted;
  }

  #require(upstreamId: string, id: string, owner: Owner): Pending {
    const p = this.#pending.get(upstreamId);
    if (!p || p.id !== id || p.owner.identity !== owner.identity || !p.owner.live() || !owner.live() || p.controller.signal.aborted) throw cancelled();
    return p;
  }

  browserUrl(upstreamId: string, id: string, owner: Owner): string {
    const p = this.#require(upstreamId, id, owner);
    if (!p.url) throw cancelled();
    return p.url;
  }

  respond(upstreamId: string, id: string, owner: Owner, value: string): void {
    const p = this.#require(upstreamId, id, owner);
    if (!p.resolve || typeof value !== "string" || !value.trim() || value.length > 4096 || /[\r\n\0]/.test(value)) throw cancelled();
    p.resolve(value);
  }

  cancel(upstreamId: string, owner?: Owner): void {
    const p = this.#pending.get(upstreamId);
    if (!p) return;
    if (owner && p.owner.identity !== owner.identity) throw cancelled();
    this.#pending.delete(upstreamId);
    p.controller.abort();
    p.reject?.(cancelled());
  }

  finish(upstreamId: string, interaction: AuthInteraction): void {
    if (this.#pending.get(upstreamId)?.controller.signal === interaction.signal) this.cancel(upstreamId);
  }

  dispose(): void { for (const id of this.#pending.keys()) this.cancel(id); }
}
