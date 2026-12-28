import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";
import { MOBILE_DATA_ROOT as root } from "../mobile/fs-backend.js";
import { openWorkspace } from "./workspace.js";

afterEach(() => vi.unstubAllGlobals());

it("reopens durable files, reads ranges and preserves both sides of failed replacements", async () => {
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const factory = new IDBFactory();
  const fs = await openWorkspace(factory);
  await fs.mkdir(root, 0o700);
  for (const name of ["paper", "other"]) {
    await fs.mkdir(root + "/" + name, 0o700);
    await fs.writeFile(root + "/" + name + "/q.pdf", Uint8Array.of(1, 2, 3), 0o600);
  }
  await expect(fs.rename(root + "/paper", root + "/other")).rejects.toMatchObject({ code: "ENOTEMPTY" });
  await fs.rename(root + "/paper", root + "/new");
  const reopened = await openWorkspace(factory);
  expect(await reopened.readdir(root)).toEqual(["new", "other"]);
  expect(await reopened.readRange!(root + "/new/q.pdf", 1, 2)).toEqual(Uint8Array.of(2, 3));
  await fs.rename(root + "/new/q.pdf", root + "/other/q.pdf");
  await fs.rm(root + "/other", true);
  expect(await fs.readdir(root)).toEqual(["new"]);
  await expect(fs.stat(root + "/other/q.pdf")).rejects.toMatchObject({ code: "ENOENT" });
});

it("never commits credentials, provider metadata or staged picks to IndexedDB", async () => {
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  const factory = new IDBFactory();
  const fs = await openWorkspace(factory);
  await fs.mkdir(root, 0o700);
  for (const name of ["keys", "pi-native-auth"]) await fs.mkdir(root + "/" + name, 0o700);
  for (const path of ["keys/key.bin", "providers.json", "pi-native-auth/openai.json", "picker-file.pdf"]) {
    await fs.writeFile(root + "/" + path + ".tmp", Uint8Array.of(1), 0o600);
    fs.renameSync!(root + "/" + path + ".tmp", root + "/" + path);
    expect(await fs.readFile(root + "/" + path)).toEqual(Uint8Array.of(1));
    await expect(fs.rename(root + "/" + path, root + "/leak")).rejects.toMatchObject({ code: "EXDEV" });
  }
  const next = await openWorkspace(factory);
  expect(await next.readdir(root)).toEqual([]);
  await expect(next.readFile(root + "/providers.json")).rejects.toMatchObject({ code: "ENOENT" });
  await expect(next.writeFile(root + "/../outside", Uint8Array.of(1), 0o600)).rejects.toMatchObject({ code: "EACCES" });
});
