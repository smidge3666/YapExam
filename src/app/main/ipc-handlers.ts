import { app, BrowserWindow, dialog, ipcMain, session as electronSession, shell, type WebContents, type WebFrameMain } from "electron";
import type { IpcChannel, IpcRequest, IpcResponse, InvokableChannel } from "@shared/ipc.js";
import { INVOKABLE_CHANNELS } from "@shared/ipc.js";
import type { AppNotification, AppError, Bootstrap, ProviderInput, ProviderProbe, RoleRoutingTable, SubjectSettings, CreateSessionInput, PdfSlot } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";
import { log } from "./logger.js";
import type { AppPaths } from "./paths.js";
import { ProviderStore } from "./provider-store.js";
import { testProvider } from "./provider-service.js";
import { SubjectStore } from "./subject-store.js";
import { SessionStore } from "./session-store.js";
import { SettingsStore } from "./settings-store.js";
import { deleteSchema, listSchemas, readSchema, writeSchema } from "./schema-service.js";
import { listAgentPrompts, readAgentPrompt, writeAgentPrompt, restoreAgentPrompt } from "./analysis/role-prompt.js";
import { createGrader, GradeFault } from "./grading/grader.js";
import { assertId } from "./paths.js";
import { createFormatterCaller } from "./voice/formatter-caller.js";
import type { VoiceFaultContext } from "@shared/voice.js";
import { allowCaptureMedia, createVoiceIpc, VOICE_INVOKES } from "./voice/voice-ipc.js";
import { VoiceFault } from "./voice/voice-config.js";
import { resolveVoicePolicy, type VoicePeer } from "./voice/answer-service.js";
import { DeepgramCredentials } from "./voice/deepgram-credentials.js";
import * as credentialStorage from "./safe-storage.js";
import { describeSafeStorage } from "./safe-storage.js";
import { loadDurable } from "./durable.js";
import { newId } from "./fs.js";
import { SessionAnalysisService } from "./analysis/session-analysis.js";
import { analysisEncodingFromArgs } from "./analysis/analysis-config.js";
import { registerAnalysisIpc } from "./analysis/analysis-ipc.js";
import { resolveRole } from "./analysis/role-resolution.js";
import { ChatGPTPlanService, type PlanAuthBoundary } from "./chatgpt-plan-service.js";
import { PlanTransportFault } from "./chatgpt-plan-transport.js";
import { loadPiCatalog, validatePlanModelOptions } from "./pi-catalog.js";
import type { DispatchPlan, DispatchNative } from "./voice/formatter-caller.js";
import { PiNativeService } from "./pi-native-service.js";
import { PiNativeInteractionBroker } from "./pi-native-interaction.js";
import { PiNativeFault } from "./pi-native-credentials.js";
import { callNativeFormatter, NativeTransportFault } from "./pi-native-transport.js";
import { PdfRenderCache } from "./pdf-render-cache.js";

interface Services {
  readonly paths: AppPaths;
  readonly providers: ProviderStore;
  readonly subjects: SubjectStore;
  readonly sessions: SessionStore;
  readonly settings: SettingsStore;
  readonly resourcesDir: string;
  readonly planAuth: PlanAuthBoundary;
  readonly trustedWindow: (window: BrowserWindow, frameUrl: string) => boolean;
}

