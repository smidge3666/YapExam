import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DEEPGRAM_PROFILES, type DeepgramProfile } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";
import { ensureDir, newId, readJson, writeJsonAtomic } from "../fs.js";
import type { AppPaths } from "../paths.js";
import type * as Storage from "../safe-storage.js";
import { VoiceFault } from "./voice-config.js";

type Vault = Pick<typeof Storage, "describeSafeStorage" | "encryptKey" | "decryptKey">;
const TEST_URL = "https://api.deepgram.com/v1/auth/token";
const TEST_TIMEOUT_MS = 10_000;

/** Serialize rotation, replacement and removal. No operation returns a secret or a raw IO error. */
export class DeepgramCredentials {
  private tail: Promise<void> = Promise.resolve();
  private readonly blob: string;
  private readonly settings: string;
  constructor(
    private paths: AppPaths,
    private vault: Vault,
    private request: typeof fetch = fetch,
    private inUse: () => boolean = () => false,
  ) {
    this.blob = join(paths.keysDir, "deepgram-stt.bin");
    this.settings = join(paths.userData, "deepgram-settings.json");
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn);
    this.tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  private async store(plaintext: string) {
    const { blob } = await this.vault.encryptKey(plaintext);
    await ensureDir(this.paths.keysDir);
    const temp = `${this.blob}.${newId()}.tmp`;
    try {
      await writeFile(temp, blob, { mode: 0o600, flag: "wx" });
      await rename(temp, this.blob);
    } finally {
      await rm(temp, { force: true });
    }
  }
  status() {
    return this.serial(async () => {
      try {
        const configured = await stat(this.blob).then(
          (s) => s.isFile(),
          (e) => {
            if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
            throw e;
          },
        );
        const { available, weak } = await this.vault.describeSafeStorage();
        const { sttProfile } = await readJson<{ sttProfile: DeepgramProfile | null }>(this.settings, {
          sttProfile: null,
        });
        if (sttProfile !== null && !DEEPGRAM_PROFILES.includes(sttProfile)) throw new Error();
        return { configured, storageAvailable: available, weakStorage: weak, sttProfile };
      } catch {
        throw appError(E.INTERNAL, "Cannot read Deepgram settings.");
      }
    });
  }
  save(credential: unknown) {
    return this.serial(async () => {
      if (this.inUse()) throw appError(E.ANSWER_BUSY, "Stop recording before replacing the credential.");
      if (
        typeof credential !== "string" ||
        !/^[\x21-\x7e]{1,4096}$/.test(credential) ||
        /\s/.test(credential)
      )
        throw appError(E.INVALID, "Enter a nonempty, single-line credential.");
      try {
        await this.store(credential);
      } catch {
        throw appError(
          E.KEY_STORE_UNAVAILABLE,
          "Could not encrypt and save the Deepgram credential. Check OS storage.",
        );
      }
      return { configured: true };
    });
  }
  remove() {
    return this.serial(async () => {
      if (this.inUse()) throw appError(E.ANSWER_BUSY, "Stop recording before removing the credential.");
      try {
        await rm(this.blob, { force: true });
      } catch {
        throw appError(E.INTERNAL, "Could not remove the Deepgram credential.");
      }
      return { configured: false };
    });
  }
  setProfile(profile: unknown) {
    return this.serial(async () => {
      if (this.inUse()) throw appError(E.ANSWER_BUSY, "Stop recording before changing the transcription profile.");
      const sttProfile = DEEPGRAM_PROFILES.find((p) => p === profile);
      if (!sttProfile) throw appError(E.INVALID, "Select a supported transcription profile.");
      try {
        await writeJsonAtomic(this.settings, { sttProfile });
      } catch {
        throw appError(E.INTERNAL, "Could not save the transcription profile.");
      }
      return { sttProfile };
    });
  }
  /** Main-only, never call from a value-returning IPC handler. */
  forStream(): Promise<{ profile: DeepgramProfile; credential: string }> {
    return this.serial(async () => {
      const { sttProfile } = await readJson<{ sttProfile: unknown }>(this.settings, { sttProfile: null }).catch(() => ({ sttProfile: null }));
      const profile = DEEPGRAM_PROFILES.find(p => p === sttProfile);
      if (!profile) throw new VoiceFault(E.VOICE_PROFILE);
      try {
        const decrypted = await this.vault.decryptKey(await readFile(this.blob));
        if (decrypted.shouldReEncrypt) await this.store(decrypted.plaintext);
        return { profile, credential: decrypted.plaintext };
      } catch { throw new VoiceFault(E.VOICE_AUTH); }
    });
  }
  test() {
    return this.serial(async () => {
      let plaintext: string;
      try {
        const decrypted = await this.vault.decryptKey(await readFile(this.blob));
        plaintext = decrypted.plaintext;
        if (decrypted.shouldReEncrypt) await this.store(plaintext);
      } catch {
        throw appError(E.KEY_STORE_UNAVAILABLE, "Save an accessible Deepgram credential before testing.");
      }
      let status: number;
      try {
        const reply = await this.request(TEST_URL, {
          method: "GET",
          headers: { Authorization: `Token ${plaintext}` },
          redirect: "error",
          signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
        });
        status = reply.status;
        await reply.body?.cancel();
      } catch {
        throw appError(E.PROVIDER_ERROR, "Deepgram authentication endpoint could not be reached.", {
          retryable: true,
        });
      }
      if (status < 200 || status >= 300)
        throw appError(
          E.PROVIDER_ERROR,
          status === 401 || status === 403
            ? "Deepgram rejected the credential."
            : "Deepgram authentication check failed.",
          { retryable: status === 429 || status >= 500 },
        );
      return { authenticated: true as const };
    });
  }
}
