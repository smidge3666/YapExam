import type { CredentialStorageAdapter, LogShareSink, PickedPdfFile } from "../../app/main/router-host.js";
import type { PdfSlot } from "../../shared/types.js";

export type { MobileFsBackend } from "./fs-backend.js";

export interface NativeLoopbackRequest {
  method: string;
  /** Request target including the query string. */
  url: string;
}
export interface NativeLoopbackResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: string;
}
export interface NativeLoopbackServer {
  readonly port: number;
  close(): Promise<void>;
  closeAllConnections(): Promise<void>;
}
export interface NativeSpeechEvents {
  open(status: number): void;
  message(data: string | ArrayBuffer): void;
  error(status?: number): void;
  /** Emitted only when the native connection has actually been released. */
  close(code: number): void;
}
export interface NativeSpeechConnection {
  /** Resolves when the frame is no longer queued for transmission. */
  send(data: string | ArrayBuffer): Promise<void>;
  close(): Promise<void>;
  /** Resolves only after confirmed release, including a pending handshake. */
  terminate(): Promise<void>;
}

/** JS-facing driver contract. Phase 3 owns the implementation translating these
 * streams and callbacks across the native bridge; no native packages are needed here. */
export interface YapExamNativePlugin {
  agy?: import("./antigravity.js").AndroidAgy;
  update?: import("../../app/main/app-update-service.js").NativeUpdate & {
    onProgress(listener: (event: import("@shared/update-ipc.js").UpdateProgress) => void): Promise<{ remove(): Promise<void> }>;
  };
  backup?: import("./backup-native.js").BackupNative;
  credentials: CredentialStorageAdapter;
  pickZipFile?(): Promise<{ path: string; release: () => Promise<void> } | null>;
  pickPdfFile(slot: PdfSlot): Promise<PickedPdfFile | null>;
  beginLogShare(defaultName: string): Promise<LogShareSink>;
  openExternalUrl(url: string): Promise<void>;
  copyText(text: string): Promise<void>;
  /** Return response headers immediately and stream the body on demand.
   * Honor request.signal (including after headers), request.redirect = "error",
   * and body cancellation. Never follow redirects or retry the request. */
  httpOpen(request: Request): Promise<Response>;
  /** The native driver must bind IPv4 loopback only, even for "localhost". */
  loopbackListen(
    options: { port: number; host: "127.0.0.1" | "localhost" },
    handler: (request: NativeLoopbackRequest) => Promise<NativeLoopbackResponse>,
  ): Promise<NativeLoopbackServer>;
  /** No automatic reconnect, redirects or replay. */
  speechOpen(url: string, headers: Record<string, string>, events: NativeSpeechEvents): NativeSpeechConnection;
}
