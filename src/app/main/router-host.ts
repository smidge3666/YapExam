import type { IpcContract, InvokableChannel } from "@shared/ipc.js";
import type { PdfSlot, Result, SafeStorageInfo } from "@shared/types.js";
import type { OpenSpeechSocket } from "./voice/deepgram-stream.js";
import type { SqlDatabase } from "./sql-database.js";

/** One renderer client; the host owns frame trust and departure detection. */
export interface ClientPeer {
  readonly id: number;
  readonly ownerIdentity: object;
  isLive(): boolean;
  isFocused(): boolean;
  send<C extends keyof IpcContract>(channel: C, payload: IpcContract[C]["request"]): void;
  /** Practice operations additionally cancel on window blur or close. */
  onReset(listener: () => void, options?: { includeBlur?: boolean }): () => void;
}

export interface CredentialStorageAdapter {
  describe(): Promise<SafeStorageInfo>;
  encrypt(plaintext: string): Promise<{ blob: Buffer }>;
  decrypt(blob: Buffer): Promise<{ plaintext: string; shouldReEncrypt: boolean }>;
}

/** Mobile staging paths are private UUIDs; a separately supplied filename is display only. */
export type PickedPdfFile = string | { readonly path: string; readonly fileName: string; readonly release?: () => Promise<void> };

/** Host-owned, private log snapshot. The renderer never chooses a path. */
export interface LogShareSink {
  write(chunk: string | Uint8Array): Promise<void>;
  publish(): Promise<void>;
  /** Open the chooser, without waiting for delivery or dismissal. */
  finish(): Promise<"shared" | "canceled">;
  abort(): Promise<void>;
}

export interface ShellHost {
  /** Provided by desktop and AGY-enabled Android builds. */
  readonly antigravity?: {
    reset(): void;
    summary(): import("@shared/types.js").AntigravityProviderSummary;
    loginStatus(): import("@shared/types.js").AntigravityLoginStatus;
    loginUrl(): string | null;
    discover(signal: AbortSignal, onConnected?: () => Promise<void>): Promise<import("@shared/types.js").AntigravityProviderSummary>;
    startLogin(openExternal: (url: string) => Promise<void>, onConnected?: () => Promise<void>): Promise<void>;
    cancelLogin(): Promise<void>;
    dispatch: import("./voice/formatter-caller.js").DispatchAcp;
  };
  readonly update?: import("@shared/update-ipc.js").UpdateHost;
  backup?: import("@shared/backup-ipc.js").BackupHost;
  readonly appVersion: string;
  readonly resourcesDir: string;
  readonly credentials: CredentialStorageAdapter;
  readonly fetcher?: typeof fetch;
  readonly openSpeechSocket?: OpenSpeechSocket;
  readonly openPracticeDb: (dbPath: string) => Promise<SqlDatabase>;
  pickPluginZipFile?(peer: ClientPeer): Promise<{ path: string; release?: () => Promise<void> } | null>;
  openPluginsFolder?(): Promise<boolean>;
  pickPdfFile(slot: PdfSlot, peer: ClientPeer): Promise<PickedPdfFile | null>;
  saveAnkiPackage?(bytes: Uint8Array, peer: ClientPeer, check: () => void): Promise<"saved" | "canceled">;
  /** The analysis service validates and writes the chosen export path itself. */
  pickJsonFile?(defaultName: string, peer: ClientPeer): Promise<string | null>;
  beginLogShare?(defaultName: string, peer: ClientPeer): Promise<LogShareSink>;
  readonly automaticOpenAiOAuth?: boolean;
  openExternalUrl(url: string): Promise<void>;
  copyText(text: string): Promise<void>;
  activeAnalysisPeer(): ClientPeer | null;
  broadcast<C extends keyof IpcContract>(channel: C, payload: IpcContract[C]["request"]): void;
  /** Eligibility is checked at permission time, not just when a lease is acquired. */
  onCaptureLeaseChanged?(activePeer: ClientPeer | null, eligible?: () => boolean): void;
}

export type AppRouterChannel = Exclude<
  InvokableChannel,
  "window:minimize" | "window:toggleFullScreen" | "window:close" | "window:draftFlushResult"
>;

export interface RouterRegistrar {
  handle<C extends AppRouterChannel>(
    channel: C,
    handler: (request: IpcContract[C]["request"], peer: ClientPeer | null) => Promise<Result<IpcContract[C]["response"]>>,
  ): void;
}
