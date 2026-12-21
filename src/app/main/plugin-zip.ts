import { inflateSync } from "fflate";
import { PLUGIN_API_VERSION, PLUGIN_CAPABILITIES, type PluginManifest } from "@shared/plugin-sdk.js";
import { MAX_PROMPT_BYTES } from "./analysis/role-prompt.js";
import { PLUGIN_ROLE_ID_PATTERN, assetSegments, assertPluginId } from "@shared/plugin-paths.js";
import type { DiscoveredPlugin } from "@shared/plugin-ipc.js";
import { crc32 } from "./crc32.js";

export const ZIP_LIMIT = 10 * 1024 * 1024;
export const ASSET_LIMIT = 25 * 1024 * 1024;
export const MANIFEST_LIMIT = 64 * 1024;
const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

function version(value: string) {
  const match = typeof value === "string" && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[\w-]+(?:\.[\w-]+)*)?$/.exec(value);
  if (!match || value.length > 100 || value.includes("_") || match[4]?.split(".").some(s => /^0\d+$/.test(s))) throw Error("Invalid version.");
  return [...match.slice(1, 4), ...match[4]?.split(".") ?? []];
}

function compatible(min: string, current: string) {
  const a = version(min), b = version(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const left = a[i], right = b[i];
    if (left === right) continue;
    if (!left || !right) return i === 3 ? !!left : !left;
    const numeric = /^\d+$/;
    if (numeric.test(left) && numeric.test(right)) return BigInt(left) < BigInt(right);
    if (numeric.test(left) !== numeric.test(right)) return numeric.test(left);
    return left < right;
  }
  return true;
}

export function decodePrompt(bytes?: Uint8Array) {
  if (!bytes || bytes.length > MAX_PROMPT_BYTES) throw Error("Missing or oversized plugin prompt.");
  const text = decode(bytes);
  if (!text.trim()) throw Error("Empty plugin prompt.");
  return text;
}

export function parsePluginManifest(bytes: Uint8Array, appVersion: string): DiscoveredPlugin {
  if (bytes.length > MANIFEST_LIMIT) throw Error("Manifest too large.");
  const m: PluginManifest = JSON.parse(decode(bytes));
  const valid = (s: string, limit: number) => typeof s === "string" && s.length <= limit && !/[\x00-\x1f]/.test(s);
  if (assertPluginId(m.id).startsWith("core-") || m.apiVersion !== PLUGIN_API_VERSION ||
      !valid(m.name, 80) || !m.name.trim() || !valid(m.description, 240) ||
      m.author !== undefined && !valid(m.author, 80) ||
      !Array.isArray(m.capabilities) || !m.capabilities.every(c => PLUGIN_CAPABILITIES.includes(c)) ||
      new Set(m.capabilities).size !== m.capabilities.length ||
      !compatible(m.minAppVersion, appVersion)) throw Error("Invalid or incompatible plugin manifest.");
  if (m.agentRoles !== undefined && (!Array.isArray(m.agentRoles) || m.agentRoles.length > 8 ||
      m.agentRoles.length && !m.capabilities.includes("agents"))) throw Error("Invalid agent roles.");
  const seen = new Set<string>();
  const agentRoles = m.agentRoles?.map(role => {
    const { id, name, description, prompt, requiresVision } = role;
    if (typeof id !== "string" || !PLUGIN_ROLE_ID_PATTERN.test(id) || seen.has(id) ||
        !valid(name, 60) || !name.trim() || /[\x7f-\x9f]/.test(name) ||
        description !== undefined && (!valid(description, 160) || /[\x7f-\x9f]/.test(description)) ||
        requiresVision !== undefined && typeof requiresVision !== "boolean" ||
        typeof prompt !== "string" || !prompt.endsWith(".md")) throw Error("Invalid agent role.");
    assetSegments(prompt);
    seen.add(id);
    return { id, name: name.trim(), description, prompt, requiresVision };
  });
  version(m.version);
  const entry = m.entry === undefined ? "main.js" : m.entry;
  assetSegments(entry);
  if (!/\.m?js$/.test(entry)) throw Error("Invalid entry.");
  if (m.styles !== undefined) {
    assetSegments(m.styles);
    if (!m.styles.endsWith(".css")) throw Error("Invalid stylesheet.");
  }
  const { id, name, description, author, minAppVersion, apiVersion, styles, capabilities } = m;
  return { id, name, version: m.version, description, author, minAppVersion, apiVersion, entry, styles, capabilities, ...(agentRoles && { agentRoles }) };
}

