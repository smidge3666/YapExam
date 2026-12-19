import { describe, expect, it, vi } from "vitest";
import { createCapacitorMobileDrivers } from "./capacitor-drivers.js";
import { createCapacitorFsBackend } from "./capacitor-fs-backend.js";
import { openCapacitorSqlDatabase, serializePracticeStore } from "./capacitor-sql-database.js";
import { createCapacitorNativePlugin, sanitizeJsonFilename } from "./capacitor-native-plugin.js";
import { decodeBase64, encodeBase64, type BridgeEvents, type CapacitorBridge } from "./capacitor-bridge.js";
import { MOBILE_DATA_ROOT, fsError } from "./fs-backend.js";
import * as mobileFs from "./shims/node-fs-promises.js";
import { createServer, setMobileHttpPlugin } from "./shims/node-http.js";

const file = MOBILE_DATA_ROOT + "/file";
const dbPath = MOBILE_DATA_ROOT + "/practice/practice.sqlite";
const bytes = Uint8Array.of(0, 128, 255, 17);
const base64 = "AID/EQ==";
const status = { status: 200, statusText: "OK", headers: { "content-type": ["text/event-stream"], "x-test": ["first", "second"] } };

function deferred<T = void>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const tick = async () => { for (let n = 0; n < 20; n++) await Promise.resolve(); };