export async function registerIpc(services: Services): Promise<SessionAnalysisService> {
  const { paths, providers, subjects, sessions, settings, resourcesDir } = services;

  /**
   * One analysis service for the whole app. It owns the per-session Harnesses and the
   * bitmap brokers (contract §16b), and is the only thing that opens a session's SQLite
   * file for analysis.
   */
  const notify = (title: string, message: string, severity: "info" | "warning" | "error" = "error",
    metadata: Partial<Pick<AppNotification, "action" | "code" | "context" | "faultKey">> = {}): void => {
    const notification = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      severity,
      title,
      message,
      action: null,
      createdAt: new Date().toISOString(),
      count: 1,
      ...metadata,
    } as const;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        try { window.webContents.send("notify:push", notification); } catch { /* document was replaced */ }
      }
    }
  };

  let lastCacheNotice = -Infinity;
  const pdfCache = new PdfRenderCache(paths, (operation, error) => {
    log.warn("pdf.cache", "Display cache operation failed", {
      operation, reason: error instanceof Error ? error.name : "unknown",
      code: (error as NodeJS.ErrnoException | null)?.code,
    });
    if (Date.now() - lastCacheNotice >= 60_000) {
      lastCacheNotice = Date.now();
      notify("PDF cache", "A cached page could not be saved or restored. Original PDFs remain available.", "warning",
        { faultKey: "pdf-cache" });
    }
  });

  const planFault = (error: PlanTransportFault) => {
    log.warn("provider.chatgpt", "ChatGPT plan request failed", { kind: error.kind, status: error.status, stage: error.stage, reason: error.reason });
    notify("ChatGPT plan", error.message, "warning", { code: E.PROVIDER_ERROR, faultKey: `chatgpt-plan:${error.kind}` });
  };
  const plan = new ChatGPTPlanService(paths, services.planAuth, fetch, planFault);
  try { await plan.initialize(); }
  catch { log.warn("provider.chatgpt", "ChatGPT connection could not be loaded"); }
  const native = new PiNativeService(paths, { describe: credentialStorage.describeSafeStorage,
    encrypt: credentialStorage.encryptKey, decrypt: credentialStorage.decryptKey });
  const nativeInteractions = new PiNativeInteractionBroker();
  try { await native.initialize(); }
  catch { log.warn("provider.native", "Native connections could not be loaded"); }
  app.once("will-quit", () => { nativeInteractions.dispose(); native.dispose(); });
  const allProviders = () => [...providers.list(), ...plan.list(), ...native.list()];
  const roleProvider = (id: string) => providers.get(id) ?? (() => { const value = plan.get(id); return value ? { ...value, thinkingLevelMap: {} } : undefined; })() ?? native.get(id);
  const dispatchPlan: DispatchPlan = (providerId, input, beforeSend) => plan.dispatch(providerId, input, beforeSend);
  const dispatchNative: DispatchNative = async (providerId, input, beforeSend) => {
    native.assertAvailable(providerId, input.model);
    return native.withAuth(providerId, input.signal, async (auth, signal) => {
      if (!auth.apiKey || auth.baseUrl || auth.headers) throw new NativeTransportFault("route");
      native.assertAvailable(providerId, input.model);
      return callNativeFormatter(auth.apiKey, { ...input, signal }, beforeSend);
    });
  };

  type Lease = { kind: "format" } | { kind: "capture"; owner: VoicePeer; eligible: () => boolean };
  let voiceLease: Lease | undefined;
  const acquire = (lease: Lease) => {
    if (voiceLease) throw new VoiceFault(E.ANSWER_BUSY);
    voiceLease = lease;
    return () => { if (voiceLease === lease) voiceLease = undefined; };
  };
  const mediaOwnerUrl = (contents: WebContents | null) => {
    try {
      if (!contents || voiceLease?.kind !== "capture" || !voiceLease.eligible() ||
          !voiceLease.owner.live() || voiceLease.owner.identity !== contents.mainFrame ||
          !BrowserWindow.fromWebContents(contents)?.isFocused()) return null;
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

  const deepgram = new DeepgramCredentials(paths, credentialStorage, fetch, () => voiceLease?.kind === "capture");
  const notifyVoice = (fault: VoiceFault, context: VoiceFaultContext) => {
    const code = fault.code;
    const kind = code === E.VOICE_AUTH || code === E.VOICE_PROFILE || code === E.ANSWER_ROUTE ? "open-providers" :
      code === E.ANSWER_SCHEMA ? "open-schemas" :
      context.operation === "answer:normalize" && code === E.ANSWER_FORMAT ||
      context.operation === "answer:send" && code === E.ANSWER_WRITE ? "retry" :
      context.captureId && code.startsWith("E_VOICE_") && code !== E.VOICE_INTERRUPTED ? "re-record" : null;
    const { operation, subjectId, sessionId, runId, unitId } = context;
    notify("Voice answer", fault.message, "warning", {
      code, context, action: kind ? { kind } : null, faultKey: JSON.stringify([code, operation, subjectId, sessionId, runId, unitId]),
    });
  };
  const analysis = new SessionAnalysisService(paths, {
    acquireCapture: (owner, eligible) => acquire({ kind: "capture", owner, eligible }),
    acquireFormat: () => acquire({ kind: "format" }),
    credential: () => deepgram.forStream(),
    policy: async subjectId => {
      const subject = await subjects.get(subjectId);
      if (!subject) throw new VoiceFault(E.ANSWER_STALE);
      return resolveVoicePolicy(subject.settings, id => readSchema(paths, resourcesDir, id));
    },
    format: createFormatterCaller({ paths, resourcesDir, global: () => settings.roleRouting,
      subject: async id => (await subjects.get(id))?.settings, provider: roleProvider, credential: id => providers.readKey(id), dispatchPlan, dispatchNative, planFault }),
    notify: notifyVoice,
  }, {
    grader: createGrader({ paths, resourcesDir, global: () => settings.roleRouting,
      subject: async id => (await subjects.get(id))?.settings, provider: roleProvider, credential: id => providers.readKey(id), dispatchPlan, planFault }),
    schemaId: async id => (await subjects.get(id))?.settings.schemaId ?? null,
  }, analysisEncodingFromArgs(process.argv));
  const invokeVoice = createVoiceIpc((subjectId, sessionId) => analysis.voice(subjectId, sessionId), notifyVoice);
  for (const channel of VOICE_INVOKES) {
    ipcMain.handle(channel, (event, request: unknown) => {
      const sender = event.sender;
      const window = BrowserWindow.fromWebContents(sender);
      const frame = event.senderFrame;
      const live = () => {
        try { return !!window && !!frame && !sender.isDestroyed() && !window.isDestroyed() && frame === sender.mainFrame && services.trustedWindow(window, frame.url); }
        catch { return false; }
      };
      const peer: VoicePeer | null = frame && live() ? {
        identity: frame, live,
        send: (name, payload) => { if (live()) { try { frame.send(name, payload); } catch { /* frame went away */ } } },
      } : null;
      return invokeVoice(channel, peer, request);
    });
  }

  // Every mutating handler checks this in main. The renderer's disabled buttons
  // are a courtesy, not the control (docs/architecture.md, gate 5).
  const isReadOnly = (): boolean => providers.count() === 0;

  const handle = <C extends InvokableChannel>(
    channel: C,
    fn: (request: IpcRequest<C>, window: BrowserWindow | null, frame: WebFrameMain | null) => Promise<IpcResponse<C>>,
  ): void => {
    ipcMain.handle(channel, async (event, request: unknown) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      try {
        const gradingSender = channel.startsWith("agent:") || channel.startsWith("agentLog:") || channel.startsWith("schemeRepair:") || channel === "analysis:removeUnit" || channel === "analysis:state" || channel.startsWith("grading:") || channel === "analysis:submitBitmap" &&
          !!request && typeof request === "object" && "requestId" in request;
        const planSender = channel.startsWith("provider:chatgpt-");
        const nativeSender = channel.startsWith("provider:native-");
        const cacheSender = channel.startsWith("pdfCache:");
        if ((channel.startsWith("deepgram:") || gradingSender || planSender || nativeSender || cacheSender) && (!window || window.isDestroyed() || event.sender.isDestroyed() || event.senderFrame !== event.sender.mainFrame ||
            (gradingSender || planSender || nativeSender || cacheSender) && (!event.senderFrame || !services.trustedWindow(window, event.senderFrame.url)))) throw appError(E.INVALID,"Request denied.");
        if (planSender && request !== undefined && request !== null) throw appError(E.INVALID, "Request denied.");
        const frame = event.senderFrame;
        const value = await fn(request as IpcRequest<C>, window, frame);
        if ((channel.startsWith("agentLog:") || channel.startsWith("schemeRepair:") || channel === "analysis:removeUnit" || nativeSender || cacheSender) && (!window || window.isDestroyed() || event.sender.isDestroyed() || !frame || frame !== event.sender.mainFrame || !services.trustedWindow(window, frame.url)))
          throw appError(E.INVALID,"Request denied.");
        return { ok: true, value };
      } catch (error) {
        const appErrorValue = toAppError(channel, error);
        // The log footer is an automatic bounded poll. A stale visit or a transient
        // log read error is already logged and shown inline by the panel; toasting it
        // on every poll (especially during departure) defeats the quiet log UI.
        if (channel !== "agentLog:read" && !channel.startsWith("pdfCache:")) notify(`Could not complete ${channel}`, appErrorValue.message, appErrorValue.retryable ? "warning" : "error", { code: appErrorValue.code });
        return { ok: false, error: appErrorValue };
      }
    });
  };

  handle("agentLog:export", async (request, window) => {
    if (!window) throw appError(E.INVALID, "Request denied.");
    const sender = window.webContents, frame = sender.mainFrame;
    return analysis.exportAgentLog(request, sender.id, async () => {
      const result = await dialog.showSaveDialog(window, { defaultPath: "agent-log.json", filters: [{name:"JSON", extensions:["json"]}] });
      return result.canceled ? null : result.filePath;
    }, () => {
      if (window.isDestroyed() || sender.isDestroyed() || frame !== sender.mainFrame || !services.trustedWindow(window, frame.url))
        throw appError(E.INVALID, "Request denied.");
    });
  });
  const gradingRequest = (request: import("@shared/voice.js").AnswerRun) => {
    if (!request || typeof request.runId !== "string" || !request.runId || request.runId.length > 128) throw new GradeFault(E.GRADE_STALE);
    return analysis.grading(assertId(request.subjectId, "subjectId"), assertId(request.sessionId, "sessionId"));
  };
  handle("grading:state", async request => gradingRequest(request).state(request.runId));
  handle("grading:start", async request => gradingRequest(request).start(request.runId));
  handle("grading:retry", async request => {
    if (typeof request?.unitId !== "string" || !/^[1-9]\d*(?:\([a-z]\)(?:@[1-9]\d*\.[1-9]\d*)?)?$/.test(request.unitId)) throw new GradeFault(E.GRADE_STALE);
    return gradingRequest(request).start(request.runId, request.unitId);
  });
  handle("grading:stop", async request => { gradingRequest(request).stop(request.runId); });

  handle("app:bootstrap", async () => {
    const durable = await loadDurable();
    const providerList = allProviders();
    return {
      appVersion: app.getVersion(),
      durableVersion: durable.version,
      safeStorage: await describeSafeStorage(),
      // Subjects and sessions are local filesystem objects. They remain
      // available while providers are configured in Settings.
      workspace: {
        readOnly: false,
        reason: null,
      },
      providers: providerList,
      subjects: await subjects.list(),
      schemas: await listSchemas(paths, resourcesDir),
      roleRouting: settings.roleRouting,
    } satisfies Bootstrap;
  });

  handle("settings:updateRoleRouting", async ({ routing }) => settings.update(routing));
  handle("settings:pageTimeout", async () => settings.pageTimeoutSeconds);
  handle("settings:updatePageTimeout", async request => settings.updatePageTimeout(request?.seconds));

  // Window chrome (spec §7 v3.7). Window-scoped actions only: nothing here
  // accepts a window id, bounds, URL, or path.
  handle("window:minimize", async (_request, window) => {
    window?.minimize();
  });

  handle("window:toggleFullScreen", async (_request, window) => {
    if (!window) return { fullScreen: false };
    window.setFullScreen(!window.isFullScreen());
    log.info("window.fullscreen", "Full-screen toggled", { fullScreen: window.isFullScreen() });
    return { fullScreen: window.isFullScreen() };
  });

  handle("window:close", async (_request, window) => {
    window?.close();
  });

  handle("renderer:log", async (entry, window) => {
    // An analysis render failure settles that page immediately, so it becomes a visible,
    // re-runnable page error rather than a silent wait for the broker's timer. It is bound to
    // the reporting renderer, like a bitmap reply.
    if (entry.kind === "page_render_failure" && entry.bitmap) {
      const [subjectId, sessionId, source] = entry.documentKey.split("/");
      const identity = entry.bitmap;
      if (subjectId && sessionId && source === "analysis" && typeof identity.pageKey === "string") {
        analysis.failPageRender(subjectId, sessionId, identity.pageKey, entry.message, window?.webContents.id ?? null, identity);
      }
    }
    if (entry.kind === "cancelled") {
      // One aggregate line per document lifecycle, never one line per task.
      log.info("pdf.render.cancelled", "PDF renders cancelled", { documentKey: entry.documentKey, cancelledCount: entry.cancelledCount ?? parseCount(entry.message) });
      return;
    }
    log.error(`pdf.render.${entry.kind}`, entry.message, undefined, { documentKey: entry.documentKey, pageNumber: entry.pageNumber });
    notify("Question paper error", entry.message, "error", { code: entry.kind,
      faultKey: JSON.stringify(["pdf", entry.documentKey, entry.kind, entry.pageNumber]) });
  });

  handle("deepgram:status", () => deepgram.status());
  handle("deepgram:setCredential", req => deepgram.save(req?.credential));
  handle("deepgram:deleteCredential", () => deepgram.remove());
  handle("deepgram:setProfile", req => deepgram.setProfile(req?.sttProfile));
  handle("deepgram:test", () => deepgram.test());

  handle("provider:list", async () => allProviders());
  handle("provider:piCatalog", async () => loadPiCatalog());
  const nativeOwner = (window: BrowserWindow | null, frame: WebFrameMain | null) => {
    if (!window || window.isDestroyed() || !frame) throw appError(E.INVALID, "Request denied.");
    const sender = window.webContents;
    const live = () => { try { return !window.isDestroyed() && !sender.isDestroyed() && frame === sender.mainFrame && services.trustedWindow(window, frame.url); } catch { return false; } };
    if (!live()) throw appError(E.INVALID, "Request denied.");
    return { identity: frame, live };
  };
  const nativeFactory = async (upstreamId: unknown) => {
    if (typeof upstreamId !== "string" || upstreamId.length > 100) throw appError(E.INVALID, "Unknown native provider.");
    const row = (await native.inventory()).find(item => item.id === upstreamId);
    if (!row) throw appError(E.INVALID, "Unknown native provider.");
    return row;
  };
  handle("provider:native-inventory", async () => native.inventory());
  handle("provider:native-status", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    const connection = native.list().find(item => item.upstreamId === row.id);
    const owner = nativeOwner(window, frame);
    const prompt = nativeInteractions.prompt(row.id, owner);
    return { providerId: connection?.id ?? null, state: nativeInteractions.active(row.id, owner) ? "connecting" : connection?.connectionState ?? "disconnected", prompt };
  });
  handle("provider:native-connect", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    if (!row.oauthAvailable) throw appError(E.INVALID, "This native sign-in mode is unavailable.");
    const owner = nativeOwner(window, frame);
    const interaction = nativeInteractions.begin(row.id, owner);
    const cancel = () => { nativeInteractions.finish(row.id, interaction); };
    const contents = window!.webContents;
    contents.once("destroyed", cancel);
    contents.once("did-start-navigation", cancel);
    void native.connect(row.id, interaction).catch(() => {
      if (!interaction.signal?.aborted) {
        log.warn("provider.native", "Native connection failed", { upstreamId: row.id });
        notify("Native provider", "Connection could not be completed. Check Providers and try again.");
      }
    }).finally(() => {
      contents.removeListener("destroyed", cancel);
      contents.removeListener("did-start-navigation", cancel);
      nativeInteractions.finish(row.id, interaction);
    });
  });
  handle("provider:native-save-key", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    const owner = nativeOwner(window, frame);
    if (!row.apiKeyAvailable || typeof request?.key !== "string" || !request.key.trim() || request.key.length > 4096 || !owner.live()) throw appError(E.INVALID, "Native key setup is unavailable or invalid.");
    await native.saveKey(row.id, request.key);
  });
  handle("provider:native-refresh", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    const owner = nativeOwner(window, frame);
    const connection = native.list().find(item => item.upstreamId === row.id);
    if (!connection || connection.connectionState !== "connected" || !row.apiKeyAvailable || !owner.live()) throw appError(E.INVALID, "Connect this native provider first.");
    await native.refresh(connection.id);
  });
  handle("provider:native-cancel", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    nativeInteractions.cancel(row.id, nativeOwner(window, frame)); native.cancel(row.id);
  });
  handle("provider:native-disconnect", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    nativeInteractions.cancel(row.id, nativeOwner(window, frame)); native.cancel(row.id);
    const connection = native.list().find(item => item.upstreamId === row.id);
    if (connection) await native.disconnect(connection.id);
  });
  handle("provider:native-respond", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    nativeInteractions.respond(row.id, request.interactionId, nativeOwner(window, frame), request.value);
  });
  handle("provider:native-open", async (request, window, frame) => {
    const row = await nativeFactory(request?.upstreamId);
    await shell.openExternal(nativeInteractions.browserUrl(row.id, request.interactionId, nativeOwner(window, frame)));
  });
  handle("provider:chatgpt-status", async () => plan.status());
  handle("provider:chatgpt-connect", async () => { await plan.connect(); });
  handle("provider:chatgpt-cancel", async () => { plan.cancel(); });
  handle("provider:chatgpt-reconnect", async () => { await plan.connect(); });
  handle("provider:chatgpt-disconnect", async () => {
    const result = await plan.disconnect();
    if (result.revocation === "unconfirmed") {
      log.warn("provider.chatgpt", "Local disconnect complete; remote revocation unconfirmed");
      notify("ChatGPT disconnected", "Local credentials were removed. Remote revocation was not confirmed; disconnect the app in ChatGPT Settings.", "warning");
    }
  });
  handle("provider:chatgpt-refresh", async () => { await plan.refresh(); });
  handle("provider:chatgpt-manage", async () => { await shell.openExternal("https://chatgpt.com/#settings/Usage"); });

  handle("provider:save", async (input: ProviderInput) => {
    const validation = validateProviderInput(input);
    if (validation) throw validation;
    if (input.id !== null && !providers.get(input.id)) throw appError(E.INVALID, "Only existing API-compatible providers can be edited here.");
    const providerId = input.id ?? newId();
    const saved = await providers.save(input, providerId);
    log.info("provider.save", "Provider saved", { providerId, label: saved.label, hasKey: saved.hasKey });
    // Auto-discover on save so the provider's retained model list and UI stay in sync.
    const discovery = await testProvider(providers, { kind: "saved", providerId: saved.id });
    if (discovery.ok) log.info("provider.save", "Post-save discovery succeeded", { providerId: saved.id, models: discovery.models.length });
    else if (discovery.error) log.warn("provider.save", "Post-save discovery failed", { providerId: saved.id, kind: discovery.error.kind });
    return (providers.get(saved.id) ?? saved) as unknown as typeof saved;
  });

  handle("provider:delete", async ({ providerId }) => {
    if (native.get(providerId)) throw appError(E.INVALID, "Use Disconnect for native providers.");
    if (plan.get(providerId)) throw appError(E.INVALID, "Use Disconnect for ChatGPT plan providers.");
    await providers.delete(providerId);
    log.info("provider.delete", "Provider deleted", { providerId });
  });

  handle("provider:test", async (probe: ProviderProbe) => {
    if (probe.kind === "saved" && native.get(probe.providerId)) throw appError(E.INVALID, "Use native provider settings.");
    if (probe.kind === "saved" && plan.get(probe.providerId)) throw appError(E.INVALID, "Use Refresh models for ChatGPT plan providers.");
    const result = await testProvider(providers, probe);
    if (result.ok) log.info("provider.test", "Discovery succeeded", { models: result.models.length, latencyMs: result.latencyMs });
    else {
      log.warn("provider.test", "Discovery failed", { kind: result.error?.kind, status: result.status });
      notify("Provider discovery failed", result.error?.message ?? "Could not discover models", result.error?.kind === "rate_limited" || result.error?.kind === "server" ? "warning" : "error");
    }
    return result;
  });

  handle("provider:models", async ({ providerId }) => plan.get(providerId)?.models ?? native.get(providerId)?.models ?? providers.modelsPath(providerId));

  handle("subject:list", async () => subjects.list());

  handle("subject:create", async ({ name, settings }) => {
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    return subjects.create(name, settings);
  });

  handle("subject:updateSettings", async ({ subjectId, settings }) => {
    return subjects.update(subjectId, { settings });
  });

  handle("subject:rename", async ({ subjectId, name }) => {
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    return subjects.update(subjectId, { name: name.trim() });
  });

  // Immediate, unconfirmed deletion (spec §7).
  handle("subject:delete", async ({ subjectId }) => {
    // Every session Harness under the subject must close first (§16b).
    const subjectSessions = await sessions.list(subjectId);
    await analysis.withSubjectDeletion(subjectId, subjectSessions.map(row => row.id), () =>
      pdfCache.mutate({ subjectId }, () => subjects.remove(subjectId)));
    log.info("subject.delete", "Subject deleted", { subjectId });
  });

  handle("session:list", async ({ subjectId }) => sessions.list(subjectId));

  handle("session:pickPdf", async ({ slot }, window) => {
    if (!window) throw appError(E.INTERNAL, "No window available for the file dialog");
    return sessions.pickPdf(window, slot as PdfSlot);
  });

  handle("session:create", async (input: CreateSessionInput) => {
    const created = await sessions.create(input);
    // The two import slots are authoritative. Do not guess from filenames or
    // emit a pairing warning.
    return created;
  });

  handle("session:rename", async ({ subjectId, sessionId, name }) => {
    const updated = await analysis.withLifecycle(subjectId, sessionId, () =>
      analysis.withIdlePdfMutation(subjectId, sessionId, () => sessions.rename(subjectId, sessionId, name)),
    );
    log.info("session.rename", "Session renamed", { subjectId, sessionId });
    return updated;
  });

  handle("session:delete", async ({ subjectId, sessionId }) => {
    // Contract §16b: close the Harness BEFORE the directory is removed, or the SQLite
    // handle makes the rm fail on a host that locks (the EBUSY class Phase 2 paid for).
    // A failed close refuses the delete rather than half-removing an analysed session.
    await analysis.withDeparture(subjectId, sessionId, async () => {
      await analysis.closeForDeletion(subjectId, sessionId);
      await pdfCache.mutate({ subjectId, sessionId }, () => sessions.remove(subjectId, sessionId));
    });
    log.info("session.delete", "Session deleted", { subjectId, sessionId });
  });

  /**
   * Slot mutation for an existing session (Gate 4).
   *
   * Import, replace and remove are three deliberate acts on one explicit slot. The picker
   * token is the only path input, and it is resolved in the store; the renderer never receives
   * a filesystem path. None of these starts analysis: they only change the files and make a
   * stored analysis stale through the one rule in contract §10.2.
   */
  handle("session:setPdf", async ({ subjectId, sessionId, slot, selectionId }) => {
    if (slot !== "question" && slot !== "scheme") throw appError(E.INVALID, "Invalid PDF slot.");
    const updated = await analysis.withLifecycle(subjectId, sessionId, () =>
      analysis.withIdlePdfMutation(subjectId, sessionId, () =>
        pdfCache.mutate({ subjectId, sessionId, slot },
          () => sessions.setPdf({ subjectId, sessionId, slot, selectionId }),
          result => (slot === "question" ? result.questionPdf : result.schemePdf)?.sha256)),
    );
    log.info("session.set_pdf", "Session slot updated", { subjectId, sessionId, slot });
    return updated;
  });

  handle("session:removePdf", async ({ subjectId, sessionId, slot }) => {
    if (slot !== "question" && slot !== "scheme") throw appError(E.INVALID, "Invalid PDF slot.");
    // The shipped renderer invokes this after draining the slot's PDF.js readers.
    // Do not close SQLite underneath an ordinary status read; reserve the idle/write
    // boundary against new analysis work while the copy and manifest change.
    const updated = await analysis.withLifecycle(subjectId, sessionId, () =>
      analysis.withIdlePdfMutation(subjectId, sessionId, () =>
        pdfCache.mutate({ subjectId, sessionId, slot }, () => sessions.removePdf({ subjectId, sessionId, slot }))),
    );
    log.info("session.remove_pdf", "Session slot cleared", { subjectId, sessionId, slot });
    return updated;
  });

  handle("pdfCache:lookup", request => pdfCache.lookup(request));
  handle("pdfCache:read", request => pdfCache.read(request));
  handle("pdfCache:write", request => pdfCache.write(request));
  handle("pdfCache:discard", request => pdfCache.discard(request));
  handle("pdfCache:usage", request => pdfCache.usage(request));
  handle("pdfCache:clear", request => pdfCache.clear(request));

  handle("session:setPageRanges", async ({ subjectId, sessionId, question, scheme }) => {
    const updated = await analysis.withLifecycle(subjectId, sessionId, () =>
      analysis.withIdlePdfMutation(subjectId, sessionId, () => sessions.setPageRanges({ subjectId, sessionId, question, scheme })),
    );
    log.info("session.set_page_ranges", "Page selection saved", {
      subjectId,
      sessionId,
      // Counts and shapes only: the specs themselves can be long, and a log line never needs them.
      questionSet: question !== null,
      schemeSet: scheme !== null,
    });
    return updated;
  });

  handle("schema:list", async () => listSchemas(paths, resourcesDir));
  handle("schema:read", async ({ id }) => readSchema(paths, resourcesDir, id));
  handle("schema:write", async ({ id, text }) => writeSchema(paths, resourcesDir, id, text));
  handle("schema:delete", async ({ id }) => deleteSchema(paths, resourcesDir, id));
  handle("agent:list", async () => listAgentPrompts(paths, resourcesDir));
  handle("agent:read", async ({ id }) => readAgentPrompt(paths, resourcesDir, id));
  handle("agent:write", async ({ id, text }) => writeAgentPrompt(paths, id, text));
  handle("agent:restore", async ({ id }) => restoreAgentPrompt(paths, resourcesDir, id));

  // --- analysis (contract §9, §9.1) ---------------------------------------
  /**
   * Mirror the derived pair verdict onto the session summary (contract §16c).
   *
   * Installed here, not inside the analysis service, because the session summary lives in the
   * session store and the service deliberately does not depend on it. It carries the subject
   * and session ids from the call site rather than closing over one, so a single installation
   * serves every session.
   */
  analysis.setPairingMirror(async ({ subjectId, sessionId, status, note }) => {
    await sessions.setPairing(subjectId, sessionId, {
      status: status,
      note,
    });
  });

  registerAnalysisIpc(handle as never, {
    paths,
    resourcesDir,
    pageTimeoutSeconds: () => settings.pageTimeoutSeconds,
    clerk: { notify: (title, message, severity) => notify(title, message, severity) },
    hasProvider: () => providers.count() > 0 || plan.status().state === "connected",
    dispatchPlan,
    // The effective vision model: subject override, else global (decisions §7). Main
    // resolves it at call time so a Settings change applies to the next page.
    resolveVisionTarget: async (subjectId?: string) => {
      // Subject override, else global (decisions §7, contract §14). The subject is now
      // threaded through: the first version passed `{}` and silently used global-only
      // routing, which was a scope change rather than a decision.
      const subject = subjectId ? await subjects.get(subjectId) : undefined;
      const overrides = subject?.settings.roleOverrides ?? {};
      const resolved = resolveRole("vision", settings.roleRouting, overrides);
      if (!resolved.model) throw new Error("no vision model is assigned");
      if (native.get(resolved.model.providerId)) throw appError(E.INVALID, "Native Vision dispatch is unavailable.");
      const planProvider = plan.get(resolved.model.providerId);
      if (planProvider) {
        const model = planProvider.models.find(m => m.id === resolved.model!.modelId);
        if (planProvider.connectionState !== "connected" || !model) throw new PlanTransportFault("route");
        plan.assertAvailable(planProvider.id, model.id);
        const planOptions = validatePlanModelOptions(model.id, resolved);
        const common = { providerId: planProvider.id, modelId: model.id,
          thinking: resolved.thinking.kind === "preset" ? resolved.thinking.level : "custom",
          maxOutputTokens: resolved.maxOutputTokens, temperature: resolved.temperature };
        return { ...common, target: { ...common, kind: "chatgpt-plan", inputModalities: model.inputModalities, contextLength: model.contextLength, planOptions } };
      }
      const provider = providers.get(resolved.model.providerId);
      if (!provider) throw new Error("the vision provider is not configured");
      const discovered = provider.models.find((model) => model.id === resolved.model!.modelId);
      return {
        target: {
          providerId: provider.id,
          baseUrl: provider.baseUrl,
          modelId: resolved.model.modelId,
          inputModalities: discovered?.inputModalities ?? ["text", "image"],
          contextLength: discovered?.contextLength ?? null,
          thinking: resolved.thinking.kind === "preset" ? resolved.thinking.level : "off",
          maxOutputTokens: resolved.maxOutputTokens,
          temperature: resolved.temperature,
        },
        modelId: resolved.model.modelId,
        providerId: provider.id,
        thinking: resolved.thinking.kind === "preset" ? resolved.thinking.level : "off",
        maxOutputTokens: resolved.maxOutputTokens,
        temperature: resolved.temperature,
      };
    },
    // The availability check must use the SAME subject-bound resolution as the model call,
    // or "a vision model is assigned" would be answered for a different subject than the one
    // about to run (review round 2, finding 3).
    resolveVisionModelId: async (subjectId?: string) => {
      const subject = subjectId ? await subjects.get(subjectId) : undefined;
      const resolved = resolveRole("vision", settings.roleRouting, subject?.settings.roleOverrides ?? {});
      if (resolved.model) {
        if (native.get(resolved.model.providerId)) throw appError(E.INVALID, "Native Vision dispatch is unavailable.");
        const planProvider = plan.get(resolved.model.providerId);
        if (planProvider && plan.status().renewalRequired === true) {
          throw appError(E.INVALID, "ChatGPT access needs renewal. Refresh models or reconnect in the normal app before starting analysis.");
        }
        if (planProvider) return planProvider.connectionState === "connected" && planProvider.models.some(m => m.id === resolved.model!.modelId) ? resolved.model.modelId : null;
        if (!providers.get(resolved.model.providerId)) return null;
      }
      return resolved.model?.modelId ?? null;
    },
    resolveApiKey: (providerId) => providers.readKey(providerId),
    activeSchemaId: async (subjectId) => {
      const subject = await subjects.get(subjectId);
      return subject?.settings.schemaId ?? null;
    },
    sessionService: analysis,
  });

  handle("notify:dismiss", async () => undefined);

  log.info("ipc.register", "IPC handlers registered", { channels: INVOKABLE_CHANNELS.length });
  return analysis;
}

