import { manifest as anki } from "../../plugins/core/anki/manifest.js";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { DiscoveredPlugin, PluginImport, PluginsConfig, PluginsConfigPatch, PluginsHostSnapshot } from "@shared/plugin-ipc.js";
import { newId, writeJsonAtomic, writeTextAtomic } from "./fs.js";
import { assertPluginId, pluginAssetPath, pluginDataFile, pluginDir, pluginBackup, pluginStage, pluginStat,
  stagedFile, PLUGIN_ID_PATTERN, type AppPaths } from "./paths.js";
import { pluginRoleKey } from "@shared/plugin-paths.js";
import { loadRolePrompt, MAX_PROMPT_BYTES, sha256, type RolePrompt } from "./analysis/role-prompt.js";
import { decodePrompt, ASSET_LIMIT, MANIFEST_LIMIT, parsePluginManifest, parsePluginZip, ZIP_LIMIT } from "./plugin-zip.js";

const DATA_LIMIT = 2 * 1024 * 1024;
const crash = "Plugin failed during startup and was disabled.";
const defaults = (): PluginsConfig => ({
  thirdPartyEnabled: false, safeMode: false, enabled: {}, shortcutOverrides: {}, crashDisabled: {},
});

function validate(config: PluginsConfig) {
  const invalid = () => Error("Invalid plugin preferences.");
  if (typeof config.safeMode !== "boolean" || typeof config.thirdPartyEnabled !== "boolean") throw invalid();
  for (const map of [config.enabled, config.crashDisabled, config.shortcutOverrides]) {
    if (!map || typeof map !== "object" || Array.isArray(map)) throw invalid();
  }
  for (const [id, value] of Object.entries(config.enabled)) {
    assertPluginId(id);
    if (typeof value !== "boolean") throw invalid();
  }
  for (const [id, message] of Object.entries(config.crashDisabled)) {
    assertPluginId(id);
    if (message !== crash) throw invalid();
  }
  for (const [key, value] of Object.entries(config.shortcutOverrides)) {
    if (!/^[a-z0-9][a-z0-9-]{1,62}:[a-z0-9-]{1,64}$/.test(key) ||
        value !== null && (typeof value !== "string" || value.length > 80)) throw invalid();
  }
  if (Buffer.byteLength(JSON.stringify(config, null, 2)) >= DATA_LIMIT) throw invalid();
  const { thirdPartyEnabled, safeMode, enabled, shortcutOverrides, crashDisabled } = config;
  return { thirdPartyEnabled, safeMode, enabled, shortcutOverrides, crashDisabled };
}

async function bounded(path: string, limit: number) {
  const bytes = await boundedIfPresent(path, limit);
  if (!bytes) throw Error("Missing plugin file.");
  return bytes;
}

async function boundedIfPresent(path: string, limit: number) {
  const info = await pluginStat(path);
  if (!info) return null;
  if (!info.isFile() || info.size > limit) throw Error("Invalid plugin file or size.");
  const bytes = await readFile(path);
  if (bytes.length > limit) throw Error("Plugin file too large.");
  return bytes;
}

/** Serialize publication, config and data writes, including saves racing an update. */
export class PluginStore {
  private config = defaults();
  private tail = Promise.resolve();
  private plugins: DiscoveredPlugin[] = [];
  private warnings: string[] = [];
  private initialized = false;
  constructor(readonly paths: AppPaths, private readonly appVersion: string) {}

  private run<T>(work: () => Promise<T>): Promise<T> {
    const task = this.tail.then(async () => {
      if (!this.initialized) {
        await this.prepareFolder();
        if (await pluginStat(this.paths.pluginsFile)) {
          try {
            this.config = validate(JSON.parse((await bounded(this.paths.pluginsFile, DATA_LIMIT)).toString()));
          } catch { this.config = { ...defaults(), safeMode: true }; }
        }
        // Recover a process exit between the two directory renames.
        for (const name of await readdir(this.paths.pluginsDir)) {
          if (!name.startsWith(".backup-")) continue;
          const id = name.slice(8);
          if (!PLUGIN_ID_PATTERN.test(id)) continue;
          const backup = pluginBackup(this.paths, id), dir = pluginDir(this.paths, id);
          if ((await pluginStat(backup))?.isDirectory() && !await pluginStat(dir)) await rename(backup, dir);
        }
        await this.scan();
        this.initialized = true;
      }
      return work();
    });
    this.tail = task.then(() => {}, () => {});
    return task;
  }

  async prepareFolder() {
    if (!(await pluginStat(this.paths.pluginsDir))) await mkdir(this.paths.pluginsDir, { recursive: true, mode: 0o700 });
    if (!(await pluginStat(this.paths.pluginsDir))?.isDirectory()) throw Error("Invalid plugins folder.");
  }

