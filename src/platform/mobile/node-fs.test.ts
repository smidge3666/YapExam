import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Buffer as BrowserBuffer } from "buffer/";
import { mobileResources } from "./generated/mobile-resources.js";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import * as fs from "./shims/node-fs-promises.js";
import { createReadStream } from "./shims/node-fs.js";
import * as path from "./shims/node-path.js";
import { MemoryMobileFsBackend, MOBILE_DATA_ROOT as data, MOBILE_RESOURCES_ROOT as resources } from "./fs-backend.js";
import { appPaths, keyFile, pdfRenderCacheFile, piNativeAuthFile, sessionPdfFile } from "../../app/main/paths.js";
import { SubjectStore } from "../../app/main/subject-store.js";
import { PluginStore } from "../../app/main/plugin-store.js";
import { SessionStore } from "../../app/main/session-store.js";
import { ProviderStore } from "../../app/main/provider-store.js";
import { listSchemas, readSchema, writeSchema, deleteSchema } from "../../app/main/schema-service.js";
import { loadRolePrompt, writeAgentPrompt, restoreAgentPrompt } from "../../app/main/analysis/role-prompt.js";
import { openSessionLog } from "../../app/main/analysis/session-log.js";
import { log } from "../../app/main/logger.js";
import { PdfRenderCache } from "../../app/main/pdf-render-cache.js";
import { PiNativeCredentialStore, ensureNativeDeviceId, nativeDeviceId } from "../../app/main/pi-native-credentials.js";
import { PDF_RENDER_CACHE_SIGNATURE, type PdfRenderCacheKey } from "../../shared/pdf-render-cache.js";

vi.mock("node:fs/promises", () => import("./shims/node-fs-promises.js"));
vi.mock("node:fs", () => import("./shims/node-fs.js"));
vi.mock("node:path", () => import("./shims/node-path.js"));

const paths = appPaths(data);
beforeEach(() => { fs.setMobileFsBackend(new MemoryMobileFsBackend()); });
afterEach(() => { fs.setMobileFsBackend(undefined); vi.restoreAllMocks(); });

