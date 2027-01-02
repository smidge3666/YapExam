import { AnkiQueue } from "./anki-queue.js";
import { UNSUPPORTED_UPDATE } from "@shared/update-ipc.js";
import { UNSUPPORTED_BACKUP } from "@shared/backup-ipc.js";
import type { IpcChannel, IpcRequest, IpcResponse } from "@shared/ipc.js";
import { INVOKABLE_CHANNELS } from "@shared/ipc.js";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/types.js";
import type { AppNotification, AppError, Bootstrap, ProviderInput, ProviderProbe, SubjectSettings, CreateSessionInput, PdfSlot } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";
import { log } from "./logger.js";
import type { AppPaths } from "./paths.js";
import type { ProviderStore } from "./provider-store.js";
import { testProvider } from "./provider-service.js";
import type { SubjectStore } from "./subject-store.js";
import type { SessionStore } from "./session-store.js";
import type { SettingsStore } from "./settings-store.js";
import { deleteSchema, listSchemas, readSchema, writeSchema } from "./schema-service.js";
import { SCHEMA_ID, loadSchema, readSchemaSource } from "./analysis/schema-parser.js";
import { listAgentPrompts, readAgentPrompt, writeAgentPrompt, restoreAgentPrompt } from "./analysis/role-prompt.js";
import { createGrader, GradeFault, hasVisualGradeSources, visualGradeRequired } from "./grading/grader.js";
import { assertId } from "./paths.js";
import { PluginAgentCaller } from "./plugin-agent-caller.js";
import { createFormatterCaller } from "./voice/formatter-caller.js";
import { preparePaperStructureCaller } from "./analysis/paper-structure-caller.js";
import { availableChoices, choiceAnswerRevision, eligibleLocalChoice, isChoice, isUnitKey } from "@shared/gradable-unit.js";
import { isValidFsrsPreferences } from "@shared/fsrs.js";
import type { VoiceFaultContext } from "@shared/voice.js";
import { createVoiceIpc, VOICE_INVOKES } from "./voice/voice-ipc.js";
import { decodeHandwritingImage } from "./voice/handwriting.js";
import { VoiceFault } from "./voice/voice-config.js";
import { resolveVoicePolicy, type VoicePeer } from "./voice/answer-service.js";
import { DeepgramCredentials } from "./voice/deepgram-credentials.js";
import type { AppRouterChannel, ClientPeer, RouterRegistrar, ShellHost } from "./router-host.js";
import { loadDurable } from "./durable.js";
import { newId } from "./fs.js";
import { SessionAnalysisService } from "./analysis/session-analysis.js";
import { analysisEncodingOverrideFromArgs } from "./analysis/analysis-config.js";
import { registerAnalysisIpc } from "./analysis/analysis-ipc.js";
import { resolveRole } from "./analysis/role-resolution.js";
import { loadPiCatalog } from "./pi-catalog.js";
import type { DispatchNative } from "./voice/formatter-caller.js";
import { PiNativeService } from "./pi-native-service.js";
import { PiNativeInteractionBroker } from "./pi-native-interaction.js";
import { normalizeNativeKey, PiNativeFault } from "./pi-native-credentials.js";
import { NativeTransportFault } from "./pi-native-transport.js";
import { PdfRenderCache } from "./pdf-render-cache.js";
import { PracticeStore } from "./practice-store.js";
import { practiceVisualEvidenceReady } from "@shared/practice.js";
import { PracticeVoice } from "./practice-voice.js";
import { VOICE_CONFIG } from "./voice/voice-config.js";
import { createHash } from "node:crypto";
import type { StoredAnswer } from "@shared/voice.js";
import type { StoredGrade } from "@shared/analysis.js";

import { practiceAnkiSource } from "./analysis/practice-capture.js";
import { ankiSource } from "@shared/anki.js";
import { manifest as anki } from "../../plugins/core/anki/manifest.js";
import { PluginStore } from "./plugin-store.js";
import { SessionArchiveService } from "./session-archive.js";

export interface CoreServices {
  readonly plugins?: PluginStore;
  readonly paths: AppPaths;
  readonly providers: ProviderStore;
  readonly subjects: SubjectStore;
  readonly sessions: SessionStore;
  readonly settings: SettingsStore;
}

