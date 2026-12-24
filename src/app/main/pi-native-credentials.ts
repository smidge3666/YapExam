import { randomBytes, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { AuthOperationOptions, Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import type { SafeStorageInfo } from "@shared/types.js";
import { newId } from "./fs.js";
import { chatGPTPlanHostFile, piNativeAuthDir, piNativeAuthFile, piNativeDeviceIdFile, type AppPaths } from "./paths.js";

export interface PiNativeStorageAdapter {
  describe(): Promise<SafeStorageInfo>;
  encrypt(plaintext: string): Promise<{ blob: Buffer }>;
  decrypt(blob: Buffer): Promise<{ plaintext: string; shouldReEncrypt: boolean }>;
}

export class PiNativeFault extends Error {
  constructor(readonly kind: "storage" | "unsupported" | "route" | "interrupted" | "permission") {
    super({ storage: "Native providers require protected OS key storage.", unsupported: "This native provider authentication mode is unavailable.",
      route: "The native provider connection is not available.", interrupted: "Native provider operation cancelled.",
      permission: "Native provider authentication failed." }[kind]);
    this.name = "PiNativeFault";
  }
}

type Metadata = { id: string; upstreamId: string; createdAt: string; updatedAt: string; accountEmail?: string | null };
type Envelope = { type: Credential["type"]; expires?: number; encrypted: string };
type RecordFile = Metadata & { credential: Envelope | null };
export type PiNativeConnectionMetadata = Metadata & { type: Credential["type"] | null; expires?: number };
const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const opaquePattern = /^[0-9a-f]{32}$/;
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const validDate = (x: unknown): x is string => typeof x === "string" && Number.isFinite(Date.parse(x));
const validKey = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 16384 && !/[\s\u0000-\u001f\u007f]/u.test(x);
export const validAccountEmail = (x: unknown): x is string =>
  typeof x === "string" && x.length >= 3 && x.length <= 254 && /^[^\s\u0000-\u001f\u007f@]+@[^\s\u0000-\u001f\u007f@]+\.[^\s\u0000-\u001f\u007f@]+$/.test(x);

function decodeJwtPayload(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const parsed: unknown = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Extract a non-secret signed-in email from OAuth JWT claims without ever logging tokens. */
export function extractOAuthAccountEmail(credential: Credential): string | null {
  if (credential.type !== "oauth") return null;
  const record = credential as Record<string, unknown>;
  for (const direct of [record.email, record.accountEmail]) {
    if (validAccountEmail(direct)) return direct;
  }
  for (const token of [record.idToken, record.id_token, record.access]) {
    const payload = decodeJwtPayload(token);
    if (!payload) continue;
    const openaiProfile = isObject(payload["https://api.openai.com/profile"]) ? payload["https://api.openai.com/profile"] : null;
    for (const candidate of [openaiProfile?.email, payload.email, payload.preferred_username, payload.upn]) {
      if (validAccountEmail(candidate)) return candidate;
    }
  }
  return null;
}
export function assertNativeKey(x: unknown): asserts x is string {
  if (!validKey(x)) throw new PiNativeFault("permission");
}

/** Normalize pasted keys at the IPC boundary; stored credentials remain strict. */
export function normalizeNativeKey(value: unknown): string {
  const key = typeof value === "string" ? value.trim() : value;
  assertNativeKey(key);
  return key;
}

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deviceIdCache = new Map<string, string>();
const deviceIdPreloads = new Map<string, Promise<string>>();

async function assertNativeAuthDir(paths: AppPaths): Promise<void> {
  const dir = await lstat(piNativeAuthDir(paths));
  if (!dir.isDirectory() || (process.platform !== "win32" && (dir.mode & 0o077) !== 0)) throw new PiNativeFault("storage");
}

/** Preload once per profile before Pi's synchronous login callback runs. */
export async function ensureNativeDeviceId(paths: AppPaths): Promise<string> {
  const cached = deviceIdCache.get(paths.userData);
  if (cached !== undefined) return cached;
  const pending = deviceIdPreloads.get(paths.userData);
  if (pending) return pending;
  const preload = readOrCreateNativeDeviceId(paths).then(id => {
    deviceIdCache.set(paths.userData, id);
    return id;
  });
  deviceIdPreloads.set(paths.userData, preload);
  try { return await preload; }
  finally { deviceIdPreloads.delete(paths.userData); }
}

async function readOrCreateNativeDeviceId(paths: AppPaths): Promise<string> {
  try {
    await mkdir(piNativeAuthDir(paths), { recursive: true, mode: 0o700 });
    await assertNativeAuthDir(paths);
  } catch { throw new PiNativeFault("storage"); }
  const file = piNativeDeviceIdFile(paths);
  try {
    const st = await lstat(file);
    if (!st.isFile() || st.size > 64) throw new PiNativeFault("storage");
    const id = await readFile(file, "utf8");
    if (!uuidV4.test(id)) throw new PiNativeFault("storage");
    return id;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new PiNativeFault("storage");
  }
  let id = randomUUID();
  try {
    const legacy = chatGPTPlanHostFile(paths);
    const st = await lstat(legacy);
    if (st.isFile() && st.size <= 128) {
      const value: unknown = JSON.parse(await readFile(legacy, "utf8"));
      if (typeof value === "string" && value.startsWith("urn:uuid:") && uuidV4.test(value.slice(9))) id = value.slice(9) as ReturnType<typeof randomUUID>;
    }
  } catch { /* A missing or invalid legacy identity is not required. */ }
  const temporary = file + "." + randomBytes(12).toString("hex") + ".tmp";
  try {
    await writeFile(temporary, id, { flag: "wx", mode: 0o600 });
    await rename(temporary, file);
    return id;
  } catch { throw new PiNativeFault("storage"); }
  finally { await rm(temporary, { force: true }).catch(() => undefined); }
}

/** Pi's login callback is synchronous. The profile lock and atomic rename protect
 * this non-secret installation identity; the legacy file is read only. */
export function nativeDeviceId(paths: AppPaths): string {
  const cached = deviceIdCache.get(paths.userData);
  if (cached !== undefined) return cached;
  const file = piNativeDeviceIdFile(paths);
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.size > 64) throw new PiNativeFault("storage");
    const id = readFileSync(file, "utf8");
    if (!uuidV4.test(id)) throw new PiNativeFault("storage");
    return id;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new PiNativeFault("storage");
  }
  let id = randomUUID();
  try {
    const legacy = chatGPTPlanHostFile(paths);
    const st = lstatSync(legacy);
    if (st.isFile() && st.size <= 128) {
      const value: unknown = JSON.parse(readFileSync(legacy, "utf8"));
      if (typeof value === "string" && value.startsWith("urn:uuid:") && uuidV4.test(value.slice(9))) id = value.slice(9) as ReturnType<typeof randomUUID>;
    }
  } catch { /* A missing or invalid legacy identity is not required. */ }
  const temporary = file + "." + randomBytes(12).toString("hex") + ".tmp";
  try {
    writeFileSync(temporary, id, { flag: "wx", mode: 0o600 });
    renameSync(temporary, file);
    return id;
  } catch { throw new PiNativeFault("storage"); }
  finally { try { rmSync(temporary, { force: true }); } catch { /* temporary file cleanup */ } }
}

function validateCredential(x: unknown): Credential {
  if (!isObject(x)) throw new PiNativeFault("storage");
  if (x.type === "api_key" && validKey(x.key) && x.env === undefined) return { type: "api_key", key: x.key };
  if (x.type === "oauth" && validKey(x.access) && typeof x.refresh === "string" && typeof x.expires === "number" &&
    Number.isSafeInteger(x.expires) && x.expires > 0) return { ...x, type: "oauth", access: x.access, refresh: x.refresh, expires: x.expires };
  throw new PiNativeFault("storage");
}

function parseRecord(value: unknown, upstreamId: string): RecordFile {
  if (!isObject(value) || value.upstreamId !== upstreamId || typeof value.id !== "string" || !opaquePattern.test(value.id) ||
    !validDate(value.createdAt) || !validDate(value.updatedAt)) throw new PiNativeFault("storage");
  let credential: Envelope | null = null;
  if (value.credential !== null) {
    const c = value.credential;
    if (!isObject(c) || (c.type !== "oauth" && c.type !== "api_key") || typeof c.encrypted !== "string" || !c.encrypted ||
      c.encrypted.length > 1024 * 1024 || Buffer.from(c.encrypted, "base64").toString("base64") !== c.encrypted ||
      (c.type === "oauth" ? typeof c.expires !== "number" || !Number.isSafeInteger(c.expires) || c.expires <= 0 : c.expires !== undefined))
      throw new PiNativeFault("storage");
    credential = { type: c.type, encrypted: c.encrypted, ...(c.type === "oauth" ? { expires: c.expires as number } : {}) };
  }
  const accountEmail = value.accountEmail === undefined || value.accountEmail === null
    ? null
    : validAccountEmail(value.accountEmail) ? value.accountEmail : null;
  return { id: value.id, upstreamId, createdAt: value.createdAt, updatedAt: value.updatedAt, ...(accountEmail ? { accountEmail } : {}), credential };
}

function abort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new PiNativeFault("interrupted");
}

