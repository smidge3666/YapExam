import { ndJsonStream, type AnyRequest } from "@agentclientprotocol/sdk";
import { AntigravityProvider } from "../../app/main/antigravity/provider.js";
import { AcpFault } from "../../app/main/antigravity/acp.js";
import { decodeBase64 } from "./capacitor-bridge.js";

type Operation = { id: string };
export interface AndroidAgy {
  agyLogin(options: Operation): Promise<{ outcome: "connected" | "login" | "keyring" | "timeout" | "unavailable" }>;
  agyStart(options: Operation & { instructions: string }): Promise<void>;
  agyRequest(options: Operation & { request: AnyRequest }): Promise<void>;
  agyRead(options: Operation): Promise<{ bytes: string }>;
  agyClose(options: Operation & { completed?: boolean }): Promise<void>;
}

/** The CLI owns OAuth, including its callback. No credentials, browser URL,
 * executable path, shell arguments or arbitrary stdin cross this bridge. */
export function createAndroidAntigravity(bridge: AndroidAgy) {
  return new AntigravityProvider("disconnected", async () => ({
    async login(signal) {
      const op = { id: crypto.randomUUID() };
      const cancel = () => { void bridge.agyClose(op).catch(() => {}); };
      signal.addEventListener("abort", cancel, { once: true });
      try {
        const { outcome } = await bridge.agyLogin(op);
        return outcome === "connected" ? null : outcome;
      } finally { signal.removeEventListener("abort", cancel); }
    },
    launch: instructions => async () => {
      const op = { id: crypto.randomUUID() };
      await bridge.agyStart({ ...op, instructions });
      return {
        // Native code supplies its own private workspace for session/new.
        cwd: "/",
        stream(maxMessageBytes) {
          const input = new ReadableStream<Uint8Array>({
            async pull(controller) {
              const { bytes } = await bridge.agyRead(op);
              if (!bytes) controller.close();
              else controller.enqueue(decodeBase64(bytes));
            },
          });
          // Use the same bounded SDK framing as desktop for replies. Send
          // structured requests so native can restrict methods and arguments.
          const reject = () => { throw new AcpFault("response"); };
          const { readable } = ndJsonStream(new WritableStream({ write: reject }), input, { maxMessageBytes });
          return {
            readable,
            writable: new WritableStream({
              async write(request) {
                if (!("method" in request)) return reject();
                if (request.method === "session/cancel") return; // close kills this single-turn process
                if (!("id" in request)) return reject();
                await bridge.agyRequest({ ...op, request });
              },
            }),
          };
        },
        close: completed => bridge.agyClose({ ...op, completed }),
      };
    },
  }));
}
