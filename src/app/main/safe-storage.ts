/**
 * Key encryption via Electron `safeStorage` (spec §20, docs/architecture.md, “Providers, schemas and shell”).
 *
 * Three rules this module exists to enforce:
 *   1. Use the **async** API. The sync one is deprecated in Electron 45.
 *   2. Never claim protection that does not exist. On Linux without a keyring,
 *      `safeStorage` falls back to `basic_text` — a hardcoded password. That is
 *      reported as `weak: true` and the UI warns.
 *   3. Honour `shouldReEncrypt`, so a rotated keyring key re-encrypts on next save.
 */

import { safeStorage } from "electron";
import type { SafeStorageInfo } from "@shared/types.js";

type Backend = SafeStorageInfo["backend"];

function readBackend(): Backend {
  if (process.platform !== "linux") return "not_linux";
  try {
    return safeStorage.getSelectedStorageBackend() as Backend;
  } catch {
    return "unknown";
  }
}

export async function describeSafeStorage(): Promise<SafeStorageInfo> {
  const available = await safeStorage.isAsyncEncryptionAvailable();
  const backend = readBackend();
  // `basic_text` encrypts with a hardcoded password: obfuscation, not protection.
  const weak = !available || backend === "basic_text";
  return { available, backend, weak };
}

export interface EncryptedKey {
  readonly blob: Buffer;
}

export async function encryptKey(plaintext: string): Promise<EncryptedKey> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw Object.assign(new Error("OS key storage is unavailable"), {
      code: "E_KEY_STORE_UNAVAILABLE",
    });
  }
  return { blob: await safeStorage.encryptStringAsync(plaintext) };
}

export interface DecryptedKey {
  readonly plaintext: string;
  /** True when the keyring rotated and the blob should be re-encrypted and saved. */
  readonly shouldReEncrypt: boolean;
}

export async function decryptKey(blob: Buffer): Promise<DecryptedKey> {
  const result = await safeStorage.decryptStringAsync(blob);
  return { plaintext: result.result, shouldReEncrypt: result.shouldReEncrypt };
}
