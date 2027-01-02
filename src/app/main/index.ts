/**
 * Electron main entry.
 *
 * Security posture (docs/architecture.md): no node integration in the renderer,
 * context isolation on, sandbox on, navigation and new windows denied, CSP set
 * on the response headers, and a single-instance lock because Pi Durable
 * documents no cross-process storage locking (§4A.7).
 */

import { version } from "../../../package.json";
import { app, BrowserWindow, dialog, nativeImage, protocol, session, shell } from "electron";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdir } from "node:fs/promises";
import { ensureWorkspaceVersion, WORKSPACE_REJECTION_MESSAGE } from "./workspace-version.js";

import { appPaths } from "./paths.js";
import { attachFileSink, log } from "./logger.js";
import { ProviderStore } from "./provider-store.js";
import { SubjectStore } from "./subject-store.js";
import { SessionStore } from "./session-store.js";
import { SettingsStore } from "./settings-store.js";
import type { SessionAnalysisService } from "./analysis/session-analysis.js";
import { loadDurable } from "./durable.js";
import { DraftCloseHandshake } from "./draft-close-handshake.js";
import { registerQuestionProtocol } from "./question-protocol.js";

import { PluginStore } from "./plugin-store.js";
import { registerPluginProtocol } from "./plugin-protocol.js";
import { cleanupAbandonedSessionArchiveStaging } from "./session-archive.js";

protocol.registerSchemesAsPrivileged([
  { scheme: "yapexam-plugin", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: "question", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// electron-vite dev sets ELECTRON_RENDERER_URL; an unpackaged production
// smoke launch does not. CSP must follow the actual renderer mode.
const isDev = process.env.NODE_ENV !== "production";
const here = fileURLToPath(new URL(".", import.meta.url));

/** Resources live next to the app in dev, inside it when packaged. */
const resourcesDir = app.isPackaged
  ? join(process.resourcesPath, "app-resources")
  : join(here, "..", "..", "resources");

let mainWindow: BrowserWindow | null = null;
let analysis: SessionAnalysisService | undefined;
let shuttingDown: Promise<void> | undefined;
let quitRequested = false;
let quitDrained = false;
let drainedWindow: BrowserWindow | null = null;
let loadedWindow: BrowserWindow | null = null;
const draftClose = new DraftCloseHandshake<BrowserWindow>();
const rendererFile = join(here, "..", "renderer", "index.html");
const devUrl = isDev ? process.env.ELECTRON_RENDERER_URL : undefined;
const rendererUrl = devUrl ? new URL(devUrl).href : pathToFileURL(rendererFile).href;
const iconPath = devUrl
  ? join(here, "..", "..", "src", "app", "renderer", "public", "icon.png")
  : join(here, "..", "renderer", "icon.png");

// Keep the application identity independent of the profile folder's spelling.
// The old profile is deliberately not migrated. Tests can select their own
// profile; both app stores and Chromium preferences must use that same root.
app.setName("YapExam");
const profileOverride = app.commandLine.getSwitchValue("user-data-dir");
const profileDir = profileOverride
  ? resolve(profileOverride)
  : join(app.getPath("appData"), "yapexam-v3");
let workspaceReady = false;
try {
  ensureWorkspaceVersion(profileDir);
  app.setPath("userData", profileDir);
  app.setPath("sessionData", profileDir);
  workspaceReady = true;
} catch {
  dialog.showErrorBox("YapExam workspace unavailable", WORKSPACE_REJECTION_MESSAGE);
  app.exit(1);
}

// One writer per userData directory (§4A.7).
if (!workspaceReady) {
  // No application services, Chromium session, or workspace lock is opened.
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void start();
}

async function start(): Promise<void> {
  await app.whenReady();
  app.dock?.setIcon(iconPath);

  const paths = appPaths(app.getPath("userData"));
  await mkdir(paths.userData, { recursive: true });
  await cleanupAbandonedSessionArchiveStaging(paths).catch(() => undefined);
  await attachFileSink(paths.mainLogFile);
  // Electron launched with a direct entry file reports 0.0 instead of the app semver.
  const appVersion = app.isPackaged ? app.getVersion() : version;
  log.info("app.start", "Starting", { version: appVersion });

  // Load Pi Durable through its single dynamic-import boundary at startup, so a
  // broken install fails loudly here rather than at first use.
  try {
    const durable = await loadDurable();
    log.info("durable.load", "Pi Durable loaded", { version: durable.version });
  } catch (error) {
    log.error("durable.load", "Pi Durable failed to load", error);
  }

  const providers = new ProviderStore(paths);
  await providers.load();
  const settings = new SettingsStore(paths);
  await settings.load();
  const subjects = new SubjectStore(paths);
  const sessions = new SessionStore(paths, subjects);

  const { registerIpc } = await import("./ipc-handlers.js");
  const plugins = new PluginStore(paths, appVersion);
  registerPluginProtocol(protocol, plugins);
  analysis = await registerIpc({ paths, plugins, appVersion, providers, subjects, sessions, settings, resourcesDir,
    acknowledgeDraftFlush: (window, id, status) => { draftClose.acknowledge(window, id, status); },
    trustedWindow: (window, url) => window === mainWindow && url === rendererUrl });
  registerQuestionProtocol(paths);

  installSecurityPolicy();
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}

function installSecurityPolicy(): void {
  // Vite's React Fast Refresh injects a small inline preamble and connects to
  // its HMR WebSocket during `npm run dev`. Production stays strict; dev gets
  // only the narrowly scoped localhost allowances required by the dev server.
  const contentSecurityPolicy = isDev
    ? "default-src 'self'; script-src 'self' yapexam-plugin: 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' yapexam-plugin: 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' yapexam-plugin: data: blob:; connect-src 'self' yapexam-plugin: question: http://localhost:5173 ws://localhost:5173; font-src 'self' yapexam-plugin: https://fonts.gstatic.com; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    : "default-src 'self'; script-src 'self' yapexam-plugin: 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' yapexam-plugin: 'unsafe-inline'; img-src 'self' yapexam-plugin: data: blob:; connect-src 'self' yapexam-plugin: question:; font-src 'self' yapexam-plugin:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  // Permission handlers are installed with the capture lease in registerIpc before any renderer loads.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [contentSecurityPolicy],
      },
    });
  });
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 940,
    minHeight: 600,
    show: false,
    // Without an installed launcher (standalone AppImage), Cinnamon samples
    // the window icon directly. Downsample here to retain the fine strokes.
    icon: process.platform === "linux"
      ? nativeImage.createFromPath(iconPath).resize({ width: 64, quality: "best" })
      : iconPath,
    backgroundColor: "#12141a",
    // Frameless: the renderer draws the window chrome (spec §7 v3.7). The
    // native frame is removed on every platform; macOS is the reference design.
    frame: false,
    titleBarStyle: "hidden",
    trafficLightPosition: { x: -100, y: -100 },
    webPreferences: {
      preload: join(here, "..", "preload", "index.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      // This renderer also produces analysis bitmaps: PDF.js display renders
      // yield via requestAnimationFrame, including on detached canvases. A
      // paused frame while minimized would block BOTH slots behind one render.
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());

  // Deny navigation and window creation; open real links in the OS browser.
  mainWindow.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    log.warn("window.navigate", "Blocked in-app navigation", { url });
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  const window = mainWindow;
  window.on("close", event => {
    if (drainedWindow === window || quitDrained || !analysis) return;
    event.preventDefault();
    requestShutdown(window, false);
  });
  const invalidateRenderer = () => {
    void analysis?.closeAll().catch(() => log.warn("voice.teardown", "Could not release session after renderer departure"));
  };
  window.webContents.on("render-process-gone", () => {
    if (loadedWindow === window) loadedWindow = null;
    invalidateRenderer();
  });
  window.webContents.on("did-finish-load", () => { loadedWindow = window; });
  window.webContents.on("did-start-navigation", details => {
    if (loadedWindow === window && details.isMainFrame && !details.isSameDocument) {
      loadedWindow = null;
      invalidateRenderer();
    }
  });
  window.on("closed", () => { if (mainWindow === window) mainWindow = null; if (drainedWindow === window) drainedWindow = null; if (loadedWindow === window) loadedWindow = null; });

  if (devUrl) await window.loadURL(devUrl);
  else await window.loadFile(rendererFile);
}

