import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { DatabaseSync as NodeDatabase } from "node:sqlite";
import type { SqlDatabase, SqlParam } from "./sql-database.js";

export async function openNodeSqlDatabase(filePath: string): Promise<SqlDatabase> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const { DatabaseSync } = await import("node:sqlite");
  const db: NodeDatabase = new DatabaseSync(filePath);
  try { db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;"); }
  catch (error) { db.close(); throw error; }

  // One connection queue, for both individual statements and whole transactions.
  // Only awaited work inside the owning async context may bypass the queue.
  let tail: Promise<unknown> = Promise.resolve();
  const scope = new AsyncLocalStorage<{ active: boolean }>();
  function enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
    const result = tail.then(fn);
    tail = result.then(() => undefined, () => undefined);
    return result;
  }
  async function operation<T>(fn: () => T): Promise<T> {
    const owner = scope.getStore();
    if (!owner) return enqueue(fn);
    if (!owner.active) throw new Error("SQLite transaction has already ended.");
    return fn();
  }
  return {
    exec: sql => operation(() => db.exec(sql)),
    run: (sql, params = []) => operation(() => ({ changes: Number(db.prepare(sql).run(...params).changes) })),
    get: <T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []) =>
      operation(() => db.prepare(sql).get(...params) as T | undefined),
    all: <T extends Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []) =>
      operation(() => db.prepare(sql).all(...params) as T[]),
    async transaction<T>(fn: () => Promise<T>): Promise<T> {
      if (scope.getStore()) throw new Error("Nested SQLite transactions are not supported.");
      return enqueue(async () => {
        db.exec("BEGIN IMMEDIATE");
        const owner = { active: true };
        try {
          const result = await scope.run(owner, fn);
          owner.active = false;
          db.exec("COMMIT");
          return result;
        } catch (error) {
          owner.active = false;
          // A failed statement may already have rolled back the transaction.
          // Cleanup must never replace the original error.
          try { db.exec("ROLLBACK"); }
          catch { /* Preserve the original transaction failure. */ }
          throw error;
        }
      });
    },
    async close() {
      if (scope.getStore()) throw new Error("Cannot close SQLite within a transaction.");
      await enqueue(() => db.close());
    },
  };
}
