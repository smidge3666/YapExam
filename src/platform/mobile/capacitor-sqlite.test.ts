import { describe, expect, it, vi } from "vitest";
import { openCapacitorSqlDatabase, serializePracticeStore } from "./capacitor-sql-database.js";
import { dbPath, bytes, base64, deferred, tick, fixture } from "./test-support/capacitor-drivers.js";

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