function fixture(overrides: Partial<CapacitorBridge> = {}) {
  const listeners = new Map<keyof BridgeEvents, Set<(event: never) => void>>();
  const rpc = {
    getAppVersion: vi.fn(async () => ({ version: "0.1.0" })),
    fsStat: vi.fn(async () => ({ kind: "file" as const, size: 4, mode: 0o600, mtimeMs: 1, ctimeMs: 2 })),
    fsReaddir: vi.fn(async () => ({ entries: ["file"] })),
    fsMkdir: vi.fn(async () => {}),
    fsCopyFile: vi.fn(async () => {}),
    fsSha256: vi.fn(async () => ({ sha256: "a".repeat(64) })),
    fsReadFile: vi.fn(async () => ({ bytes: base64 })),
    fsReadRange: vi.fn(async () => ({ bytes: base64 })),
    fsWriteFile: vi.fn(async () => {}),
    fsRename: vi.fn(async () => {}),
    fsRm: vi.fn(async () => {}),
    fsUtimes: vi.fn(async () => {}),
    sqliteOpen: vi.fn(async () => ({ id: "db" })),
    sqliteExec: vi.fn(async () => {}),
    sqliteRun: vi.fn(async () => ({ changes: 1 })),
    sqliteGet: vi.fn(async () => ({ row: { bytes: { __blob: base64 }, n: 4, nullable: null } })),
    sqliteAll: vi.fn(async () => ({ rows: [{ bytes: { __blob: base64 } }] })),
    sqliteBeginTransaction: vi.fn(async () => {}),
    sqliteCommitTransaction: vi.fn(async () => {}),
    sqliteRollbackTransaction: vi.fn(async () => {}),
    sqliteClose: vi.fn(async () => {}),
    keystoreDescribe: vi.fn(async () => ({ available: true, weak: false, backend: "not_linux" as const })),
    keystoreEncrypt: vi.fn(async () => ({ blob: base64 })),
    keystoreDecrypt: vi.fn(async () => ({ plaintext: "synthetic", shouldReEncrypt: false })),
    pickZipFile: vi.fn(async () => ({ path: null })),
    pickPdfFile: vi.fn(async () => ({ path: MOBILE_DATA_ROOT + "/.staged-picks/00000000-0000-4000-8000-000000000000.pdf", displayName: "Kertas Percubaan 化学.PDF" })),
    logShareBegin: vi.fn(async (_options: { defaultName: string }) => ({ id: "log-share" })),
    logShareWrite: vi.fn(async (_options: { id: string; base64: string }) => {}),
    logSharePublish: vi.fn(async (_options: { id: string }) => {}),
    logShareFinish: vi.fn(async (_options: { id: string }) => ({ outcome: "shared" as const })),
    logShareAbort: vi.fn(async (_options: { id: string }) => {}),
    copyText: vi.fn(async () => {}),
    openExternalUrl: vi.fn(async () => {}),
    httpOpen: vi.fn(async (_request: Parameters<CapacitorBridge["httpOpen"]>[0]) => {}),
    httpPull: vi.fn(async () => {}),
    httpAbort: vi.fn(async () => {}),
    loopbackListen: vi.fn(async (_options: Parameters<CapacitorBridge["loopbackListen"]>[0]) => ({ port: 48001 })),
    loopbackRespond: vi.fn(async () => {}),
    loopbackClose: vi.fn(async () => {}),
    loopbackCloseAllConnections: vi.fn(async () => {}),
    speechOpen: vi.fn(async (_options: Parameters<CapacitorBridge["speechOpen"]>[0]) => {}),
    speechSend: vi.fn(async () => {}),
    speechClose: vi.fn(async () => {}),
    speechTerminate: vi.fn(async () => {}),
  };
  const unavailable = async (): Promise<never> => { throw new Error("Unexpected backup call"); };
  const bridge: CapacitorBridge = {
    backupHasPractice: unavailable,
    backupGetStatus: unavailable,
    backupChooseFolder: unavailable,
    backupDiscardPick: unavailable,
    backupLinkFolder: unavailable,
    backupDisconnect: unavailable,
    backupGetCommitted: unavailable,
    backupWriteStagedFile: unavailable,
    backupRunSync: unavailable,
    backupStageRestore: unavailable,
    backupReadStagedRestoreFile: unavailable,
    backupPrepareSwap: unavailable,
    backupFinalizeSwap: unavailable,
    backupRollbackSwap: unavailable,
    backupAbortRestore: unavailable,

    ...rpc,
    async addListener<K extends keyof BridgeEvents>(name: K, callback: (event: BridgeEvents[K]) => void) {
      let set = listeners.get(name);
      if (!set) listeners.set(name, set = new Set());
      set.add(callback as (event: never) => void);
      return { remove: async () => { set.delete(callback as (event: never) => void); } };
    },
    ...overrides,
  };
  return {
    bridge, rpc,
    emit<K extends keyof BridgeEvents>(name: K, value: BridgeEvents[K]) {
      for (const cb of [...(listeners.get(name) ?? [])]) cb(value as never);
    },
    listenerCount: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}

describe("Capacitor filesystem and driver assembly", () => {
  it("assembles actual native version and all filesystem operations, preserving bounded binary reads", async () => {
    const f = fixture();
    const sync = { renameSync: vi.fn(() => "") };
    const { fs, appVersion, openPracticeDb } = await createCapacitorMobileDrivers(f.bridge, sync);
    expect(appVersion).toBe("0.1.0");
    expect(await fs.stat(file)).toEqual({ kind: "file", size: 4, mode: 0o600, mtimeMs: 1, ctimeMs: 2 });
    expect(await fs.readdir(MOBILE_DATA_ROOT)).toEqual(["file"]);
    await fs.mkdir(file, 0o700);
    expect(f.rpc.fsMkdir).toHaveBeenCalledWith({ path: file, mode: 0o700 });
    expect(await fs.sha256File!(file)).toBe("a".repeat(64));
    expect(f.rpc.fsSha256).toHaveBeenCalledWith({ path: file });
    f.rpc.fsSha256.mockResolvedValueOnce({ sha256: "bad" });
    await expect(fs.sha256File!(file)).rejects.toMatchObject({ code: "EIO" });
    await expect(fs.sha256File!(file + "/../other")).rejects.toMatchObject({ code: "EACCES" });
    expect(f.rpc.fsSha256).toHaveBeenCalledTimes(2);
    expect(f.rpc.fsReadRange).not.toHaveBeenCalled();
    expect(await fs.readRange!(file, 7, 4)).toEqual(bytes);
    expect(f.rpc.fsReadRange).toHaveBeenCalledWith({ path: file, offset: 7, length: 4 });
    expect(f.rpc.fsReadFile).not.toHaveBeenCalled();
    expect(await fs.readFile(file)).toEqual(bytes);
    await fs.writeFile(file, bytes, 0o600);
    expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file, bytes: base64, mode: 0o600 });
    await fs.rename(file, file + "2");
    expect(f.rpc.fsRename).toHaveBeenCalledWith({ from: file, to: file + "2" });
    fs.renameSync!(file, file + "3");
    expect(sync.renameSync).toHaveBeenCalledWith(file, file + "3");
    expect(f.rpc.fsRename).toHaveBeenCalledTimes(1);
    await fs.rm(file, true);
    expect(f.rpc.fsRm).toHaveBeenCalledWith({ path: file, recursive: true });
    await fs.utimes(file, 10, 20);
    expect(f.rpc.fsUtimes).toHaveBeenCalledWith({ path: file, atimeMs: 10, mtimeMs: 20 });
    const db = await openPracticeDb(dbPath);
    expect(f.rpc.sqliteOpen).toHaveBeenCalledWith({ path: dbPath });
    await db.close();
  });

  it("masks POSIX file-type bits in shim copyFile, writeFile and mkdir", async () => {
    const f = fixture({
      fsStat: async ({ path }) => {
        if (path !== file) throw fsError("ENOENT");
        return { kind: "file", size: bytes.length, mode: 0o600, mtimeMs: 1, ctimeMs: 2 };
      },
    });
    mobileFs.setMobileFsBackend(createCapacitorFsBackend(f.bridge));
    try {
      await mobileFs.copyFile(file, file + "-copy");
      expect(f.rpc.fsCopyFile).toHaveBeenCalledWith({ from: file, to: file + "-copy", mode: 0o600 });
      expect(f.rpc.fsReadFile).not.toHaveBeenCalled();
      expect(f.rpc.fsWriteFile).not.toHaveBeenCalled();
      f.rpc.fsCopyFile.mockRejectedValueOnce(fsError("ENOSPC"));
      await expect(mobileFs.copyFile(file, file + "-copy")).rejects.toMatchObject({ code: "ENOSPC" });
      expect(f.rpc.fsReadFile).not.toHaveBeenCalled();
      await mobileFs.writeFile(file, bytes);
      expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file, bytes: base64, mode: 0o600 });
      await mobileFs.writeFile(file + "-new", bytes, { mode: 0o100640 });
      expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file + "-new", bytes: base64, mode: 0o640 });
      await mobileFs.mkdir(file + "-dir", { mode: 0o040700 });
      expect(f.rpc.fsMkdir).toHaveBeenCalledWith({ path: file + "-dir", mode: 0o700 });
    } finally {
      mobileFs.setMobileFsBackend(undefined);
    }
  });

  it("rejects invalid modes before dispatch and masks all accepted permission bits", async () => {
    const f = fixture();
    const fs = createCapacitorFsBackend(f.bridge);
    for (const mode of [-1, 0.5, NaN, Infinity, 0o200000, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(fs.mkdir(file, mode)).rejects.toMatchObject({ code: "EINVAL" });
      await expect(fs.writeFile(file, bytes, mode)).rejects.toMatchObject({ code: "EINVAL" });
    }
    expect(f.rpc.fsMkdir).not.toHaveBeenCalled();
    expect(f.rpc.fsWriteFile).not.toHaveBeenCalled();
    await fs.mkdir(file, 0o177777);
    expect(f.rpc.fsMkdir).toHaveBeenCalledWith({ path: file, mode: 0o777 });
    await fs.writeFile(file, bytes, 0o100000);
    expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file, bytes: base64, mode: 0 });
  });

  it.each(["ENOENT", "EEXIST", "EACCES", "ENOTDIR", "EISDIR"])("preserves %s without exposing native messages", async code => {
    const f = fixture({ fsStat: async () => { throw { code, message: "private native path" }; } });
    await expect(createCapacitorFsBackend(f.bridge).stat(file)).rejects.toMatchObject({ code, message: code });
  });

  it("rejects traversal and invalid range without dispatch and fails closed on sync rename", async () => {
    const f = fixture();
    const fs = createCapacitorFsBackend(f.bridge);
    await expect(fs.stat(MOBILE_DATA_ROOT + "/../escape")).rejects.toMatchObject({ code: "EACCES" });
    await expect(fs.readRange!(file, -1, 4)).rejects.toMatchObject({ code: "EINVAL" });
    expect(f.rpc.fsStat).not.toHaveBeenCalled();
    expect(f.rpc.fsReadRange).not.toHaveBeenCalled();
    expect(() => fs.renameSync!(file, file + "2")).toThrow(expect.objectContaining({ code: "ENOSYS" }));
    expect(() => createCapacitorFsBackend(f.bridge, { renameSync: () => "EACCES" }).renameSync!(file, file + "2")).toThrow(expect.objectContaining({ code: "EACCES" }));
    expect(() => createCapacitorFsBackend(f.bridge, { renameSync: () => { throw Error("native"); } }).renameSync!(file, file + "2")).toThrow(expect.objectContaining({ code: "EACCES" }));
    expect(f.rpc.fsRename).not.toHaveBeenCalled();
  });

  it("handles base64 for larger binary data without stack overflow", () => {
    const large = Uint8Array.from({ length: 200000 }, (_, i) => i % 256);
    expect(decodeBase64(encodeBase64(large))).toEqual(large);
    const descriptor = Object.getOwnPropertyDescriptor(Uint8Array.prototype, "toBase64");
    if (descriptor) Object.defineProperty(Uint8Array.prototype, "toBase64", { value: undefined });
    try {
      for (const n of [0, 1, 2, 3, 0x6000, 0x6001, 199999]) {
        const view = large.subarray(1, n + 1);
        expect(encodeBase64(view)).toBe(Buffer.from(view).toString("base64"));
      }
    } finally {
      if (descriptor) Object.defineProperty(Uint8Array.prototype, "toBase64", descriptor);
    }
  });
});