export async function registerAppRouter(registrar: RouterRegistrar, services: CoreServices, host: ShellHost):
  Promise<{ sessionService: SessionAnalysisService; dispose(): Promise<void>; backupContext: {
    active(): ReadonlySet<string>; busy(): boolean; hasPractice(): Promise<boolean | null>; close(): Promise<void>;
  } }> {
  const { paths, providers, subjects, sessions, settings } = services;
  const { resourcesDir } = host;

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
    host.broadcast("notify:push", notification);
  };

  // Practice is independent of the session Harness. A damaged practice store must
  // not prevent opening existing papers; deletion fails closed until it is readable.
  let practice: PracticeStore | undefined;
  try {
    practice = await PracticeStore.open(paths, host.openPracticeDb);
    await practice.recoverSubjects(await subjects.list());
  } catch {
    await practice?.close().catch(() => {});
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

  const native = new PiNativeService(paths, host.credentials, host.fetcher ?? fetch);
  const nativeInteractions = new PiNativeInteractionBroker();
  try { await native.initialize(); }
  catch { log.warn("provider.native", "Native connections could not be loaded"); }
  const acp = host.antigravity;
  const acpFor = (id: string) => id === ANTIGRAVITY_PROVIDER_ID && settings.antigravityAdded ? acp?.summary() : undefined;
  const allProviders = () => [...providers.list(), ...native.list(), ...(acp && settings.antigravityAdded ? [acp.summary()] : [])];
  const roleProvider = (id: string) => acpFor(id) ?? providers.get(id) ?? native.get(id);
  const dispatchNative: DispatchNative = async (providerId, input, beforeSend) => {
    try { return await native.dispatch(providerId, input, beforeSend); }
    catch (error) {
      // Preserve the existing role error taxonomy while making account failures
      // actionable across extraction, structuring, voice and both grading paths.
      if (error instanceof NativeTransportFault && ["permission", "entitlement", "allowance", "rate_limited", "model", "unsupported"].includes(error.kind)) {
        log.warn("provider.native", "Native provider request failed", { kind: error.kind, status: error.status });
        notify("Native provider", error.message, "warning", { code: E.PROVIDER_ERROR, faultKey: `pi-native:${providerId}:${error.kind}` });
      }
      throw error;
    }
  };

  type CaptureLease = { owner: VoicePeer; eligible: () => boolean };
  let captureLease: CaptureLease | undefined;
  const clientPeers = new WeakMap<VoicePeer, ClientPeer>();
  let formatLease: object | undefined;
  const acquireCapture = (owner: VoicePeer, eligible: () => boolean) => {
    if (captureLease) throw new VoiceFault(E.ANSWER_BUSY);
    const lease = captureLease = { owner, eligible };
    const peer = clientPeers.get(owner);
    host.onCaptureLeaseChanged?.(peer ?? null, eligible);
    return () => {
      if (captureLease === lease) {
        captureLease = undefined;
        host.onCaptureLeaseChanged?.(null);
      }
    };
  };
  const acquireFormat = () => {
    if (formatLease) throw new VoiceFault(E.ANSWER_BUSY);
    const lease = formatLease = {};
    return () => { if (formatLease === lease) formatLease = undefined; };
  };
  const deepgram = new DeepgramCredentials(paths, {
    describeSafeStorage: () => host.credentials.describe(),
    encryptKey: text => host.credentials.encrypt(text),
    decryptKey: blob => host.credentials.decrypt(blob),
  }, host.fetcher ?? fetch, () => !!captureLease);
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
    current: async address => {
      const card = await getPractice().get(address.id);
      return !!card?.liveSubjectId && card.assessmentRevision === address.revision && !practiceGrades.has(card.id) && !practiceFormats.has(card.id);
    },
    credential: () => deepgram.forStream(),
    acquire: acquireCapture,
    socket: host.openSpeechSocket,
    notify: fault => {
      log.warn("practice.voice", "Practice recording failed", { code: fault.code });
      notify("Practice recording", fault.message, "warning", { code: fault.code });
    },
  });
  const roleChatDeps: import("./voice/formatter-caller.js").RoleChatDeps = { paths, resourcesDir, global: () => settings.roleRouting,
    subject: async id => (await subjects.get(id))?.settings, provider: roleProvider, credential: id => providers.readKey(id), dispatchNative, dispatchAcp: acp?.dispatch };
  const formatter = createFormatterCaller(roleChatDeps);
  const grader = createGrader(roleChatDeps);
  const resolveVisionTarget = async (subjectId?: string, requireKnownImage = false) => {
      // Subject override, else global (decisions §7, contract §14). The subject is now
      // threaded through: the first version passed `{}` and silently used global-only
      // routing, which was a scope change rather than a decision.
      const subject = subjectId ? await subjects.get(subjectId) : undefined;
      const overrides = subject?.settings.roleOverrides ?? {};
      const resolved = resolveRole("vision", settings.roleRouting, overrides);
      if (!resolved.model) throw new Error("no vision model is assigned");
      if (resolved.model.providerId === ANTIGRAVITY_PROVIDER_ID) {
        const row = acpFor(resolved.model.providerId);
        const model = row?.models.find(m => m.id === resolved.model!.modelId);
        if (row?.connectionState !== "connected" || !model?.inputModalities.includes("image"))
          throw appError(E.INVALID, "Check Google Antigravity in Providers and choose a model with verified image input.");
        if (resolved.thinking.kind !== "preset" || resolved.thinking.level !== "off" || resolved.maxOutputTokens !== null || resolved.temperature !== null)
          throw appError(E.INVALID, "Antigravity supports only CLI defaults for this route.");
        const common = { providerId: row.id, modelId: model.id, thinking: "off" as const, maxOutputTokens: null, temperature: null };
        return { ...common, target: { ...common, kind: "antigravity-acp" as const, inputModalities: model.inputModalities, contextLength: model.contextLength } };
      }
      const nativeProvider = native.get(resolved.model.providerId);
      if (nativeProvider) {
        const model = nativeProvider.models.find(m => m.id === resolved.model!.modelId);
        if (nativeProvider.connectionState !== "connected" || !model) throw appError(E.INVALID, "Connect the native Vision provider and reassign an available model.");
        if (!model.inputModalities.includes("image")) throw appError(E.INVALID, "Vision model image support is not confirmed.");
        if (resolved.thinking.kind !== "preset" || !model.thinkingLevels?.includes(resolved.thinking.level)) throw appError(E.INVALID, "Select a supported Vision thinking level.");
        native.assertAvailable(nativeProvider.id, model.id);
        const common = { providerId: nativeProvider.id, modelId: model.id,
          thinking: resolved.thinking.level, maxOutputTokens: resolved.maxOutputTokens, temperature: resolved.temperature };
        return { ...common, target: { ...common, kind: "pi-native" as const, upstreamId: nativeProvider.upstreamId,
          inputModalities: model.inputModalities, contextLength: model.contextLength } };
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
    acquireCapture,
    acquireFormat,
    credential: () => deepgram.forStream(),
    policy: async subjectId => {
      const subject = await subjects.get(subjectId);
      if (!subject) throw new VoiceFault(E.ANSWER_STALE);
      return resolveVoicePolicy(subject.settings, id => loadSchema(paths, resourcesDir, id));
    },
    format: formatter,
    notify: notifyVoice,
    socket: host.openSpeechSocket,
  }, {
    grader,
    schemaId: async id => (await subjects.get(id))?.settings.schemaId ?? null,
  }, () => analysisEncodingOverrideFromArgs(Array.isArray(process.argv) ? process.argv : []) ?? settings.analysisImageFormat);
  const invokeVoice = createVoiceIpc((subjectId, sessionId) => analysis.voice(subjectId, sessionId), notifyVoice,
    (message, code) => notify("Handwriting", message, "warning", { code }));
  const asVoicePeer = (peer: ClientPeer): VoicePeer => {
    const owner: VoicePeer = {
      identity: peer.ownerIdentity,
      live: () => peer.isLive(),
      onDeparture: cancel => peer.onReset(cancel),
      send: (name, payload) => { if (peer.isLive()) { try { peer.send(name, payload); } catch { /* frame departed */ } } },
    };
    clientPeers.set(owner, peer);
    return owner;
  };
  for (const channel of VOICE_INVOKES) {
    registrar.handle(channel, (request, peer) => invokeVoice(channel, peer ? asVoicePeer(peer) : null, request));
  }

  const handle = <C extends AppRouterChannel>(
    channel: C,
    fn: (request: IpcRequest<C>, peer: ClientPeer | null) => Promise<IpcResponse<C>>,
  ): void => {
    registrar.handle(channel, async (request, peer) => {
      try {
        const gradingSender = channel.startsWith("agent:") || channel.startsWith("agentLog:") || (channel.startsWith("schemeRepair:") || channel.startsWith("questionRepair:")) || channel === "analysis:removeUnit" || channel === "analysis:retryStructure" || channel === "analysis:state" || channel.startsWith("grading:") || channel === "analysis:submitBitmap" &&
          !!request && typeof request === "object" && "requestId" in request;
        const nativeSender = channel.startsWith("provider:native-") || channel.startsWith("provider:acp-");
        const cacheSender = channel.startsWith("update:") || channel.startsWith("pdfCache:") || channel.startsWith("backup:");
        const coverSender = channel === "session:getCoverPreview" || channel === "session:saveCoverInk" || channel === "session:saveCoverThumb";
        const archiveSender = channel === "session:exportPreview" || channel === "session:export" || channel === "session:inspectArchive" || channel === "session:discardArchivePick" || channel === "session:importArchive" || channel === "subject:exportPreview" || channel === "subject:export" || channel === "subject:importArchive";
        const practiceSender = channel.startsWith("practice:") || channel === "subject:delete";
        if ((channel.startsWith("deepgram:") || gradingSender || channel.startsWith("plugins:") || nativeSender || cacheSender || coverSender || archiveSender || practiceSender) &&
            !peer?.isLive()) throw appError(E.INVALID, "Request denied.");
        const value = await fn(request, peer);
        if ((channel.startsWith("agentLog:") || channel.startsWith("schemeRepair:") || channel.startsWith("questionRepair:") || channel === "analysis:removeUnit" || channel.startsWith("plugins:") || nativeSender || cacheSender || coverSender || archiveSender || practiceSender) &&
            !peer?.isLive()) throw appError(E.INVALID, "Request denied.");
        return { ok: true, value };
      } catch (error) {
        const appErrorValue = toAppError(channel, error);
        // The log footer is an automatic bounded poll. A stale visit or a transient
        // log read error is already logged and shown inline by the panel; toasting it
        // on every poll (especially during departure) defeats the quiet log UI.
        if (!["plugins:ankiSubmit", "plugins:ankiStatus", "plugins:ankiConsume", "plugins:ankiAck"].includes(channel) && channel !== "agentLog:read" && channel !== "practice:lookup" && !channel.startsWith("update:") && !channel.startsWith("pdfCache:") && channel !== "session:setPdf" && channel !== "session:getCoverPreview" && channel !== "session:saveCoverInk" && channel !== "session:saveCoverThumb" && channel !== "session:exportPreview" && channel !== "session:export" && channel !== "session:inspectArchive" && channel !== "session:discardArchivePick" && channel !== "session:importArchive" && channel !== "subject:exportPreview" && channel !== "subject:export" && channel !== "subject:importArchive") notify(`Could not complete ${channel}`, appErrorValue.message, appErrorValue.retryable ? "warning" : "error", { code: appErrorValue.code });
        return { ok: false, error: appErrorValue };
      }
    });
  };

  const studyBusy = () => !!(captureLease || formatLease || practiceVoice.busy || practiceGrades.size ||
    practiceFormats.size || analysis.activeSessionKeys().size);
  const update = host.update;
  handle("update:status", async () => update?.["update:status"]() ?? UNSUPPORTED_UPDATE);
  handle("update:check", async req => update?.["update:check"](req) ?? UNSUPPORTED_UPDATE);
  handle("update:cancel", async () => update?.["update:cancel"]() ?? UNSUPPORTED_UPDATE);
  handle("update:download", async () => {
    if (!update) return UNSUPPORTED_UPDATE;
    return studyBusy() ? update["update:status"]() : update["update:download"]();
  });
  handle("update:install", async (_req, peer) => {
    if (!update || !peer?.isFocused() || studyBusy()) {
      return { outcome: "canceled", status: await update?.["update:status"]() ?? UNSUPPORTED_UPDATE };
    }
    return update["update:install"]();
  });
  handle("update:openReleaseNotes", async () => { if (update && !studyBusy()) await update["update:openReleaseNotes"](); });
  handle("update:openExternalDownload", async () => { if (update && !studyBusy()) await update["update:openExternalDownload"](); });

  function backup() {
    if (!host.backup) throw appError(E.INVALID, "Backup folder is not supported on this platform.");
    return host.backup;
  }
  handle("backup:status", async () => host.backup?.["backup:status"]() ?? UNSUPPORTED_BACKUP);
  handle("backup:chooseFolder", () => backup()["backup:chooseFolder"]());
  handle("backup:discardPick", req => backup()["backup:discardPick"](req));
  handle("backup:linkFolder", req => backup()["backup:linkFolder"](req));
  handle("backup:syncNow", () => backup()["backup:syncNow"]());
  handle("backup:restore", req => backup()["backup:restore"](req));
  handle("backup:disconnect", () => backup()["backup:disconnect"]());

  const plugins = services.plugins ?? new PluginStore(paths, host.appVersion);
  const pluginAgents = new PluginAgentCaller(plugins, settings, subjects, { ...roleChatDeps, fetch: host.fetcher });
  function checkAnki(peer: ClientPeer | null) {
    if (!peer?.isLive() || !plugins.isAgentAccessAllowed(anki.id)) throw appError(E.INVALID, "Anki is unavailable.");
  }
  handle("plugins:ankiCapture", async (address, peer) => {
    checkAnki(peer);
    if ("practiceId" in address) {
      const card = await getPractice().detail(address.practiceId);
      if (!card || card.revision !== address.revision || card.assessmentRevision !== address.assessmentRevision ||
          card.digest !== address.digest) throw appError(E.INVALID, "Practice changed. Reopen the question and try again.");
      const source = await practiceAnkiSource(card);
      checkAnki(peer);
      return source;
    }
    throw appError(E.INVALID, "Invalid Practice card.");
  });

  const captures = new AnkiQueue(paths);
  const accessChanged = plugins.onAgentAccessChange;
  plugins.onAgentAccessChange = () => {
    accessChanged?.();
    if (!plugins.isAgentAccessAllowed(anki.id)) analysis.interruptCapture();
  };
  handle("plugins:ankiSubmit", async (input, peer) => {
    checkAnki(peer);
    return analysis.admitAnki(input, peer!.id, pins => captures.enqueue(pins, () => checkAnki(peer)));
  });
  handle("plugins:ankiStatus", async (action, peer) => {
    checkAnki(peer);
    const status = await captures.status(action);
    if (!status.pending) analysis.releaseCapture();
    return status;
  });
  handle("plugins:ankiAck", async ({ id, outcome }, peer) => {
    checkAnki(peer);
    return captures.finish(assertId(id), outcome);
  });
  handle("plugins:ankiConsume", async (id, peer) => {
    checkAnki(peer);
    if (host.activeAnalysisPeer()?.id !== peer!.id) throw appError(E.INVALID, "Anki is unavailable.");
    const item = await captures.get(assertId(id));
    if (!item) return "gone";
    const { runId, unitId } = item;
    const result = await analysis.consumeAnki(item, () => checkAnki(peer), (snapshot, answer) => {
      const { unit } = snapshot;
      const matches = answer?.answered && answer.runId === runId && answer.unitId === unitId &&
        (unit.choice ? answer.inputBasis === "choice" && answer.choiceRevision === choiceAnswerRevision(unit) &&
          isChoice(answer.finalText) && availableChoices(unit.choice).includes(answer.finalText) : answer.inputBasis !== "choice");
      if (item.expectedGrade && !matches) throw appError(E.INVALID, "This grade changed.");
      const source = ankiSource(snapshot, matches ? answer.finalText : "");
      if (matches && answer.inputBasis === "handwriting") {
        let bytes;
        try { bytes = decodeHandwritingImage(answer.handwritingImage); }
        catch { throw appError(E.INVALID, "Could not verify the saved drawing."); }
        source.images.push({ side: "back", student: true, bytes: new Uint8Array(bytes), mimeType: "image/png" });
      }
      return source;
    });
    const pending = await captures.get(id);
    checkAnki(peer);
    return pending ? result : "gone";
  });
  handle("plugins:ankiExport", async (bytes, peer) => {
    checkAnki(peer);
    if (!(bytes instanceof Uint8Array) || bytes.length > 64 * 1024 * 1024 || bytes[0] !== 80 || bytes[1] !== 75)
      throw appError(E.INVALID, "Invalid or oversized Anki package.");
    if (host.saveAnkiPackage) return host.saveAnkiPackage(bytes, peer!, () => checkAnki(peer));
    if (!host.beginLogShare || bytes.length > 16 * 1024 * 1024)
      throw appError(E.INVALID, "Share up to 16 MiB at a time. Use Export question under Source question or deselect figures in the note editor.");
    const sink = await host.beginLogShare("YapExam.apkg", peer!);
    let shared = false;
    try {
      await sink.write(bytes);
      await sink.publish();
      checkAnki(peer);
      if (!peer!.isFocused()) return "canceled";
      const result = await sink.finish();
      shared = result === "shared";
      return result;
    } finally {
      if (!shared) await sink.abort().catch(() => {});
    }
  });
  handle("plugins:runAgent", request => pluginAgents.run(request));
  handle("plugins:cancelAgent", async request => pluginAgents.cancel(request));
  handle("plugins:state", () => plugins.state());
  handle("plugins:rescan", () => plugins.state(true));
  handle("plugins:setConfig", request => plugins.setConfig(request));
  handle("plugins:recordBootCrash", ({ id }) => plugins.recordBootCrash(id));
  handle("plugins:readData", ({ id }) => plugins.readData(id));
  handle("plugins:writeData", ({ id, data }) => plugins.writeData(id, data));
  handle("plugins:uninstall", ({ id, deleteData }) => plugins.uninstall(id, deleteData));
  handle("plugins:openFolder", async () => {
    await plugins.prepareFolder();
    return { opened: await host.openPluginsFolder?.() ?? false };
  });
  handle("plugins:importZip", async (_, peer) => {
    const pick = await host.pickPluginZipFile?.(peer!);
    if (!pick) return { status: "canceled", snapshot: await plugins.state() };
    try {
      if (!peer?.isLive()) throw appError(E.INVALID, "Request denied.");
      return await plugins.install(pick.path);
    } finally { await pick.release?.(); }
  });

  handle("agentLog:export", async (request, peer) => {
    if (!peer) throw appError(E.INVALID, "Request denied.");
    const checkFrame = () => {
      if (!peer.isLive()) throw appError(E.INVALID, "Request denied.");
    };
    if (host.beginLogShare) return analysis.shareAgentLog(request, peer.id, () => host.beginLogShare!("agent-log.json", peer), checkFrame, () => peer.isFocused());
    if (!host.pickJsonFile) throw appError(E.INVALID, "Export unavailable.");
    return analysis.exportAgentLog(request, peer.id, () => host.pickJsonFile!("agent-log.json", peer), checkFrame);
  });
  const gradingRequest = (request: import("@shared/voice.js").AnswerRun) => {
    if (!request || typeof request.runId !== "string" || !request.runId || request.runId.length > 128) throw new GradeFault(E.GRADE_STALE);
    return analysis.grading(assertId(request.subjectId, "subjectId"), assertId(request.sessionId, "sessionId"));
  };
  handle("grading:state", async request => gradingRequest(request).state(request.runId));
  handle("grading:start", async request => gradingRequest(request).start(request.runId));
  handle("grading:startUnit", async request => {
    if (!isUnitKey(request?.unitId) || (request.choiceOnly !== undefined && request.choiceOnly !== true) ||
        !Number.isSafeInteger(request.expectedAnswerRevision) || request.expectedAnswerRevision < 1) throw new GradeFault(E.GRADE_STALE);
    return gradingRequest(request).startUnit(request.runId, request.unitId, request.expectedAnswerRevision, request.choiceOnly);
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
    const savedSubjects = await subjects.list();
    if (acp) settings.restoreLegacyAntigravity(savedSubjects);
    const providerList = allProviders();
    return {
      appVersion: host.appVersion,
      durableVersion: durable.version,
      safeStorage: await host.credentials.describe(),
      // Subjects and sessions are local filesystem objects. They remain
      // available while providers are configured in Settings.
      workspace: {
        readOnly: false,
        reason: null,
      },
      providers: providerList,
      subjects: savedSubjects,
      schemas: await listSchemas(paths, resourcesDir),
      roleRouting: settings.roleRouting,
      sessionArchiveSupported: Boolean(host.sessionArchive),
    } satisfies Bootstrap;
  });

  handle("settings:getPluginRoleRouting", async () => settings.pluginRoleRouting);
  handle("settings:updatePluginRoleRouting", ({ routing }) => settings.updatePluginRoleRouting(routing));
  handle("settings:updateRoleRouting", async ({ routing }) => settings.update(routing));
  handle("settings:pageTimeout", async () => settings.pageTimeoutSeconds);
  handle("settings:updatePageTimeout", async request => settings.updatePageTimeout(request?.seconds));
  handle("settings:analysisPreferences", async () => settings.analysisPreferences);
  handle("settings:updateAnalysisPreferences", async request => settings.updateAnalysisPreferences(request));

  handle("renderer:log", async (entry, peer) => {
    // An analysis render failure settles that page immediately, so it becomes a visible,
    // re-runnable page error rather than a silent wait for the broker's timer. It is bound to
    // the reporting renderer, like a bitmap reply.
    if (entry.kind === "page_render_failure" && entry.bitmap) {
      const [subjectId, sessionId, source] = entry.documentKey.split("/");
      const identity = entry.bitmap;
      if (subjectId && sessionId && source === "analysis" && typeof identity.pageKey === "string") {
        analysis.failPageRender(subjectId, sessionId, identity.pageKey, entry.message, peer?.id ?? null, identity);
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
  let acpLoginDetach: (() => void) | undefined;
  handle("provider:acp-set-added", async (added) => {
    if (!acp || typeof added !== "boolean") throw appError(E.INVALID, "Antigravity setup requires a supported build.");
    await settings.setAntigravityAdded(added);
    if (!added) {
      acpLoginDetach?.();
      acpLoginDetach = undefined;
      acp.reset();
    }
  });
  handle("provider:acp-status", async (request, peer) => {
    if (request != null || !acp || !peer?.isLive()) throw appError(E.INVALID, "Antigravity setup requires a supported build.");
    return acp.loginStatus();
  });
  handle("provider:acp-discover", async (request, peer) => {
    if (request != null || !acp || !peer?.isLive()) throw appError(E.INVALID, "Antigravity discovery requires a supported build.");
    const controller = new AbortController();
    const release = peer.onReset(() => controller.abort());
    try {
      return await acp.discover(controller.signal, async () => { await settings.setAntigravityAdded(true); });
    } finally { release(); }
  });
  handle("provider:acp-login", async (request, peer) => {
    if (request != null || !acp || !peer?.isLive()) throw appError(E.INVALID, "Antigravity sign-in requires a supported build.");
    acpLoginDetach?.();
    acpLoginDetach = peer.onReset(() => { void acp.cancelLogin(); });
    await acp.startLogin(
      url => host.openExternalUrl(url),
      async () => { await settings.setAntigravityAdded(true); },
    );
  });
  handle("provider:acp-open-login", async (request, peer) => {
    if (request != null || !acp || !peer?.isLive()) throw appError(E.INVALID, "Antigravity sign-in requires a supported build.");
    const url = acp.loginUrl();
    if (!url) throw appError(E.INVALID, "No Antigravity sign-in link is currently active.");
    await host.openExternalUrl(url);
  });
  handle("provider:acp-cancel-login", async (request, peer) => {
    if (request != null || !acp || !peer?.isLive()) throw appError(E.INVALID, "Antigravity sign-in requires a supported build.");
    acpLoginDetach?.();
    acpLoginDetach = undefined;
    await acp.cancelLogin();
  });
  handle("provider:piCatalog", async () => loadPiCatalog());
  const nativeOwner = (peer: ClientPeer | null) => {
    if (!peer?.isLive()) throw appError(E.INVALID, "Request denied.");
    return { identity: peer.ownerIdentity, live: () => peer.isLive() };
  };
  const nativeFactory = async (upstreamId: unknown) => {
    if (typeof upstreamId !== "string" || upstreamId.length > 100) throw appError(E.INVALID, "Unknown native provider.");
    const row = (await native.inventory()).find(item => item.id === upstreamId);
    if (!row) throw appError(E.INVALID, "Unknown native provider.");
    return row;
  };
  handle("provider:native-inventory", async () => native.inventory());
  handle("provider:native-status", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    const connection = native.list().find(item => item.upstreamId === row.id);
    const owner = nativeOwner(peer);
    const prompt = nativeInteractions.prompt(row.id, owner);
    return { providerId: connection?.id ?? null, state: nativeInteractions.active(row.id, owner) ? "connecting" : connection?.connectionState ?? "disconnected", authType: connection?.authType ?? null, prompt };
  });
  // Android OpenAI dismissal must wait for a cancelled reconnect to release
  // the attempt before the parent reads the previous credential's catalog.
  let automaticLogin: Promise<unknown> | undefined;
  handle("provider:native-connect", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    if (!row.oauthAvailable) throw appError(E.INVALID, "This native sign-in mode is unavailable.");
    const owner = nativeOwner(peer);
    const automatic = host.automaticOpenAiOAuth && row.id === "openai";
    const interaction = nativeInteractions.begin(row.id, owner, automatic ? url => host.openExternalUrl(url) : undefined);
    const cancel = () => { nativeInteractions.finish(row.id, interaction); };
    const detach = peer!.onReset(cancel);
    const login = native.connect(row.id, interaction).catch((error: unknown) => {
      if (automatic && interaction.signal?.reason === "timeout") {
        notify("Native provider", "OpenAI sign-in timed out. Please try again.");
      } else if (!interaction.signal?.aborted) {
        log.warn("provider.native", "Native connection failed", { upstreamId: row.id });
        notify("Native provider", error instanceof PiNativeFault ? error.message : "Connection could not be completed. Check Providers and try again.");
      }
    }).finally(() => {
      detach();
      nativeInteractions.finish(row.id, interaction);
      if (automaticLogin === login) automaticLogin = undefined;
    });
    if (automatic) automaticLogin = login;
  });
  handle("provider:native-save-key", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    const owner = nativeOwner(peer);
    if (!row.apiKeyAvailable || !owner.live()) throw appError(E.INVALID, "Native key setup is unavailable or invalid.");
    const key = normalizeNativeKey(request?.key);
    await native.saveKey(row.id, key);
  });
  handle("provider:native-cancel", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    nativeInteractions.cancel(row.id, nativeOwner(peer)); native.cancel(row.id);
    if (row.id === "openai" && automaticLogin) await automaticLogin;
  });
  handle("provider:native-disconnect", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    nativeInteractions.cancel(row.id, nativeOwner(peer)); native.cancel(row.id);
    const connection = native.list().find(item => item.upstreamId === row.id);
    if (connection) await native.disconnect(connection.id);
  });
  handle("provider:native-respond", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    nativeInteractions.respond(row.id, request.interactionId, nativeOwner(peer), request.value);
  });
  handle("provider:native-copy", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    await host.copyText(nativeInteractions.deviceCode(row.id, request.interactionId, nativeOwner(peer)));
  });
  handle("provider:native-open", async (request, peer) => {
    const row = await nativeFactory(request?.upstreamId);
    await host.openExternalUrl(nativeInteractions.browserUrl(row.id, request.interactionId, nativeOwner(peer)));
  });

  handle("provider:save", async (input: ProviderInput) => {
    const validation = validateProviderInput(input);
    if (validation) throw validation;
    if (input.id !== null && !providers.get(input.id)) throw appError(E.INVALID, "Only existing API-compatible providers can be edited here.");
    const providerId = input.id ?? newId();
    const saved = await providers.save(input, providerId);
    log.info("provider.save", "Provider saved", { providerId, label: saved.label, hasKey: saved.hasKey });
    // Auto-discover on save so the provider's retained model list and UI stay in sync.
    const discovery = await testProvider(providers, { kind: "saved", providerId: saved.id }, host.fetcher ?? fetch);
    if (discovery.ok) log.info("provider.save", "Post-save discovery succeeded", { providerId: saved.id, models: discovery.models.length });
    else if (discovery.error) log.warn("provider.save", "Post-save discovery failed", { providerId: saved.id, kind: discovery.error.kind });
    return (providers.get(saved.id) ?? saved) as unknown as typeof saved;
  });

  handle("provider:delete", async ({ providerId }) => {
    if (providerId === ANTIGRAVITY_PROVIDER_ID) throw appError(E.INVALID, "Use Remove provider in Antigravity settings.");
    if (native.get(providerId)) throw appError(E.INVALID, "Use Disconnect for native providers.");
    await providers.delete(providerId);
    log.info("provider.delete", "Provider deleted", { providerId });
  });

  handle("provider:test", async (probe: ProviderProbe) => {
    if (probe.kind === "saved" && probe.providerId === ANTIGRAVITY_PROVIDER_ID) throw appError(E.INVALID, "Use Antigravity discovery in Providers.");
    if (probe.kind === "saved" && native.get(probe.providerId)) throw appError(E.INVALID, "Use native provider settings.");
    const result = await testProvider(providers, probe, host.fetcher ?? fetch);
    if (result.ok) log.info("provider.test", "Discovery succeeded", { models: result.models.length, latencyMs: result.latencyMs });
    else {
      log.warn("provider.test", "Discovery failed", { kind: result.error?.kind, status: result.status });
      notify("Provider discovery failed", result.error?.message ?? "Could not discover models", result.error?.kind === "rate_limited" || result.error?.kind === "server" ? "warning" : "error");
    }
    return result;
  });

  handle("provider:models", async ({ providerId }) => providerId === ANTIGRAVITY_PROVIDER_ID ? acpFor(providerId)?.models ?? [] : native.get(providerId)?.models ?? providers.modelsPath(providerId));

  handle("subject:list", async () => subjects.list());

  const validateSubjectSettings = (value: SubjectSettings): SubjectSettings => {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        Object.keys(value).some(key => !["schemaId", "customModels", "roleOverrides", "pluginRoleOverrides"].includes(key)) ||
        (value.schemaId !== null && (typeof value.schemaId !== "string" || !SCHEMA_ID.test(value.schemaId))) ||
        value.pluginRoleOverrides !== undefined && (!value.pluginRoleOverrides || typeof value.pluginRoleOverrides !== "object" || Array.isArray(value.pluginRoleOverrides)) ||
        !Array.isArray(value.customModels) || !value.roleOverrides || typeof value.roleOverrides !== "object" || Array.isArray(value.roleOverrides)) {
      throw appError(E.INVALID, "Subject settings are not valid. Select a schema or leave it unset.");
    }
    return value;
  };
  // Serialize schema deletion with assignment, including requests from stale views.
  let schemaMutation: Promise<unknown> = Promise.resolve();
  const mutateSchema = <T>(work: () => Promise<T>): Promise<T> => {
    const next = schemaMutation.then(work);
    schemaMutation = next.catch(() => undefined);
    return next;
  };
  const validateSchemaAssignment = async (id: string | null) => {
    if (id !== null) {
      try { await readSchemaSource(paths, resourcesDir, id); }
      catch { throw appError(E.INVALID, "That schema is no longer available. Select another schema."); }
    }
  };
  handle("subject:create", async ({ name, settings }) => {
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    return mutateSchema(async () => {
      const validated = validateSubjectSettings(settings);
      await validateSchemaAssignment(validated.schemaId);
      return subjects.create(name, validated);
    });
  });

  handle("subject:updateSettings", async ({ subjectId, settings }) => {
    return mutateSchema(async () => {
      const id = assertId(subjectId, "subjectId");
      if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
        throw appError(E.INVALID, "Invalid subject settings patch.");
      }
      // Read inside the mutation queue so independent controls can save concurrently.
      const previous = await subjects.get(id);
      if (!previous) throw appError(E.NOT_FOUND, "Subject no longer exists.");
      const validated = validateSubjectSettings({ ...previous.settings, ...settings });
      if (validated.schemaId !== previous.settings.schemaId) await validateSchemaAssignment(validated.schemaId);
      return subjects.update(id, { settings: validated });
    });
  });

  handle("subject:rename", async ({ subjectId, name }) => {
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    const updated = await subjects.update(subjectId, { name: name.trim() });
    if (practice) await practice.renameSubject(updated);
    return updated;
  });

  // Admit the deletion journal before awaiting session teardown.
  handle("subject:delete", async ({ subjectId, choice, expectedCount }) => {
    assertId(subjectId, "subjectId");
    const store = getPractice();
    const subject = await subjects.get(subjectId);
    if (!subject) throw appError(E.NOT_FOUND, "Subject no longer exists.");
    const count = await store.subjectCount(subjectId);
    if (count && (choice !== "keep" && choice !== "delete" || expectedCount !== count))
      throw appError(E.INVALID, "Saved questions changed. Review the deletion choices again.");
    if (choice !== undefined && choice !== "keep" && choice !== "delete") throw appError(E.INVALID, "Invalid deletion choice.");
    await store.beginSubjectDeletion(subjectId, choice ?? "keep", expectedCount ?? count);
    try {
      for (const card of (await store.list()).filter(row => row.practiceSubjectKey === subjectId)) {
        practiceGrades.get(card.id)?.abort();
        practiceFormats.get(card.id)?.abort();
        practiceVoice.cancel(card.id);
      }
      const subjectSessions = await sessions.list(subjectId);
      await analysis.withSubjectDeletion(subjectId, subjectSessions.map(row => row.id), async () => {
        await captures.cancel(subjectId);
        await pdfCache.mutate({ subjectId }, () => sessions.covers.mutate(() => subjects.remove(subjectId)));
      });
      await store.finishSubjectDeletion(subjectId);
      log.info("subject.delete", "Subject deleted", { subjectId });
    } catch (error) {
      // A completed unlink must be reconciled even when later work fails.
      await store.cancelSubjectDeletion(subjectId);
      throw error;
    }
  });

  handle("practice:list", async () => getPractice().list());
  handle("practice:detail", async ({ id, displayOnly }) => getPractice().detail(id, displayOnly === true ? "display" : "full"));
  handle("practice:lookup", async (request, peer) => {
    if (!peer) throw appError(E.INVALID, "Request denied.");
    // Bookmark state is a quiet, local check; unsettled source evidence isn't an error toast.
    return analysis.withPracticeLocator(request, peer.id, identity => getPractice().lookup(identity)).catch(() => null);
  });
  handle("practice:subjectCount", async ({ subjectId }) => getPractice().subjectCount(assertId(subjectId, "subjectId")));
  handle("practice:save", async (request, peer) => {
    if (!peer) throw appError(E.INVALID, "Request denied.");
    if (request?.expected && (practiceGrades.has(request.expected.id) || practiceFormats.has(request.expected.id) || practiceVoice.isCard(request.expected.id))) throw appError(E.GRADE_BUSY, "Cancel the current grade first.");
    const store = getPractice();
    return analysis.withPracticeSnapshot(request, peer.id, snapshot => store.save(snapshot, request));
  });
  handle("practice:saveBatch", async (request, peer) => {
    if (!peer) throw appError(E.INVALID, "Request denied.");
    const subjectId = assertId(request?.subjectId, "subjectId");
    const sessionId = assertId(request?.sessionId, "sessionId");
    const runId = request?.runId;
    if (typeof runId !== "string" || !runId || runId.length > 128) throw appError(E.INVALID, "Invalid practice batch request.");
    if (!Array.isArray(request?.unitIds) || !request.unitIds.length || request.unitIds.length > 1000) throw appError(E.INVALID, "Invalid practice batch request.");
    const unitIds: string[] = [];
    const seen = new Set<string>();
    for (const unitId of request.unitIds) {
      if (!isUnitKey(unitId)) throw appError(E.INVALID, "Invalid practice batch request.");
      if (!seen.has(unitId)) { seen.add(unitId); unitIds.push(unitId); }
    }
    const store = getPractice();
    const sharedPixels: { paper?: string; pixels: Map<string, import("./analysis/bitmap-broker.js").PageBitmap> } = { pixels: new Map() };
    let saved = 0, existing = 0, failed = 0;
    try {
      for (let i = 0; i < unitIds.length; i++) {
        if (!peer.isLive() || !analysis.hasForegroundVisit(subjectId, sessionId, peer.id)) {
          failed += unitIds.length - i;
          break;
        }
        const unitId = unitIds[i]!;
        const single = { subjectId, sessionId, runId, unitId };
        try {
          const result = await analysis.withPracticeSnapshot(single, peer.id, snapshot => store.save(snapshot, single), sharedPixels);
          if (result.kind === "saved") saved++;
          else existing++;
        } catch {
          failed++;
        }
      }
    } finally {
      sharedPixels.pixels.clear();
    }
    return { saved, existing, failed };
  });
  handle("practice:remove", async ({ id, revision }) => {
    if (practiceGrades.has(id) || practiceFormats.has(id) || practiceVoice.isCard(id)) throw appError(E.GRADE_BUSY, "Finish the current practice operation first.");
    await getPractice().remove(id, revision);
  });
  handle("practice:review", async request => {
    if (practiceGrades.has(request?.id) || practiceFormats.has(request?.id) || practiceVoice.isCard(request?.id)) throw appError(E.GRADE_BUSY, "Finish the current practice operation first.");
    return getPractice().review(request);
  });
  handle("practice:draft", async ({ id, revision, text }) => getPractice().draft(id, revision, text));
  handle("practice:source", async ({ id }) => {
    const card = await getPractice().get(id);
    if (!card?.liveSubjectId || !(await subjects.get(card.liveSubjectId))) return null;
    const source = (await sessions.list(card.liveSubjectId)).find(row => row.id === card.source.sessionId && row.questionPdf?.sha256 === card.source.questionSha256);
    return source ? { subjectId: card.liveSubjectId, sessionId: source.id } : null;
  });
  handle("practice:cancelGrade", async ({ id }) => { practiceGrades.get(id)?.abort(); practiceFormats.get(id)?.abort(); practiceVoice.cancel(id); });
  const practicePeer = (peer: ClientPeer | null) => {
    if (!peer) throw new VoiceFault(E.ANSWER_STALE);
    const owner = {
      identity: peer.ownerIdentity,
      live: () => peer.isLive(),
      departure: (cancel: () => void) => peer.onReset(cancel, { includeBlur: true }),
      send: (() => {}) as VoicePeer["send"],
      push: (...event: ["practice:voiceTranscript", import("@shared/practice.js").PracticeVoiceTranscript] | ["practice:voiceState", import("@shared/practice.js").PracticeVoiceState]) => {
        if (peer.isLive()) { try { peer.send(event[0], event[1]); } catch { /* frame departed */ } }
      },
    };
    clientPeers.set(owner, peer);
    return owner;
  };
  handle("practice:voiceStart", async (request, peer) => {
    if (!peer?.isFocused() || practiceGrades.size || practiceFormats.size) throw new VoiceFault(E.ANSWER_BUSY);
    return practiceVoice.start(request, practicePeer(peer));
  });
  handle("practice:voiceChunk", async (request, peer) => practiceVoice.chunk(request, practicePeer(peer)));
  handle("practice:voiceStop", async (request, peer) => practiceVoice.stop(request, practicePeer(peer)));
  const currentPracticePolicy = async (card: import("@shared/practice.js").PracticeCard) => {
    if (!card.liveSubjectId || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage) return null;
    const subject = await subjects.get(card.liveSubjectId);
    if (!subject || subject.settings.schemaId !== card.settings.schemaId) return null;
    const policy = await resolveVoicePolicy(subject.settings, id => grader.load(id).then(loaded => loaded.schema));
    const latestSubject = await subjects.get(card.liveSubjectId);
    return latestSubject?.settings.schemaId === card.settings.schemaId && policy.schema?.schemaId === card.settings.schemaId &&
      policy.schemaDigest === card.schemaDigest && policy.language === card.schemaLanguage ? policy : null;
  };
  handle("practice:normalize", async (request, peer) => {
    if (!request || typeof request.text !== "string" || !request.text.trim() || request.text.length > VOICE_CONFIG.maxText) throw new VoiceFault(E.ANSWER_REVIEW);
    if (practiceFormats.size || practiceGrades.size || practiceVoice.busy) throw new VoiceFault(E.ANSWER_BUSY);
    const store = getPractice();
    const card = await store.detail(request.id);
    if (!card || card.assessmentRevision !== request.revision || !card.liveSubjectId) throw new VoiceFault(E.ANSWER_STALE);
    const policy = await currentPracticePolicy(card);
    const target = policy?.language;
    if (!target) throw new VoiceFault(E.ANSWER_SCHEMA);
    if (practiceFormats.size || practiceGrades.size || practiceVoice.busy) throw new VoiceFault(E.ANSWER_BUSY);
    const owner = practicePeer(peer);
    const controller = new AbortController();
    const release = acquireFormat();
    practiceFormats.set(card.id, controller);
    const detach = owner.departure(() => controller.abort());
    const verify = async () => {
      const latest = await store.get(card.id);
      if (!owner.live() || controller.signal.aborted || !latest || latest.revision !== card.revision || latest.assessmentRevision !== card.assessmentRevision || latest.liveSubjectId !== card.liveSubjectId || latest.draft !== card.draft) throw new VoiceFault(E.ANSWER_STALE);
    };
    const verifyPolicy = async () => {
      await verify();
      if ((await currentPracticePolicy(card))?.digest !== policy.digest) throw new VoiceFault(E.ANSWER_SCHEMA);
      await verify();
    };
    try {
      await verifyPolicy();
      const normalized = (await formatter(card.liveSubjectId, request.text, target, controller.signal, (phase, meta) => {
        log.info("practice.format", "Practice formatter phase", { cardId: card.id, phase, providerId: meta.providerId, model: meta.model, ms: meta.ms, usage: meta.usage });
      }, verifyPolicy)).trim();
      await verifyPolicy();
      await verify();
      if (!normalized || normalized.length > VOICE_CONFIG.maxText) throw new VoiceFault(E.ANSWER_FORMAT);
      return await store.draft(card.id, card.revision, normalized);
    } finally { detach(); practiceFormats.delete(card.id); release(); }
  });
  handle("practice:grade", async (request, peer) => {
    const store = getPractice();
    if (!request || typeof request.id !== "string" || typeof request.attemptId !== "string" ||
      !/^[a-f0-9-]{32,36}$/i.test(request.attemptId) || !Number.isSafeInteger(request.revision) ||
      typeof request.answer !== "string" || !request.answer.trim() || Buffer.byteLength(request.answer) > 128 * 1024 ||
      (request.fsrsConfig !== undefined && !isValidFsrsPreferences(request.fsrsConfig)))
      throw appError(E.INVALID, "A valid answer and review revision are required.");
    const card = await store.detail(request.id);
    if (!card || card.assessmentRevision !== request.revision) throw new GradeFault(E.GRADE_STALE);
    if (await store.hasAttempt(request.id, request.revision, request.attemptId)) {
      // The first grade returns PracticeCard, not PracticeDetail. A repeated
      // receipt must return the same projection without retransmitting images.
      const { images: _images, ...summary } = card;
      return summary;
    }
    const choice = card.unit.choice;
    if (choice) {
      if (practiceGrades.size || practiceFormats.size || practiceVoice.busy) throw new GradeFault(E.GRADE_BUSY);
      const options = availableChoices(choice);
      if (!choice.key || !isChoice(choice.key.id) || !options.includes(choice.key.id))
        throw new GradeFault(E.GRADE_REVIEW, undefined, "This multiple-choice question does not have a verified answer key.");
      if (!eligibleLocalChoice(card.unit))
        throw new GradeFault(E.GRADE_REVIEW, undefined, "This multiple-choice question requires review before grading.");
      const selected = request.answer.trim().toUpperCase();
      if (!isChoice(selected) || !options.includes(selected))
        throw new GradeFault(E.GRADE_REVIEW, undefined, "Choose one of the available answer options.");
      const correct = choice.key.id;
      const maximum = card.unit.marks?.status === "resolved" && card.unit.marks.maximum !== null && card.unit.marks.maximum > 0
        ? card.unit.marks.maximum
        : null;
      const award = maximum === null ? null : selected === correct ? maximum : 0;
      const gradingInputDigest = createHash("sha256").update(JSON.stringify([
        "practice-choice-v1", card.digest, choice, maximum, selected,
      ])).digest("hex");
      const localGrade: StoredGrade = {
        gradingInputDigest,
        route: { providerId: null, model: null, thinking: null },
        confidence: null,
        choiceResult: { selected, correct },
        effectiveMaximum: maximum,
        maximumSource: card.unit.marks?.source ?? "unknown",
        schemeMaxMarks: card.unit.marks?.schemeMaximum ?? null,
        finalMarks: award,
        awardedMarks: award,
        items: maximum === null || award === null ? [] : [{
          id: "choice",
          scope: null,
          availableMarks: maximum,
          awardedMarks: award,
          reason: selected === correct ? "Correct" : "Incorrect",
        }],
        committedAt: Date.now(),
      };
      await store.beginGrade(card.id, request.revision, request.attemptId);
      const saved = await store.grade({ ...request, answer: selected }, localGrade, "choice-v1");
      log.info("practice.grading", "Practice MCQ grade committed locally", { cardId: card.id, attemptId: request.attemptId });
      return saved;
    }
    if (card.gradingBlock || !card.liveSubjectId || !card.settings.schemaId || !card.schemaDigest || !card.schemaLanguage ||
        !practiceVisualEvidenceReady(card)) throw new GradeFault(E.GRADE_UNCONFIRMED);
    if (practiceGrades.size || practiceFormats.size || practiceVoice.busy) throw new GradeFault(E.GRADE_BUSY);
    const controller = new AbortController();
    const owner = practicePeer(peer);
    practiceGrades.set(card.id, controller);
    const detach = owner.departure(() => controller.abort());
    const verifyCard = async () => {
      const latest = await store.get(card.id);
      if (controller.signal.aborted || !owner.live() ||
        !latest || latest.assessmentRevision !== card.assessmentRevision || latest.revision !== card.revision || latest.liveSubjectId !== card.liveSubjectId || latest.gradingBlock || latest.draft !== card.draft || latest.digest !== card.digest ||
        JSON.stringify(latest.assets.map(a => a.checksum)) !== JSON.stringify(card.assets.map(a => a.checksum)))
        throw new GradeFault(E.GRADE_INTERRUPTED);
    };
    const verify = async () => {
      await verifyCard();
      const policy = await currentPracticePolicy(card);
      if (!policy?.schema) throw new GradeFault(E.GRADE_SCHEMA);
      await verifyCard();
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
      const visual = visualGradeRequired(card.unit, answer, loaded.schema);
      const diagrams = (visual ? card.images.filter(image => image.evidenceKind !== undefined) : []).map(image => {
        if (!image.figureId) throw new GradeFault(E.GRADE_IMAGE);
        return { pageKey: image.pageKey, figureId: image.figureId, bytes: image.bytes, mimeType: image.mimeType, box: image.box, evidenceKind: image.evidenceKind };
      });
      if (visual && !hasVisualGradeSources(card.unit, diagrams)) throw new GradeFault(E.GRADE_IMAGE);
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
      await store.beginGrade(card.id, request.revision, request.attemptId);
      log.info("practice.grading", "Practice grade admitted", { cardId: card.id, attemptId: request.attemptId });
      const grade = await plan.invoke(diagrams, controller.signal, (phase, metadata) => {
        log.info("practice.grading", "Practice grade phase", { cardId: card.id, phase, providerId: metadata.providerId, model: metadata.model, thinking: metadata.thinking, ms: metadata.ms, usage: metadata.usage });
      }, verifyPlan);
      await verifyPlan();
      await verifyCard();
      const saved = await store.grade(request, { ...grade, committedAt: Date.now() }, policy);
      log.info("practice.grading", "Practice grade committed", { cardId: card.id, attemptId: request.attemptId });
      return saved;
    } finally { detach(); if (practiceGrades.get(card.id) === controller) practiceGrades.delete(card.id); }
  });

  handle("session:list", async ({ subjectId }) => sessions.list(subjectId));
  handle("session:getCoverPreview", request => sessions.covers.get(request));
  handle("session:saveCoverInk", request => sessions.covers.saveInk(request));
  handle("session:saveCoverThumb", request => sessions.covers.saveThumb(request));

  handle("session:pickPdf", async ({ slot }, peer) => {
    if (!peer) throw appError(E.INTERNAL, "No window available for the file dialog");
    return sessions.pickPdf(slot as PdfSlot, () => host.pickPdfFile(slot as PdfSlot, peer));
  });

  handle("session:discardPdfPick", ({ selectionId }) => sessions.discardPdfPick(selectionId));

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

  handle("session:setDone", async ({ subjectId, sessionId, done }) => {
    const updated = await analysis.withLifecycle(subjectId, sessionId, () =>
      sessions.setDone(subjectId, sessionId, done),
    );
    log.info("session.set_done", "Session done status updated", { subjectId, sessionId, done });
    return updated;
  });

  handle("session:setStatusDot", async ({ subjectId, sessionId, statusDot }) => {
    const updated = await analysis.withLifecycle(subjectId, sessionId, () =>
      sessions.setStatusDot(subjectId, sessionId, statusDot),
    );
    log.info("session.set_status_dot", "Session status dot updated", { subjectId, sessionId, statusDot });
    return updated;
  });

  handle("session:delete", async ({ subjectId, sessionId }) => {
    // Contract §16b: close the Harness BEFORE the directory is removed, or the SQLite
    // handle makes the rm fail on a host that locks (the EBUSY class Phase 2 paid for).
    // A failed close refuses the delete rather than half-removing an analysed session.
    await analysis.withDeparture(subjectId, sessionId, async () => {
      await analysis.closeForDeletion(subjectId, sessionId);
      await captures.cancel(subjectId, sessionId);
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
  handle("pdfCache:clear", async request => {
    const result = await pdfCache.clear(request);
    if (request === undefined || request === null) await sessions.covers.clearThumbs();
    return result;
  });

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

  const sessionArchive = host.sessionArchive
    ? new SessionArchiveService({
        paths,
        resourcesDir,
        appVersion: host.appVersion,
        subjects,
        sessions,
        analysis,
        host: host.sessionArchive,
        mutateSchema,
      })
    : undefined;
  const requireSessionArchive = () => {
    if (!sessionArchive) throw appError(E.INVALID, "Session and subject export and import are not supported on this platform.");
    return sessionArchive;
  };
  handle("session:exportPreview", async request => requireSessionArchive().exportPreview(request));
  handle("session:export", async (request, peer) => {
    if (!peer) throw appError(E.INVALID, "Request denied.");
    return requireSessionArchive().exportSession(request, peer);
  });
  handle("session:inspectArchive", async (_request, peer) => {
    if (!peer) throw appError(E.INVALID, "Request denied.");
    return requireSessionArchive().inspectArchive(peer);
  });
  handle("session:discardArchivePick", async request => {
    await sessionArchive?.discardArchivePick(request?.importToken);
  });
  handle("session:importArchive", async request => requireSessionArchive().importArchive(request));
  handle("subject:exportPreview", async request => requireSessionArchive().exportSubjectPreview(request));
  handle("subject:export", async (request, peer) => {
    if (!peer) throw appError(E.INVALID, "Request denied.");
    return requireSessionArchive().exportSubject(request, peer);
  });
  handle("subject:importArchive", async request => requireSessionArchive().importSubjectArchive(request));

  handle("schema:list", async () => listSchemas(paths, resourcesDir));
  handle("schema:read", async ({ id }) => readSchema(paths, resourcesDir, id));
  handle("schema:write", async ({ id, text }) => mutateSchema(() => writeSchema(paths, resourcesDir, id, text).finally(() => analysis.interruptCapture())));
  handle("schema:delete", async ({ id }) => mutateSchema(() => deleteSchema(paths, resourcesDir, id).finally(() => analysis.interruptCapture())));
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
  analysis.setPairingMirror(async ({ subjectId, sessionId, status, note, paperType }) => {
    await sessions.setPairing(subjectId, sessionId, {
      status, note, paperType,
    });
  });

  registerAnalysisIpc(handle, {
    activeAnalysisPeer: () => host.activeAnalysisPeer(),
    broadcast: (channel, payload) => host.broadcast(channel, payload),
    paths,
    resourcesDir,
    prepareStructure: subjectId => preparePaperStructureCaller({
      ...roleChatDeps, provider: id => acpFor(id) ?? providers.get(id) ?? native.structureRoute(id),
    }, subjectId),
    pageTimeoutSeconds: () => settings.pageTimeoutSeconds,
    visionPagesPerCall: () => settings.visionPagesPerCall,
    visionConcurrency: () => settings.visionConcurrency,
    clerk: { notify: (title, message, severity) => notify(title, message, severity) },
    hasProvider: () => providers.count() > 0 || native.list().some(provider => provider.connectionState === "connected") || acpFor(ANTIGRAVITY_PROVIDER_ID)?.connectionState === "connected",
    dispatchNative, dispatchAcp: acp?.dispatch,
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
        if (resolved.model.providerId === ANTIGRAVITY_PROVIDER_ID) {
          try { return (await resolveVisionTarget(subjectId, true)).modelId; } catch { return null; }
        }
        const nativeProvider = native.get(resolved.model.providerId);
        if (nativeProvider) return nativeProvider.connectionState === "connected" && nativeProvider.models.some(m => m.id === resolved.model!.modelId && m.inputModalities.includes("image")) ? resolved.model.modelId : null;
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
  let disposal: Promise<void> | undefined;
  return { sessionService: analysis, backupContext: {
    active: () => analysis.activeSessionKeys(),
    busy: studyBusy,
    hasPractice: async () => practice ? practice.hasCards() : null,
    close: async () => { await analysis.closeAll(true); await practice?.close(); },
  }, dispose: () => disposal ??= (async () => {
    for (const controller of [...practiceGrades.values(), ...practiceFormats.values()]) controller.abort();
    practiceVoice.cancel();
    nativeInteractions.dispose();
    native.dispose();
    acpLoginDetach?.();
    acpLoginDetach = undefined;
    acp?.reset();
    await sessionArchive?.dispose().catch(() => log.warn("session.archive", "Could not clean up session archive staging"));
    await practice?.close().catch(() => log.warn("practice.store", "Practice storage could not be closed"));
  })() };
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

export function toAppError(channel: IpcChannel, error: unknown): AppError {
  if (channel.startsWith("backup:")) {
    if (error && typeof error === "object" && "code" in error && error.code === "E_BACKUP" &&
        "message" in error && typeof error.message === "string" && error.message.trim()) {
      return appError(E.INVALID, error.message);
    }
    if (isAppError(error) && [E.INVALID, E.ANSWER_BUSY].some(code => error.code === code)) return error;
    return appError(E.INVALID, "Could not complete the backup operation. Check the backup status and folder.");
  }
  if (channel.startsWith("plugins:anki"))
    return isAppError(error) ? error : appError(E.INVALID, channel !== "plugins:ankiExport"
      ? "Could not capture this question. Check the question and marking scheme."
      : "Could not export the deck. Choose an .apkg file outside app storage.");
  if (channel.startsWith("plugins:")) {
    log.warn("plugins.ipc", "Plugin operation failed", { operation: channel, code: E.INVALID });
    return appError(E.INVALID, channel === "plugins:importZip"
      ? "Could not install plugin. Check the ZIP size, files and manifest compatibility."
      : "Could not complete the plugin operation. Check plugin files and storage.");
  }
  if (channel.startsWith("provider:native-")) {
    log.warn("provider.native", "Native provider request failed", { operation: channel });
    if (error instanceof PiNativeFault && error.kind === "storage") return appError(E.KEY_STORE_UNAVAILABLE, "Enable or unlock the OS keyring before connecting this native provider.", { retryable: true });
    return appError(E.PROVIDER_ERROR, error instanceof PiNativeFault ? error.message : "Native provider request could not be completed. Check the connection and OS key storage.", { retryable: true });
  }
  if (channel.startsWith("provider:acp-")) {
    log.warn("provider.acp", "Antigravity provider request failed", { operation: channel });
    return isAppError(error) ? error : appError(E.PROVIDER_ERROR, "Could not complete the Antigravity CLI request. Check that agy is installed and try again.", { retryable: true });
  }
  if (channel.startsWith("agent:")) {
    log.warn("agent.ipc", "Agent prompt request failed", { operation: channel, code: isAppError(error) ? error.code : E.INTERNAL });
    return isAppError(error) ? error : appError(E.INTERNAL, "Could not access the agent prompt. Check your local files.", { retryable: true });
  }
  if (channel.startsWith("questionRepair:")) {
    if (error instanceof NativeTransportFault) return appError(E.PROVIDER_ERROR,error.message,{retryable:error.kind === "network" || error.kind === "timeout"});
    log.warn("questionRepair.ipc","Manual question repair request failed",{operation:channel,code:isAppError(error) ? error.code : E.INTERNAL});
    return isAppError(error) ? error : appError(E.INTERNAL,"Could not complete the question repair.",{retryable:true});
  }
  if (channel.startsWith("schemeRepair:")) {
    if (error instanceof NativeTransportFault) return appError(E.PROVIDER_ERROR, error.message, { retryable: error.kind === "network" || error.kind === "timeout" });
    log.warn("schemeRepair.ipc", "Manual scheme repair request failed", { operation: channel, code: isAppError(error) ? error.code : E.INTERNAL });
    return isAppError(error) ? error : appError(E.INTERNAL, "Could not complete the marking scheme repair. The previous scheme is unchanged.", { retryable: true });
  }
  if (channel === "session:exportPreview" || channel === "session:export" || channel === "session:inspectArchive" || channel === "session:discardArchivePick" || channel === "session:importArchive" || channel === "subject:exportPreview" || channel === "subject:export" || channel === "subject:importArchive") {
    log.warn("session.archive.ipc", "Archive request failed", { operation: channel, code: isAppError(error) ? error.code : E.INVALID });
    if (isAppError(error)) return error;
    const rawCode = (error as { code?: unknown } | null)?.code;
    if (rawCode === E.ANSWER_BUSY) return appError(E.ANSWER_BUSY, channel.startsWith("subject:") ? "Finish active paper operations in this subject before exporting." : "Finish the current paper operation before exporting this session.");
    if (rawCode === E.NOT_FOUND) return appError(E.NOT_FOUND, "The selected subject or session is no longer available.");
    return appError(
      E.INVALID,
      channel === "session:export" || channel === "session:exportPreview"
        ? "Could not export this session. Check storage and try again."
        : channel === "subject:export" || channel === "subject:exportPreview"
          ? "Could not export this subject. Check storage and try again."
          : "Could not read or import this archive. Choose a valid .yapexam file.",
    );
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
    return isAppError(error) ? error : error instanceof VoiceFault && !schemaChanged ? appError(error.code, error.message, { retryable: true }) : appError(code, error instanceof GradeFault ? error.nativeFault?.message ?? message : message, { retryable: true });
  }
  if (channel.startsWith("grading:")) {
    const code = error instanceof GradeFault ? error.code : E.GRADE_RESPONSE;
    log.warn("grading.ipc", "Grading request rejected", { code, operation: channel });
    return appError(code, (error instanceof GradeFault ? error.nativeFault?.message : undefined) ?? "Grading did not complete. Check the current paper and configuration.", { retryable: true });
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