function parseCount(message: string): number {
  const count = Number(message.match(/^(\d+)/)?.[1] ?? 0);
  return Number.isFinite(count) ? count : 0;
}

function validateProviderInput(input: ProviderInput): AppError | null {
  if (!input.label.trim()) return appError(E.INVALID, "Provider label is required");
  if (!input.baseUrl.trim()) return appError(E.INVALID, "Base URL is required");
  try {
    const url = new URL(input.baseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return appError(E.INVALID, "Base URL must start with http:// or https://");
    }
  } catch {
    return appError(E.INVALID, "Base URL is not a valid URL");
  }
  return null;
}

function isAppError(value: unknown): value is AppError {
  return value !== null && typeof value === "object" &&
    typeof (value as { code?: unknown }).code === "string" &&
    typeof (value as { message?: unknown }).message === "string" &&
    typeof (value as { retryable?: unknown }).retryable === "boolean";
}

function toAppError(channel: IpcChannel, error: unknown): AppError {
  if (channel.startsWith("provider:native-")) {
    log.warn("provider.native", "Native provider request failed", { operation: channel });
    if (error instanceof PiNativeFault && error.kind === "storage") return appError(E.KEY_STORE_UNAVAILABLE, "Enable or unlock the OS keyring before connecting this native provider.", { retryable: true });
    return appError(E.PROVIDER_ERROR, "Native provider request could not be completed. Check the connection and OS key storage.", { retryable: true });
  }
  if (channel.startsWith("provider:chatgpt-")) {
    const kind = error instanceof PlanTransportFault ? error.kind : (error as { kind?: unknown } | null)?.kind;
    // Never attach the raw OAuth/network exception or stack to notifications or logs.
    const safeMessages: Record<string, string> = {
      storage: "Enable or unlock the OS keyring before connecting ChatGPT.",
      interrupted: "ChatGPT connection was cancelled.", timeout: "ChatGPT connection timed out.",
      denied: "ChatGPT permission was denied. Authorize the app before connecting again.",
      account_mismatch: "The signed-in account does not match this connection. Disconnect first to change accounts.",
      permission: "ChatGPT did not grant the required permissions. Reconnect in Providers.",
    };
    const safeKind = typeof kind === "string" && Object.hasOwn(safeMessages, kind) ? kind : "unknown";
    log.warn("provider.chatgpt", "ChatGPT provider request failed", { operation: channel, kind: error instanceof PlanTransportFault ? error.kind : safeKind });
    return appError(kind === "storage" ? E.KEY_STORE_UNAVAILABLE : E.PROVIDER_ERROR,
      error instanceof PlanTransportFault ? error.message : safeMessages[safeKind] ?? "ChatGPT connection could not be completed. Check Providers and try again.", { retryable: true });
  }
  if (channel.startsWith("agent:")) {
    log.warn("agent.ipc", "Agent prompt request failed", { operation: channel, code: isAppError(error) ? error.code : E.INTERNAL });
    return isAppError(error) ? error : appError(E.INTERNAL, "Could not access the agent prompt. Check your local files.", { retryable: true });
  }
  if (channel.startsWith("schemeRepair:")) {
    if (error instanceof PlanTransportFault) return appError(E.PROVIDER_ERROR, error.message, { retryable: error.kind === "network" || error.kind === "timeout" });
    log.warn("schemeRepair.ipc", "Manual scheme repair request failed", { operation: channel, code: isAppError(error) ? error.code : E.INTERNAL });
    return isAppError(error) ? error : appError(E.INTERNAL, "Could not complete the marking scheme repair. The previous scheme is unchanged.", { retryable: true });
  }
  if (channel === "agentLog:export") {
    log.warn("agentLog.ipc", "Agent log export failed", { code: E.INVALID });
    return appError(E.INVALID, "Could not export the current paper’s log. Choose a JSON file outside app storage.");
  }
  if (channel === "agentLog:read") {
    log.warn("agentLog.ipc", "Agent log read rejected", { code: E.INVALID });
    return appError(E.INVALID, "Agent log unavailable. Refresh the current paper.");
  }
  if (channel.startsWith("grading:")) {
    const code = error instanceof GradeFault ? error.code : E.GRADE_RESPONSE;
    log.warn("grading.ipc", "Grading request rejected", { code, operation: channel });
    return appError(code, "Grading did not complete. Check the current paper and configuration.", { retryable: true });
  }
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);

  if (isAppError(error)) {
    log.warn("ipc.handler", "Handler rejected", { channel, code: error.code, message: error.message });
    return error;
  }
  if (typeof code === "string" && code.startsWith("E_")) {
    log.warn("ipc.handler", "Handler rejected", { channel, code, message });
    return appError(code, message);
  }

  /** Errors become values. Nothing rejects across the bridge. */
  log.error("ipc.handler", `Unhandled failure in ${channel}`, error, { channel });
  return appError(E.INTERNAL, "Something went wrong", {
    detail: error instanceof Error ? (error.stack ?? error.message) : String(error),
  });
}

/** Unused helper kept out of the public surface. */
export type { SubjectSettings };
