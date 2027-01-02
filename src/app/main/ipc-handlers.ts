import { createAppUpdateService } from "./app-update-service.js";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { open, realpath, rename, rm } from "node:fs/promises";
import { app, BrowserWindow, clipboard, dialog, ipcMain, session as electronSession, shell, type WebContents, type WebFrameMain, type WebContentsDidStartNavigationEventParams } from "electron";
import type { DraftFlushStatus, IpcChannel, IpcRequest, IpcResponse } from "@shared/ipc.js";
import type { AppNotification, Result, SubjectSettings } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";
import { log } from "./logger.js";
import { registerAppRouter, toAppError, type CoreServices } from "./app-router.js";
import type { ClientPeer, RouterRegistrar, ShellHost } from "./router-host.js";
import type { SessionAnalysisService } from "./analysis/session-analysis.js";
import { allowCaptureMedia } from "./voice/voice-ipc.js";
import { describeSafeStorage, encryptKey, decryptKey } from "./safe-storage.js";
import { createDesktopAntigravity } from "./antigravity/desktop.js";
import { openNodeSqlDatabase } from "./sql-database-node.js";
import { createDesktopSessionArchiveHost } from "./session-archive-desktop.js";

interface Services extends CoreServices {
  readonly appVersion: string;
  readonly resourcesDir: string;
  readonly acknowledgeDraftFlush: (window: BrowserWindow, requestId: string, status: DraftFlushStatus) => void;
  readonly trustedWindow: (window: BrowserWindow, frameUrl: string) => boolean;
}

