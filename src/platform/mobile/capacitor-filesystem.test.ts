import { describe, expect, it, vi } from "vitest";
import { createCapacitorMobileDrivers } from "./capacitor-drivers.js";
import { createCapacitorFsBackend } from "./capacitor-fs-backend.js";
import { decodeBase64, encodeBase64 } from "./capacitor-bridge.js";
import { MOBILE_DATA_ROOT, fsError } from "./fs-backend.js";
import * as mobileFs from "./shims/node-fs-promises.js";
import { file, dbPath, bytes, base64, fixture } from "./test-support/capacitor-drivers.js";

describe("Capacitor filesystem and driver assembly", () => {
  it("assembles actual native version and all filesystem operations, preserving bounded binary reads", async () => {
    const f = fixture();
    const sync = { renameSync: vi.fn(() => "") };
    const { fs, appVersion, openPracticeDb } = await createCapacitorMobileDrivers(f.bridge, sync);
    expect(appVersion).toBe("0.1.0");
    expect(await fs.stat(file)).toEqual({ kind: "file", size: 4, mode: 0o600, mtimeMs: 1, ctimeMs: 2 });
    expect(await fs.readdir(MOBILE_DATA_ROOT)).toEqual(["file"]);
    await fs.mkdir(file, 0o700);
    expect(f.rpc.fsMkdir).toHaveBeenCalledWith({ path: file, mode: 0o700 });
    expect(await fs.sha256File!(file)).toBe("a".repeat(64));
    expect(f.rpc.fsSha256).toHaveBeenCalledWith({ path: file });
    f.rpc.fsSha256.mockResolvedValueOnce({ sha256: "bad" });
    await expect(fs.sha256File!(file)).rejects.toMatchObject({ code: "EIO" });
    await expect(fs.sha256File!(file + "/../other")).rejects.toMatchObject({ code: "EACCES" });
    expect(f.rpc.fsSha256).toHaveBeenCalledTimes(2);
    expect(f.rpc.fsReadRange).not.toHaveBeenCalled();
    expect(await fs.readRange!(file, 7, 4)).toEqual(bytes);
    expect(f.rpc.fsReadRange).toHaveBeenCalledWith({ path: file, offset: 7, length: 4 });
    expect(f.rpc.fsReadFile).not.toHaveBeenCalled();
    expect(await fs.readFile(file)).toEqual(bytes);
    await fs.writeFile(file, bytes, 0o600);
    expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file, bytes: base64, mode: 0o600 });
    await fs.rename(file, file + "2");
    expect(f.rpc.fsRename).toHaveBeenCalledWith({ from: file, to: file + "2" });
    fs.renameSync!(file, file + "3");
    expect(sync.renameSync).toHaveBeenCalledWith(file, file + "3");
    expect(f.rpc.fsRename).toHaveBeenCalledTimes(1);
    await fs.rm(file, true);
    expect(f.rpc.fsRm).toHaveBeenCalledWith({ path: file, recursive: true });
    await fs.utimes(file, 10, 20);
    expect(f.rpc.fsUtimes).toHaveBeenCalledWith({ path: file, atimeMs: 10, mtimeMs: 20 });
    const db = await openPracticeDb(dbPath);
    expect(f.rpc.sqliteOpen).toHaveBeenCalledWith({ path: dbPath });
    await db.close();
  });

  it("masks POSIX file-type bits in shim copyFile, writeFile and mkdir", async () => {
    const f = fixture({
      fsStat: async ({ path }) => {
        if (path !== file) throw fsError("ENOENT");
        return { kind: "file", size: bytes.length, mode: 0o600, mtimeMs: 1, ctimeMs: 2 };
      },
    });
    mobileFs.setMobileFsBackend(createCapacitorFsBackend(f.bridge));
    try {
      await mobileFs.copyFile(file, file + "-copy");
      expect(f.rpc.fsCopyFile).toHaveBeenCalledWith({ from: file, to: file + "-copy", mode: 0o600 });
      expect(f.rpc.fsReadFile).not.toHaveBeenCalled();
      expect(f.rpc.fsWriteFile).not.toHaveBeenCalled();
      f.rpc.fsCopyFile.mockRejectedValueOnce(fsError("ENOSPC"));
      await expect(mobileFs.copyFile(file, file + "-copy")).rejects.toMatchObject({ code: "ENOSPC" });
      expect(f.rpc.fsReadFile).not.toHaveBeenCalled();
      await mobileFs.writeFile(file, bytes);
      expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file, bytes: base64, mode: 0o600 });
      await mobileFs.writeFile(file + "-new", bytes, { mode: 0o100640 });
      expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file + "-new", bytes: base64, mode: 0o640 });
      await mobileFs.mkdir(file + "-dir", { mode: 0o040700 });
      expect(f.rpc.fsMkdir).toHaveBeenCalledWith({ path: file + "-dir", mode: 0o700 });
    } finally {
      mobileFs.setMobileFsBackend(undefined);
    }
  });

  it("rejects invalid modes before dispatch and masks all accepted permission bits", async () => {
    const f = fixture();
    const fs = createCapacitorFsBackend(f.bridge);
    for (const mode of [-1, 0.5, NaN, Infinity, 0o200000, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(fs.mkdir(file, mode)).rejects.toMatchObject({ code: "EINVAL" });
      await expect(fs.writeFile(file, bytes, mode)).rejects.toMatchObject({ code: "EINVAL" });
    }
    expect(f.rpc.fsMkdir).not.toHaveBeenCalled();
    expect(f.rpc.fsWriteFile).not.toHaveBeenCalled();
    await fs.mkdir(file, 0o177777);
    expect(f.rpc.fsMkdir).toHaveBeenCalledWith({ path: file, mode: 0o777 });
    await fs.writeFile(file, bytes, 0o100000);
    expect(f.rpc.fsWriteFile).toHaveBeenCalledWith({ path: file, bytes: base64, mode: 0 });
  });

  it.each(["ENOENT", "EEXIST", "EACCES", "ENOTDIR", "EISDIR"])("preserves %s without exposing native messages", async code => {
    const f = fixture({ fsStat: async () => { throw { code, message: "private native path" }; } });
    await expect(createCapacitorFsBackend(f.bridge).stat(file)).rejects.toMatchObject({ code, message: code });
  });

  it("rejects traversal and invalid range without dispatch and fails closed on sync rename", async () => {
    const f = fixture();
    const fs = createCapacitorFsBackend(f.bridge);
    await expect(fs.stat(MOBILE_DATA_ROOT + "/../escape")).rejects.toMatchObject({ code: "EACCES" });
    await expect(fs.readRange!(file, -1, 4)).rejects.toMatchObject({ code: "EINVAL" });
    expect(f.rpc.fsStat).not.toHaveBeenCalled();
    expect(f.rpc.fsReadRange).not.toHaveBeenCalled();
    expect(() => fs.renameSync!(file, file + "2")).toThrow(expect.objectContaining({ code: "ENOSYS" }));
    expect(() => createCapacitorFsBackend(f.bridge, { renameSync: () => "EACCES" }).renameSync!(file, file + "2")).toThrow(expect.objectContaining({ code: "EACCES" }));
    expect(() => createCapacitorFsBackend(f.bridge, { renameSync: () => { throw Error("native"); } }).renameSync!(file, file + "2")).toThrow(expect.objectContaining({ code: "EACCES" }));
    expect(f.rpc.fsRename).not.toHaveBeenCalled();
  });

  it("handles base64 for larger binary data without stack overflow", () => {
    const large = Uint8Array.from({ length: 200000 }, (_, i) => i % 256);
    expect(decodeBase64(encodeBase64(large))).toEqual(large);
    const descriptor = Object.getOwnPropertyDescriptor(Uint8Array.prototype, "toBase64");
    if (descriptor) Object.defineProperty(Uint8Array.prototype, "toBase64", { value: undefined });
    try {
      for (const n of [0, 1, 2, 3, 0x6000, 0x6001, 199999]) {
        const view = large.subarray(1, n + 1);
        expect(encodeBase64(view)).toBe(Buffer.from(view).toString("base64"));
      }
    } finally {
      if (descriptor) Object.defineProperty(Uint8Array.prototype, "toBase64", descriptor);
    }
  });
});
