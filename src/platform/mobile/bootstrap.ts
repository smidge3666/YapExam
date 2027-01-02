import { INVOKABLE_CHANNELS, type HarnessApi, type InvokableChannel } from "@shared/ipc.js";
import { appError, E } from "@shared/errors.js";
import type { Result } from "@shared/types.js";
import { setPdfUrlResolver } from "@shared/pdf-viewer.js";
import type { AppRouterChannel, ClientPeer, RouterRegistrar, ShellHost } from "../../app/main/router-host.js";
import { registerDurableRuntimeFactory } from "../../app/main/durable.js";
import { registerMobileDurableRuntime, withMobileDurableCleanup } from "./durable-mobile.js";
import { MobileBackupService, recoverWebBackup } from "./backup-service.js";
import { MOBILE_DATA_ROOT, type MobileFsBackend } from "./fs-backend.js";
import { installMobileGlobals } from "./globals.js";
import type { YapExamNativePlugin } from "./native-plugin.js";
import { createMobileShellHost, type MobileWindow } from "./shell-host-mobile.js";
import { lstat, mkdir, readdir, readFile, writeFile, setMobileFsBackend } from "./shims/node-fs-promises.js";
import { serializePracticeStore } from "./capacitor-sql-database.js";

const BACKUP_MUTATIONS = new Set<InvokableChannel>([
  "subject:create", "subject:updateSettings", "subject:rename", "subject:delete", "subject:importArchive", "session:create", "session:importArchive", "session:rename", "session:setDone", "session:setStatusDot",
  "session:delete", "session:setPdf", "session:removePdf", "session:setPageRanges", "session:saveCoverInk",
  "practice:save", "practice:saveBatch", "practice:remove", "practice:review", "practice:draft", "practice:grade", "practice:normalize",
  "schema:write", "schema:delete", "agent:write", "agent:restore", "deepgram:setProfile",
  "settings:updateAnalysisPreferences", "settings:updatePageTimeout", "answer:draftSave", "answer:normalize",
  "answer:send", "answer:choice", "handwriting:save", "schemeRepair:apply", "schemeRepair:restore",
  "questionRepair:apply", "questionRepair:restore", "analysis:removeUnit", "analysis:start", "analysis:stop",
  "analysis:retryPage", "analysis:retryFailed", "analysis:retryStructure", "grading:start", "grading:startUnit",
  "grading:retry", "grading:clear", "grading:stop", "voice:sessionClose", "voice:stop", "voice:holdCut",
]);

const WORKSPACE_VERSION = "3\n"; // Same byte-for-byte contract as workspace-version.ts.
const WORKSPACE_REJECTION_MESSAGE =
  "This workspace uses an older or unsupported data format. Choose a fresh empty workspace. Your existing files have not been migrated or deleted.";

/** Async equivalent of Desktop's startup check; never overwrite a marker. */
export async function ensureMobileWorkspaceVersion(): Promise<void> {
  await mkdir(MOBILE_DATA_ROOT, { recursive: true });
  const marker = MOBILE_DATA_ROOT + "/workspace-version";
  const entries = await readdir(MOBILE_DATA_ROOT);
  if (entries.includes("workspace-version")) {
    if (!(await lstat(marker)).isFile() || await readFile(marker, "utf8") !== WORKSPACE_VERSION) {
      throw new Error(WORKSPACE_REJECTION_MESSAGE);
    }
    return;
  }
  if (entries.length) throw new Error(WORKSPACE_REJECTION_MESSAGE);
  await writeFile(marker, WORKSPACE_VERSION, { flag: "wx", mode: 0o600 });
}

export interface MobileBootstrapOptions {
  native: YapExamNativePlugin;
  fs: MobileFsBackend;
  appVersion: string;
  agy?: boolean;
  openPracticeDb: ShellHost["openPracticeDb"];
  window?: MobileWindow;
  indexedDB?: IDBFactory;
}

type Handler = (request: never, peer: ClientPeer | null) => Promise<Result<unknown>>;
let bootActive = false;

