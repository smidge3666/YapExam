import { isMobile, isWeb } from "../mobile-lifecycle.js";
import type { AppViewSnapshot, Dispose, PaperContentSnapshot, PluginAgentErrorReason, PaperSnapshot, PluginCapability, PluginContext, PluginManifest,
  PluginModule, ThemeSnapshot } from "@shared/plugin-sdk.js";
import type { PluginsConfigPatch, PluginsHostSnapshot } from "@shared/plugin-ipc.js";
import type { Result } from "@shared/types.js";
import { assetSegments } from "@shared/plugin-paths.js";
import { corePlugins, type CorePlugin } from "./core-plugins.js";
import { Registry, type Registration } from "./registry.js";

type PaperActions = Pick<PluginContext["paper"], "insertDraftText" | "navigatePage" | "toggleTab">;
type Loaded = { default?: PluginModule; plugin?: PluginModule; styles?: string };
type Live = { lifetime: AbortController; cleanups: Set<Dispose>; module?: PluginModule; unloading?: boolean };
export async function unwrap<T>(response: Promise<Result<T>>): Promise<T> {
  const result = await response;
  if (!result.ok) throw Error(result.error.message);
  return result.value;
}

async function bounded<T>(work: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("Plugin timed out.")), ms);
    })]);
  } finally { clearTimeout(timer); }
}

export function pluginUrl(id: string, path: string, mobile: boolean, revision: number) {
  const prefix = mobile ? "https://localhost/_yapexam_plugin/" : "yapexam-plugin://";
  return prefix + id + "/" + assetSegments(path).map(encodeURIComponent).join("/") + "?rev=" + revision;
}

export class PluginHost extends Registry {
  private live = new Map<string, Live>();
  private appListeners = new Set<Dispose>();
  private paperListeners = new Set<Dispose>();
  private revision = Date.now();
  private nextModal = 0;
  private queue = Promise.resolve();
  private view: AppViewSnapshot = { view: "welcome", subjectId: null, sessionId: null };
  private theme: ThemeSnapshot = { name: "", dark: false };
  private narrow = false;
  private paper: PaperSnapshot | null = null;
  private paperContent: PaperContentSnapshot | null = null;
  private actions?: PaperActions;
  get mobile() { return isWeb() ? isMobile() : this.initialMobile; }

  constructor(readonly version: string, private readonly initialMobile: boolean, readonly core: readonly CorePlugin[] = corePlugins,
    private readonly loadModule: (url: string) => Promise<Loaded> = url => import(/* @vite-ignore */ url)) { super(); }

