import { openRunnerFixture } from "./analysis.js";
import { listenLoopback, streamChat } from "./loopback.js";
import { visionPage, visionReply } from "./vision-page.js";
import { createServer, type ServerResponse } from "node:http";
import { expect, onTestFinished, vi } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { pageKeyFor } from "../analysis/run-manifest.js";
import { AnalysisRunner } from "../analysis/analysis-runner.js";
import { type PageCallInput } from "../analysis/page-model-caller.js";

export const ctx: Context = BACKGROUND_CONTEXT;
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);

export async function openRun(options?: {
  readonly failPages?: readonly string[];
  readonly onCall?: (pageKey: string) => void;
  readonly baseUrl?: string;
  readonly registry?: ReturnType<typeof AnalysisRunner.registry>;
}) {
  return openRunnerFixture({
    ...options, png: PNG, promptHash: "c".repeat(64),
    fails: key => options?.failPages?.includes(key) ?? false,
  });
}

export const fingerprint = {
  questionSha256: "q-sha",
  schemeSha256: "s-sha",
  pageRanges: { question: null, scheme: null },
};

type CallContext = Pick<PageCallInput, "slot" | "pageNumber" | "previousOpenUnitId" | "previousSectionHeading" | "previousSectionInstruction">;
export async function heldEndpoint(autoDelayMs?: number) {
  const requests: CallContext[] = [];
  const held = new Map<string, ServerResponse>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const disconnected: string[] = [];
  let peak = 0;
  const slotPeak = { question: 0, scheme: 0 };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const body = JSON.parse(raw) as { messages: { role: string; content: { type: string; text: string }[] }[] };
      const input = JSON.parse(body.messages.find(m => m.role === "user")!.content.find(c => c.type === "text")!.text) as CallContext;
      requests.push(input);
      const key = pageKeyFor(input.slot, input.pageNumber);
      held.set(key, res);
      res.on("close", () => {
        if (held.get(key) === res) {
          held.delete(key);
          if (!res.writableEnded) disconnected.push(key);
        }
      });
      peak = Math.max(peak, held.size);
      for (const slot of ["question", "scheme"] as const) {
        slotPeak[slot] = Math.max(slotPeak[slot], [...held.keys()].filter(k => k.startsWith(slot === "question" ? "q:" : "s:")).length);
      }
      if (autoDelayMs !== undefined) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (held.get(key) === res) endpoint.release(key);
        }, autoDelayMs);
        timers.add(timer);
      }
    });
  });
  const { baseUrl, close } = await listenLoopback(server);
  const endpoint = {
    baseUrl, requests, disconnected,
    get peak() { return peak; }, slotPeak,
    wait: (pageKey: string) => vi.waitFor(() => expect(held.has(pageKey)).toBe(true), { timeout: 3_000, interval: 5 }),
    release(pageKey: string, fail: boolean | number = false) {
      const res = held.get(pageKey)!;
      expect(res).toBeDefined();
      held.delete(pageKey);
      if (typeof fail === "number") {
        res.writeHead(fail, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "synthetic error" } }));
        return;
      }
      const input = requests.findLast(r => pageKeyFor(r.slot, r.pageNumber) === pageKey)!;
      const unitId = `${input.slot === "question" ? input.pageNumber : input.pageNumber + 10}(a)`;
      const page = { ...visionPage(input.slot, { unitId }), sectionHeading: `${input.slot} section ${input.pageNumber}`,
        ...(input.slot === "question" ? { sectionInstruction: `question instruction ${input.pageNumber}` } : {}) };
      streamChat(res, { id: "chatcmpl-test", model: "m", text: fail ? "invalid" : visionReply(page) });
    },
    close() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      return close();
    },
  };
  onTestFinished(endpoint.close);
  return endpoint;
}

export function inputFor(conversationId: Awaited<ReturnType<typeof openRun>>["conversationId"], runId: string, questionPages: number[], schemePages: number[]) {
  return { subjectId: "s".repeat(32), sessionId: "t".repeat(32), conversationId, runId, questionPages, schemePages, fingerprint, context: ctx };
}

export function v4InputFor(
  conversationId: Awaited<ReturnType<typeof openRun>>["conversationId"],
  runId: string,
  questionPages: number[],
  schemePages: number[],
  visionConcurrency: number,
) {
  return {
    ...inputFor(conversationId, runId, questionPages, schemePages),
    extractionVersion: 4 as const,
    visionConcurrency,
    structure: {
      pageCounts: { question: Math.max(1, ...questionPages), scheme: Math.max(1, ...schemePages) },
      promptHash: "d".repeat(64),
      routeHash: "e".repeat(64),
      code: null,
    },
  };
}

export async function heldV4Endpoint() {
  const requests: { slot: "question" | "scheme"; pageNumber: number; version: number }[] = [];
  const held = new Map<string, ServerResponse>();
  const disconnected: string[] = [];
  let peak = 0;
  const slotPeak = { question: 0, scheme: 0 };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const body = JSON.parse(raw) as { messages: { role: string; content: { type: string; text: string }[] }[] };
      const input = JSON.parse(body.messages.find(m => m.role === "user")!.content.find(c => c.type === "text")!.text) as {
        slot: "question" | "scheme"; pageNumber: number; version: number;
      };
      requests.push(input);
      const key = pageKeyFor(input.slot, input.pageNumber);
      held.set(key, res);
      res.on("close", () => {
        if (held.get(key) === res) {
          held.delete(key);
          if (!res.writableEnded) disconnected.push(key);
        }
      });
      peak = Math.max(peak, held.size);
      for (const slot of ["question", "scheme"] as const) {
        slotPeak[slot] = Math.max(slotPeak[slot], [...held.keys()].filter(k => k.startsWith(slot === "question" ? "q:" : "s:")).length);
      }
    });
  });
  const { baseUrl, close } = await listenLoopback(server);
  return {
    baseUrl,
    requests,
    disconnected,
    get peak() { return peak; },
    slotPeak,
    wait: (pageKey: string) => vi.waitFor(() => expect(held.has(pageKey)).toBe(true), { timeout: 3_000, interval: 5 }),
    release(pageKey: string, malformed = false) {
      const res = held.get(pageKey)!;
      expect(res).toBeDefined();
      held.delete(pageKey);
      const input = requests.findLast(r => pageKeyFor(r.slot, r.pageNumber) === pageKey)!;
      const obs = JSON.stringify({
        version: 4,
        fragments: [{
          printedLabel: `${input.pageNumber}(a)`,
          markdown: `${input.slot} page ${input.pageNumber}`,
          box: [0.1, 0.1, 0.8, 0.2],
          kind: "text",
          marks: { text: "[2]", amounts: [2] },
          requiresVisualGrading: false,
          figureRefs: [],
        }],
        figures: [],
      });
      streamChat(res, { id: "chatcmpl-v4", model: "m", text: malformed ? "not JSON" : obs });
    },
    close,
  };
}