/** Headless and WebView startup share precisely the same router and bridge. */
export async function bootstrapMobileApp(options: MobileBootstrapOptions): Promise<{
  harness: HarnessApi;
  dispose(): Promise<void>;
}> {
  if (bootActive) throw new Error("Mobile YapExam is already running.");
  const window = options.window ?? globalThis.window;
  if (!window) throw new Error("A mobile window is required.");
  bootActive = true;
  let restoreGlobals: (() => void) | undefined;
  let shell: ReturnType<typeof createMobileShellHost> | undefined;
  let router: Awaited<ReturnType<typeof import("../../app/main/app-router.js").registerAppRouter>> | undefined;
  let harnessInstalled = false;
  let fsInstalled = false;
  let backup: MobileBackupService | undefined;
  const unsubscribe: (() => void)[] = [];
  const previousHarness = Object.getOwnPropertyDescriptor(window, "harness");
  const cleanup = () => {
    backup?.dispose();
    for (const remove of unsubscribe) remove();
    shell?.depart();
    if (harnessInstalled) {
      if (previousHarness) Object.defineProperty(window, "harness", previousHarness);
      else Reflect.deleteProperty(window, "harness");
    }
    setPdfUrlResolver(null);
    registerDurableRuntimeFactory(null);
    try {
      if (fsInstalled) setMobileFsBackend(undefined);
    } finally {
      restoreGlobals?.();
      bootActive = false;
    }
  };
  try {
    restoreGlobals = installMobileGlobals(options.native, options.fs);
    setMobileFsBackend(withMobileDurableCleanup(options.fs, options.indexedDB));
    fsInstalled = true;
    registerMobileDurableRuntime(options.indexedDB);
    setPdfUrlResolver((slot, addr) => `/_yapexam_pdf/${addr.subjectId}/${addr.sessionId}?slot=${slot}`);
    const backupNative = options.native.backup;
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (backupNative) await recoverWebBackup(backupNative, factory, globalThis.localStorage);
    await ensureMobileWorkspaceVersion();

    // Evaluate the shared core only after its browser globals are available.
    const [{ appPaths }, { ProviderStore }, { SubjectStore }, { SessionStore }, { SettingsStore }, { registerAppRouter }, { cleanupAbandonedSessionArchiveStaging }] =
      await Promise.all([
        import("../../app/main/paths.js"),
        import("../../app/main/provider-store.js"),
        import("../../app/main/subject-store.js"),
        import("../../app/main/session-store.js"),
        import("../../app/main/settings-store.js"),
        import("../../app/main/app-router.js"),
        import("../../app/main/session-archive.js"),
      ]);
    const paths = appPaths(MOBILE_DATA_ROOT);
    await cleanupAbandonedSessionArchiveStaging(paths).catch(() => undefined);
    const providers = new ProviderStore(paths, options.native.credentials);
    const subjects = new SubjectStore(paths);
    const sessions = new SessionStore(paths, subjects);
    const settings = new SettingsStore(paths);
    await providers.load();
    await settings.load();
    const antigravity = options.native.agy
      ? (await import("./antigravity.js")).createAndroidAntigravity(options.native.agy)
      : undefined;
    const mobile = shell = createMobileShellHost({ ...options, window, antigravity });

    const nativeUpdate = options.native.update;
    let update: ShellHost["update"];
    if (nativeUpdate) {
      const { createAppUpdateService } = await import("../../app/main/app-update-service.js");
      const service = createAppUpdateService({ mode: "android_apk", platform: "android", native: nativeUpdate,
        variant: options.agy ? "android-agy" : "android-standard", currentVersion: options.appVersion,
        openExternalUrl: mobile.host.openExternalUrl, broadcast: mobile.host.broadcast });
      const listener = await nativeUpdate.onProgress(service.progress);
      unsubscribe.push(() => { void listener.remove(); });
      mobile.peer.onReset(() => { void service["update:cancel"](); });
      update = service;
    }

    if (backupNative) {
      const publish = (status: import("@shared/backup-ipc.js").BackupStatus) => mobile.peer.send("backup:statusChanged", status);
      backup = new MobileBackupService({ native: backupNative, fs: options.fs, factory, storage: globalThis.localStorage,
        context: () => router!.backupContext, subjects: () => subjects.list(), sessions: id => sessions.list(id),
        settings: () => settings.analysisPreferences, publish, reload: () => globalThis.location.reload() });
      mobile.host.backup = backup;
      const listener = await backupNative.addListener("backup:statusChanged", publish);
      unsubscribe.push(() => { void listener.remove(); });
      const dirty = () => backup!.markDirty();
      const pause = () => backup!.syncOnPause();
      window.addEventListener("yapexam:ui-preferences-changed", dirty);
      window.addEventListener("yapexam:mobile-pause-flushed", pause);
      unsubscribe.push(() => window.removeEventListener("yapexam:ui-preferences-changed", dirty),
        () => window.removeEventListener("yapexam:mobile-pause-flushed", pause),
        mobile.subscribe("analysis:progress", event => {
          if (["complete", "complete_with_failures", "stopped", "failed", "partial", "completed", "needs_review"].includes(event.status)) dirty();
        }), mobile.subscribe("voice:pipeline", dirty));
    }

    const handlers = new Map<AppRouterChannel, Handler>();
    const registrar: RouterRegistrar = {
      handle(channel, handler) {
        if (handlers.has(channel)) throw new Error("Duplicate mobile router channel: " + channel);
        handlers.set(channel, handler);
      },
    };
    // Browser JavaScript has no Node AsyncLocalStorage. Serialize Practice
    // invocations at the store boundary, including standalone reads, so its
    // internal asynchronous SQL transactions retain exclusive ownership.
    const { PracticeStore } = await import("../../app/main/practice-store.js");
    const openPractice = PracticeStore.open;
    try {
      PracticeStore.open = async (...args) => serializePracticeStore(await openPractice(...args));
      router = await registerAppRouter(registrar, { paths, providers, subjects, sessions, settings }, { ...mobile.host, update });
    } finally {
      PracticeStore.open = openPractice;
    }
    const windowChannels = {
      "window:minimize": async () => ({ ok: true, value: undefined }),
      "window:close": async () => ({ ok: true, value: undefined }),
      "window:toggleFullScreen": async () => ({ ok: true, value: { fullScreen: false } }),
      "window:draftFlushResult": async () => ({ ok: true, value: undefined }),
    } satisfies Pick<HarnessApi, Exclude<InvokableChannel, AppRouterChannel>>;
    const invokes = Object.fromEntries(INVOKABLE_CHANNELS.map(channel => {
      if (Object.hasOwn(windowChannels, channel)) {
        return [channel, windowChannels[channel as keyof typeof windowChannels]];
      }
      const handler = handlers.get(channel as AppRouterChannel);
      if (!handler) throw new Error("Missing mobile router channel: " + channel);
      // AppRouter handlers already return Result. Do not wrap it again.
      return [channel, async (request: never) => {
        if (!mobile.peer.isLive()) return { ok: false, error: appError(E.INVALID, "Request denied.") };
        if (!backup || channel.startsWith("backup:")) return handler(request, mobile.peer);
        try {
          const result = await backup.invoke(() => handler(request, mobile.peer), BACKUP_MUTATIONS.has(channel));
          if (result.ok && BACKUP_MUTATIONS.has(channel)) backup.markDirty();
          return result;
        } catch { return { ok: false, error: appError(E.ANSWER_BUSY, "Restore is in progress.") }; }
      }];
    })) as Pick<HarnessApi, InvokableChannel>;
    const harness: HarnessApi = {
      ...invokes,
      onUpdateState: listener => mobile.subscribe("update:stateChanged", listener),
      onBackupStatus: listener => mobile.subscribe("backup:statusChanged", listener),
      onDraftFlush: listener => mobile.subscribe("window:prepareClose", listener),
      onCloseCancelled: listener => mobile.subscribe("window:closeCancelled", listener),
      onNotification: listener => mobile.subscribe("notify:push", listener),
      onAnalysisRequestPage: listener => mobile.subscribe("analysis:requestPage", listener),
      onAnalysisProgress: listener => mobile.subscribe("analysis:progress", listener),
      onVoiceSessionState: listener => mobile.subscribe("voice:sessionState", listener),
      onVoiceUtteranceTranscript: listener => mobile.subscribe("voice:utteranceTranscript", listener),
      onVoicePipeline: listener => mobile.subscribe("voice:pipeline", listener),
      onVoiceTranscript: listener => mobile.subscribe("voice:transcript", listener),
      onVoiceState: listener => mobile.subscribe("voice:state", listener),
      onPracticeTranscript: listener => mobile.subscribe("practice:voiceTranscript", listener),
      onPracticeState: listener => mobile.subscribe("practice:voiceState", listener),
    };
    Object.defineProperty(window, "harness", { value: harness, configurable: true });
    harnessInstalled = true;
    if (backup) backup.markDirty(); // Retry any settled changes left behind by process exit.
    const appRouter = router;
    let disposal: Promise<void> | undefined;
    return {
      harness,
      dispose: () => disposal ??= (async () => {
        mobile.depart();
        try {
          await appRouter.sessionService.closeAll(true);
        } finally {
          try { await appRouter.dispose(); }
          finally { cleanup(); }
        }
      })(),
    };
  } catch (error) {
    try {
      if (router) {
        try { await router.sessionService.closeAll(true); }
        finally { await router.dispose(); }
      }
    } finally { cleanup(); }
    throw error;
  }
}
