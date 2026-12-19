import { expect, it } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { IndexedDbStorage } from "@earendil-works/pi-durable/storage/indexeddb";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { completed, exportDurableIdb, importDurableIdb, readDurableIdbWatermark, result } from "./durable-backup.js";

it("round-trips binary representations, typed rows and allocation watermarks", async () => {
  const factory = new IDBFactory();
  await (await IndexedDbStorage.open("test", { indexedDB: factory })).close(BACKGROUND_CONTEXT);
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
