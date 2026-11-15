import { app, BrowserWindow, ipcMain } from "electron";
import type { IpcChannel, IpcRequest, IpcResponse, InvokableChannel } from "@shared/ipc.js";
import { INVOKABLE_CHANNELS } from "@shared/ipc.js";
import type { AppError, Bootstrap, ProviderInput, ProviderProbe, SubjectSettings, CreateSessionInput, PdfSlot } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";
import { log } from "./logger.js";
import type { AppPaths } from "./paths.js";
import { ProviderStore } from "./provider-store.js";
import { testProvider } from "./provider-service.js";
import { SubjectStore } from "./subject-store.js";
import { SessionStore } from "./session-store.js";
import { listSchemas } from "./schema-service.js";
import { describeSafeStorage } from "./safe-storage.js";
import { loadDurable } from "./durable.js";
import { newId } from "./fs.js";

interface Services {
  readonly paths: AppPaths;
  readonly providers: ProviderStore;
  readonly subjects: SubjectStore;
  readonly sessions: SessionStore;
  readonly resourcesDir: string;
}

export function registerIpc(services: Services): void {
  const { paths, providers, subjects, sessions, resourcesDir } = services;

  const notify = (title: string, message: string, severity: "info" | "warning" | "error" = "error"): void => {
    const notification = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      severity,
      title,
      message,
      action: null,
      createdAt: new Date().toISOString(),
      count: 1,
    } as const;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send("notify:push", notification);
    }
  };

  // Every mutating handler checks this in main. The renderer's disabled buttons
  // are a courtesy, not the control (docs/architecture.md, gate 5).
  const isReadOnly = (): boolean => providers.count() === 0;

  const handle = <C extends InvokableChannel>(
    channel: C,
    fn: (request: IpcRequest<C>, window: BrowserWindow | null) => Promise<IpcResponse<C>>,
  ): void => {
    ipcMain.handle(channel, async (event, request: unknown) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      try {
        const value = await fn(request as IpcRequest<C>, window);
        return { ok: true, value };
      } catch (error) {
        const appErrorValue = toAppError(channel, error);
        notify(`Could not complete ${channel}`, appErrorValue.message, appErrorValue.retryable ? "warning" : "error");
        return { ok: false, error: appErrorValue };
      }
    });
  };

  handle("app:bootstrap", async () => {
    const durable = await loadDurable();
    const providerList = providers.list();
    return {
      appVersion: app.getVersion(),
      durableVersion: durable.version,
      userDataPath: paths.userData,
      schemasDir: paths.userSchemasDir,
      safeStorage: await describeSafeStorage(),
      workspace: {
        readOnly: providerList.length === 0,
        reason: providerList.length === 0 ? "no_providers" : null,
      },
      providers: providerList,
      subjects: await subjects.list(),
      schemas: await listSchemas(paths, resourcesDir),
    } satisfies Bootstrap;
  });

  handle("provider:list", async () => providers.list());

  handle("provider:save", async (input: ProviderInput) => {
    const validation = validateProviderInput(input);
    if (validation) throw validation;
    const providerId = input.id ?? newId();
    const saved = await providers.save(input, providerId);
    log.info("provider.save", "Provider saved", { providerId, label: saved.label, hasKey: saved.hasKey });
    return saved;
  });

  handle("provider:delete", async ({ providerId }) => {
    await providers.delete(providerId);
    log.info("provider.delete", "Provider deleted", { providerId });
  });

  handle("provider:test", async (probe: ProviderProbe) => {
    const result = await testProvider(providers, probe);
    if (result.ok) log.info("provider.test", "Discovery succeeded", { models: result.models.length, latencyMs: result.latencyMs });
    else {
      log.warn("provider.test", "Discovery failed", { kind: result.error?.kind, status: result.status });
      notify("Provider discovery failed", result.error?.message ?? "Could not discover models", result.error?.kind === "rate_limited" || result.error?.kind === "server" ? "warning" : "error");
    }
    return result;
  });

  handle("provider:models", async ({ providerId }) => providers.modelsPath(providerId));

  handle("subject:list", async () => subjects.list());

  handle("subject:create", async ({ name, settings }) => {
    if (isReadOnly()) throw appError(E.READ_ONLY, "Add a provider before creating subjects");
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    return subjects.create(name, settings);
  });

  handle("subject:updateSettings", async ({ subjectId, settings }) => {
    if (isReadOnly()) throw appError(E.READ_ONLY, "Add a provider before changing settings");
    return subjects.update(subjectId, { settings });
  });

  handle("subject:rename", async ({ subjectId, name }) => {
    if (isReadOnly()) throw appError(E.READ_ONLY, "Add a provider before renaming subjects");
    if (!name.trim()) throw appError(E.INVALID, "Subject name is required");
    return subjects.update(subjectId, { name: name.trim() });
  });

  // Immediate, unconfirmed deletion (spec §7).
  handle("subject:delete", async ({ subjectId }) => {
    await subjects.remove(subjectId);
    log.info("subject.delete", "Subject deleted", { subjectId });
  });

  handle("session:list", async ({ subjectId }) => sessions.list(subjectId));

  handle("session:pickPdf", async ({ slot }, window) => {
    if (isReadOnly()) throw appError(E.READ_ONLY, "Add a provider before importing PDFs");
    if (!window) throw appError(E.INTERNAL, "No window available for the file dialog");
    return sessions.pickPdf(window, slot as PdfSlot);
  });

  handle("session:create", async (input: CreateSessionInput) => {
    if (isReadOnly()) throw appError(E.READ_ONLY, "Add a provider before creating sessions");
    const created = await sessions.create(input);
    if (created.pairing !== "paired") {
      notify("PDF pairing needs review", created.pairingNote ?? "The two selected PDFs could not be verified as a pair", "warning");
    }
    return created;
  });

  handle("session:delete", async ({ subjectId, sessionId }) => {
    await sessions.remove(subjectId, sessionId);
    log.info("session.delete", "Session deleted", { subjectId, sessionId });
  });

  handle("schema:list", async () => listSchemas(paths, resourcesDir));

  handle("notify:dismiss", async () => undefined);

  log.info("ipc.register", "IPC handlers registered", { channels: INVOKABLE_CHANNELS.length });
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