  get hasPaper() { return !!this.paper; }
  get hasChoice() { return !!this.paper?.selectedUnit?.choice; }
  setApp(view: AppViewSnapshot, theme: ThemeSnapshot, narrow: boolean) {
    if (JSON.stringify([view, theme, narrow]) === JSON.stringify([this.view, this.theme, this.narrow])) return;
    this.view = Object.freeze(view);
    this.theme = Object.freeze(theme);
    this.narrow = narrow;
    this.notify(this.appListeners);
  }
  setPaper(paper: PaperSnapshot | null, actions?: PaperActions, content: PaperContentSnapshot | null = null) {
    this.actions = actions;
    if (!paper?.selectedUnit) content = null;
    if (JSON.stringify(paper) === JSON.stringify(this.paper) && JSON.stringify(content) === JSON.stringify(this.paperContent)) return;
    if (content?.grade) Object.freeze(content.grade);
    this.paperContent = content && Object.freeze(content);
    if (paper?.selectedUnit) Object.freeze(paper.selectedUnit);
    this.paper = paper && Object.freeze(paper);
    this.notify(this.paperListeners);
  }
  private notify(listeners: Set<Dispose>) {
    for (const fn of listeners) {
      try { fn(); } catch { this.warn(); }
    }
  }
  warn = () => this.update({ notice: { tone: "error", message: "A plugin action failed." } });
  refresh(reload = false) {
    return this.apply(() => unwrap(window.harness[reload ? "plugins:rescan" : "plugins:state"](undefined)), reload);
  }
  configure(patch: PluginsConfigPatch) {
    return this.apply(() => unwrap(window.harness["plugins:setConfig"](patch)));
  }
  async uninstall(id: string, deleteData: boolean) {
    try {
      await this.apply(async () => {
        // Finish the last storage write before the user’s delete decision takes effect.
        await this.unload(id);
        return unwrap(window.harness["plugins:uninstall"]({ id, deleteData }));
      });
    } catch (error) {
      await this.refresh();
      throw error;
    }
  }
  apply(read: () => Promise<PluginsHostSnapshot>, reload = false) {
    const work = this.queue.then(async () => {
      const config = await read();
      this.update({ config });
      const wanted = new Map<string, { manifest: PluginManifest; core?: CorePlugin }>();
      for (const core of this.core) {
        const { id } = core.manifest;
        if ((config.enabled[id] ?? core.defaultEnabled) && !Object.hasOwn(config.crashDisabled, id)) {
          wanted.set(id, { manifest: core.manifest, core });
        }
      }
      if (config.thirdPartyEnabled && !config.safeMode) for (const manifest of config.plugins) {
        if (config.enabled[manifest.id] === true && !Object.hasOwn(config.crashDisabled, manifest.id)) {
          wanted.set(manifest.id, { manifest });
        }
      }
      await Promise.all([...this.live.keys()].filter(id => reload || !wanted.has(id)).map(id => this.unload(id)));
      await Promise.all([...wanted.values()].filter(p => !this.live.has(p.manifest.id)).map(p => this.load(p.manifest, p.core)));
    });
    this.queue = work.catch(() => {}); // The caller reports the error. Keep later operations runnable.
    return work;
  }
  stop() {
    this.queue = this.queue.then(async () => { await Promise.all([...this.live.keys()].map(id => this.unload(id))); });
    return this.queue;
  }
  private async unload(id: string) {
    const live = this.live.get(id);
    if (!live || live.unloading) return;
    live.unloading = true;
    live.lifetime.abort();
    try {
      await bounded(Promise.resolve(live.module?.onunload?.()), 1500);
    } catch { this.warn(); }
    finally {
      this.live.delete(id);
      for (const dispose of [...live.cleanups].reverse()) {
        try { dispose(); } catch { this.warn(); }
      }
      this.status(id, "idle");
    }
  }

  private async load(manifest: PluginManifest, core?: CorePlugin) {
    const { id } = manifest, rev = ++this.revision;
    const live: Live = { lifetime: new AbortController(), cleanups: new Set() };
    this.live.set(id, live);
    this.status(id, "loading");
    const ctx = this.context(manifest, live, rev);
    const start = async () => {
      const loaded: Loaded = core ? await core.load() : await this.loadModule(ctx.ui.assetUrl(manifest.entry ?? "main.js"));
      if (this.live.get(id) !== live || live.unloading) return;
      live.module = loaded.default ?? loaded.plugin;
      if (!live.module?.onload) throw Error("Expected a plugin module.");
      let css = core ? loaded.styles : undefined;
      if (!core && manifest.styles) {
        const response = await fetch(ctx.ui.assetUrl(manifest.styles), { cache: "no-store" });
        if (!response.ok) throw Error("Failed to read stylesheet.");
        css = await response.text();
      }
      if (this.live.get(id) !== live || live.unloading) return;
      if (css) {
        const style = document.createElement("style");
        style.dataset.pluginId = id;
        style.textContent = css;
        document.head.appendChild(style);
        ctx.onCleanup(() => style.remove());
      }
      await live.module.onload(ctx);
    };
    try {
      await bounded(start(), 8000);
      this.status(id, "active");
    } catch {
      await this.unload(id);
      this.status(id, "error", "Startup failed");
      try {
        const config = await unwrap(window.harness["plugins:recordBootCrash"]({ id }));
        this.update({ config });
      } catch { this.warn(); }
    }
  }

