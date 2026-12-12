import type { SqlDatabase, SqlParam } from "../../app/main/sql-database.js";
import { decodeBase64, encodeBase64, type CapacitorBridge, type WireSqlRow, type WireSqlValue } from "./capacitor-bridge.js";
import { canonicalMobilePath, resourcePath, fsError } from "./fs-backend.js";

function params(values: readonly SqlParam[]): WireSqlValue[] {
  return values.map(value => value instanceof Uint8Array ? { __blob: encodeBase64(value) } : value);
}

function decodeRow<T extends Record<string, unknown>>(row: WireSqlRow): T {
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, value !== null && typeof value === "object" ? decodeBase64(value.__blob) : value])) as T;
}

/** WebView has no async-local context. The mobile PracticeStore entry boundary
 * serializes its methods (including standalone reads) so the only operations
 * admitted during a transaction are from its owning store invocation. */
export async function openCapacitorSqlDatabase(bridge: CapacitorBridge, path: string): Promise<SqlDatabase> {
  if (canonicalMobilePath(path) !== path || resourcePath(path)) throw fsError("EACCES");
  const { id } = await bridge.sqliteOpen({ path });
  const connection = { id };
  let tail: Promise<unknown> = Promise.resolve();
  let transactionActive = false;
  let closed = false;

  function queue<T>(fn: () => Promise<T>): Promise<T> {
    const next = tail.then(fn);
    tail = next.then(() => undefined, () => undefined);
    return next;
  }
  function checkOpen(): void {
    if (closed) throw new Error("SQLite connection is closed.");
  }
  function operation<T>(fn: () => Promise<T>): Promise<T> {
    const run = async () => { checkOpen(); return fn(); };
    return transactionActive ? run() : queue(run);
  }

  return {
    exec: sql => operation(() => bridge.sqliteExec({ id, sql })),
    run: (sql, values = []) => operation(() => bridge.sqliteRun({ id, sql, params: params(values) })),
    get: <T extends Record<string, unknown>>(sql: string, values: readonly SqlParam[] = []) =>
      operation(async () => {
        const { row } = await bridge.sqliteGet({ id, sql, params: params(values) });
        return row === null ? undefined : decodeRow<T>(row);
      }),
    all: <T extends Record<string, unknown>>(sql: string, values: readonly SqlParam[] = []) =>
      operation(async () => (await bridge.sqliteAll({ id, sql, params: params(values) })).rows.map(decodeRow<T>)),
    transaction: async fn => {
      // In a WebView we cannot distinguish a nested callback from an unrelated
      // caller. The serialized PracticeStore boundary owns transaction admission.
      if (transactionActive) throw new Error("Nested SQLite transactions are not supported.");
      return queue(async () => {
        checkOpen();
        await bridge.sqliteBeginTransaction(connection);
        transactionActive = true;
        try {
          const result = await fn();
          transactionActive = false;
          await bridge.sqliteCommitTransaction(connection);
          return result;
        } catch (error) {
          transactionActive = false;
          try { await bridge.sqliteRollbackTransaction(connection); } catch { /* Preserve original failure. */ }
          throw error;
        }
      });
    },
    close: () => queue(async () => {
      if (closed) return;
      closed = true;
      await bridge.sqliteClose(connection);
    }),
  };
}

/** Reserve the Practice store at its public-call boundary. Calls made by its
 * methods on the original receiver stay in that invocation, not a second
 * queued invocation. This avoids trying to emulate Node AsyncLocalStorage
 * with a global promise patch in a browser. */
export function serializePracticeStore<T extends object>(store: T): T {
  let tail: Promise<unknown> = Promise.resolve();
  return new Proxy(store, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function" || key === "constructor") return value;
      return (...args: unknown[]) => {
        const next = tail.then(() => Reflect.apply(value, target, args));
        tail = next.then(() => undefined, () => undefined);
        return next;
      };
    },
  });
}