describe("Capacitor SQLite", () => {
  it("preserves tagged BLOB, null and numeric values for run/get/all", async () => {
    const f = fixture();
    const db = await openCapacitorSqlDatabase(f.bridge, dbPath);
    expect(await db.run("INSERT", [bytes, "card", 3, null])).toEqual({ changes: 1 });
    expect(f.rpc.sqliteRun).toHaveBeenCalledWith({ id: "db", sql: "INSERT", params: [{ __blob: base64 }, "card", 3, null] });
    expect(await db.get("SELECT", [bytes])).toEqual({ bytes, n: 4, nullable: null });
    expect(await db.all("SELECT")).toEqual([{ bytes }]);
    await db.exec("PRAGMA user_version=4");
    expect(f.rpc.sqliteExec).toHaveBeenCalledWith({ id: "db", sql: "PRAGMA user_version=4" });
    await db.close();
    expect(f.rpc.sqliteClose).toHaveBeenCalledOnce();
  });

  it("reserves transactions across awaits, then rolls back and recovers without replacing the original error", async () => {
    const order: string[] = [];
    const hold = deferred();
    const f = fixture({
      sqliteBeginTransaction: async () => { order.push("begin"); },
      sqliteRun: async ({ sql }) => { order.push(sql); return { changes: 1 }; },
      sqliteCommitTransaction: async () => { order.push("commit"); },
      sqliteRollbackTransaction: async () => { order.push("rollback"); throw Error("already rolled back"); },
      sqliteClose: async () => { order.push("close"); },
    });
    const db = await openCapacitorSqlDatabase(f.bridge, dbPath);
    const original = Error("original failure");
    const first = db.transaction(async () => {
      await db.run("first");
      await hold.promise;
      await db.run("second");
      throw original;
    });
    const failure = expect(first).rejects.toBe(original);
    const second = db.transaction(async () => { await db.run("third"); return 9; });
    await tick();
    expect(order).toEqual(["begin", "first"]);
    hold.resolve();
    await failure;
    expect(await second).toBe(9);
    await db.close();
    expect(order).toEqual(["begin", "first", "second", "rollback", "begin", "third", "commit", "close"]);
  });

  it("rejects nested transactions without deadlocking the outer transaction or subsequent operations", async () => {
    const f = fixture();
    const db = await openCapacitorSqlDatabase(f.bridge, dbPath);
    const nested = vi.fn(async () => { await db.run("nested"); });
    await db.transaction(async () => {
      await db.run("outer first");
      await expect(db.transaction(nested)).rejects.toThrow("Nested SQLite transactions are not supported.");
      await db.run("outer second");
    });
    expect(nested).not.toHaveBeenCalled();
    expect(f.rpc.sqliteBeginTransaction).toHaveBeenCalledTimes(1);
    expect(f.rpc.sqliteCommitTransaction).toHaveBeenCalledTimes(1);
    expect(f.rpc.sqliteRollbackTransaction).not.toHaveBeenCalled();
    await expect(db.transaction(async () => {
      await db.transaction(nested);
    })).rejects.toThrow("Nested SQLite transactions are not supported.");
    expect(f.rpc.sqliteRollbackTransaction).toHaveBeenCalledTimes(1);
    await db.transaction(async () => { await db.run("recovered"); });
    expect(await db.get("SELECT")).toEqual({ bytes, n: 4, nullable: null });
    expect(f.rpc.sqliteCommitTransaction).toHaveBeenCalledTimes(2);
    await db.close();
  }, 1000);

  it("serializes standalone reads at the mobile PracticeStore entry boundary", async () => {
    const order: string[] = [];
    const hold = deferred();
    const f = fixture({
      sqliteBeginTransaction: async () => { order.push("begin"); },
      sqliteRun: async ({ sql }) => { order.push(sql); return { changes: 1 }; },
      sqliteGet: async ({ sql }) => { order.push(sql); return { row: null }; },
      sqliteCommitTransaction: async () => { order.push("commit"); },
    });
    const db = await openCapacitorSqlDatabase(f.bridge, dbPath);
    const store = serializePracticeStore({
      async mutate() {
        await db.transaction(async () => {
          await db.run("write");
          await hold.promise;
          await this.read(); // internal call remains in owning invocation
        });
      },
      async read() { return db.get("read"); },
    });
    const mutate = store.mutate();
    await tick();
    const read = store.read();
    await tick();
    expect(order).toEqual(["begin", "write"]);
    hold.resolve();
    await mutate; await read;
    expect(order).toEqual(["begin", "write", "read", "commit", "read"]);
  });
});

