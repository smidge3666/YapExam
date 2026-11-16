/**
 * IPC channel names and their request/response shapes.
 *
 * One table, imported by both sides. The renderer's preload exposes exactly
 * these channels and nothing else (spec: secure defaults, no `nodeIntegration`,
 * no remote module).
 *
 * Naming: `<domain>:<verb>`. Domains are `app`, `provider`, `subject`,
 * `session`, `schema`, `notify`.
 */

import type {
  AppNotification,
  PdfRendererLog,
  Bootstrap,
  CreateSessionInput,
  DiscoveredModel,
  PdfSlot,
  ProviderInput,
  ProviderProbe,
  ProviderSummary,
  ProviderTestResult,
  Result,
  SchemaRef,
  RoleRoutingTable,
  SessionSummary,
  Subject,
  SubjectSettings,
} from "./types.js";

/**
 * Requests that go renderer -> main. Every one returns `Result<T>`.
 *
 * Deliberately absent, and must stay absent:
 *   - any channel that returns an API key
 *   - any channel that takes a filesystem path other than a PDF chosen through
 *     the OS dialog (main re-validates and copies; the renderer never gets a
 *     writable path)
 */
export interface IpcContract {
  // --- app ---------------------------------------------------------------
  "app:bootstrap": { request: void; response: Bootstrap };
  "settings:updateRoleRouting": { request: { routing: RoleRoutingTable }; response: RoleRoutingTable };
  "renderer:log": { request: PdfRendererLog; response: void };
  // --- window chrome (frameless window; v3.7) ---------------------------
  "window:minimize": { request: void; response: void };
  "window:toggleFullScreen": { request: void; response: { fullScreen: boolean } };
  "window:close": { request: void; response: void };

  // --- providers (spec §20) ---------------------------------------------
  "provider:list": { request: void; response: readonly ProviderSummary[] };
  "provider:save": { request: ProviderInput; response: ProviderSummary };
  "provider:delete": { request: { providerId: string }; response: void };
  /** Test + discover in main. Never persists the discovered list. */
  "provider:test": { request: ProviderProbe; response: ProviderTestResult };
  /** Models for a saved provider, from the last successful discovery. */
  "provider:models": {
    request: { providerId: string };
    response: readonly DiscoveredModel[];
  };

  // --- subjects (spec §7) -----------------------------------------------
  "subject:list": { request: void; response: readonly Subject[] };
  "subject:create": {
    request: { name: string; settings: SubjectSettings };
    response: Subject;
  };
  "subject:updateSettings": {
    request: { subjectId: string; settings: SubjectSettings };
    response: Subject;
  };
  "subject:rename": {
    request: { subjectId: string; name: string };
    response: Subject;
  };
  /** Deletes the subject folder and everything in it. No confirmation, no refusal. */
  "subject:delete": { request: { subjectId: string }; response: void };

  // --- sessions (spec §7) -----------------------------------------------
  "session:list": {
    request: { subjectId: string };
    response: readonly SessionSummary[];
  };
  /** Opens the OS file picker for one slot; main retains the path behind a token. */
  "session:pickPdf": {
    request: { slot: PdfSlot };
    response: { selectionId: string; fileName: string; bytes: number } | null;
  };
  "session:create": { request: CreateSessionInput; response: SessionSummary };
  "session:delete": {
    request: { subjectId: string; sessionId: string };
    response: void;
  };

  // --- schemas (spec §16) -----------------------------------------------
  "schema:list": { request: void; response: readonly SchemaRef[] };

  // --- notifications (spec §19) -----------------------------------------
  /** Main -> renderer push. Not request/response. */
  "notify:push": { request: AppNotification; response: void };
  "notify:dismiss": { request: { id: string }; response: void };
}

export type IpcChannel = keyof IpcContract;
export type IpcRequest<C extends IpcChannel> = IpcContract[C]["request"];
export type IpcResponse<C extends IpcChannel> = IpcContract[C]["response"];

/** Channels the renderer may invoke. Everything else is main-only. */
export const INVOKABLE_CHANNELS = [
  "app:bootstrap",
  "settings:updateRoleRouting",
  "provider:list",
  "provider:save",
  "provider:delete",
  "provider:test",
  "provider:models",
  "subject:list",
  "subject:create",
  "subject:updateSettings",
  "subject:rename",
  "subject:delete",
  "session:list",
  "session:pickPdf",
  "session:create",
  "session:delete",
  "schema:list",
  "notify:dismiss",
  "renderer:log",
  "window:minimize",
  "window:toggleFullScreen",
  "window:close",
] as const satisfies readonly IpcChannel[];

/** Channels main pushes to the renderer. */
export const PUSH_CHANNELS = ["notify:push"] as const satisfies readonly IpcChannel[];

export type InvokableChannel = (typeof INVOKABLE_CHANNELS)[number];
export type PushChannel = (typeof PUSH_CHANNELS)[number];

/**
 * The renderer-facing surface. Preload builds exactly this object.
 * `Result` everywhere: a rejected promise across IPC loses the error shape.
 */
export type HarnessApi = {
  [C in InvokableChannel]: (request: IpcRequest<C>) => Promise<Result<IpcResponse<C>>>;
} & {
  /** Subscribe to main-pushed notifications. Returns an unsubscribe function. */
  onNotification(listener: (notification: AppNotification) => void): () => void;
};