  private async scan() {
    await this.prepareFolder();
    const plugins: DiscoveredPlugin[] = [], warnings: string[] = [];
    for (const id of await readdir(this.paths.pluginsDir)) {
      if (!PLUGIN_ID_PATTERN.test(id) || id.startsWith("core-")) continue;
      try {
        const dir = pluginDir(this.paths, id);
        if (!(await pluginStat(dir))?.isDirectory()) continue;
        if (!await pluginStat(stagedFile(dir, "manifest.json"))) continue; // Retained data only.
        const manifest = await pluginAssetPath(this.paths, id, "manifest.json");
        const plugin = parsePluginManifest(await bounded(manifest, MANIFEST_LIMIT), this.appVersion);
        if (id !== plugin.id) throw Error("Plugin ID mismatch.");
        await pluginAssetPath(this.paths, id, plugin.entry);
        if (!plugin.styles && await pluginStat(stagedFile(dir, "styles.css"))) plugin.styles = "styles.css";
        if (plugin.styles) await pluginAssetPath(this.paths, id, plugin.styles);
        for (const role of plugin.agentRoles ?? []) {
          decodePrompt(await bounded(await pluginAssetPath(this.paths, id, role.prompt), MAX_PROMPT_BYTES));
        }
        plugins.push(plugin);
      } catch { warnings.push(id + " has unsafe files or an incompatible manifest."); }
    }
    this.plugins = plugins;
    this.onAgentAccessChange?.();
    this.warnings = warnings;
  }

  private snapshot(): PluginsHostSnapshot {
    return structuredClone({ ...this.config, plugins: this.plugins, warnings: this.warnings });
  }
  state(rescan = false) {
    return this.run(async () => {
      if (rescan) await this.scan();
      return this.snapshot();
    });
  }

  private async commit(config: PluginsConfig) {
    await pluginStat(this.paths.pluginsFile);
    await writeJsonAtomic(this.paths.pluginsFile, validate(config));
    this.config = config;
    this.onAgentAccessChange?.();
    return this.snapshot();
  }
  // Revoke before queued file writes, including when another save holds the queue.
  private pendingRevocations = new Set<(id: string) => boolean>();
  private revokeDuring<T>(blocks: (id: string) => boolean, work: () => Promise<T>) {
    this.pendingRevocations.add(blocks);
    this.onAgentAccessChange?.();
    return this.run(work).finally(() => this.pendingRevocations.delete(blocks));
  }
  isAgentAccessAllowed(id: string) {
    const allowed = id === anki.id
      ? this.config.enabled[id] === true && !Object.hasOwn(this.config.crashDisabled, id)
      : this.isAssetServingAllowed(id);
    return allowed && ![...this.pendingRevocations].some(blocks => blocks(id));
  }
  setConfig(patch: PluginsConfigPatch) {
    return this.revokeDuring(id => (id !== anki.id && (patch.safeMode === true || patch.thirdPartyEnabled === false)) ||
      patch.enabled?.[id] === false, async () => {
      const next = structuredClone(this.config);
      if (patch.thirdPartyEnabled !== undefined) next.thirdPartyEnabled = patch.thirdPartyEnabled;
      if (patch.safeMode !== undefined) next.safeMode = patch.safeMode;
      next.enabled = { ...next.enabled, ...patch.enabled };
      next.shortcutOverrides = { ...next.shortcutOverrides, ...patch.shortcutOverrides };
      if (patch.clearCrash !== undefined) delete next.crashDisabled[assertPluginId(patch.clearCrash)];
      return this.commit(next);
    });
  }
  recordBootCrash(id: string) {
    return this.revokeDuring(candidate => candidate === id, async () => {
      const next = structuredClone(this.config);
      next.enabled[assertPluginId(id)] = false;
      next.crashDisabled[id] = crash; // Never persist arbitrary thrown plugin strings.
      return this.commit(next);
    });
  }
  isAssetServingAllowed(id: string) {
    const c = this.config;
    return c.thirdPartyEnabled && !c.safeMode && c.enabled[id] === true &&
      !Object.hasOwn(c.crashDisabled, id) && this.plugins.some(p => p.id === id);
  }
  onAgentAccessChange?: () => void;
  getEnabledAgentRole(pluginId: string, roleId: string) {
    if (!this.isAgentAccessAllowed(pluginId)) return null;
    const manifest = pluginId === anki.id ? anki : this.plugins.find(p => p.id === pluginId);
    const role = manifest?.agentRoles?.find(r => r.id === roleId);
    return manifest?.capabilities.includes("agents") && role ? { manifest, role } : null;
  }
  async readAgentRolePrompt(pluginId: string, roleId: string, resourcesDir: string): Promise<RolePrompt> {
    const enabled = this.getEnabledAgentRole(pluginId, roleId);
    if (!enabled) throw Error("Disabled.");
    if (enabled.manifest === anki) {
      const load = (id: string) => loadRolePrompt(this.paths, resourcesDir, id, async path => {
        const bytes = await boundedIfPresent(path, MAX_PROMPT_BYTES);
        return bytes && decodePrompt(bytes);
      });
      const [prompt, schema] = await Promise.all([load("cardmaker"), load("anki:cards")]);
      const text = prompt.text + "\n\n" + schema.text;
      if (Buffer.byteLength(text) > MAX_PROMPT_BYTES) throw Error("Instructions too large.");
      if (this.getEnabledAgentRole(pluginId, roleId)?.role !== enabled.role) throw Error("Disabled.");
      return { ...prompt, text, promptHash: sha256(text), source: schema.source === "user" ? "user" : prompt.source,
        role: pluginRoleKey(pluginId, roleId) };
    }
    const path = await pluginAssetPath(this.paths, pluginId, enabled.role.prompt);
    const text = decodePrompt(await bounded(path, MAX_PROMPT_BYTES));
    if (this.getEnabledAgentRole(pluginId, roleId)?.role !== enabled.role) throw Error("Disabled.");
    return { role: pluginRoleKey(pluginId, roleId), path, source: "user", text, promptHash: sha256(text) };
  }
  async asset(id: string, relative: string) {
    if (!this.isAssetServingAllowed(id)) throw Error("Disabled.");
    const bytes = await bounded(await pluginAssetPath(this.paths, id, relative), ASSET_LIMIT);
    if (!this.isAssetServingAllowed(id)) throw Error("Disabled.");
    return bytes;
  }