export async function registerIpc(services: Services): Promise<SessionAnalysisService> {
  const peers = new WeakMap<ClientPeer, BrowserWindow>();
  const makePeer = (window: BrowserWindow | null, frame: WebFrameMain | null, requireTrusted = true): ClientPeer | null => {
    if (!window || !frame || window.isDestroyed() || window.webContents.isDestroyed()) return null;
    const contents = window.webContents;
    const isLive = () => {
      try {
        return !window.isDestroyed() && !contents.isDestroyed() && frame === contents.mainFrame &&
          (!requireTrusted || services.trustedWindow(window, frame.url));
      } catch { return false; }
    };
    const peer: ClientPeer = {
      id: contents.id,
      ownerIdentity: frame,
      isLive,
      isFocused: () => !window.isDestroyed() && window.isFocused(),
      send: (channel, payload) => {
        if (isLive()) { try { frame.send(channel, payload); } catch { /* frame departed */ } }
      },
      onReset: (cancel, options) => {
        const navigation = (details: WebContentsDidStartNavigationEventParams) => {
          if (details.isMainFrame && !details.isSameDocument) cancel();
        };
        contents.on("did-start-navigation", navigation);
        contents.once("destroyed", cancel);
        contents.once("render-process-gone", cancel);
        if (options?.includeBlur) {
          window.on("blur", cancel);
          window.on("close", cancel);
        }
        return () => {
          contents.removeListener("did-start-navigation", navigation);
          contents.removeListener("destroyed", cancel);
          contents.removeListener("render-process-gone", cancel);
          if (options?.includeBlur) {
            window.removeListener("blur", cancel);
            window.removeListener("close", cancel);
          }
        };
      },
    };
    peers.set(peer, window);
    return peer;
  };
  const windowFor = (peer: ClientPeer): BrowserWindow => {
    const window = peers.get(peer);
    if (!window || window.isDestroyed()) throw appError(E.INVALID, "Request denied.");
    return window;
  };
  const broadcast: ShellHost["broadcast"] = (channel, payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        try { window.webContents.send(channel, payload); } catch { /* document was replaced */ }
      }
    }
  };

  let capture: { peer: ClientPeer; eligible: () => boolean } | undefined;
  const mediaOwnerUrl = (contents: WebContents | null) => {
    try {
      if (!contents || !capture || !capture.eligible() || !capture.peer.isLive() ||
          capture.peer.ownerIdentity !== contents.mainFrame || !BrowserWindow.fromWebContents(contents)?.isFocused()) return null;
      return contents.mainFrame.url;
    } catch { return null; }
  };
  electronSession.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) => {
    const url = mediaOwnerUrl(contents);
    return url !== null && allowCaptureMedia(true, url, permission,
      { ...details, mediaTypes: details.mediaType ? [details.mediaType] : [] }, origin);
  });
  electronSession.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const url = mediaOwnerUrl(contents);
    callback(url !== null && allowCaptureMedia(true, url, permission, details));
  });

  const openExternalUrl = (url: string) => shell.openExternal(url);
  const host: ShellHost = {
    update: createAppUpdateService({ mode: "external", variant: "desktop", currentVersion: services.appVersion,
      platform: process.platform, openExternalUrl, broadcast }),
    antigravity: createDesktopAntigravity(),
    sessionArchive: createDesktopSessionArchiveHost(services.paths, windowFor),
    appVersion: services.appVersion,
    resourcesDir: services.resourcesDir,
    credentials: { describe: describeSafeStorage, encrypt: encryptKey, decrypt: decryptKey },
    openPracticeDb: openNodeSqlDatabase,
    async pickPluginZipFile(peer) {
      const result = await dialog.showOpenDialog(windowFor(peer), {
        title: "Import plugin", properties: ["openFile"], filters: [{ name: "Plugin archives", extensions: ["zip"] }],
      });
      return result.canceled || result.filePaths.length !== 1 ? null : { path: result.filePaths[0]! };
    },
    openPluginsFolder: async () => !await shell.openPath(services.paths.pluginsDir),
    async pickPdfFile(slot, peer) {
      const result = await dialog.showOpenDialog(windowFor(peer), {
        title: slot === "question" ? "Choose question paper PDF" : "Choose answer scheme PDF",
        properties: ["openFile"],
        filters: [{ name: "PDF documents", extensions: ["pdf"] }],
      });
      return result.canceled || result.filePaths.length !== 1 ? null : result.filePaths[0]!;
    },
    async saveAnkiPackage(bytes, peer, check) {
      const result = await dialog.showSaveDialog(windowFor(peer), {
        defaultPath: "YapExam.apkg", filters: [{ name: "Anki deck", extensions: ["apkg"] }],
      });
      if (result.canceled || !result.filePath) return "canceled";
      check();
      const path = result.filePath;
      if (!isAbsolute(path) || extname(path).toLowerCase() !== ".apkg") throw Error("Invalid deck destination");
      const dir = await realpath(dirname(path));
      const rel = relative(await realpath(services.paths.userData), dir);
      if (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel)) throw Error("Private destination");
      const temp = join(dir, ".anki-" + randomUUID() + ".tmp");
      const file = await open(temp, "wx", 0o600);
      try {
        try { await file.writeFile(bytes); } finally { await file.close(); }
        check();
        await rename(temp, join(dir, basename(path)));
        return "saved";
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
    },
    async pickJsonFile(defaultName, peer) {
      const result = await dialog.showSaveDialog(windowFor(peer), { defaultPath: defaultName, filters: [{ name: "JSON", extensions: ["json"] }] });
      return result.canceled ? null : result.filePath ?? null;
    },
    openExternalUrl,
    async copyText(value) { clipboard.writeText(value); },
    activeAnalysisPeer() {
      for (const window of [BrowserWindow.getFocusedWindow(), ...BrowserWindow.getAllWindows()]) {
        if (!window || window.isDestroyed() || window.webContents.isDestroyed()) continue;
        const peer = makePeer(window, window.webContents.mainFrame);
        if (peer?.isLive()) return peer;
      }
      return null;
    },
    broadcast,
    onCaptureLeaseChanged(peer, eligible) {
      capture = peer && eligible ? { peer, eligible } : undefined;
    },
  };
  const registrar: RouterRegistrar = {
    handle(channel, handler) {
      ipcMain.handle(channel, (event, request) => {
        const window = BrowserWindow.fromWebContents(event.sender);
        // Deepgram's existing settings gate requires the main frame; other sensitive
        // channels also require the trusted renderer URL. The core retains the exact
        // per-channel pre/post admission checks and error mapping.
        const peer = makePeer(window, event.senderFrame, !channel.startsWith("deepgram:"));
        return handler(request, peer);
      });
    },
  };

  type WindowChannel = "window:minimize" | "window:toggleFullScreen" | "window:close" | "window:draftFlushResult";
  const handleWindow = <C extends WindowChannel>(
    channel: C, fn: (request: IpcRequest<C>, window: BrowserWindow | null, frame: WebFrameMain | null) => IpcResponse<C>,
  ) => {
    ipcMain.handle(channel, (event, request: IpcRequest<C>): Result<IpcResponse<C>> => {
      try { return { ok: true, value: fn(request, BrowserWindow.fromWebContents(event.sender), event.senderFrame) }; }
      catch (error) {
        const mapped = toAppError(channel as IpcChannel, error);
        const notification: AppNotification = {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          severity: mapped.retryable ? "warning" : "error", title: `Could not complete ${channel}`,
          message: mapped.message, action: null, createdAt: new Date().toISOString(), count: 1, code: mapped.code,
        };
        broadcast("notify:push", notification);
        return { ok: false, error: mapped };
      }
    });
  };
  handleWindow("window:minimize", (_request, window) => { window?.minimize(); });
  handleWindow("window:toggleFullScreen", (_request, window) => {
    if (!window) return { fullScreen: false };
    window.setFullScreen(!window.isFullScreen());
    log.info("window.fullscreen", "Full-screen toggled", { fullScreen: window.isFullScreen() });
    return { fullScreen: window.isFullScreen() };
  });
  handleWindow("window:draftFlushResult", (request, window, frame) => {
    if (!window || !makePeer(window, frame)?.isLive() || !request ||
        typeof request.requestId !== "string" || request.requestId.length !== 36 ||
        (request.status !== "saved" && request.status !== "failed" && request.status !== "busy")) throw appError(E.INVALID, "Request denied.");
    services.acknowledgeDraftFlush(window, request.requestId, request.status);
  });
  handleWindow("window:close", (_request, window) => { window?.close(); });

  const router = await registerAppRouter(registrar, services, host);
  app.once("will-quit", () => { void router.dispose(); });
  return router.sessionService;
}

export type { SubjectSettings };
