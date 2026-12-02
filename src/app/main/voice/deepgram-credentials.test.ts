import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { DeepgramCredentials } from "./deepgram-credentials.js";

const secret = "synthetic-canary-not-a-service-credential";
async function fixture() {
  const paths = appPaths(await trackTempDir("spm-deepgram-"));
  const vault = {
    describeSafeStorage: vi.fn(async () => ({ available: true, weak: true, backend: "basic_text" as const })),
    encryptKey: vi.fn(async (_text: string) => ({ blob: Buffer.from("opaque") })),
    decryptKey: vi.fn(async (_blob: Buffer) => ({ plaintext: secret, shouldReEncrypt: true })),
  };
  const request = vi.fn<typeof fetch>().mockImplementation(async () => new Response("private body"));
  return { paths, vault, request, store: new DeepgramCredentials(paths, vault, request) };
}
it("explicit selection, encrypted write-only CRUD, weak warning and no implicit probes", async () => {
  const { store, paths, vault, request } = await fixture();
  expect(await store.status()).toEqual({
    configured: false,
    sttProfile: null,
    storageAvailable: true,
    weakStorage: true,
  });
  await expect(store.setProfile("invented")).rejects.toMatchObject({ code: "E_INVALID" });
  await store.setProfile("nova-3-multilingual");
  for (const v of [secret, secret + "2"]) expect(await store.save(v)).toEqual({ configured: true });
  expect(await new DeepgramCredentials(paths, vault, request).status()).toMatchObject({
    configured: true,
    sttProfile: "nova-3-multilingual",
  });
  const file = join(paths.keysDir, "deepgram-stt.bin");
  expect(await readFile(file, "utf8")).toBe("opaque");
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await readFile(join(paths.userData, "deepgram-settings.json"), "utf8")).not.toContain(secret);
  expect(request).not.toHaveBeenCalled();
  expect(await store.test()).toEqual({ authenticated: true });
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "https://api.deepgram.com/v1/auth/token",
    expect.objectContaining({
      method: "GET",
      redirect: "error",
      headers: { Authorization: `Token ${secret}` },
      signal: expect.any(AbortSignal),
    }),
  );
  expect(vault.encryptKey).toHaveBeenCalledTimes(3); // re-encrypt on rotation
  await store.remove();
  expect((await store.status()).configured).toBe(false);
  await expect(store.test()).rejects.toMatchObject({ code: "E_KEY_STORE_UNAVAILABLE" });
  expect(request).toHaveBeenCalledTimes(1);
});
it("unavailable vault, unsafe requests, provider bodies and upstream errors cannot echo secrets", async () => {
  const { store, paths, request, vault } = await fixture();
  const safeFailure = async (p: Promise<unknown>, code: string) => {
    await expect(p).rejects.toMatchObject({ code, detail: null });
    await p.catch((e) => expect(JSON.stringify(e)).not.toContain(secret));
  };
  for (const bad of [null, {}, "", `${secret}\n`, `${secret} x`, "a".repeat(4097)])
    await safeFailure(store.save(bad), "E_INVALID");
  vault.encryptKey.mockRejectedValueOnce(new Error(secret));
  await safeFailure(store.save(secret), "E_KEY_STORE_UNAVAILABLE");
  expect((await store.status()).configured).toBe(false);
  await store.save(secret);
  const before = await readFile(join(paths.keysDir, "deepgram-stt.bin"));
  vault.encryptKey.mockRejectedValueOnce(new Error(secret));
  await safeFailure(store.save(secret + "2"), "E_KEY_STORE_UNAVAILABLE");
  expect(await readFile(join(paths.keysDir, "deepgram-stt.bin"))).toEqual(before);
  for (const status of [401, 403, 429, 503]) {
    request.mockResolvedValueOnce(new Response(secret, { status }));
    await safeFailure(store.test(), "E_PROVIDER_ERROR");
  }
  request.mockRejectedValueOnce(new Error(secret));
  await safeFailure(store.test(), "E_PROVIDER_ERROR");
});