describe("Capacitor native HTTP", () => {
  it("returns headers before body, reads only on demand and never eagerly buffers the SSE body", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const pending = native.httpOpen(new Request("https://example.invalid/stream", { method: "POST", body: "test", redirect: "error" }));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledOnce());
    const request = f.rpc.httpOpen.mock.calls[0]![0];
    expect(request.body).toBe("dGVzdA==");
    f.emit("http:headers", { id: request.id, ...status });
    const response = await pending;
    expect(response.status).toBe(200);
    expect(response.headers.get("x-test")).toBe("first, second");
    expect(f.rpc.httpPull).not.toHaveBeenCalled();
    const reader = response.body!.getReader();
    const read = reader.read();
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledWith({ id: request.id }));
    f.emit("http:chunk", { id: "other", data: base64 });
    f.emit("http:chunk", { id: request.id, data: base64 });
    expect(await read).toEqual({ done: false, value: bytes });
    expect(f.rpc.httpPull).toHaveBeenCalledTimes(1);
    const last = reader.read();
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledTimes(2));
    f.emit("http:end", { id: request.id });
    expect(await last).toEqual({ done: true, value: undefined });
    await tick();
    expect(f.listenerCount()).toBe(0);
  });

  it("honors abort before admission and while waiting for headers", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const early = new AbortController(); early.abort();
    await expect(native.httpOpen(new Request("https://example.invalid", { signal: early.signal }))).rejects.toMatchObject({ name: "AbortError" });
    expect(f.rpc.httpOpen).not.toHaveBeenCalled();
    const controller = new AbortController();
    const open = native.httpOpen(new Request("https://example.invalid", { signal: controller.signal }));
    const failure = expect(open).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledOnce());
    controller.abort();
    await failure;
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id: f.rpc.httpOpen.mock.calls[0]![0].id });
    expect(f.listenerCount()).toBe(0);
  });

  it("aborts an outstanding pull after headers and cancels native calls when body is canceled", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const ctrl = new AbortController();
    const pending = native.httpOpen(new Request("https://example.invalid", { signal: ctrl.signal }));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(1));
    const id = f.rpc.httpOpen.mock.calls[0]![0].id;
    f.emit("http:headers", { id, ...status });
    const reader = (await pending).body!.getReader();
    const read = reader.read();
    const rejection = expect(read).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledTimes(1));
    ctrl.abort(); await rejection;
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id });
    const next = native.httpOpen(new Request("https://example.invalid"));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(2));
    const id2 = f.rpc.httpOpen.mock.calls[1]![0].id;
    f.emit("http:headers", { id: id2, ...status });
    await (await next).body!.cancel();
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id: id2 });
    expect(f.listenerCount()).toBe(0);
  });

  it("does not redundantly abort when native reports a terminal HTTP error", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const first = native.httpOpen(new Request("https://example.invalid"));
    const failure = expect(first).rejects.toThrow();
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(1));
    f.emit("http:error", { id: f.rpc.httpOpen.mock.calls[0]![0].id });
    await failure;
    const second = native.httpOpen(new Request("https://example.invalid"));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(2));
    const id = f.rpc.httpOpen.mock.calls[1]![0].id;
    f.emit("http:headers", { id, ...status });
    const reader = (await second).body!.getReader();
    const read = expect(reader.read()).rejects.toThrow();
    await vi.waitFor(() => expect(f.rpc.httpPull).toHaveBeenCalledWith({ id }));
    f.emit("http:error", { id });
    await read;
    expect(f.rpc.httpAbort).not.toHaveBeenCalled();
    expect(f.listenerCount()).toBe(0);
  });

  it("rejects redirects and insecure URLs, and handles bodyless responses", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    await expect(native.httpOpen(new Request("http://example.invalid"))).rejects.toThrow();
    expect(f.rpc.httpOpen).not.toHaveBeenCalled();
    const open = native.httpOpen(new Request("https://example.invalid", { redirect: "error" }));
    const rejection = expect(open).rejects.toThrow();
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledOnce());
    const id = f.rpc.httpOpen.mock.calls[0]![0].id;
    f.emit("http:headers", { id, status: 302, statusText: "Found", headers: { location: ["https://other.invalid"] } });
    await rejection;
    expect(f.rpc.httpAbort).toHaveBeenCalledWith({ id });
    const empty = native.httpOpen(new Request("https://example.invalid", { method: "HEAD" }));
    await vi.waitFor(() => expect(f.rpc.httpOpen).toHaveBeenCalledTimes(2));
    f.emit("http:headers", { id: f.rpc.httpOpen.mock.calls[1]![0].id, status: 204, statusText: "No Content", headers: {} });
    expect((await empty).body).toBeNull();
    expect(f.listenerCount()).toBe(0);
  });
});

