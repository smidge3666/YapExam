import { afterEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import type { TaskId } from "@earendil-works/pi-durable";
import { loadDurable, registerDurableRuntimeFactory } from "../../app/main/durable.js";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "./fs-backend.js";
import { mobileDurableDatabaseName, registerMobileDurableRuntime, withMobileDurableCleanup } from "./durable-mobile.js";
import { exportDurableIdb, importDurableIdb, completed, readDurableIdbWatermark, result } from "./durable-backup.js";
import { mkdir, open, readFile, rm, setMobileFsBackend, writeFile } from "./shims/node-fs-promises.js";

const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
const dir = MOBILE_DATA_ROOT + "/subjects/" + subjectId + "/sessions/" + sessionId;
const path = dir + "/analysis-v5.sqlite";
afterEach(() => {
  setMobileFsBackend(undefined);
  registerDurableRuntimeFactory(null);
  vi.unstubAllGlobals();
});

describe("mobile Durable runtime", () => {
  it("persists completed tasks and documents through an IndexedDB reopen", async () => {
    const indexedDB = new IDBFactory();
    vi.stubGlobal("IDBKeyRange", IDBKeyRange);
    setMobileFsBackend(new MemoryMobileFsBackend());
    await mkdir(dir, { recursive: true });
    registerMobileDurableRuntime(indexedDB);
    const runtime = await loadDurable();
    expect(runtime.version).toMatch(/^\d+\.\d+\.\d+/);
    const registry = runtime.createRegistry();
    const doc = runtime.defineDoc({
      kind: "mobile.test.doc", version: 1, scope: "conversation", history: "latest",
      fork: "initial", initial: () => ({ value: "initial" }), checkpointWhen: () => false,
    });
    const task = runtime.defineTask<string, { phase: "run"; input: string }, string>({
      name: "mobile.test.task", version: 1,
      initial: input => ({ phase: "run", input }),
      phases: { run: async (record, runtime, context) => {
        await runtime.commit(() => ({
          status: "terminal", outcome: { status: "completed", result: record.state.checkpoint.input },
        }), context);
      } },
      abort: async (_record, runtime, context) => {
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
      },
    });
    registry.install({ name: "mobile.test", tasks: [task] });
    const open = async () => runtime.Harness.open(
      await runtime.openStorage(path) as IndexedDbStorage,
      { models: () => { throw new Error("Unexpected model lookup"); }, registry }, ctx,
    );
    const harness = await open();
    let rootId!: Awaited<ReturnType<typeof harness.root>>["id"];
    let taskId!: TaskId;
    try {
      const root = await harness.root(ctx);
      rootId = root.id;
      taskId = await root.commit(async tx => {
        const record = await tx.doc(doc, root.id);
        record.value = "stored";
        return tx.createTask(task, "done", { ownership: { kind: "conversation" } });
      }, ctx);
      harness.resume();
      expect((await harness.waitForTask(taskId, ctx)).state.outcome).toEqual({ status: "completed", result: "done" });
      expect(await readFile(path, "utf8")).toBe("yapexam-indexeddb-v1\n");
    } finally { await harness.close(ctx); }
    const dbName = mobileDurableDatabaseName(path);
    const backup = await exportDurableIdb(dbName, indexedDB);
    await importDurableIdb(dbName, JSON.parse(JSON.stringify(backup)), indexedDB);
    const reopened = await open();
    try {
      expect(await reopened.snapshot(doc, rootId, ctx)).toEqual({ value: "stored" });
      expect((await reopened.getTask(taskId, ctx))?.state).toMatchObject({
        status: "terminal", outcome: { status: "completed", result: "done" },
      });
      expect(mobileDurableDatabaseName(path)).toBe("yapexam-v3-" + subjectId + "-" + sessionId);
      expect(mobileDurableDatabaseName(path.replace(sessionId, "c".repeat(32)))).not.toBe(mobileDurableDatabaseName(path));
    } finally {
      await reopened.close(ctx);
      await IndexedDbStorage.delete(mobileDurableDatabaseName(path), { indexedDB });
    }
  });

  it("does not create a marker when storage open fails and refuses unrelated data at the marker path", async () => {
    setMobileFsBackend(new MemoryMobileFsBackend());
    await mkdir(dir, { recursive: true });
    const failing = new IDBFactory();
    failing.open = () => { throw new Error("storage unavailable"); };
    registerMobileDurableRuntime(failing);
    const runtime = await loadDurable();
    await expect(runtime.openStorage(path)).rejects.toThrow("storage unavailable");
    await expect(readFile(path, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await writeFile(path, "not a mobile marker");
    await expect(runtime.openStorage(path)).rejects.toThrow("Unsupported mobile session storage marker");
    expect(await readFile(path, "utf8")).toBe("not a mobile marker");
    expect(() => mobileDurableDatabaseName(MOBILE_DATA_ROOT + "/practice.sqlite")).toThrow("Invalid mobile session storage path");
  });

  it("preserves bounded backend reads through the cleanup wrapper", async () => {
    const backend = new MemoryMobileFsBackend();
    const file = MOBILE_DATA_ROOT + "/source.pdf";
    backend.writeFile(file, Uint8Array.of(10, 20, 30, 40, 50), 0o600);
    const readRange = vi.spyOn(backend, "readRange");
    const readFile = vi.spyOn(backend, "readFile");
    setMobileFsBackend(withMobileDurableCleanup(backend, new IDBFactory()));
    const handle = await open(file, "r");
    try {
      const target = new Uint8Array(4);
      expect(await handle.read(target, 1, 2, 2)).toMatchObject({ bytesRead: 2 });
      expect([...target]).toEqual([0, 30, 40, 0]);
      expect(readRange).toHaveBeenCalledExactlyOnceWith(file, 2, 2);
      expect(readFile).not.toHaveBeenCalled();
    } finally { await handle.close(); }
  });

  it("removes the matching closed databases on session and subject deletion", async () => {
    const indexedDB = new IDBFactory();
    setMobileFsBackend(withMobileDurableCleanup(new MemoryMobileFsBackend(), indexedDB));
    const second = dir.replace(sessionId, "c".repeat(32));
    for (const session of [dir, second]) await mkdir(session, { recursive: true });
    registerMobileDurableRuntime(indexedDB);
    const runtime = await loadDurable();
    for (const session of [dir, second]) {
      const storage = await runtime.openStorage(session + "/analysis-v5.sqlite") as IndexedDbStorage;
      await storage.close(ctx);
    }
    const names = async () => (await indexedDB.databases()).map(db => db.name);
    expect(await names()).toHaveLength(2);
    await rm(dir, { recursive: true });
    expect(await names()).toEqual([mobileDurableDatabaseName(second + "/analysis-v5.sqlite")]);
    await rm(MOBILE_DATA_ROOT + "/subjects/" + subjectId, { recursive: true });
    expect(await names()).toEqual([]);
  });
});

it("round-trips binary representations, typed rows and allocation watermarks", async () => {
  const factory = new IDBFactory();
  await (await IndexedDbStorage.open("test", { indexedDB: factory })).close(ctx);
  const before = await readDurableIdbWatermark("test", factory);
  const db = await result(factory.open("test"));
  const tx = db.transaction(["meta", "documents"], "readwrite");
  tx.objectStore("meta").put({ key: "state", nextId: 4, nextSeq: 3 });
  tx.objectStore("documents").add({ id: 3, draft: "work", data: [Uint8Array.of(42), Uint8Array.of(90).buffer, undefined] });
  await completed(tx);
  db.close();
  const snapshot = await exportDurableIdb("test", factory);
  expect(await readDurableIdbWatermark("test", factory)).not.toEqual(before);
  await importDurableIdb("test", JSON.parse(JSON.stringify(snapshot)), factory);
  expect(await exportDurableIdb("test", factory)).toEqual(snapshot);
  const restored = await result(factory.open("test"));
  const row = await result(restored.transaction("documents").objectStore("documents").get(3));
  expect(row.data).toEqual([Uint8Array.of(42), Uint8Array.of(90).buffer, undefined]);
  restored.close();
  for (const corrupt of [{ ...snapshot, dbVersion: 2 }, { ...snapshot, nextSeq: 1 }, { ...snapshot, stores: {} },
    { ...snapshot, stores: { ...snapshot.stores, documents: [{ id: 3 }, { id: 3 }] } }]) {
    await expect(importDurableIdb("test", corrupt, factory)).rejects.toThrow();
    expect(await exportDurableIdb("test", factory)).toEqual(snapshot);
  }
});
