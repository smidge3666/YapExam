import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT as root } from "../mobile/fs-backend.js";
import { installSample } from "./sample.js";

const subjects = root + "/subjects";
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
});
afterEach(() => vi.unstubAllGlobals());

it("installs into a fresh workspace and refuses to replace a non-empty library", async () => {
  const fs = new MemoryMobileFsBackend();
  const id = await installSample(fs);
  expect(fs.readdir(subjects)).toEqual([id]);
  expect(fs.readdir(root)).toEqual(["subjects"]);
  const databases = await indexedDB.databases();
  expect(databases).toHaveLength(1);
  await expect(installSample(fs)).rejects.toThrow("Library already in use");
  expect(await indexedDB.databases()).toEqual(databases);
  expect(fs.readdir(subjects)).toEqual([id]);
});

it.each(["writeFile", "rename"] as const)("cleans staging and the imported database after %s failure", async operation => {
  const fs = new MemoryMobileFsBackend();
  vi.spyOn(fs, operation).mockImplementationOnce(() => { throw new Error("storage full"); });
  await expect(installSample(fs)).rejects.toThrow("storage full");
  expect(fs.readdir(root)).toEqual(["subjects"]);
  expect(fs.readdir(subjects)).toEqual([]);
  expect(await indexedDB.databases()).toEqual([]);
});

it("rechecks the library before publication without disturbing a concurrent subject", async () => {
  const fs = new MemoryMobileFsBackend();
  const list = fs.readdir.bind(fs);
  const read = vi.spyOn(fs, "readdir");
  read.mockImplementationOnce(path => list(path)).mockImplementationOnce(path => {
    fs.mkdir(subjects + "/other", 0o700);
    return list(path);
  });
  await expect(installSample(fs)).rejects.toThrow("Library already in use");
  expect(fs.readdir(subjects)).toEqual(["other"]);
  expect(await indexedDB.databases()).toEqual([]);
});