  private async directory(id: string) {
    const dir = pluginDir(this.paths, id);
    await this.prepareFolder();
    const info = await pluginStat(dir);
    if (info && !info.isDirectory()) throw Error("Invalid plugin directory.");
    await pluginStat(pluginDataFile(this.paths, id));
    return dir;
  }

  readData(id: string) {
    return this.run(async () => {
      await this.directory(id);
      const path = pluginDataFile(this.paths, id);
      return { data: await pluginStat(path) ? JSON.parse((await bounded(path, DATA_LIMIT)).toString()) as unknown : null };
    });
  }
  writeData(id: string, data: unknown) {
    return this.run(async () => {
      const json = JSON.stringify(data, function(key, value) {
        const item = this[key];
        if (typeof item === "number" && !Number.isFinite(item) ||
            item && typeof item === "object" && ((!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype) ||
              Object.getOwnPropertySymbols(item).length || typeof item.toJSON === "function") ||
            item === undefined && Array.isArray(this) ||
            ["bigint", "symbol", "function"].includes(typeof item)) throw Error("Expected JSON data.");
        return value;
      }, 2);
      if (json === undefined) throw Error("Expected JSON data.");
      if (Buffer.byteLength(json) + 1 > DATA_LIMIT) throw Error("Plugin data exceeds 2 MiB.");
      await this.directory(id);
      await writeTextAtomic(pluginDataFile(this.paths, id), json + "\n");
      return { ok: true as const };
    });
  }

  /** Publish only complete directories. Keep the old tree until both renames
   * succeed. An uninstall with retained data publishes a data-only directory. */
  private async replace(id: string, files: Map<string, Uint8Array> | null, keepData: boolean) {
    const dir = await this.directory(id), data = pluginDataFile(this.paths, id);
    const stage = pluginStage(this.paths, newId()), backup = pluginBackup(this.paths, id);
    const existing = !!await pluginStat(dir);
    if (existing && files && !this.plugins.some(p => p.id === id) &&
        (await readdir(dir)).some(name => name !== "data.json")) throw Error("Directory already in use.");
    if (await pluginStat(backup)) throw Error("Plugin backup already exists.");
    await mkdir(stage, { mode: 0o700 });
    try {
      for (const [name, bytes] of files ?? []) {
        const path = stagedFile(stage, name);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
      }
      const preserve = keepData && !!await pluginStat(data);
      if (preserve) await copyFile(data, stagedFile(stage, "data.json"));
      const next = structuredClone(this.config);
      // Updated code and capabilities need an explicit re-enable.
      delete next.enabled[id];
      delete next.crashDisabled[id];
      if (!files) for (const key of Object.keys(next.shortcutOverrides)) {
        if (key.startsWith(id + ":")) delete next.shortcutOverrides[key];
      }
      const previous = this.config;
      await this.commit(next);
      try {
        if (existing) await rename(dir, backup);
        if (files || preserve) await rename(stage, dir);
      } catch (error) {
        if (existing && !await pluginStat(dir)) await rename(backup, dir);
        await this.commit(previous);
        throw error;
      }
      if (existing) await rm(backup, { recursive: true, force: true });
      await this.scan();
      return this.snapshot();
    } finally {
      await rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }
  install(path: string): Promise<PluginImport> {
    return this.run(async () => {
      const { plugin, files } = parsePluginZip(await bounded(path, ZIP_LIMIT), this.appVersion);
      const status = this.plugins.some(p => p.id === plugin.id) ? "updated" : "installed";
      return { plugin, status, snapshot: await this.replace(plugin.id, files, true) };
    });
  }
  uninstall(id: string, deleteData: boolean) {
    return this.revokeDuring(candidate => candidate === id, async () => {
      if (typeof deleteData !== "boolean" || !this.plugins.some(p => p.id === id)) throw Error("Unknown plugin.");
      return this.replace(id, null, !deleteData);
    });
  }
}
