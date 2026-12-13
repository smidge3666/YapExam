import { randomUUID } from "node:crypto";
import type { AuthInteraction } from "@earendil-works/pi-ai";
import type { PiNativePrompt } from "@shared/types.js";

type Owner = { identity: object; live: () => boolean };
type Pending = { owner: Owner; controller: AbortController; url?: string; view: PiNativePrompt | null;
  resolve?: (value: string) => void; canCopyCode?: boolean };
const cancelled = () => new Error("Native connection cancelled");

/** Browser URLs are held in main and can only be opened by the active owner. */
export function validatedNativeBrowserUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.toString();
  } catch { /* Never include the rejected URL in an error. */ }
  throw cancelled();
}

// Pi's pinned prompts supply user-facing instructions, but URLs and control characters
// must not cross IPC. Browser/authorization events use fixed messages instead.
function safeText(value: string): string {
  return value.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>]+/gi, "[link omitted]")
    .replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 1024);
}

export class PiNativeInteractionBroker {
  #pending = new Map<string, Pending>();

  begin(upstreamId: string, owner: Owner, autoOpen?: (url: string) => Promise<void>): AuthInteraction {
    if (!owner.live() || this.#pending.has(upstreamId)) throw cancelled();
    const p: Pending = { owner, controller: new AbortController(), view: null };
    this.#pending.set(upstreamId, p);
    const active = () => this.#pending.get(upstreamId) === p && owner.live() && !p.controller.signal.aborted;
    // Native expiry owns socket cleanup. Bound the whole interaction too,
    // including lost bridge events and a stalled token exchange.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (active()) p.controller.abort("timeout");
      }, ms);
    };
    if (autoOpen) {
      deadline(165_000);
      p.controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    }
    const show = (view: Omit<PiNativePrompt, "id">) => { p.view = { id: randomUUID(), ...view }; };
    return {
      signal: p.controller.signal,
      notify: event => {
        // Pi binds before notifying and enters its server cleanup block only
        // after calling prompt. Let an already cancelled mobile flow get there.
        if (autoOpen && !active()) return;
        if (!active()) throw cancelled();
        if (event.type === "auth_url") {
          if (autoOpen) {
            p.url = event.url;
            show({ kind: "info", message: "Waiting for browser authorization…" });
            return;
          }
          p.url = validatedNativeBrowserUrl(event.url);
          if (p.resolve && p.view?.kind === "manual") p.view = { ...p.view, canOpenBrowser: true };
          else if (!p.resolve) show({ kind: "browser", message: "Open your browser to authorize this connection.", canOpenBrowser: true });
        } else if (event.type === "device_code") {
          const url = validatedNativeBrowserUrl(event.verificationUri);
          if (p.resolve || !/^[a-z0-9 -]{1,128}$/i.test(event.userCode)) throw cancelled();
          p.url = event.openBrowserOnConfirm === false ? undefined : url;
          p.canCopyCode = event.copyCodeOnConfirm !== false;
          show({ kind: "device", message: "Enter this user code in your browser to authorize the connection.", userCode: event.userCode, canOpenBrowser: !!p.url, canCopyCode: p.canCopyCode });
        } else if (!p.resolve) {
          if (autoOpen && event.type === "progress") deadline(60_000);
          // Progress after authorization must retire the previous browser/device action.
          p.url = undefined;
          p.canCopyCode = false;
          show({ kind: "info", message: event.type === "info" ? safeText(event.message) : "Completing authorization…" });
        }
      },
      prompt: prompt => new Promise<string>((resolve, reject) => {
        if (!active() || p.resolve || prompt.signal?.aborted) { reject(cancelled()); return; }
        if (autoOpen) {
          // Keep Pi's cancellation race, but never register a manual responder
          // or give the renderer a browser action. Only the listener can win.
          if (prompt.type !== "manual_code" || !p.url) { reject(cancelled()); return; }
          const url = validatedNativeBrowserUrl(p.url);
          p.url = undefined;
          const abort = () => {
            prompt.signal?.removeEventListener("abort", abort);
            p.controller.signal.removeEventListener("abort", abort);
            reject(cancelled());
          };
          prompt.signal?.addEventListener("abort", abort, { once: true });
          p.controller.signal.addEventListener("abort", abort, { once: true });
          void autoOpen(url).catch((error: unknown) => {
            const code = (error as { code?: unknown } | null)?.code;
            if (active() && (code === "E_TIMEOUT" || code === "E_CANCELLED")) {
              p.controller.abort(code === "E_TIMEOUT" ? "timeout" : "cancelled");
            }
            abort();
          });
          return;
        }
        const kind = prompt.type === "manual_code" ? "manual" : prompt.type;
        const options = prompt.type === "select" ? prompt.options.map(({ id, label }) => ({ id, label: safeText(label) })) : undefined;
        if (options && (!options.length || options.some(option => !option.id || option.id.length > 4096 || /[\r\n\0]|:\/\//.test(option.id)) || new Set(options.map(option => option.id)).size !== options.length)) { reject(cancelled()); return; }
        if (kind !== "manual") p.url = undefined;
        p.canCopyCode = false;
        show({ kind, message: kind === "manual" ? "Complete sign-in in your browser, or paste the authorization code or redirect URL." : safeText(prompt.message),
          ...(kind === "manual" && { canOpenBrowser: !!p.url }), ...(kind === "text" && { allowEmpty: true }), ...(options && { options }) });
        const clean = () => {
          p.resolve = undefined; p.url = undefined; p.view = null;
          prompt.signal?.removeEventListener("abort", abort); p.controller.signal.removeEventListener("abort", abort);
        };
        const abort = () => { clean(); reject(cancelled()); };
        p.resolve = value => { clean(); resolve(value); };
        prompt.signal?.addEventListener("abort", abort, { once: true });
        p.controller.signal.addEventListener("abort", abort, { once: true });
      }),
    };
  }

  prompt(upstreamId: string, owner: Owner): PiNativePrompt | null {
    return this.active(upstreamId, owner) ? this.#pending.get(upstreamId)!.view : null;
  }

  active(upstreamId: string, owner: Owner): boolean {
    const p = this.#pending.get(upstreamId);
    return !!p && p.owner.identity === owner.identity && p.owner.live() && owner.live() && !p.controller.signal.aborted;
  }

  #require(upstreamId: string, id: string, owner: Owner): Pending {
    const p = this.#pending.get(upstreamId);
    if (!p || p.view?.id !== id || !this.active(upstreamId, owner)) throw cancelled();
    return p;
  }

  browserUrl(upstreamId: string, id: string, owner: Owner): string {
    const p = this.#require(upstreamId, id, owner);
    if (!p.url || !p.view?.canOpenBrowser) throw cancelled();
    return p.url;
  }

  deviceCode(upstreamId: string, id: string, owner: Owner): string {
    const p = this.#require(upstreamId, id, owner);
    if (!p.canCopyCode || p.view?.kind !== "device" || !p.view.userCode) throw cancelled();
    return p.view.userCode;
  }

  respond(upstreamId: string, id: string, owner: Owner, value: string): void {
    const p = this.#require(upstreamId, id, owner);
    if (!p.resolve || typeof value !== "string" || value.length > 4096 || /[\r\n\0]/.test(value) ||
        (!p.view?.allowEmpty && !value.trim()) ||
        (p.view?.kind === "select" && !p.view.options?.some(option => option.id === value))) throw cancelled();
    p.resolve(value);
  }

  cancel(upstreamId: string, owner?: Owner): void {
    const p = this.#pending.get(upstreamId);
    if (!p) return;
    if (owner && !this.active(upstreamId, owner)) throw cancelled();
    this.#pending.delete(upstreamId);
    p.controller.abort();
  }

  finish(upstreamId: string, interaction: AuthInteraction): void {
    if (this.#pending.get(upstreamId)?.controller.signal === interaction.signal) this.cancel(upstreamId);
  }

  dispose(): void { for (const id of this.#pending.keys()) this.cancel(id); }
}
