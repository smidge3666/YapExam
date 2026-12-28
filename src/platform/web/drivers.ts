import type { CredentialStorageAdapter, LogShareSink } from "../../app/main/router-host.js";
import { MOBILE_DATA_ROOT, type MobileFsBackend } from "../mobile/fs-backend.js";
import type { YapExamNativePlugin } from "../mobile/native-plugin.js";
import { MAX_PDF_BYTES } from "../../app/main/fs.js";

async function sessionVault(): Promise<CredentialStorageAdapter> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return {
    describe: async () => ({ available: true, weak: false, backend: "browser_session" }),
    async encrypt(plaintext) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
      return { blob: Buffer.concat([iv, new Uint8Array(encrypted)]) };
    },
    async decrypt(blob) {
      const bytes = new Uint8Array(blob);
      const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
      return { plaintext: new TextDecoder().decode(data), shouldReEncrypt: false };
    },
  };
}

function pickFile() {
  return new Promise<File | null>((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".pdf,application/pdf";
    input.hidden = true;
    const cleanup = () => {
      input.onchange = null;
      input.oncancel = null;
      input.remove();
    };
    input.onchange = () => {
      const file = input.files?.[0] ?? null;
      cleanup();
      resolve(file);
    };
    input.oncancel = () => { cleanup(); resolve(null); };
    document.body.append(input);
    try { input.click(); }
    catch (error) { cleanup(); reject(error); }
  });
}

function logDownload(name: string): LogShareSink {
  const parts: BlobPart[] = [];
  return {
    async write(chunk) { parts.push(typeof chunk === "string" ? chunk : new Uint8Array(chunk)); },
    async publish() {},
    async finish() {
      const link = document.createElement("a");
      link.download = name;
      const type = name.endsWith(".json") ? "application/json" : "application/octet-stream";
      link.href = URL.createObjectURL(new Blob(parts, { type }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      return "shared";
    },
    async abort() { parts.length = 0; },
  };
}

export async function browserDrivers(fs: MobileFsBackend): Promise<YapExamNativePlugin> {
  const send = globalThis.fetch.bind(globalThis);
  return {
    credentials: await sessionVault(),
    async pickPdfFile() {
      const file = await pickFile();
      if (!file) return null;
      if (file.size > MAX_PDF_BYTES || !/\.pdf$/i.test(file.name)) throw new Error("Choose a PDF up to 200 MiB.");
      const path = MOBILE_DATA_ROOT + "/picker-" + crypto.randomUUID() + ".pdf";
      await fs.writeFile(path, new Uint8Array(await file.arrayBuffer()), 0o600);
      void navigator.storage?.persist?.().catch(() => {});
      return {
        path, fileName: file.name,
        async release() {
          try { await fs.rm(path, false); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        },
      };
    },
    async beginLogShare(name) { return logDownload(name); },
    async openExternalUrl() { throw new Error("Browser sign-in is unavailable."); },
    async loopbackListen() { throw new Error("Browser sign-in is unavailable."); },
    copyText: text => navigator.clipboard.writeText(text),
    async httpOpen(request) {
      const url = new URL(request.url);
      if (url.protocol !== "https:" || url.username || url.password) throw new TypeError("HTTPS required.");
      return send(request, { credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer" });
    },
    speechOpen(url, headers, events) {
      const target = new URL(url);
      const token = /^Token ([\w.-]+)$/.exec(headers.Authorization ?? "")?.[1];
      if (!token || target.origin !== "wss://api.deepgram.com" || target.pathname !== "/v1/listen") throw new Error("Unsupported speech request.");
      const socket = new WebSocket(url, ["token", token]);
      socket.binaryType = "arraybuffer";
      const released = new Promise<void>(resolve => {
        socket.onclose = event => { events.close(event.code); resolve(); };
      });
      socket.onopen = () => events.open(101);
      socket.onmessage = event => events.message(event.data);
      socket.onerror = () => events.error();
      function close() { socket.close(); return released; }
      return {
        async send(data) {
          if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 512 * 1024) throw new Error("Speech unavailable.");
          socket.send(data);
        },
        close, terminate: close,
      };
    },
  };
}
