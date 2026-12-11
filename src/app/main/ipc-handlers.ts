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
import { SCHEMA_ID, loadSchema } from "./analysis/schema-parser.js";
import { listAgentPrompts, readAgentPrompt, writeAgentPrompt, restoreAgentPrompt } from "./analysis/role-prompt.js";
import { createGrader, GradeFault } from "./grading/grader.js";
import { assertId } from "./paths.js";
import { createFormatterCaller } from "./voice/formatter-caller.js";
import { preparePaperStructureCaller } from "./analysis/paper-structure-caller.js";
import { isUnitKey } from "@shared/gradable-unit.js";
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
import { callNativeFormatter, callNativeOpenAI, NativeTransportFault } from "./pi-native-transport.js";
import { PdfRenderCache } from "./pdf-render-cache.js";
import { PracticeStore } from "./practice-store.js";
import { practiceVisualEvidenceReady } from "@shared/practice.js";
import { PracticeVoice } from "./practice-voice.js";
import { VOICE_CONFIG } from "./voice/voice-config.js";
import { createHash } from "node:crypto";
import type { StoredAnswer } from "@shared/voice.js";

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

  // Practice is independent of the session Harness. A damaged practice store must
  // not prevent opening existing papers; deletion fails closed until it is readable.
  let practice: PracticeStore | undefined;
  try {
    practice = new PracticeStore(paths);
    await practice.recoverSubjects(await subjects.list());
  } catch {
    practice?.close();
    practice = undefined;
    log.warn("practice.store", "Practice storage could not be opened or recovered");
    notify("Practice unavailable", "Saved questions could not be opened. Existing papers remain available.");
  }
  const getPractice = () => {
    if (!practice) throw appError(E.INTERNAL, "Practice storage is unavailable. Restart after checking local storage.");
    return practice;
  };
  const practiceGrades = new Map<string, AbortController>();
  const practiceFormats = new Map<string, AbortController>();
  app.once("will-quit", () => {
    for (const controller of [...practiceGrades.values(), ...practiceFormats.values()]) controller.abort();
    practiceVoice.cancel();
    practice?.close();
  });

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
    const upstream = native.get(providerId)?.upstreamId;
    try {
      native.assertAvailable(providerId, input.model);
      return await native.withAuth(providerId, input.signal, async (auth, signal) => {
        if (!auth.apiKey || auth.baseUrl || auth.headers) throw new NativeTransportFault("route");
        native.assertAvailable(providerId, input.model);
        if (upstream === "openai") return callNativeOpenAI(auth.apiKey, { ...input, signal }, async () => {
          native.assertAvailable(providerId, input.model);
          await beforeSend?.();
          native.assertAvailable(providerId, input.model);
        });
        if (upstream === "openrouter") return callNativeFormatter(auth.apiKey, { ...input, signal }, beforeSend);
        throw new NativeTransportFault("route");
      });
    } catch (cause) {
      if (upstream !== "openai") throw cause;
      const fault = cause instanceof PiNativeFault ? new NativeTransportFault(cause.kind === "interrupted" ? "interrupted" : "route") : cause;
      if (fault instanceof NativeTransportFault && fault.kind !== "interrupted" && !input.signal.aborted) {
        const status = fault.status;
        const message = status === 401 || status === 403 ? "OpenAI did not authorize this request. Check the API key and model access." :
          status === 404 ? "The selected OpenAI model is unavailable. Refresh models and check access." :
          status === 429 ? "OpenAI rate-limited this request. Check API usage and try again later." :
          status !== undefined && status >= 500 ? "OpenAI is temporarily unavailable. Check the connection before retrying." :
          fault.kind === "route" ? "Check the OpenAI connection, model and supported options." :
          "OpenAI did not return a complete valid response. Review the connection before retrying.";
        log.warn("provider.native", "Native OpenAI request failed", { kind: fault.kind, status });
        notify("OpenAI", message, "warning", { code: E.PROVIDER_ERROR, faultKey: `native-openai:${status ?? fault.kind}` });
      }
      throw fault;
    }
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
  const practiceVoice = new PracticeVoice({
    current: address => {
      const card = getPractice().get(address.id);
      return !!card?.liveSubjectId && card.assessmentRevision === address.revision && !practiceGrades.has(card.id) && !practiceFormats.has(card.id);
    },
    credential: () => deepgram.forStream(),
    acquire: (owner, eligible) => acquire({ kind: "capture", owner, eligible }),
    notify: fault => {
      log.warn("practice.voice", "Practice recording failed", { code: fault.code });
      notify("Practice recording", fault.message, "warning", { code: fault.code });
    },
  });
  const roleChatDeps: import("./voice/formatter-caller.js").RoleChatDeps = { paths, resourcesDir, global: () => settings.roleRouting,
    subject: async id => (await subjects.get(id))?.settings, provider: roleProvider, credential: id => providers.readKey(id), dispatchPlan, dispatchNative, planFault };
  const formatter = createFormatterCaller(roleChatDeps);
  const grader = createGrader({ paths, resourcesDir, global: () => settings.roleRouting,
    subject: async id => (await subjects.get(id))?.settings, provider: roleProvider, credential: id => providers.readKey(id), dispatchPlan, dispatchNative, planFault });
  const resolveVisionTarget = async (subjectId?: string, requireKnownImage = false) => {
      // Subject override, else global (decisions §7, contract §14). The subject is now
      // threaded through: the first version passed `{}` and silently used global-only
      // routing, which was a scope change rather than a decision.
      const subject = subjectId ? await subjects.get(subjectId) : undefined;
      const overrides = subject?.settings.roleOverrides ?? {};
      const resolved = resolveRole("vision", settings.roleRouting, overrides);
      if (!resolved.model) throw new Error("no vision model is assigned");
      const nativeProvider = native.get(resolved.model.providerId);
      if (nativeProvider) {
        const model = nativeProvider.models.find(m => m.id === resolved.model!.modelId);
        if (nativeProvider.upstreamId !== "openai" || nativeProvider.connectionState !== "connected" || !model?.inputModalities.includes("image") ||
            resolved.thinking.kind !== "preset" || !model.thinkingLevels?.includes(resolved.thinking.level)) throw appError(E.INVALID, "Native Vision model or options are unavailable.");
        native.assertAvailable(nativeProvider.id, model.id);
        const common = { providerId: nativeProvider.id, modelId: model.id, thinking: resolved.thinking.level, maxOutputTokens: resolved.maxOutputTokens, temperature: resolved.temperature };
        return { ...common, target: { ...common, kind: "pi-native" as const, upstreamId: nativeProvider.upstreamId, inputModalities: model.inputModalities, contextLength: model.contextLength } };
      }
      const planProvider = plan.get(resolved.model.providerId);
      if (planProvider) {
        const model = planProvider.models.find(m => m.id === resolved.model!.modelId);
        if (planProvider.connectionState !== "connected" || !model) throw new PlanTransportFault("route");
        plan.assertAvailable(planProvider.id, model.id);
        const planOptions = validatePlanModelOptions(model.id, resolved);
        const common = { providerId: planProvider.id, modelId: model.id,
          thinking: resolved.thinking.kind === "preset" ? resolved.thinking.level : "custom",
          maxOutputTokens: resolved.maxOutputTokens, temperature: resolved.temperature };
        return { ...common, target: { ...common, kind: "chatgpt-plan" as const, inputModalities: model.inputModalities, contextLength: model.contextLength, planOptions } };
      }
      const provider = providers.get(resolved.model.providerId);
      if (!provider) throw new Error("the vision provider is not configured");
      const discovered = provider.models.find((model) => model.id === resolved.model!.modelId);
      if (requireKnownImage && !discovered?.inputModalities.includes("image")) throw appError(E.INVALID, "Vision model image support is not confirmed.");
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
  };
  const analysis = new SessionAnalysisService(paths, {
    acquireCapture: (owner, eligible) => acquire({ kind: "capture", owner, eligible }),
    acquireFormat: () => acquire({ kind: "format" }),
    credential: () => deepgram.forStream(),
    policy: async subjectId => {
      const subject = await subjects.get(subjectId);
      if (!subject) throw new VoiceFault(E.ANSWER_STALE);
      return resolveVoicePolicy(subject.settings, id => loadSchema(paths, resourcesDir, id));
    },
    format: formatter,
    notify: notifyVoice,
  }, {
    grader,
    schemaId: async id => (await subjects.get(id))?.settings.schemaId ?? null,
  }, analysisEncodingFromArgs(process.argv));
  const invokeVoice = createVoiceIpc((subjectId, sessionId) => analysis.voice(subjectId, sessionId), notifyVoice,
    (message, code) => notify("Handwriting", message, "warning", { code }));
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
        onDeparture: cancel => {
          const navigation = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => {
            if (mainFrame && !inPlace) cancel();
          };
          sender.once("destroyed", cancel);
          sender.once("render-process-gone", cancel);
          sender.on("did-start-navigation", navigation);
          return () => {
            sender.removeListener("destroyed", cancel);
            sender.removeListener("render-process-gone", cancel);
            sender.removeListener("did-start-navigation", navigation);
          };
        },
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
        const gradingSender = channel.startsWith("agent:") || channel.startsWith("agentLog:") || (channel.startsWith("schemeRepair:") || channel.startsWith("questionRepair:")) || channel === "analysis:removeUnit" || channel === "analysis:retryStructure" || channel === "analysis:state" || channel.startsWith("grading:") || channel === "analysis:submitBitmap" &&
          !!request && typeof request === "object" && "requestId" in request;
        const planSender = channel.startsWith("provider:chatgpt-");
        const nativeSender = channel.startsWith("provider:native-");
        const cacheSender = channel.startsWith("pdfCache:");
        const practiceSender = channel.startsWith("practice:") || channel === "subject:delete";
        if ((channel.startsWith("deepgram:") || gradingSender || planSender || nativeSender || cacheSender || practiceSender) && (!window || window.isDestroyed() || event.sender.isDestroyed() || event.senderFrame !== event.sender.mainFrame ||
            (gradingSender || planSender || nativeSender || cacheSender || practiceSender) && (!event.senderFrame || !services.trustedWindow(window, event.senderFrame.url)))) throw appError(E.INVALID,"Request denied.");
        if (planSender && request !== undefined && request !== null) throw appError(E.INVALID, "Request denied.");
        const frame = event.senderFrame;
        const value = await fn(request as IpcRequest<C>, window, frame);
        if ((channel.startsWith("agentLog:") || (channel.startsWith("schemeRepair:") || channel.startsWith("questionRepair:")) || channel === "analysis:removeUnit" || nativeSender || cacheSender || practiceSender) && (!window || window.isDestroyed() || event.sender.isDestroyed() || !frame || frame !== event.sender.mainFrame || !services.trustedWindow(window, frame.url)))
          throw appError(E.INVALID,"Request denied.");
        return { ok: true, value };
      } catch (error) {
        const appErrorValue = toAppError(channel, error);
        // The log footer is an automatic bounded poll. A stale visit or a transient
        // log read error is already logged and shown inline by the panel; toasting it
        // on every poll (especially during departure) defeats the quiet log UI.
        if (channel !== "agentLog:read" && channel !== "practice:lookup" && !channel.startsWith("pdfCache:")) notify(`Could not complete ${channel}`, appErrorValue.message, appErrorValue.retryable ? "warning" : "error", { code: appErrorValue.code });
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
  handle("grading:startUnit", async request => {
    if (!isUnitKey(request?.unitId) ||
        !Number.isSafeInteger(request.expectedAnswerRevision) || request.expectedAnswerRevision < 1) throw new GradeFault(E.GRADE_STALE);
    return gradingRequest(request).startUnit(request.runId, request.unitId, request.expectedAnswerRevision);
  });
  handle("grading:retry", async request => {
    if (!isUnitKey(request?.unitId)) throw new GradeFault(E.GRADE_STALE);
    if (request.expectedAnswerRevision !== undefined && (!Number.isSafeInteger(request.expectedAnswerRevision) || request.expectedAnswerRevision < 1)) throw new GradeFault(E.GRADE_STALE);
    return gradingRequest(request).start(request.runId, request.unitId, request.expectedAnswerRevision, true);
  });
  handle("grading:clear", async request => {
    if (!isUnitKey(request?.unitId)) throw new GradeFault(E.GRADE_STALE);
    return gradingRequest(request).clear(request.runId, request.unitId, request.expectedAnswerRevision,
      request.expectedGradingInputDigest, request.expectedCommittedAt);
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

  const validateSubjectSettings = (value: SubjectSettings): SubjectSettings => {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        Object.keys(value).some(key => !["schemaId", "customModels", "roleOverrides"].includes(key)) ||
        (value.schemaId !== null && (typeof value.schemaId !== "string" || !SCHEMA_ID.test(value.schemaId))) ||
        !Array.isArray(value.customModels) || !value.roleOverrides || typeof value.roleOverrides !== "object" || Array.isArray(value.roleOverrides)) {
      throw appError(E.INVALID, "Subject settings are not valid. Select a schema or leave it unset.");
    }
    return value;
  };
  handle("subject:create", async ({ name, settings }) => {
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    return subjects.create(name, validateSubjectSettings(settings));
  });

  handle("subject:updateSettings", async ({ subjectId, settings }) => {
    return subjects.update(assertId(subjectId, "subjectId"), { settings: validateSubjectSettings(settings) });
  });

  handle("subject:rename", async ({ subjectId, name }) => {
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    const updated = await subjects.update(subjectId, { name: name.trim() });
    if (practice) await practice.renameSubject(updated);
    return updated;
  });

  // Journal admission is synchronous in the store, before awaiting session teardown.
  handle("subject:delete", async ({ subjectId, choice, expectedCount }) => {
    assertId(subjectId, "subjectId");
    const store = getPractice();
    const subject = await subjects.get(subjectId);
    if (!subject) throw appError(E.NOT_FOUND, "Subject no longer exists.");
    const count = store.subjectCount(subjectId);
    if (count && (choice !== "keep" && choice !== "delete" || expectedCount !== count))
      throw appError(E.INVALID, "Saved questions changed. Review the deletion choices again.");
    if (choice !== undefined && choice !== "keep" && choice !== "delete") throw appError(E.INVALID, "Invalid deletion choice.");
    store.beginSubjectDeletion(subjectId, choice ?? "keep", expectedCount ?? count);
    try {
      for (const card of store.list().filter(row => row.practiceSubjectKey === subjectId)) {
        practiceGrades.get(card.id)?.abort();
        practiceFormats.get(card.id)?.abort();
        practiceVoice.cancel(card.id);
      }
      const subjectSessions = await sessions.list(subjectId);
      await analysis.withSubjectDeletion(subjectId, subjectSessions.map(row => row.id), () =>
        pdfCache.mutate({ subjectId }, () => subjects.remove(subjectId)));
      store.finishSubjectDeletion(subjectId);
      log.info("subject.delete", "Subject deleted", { subjectId });
    } catch (error) {
      // A completed unlink must be reconciled even when later work fails.
      store.cancelSubjectDeletion(subjectId);
      throw error;
    }
  });

  handle("practice:list", async () => getPractice().list());
  handle("practice:detail", async ({ id }) => getPractice().detail(id));
  handle("practice:lookup", async (request, window) => {
    if (!window) throw appError(E.INVALID, "Request denied.");
    // Bookmark state is a quiet, local check; unsettled source evidence isn't an error toast.
    return analysis.withPracticeLocator(request, window.webContents.id, identity => getPractice().lookup(identity)).catch(() => null);
  });
  handle("practice:subjectCount", async ({ subjectId }) => getPractice().subjectCount(assertId(subjectId, "subjectId")));
  handle("practice:save", async (request, window) => {
    if (!window) throw appError(E.INVALID, "Request denied.");
    if (request?.expected && (practiceGrades.has(request.expected.id) || practiceFormats.has(request.expected.id) || practiceVoice.isCard(request.expected.id))) throw appError(E.GRADE_BUSY, "Cancel the current grade first.");
    const store = getPractice();
    return analysis.withPracticeSnapshot(request, window.webContents.id, snapshot => store.save(snapshot, request));
  });
  handle("practice:remove", async ({ id, revision }) => {
    if (practiceGrades.has(id) || practiceFormats.has(id) || practiceVoice.isCard(id)) throw appError(E.GRADE_BUSY, "Finish the current practice operation first.");
    getPractice().remove(id, revision);
  });
  handle("practice:review", async request => {
    if (practiceGrades.has(request?.id) || practiceFormats.has(request?.id) || practiceVoice.isCard(request?.id)) throw appError(E.GRADE_BUSY, "Finish the current practice operation first.");
    return getPractice().review(request);
  });
  handle("practice:draft", async ({ id, revision, text }) => getPractice().draft(id, revision, text));
  handle("practice:source", async ({ id }) => {
    const card = getPractice().get(id);
    if (!card?.liveSubjectId || !(await subjects.get(card.liveSubjectId))) return null;
    const source = (await sessions.list(card.liveSubjectId)).find(row => row.id === card.source.sessionId && row.questionPdf?.sha256 === card.source.questionSha256);
    return source ? { subjectId: card.liveSubjectId, sessionId: source.id } : null;
  });
  handle("practice:cancelGrade", async ({ id }) => { practiceGrades.get(id)?.abort(); practiceFormats.get(id)?.abort(); practiceVoice.cancel(id); });
  const practicePeer = (window: BrowserWindow | null, frame: WebFrameMain | null) => {
    if (!window || !frame) throw new VoiceFault(E.ANSWER_STALE);
    const sender = window.webContents;
    const live = () => {
      try { return !window.isDestroyed() && !sender.isDestroyed() && frame === sender.mainFrame && services.trustedWindow(window, frame.url); }
      catch { return false; }
    };
    const departure = (cancel: () => void) => {
      const navigation = (details: {isMainFrame:boolean;isSameDocument:boolean}) => { if (details.isMainFrame && !details.isSameDocument) cancel(); };
      window.on("blur", cancel); window.on("close", cancel);
      sender.on("render-process-gone", cancel); sender.on("destroyed", cancel); sender.on("did-start-navigation", navigation);
      return () => { window.removeListener("blur", cancel); window.removeListener("close", cancel); sender.removeListener("render-process-gone", cancel); sender.removeListener("destroyed", cancel); sender.removeListener("did-start-navigation", navigation); };
    };
    return { identity: frame, live, departure,
      send: (() => {}) as VoicePeer["send"],
      push: (...event: ["practice:voiceTranscript", import("@shared/practice.js").PracticeVoiceTranscript] | ["practice:voiceState", import("@shared/practice.js").PracticeVoiceState]) => {
        if (live()) { try { frame.send(event[0], event[1]); } catch { /* frame departed */ } }
      },
    };
  };
  handle("practice:voiceStart", async (request, window, frame) => {
    if (!window?.isFocused() || practiceGrades.size || practiceFormats.size) throw new VoiceFault(E.ANSWER_BUSY);
    return practiceVoice.start(request, practicePeer(window, frame));
  });
  handle("practice:voiceChunk", async (request, window, frame) => practiceVoice.chunk(request, practicePeer(window, frame)));
  handle("practice:voiceStop", async (request, window, frame) => practiceVoice.stop(request, practicePeer(window, frame)));
  const currentPracticePolicy = async (card: import("@shared/practice.js").PracticeCard) => {
    if (!card.liveSubjectId || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage) return null;
    const subject = await subjects.get(card.liveSubjectId);
    if (!subject || subject.settings.schemaId !== card.settings.schemaId) return null;
    const policy = await resolveVoicePolicy(subject.settings, id => grader.load(id).then(loaded => loaded.schema));
    const latestSubject = await subjects.get(card.liveSubjectId);
    return latestSubject?.settings.schemaId === card.settings.schemaId && policy.schema?.schemaId === card.settings.schemaId &&
      policy.schemaDigest === card.schemaDigest && policy.language === card.schemaLanguage ? policy : null;
  };
  handle("practice:normalize", async (request, window, frame) => {
    if (!request || typeof request.text !== "string" || !request.text.trim() || request.text.length > VOICE_CONFIG.maxText) throw new VoiceFault(E.ANSWER_REVIEW);
    if (practiceFormats.size || practiceGrades.size || practiceVoice.busy) throw new VoiceFault(E.ANSWER_BUSY);
    const store = getPractice();
    const card = store.detail(request.id);
    if (!card || card.assessmentRevision !== request.revision || !card.liveSubjectId) throw new VoiceFault(E.ANSWER_STALE);
    const policy = await currentPracticePolicy(card);
    const target = policy?.language;
    if (!target) throw new VoiceFault(E.ANSWER_SCHEMA);
    if (practiceFormats.size || practiceGrades.size || practiceVoice.busy) throw new VoiceFault(E.ANSWER_BUSY);
    const peer = practicePeer(window, frame);
    const controller = new AbortController();
    const release = acquire({ kind: "format" });
    practiceFormats.set(card.id, controller);
    const detach = peer.departure(() => controller.abort());
    const verify = () => {
      const latest = store.get(card.id);
      if (!peer.live() || controller.signal.aborted || !latest || latest.revision !== card.revision || latest.assessmentRevision !== card.assessmentRevision || latest.liveSubjectId !== card.liveSubjectId || latest.draft !== card.draft) throw new VoiceFault(E.ANSWER_STALE);
    };
    const verifyPolicy = async () => {
      verify();
      if ((await currentPracticePolicy(card))?.digest !== policy.digest) throw new VoiceFault(E.ANSWER_SCHEMA);
      verify();
    };
    try {
      await verifyPolicy();
      const normalized = (await formatter(card.liveSubjectId, request.text, target, controller.signal, (phase, meta) => {
        log.info("practice.format", "Practice formatter phase", { cardId: card.id, phase, providerId: meta.providerId, model: meta.model, ms: meta.ms, usage: meta.usage });
      }, verifyPolicy)).trim();
      await verifyPolicy();
      verify();
      if (!normalized || normalized.length > VOICE_CONFIG.maxText) throw new VoiceFault(E.ANSWER_FORMAT);
      return store.draft(card.id, card.revision, normalized);
    } finally { detach(); practiceFormats.delete(card.id); release(); }
  });
  handle("practice:grade", async (request, window, frame) => {
    const store = getPractice();
    if (!request || typeof request.id !== "string" || typeof request.attemptId !== "string" ||
      !/^[a-f0-9-]{32,36}$/i.test(request.attemptId) || !Number.isSafeInteger(request.revision) ||
      typeof request.answer !== "string" || !request.answer.trim() || Buffer.byteLength(request.answer) > 128 * 1024)
      throw appError(E.INVALID, "A valid answer and review revision are required.");
    const card = store.detail(request.id);
    if (!card || card.assessmentRevision !== request.revision) throw new GradeFault(E.GRADE_STALE);
    if (store.hasAttempt(request.id, request.revision, request.attemptId)) {
      // The first grade returns PracticeCard, not PracticeDetail. A repeated
      // receipt must return the same projection without retransmitting images.
      const { images: _images, ...summary } = card;
      return summary;
    }
    if (card.gradingBlock || !card.liveSubjectId || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage ||
        !practiceVisualEvidenceReady(card)) throw new GradeFault(E.GRADE_UNCONFIRMED);
    if (practiceGrades.size || practiceFormats.size || practiceVoice.busy) throw new GradeFault(E.GRADE_BUSY);
    const controller = new AbortController();
    const peer = practicePeer(window, frame);
    practiceGrades.set(card.id, controller);
    const detach = peer.departure(() => controller.abort());
    const verifyCard = () => {
      const latest = store.get(card.id);
      if (controller.signal.aborted || !window || window.isDestroyed() || !frame || frame !== window.webContents.mainFrame || !services.trustedWindow(window, frame.url) ||
        !latest || latest.assessmentRevision !== card.assessmentRevision || latest.revision !== card.revision || latest.liveSubjectId !== card.liveSubjectId || latest.gradingBlock || latest.draft !== card.draft || latest.digest !== card.digest ||
        JSON.stringify(latest.assets.map(a => a.checksum)) !== JSON.stringify(card.assets.map(a => a.checksum)))
        throw new GradeFault(E.GRADE_INTERRUPTED);
    };
    const verify = async () => {
      verifyCard();
      const policy = await currentPracticePolicy(card);
      if (!policy?.schema) throw new GradeFault(E.GRADE_SCHEMA);
      verifyCard();
      return policy;
    };
    try {
      const voicePolicy = await verify();
      const schemaId = card.settings.schemaId;
      const loaded = { schema: voicePolicy.schema!, schemaDigest: card.schemaDigest };
      if ((loaded.schema.visionGrading === true) !== card.schemaVisionGrading) throw new GradeFault(E.GRADE_SCHEMA);
      const maximum = card.unit.marks?.status === "resolved" ? card.unit.marks.maximum : null;
      if (maximum === null || !Number.isFinite(maximum) || maximum <= 0) throw new GradeFault(E.GRADE_UNCONFIRMED);
      const answer: StoredAnswer = { runId: card.unit.runId, unitId: card.unit.unitId, revision: 1,
        submissionId: request.attemptId, rawTranscript: "", segments: [], normalizedText: null, finalText: request.answer,
        formatId: null, language: { status: "unassessed", basis: "typed_only", policyDigest: voicePolicy.digest,
          language: card.schemaLanguage, totalWords: request.answer.trim().split(/\s+/u).length, taggedWords: 0, foreignWords: 0, proceeded: false },
        answered: true, committedAt: Date.now() };
      const visual = card.unit.requiresVisualGrading || card.schemaVisionGrading;
      const diagrams = (visual ? card.images.filter(image => image.evidenceKind !== undefined) : []).map(image => {
        if (!image.figureId) throw new GradeFault(E.GRADE_IMAGE);
        return { pageKey: image.pageKey, figureId: image.figureId, bytes: image.bytes, mimeType: image.mimeType, box: image.box, evidenceKind: image.evidenceKind };
      });
      if (visual && (!diagrams.some(d => d.evidenceKind === "question") || !diagrams.some(d => d.evidenceKind === "scheme"))) throw new GradeFault(E.GRADE_IMAGE);
      const input = { subjectId: card.liveSubjectId, schemaId, unit: card.unit, answer };
      const sourceDigest = createHash("sha256").update(JSON.stringify({
        cardDigest:card.digest, source:card.source, manualRevision:card.unit.manualScheme?.revision,
        assets:card.images.map(({pageKey,figureId,box,evidenceKind,checksum}) => ({pageKey,figureId,box,evidenceKind,checksum})),
      })).digest("hex");
      const plan = await grader.prepare(input, diagrams, sourceDigest, loaded);
      const policy = createHash("sha256").update(JSON.stringify({ schemaId, schemaDigest: loaded.schemaDigest, language: card.schemaLanguage })).digest("hex");
      const verifyPlan = async () => {
        const current = await verify();
        if ((await grader.prepare(input, diagrams, sourceDigest, { schema: current.schema!, schemaDigest: card.schemaDigest! })).digest !== plan.digest)
          throw new GradeFault(E.GRADE_STALE);
        await verify();
      };
      await verifyPlan();
      store.beginGrade(card.id, request.revision, request.attemptId);
      log.info("practice.grading", "Practice grade admitted", { cardId: card.id, attemptId: request.attemptId });
      const grade = await plan.invoke(diagrams, controller.signal, (phase, metadata) => {
        log.info("practice.grading", "Practice grade phase", { cardId: card.id, phase, providerId: metadata.providerId, model: metadata.model, thinking: metadata.thinking, ms: metadata.ms, usage: metadata.usage });
      }, verifyPlan);
      await verifyPlan();
      verifyCard();
      const saved = store.grade(request, { ...grade, committedAt: Date.now() }, policy);
      log.info("practice.grading", "Practice grade committed", { cardId: card.id, attemptId: request.attemptId });
      return saved;
    } finally { detach(); if (practiceGrades.get(card.id) === controller) practiceGrades.delete(card.id); }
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
    prepareStructure: subjectId => preparePaperStructureCaller(roleChatDeps, subjectId),
    pageTimeoutSeconds: () => settings.pageTimeoutSeconds,
    clerk: { notify: (title, message, severity) => notify(title, message, severity) },
    hasProvider: () => providers.count() > 0 || plan.status().state === "connected" || native.list().some(p => p.upstreamId === "openai" && p.connectionState === "connected"),
    dispatchPlan, dispatchNative,
    // The effective vision model: subject override, else global (decisions §7). Main
    // resolves it at call time so a Settings change applies to the next page.
    resolveVisionTarget,
    // The availability check must use the SAME subject-bound resolution as the model call,
    // or "a vision model is assigned" would be answered for a different subject than the one
    // about to run (review round 2, finding 3).
    resolveVisionModelId: async (subjectId?: string) => {
      const subject = subjectId ? await subjects.get(subjectId) : undefined;
      const resolved = resolveRole("vision", settings.roleRouting, subject?.settings.roleOverrides ?? {});
      if (resolved.model) {
        if (native.get(resolved.model.providerId)) return (await resolveVisionTarget(subjectId)).modelId;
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
  if (channel.startsWith("questionRepair:")) {
    if (error instanceof PlanTransportFault) return appError(E.PROVIDER_ERROR,error.message,{retryable:error.kind === "network" || error.kind === "timeout"});
    log.warn("questionRepair.ipc","Manual question repair request failed",{operation:channel,code:isAppError(error) ? error.code : E.INTERNAL});
    return isAppError(error) ? error : appError(E.INTERNAL,"Could not complete the question repair.",{retryable:true});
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
  if (channel.startsWith("practice:")) {
    const storeCode = (error as { code?: unknown } | null)?.code;
    const code = error instanceof GradeFault || error instanceof VoiceFault ? error.code : isAppError(error) ? error.code : storeCode === E.CONFLICT || storeCode === E.NOT_FOUND || storeCode === E.INVALID ? storeCode : E.INTERNAL;
    log.warn("practice.ipc", "Practice request rejected", { operation: channel, code });
    const schemaChanged = code === E.GRADE_SCHEMA || code === E.ANSWER_SCHEMA;
    const message = code === E.CONFLICT ? "This saved question or subject changed. Refresh and try again." : code === E.NOT_FOUND ? "This saved question is no longer available." : schemaChanged ? "The saved question's schema has changed or is unavailable. Reanalyse the original paper and update the card before using AI on it." : channel === "practice:grade" ? "Practice grade did not complete. Check the card and model configuration." : "Could not complete the practice operation. Review the source or try again.";
    return isAppError(error) ? error : error instanceof VoiceFault && !schemaChanged ? appError(error.code, error.message, { retryable: true }) : appError(code, message, { retryable: true });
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
