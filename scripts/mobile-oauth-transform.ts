// The exact pinned snippets are checked so an SDK upgrade cannot silently
// remove either mobile-only fix. Do not change the desktop SDK.
export function transformMobileCodexOAuth(code: string): string {
  const rng = /let _randomBytes = null;\nif \(typeof process[^\n]+\n    import\("node:crypto"\)\.then\(\(m\) => \{\n        _randomBytes = m.randomBytes;\n    \}\);\n\}/;
  const jwt = 'const decoded = atob(payload);';
  if (!rng.test(code) || code.split(jwt).length !== 2) throw new Error("Mobile OAuth SDK contract changed.");
  return code.replace(rng, 'import { randomBytes as _randomBytes } from "node:crypto";')
    .replace(jwt, `if (!/^[A-Za-z0-9_-]+$/.test(payload) || payload.length % 4 === 1) return null;
        const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
        const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(padded), c => c.charCodeAt(0)));`);
}
