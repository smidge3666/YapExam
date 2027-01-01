import { contextBridge, ipcRenderer } from "electron";
import type { HarnessApi, IpcRequest } from "@shared/ipc.js";
import { INVOKABLE_CHANNELS } from "@shared/ipc.js";
import type { AppNotification } from "@shared/types.js";

const allowed = new Set<string>(INVOKABLE_CHANNELS);

/**
 * The only renderer bridge. `ipcRenderer` itself never crosses the boundary.
 *
 * The generic signature is compiled from the shared IPC contract; runtime still
 * checks the channel because a compromised renderer can call this function with
 * arbitrary JavaScript, not TypeScript.
 */
const api: HarnessApi = {
  ...Object.fromEntries(
    INVOKABLE_CHANNELS.map((channel) => [
      channel,
      (request: unknown) => {
        if (!allowed.has(channel)) return Promise.resolve({ ok: false, error: { code: "E_INVALID", message: "Channel denied", detail: null, retryable: false } });
        return ipcRenderer.invoke(channel, request);
      },
    ]),
  ),
  onDraftFlush(listener: (request: IpcRequest<"window:prepareClose">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, request: IpcRequest<"window:prepareClose">) => listener(request);
    ipcRenderer.on("window:prepareClose", handler);
    return () => { ipcRenderer.removeListener("window:prepareClose", handler); };
  },
  onCloseCancelled(listener: () => void) {
    const handler = () => listener();
    ipcRenderer.on("window:closeCancelled", handler);
    return () => { ipcRenderer.removeListener("window:closeCancelled", handler); };
  },
  onNotification(listener: (notification: AppNotification) => void) {
    const handler = (_event: Electron.IpcRendererEvent, notification: AppNotification) => listener(notification);
    ipcRenderer.on("notify:push", handler);
    return () => { ipcRenderer.removeListener("notify:push", handler); };
  },
  onAnalysisRequestPage(listener: (request: IpcRequest<"analysis:requestPage">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, request: IpcRequest<"analysis:requestPage">) => listener(request);
    ipcRenderer.on("analysis:requestPage", handler);
    return () => { ipcRenderer.removeListener("analysis:requestPage", handler); };
  },
  /**
   * Run progress (contract §9, Gate 3c).
   *
   * Same shape as every other listener: one named handler, one unsubscribe. The renderer, not
   * this file, decides whether a given `seq` is fresh — the preload must not hold run state,
   * because it is shared by every component and would outlive any of them.
   */
  onAnalysisProgress(listener: (progress: IpcRequest<"analysis:progress">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, progress: IpcRequest<"analysis:progress">) => listener(progress);
    ipcRenderer.on("analysis:progress", handler);
    return () => { ipcRenderer.removeListener("analysis:progress", handler); };
  },
  onPracticeTranscript(listener: (event: IpcRequest<"practice:voiceTranscript">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcRequest<"practice:voiceTranscript">) => listener(payload);
    ipcRenderer.on("practice:voiceTranscript", handler);
    return () => { ipcRenderer.removeListener("practice:voiceTranscript", handler); };
  },
  onUpdateState(listener: (status: IpcRequest<"update:stateChanged">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, status: IpcRequest<"update:stateChanged">) => listener(status);
    ipcRenderer.on("update:stateChanged", handler);
    return () => { ipcRenderer.removeListener("update:stateChanged", handler); };
  },
  onBackupStatus(listener: (status: IpcRequest<"backup:statusChanged">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, status: IpcRequest<"backup:statusChanged">) => listener(status);
    ipcRenderer.on("backup:statusChanged", handler);
    return () => { ipcRenderer.removeListener("backup:statusChanged", handler); };
  },
  onPracticeState(listener: (event: IpcRequest<"practice:voiceState">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcRequest<"practice:voiceState">) => listener(payload);
    ipcRenderer.on("practice:voiceState", handler);
    return () => { ipcRenderer.removeListener("practice:voiceState", handler); };
  },
  onVoiceSessionState(listener: (event: IpcRequest<"voice:sessionState">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcRequest<"voice:sessionState">) => listener(payload);
    ipcRenderer.on("voice:sessionState", handler);
    return () => { ipcRenderer.removeListener("voice:sessionState", handler); };
  },
  onVoiceUtteranceTranscript(listener: (event: IpcRequest<"voice:utteranceTranscript">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcRequest<"voice:utteranceTranscript">) => listener(payload);
    ipcRenderer.on("voice:utteranceTranscript", handler);
    return () => { ipcRenderer.removeListener("voice:utteranceTranscript", handler); };
  },
  onVoicePipeline(listener: (event: IpcRequest<"voice:pipeline">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcRequest<"voice:pipeline">) => listener(payload);
    ipcRenderer.on("voice:pipeline", handler);
    return () => { ipcRenderer.removeListener("voice:pipeline", handler); };
  },
  onVoiceTranscript(listener: (event: IpcRequest<"voice:transcript">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcRequest<"voice:transcript">) => listener(payload);
    ipcRenderer.on("voice:transcript", handler);
    return () => { ipcRenderer.removeListener("voice:transcript", handler); };
  },
  onVoiceState(listener: (event: IpcRequest<"voice:state">) => void) {
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcRequest<"voice:state">) => listener(payload);
    ipcRenderer.on("voice:state", handler);
    return () => { ipcRenderer.removeListener("voice:state", handler); };
  },
} as unknown as HarnessApi;

contextBridge.exposeInMainWorld("harness", api);
