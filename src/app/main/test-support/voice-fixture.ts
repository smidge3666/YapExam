import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { appPaths, sessionDir } from "../paths.js";
import { sha256File } from "../fs.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "../analysis/analysis-docs.js";
import { pageDocKey } from "../analysis/run-manifest.js";
import { SessionAnalysisService } from "../analysis/session-analysis.js";
import { parseSchema } from "../analysis/schema-parser.js";
import type { VoiceHost, VoicePeer } from "../voice/answer-service.js";
import type { OpenSpeechSocket } from "../voice/deepgram-stream.js";
import { trackTempDir } from "./temp-dirs.js";

export const IDS = { subjectId: "a".repeat(32), sessionId: "b".repeat(32), runId: "run-synthetic", unitId: "1(a)" };
export const SECOND = { ...IDS, sessionId: "c".repeat(32) };
export const RAW = "SYNTHETIC_SPOKEN_CANARY";
export const SECRET = "SYNTHETIC_CREDENTIAL_CANARY";
export const FINAL = "SYNTHETIC_EDIT_CANARY";
const schemaFile = `---
schema_id: offline
sections:
  - id: example
    heading_pattern: [Example]
    length_limit: {max_words: 4}
language:
  by_medium:
    BM: {allowed: [ms], normalize_to: ms}
    DLP: {allowed: [ms, en], normalize_to: en}
  code_switch: {mixed_above: 0.05, wrong_at_or_above: 0.8, min_tagged_fraction: 0.8}
  exempt_terms: []
---
# Example`;
const parsed = parseSchema(schemaFile);
if (!parsed.ok) throw new Error(parsed.message);
const schema = parsed.schema;

export class FakeSpeech extends EventTarget {
  readyState = 0;
  bufferedAmount = 0;
  constructor(private readonly opts: { order: string[]; tag: string; waitClose?: Promise<void> }) { super(); }
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
  close() {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.opts.order.push("socket:close");
    void Promise.resolve(this.opts.waitClose).then(() => this.terminate());
  }
  terminate() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.opts.order.push("socket:closed");
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1000 }));
  }
  result() {
    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ type: "Results", start: 0, is_final: true,
      channel: { alternatives: [{ transcript: RAW, words: [{ word: RAW, language: this.opts.tag, start: 0, end: 0.1 }] }] },
    }) }));
  }
  send(data: string | ArrayBuffer) {
    if (data === '{"type":"CloseStream"}') queueMicrotask(() => { if (this.readyState === 1) { this.result(); this.close(); } });
  }
}

export async function voiceFixture(options: { host?: Partial<VoiceHost>; tag?: string; waitClose?: Promise<void>; waitOpen?: Promise<void> } = {}) {
  const paths = appPaths(await trackTempDir("spm4b-voice-"));
  const sockets: FakeSpeech[] = [], order: string[] = [];
  const notify = vi.fn();
  const formatter = vi.fn<VoiceHost["format"]>(async () => "synthetic normalized");
  const speech: OpenSpeechSocket = (_url, headers) => {
    if (headers.Authorization !== `Token ${SECRET}`) throw new Error("synthetic header mismatch");
    const s = new FakeSpeech({ order, tag: options.tag ?? "ms", waitClose: options.waitClose });
    sockets.push(s);
    void Promise.resolve(options.waitOpen).then(() => { if (s.readyState === 0) s.open(); });
    return { ws: s as unknown as WebSocket, status: () => 101, terminate: () => s.terminate(), dispose() {} };
  };
  const build = () => new SessionAnalysisService(paths, {
    policy: async () => { policy.onRead?.(); await policy.gate; return { schema, digest: policy.digest, medium: policy.medium }; },
    credential: async () => ({ profile: "nova-3-multilingual", credential: SECRET }),
    acquireCapture: () => { order.push("lease:acquire"); return () => { order.push("lease:released"); }; },
    acquireFormat: () => () => {},
    format: formatter, socket: speech, notify, ...options.host,
  });
  const policy: { digest: string; medium: string; gate?: Promise<void>; onRead?: () => void } = { digest: "synthetic-digest", medium: "BM" };
  const resourcesDir = join(paths.userData, "resources");
  const service = build();
  async function seed(ids = IDS) {
    const dir = sessionDir(paths, ids.subjectId, ids.sessionId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "question.pdf"), "%PDF-1.4 synthetic fixture");
    await service.ensureOpenForRead(ids.subjectId, ids.sessionId);
    const harness = await service.harnessForTest(ids.subjectId, ids.sessionId);
    const questionSha256 = await sha256File(join(dir, "question.pdf"));
    await harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      Object.assign(manifest, { runId: ids.runId, status: "complete", questionSha256, pageKeys: ["q:01", "q:02"] });
      for (const [i, key] of manifest.pageKeys.entries()) {
        const page = await tx.doc(PageAnalysisDoc, pageDocKey(ids.runId, key), key);
        Object.assign(page, { runId: ids.runId, status: "committed", pageKind: "question", pageNumber: i + 1, sectionTag: "example", units: [{
          unitId: ids.unitId, isContinuation: i > 0, questionText: "synthetic question", box: { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
          questionMarks: null, schemeMaxMarks: null, trailingParentTotal: null, scoringRule: "unknown", selectionInstruction: null, criteria: [], figureRefs: [],
        }] });
      }
    }, ctx);
    return { dir, harness };
  }
  const peer = () => ({
    identity: {}, live: vi.fn(() => true),
    send: vi.fn((_channel: "voice:transcript" | "voice:state", _payload: unknown) => {}),
  });
  return { paths, service, sockets, order, notify, formatter, build, seed, policy, peer, resourcesDir };
}

export async function recordTake(service: SessionAnalysisService, peer: VoicePeer, ids = IDS) {
  const answer = service.voice(ids.subjectId, ids.sessionId);
  const first = await answer.start(peer, ids);
  const capture = { ...ids, captureId: first.captureId };
  answer.chunk(peer, { ...capture, seq: 0, pcm: new Uint8Array([1, 2, 3, 4]).buffer });
  await answer.stop(peer, { ...capture, mode: "finish", lastSeq: 0, reason: "release" });
  return { ...ids, draftId: first.draftId };
}