/** Do not close SQLite/session resources until draft writes have been acknowledged. */
function canFlushRenderer(window: BrowserWindow): boolean {
  return loadedWindow === window && !window.isDestroyed() && !window.webContents.isDestroyed() &&
    !window.webContents.isCrashed() && !window.webContents.isLoadingMainFrame() &&
    window.webContents.mainFrame.url === rendererUrl;
}

async function flushBeforeShutdown(window: BrowserWindow): Promise<boolean> {
  if (!canFlushRenderer(window)) return true;
  const outcome = await draftClose.request(window, requestId => {
    window.webContents.send("window:prepareClose", { requestId });
  });
  if (outcome === "saved") return true;
  if (!canFlushRenderer(window)) return true;
  // Default to keeping the window open. A timeout or a failed write never implies consent to discard.
  const choice = await dialog.showMessageBox(window, {
    type: "warning", title: "Closing YapExam",
    message: outcome === "timeout" ? "The window did not confirm that answer drafts were saved."
      : outcome === "busy" ? "An answer submission, voice capture, or confirmation is still in progress." : "Some answer drafts could not be saved.",
    detail: outcome === "busy" ? "Keep the window open to finish the pending work, or close without saving any unfinished changes."
      : "Keep the window open to retry, or close without saving the latest changes.",
    buttons: ["Keep open", "Close without saving"], defaultId: 0, cancelId: 0, noLink: true,
  });
  return choice.response === 1;
}

function requestShutdown(window: BrowserWindow | null, quit: boolean): void {
  quitRequested ||= quit;
  if (shuttingDown) return;
  shuttingDown = (async () => {
    let proceed = false;
    let permanent = false;
    try {
      if (window && !window.isDestroyed() && !await flushBeforeShutdown(window)) return;
      permanent = quitRequested;
      await analysis?.closeAll(permanent);
      // A native Quit can arrive while the window-close drain is running.
      if (quitRequested && !permanent) {
        permanent = true;
        await analysis?.closeAll(true);
      }
      proceed = true;
    } catch {
      if (permanent) {
        log.warn("voice.teardown", "Permanent shutdown could not release all session work; proceeding with quit");
        proceed = true;
      } else {
        log.warn("voice.teardown", "Shutdown refused: drafts or session work could not be released");
      }
    } finally {
      shuttingDown = undefined;
      if (!proceed) {
        quitRequested = false;
        if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
          try { window.webContents.send("window:closeCancelled"); } catch { /* renderer departed */ }
        }
      }
    }
    if (!proceed) return;
    if (quitRequested) {
      quitDrained = true;
      app.quit();
    } else if (window && !window.isDestroyed()) {
      drainedWindow = window;
      window.close();
    }
  })();
}

app.on("before-quit", event => {
  if (!analysis || quitDrained) return;
  event.preventDefault();
  requestShutdown(mainWindow, true);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