/** Read the central directory ourselves: unzipSync's filter omits Unix file
 * types and silently truncates forged lengths. Inflate into size + 1 and
 * verify the actual length and checksum before publishing any file. */
export function parsePluginZip(bytes: Uint8Array, appVersion: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => view.getUint32(at, true);
  const u16 = (at: number) => view.getUint16(at, true);
  const invalid = () => Error("Invalid or unsafe plugin archive.");
  if (bytes.length > ZIP_LIMIT || bytes.length < 22 || u32(0) !== 0x04034b50) throw invalid();
  let end = bytes.length - 22;
  const earliest = Math.max(0, bytes.length - 65557); // Fixed record plus a 16-bit comment.
  while (end >= earliest && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < earliest) throw invalid();
  const count = u16(end + 10), central = u32(end + 16);
  if (u32(end + 4) || count !== u16(end + 8) || count > 200 ||
      central > end || central + u32(end + 12) !== end) throw invalid();
  const files = new Map<string, Uint8Array>(), seen = new Set<string>();
  let offset = central, total = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw invalid();
    const os = u16(offset + 4) >>> 8;
    const flags = u16(offset + 8), method = u16(offset + 10), checksum = u32(offset + 16);
    const size = u32(offset + 20), length = u32(offset + 24), nameLength = u16(offset + 28);
    const kind = os === 3 || os === 19 ? u32(offset + 38) >>> 28 : 0;
    const local = u32(offset + 42);
    const nameEnd = offset + 46 + nameLength;
    const next = nameEnd + u16(offset + 30) + u16(offset + 32);
    if (!nameLength || next > end || local + 30 > central || u32(local) !== 0x04034b50 ||
        u16(local + 26) !== nameLength || u16(local + 8) !== method || u16(local + 6) !== flags) throw invalid();
    const start = local + 30 + nameLength + u16(local + 28);
    if (start + size > central) throw invalid();
    const name = decode(bytes.subarray(offset + 46, nameEnd));
    const directory = name.endsWith("/");
    const path = directory ? name.slice(0, -1) : name;
    assetSegments(path);
    total += length;
    if (flags & 1 || method !== 0 && method !== 8 ||
        decode(bytes.subarray(local + 30, local + 30 + nameLength)) !== name ||
        seen.has(path.toLowerCase()) || (kind && kind !== (directory ? 4 : 8)) ||
        directory && length || total > ASSET_LIMIT || (length > 64 * 1024 && length > 200 * size) ||
        method === 0 && length !== size) throw invalid();
    seen.add(path.toLowerCase());
    const raw = bytes.subarray(start, start + size);
    let data: Uint8Array;
    try { data = method === 0 ? raw : inflateSync(raw, { out: new Uint8Array(length + 1) }); }
    catch { throw invalid(); }
    if (data.length !== length || crc32(data) !== checksum) throw invalid();
    if (!directory) files.set(path, data);
    offset = next;
  }
  if (offset !== end) throw invalid();
  if (!files.has("manifest.json")) {
    const first = files.keys().next().value?.split("/")[0] + "/";
    for (const path of seen) {
      if (path === first.slice(0, -1).toLowerCase()) continue;
      if (!path.startsWith(first.toLowerCase())) throw invalid();
      assetSegments(path.slice(first.length));
    }
    for (const [path, data] of [...files]) {
      if (!path.startsWith(first)) throw invalid();
      files.delete(path);
      files.set(path.slice(first.length), data);
    }
  }
  const manifest = files.get("manifest.json");
  if (!manifest) throw invalid();
  const plugin = parsePluginManifest(manifest, appVersion);
  if (!files.has(plugin.entry) || plugin.styles && !files.has(plugin.styles)) throw invalid();
  if (!plugin.styles && files.has("styles.css")) plugin.styles = "styles.css";
  for (const role of plugin.agentRoles ?? []) decodePrompt(files.get(role.prompt));
  return { plugin, files };
}