describe("Capacitor OAuth and speech", () => {
  it("maps ephemeral port and request/response; waits for response flush before closing both connections and listener", async () => {
    const write = deferred();
    const respond = vi.fn(async () => write.promise);
    const f = fixture({ loopbackRespond: respond });
    const native = createCapacitorNativePlugin(f.bridge);
    const server = await native.loopbackListen({ host: "localhost", port: 0 }, async req => ({ status: 200, headers: { "x-test": ["1", "2"] }, body: req.url }));
    const id = f.rpc.loopbackListen.mock.calls[0]![0].id;
    expect(server.port).toBe(48001);
    expect(f.rpc.loopbackListen).toHaveBeenCalledWith({ id, host: "localhost", port: 0 });
    f.emit("loopback:request", { id, requestId: "request", method: "GET", url: "/callback?code=fixture" });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ id, requestId: "request", status: 200, headers: { "x-test": ["1", "2"] }, body: "/callback?code=fixture" }));
    const drop = server.closeAllConnections();
    const close = server.close();
    await tick();
    expect(f.rpc.loopbackClose).not.toHaveBeenCalled();
    expect(f.rpc.loopbackCloseAllConnections).not.toHaveBeenCalled();
    write.resolve();
    await Promise.all([drop, close]);
    expect(f.rpc.loopbackClose).toHaveBeenCalledWith({ id });
    expect(f.rpc.loopbackCloseAllConnections).toHaveBeenCalledWith({ id });
    expect(f.listenerCount()).toBe(0);
  });

  it("preserves the Phase 2 Node loopback shim's response-end then close sequence", async () => {
    const f = fixture();
    const restore = setMobileHttpPlugin(createCapacitorNativePlugin(f.bridge));
    try {
      const ready = deferred(), closed = deferred();
      const server = createServer((_req, response) => {
        response.writeHead(200).end("success");
        server.close(() => closed.resolve());
        server.closeAllConnections();
      });
      server.listen(0, "127.0.0.1", () => ready.resolve());
      await ready.promise;
      const id = f.rpc.loopbackListen.mock.calls[0]![0].id;
      f.emit("loopback:request", { id, requestId: "request", method: "GET", url: "/" });
      await closed.promise;
      expect(f.rpc.loopbackRespond).toHaveBeenCalledWith({ id, requestId: "request", status: 200, headers: {}, body: "success" });
      expect(f.rpc.loopbackRespond.mock.invocationCallOrder[0]).toBeLessThan(f.rpc.loopbackClose.mock.invocationCallOrder[0]!);
    } finally { restore(); }
  });

  it("reports upgrade status, preserves binary PCM, and confirms release before terminate resolves", async () => {
    const termination = deferred();
    const f = fixture({ speechTerminate: vi.fn(async () => termination.promise) });
    const native = createCapacitorNativePlugin(f.bridge);
    const events = { open: vi.fn(), message: vi.fn(), error: vi.fn(), close: vi.fn() };
    const conn = native.speechOpen("wss://example.invalid", { Authorization: "Token fixture" }, events);
    await vi.waitFor(() => expect(f.rpc.speechOpen).toHaveBeenCalledOnce());
    const id = f.rpc.speechOpen.mock.calls[0]![0].id;
    expect(f.rpc.speechOpen).toHaveBeenCalledWith({ id, url: "wss://example.invalid", headers: { Authorization: "Token fixture" } });
    f.emit("speech:open", { id, status: 101 });
    expect(events.open).toHaveBeenCalledWith(101);
    await conn.send(bytes.buffer);
    expect(f.rpc.speechSend).toHaveBeenCalledWith({ id, data: base64 });
    await conn.send("Finalize");
    expect(f.rpc.speechSend).toHaveBeenCalledWith({ id, text: "Finalize" });
    f.emit("speech:message", { id, data: base64 });
    expect(new Uint8Array(events.message.mock.calls[0]![0])).toEqual(bytes);
    f.emit("speech:message", { id, text: "transcript" });
    expect(events.message).toHaveBeenCalledWith("transcript");
    let done = false;
    const ended = conn.terminate().then(() => { done = true; });
    await tick();
    expect(done).toBe(false);
    expect(f.bridge.speechTerminate).toHaveBeenCalledWith({ id });
    f.emit("speech:close", { id, code: 1006 });
    expect(events.close).toHaveBeenCalledOnce();
    termination.resolve();
    await ended;
    expect(done).toBe(true);
    expect(f.listenerCount()).toBe(0);
  });

  it("reports rejected upgrade status and cancels a pending handshake", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    const events = { open: vi.fn(), message: vi.fn(), error: vi.fn(), close: vi.fn() };
    native.speechOpen("wss://example.invalid", { Authorization: "Token fixture" }, events);
    await vi.waitFor(() => expect(f.rpc.speechOpen).toHaveBeenCalledTimes(1));
    const id = f.rpc.speechOpen.mock.calls[0]![0].id;
    f.emit("speech:error", { id, status: 401 });
    f.emit("speech:close", { id, code: 1006 });
    expect(events.error).toHaveBeenCalledWith(401);
    expect(events.close).toHaveBeenCalledWith(1006);
    const pending = native.speechOpen("wss://example.invalid", {}, events);
    await vi.waitFor(() => expect(f.rpc.speechOpen).toHaveBeenCalledTimes(2));
    const id2 = f.rpc.speechOpen.mock.calls[1]![0].id;
    await pending.terminate();
    expect(f.rpc.speechTerminate).toHaveBeenCalledWith({ id: id2 });
    expect(events.close).toHaveBeenCalledTimes(2);
    expect(f.listenerCount()).toBe(0);
  });
});

