/** POSIX-only paths. Mobile's synthetic absolute filesystem is rooted at /. */
export const sep = "/";
export const delimiter = ":";
function check(path: string): void {
  if (typeof path !== "string") throw new TypeError("Path must be a string");
}
export function isAbsolute(path: string): boolean { check(path); return path.startsWith("/"); }
export function normalize(path: string): string {
  check(path);
  const absolute = isAbsolute(path), trailing = path.endsWith("/");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length && parts[parts.length - 1] !== "..") parts.pop();
      else if (!absolute) parts.push(part);
    } else parts.push(part);
  }
  const result = parts.join("/") || (absolute ? "" : ".");
  return (absolute ? "/" : "") + result + (trailing && result ? "/" : "");
}
export function join(...paths: string[]): string {
  paths.forEach(check);
  return normalize(paths.filter(Boolean).join("/"));
}
export function resolve(...paths: string[]): string {
  paths.forEach(check);
  let result = "";
  for (let i = paths.length - 1; i >= 0; i--) {
    const part = paths[i];
    if (!part) continue;
    result = part + "/" + result;
    if (isAbsolute(part)) break;
  }
  const value = normalize((result.startsWith("/") ? "" : "/") + result);
  return value.length > 1 ? value.replace(/\/$/, "") : value;
}
export function relative(from: string, to: string): string {
  const a = resolve(from).split("/").filter(Boolean), b = resolve(to).split("/").filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}
export function dirname(path: string): string {
  check(path);
  if (!path) return ".";
  let end = path.length - 1;
  while (end >= 0 && path[end] === "/") end--;
  if (end < 0) return "/";
  const slash = path.lastIndexOf("/", end);
  if (slash < 0) return ".";
  if (slash === 0) return "/";
  if (slash === 1 && path[0] === "/") return "//";
  return path.slice(0, slash);
}
export function basename(path: string, suffix?: string): string {
  check(path);
  if (suffix !== undefined) check(suffix);
  const value = path.replace(/\/+$/, "");
  const base = value.slice(value.lastIndexOf("/") + 1);
  return suffix && base.endsWith(suffix) ? base.slice(0, -suffix.length) : base;
}
export function extname(path: string): string {
  const base = basename(path), dot = base.lastIndexOf(".");
  return dot <= 0 || base === ".." ? "" : base.slice(dot);
}
export const posix = { sep, delimiter, isAbsolute, normalize, join, resolve, relative, dirname, basename, extname };
export default posix;
