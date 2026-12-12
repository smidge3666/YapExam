// The exact pinned snippets are checked so an SDK upgrade cannot silently
// remove a mobile-only fix. Do not change the desktop SDK.
const decodeJwtPayload = `function decodeMobileCodexJwtPayload(payload) {
    if (!payload || /[^A-Za-z0-9_-]/.test(payload) || payload.length % 4 === 1) throw new Error("Invalid JWT payload");
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(padded), c => c.charCodeAt(0)));
}
`;

function replaceExact(code: string, snippet: string, replacement: string): string {
  if (code.split(snippet).length !== 2) throw new Error("Mobile Codex SDK contract changed.");
  return code.replace(snippet, replacement);
}

function injectJwtDecoder(code: string, snippet: string, replacement: string): string {
  if (code.includes("decodeMobileCodexJwtPayload")) throw new Error("Mobile Codex SDK contract changed.");
  return decodeJwtPayload + replaceExact(code, snippet, replacement);
}

export function transformMobileCodexOAuth(code: string): string {
  const rng = `let _randomBytes = null;
if (typeof process !== "undefined" && (process.versions?.node || process.versions?.bun)) {
    import("node:crypto").then((m) => {
        _randomBytes = m.randomBytes;
    });
}`;
  return injectJwtDecoder(
    replaceExact(code, rng, 'import { randomBytes as _randomBytes } from "node:crypto";'),
    'const decoded = atob(payload);',
    'const decoded = decodeMobileCodexJwtPayload(payload);',
  );
}

export function transformMobileCodexResponses(code: string): string {
  return injectJwtDecoder(code, 'const payload = JSON.parse(atob(parts[1]));',
    'const payload = JSON.parse(decodeMobileCodexJwtPayload(parts[1]));');
}