/** One provider record per profile. The app owns its exclusive profile lock. */
export class PiNativeCredentialStore implements CredentialStore {
  readonly #records = new Map<string, RecordFile>();
  readonly #chains = new Map<string, Promise<unknown>>();
  readonly #generation = new Map<string, number>();
  readonly #allowed = new Set<string>();
  readonly #freshLogin = new Set<string>();
  readonly #emailBackfillChecked = new Map<string, string>();
  readonly #emailBackfillInFlight = new Map<string, Promise<string | null>>();
  #initialized = false;
  constructor(readonly paths: AppPaths, readonly storage: PiNativeStorageAdapter) {}

  async initialize(upstreamIds: readonly string[]): Promise<void> {
    if (this.#initialized) return;
    try {
      const ids = new Set<string>();
      for (const id of upstreamIds) {
        if (!idPattern.test(id) || ids.has(id)) throw new PiNativeFault("storage");
        ids.add(id);
      }
      const dir = piNativeAuthDir(this.paths);
      await mkdir(dir, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new PiNativeFault("storage");
    }
    try {
      await assertNativeAuthDir(this.paths);
      const ids = new Set<string>();
      const records = new Map<string, RecordFile>();
      for (const upstreamId of upstreamIds) {
        if (!idPattern.test(upstreamId) || this.#allowed.has(upstreamId)) throw new PiNativeFault("storage");
        this.#allowed.add(upstreamId);
        const path = piNativeAuthFile(this.paths, upstreamId);
        try {
          const st = await lstat(path);
          if (!st.isFile() || st.size > 1024 * 1024 + 4096 || (process.platform !== "win32" && (st.mode & 0o077) !== 0)) throw new PiNativeFault("storage");
          const record = parseRecord(JSON.parse(await readFile(path, "utf8")), upstreamId);
          if (ids.has(record.id)) throw new PiNativeFault("storage");
          ids.add(record.id);
          records.set(upstreamId, record);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      for (const [id, record] of records) this.#records.set(id, record);
      this.#initialized = true;
    } catch {
      this.#allowed.clear();
      throw new PiNativeFault("storage");
    }
  }

  async assertProtected(): Promise<void> {
    try {
      const s = await this.storage.describe();
      if (!s.available || s.weak || s.backend === "basic_text" || s.backend === "unknown") throw new PiNativeFault("storage");
    } catch { throw new PiNativeFault("storage"); }
  }

  #assertProvider(id: string): void {
    if (!this.#initialized || !this.#allowed.has(id)) throw new PiNativeFault("route");
  }
  #epoch(id: string): number { return this.#generation.get(id) ?? 0; }
  invalidate(id: string): void { this.#assertProvider(id); this.#generation.set(id, this.#epoch(id) + 1); }
  /** Mark an explicit new login so a different account without an email claim does not inherit a prior account's email. */
  markFreshLogin(id: string, active: boolean): void {
    if (active) this.#freshLogin.add(id);
    else this.#freshLogin.delete(id);
  }
  #check(id: string, epoch: number, signal?: AbortSignal): void {
    abort(signal);
    if (this.#epoch(id) !== epoch) throw new PiNativeFault("interrupted");
  }

  #enqueue<T>(id: string, fn: () => Promise<T>): Promise<T> {
    this.#assertProvider(id);
    const next = (this.#chains.get(id) ?? Promise.resolve()).then(fn, fn);
    const tail = next.catch(() => undefined);
    this.#chains.set(id, tail);
    void tail.then(() => { if (this.#chains.get(id) === tail) this.#chains.delete(id); });
    return next;
  }

  metadata(): readonly PiNativeConnectionMetadata[] {
    return Array.from(this.#records.values(), ({ credential, ...row }) => ({ ...row, type: credential?.type ?? null,
      ...(credential?.type === "oauth" ? { expires: credential.expires } : {}) }));
  }

  async #write(row: RecordFile, check: () => void): Promise<void> {
    const path = piNativeAuthFile(this.paths, row.upstreamId);
    const temporary = `${path}.${randomBytes(12).toString("hex")}.tmp`;
    try {
      check();
      const handle = await open(temporary, "wx", 0o600);
      try { await handle.writeFile(JSON.stringify(row)); await handle.sync(); }
      finally { await handle.close(); }
      // No JS cancellation can interleave between the final generation check
      // and this atomic commit. An async rename would leave a stale-write race.
      check();
      renameSync(temporary, path);
      this.#records.set(row.upstreamId, row);
    } catch (error) {
      if (error instanceof PiNativeFault) throw error;
      throw new PiNativeFault("storage");
    } finally { await rm(temporary, { force: true }).catch(() => undefined); }
  }

  async #decrypt(row: RecordFile | undefined): Promise<Credential | undefined> {
    if (!row?.credential) return undefined;
    await this.assertProtected();
    try {
      const { plaintext } = await this.storage.decrypt(Buffer.from(row.credential.encrypted, "base64"));
      const decoded: unknown = JSON.parse(plaintext);
      if (!isObject(decoded) || decoded.id !== row.id || decoded.upstreamId !== row.upstreamId) throw new PiNativeFault("storage");
      const credential = validateCredential(decoded.credential);
      if (credential.type !== row.credential.type || (credential.type === "oauth" && credential.expires !== row.credential.expires))
        throw new PiNativeFault("storage");
      return credential;
    } catch { throw new PiNativeFault("storage"); }
  }

  async read(id: string, options?: AuthOperationOptions): Promise<Credential | undefined> {
    const epoch = this.#epoch(id);
    return this.#enqueue(id, async () => {
      this.#check(id, epoch, options?.signal);
      const result = await this.#decrypt(this.#records.get(id));
      this.#check(id, epoch, options?.signal);
      return result;
    });
  }

  async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    abort(options?.signal);
    return this.metadata().flatMap(row => row.type ? [{ providerId: row.upstreamId, type: row.type }] : []);
  }

  async modify(id: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>, options?: AuthOperationOptions): Promise<Credential | undefined> {
    const epoch = this.#epoch(id);
    const check = () => this.#check(id, epoch, options?.signal);
    return this.#enqueue(id, async () => {
      check();
      await this.assertProtected();
      const row = this.#records.get(id);
      const current = await this.#decrypt(row);
      check();
      const value = await fn(current);
      check();
      if (value === undefined) return current;
      const credential = validateCredential(value);
      const at = new Date(Math.max(Date.now(), row ? Date.parse(row.updatedAt) + 1 : 0)).toISOString();
      const inheritPriorEmail = !this.#freshLogin.has(id) && row?.credential?.type === "oauth";
      const extractedEmail = credential.type === "oauth"
        ? (extractOAuthAccountEmail(credential) ?? (inheritPriorEmail ? row?.accountEmail ?? null : null))
        : null;
      const metadata: Metadata = row
        ? { id: row.id, upstreamId: id, createdAt: row.createdAt, updatedAt: at, ...(extractedEmail ? { accountEmail: extractedEmail } : {}) }
        : { id: newId(), upstreamId: id, createdAt: at, updatedAt: at, ...(extractedEmail ? { accountEmail: extractedEmail } : {}) };
      let encrypted: Buffer;
      try { encrypted = (await this.storage.encrypt(JSON.stringify({ id: metadata.id, upstreamId: id, credential }))).blob; }
      catch { throw new PiNativeFault("storage"); }
      check();
      await this.#write({ ...metadata, credential: { type: credential.type, encrypted: encrypted.toString("base64"),
        ...(credential.type === "oauth" ? { expires: credential.expires } : {}) } }, check);
      this.#freshLogin.delete(id);
      this.#emailBackfillChecked.delete(id);
      return credential;
    });
  }

  /** Populate non-secret accountEmail for an already-stored OAuth record without altering tokens. */
  async backfillAccountEmail(id: string): Promise<string | null> {
    const row = this.#records.get(id);
    if (!row?.credential || row.credential.type !== "oauth") return null;
    if (row.accountEmail) return row.accountEmail;
    if (this.#emailBackfillChecked.get(id) === row.updatedAt) return null;
    const existing = this.#emailBackfillInFlight.get(id);
    if (existing) return existing;
    const updatedAt = row.updatedAt;
    let task!: Promise<string | null>;
    task = (async () => {
      try {
        const credential = await this.read(id);
        if (!credential || credential.type !== "oauth") return null;
        const email = extractOAuthAccountEmail(credential);
        if (!email) {
          this.#emailBackfillChecked.set(id, updatedAt);
          return null;
        }
        const epoch = this.#epoch(id);
        const check = () => this.#check(id, epoch);
        await this.#enqueue(id, async () => {
          check();
          const latest = this.#records.get(id);
          if (!latest?.credential || latest.credential.type !== "oauth" || latest.accountEmail) return;
          await this.#write({ ...latest, accountEmail: email }, check);
        });
        this.#emailBackfillChecked.set(id, updatedAt);
        return email;
      } catch {
        return null;
      } finally {
        if (this.#emailBackfillInFlight.get(id) === task) this.#emailBackfillInFlight.delete(id);
      }
    })();
    this.#emailBackfillInFlight.set(id, task);
    return task;
  }

  async delete(id: string, options?: AuthOperationOptions): Promise<void> {
    const epoch = this.#epoch(id);
    const check = () => this.#check(id, epoch, options?.signal);
    return this.#enqueue(id, async () => {
      check();
      const row = this.#records.get(id);
      this.#emailBackfillChecked.delete(id);
      this.#freshLogin.delete(id);
      if (row?.credential) {
        const { accountEmail: _removed, ...rest } = row;
        await this.#write({ ...rest, updatedAt: new Date().toISOString(), credential: null }, check);
      }
    });
  }
}
