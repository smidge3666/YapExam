/// <reference path="../../plugins/core/anki/sql.d.ts" />
import init from "sql.js/dist/sql-wasm-browser.js";
import wasm from "sql.js/dist/sql-wasm-browser.wasm?url&inline";
import type { SqlDatabase, SqlParam } from "../../app/main/sql-database.js";
import type { MobileFsBackend } from "../mobile/fs-backend.js";
import { dirname } from "../mobile/shims/node-path.js";

// bootstrapMobileApp serializes all public PracticeStore operations around this connection.
export async function openPractice(fs: MobileFsBackend, path: string): Promise<SqlDatabase> {
  try { await fs.mkdir(dirname(path), 0o700); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const SQL = await init({ wasmBinary: Uint8Array.from(atob(wasm.split(",")[1]!), c => c.charCodeAt(0)) });
  let saved: Uint8Array | undefined;
  try { saved = await fs.readFile(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  let db = new SQL.Database(saved);
  configure();
  let active = false;
  let dirty = false;
  function configure() { db.run("PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;"); }
  async function persist() {
    if (active || !dirty) return;
    try {
      const data = db.export();
      configure(); // sql.js reopens the connection on export, resetting pragmas.
      await fs.writeFile(path, data, 0o600);
      saved = data;
    } catch (error) {
      db.close();
      db = new SQL.Database(saved);
      configure();
      throw error;
    } finally { dirty = false; }
  }
  function query<T>(sql: string, params: readonly SqlParam[] = [], single = false): T[] {
    const statement = db.prepare(sql, [...params]);
    const rows: T[] = [];
    try {
      while (statement.step()) {
        rows.push(statement.getAsObject() as T);
        if (single) break;
      }
    } finally { statement.free(); }
    return rows;
  }
  return {
    async exec(sql) {
      db.run(sql);
      // Only skip the export when the entire batch configures this connection.
      const connectionPragma = /^PRAGMA\s+(foreign_keys|journal_mode|synchronous|secure_delete)\s*(=\s*\w+)?$/i;
      if (sql.split(";").every(part => !part.trim() || connectionPragma.test(part.trim()))) return;
      dirty = true;
      await persist();
    },
    async run(sql, params = []) {
      db.run(sql, [...params]);
      const changes = db.getRowsModified();
      dirty = true;
      await persist();
      return { changes };
    },
    async get<T>(sql: string, params?: readonly SqlParam[]) { return query<T>(sql, params, true)[0]; },
    async all<T>(sql: string, params?: readonly SqlParam[]) { return query<T>(sql, params); },
    async transaction(fn) {
      if (active) throw new Error("Nested Practice transaction.");
      db.run("BEGIN IMMEDIATE");
      active = true;
      let result;
      try {
        result = await fn();
        db.run("COMMIT");
      } catch (error) {
        dirty = false;
        try { db.run("ROLLBACK"); } catch { /* SQLite may have already rolled back. */ }
        throw error;
      } finally { active = false; }
      await persist();
      return result;
    },
    async close() { db.close(); },
  };
}
