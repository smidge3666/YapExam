import type { IpcContract, IpcRequest } from "@shared/ipc.js";
import type { ClientPeer, ShellHost } from "../../app/main/router-host.js";
import { MOBILE_RESOURCES_ROOT } from "./fs-backend.js";
import type { YapExamNativePlugin } from "./native-plugin.js";
import { createOpenSpeechSocket } from "./speech-socket-mobile.js";

/** The event surface also permits a headless EventTarget in the boot tests. */
export interface MobileWindow extends EventTarget {
  readonly document?: Pick<Document, "visibilityState" | "hasFocus" | "addEventListener" | "removeEventListener">;
}

export function createMobileShellHost(options: {
  native: YapExamNativePlugin;
  antigravity?: ShellHost["antigravity"];
  window: MobileWindow;
  appVersion: string;
  openPracticeDb: ShellHost["openPracticeDb"];
}) {
  const { native, window, appVersion, openPracticeDb } = options;
  let live = true;
  const resets = new Set<{ listener: () => void; includeBlur: boolean }>();
  const listeners = new Map<keyof IpcContract, Set<(payload: never) => void>>();
  const reset = (blur: boolean) => {
    for (const entry of [...resets]) {
      if (blur && !entry.includeBlur) continue;
      try { entry.listener(); } catch { /* Other leases must still be released. */ }
    }
  };
  const blur = () => reset(true);
  const visibility = () => { if (window.document?.visibilityState === "hidden") blur(); };
  const depart = () => {
    if (!live) return;
    live = false;
    reset(false);
    options.antigravity?.reset();
    resets.clear();
    listeners.clear();
    window.removeEventListener("blur", blur);
    window.removeEventListener("pagehide", depart);
    window.document?.removeEventListener("visibilitychange", visibility);
  };
  window.addEventListener("blur", blur);
  window.addEventListener("pagehide", depart);
  window.document?.addEventListener("visibilitychange", visibility);

  const peer: ClientPeer = {
    id: 1,
    ownerIdentity: {},
    isLive: () => live,
    isFocused: () => live && (window.document
      ? window.document.visibilityState !== "hidden" && window.document.hasFocus()
      : true),
    send(channel, payload) {
      if (!live) return;
      for (const listener of [...(listeners.get(channel) ?? [])]) {
        try { listener(structuredClone(payload) as never); } catch { /* A renderer listener cannot fail a core operation. */ }
      }
    },
    onReset(listener, options) {
      if (!live) { listener(); return () => {}; }
      const entry = { listener, includeBlur: options?.includeBlur === true };
      resets.add(entry);
      return () => { resets.delete(entry); };
    },
  };
  function subscribe<C extends keyof IpcContract>(channel: C, listener: (payload: IpcRequest<C>) => void): () => void {
    if (!live) return () => {};
    let group = listeners.get(channel);
    if (!group) listeners.set(channel, group = new Set());
    // Each subscription has independent ownership, including duplicate callbacks.
    const registered = (payload: never) => listener(payload);
    group.add(registered);
    return () => { group.delete(registered); };
  }
  const host: ShellHost = {
    appVersion,
    resourcesDir: MOBILE_RESOURCES_ROOT,
    credentials: native.credentials,
    antigravity: options.antigravity,
    fetcher: globalThis.fetch,
    openSpeechSocket: createOpenSpeechSocket(native),
    openPracticeDb,
    pickPluginZipFile: async () => await native.pickZipFile?.() ?? null,
    pickPdfFile: (slot, _peer) => native.pickPdfFile(slot),
    beginLogShare: (name, _peer) => native.beginLogShare(name),
    automaticOpenAiOAuth: true,
    openExternalUrl: url => native.openExternalUrl(url),
    copyText: value => native.copyText(value),
    activeAnalysisPeer: () => peer.isLive() ? peer : null,
    broadcast: (channel, payload) => peer.send(channel, payload),
  };
  return { host, peer, subscribe, depart };
}