describe("mobile filesystem parity", () => {
  it("stores, replaces and reopens custom-provider ciphertext with private permissions and no chmod", async () => {
    const backend = new MemoryMobileFsBackend();
    fs.setMobileFsBackend(backend);
    const id = "a".repeat(32);
    const seal = Buffer.from([1, 2, 3, 4]), replacement = Buffer.from([4, 3, 2, 1]);
    const vault = {
      encrypt: vi.fn().mockResolvedValueOnce({ blob: seal }).mockResolvedValue({ blob: replacement }),
      decrypt: vi.fn().mockResolvedValue({ plaintext: "synthetic-only", shouldReEncrypt: false }),
    };
    const store = new ProviderStore(paths, vault);
    const input = { id: null, label: "Offline fixture", baseUrl: "https://example.invalid/v1", apiKey: "synthetic-only" };
    const key = keyFile(paths, id);
    expect(await store.save(input, id)).toMatchObject({ id, hasKey: true });
    expect([...(await fs.readFile(key) as Uint8Array)]).toEqual([...seal]);
    expect((await fs.stat(key)).mode & 0o777).toBe(0o600);
    await store.save({ ...input, id, apiKey: "synthetic-replacement" }, id);
    expect([...(await fs.readFile(key) as Uint8Array)]).toEqual([...replacement]);
    expect((await fs.stat(key)).mode & 0o777).toBe(0o600);
    expect(await fs.readdir(paths.keysDir)).toEqual([id + ".bin"]);
    const reopened = new ProviderStore(paths, vault);
    await reopened.load();
    expect(reopened.list()[0]).toMatchObject({ id, hasKey: true });
    expect(await reopened.readKey(id)).toBe("synthetic-only");
    expect([...vault.decrypt.mock.calls[0]![0]]).toEqual([...replacement]);
    expect(await fs.readFile(paths.providersFile, "utf8")).not.toContain("synthetic-");
    vault.encrypt.mockResolvedValueOnce({ blob: Buffer.from([9, 9]) });
    vi.spyOn(backend, "rename").mockImplementationOnce(() => { throw new Error("injected rename failure"); });
    await expect(store.save({ ...input, id, label: "Uncommitted" }, id)).rejects.toThrow("injected rename failure");
    expect([...(await fs.readFile(key) as Uint8Array)]).toEqual([...replacement]);
    expect(store.get(id)?.label).toBe("Offline fixture");
    expect(await fs.readdir(paths.keysDir)).toEqual([id + ".bin"]);
  });

  it("matches POSIX path operations on absolute synthetic paths", async () => {
    const node = await vi.importActual<typeof import("node:path")>("node:path");
    const cases = ["", ".", "..", "/", "//", "//foo", "/foo//bar/", "/foo/../bar/.", "foo/../../bar", "foo/.x", "foo/..x", "foo/bar."];
    for (const p of cases) {
      expect(path.normalize(p)).toBe(node.posix.normalize(p));
      expect(path.basename(p)).toBe(node.posix.basename(p));
      expect(path.dirname(p)).toBe(node.posix.dirname(p));
      expect(path.extname(p)).toBe(node.posix.extname(p));
      expect(path.isAbsolute(p)).toBe(node.posix.isAbsolute(p));
    }
    expect(path.relative(data + "/a/b", data + "/c")).toBe(node.posix.relative(data + "/a/b", data + "/c"));
    expect(path.join(data, "/a", "..", "b")).toBe(node.posix.join(data, "/a", "..", "b"));
    expect(path.resolve(data, "a", "../b")).toBe(node.posix.resolve(data, "a", "../b"));
  });

  it("creates a missing mount before children and rejects a non-directory mount", async () => {
    const empty = new MemoryMobileFsBackend(false);
    fs.setMobileFsBackend(empty);
    expect(await fs.mkdir(data, { recursive: true, mode: 0o700 })).toBe(data);
    expect(await fs.mkdir(data, { recursive: true })).toBeUndefined();
    expect((await fs.stat(data)).mode & 0o777).toBe(0o700);
    await fs.mkdir(data + "/null-options", null);
    expect((await fs.stat(data + "/null-options")).isDirectory()).toBe(true);

    fs.setMobileFsBackend(new MemoryMobileFsBackend(false));
    expect(await fs.mkdir(data + "/a/b", { recursive: true })).toBe(data);
    expect((await fs.stat(data + "/a/b")).isDirectory()).toBe(true);

    const bad = new MemoryMobileFsBackend();
    const stat = bad.stat.bind(bad);
    vi.spyOn(bad, "stat").mockImplementation(p => p === data ? { ...stat(p), kind: "file" } : stat(p));
    const mkdir = vi.spyOn(bad, "mkdir");
    fs.setMobileFsBackend(bad);
    await expect(fs.mkdir(data, { recursive: true })).rejects.toMatchObject({ code: "ENOTDIR" });
    await expect(fs.mkdir(data + "/a", { recursive: true })).rejects.toMatchObject({ code: "ENOTDIR" });
    expect(mkdir).not.toHaveBeenCalled();
  });

  it("cannot unregister the backend while a queued operation is pending", async () => {
    const backend = new MemoryMobileFsBackend();
    fs.setMobileFsBackend(backend);
    const pending = fs.stat(data);
    expect(() => fs.setMobileFsBackend(undefined)).toThrow("EBUSY");
    expect(await pending).toMatchObject({ dev: 1 });
    fs.setMobileFsBackend(undefined);
    await expect(fs.stat(data)).rejects.toMatchObject({ code: "ENOSYS" });
    await expect(fs.readdir(resources)).rejects.toMatchObject({ code: "ENOSYS" });
  });

  it("matches every packed resource on disk byte-for-byte with no extra entries", async () => {
    const realFs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const keys: string[] = [];
    for (const folder of ["agents", "schemas"]) {
      const dir = new URL("../../../resources/" + folder + "/", import.meta.url);
      for (const name of (await realFs.readdir(dir)).filter(name => name.endsWith(".md"))) {
        const key = resources + "/" + folder + "/" + name;
        keys.push(key);
        const actual = await realFs.readFile(new URL(name, dir));
        expect(mobileResources[key], key).toBeDefined();
        expect(Buffer.from(mobileResources[key]!, "utf8"), key).toEqual(actual);
        const packed = await fs.readFile(key);
        expect(BrowserBuffer.isBuffer(packed), key).toBe(true);
        expect(Buffer.from(packed), key).toEqual(actual);
      }
    }
    expect(keys).toContain(resources + "/agents/vision.md");
    expect(Object.keys(mobileResources).sort()).toEqual(keys.sort());
  });

  it("confines paths, exposes immutable resources, preserves distinct canonical inode identities", async () => {
    await fs.mkdir(data + "/a", { recursive: true, mode: 0o700 });
    await fs.writeFile(data + "/a/one", "1", { mode: 0o600 });
    await fs.writeFile(data + "/a/two", "2");
    const a = await fs.stat(data + "/a/one");
    expect(a).toMatchObject({ dev: 1, size: 1 });
    expect(a.mode & 0o777).toBe(0o600);
    expect((await fs.lstat(data + "/a/./one")).ino).toBe(a.ino);
    expect((await fs.stat(data + "/a/two")).ino).not.toBe(a.ino);
    expect(await fs.realpath(data + "/a/../a/one")).toBe(data + "/a/one");
    for (const p of ["/etc/passwd", "../outside", data + "/../" + data.slice(1) + "/a/one", data + "/../" + resources.slice(1), data + "/x\\y", data + "/nul\0"]) {
      await expect(fs.stat(p)).rejects.toMatchObject({ code: "EACCES" });
    }
    await expect(fs.stat(data + "/missing")).rejects.toMatchObject({ code: "ENOENT" });
    const bundled = resources + "/agents/vision.md";
    const original = await fs.readFile(bundled, "utf8");
    await expect(fs.writeFile(bundled, "wrong")).rejects.toMatchObject({ code: "EROFS" });
    await expect(fs.rm(bundled, { force: true })).rejects.toMatchObject({ code: "EROFS" });
    await expect(fs.rename(bundled, data + "/a/one")).rejects.toMatchObject({ code: "EROFS" });
    await expect(fs.open(bundled, "r+")).rejects.toMatchObject({ code: "EROFS" });
    expect(await fs.readFile(bundled, "utf8")).toBe(original);
    expect((await fs.readdir(resources, { withFileTypes: true })).filter(x => x.isDirectory()).map(x => x.name).sort()).toEqual(["agents", "schemas"]);
  });

  it("serializes exclusive creates and appends, handles POSIX file positions and atomic replace", async () => {
    const file = data + "/log";
    const race = await Promise.allSettled([fs.open(file, "wx", 0o600), fs.open(file, "wx", 0o600)]);
    expect(race.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(race.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "EEXIST" } });
    const result = race.find(x => x.status === "fulfilled");
    if (result?.status !== "fulfilled") throw new Error("no winner");
    await result.value.writeFile("abc");
    await result.value.writeFile("def");
    await result.value.close();
    await expect(result.value.writeFile("closed")).rejects.toMatchObject({ code: "EBADF" });
    const { O_RDWR, O_CREAT, O_APPEND, O_NONBLOCK, O_NOFOLLOW } = fs.constants;
    const handle = await fs.open(file, O_RDWR | O_CREAT | O_APPEND | O_NONBLOCK | O_NOFOLLOW);
    const target = new Uint8Array(4);
    expect(await handle.read(target, 1, 2, 2)).toMatchObject({ bytesRead: 2 });
    expect([...target]).toEqual([0, 99, 100, 0]);
    await handle.write("g", 0);
    await handle.close();
    expect(await fs.readFile(file, "utf8")).toBe("abcdefg");
    await Promise.all([fs.appendFile(file, "h"), fs.appendFile(file, "i")]);
    expect(await fs.readFile(file, "utf8")).toBe("abcdefghi");
    await fs.writeFile(data + "/temp", "replacement", { flag: "wx" });
    await fs.rename(data + "/temp", file);
    expect(await fs.readFile(file, "utf8")).toBe("replacement");
    await expect(fs.stat(data + "/temp")).rejects.toMatchObject({ code: "ENOENT" });
    await fs.utimes(file, 10, 20);
    expect((await fs.stat(file)).mtimeMs).toBe(20000);
    const bytes = Buffer.alloc(150_000, 0x61);
    await fs.writeFile(data + "/large", bytes);
    const chunks: Uint8Array[] = [];
    for await (const chunk of createReadStream(data + "/large")) {
      expect(BrowserBuffer.isBuffer(chunk)).toBe(true);
      chunks.push(chunk);
    }
    expect(chunks.length).toBeGreaterThan(1);
    expect(Buffer.concat(chunks)).toEqual(bytes);
  });

  it("exercises subject and session stores with distinct and duplicate picked PDFs", async () => {
    const subjects = new SubjectStore(paths), sessions = new SessionStore(paths, subjects);
    const subject = await subjects.create("Chemistry");
    const q = data + "/q.pdf", s = data + "/s.pdf";
    await fs.writeFile(q, "%PDF-1.4\nq");
    await fs.writeFile(s, "%PDF-1.4\ns");
    const question = await sessions.pickPdf("question", async () => q);
    const scheme = await sessions.pickPdf("scheme", async () => s);
    const session = await sessions.create({ subjectId: subject.id, name: "Pair", pdfs: [
      { slot: "question", selectionId: question!.selectionId }, { slot: "scheme", selectionId: scheme!.selectionId },
    ] });
    expect(await fs.readFile(sessionPdfFile(paths, subject.id, session.id, "question"), "utf8")).toBe("%PDF-1.4\nq");
    expect((await sessions.list(subject.id)).map(x => x.id)).toEqual([session.id]);
    expect((await subjects.get(subject.id))?.sessionCount).toBe(1);
    const duplicateA = await sessions.pickPdf("question", async () => q);
    const duplicateB = await sessions.pickPdf("scheme", async () => data + "/./q.pdf");
    await expect(sessions.create({ subjectId: subject.id, name: "Duplicate", pdfs: [
      { slot: "question", selectionId: duplicateA!.selectionId }, { slot: "scheme", selectionId: duplicateB!.selectionId },
    ] })).rejects.toMatchObject({ code: "E_SAME_FILE" });
    await subjects.remove(subject.id);
    expect(await subjects.list()).toEqual([]);
  });

  it("reads packed schemas and role prompts, shadows and restores user overrides", async () => {
    const schemas = await listSchemas(paths, resources);
    const ref = schemas.find(x => x.id === "general");
    expect(ref).toMatchObject({ source: "bundled", language: "en" });
    const bundled = await readSchema(paths, resources, ref!.id);
    const edited = bundled + "\nUser override.\n";
    await writeSchema(paths, resources, ref!.id, edited);
    expect(await readSchema(paths, resources, ref!.id)).toBe(edited);
    expect((await listSchemas(paths, resources)).find(x => x.id === ref!.id)?.source).toBe("user");
    await deleteSchema(paths, resources, ref!.id);
    expect(await readSchema(paths, resources, ref!.id)).toBe(bundled);
    const original = await loadRolePrompt(paths, resources, "vision");
    expect(original.source).toBe("bundled");
    await writeAgentPrompt(paths, "vision", "User override");
    expect(await loadRolePrompt(paths, resources, "vision")).toMatchObject({ text: "User override", source: "user" });
    await restoreAgentPrompt(paths, resources, "vision");
    expect(await loadRolePrompt(paths, resources, "vision")).toEqual(original);
  });

  it("loads the packed Anki prompt and rejects a damaged override until restored", async () => {
    const plugins = new PluginStore(paths, "0.1.0");
    await plugins.setConfig({ enabled: { "core-anki": true } });
    const read = () => plugins.readAgentRolePrompt("core-anki", "cards", resources);
    const original = await read();
    expect(original).toMatchObject({ source: "bundled", text: mobileResources[resources + "/agents/cardmaker.md"] + "\n\n" + mobileResources[resources + "/schemas/anki.md"] });
    await writeAgentPrompt(paths, "cardmaker", "Use short questions.");
    expect(await read()).toMatchObject({ source: "user", text: "Use short questions.\n\n" + mobileResources[resources + "/schemas/anki.md"] });
    await fs.writeFile(data + "/agents/cardmaker.md", new Uint8Array([0xff]));
    await expect(read()).rejects.toThrow();
    await restoreAgentPrompt(paths, resources, "cardmaker");
    expect(await read()).toEqual(original);
  });

  it("appends session logs and authenticates continuation cursors", async () => {
    const subjectId = "a".repeat(32), sessionId = "b".repeat(32);
    const sessionLog = await openSessionLog(paths, subjectId, sessionId);
    try {
      log.info("analysis.task.start", "fixture one", { subjectId, sessionId, pageKey: "q:01" });
      log.info("analysis.task.start", "fixture two", { subjectId, sessionId, pageKey: "q:02" });
      await sessionLog.flush();
      const first = await sessionLog.read(undefined, 1);
      expect(first.rows).toHaveLength(1);
      expect(first.nextCursor).toBeTruthy();
      expect((await sessionLog.read(first.nextCursor!)).rows).toHaveLength(1);
      await expect(sessionLog.read("invalid-cursor")).rejects.toBeDefined();
      expect((await fs.readFile(sessionLog.path, "utf8")).trim().split("\n")).toHaveLength(2);
    } finally { await sessionLog.close(); }
  });

  it("uses chunked source hashes and validates PNG edges in the persistent PDF cache", async () => {
    const subjects = new SubjectStore(paths), sessions = new SessionStore(paths, subjects);
    const subject = await subjects.create("Cache");
    const q = data + "/q.pdf", s = data + "/s.pdf";
    await fs.writeFile(q, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(150_000)]));
    await fs.writeFile(s, "%PDF-1.4\ns");
    const question = await sessions.pickPdf("question", async () => q), scheme = await sessions.pickPdf("scheme", async () => s);
    const session = await sessions.create({ subjectId: subject.id, name: "Cache fixture", pdfs: [
      { slot: "question", selectionId: question!.selectionId }, { slot: "scheme", selectionId: scheme!.selectionId },
    ] });
    const hash = createHash("sha256").update(await fs.readFile(q)).digest("hex");
    const page = { subjectId: subject.id, sessionId: session.id, slot: "question" as const, sha256: hash,
      signature: PDF_RENDER_CACHE_SIGNATURE, pageNumber: 1, rotation: 0 as const };
    const key: PdfRenderCacheKey = { ...page, pixelWidth: 2, pixelHeight: 2 };
    const chunk = (type: string, payload: Buffer) => {
      const bytes = Buffer.alloc(12 + payload.length);
      bytes.writeUInt32BE(payload.length, 0); bytes.write(type, 4, "ascii"); payload.copy(bytes, 8);
      bytes.writeUInt32BE(crc32(bytes.subarray(4, 8 + payload.length)), 8 + payload.length);
      return bytes;
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
    const png = new Uint8Array(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(Buffer.alloc(18))), chunk("IEND", Buffer.alloc(0))])).buffer;
    const fault = vi.fn(), cache = new PdfRenderCache(paths, fault);
    const epoch = (await cache.usage()).epoch;
    expect(await cache.write({ key: { ...key, pixelWidth: 3 }, epoch, bytes: png })).toBe(false);
    expect(await cache.write({ key, epoch, bytes: png })).toBe(true);
    const reopened = new PdfRenderCache(paths, fault);
    const found = await reopened.lookup({ page });
    expect(found.entries).toEqual([{ key, bytes: png.byteLength }]);
    expect(await reopened.read({ key, epoch: found.epoch })).toEqual(png);
    expect(fault).not.toHaveBeenCalled();
    const corrupt = new Uint8Array(png.slice(0)); corrupt[0] = 0;
    await fs.writeFile(pdfRenderCacheFile(paths, key), corrupt);
    expect(await reopened.read({ key, epoch: found.epoch })).toBeNull();
  });

  it("preloads native identity and commits encrypted fixture credentials synchronously", async () => {
    const id = await ensureNativeDeviceId(paths);
    expect(nativeDeviceId(paths)).toBe(id);
    const storage = {
      describe: async () => ({ available: true, weak: false, backend: "kwallet" as const }),
      encrypt: async (text: string) => ({ blob: Buffer.from(text) }),
      decrypt: async (blob: Buffer) => ({ plaintext: blob.toString(), shouldReEncrypt: false }),
    };
    const store = new PiNativeCredentialStore(paths, storage);
    await store.initialize(["fixture"]);
    const credential = { type: "api_key" as const, key: "synthetic-key" };
    await store.modify("fixture", async () => credential);
    expect(await store.read("fixture")).toEqual(credential);
    const info = await fs.stat(piNativeAuthFile(paths, "fixture"));
    expect(info.mode & 0o777).toBe(0o600);
    await store.delete("fixture");
    expect(await store.read("fixture")).toBeUndefined();
  });
});
