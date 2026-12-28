import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT } from "../mobile/fs-backend.js";
import { openPractice } from "./practice.js";

vi.mock("sql.js/dist/sql-wasm-browser.wasm?url&inline", () => ({
  default: "data:application/wasm;base64," + readFileSync("node_modules/sql.js/dist/sql-wasm-browser.wasm").toString("base64"),
}));

const path = MOBILE_DATA_ROOT + "/practice/practice.sqlite";

it("configures foreign keys immediately and only exports batches with persistent changes", async () => {
  const fs = new MemoryMobileFsBackend();
  const write = vi.spyOn(fs, "writeFile");
  const db = await openPractice(fs, path);
  try {
    expect(await db.get("PRAGMA foreign_keys")).toEqual({ foreign_keys: 1 });
    await db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;");
    expect(write).not.toHaveBeenCalled();
    await db.exec("PRAGMA foreign_keys=ON; PRAGMA user_version=5;");
    expect(write).toHaveBeenCalledOnce();
    expect(await db.get("PRAGMA foreign_keys")).toEqual({ foreign_keys: 1 });
  } finally { await db.close(); }
});

it("commits once, preserves errors after SQLite rollback and restores the last durable state on write failure", async () => {
  const fs = new MemoryMobileFsBackend();
  const db = await openPractice(fs, path);
  const select = "SELECT id FROM cards";
  try {
    const write = vi.spyOn(fs, "writeFile");
    await db.transaction(async () => {
      await db.exec("CREATE TABLE cards(id INTEGER PRIMARY KEY)");
      await db.run("INSERT INTO cards VALUES (?)", [1]);
      expect(write).not.toHaveBeenCalled();
    });
    expect(write).toHaveBeenCalledOnce();
    for (const rolledBack of [false, true]) {
      const error = new Error("original");
      await expect(db.transaction(async () => {
        await db.run("INSERT INTO cards VALUES (2)");
        if (rolledBack) await db.exec("ROLLBACK");
        throw error;
      })).rejects.toBe(error);
      expect(await db.all(select)).toEqual([{ id: 1 }]);
    }
    expect(write).toHaveBeenCalledOnce();
    write.mockImplementationOnce(() => { throw new Error("storage full"); });
    await expect(db.transaction(() => db.run("INSERT INTO cards VALUES (3)"))).rejects.toThrow("storage full");
    expect(await db.all(select)).toEqual([{ id: 1 }]);
    expect(await db.get("PRAGMA foreign_keys")).toEqual({ foreign_keys: 1 });
  } finally { await db.close(); }
  const reopened = await openPractice(fs, path);
  try { expect(await reopened.all(select)).toEqual([{ id: 1 }]); }
  finally { await reopened.close(); }
});