describe("Capacitor native credentials and pickers", () => {
  it("round-trips encrypted bytes without exposing a string blob to the core", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    expect(await native.credentials.describe()).toEqual({ available: true, weak: false, backend: "not_linux" });
    const { blob } = await native.credentials.encrypt("synthetic");
    expect(Buffer.isBuffer(blob)).toBe(true);
    expect(blob).toEqual(Buffer.from(bytes));
    expect(await native.credentials.decrypt(blob)).toEqual({ plaintext: "synthetic", shouldReEncrypt: false });
    expect(f.rpc.keystoreDecrypt).toHaveBeenCalledWith({ blob: base64 });
  });

  it("sanitizes share names, accepts canonical PDF path and rejects unsafe native paths", async () => {
    const f = fixture();
    const native = createCapacitorNativePlugin(f.bridge);
    expect(sanitizeJsonFilename("..")).toBe("export.json");
    expect(sanitizeJsonFilename("../unsafe/space name.JSON")).toBe("_unsafe_space_name.json");
    expect(sanitizeJsonFilename("a".repeat(200))).toBe("a".repeat(120) + ".json");
    const sink = await native.beginLogShare("../unsafe/space name.JSON");
    expect(f.rpc.logShareBegin).toHaveBeenCalledWith({ defaultName: "_unsafe_space_name.json" });
    // Split transport bytes even if a multibyte character spans a boundary.
    const source = "a".repeat(256 * 1024 - 1) + "化学";
    await sink.write(source);
    const chunks = f.rpc.logShareWrite.mock.calls.map(([request]) => {
      expect(request.id).toBe("log-share");
      const bytes = decodeBase64(request.base64);
      expect(bytes.length).toBeLessThanOrEqual(256 * 1024);
      return bytes;
    });
    expect(chunks).toHaveLength(2);
    expect(Buffer.concat(chunks).toString("utf8")).toBe(source);
    await sink.publish();
    expect(f.rpc.logSharePublish).toHaveBeenCalledWith({ id: "log-share" });
    expect(f.rpc.logShareFinish).not.toHaveBeenCalled();
    expect(await sink.finish()).toBe("shared");
    expect(f.rpc.logShareFinish).toHaveBeenCalledWith({ id: "log-share" });
    const picked = await native.pickPdfFile("question");
    const path = MOBILE_DATA_ROOT + "/.staged-picks/00000000-0000-4000-8000-000000000000.pdf";
    expect(picked).toEqual({ path, fileName: "Kertas Percubaan 化学.PDF", release: expect.any(Function) });
    if (!picked || typeof picked === "string") throw new Error("Expected a private pick");
    await picked.release?.();
    expect(f.rpc.fsRm).toHaveBeenCalledExactlyOnceWith({ path, recursive: false });
    const unsafe = createCapacitorNativePlugin(fixture({ pickPdfFile: async () => ({ path: "/escape", displayName: "valid.pdf" }) }).bridge);
    await expect(unsafe.pickPdfFile("scheme")).rejects.toThrow();
    await native.copyText("synthetic");
    expect(f.rpc.copyText).toHaveBeenCalledWith({ text: "synthetic" });
    await native.openExternalUrl("https://example.invalid");
    expect(f.rpc.openExternalUrl).toHaveBeenCalledWith({ url: "https://example.invalid" });
    await expect(native.openExternalUrl("https://user:secret@example.invalid")).rejects.toThrow();
  });

  it("sanitizes untrusted PDF display names independently of the staged path", async () => {
    const path = MOBILE_DATA_ROOT + "/.staged-picks/00000000-0000-4000-8000-000000000000.pdf";
    for (const [displayName, fileName] of [
      ["../unsafe\\name\u0000\n\u202e.pdf", "_unsafe_name___.pdf"],
      ["Trial Paper", "Trial Paper.pdf"],
      [".pdf", "scheme.pdf"],
      ["...", "scheme.pdf"],
      [null, "scheme.pdf"],
      ["📝".repeat(150) + ".pdf", "📝".repeat(120) + ".pdf"],
    ] as const) {
      const native = createCapacitorNativePlugin(fixture({ pickPdfFile: async () => ({ path, displayName }) }).bridge);
      await expect(native.pickPdfFile("scheme")).resolves.toEqual({ path, fileName, release: expect.any(Function) });
    }
    const cancelled = createCapacitorNativePlugin(fixture({ pickPdfFile: async () => ({ path: null, displayName: null }) }).bridge);
    await expect(cancelled.pickPdfFile("scheme")).resolves.toBeNull();
  });
});
