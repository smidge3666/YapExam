import type { Protocol } from "electron";
import type { PluginStore } from "./plugin-store.js";

const types = new Map(Object.entries({
  js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json", svg: "image/svg+xml",
  png: "image/png", webp: "image/webp", woff2: "font/woff2", wasm: "application/wasm",
}));

export async function servePluginAsset(store: PluginStore, request: Pick<Request, "method" | "url">) {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" };
  const match = /^yapexam-plugin:\/\/([a-z0-9][a-z0-9-]{1,62})\/([^?#]+)(?:\?rev=\d+)?$/.exec(request.url);
  if (!match || request.method !== "GET") return new Response(null, { status: 400, headers });
  try {
    const relative = match[2]!.split("/").map(part => {
      const name = decodeURIComponent(part);
      if (name.includes("/")) throw Error();
      return name;
    }).join("/");
    const mime = types.get(/\.([a-z0-9]+)$/i.exec(relative)?.[1]?.toLowerCase() ?? "");
    if (!mime) throw Error();
    const bytes = await store.asset(match[1]!, relative);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": mime } });
  } catch { return new Response(null, { status: 404, headers }); }
}

export function registerPluginProtocol(protocol: Protocol, store: PluginStore) {
  protocol.handle("yapexam-plugin", request => servePluginAsset(store, request));
}
