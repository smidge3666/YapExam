import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openNodeSqlDatabase } from "./sql-database-node.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe("Node SQLite adapter", () => {
  it("serializes entire async transactions and standalone operations in arrival order", async () => {
    const db = await openNodeSqlDatabase(join(await trackTempDir("sql-adapter-"), "db.sqlite"));
    try {
      await db.exec("CREATE TABLE entries (value TEXT NOT NULL)");
      const gate = deferred();
      const entered = deferred();
      const values = async () => (await db.all<{value: string}>("SELECT value FROM entries ORDER BY rowid")).map(row => row.value);
      const first = db.transaction(async () => {
        await db.run("INSERT INTO entries VALUES (?)", ["first-start"]);
        entered.resolve();
        await gate.promise;
        expect(await values()).toEqual(["first-start"]);
        await db.run("INSERT INTO entries VALUES (?)", ["first-end"]);
      });
      await entered.promise;
      const outsideRead = values();
      const outsideWrite = db.run("INSERT INTO entries VALUES (?)", ["outside"]);
      const second = db.transaction(async () => {
        expect(await values()).toEqual(["first-start", "first-end", "outside"]);
        await db.run("INSERT INTO entries VALUES (?)", ["second"]);
      });
      gate.resolve();
      await first;
      expect(await outsideRead).toEqual(["first-start", "first-end"]);
      expect(await outsideWrite).toEqual({ changes: 1 });
      await second;
      expect(await values()).toEqual(["first-start", "first-end", "outside", "second"]);
    } finally { await db.close(); }
  });

  it("rolls back only the failed transaction and keeps queued work usable", async () => {
    const db = await openNodeSqlDatabase(join(await trackTempDir("sql-adapter-rollback-"), "db.sqlite"));
    try {
      await db.exec("CREATE TABLE entries (value TEXT NOT NULL UNIQUE)");
      const failed = db.transaction(async () => {
        await db.run("INSERT INTO entries VALUES (?)", ["rollback"]);
        await db.run("INSERT INTO entries VALUES (?)", ["rollback"]);
      });
      const queued = db.run("INSERT INTO entries VALUES (?)", ["committed"]);
      await expect(failed).rejects.toThrow(/UNIQUE/);
      await queued;
      expect(await db.all("SELECT value FROM entries")).toEqual([{value: "committed"}]);
      await expect(db.transaction(() => db.transaction(async () => {}))).rejects.toThrow(/Nested/);
      expect(await db.get("SELECT count(*) AS n FROM entries")).toEqual({n: 1});
    } finally { await db.close(); }
  });

  it("preserves the original constraint error when SQLite rolls back automatically", async () => {
    const db = await openNodeSqlDatabase(join(await trackTempDir("sql-adapter-auto-rollback-"), "db.sqlite"));
    try {
      await db.exec("CREATE TABLE entries (value TEXT NOT NULL UNIQUE)");
      const failed = db.transaction(async () => {
        await db.run("INSERT INTO entries VALUES (?)", ["rollback"]);
        await db.run("INSERT OR ROLLBACK INTO entries VALUES (?)", ["rollback"]);
      });
      const queued = db.transaction(async () => {
        await db.run("INSERT INTO entries VALUES (?)", ["committed"]);
      });
      await expect(failed).rejects.toThrow(/UNIQUE constraint failed/);
      await queued;
      expect(await db.all("SELECT value FROM entries")).toEqual([{value: "committed"}]);
    } finally { await db.close(); }
  });

  it("rejects detached operations after the owning transaction ends", async () => {
    const db = await openNodeSqlDatabase(join(await trackTempDir("sql-adapter-detached-"), "db.sqlite"));
    try {
      await db.exec("CREATE TABLE entries (value TEXT NOT NULL)");
      const gate = deferred();
      let detached!: Promise<{ changes: number }>;
      await db.transaction(async () => {
        await db.run("INSERT INTO entries VALUES (?)", ["committed"]);
        detached = gate.promise.then(() => db.run("INSERT INTO entries VALUES (?)", ["detached"]));
      });
      const rejection = expect(detached).rejects.toThrow(/transaction has already ended/);
      await db.transaction(async () => {
        gate.resolve();
        await rejection;
        await db.run("INSERT INTO entries VALUES (?)", ["next"]);
      });
      expect(await db.all("SELECT value FROM entries ORDER BY rowid")).toEqual([{value: "committed"}, {value: "next"}]);
    } finally { await db.close(); }
  });
});