  private context(manifest: PluginManifest, live: Live, revision: number): PluginContext {
    const host = this, { id } = manifest;
    const requireActive = (capability?: PluginCapability) => {
      if (host.live.get(id) !== live || live.unloading && capability !== "storage" ||
          capability && !manifest.capabilities.includes(capability)) throw Error("Plugin action unavailable.");
    };
    const track = (fn: Dispose): Dispose => {
      requireActive();
      const dispose = () => { if (live.cleanups.delete(dispose)) fn(); };
      live.cleanups.add(dispose);
      return dispose;
    };
    const subscribe = (listeners: Set<Dispose>, fn: Dispose) => {
      const invoke = () => fn();
      const remove = track(() => listeners.delete(invoke));
      listeners.add(invoke);
      return remove;
    };
    const surface = (type: "paperTabs" | "floatingTools" | "sidebarViews" | "settingsPanes") =>
      (def: Registration["def"]) => {
        requireActive("ui");
        return track(host.register(type, ctx, def));
      };
    const save = async (data: unknown) => {
      requireActive("storage");
      await unwrap(window.harness["plugins:writeData"]({ id, data }));
    };
    const agentError = (reason: PluginAgentErrorReason) => Object.assign(Error(reason), { reason });
    const ctx: PluginContext = {
      manifest: Object.freeze({ ...manifest,
        agentRoles: manifest.agentRoles && Object.freeze(manifest.agentRoles.map(role => Object.freeze({ ...role }))),
        capabilities: Object.freeze([...manifest.capabilities]) }),
      app: {
        version: host.version, get platform() { return host.mobile ? "mobile" as const : "desktop" as const; },
        get narrowMobile() { return host.narrow; },
        get theme() { return host.theme; },
        get activeView() { return host.view; },
        subscribe: fn => subscribe(host.appListeners, fn),
      },
      agents: {
        async run(roleId, input, options = {}) {
          try { requireActive("agents"); } catch { throw agentError("interrupted"); }
          if (!manifest.agentRoles?.some(role => role.id === roleId)) throw agentError("unassigned");
          const { subjectId, timeoutMs, signal } = options;
          const abort = new DOMException("Aborted", "AbortError");
          if (signal?.aborted) throw abort;
          const request = { pluginId: id, requestId: crypto.randomUUID() };
          const lifetime = live.lifetime.signal;
          let sentCancel = false;
          let cancel!: () => void;
          const cancelled = new Promise<never>((_, reject) => {
            cancel = () => {
              if (sentCancel) return;
              sentCancel = true;
              reject(abort);
              void window.harness["plugins:cancelAgent"](request).catch(() => {});
            };
            signal?.addEventListener("abort", cancel, { once: true });
            lifetime.addEventListener("abort", cancel, { once: true });
          });
          try {
            const reply = await Promise.race([window.harness["plugins:runAgent"]({
              ...request, roleId, content: input.content, subjectId, timeoutMs,
            }).catch(() => { throw agentError("response"); }), cancelled]);
            if (signal?.aborted || lifetime.aborted) throw abort;
            if (!reply.ok) throw agentError("response");
            if ("reason" in reply.value) throw agentError(reply.value.reason);
            return reply.value.result;
          } finally {
            signal?.removeEventListener("abort", cancel);
            lifetime.removeEventListener("abort", cancel);
          }
        },
      },
      paper: {
        getContent() { requireActive("paper.content"); return host.paperContent; },
        getSnapshot() { requireActive("paper.read"); return host.paper; },
        subscribe(fn) { requireActive("paper.read"); return subscribe(host.paperListeners, fn); },
        insertDraftText(text, mode) {
          requireActive("paper.draft");
          return host.actions?.insertDraftText(text, mode) ?? { ok: false, reason: "no-paper" };
        },
        navigatePage(slot, page) {
          requireActive("paper.navigate");
          return !!host.actions?.navigatePage(slot, page);
        },
        toggleTab(tab) {
          requireActive("ui");
          const key = id + ":" + tab;
          if (host.snapshot().paperTabs.some(t => t.key === key)) host.actions?.toggleTab(key);
        },
      },
      ui: {
        registerPaperTab: surface("paperTabs"), registerSidebarView: surface("sidebarViews"),
        registerSettingsPane: surface("settingsPanes"), registerFloatingTool: surface("floatingTools"),
        assetUrl(path) { requireActive(); return pluginUrl(id, path, host.mobile, revision); },
        showToast(message, tone = "info") {
          requireActive("ui");
          host.update({ notice: { message: String(message).slice(0, 500), tone: String(tone) } });
        },
        openModal(def) {
          requireActive("ui");
          return track(host.register("activeModals", ctx, { id: "modal-" + ++host.nextModal, label: def.title, mount: def.mount }));
        },
      },
      commands: {
        registerCommand(def) { requireActive("commands"); return track(host.register("commands", ctx, def)); },
      },
      storage: {
        async load<T>() {
          requireActive("storage");
          return (await unwrap(window.harness["plugins:readData"]({ id }))).data as T | null;
        },
        save, clear: () => save(null),
      },
      onCleanup: track,
    };
    Object.freeze(ctx.agents);
    Object.freeze(ctx.app);
    Object.freeze(ctx.paper);
    Object.freeze(ctx.ui);
    Object.freeze(ctx.storage);
    Object.freeze(ctx.commands);
    return Object.freeze(ctx);
  }
}
