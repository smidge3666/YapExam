export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;

export const PLUGIN_ROLE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const PLUGIN_ROLE_KEY_PATTERN = /^plugin:[a-z0-9][a-z0-9-]{1,62}:[a-z0-9][a-z0-9-]{0,39}$/;
export function pluginRoleKey(pluginId: string, roleId: string) {
  return `plugin:${pluginId}:${roleId}` as const;
}

export function assertPluginId(id: string): string {
  if (typeof id !== "string" || !PLUGIN_ID_PATTERN.test(id)) throw Error("Invalid plugin ID.");
  return id;
}

export function assetSegments(path: string): string[] {
  const parts = path.split("/");
  if (path.length > 1024 || parts[0]?.toLowerCase() === "data.json" || parts.some(part =>
    !part || part === "." || part === ".." || /[\\\x00-\x1f:*?"<>|]|[. ]$/.test(part) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) throw Error("Invalid plugin asset path.");
  return parts;
}
