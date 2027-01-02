import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import type { IpcContract, IpcRequest } from "@shared/ipc.js";
import { appPaths, sessionExportStageDir } from "../../app/main/paths.js";
import { newId } from "../../app/main/fs.js";
import type { ClientPeer, SessionArchiveHost, ShellHost } from "../../app/main/router-host.js";
import { exportDurableIdb, importDurableIdb, inspectDurableIdbSummary } from "./durable-backup.js";
import { INDEXED_DB_MARKER } from "./durable-mobile.js";
import { MOBILE_DATA_ROOT, MOBILE_RESOURCES_ROOT } from "./fs-backend.js";
import type { MobileNativeSessionArchive, YapExamNativePlugin } from "./native-plugin.js";
import { mkdir, rm, writeFile } from "./shims/node-fs-promises.js";
import { createOpenSpeechSocket } from "./speech-socket-mobile.js";

function mobileArchiveDbName(subjectId: string, sessionId: string): string {
  return `yapexam-v3-${subjectId}-${sessionId}`;
}

function createMobileSessionArchiveHost(
  nativeArchive: MobileNativeSessionArchive,
  factory: IDBFactory,
): SessionArchiveHost {
  const paths = appPaths(MOBILE_DATA_ROOT);
  return {
    inspectDurableSummary: (subjectId, sessionId) => inspectDurableIdbSummary(mobileArchiveDbName(subjectId, sessionId), factory),
    exportDurable: (subjectId, sessionId) => exportDurableIdb(mobileArchiveDbName(subjectId, sessionId), factory),
    async importDurable(subjectId, sessionId, storagePath, snapshot) {
      await importDurableIdb(mobileArchiveDbName(subjectId, sessionId), snapshot, factory);
      await writeFile(storagePath, INDEXED_DB_MARKER, { flag: "wx", mode: 0o600 });
    },
    async deleteDurable(subjectId, sessionId) {
      await IndexedDbStorage.delete(mobileArchiveDbName(subjectId, sessionId), { indexedDB: factory });
    },
    async prepareExport(defaultName) {
      let shareId: string | null = null;
      let shared = false;
      return {
        async write(entries, check) {
          check();
          const exportStage = sessionExportStageDir(paths, newId());
          await mkdir(exportStage, { mode: 0o700 });
          try {
            const nativeEntries: {
              name: string;
              path: string;
              store: boolean;
              expectedBytes?: number;
              expectedSha256?: string;
            }[] = [];
            for (let index = 0; index < entries.length; index++) {
              const entry = entries[index]!;
              check();
              if (entry.source.kind === "file") {
                nativeEntries.push({
                  name: entry.name,
                  path: entry.source.path,
                  store: entry.compression === "store",
                  ...(entry.source.expectedBytes !== undefined ? { expectedBytes: entry.source.expectedBytes } : {}),
                  ...(entry.source.expectedSha256 !== undefined ? { expectedSha256: entry.source.expectedSha256 } : {}),
                });
              } else {
                const stagedPath = `${exportStage}/${String(index).padStart(4, "0")}.bin`;
                await writeFile(stagedPath, entry.source.bytes, { flag: "wx", mode: 0o600 });
                nativeEntries.push({
                  name: entry.name,
                  path: stagedPath,
                  store: entry.compression === "store",
                  expectedBytes: entry.source.bytes.byteLength,
                });
              }
            }
            check();
            const built = await nativeArchive.build({ defaultName, entries: nativeEntries });
            shareId = built.id;
          } finally {
            await rm(exportStage, { recursive: true, force: true }).catch(() => undefined);
          }
        },
        async finish(canLaunch) {
          if (!shareId || !canLaunch()) return "canceled";
          const outcome = await nativeArchive.share(shareId);
          shared = outcome === "shared";
          return outcome;
        },
        async abort() {
          if (shareId && !shared) {
            const id = shareId;
            shareId = null;
            await nativeArchive.abort(id);
          }
        },
      };
    },
    pickArchive: () => nativeArchive.pickArchive(),
    extractArchive: (archivePath, stageDir) => nativeArchive.extract(archivePath, stageDir),
  };
}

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
  indexedDB?: IDBFactory;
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
  const factory = options.indexedDB ?? globalThis.indexedDB;
  const host: ShellHost = {
    appVersion,
    resourcesDir: MOBILE_RESOURCES_ROOT,
    credentials: native.credentials,
    antigravity: options.antigravity,
    ...(native.sessionArchive && factory ? { sessionArchive: createMobileSessionArchiveHost(native.sessionArchive, factory) } : {}),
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
