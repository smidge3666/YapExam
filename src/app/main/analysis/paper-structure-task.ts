import type { AgentLogMetadata, AgentLogStatus } from "@shared/analysis.js";
import type { Tx } from "@earendil-works/pi-durable";
import { loadDefinitionHelpers } from "../durable.js";
import type { FormatterLog } from "../voice/formatter-caller.js";
import { StructureCallFault, type PaperStructureCaller, type StructureProvenance } from "./paper-structure-caller.js";
import { verifyStructure, quarantineStructure } from "./paper-structure-validation.js";
import { assembleStructure } from "./paper-structure-assembler.js";
import type { AssembledStructure, StructureError, StructureSnapshot, VerifiedStructure } from "./paper-structure-types.js";

const { defineDocFamily, defineTask } = await loadDefinitionHelpers();
type Identity = { runId: string; inputDigest: string };
export type PaperStructureTaskInput = Identity & { attemptId: string; retryNotDispatched?: boolean };
type Status = "new" | "admitted" | "initial_dispatched" | "repair_admitted" | "repair_dispatched" | "ready" | "review" | "uncertain";
/** Dispatched means admitted immediately before transport; an absent provider
 * receipt is still uncertain. The QA guard independently counts actual sends. */
type Receipt = { kind: "initial" | "repair"; dispatched: boolean; usage: NonNullable<FormatterLog["usage"]> | null; errors: StructureError[] };
export type PaperStructureRecord = Identity & { version: 4; attemptId: string | null; status: Status;
  provenance: StructureProvenance | null; receipts: Receipt[]; code: string | null; errors: StructureError[];
  verified: VerifiedStructure | null; projection: AssembledStructure | null; committedAt: number | null };
export const paperStructureKey = (i: Identity) => JSON.stringify([i.runId, i.inputDigest]);
const identity = (i: Identity): Identity => ({ runId: i.runId, inputDigest: i.inputDigest });
export const PaperStructureDoc = defineDocFamily<PaperStructureRecord, Identity>({
  kind: "spm.analysis.paperStructure", version: 1, scope: "session", family: true,
  initial: seed => ({ ...seed, version: 4, attemptId: null, status: "new", provenance: null, receipts: [],
    code: null, errors: [], verified: null, projection: null, committedAt: null }), checkpointWhen: () => true,
});

export type PaperStructureLive = {
  snapshot: StructureSnapshot;
  caller: PaperStructureCaller;
  signal?: AbortSignal;
  report?(phase: "dispatch" | "response" | "settle", metadata: Pick<AgentLogMetadata, "attempt" | "inputBytes" | "ms" | "verifyMs" | "commitMs" | "model" | "thinking" | "usage"> & { status?: AgentLogStatus }): void;
  /** Check authoritative run/digest and owner inside the same transaction as admission/commit. */
  isCurrent(tx: Tx, input: PaperStructureTaskInput): Promise<boolean>;
  publish?(tx: Tx, record: PaperStructureRecord): Promise<void>;
};
type Result = { status: "ready" | "review" | "uncertain" | "stale" | "already_admitted"; code: string | null };
const terminal = (result: Result) => ({ status: "terminal", outcome: { status: "completed", result } } as const);
const owned = (record: PaperStructureRecord, input: PaperStructureTaskInput) => record.attemptId === input.attemptId;
const pending = (status: Status) => status === "admitted" || status === "initial_dispatched" || status === "repair_admitted" || status === "repair_dispatched";
const uncertain = (status: Status) => status === "initial_dispatched" || status === "repair_dispatched";
export const canRetryStructureRecord = (record: PaperStructureRecord | undefined): boolean =>
  !!record && record.status === "review" && record.receipts.length === 0 &&
  ["oversize", "route", "prompt", "unknown_capacity", "interrupted"].includes(record.code ?? "");
const safeCode = (error: unknown) => error instanceof StructureCallFault ? error.code : "response";
const matchesInput = (active: PaperStructureLive | undefined, input: PaperStructureTaskInput): active is PaperStructureLive =>
  !!active && active.snapshot.runId === input.runId && active.snapshot.input.inputDigest === input.inputDigest &&
  active.snapshot.promptHash === active.caller.promptHash && active.caller.promptHash === active.caller.provenance.promptHash;

export function createPaperStructureTask(live?: (input: PaperStructureTaskInput) => PaperStructureLive | undefined) {
  return defineTask<PaperStructureTaskInput, { phase: "structure" }, Result>({
    name: "spm.analysis.paperStructure", version: 1, initial: () => ({ phase: "structure" }),
    phases: {
      structure: async ({ input }, runtime, context) => {
        const active = live?.(input);
        const signal = active?.signal ? AbortSignal.any([runtime.signal, active.signal]) : runtime.signal;
        const key = paperStructureKey(input), seed = identity(input);
        const snapshot = active?.snapshot;
        const matches = matchesInput(active, input);
        let claimed = false;
        // Claim only once per digest. A resumed phase cannot replay a dispatched
        // request, even if the same attempt identity is still in the checkpoint.
        await runtime.commit(async tx => {
          const record = await tx.doc(PaperStructureDoc, key, seed);
          if (record.status !== "new" && !(input.retryNotDispatched && canRetryStructureRecord(record) && matches &&
              !signal.aborted && await active.isCurrent(tx, input))) {
            if (owned(record, input) && pending(record.status)) {
              record.status = uncertain(record.status) ? "uncertain" : "review";
              record.code = "interrupted";
              if (matches && await active.isCurrent(tx, input)) {
                record.verified = quarantineStructure(active.snapshot, "interrupted");
                record.projection = assembleStructure(active.snapshot, record.verified);
                record.committedAt = Date.now();
                await active.publish?.(tx, record);
              }
            }
            return terminal({ status: "already_admitted", code: record.code });
          }
          if (!matches || !active || signal.aborted || !await active.isCurrent(tx, input)) return terminal({ status: "stale", code: "stale" });
          record.attemptId = input.attemptId;
          record.status = "admitted";
          record.provenance = active.caller.provenance;
          record.code = null;
          record.errors = [];
          record.verified = null;
          record.projection = null;
          record.committedAt = null;
          claimed = true;
          return undefined;
        }, context);
        if (!claimed || !active || !snapshot || runtime.signal.aborted) return;
        let verified: VerifiedStructure | null = null, errors: StructureError[] = [], code: string | null = null;
        let kind: Receipt["kind"] = "initial";
        let usage: Receipt["usage"] = null;
        let verifyMs = 0;
        const verify = (raw: string) => {
          const startedAt = performance.now();
          try { return verifyStructure(snapshot, raw); }
          finally { verifyMs += performance.now() - startedAt; }
        };
        const invoke = async (content: string) => {
          signal.throwIfAborted();
          const { inputBytes } = active.caller.preflight(content, snapshot.sources.size);
          const attempt = kind === "initial" ? 1 : 2;
          let dispatchedAt: number | undefined;
          let status: AgentLogStatus = "failed";
          usage = null;
          const route = { model: active.caller.provenance.modelId, thinking: active.caller.thinking };
          try {
            const result = await active.caller.call(content, signal, async () => {
              signal.throwIfAborted();
              await runtime.commit(async tx => {
                const record = await tx.doc(PaperStructureDoc, key, seed);
                if (!owned(record, input) || signal.aborted || !await active.isCurrent(tx, input) ||
                    record.status !== (kind === "initial" ? "admitted" : "repair_admitted")) throw new StructureCallFault("interrupted");
                record.status = kind === "initial" ? "initial_dispatched" : "repair_dispatched";
                record.receipts.push({ kind, dispatched: true, usage: null, errors: [] });
                return undefined;
              }, context);
              signal.throwIfAborted();
              dispatchedAt = performance.now();
              active.report?.("dispatch", { attempt, inputBytes, ...route });
            }, (phase, metadata) => { if (phase === "response") usage = metadata.usage ?? null; });
            status = "responded";
            return result;
          } finally {
            if (dispatchedAt !== undefined) active.report?.("response", {
              attempt, ...route, ...(usage ? { usage } : {}), ms: performance.now() - dispatchedAt, status: signal.aborted ? "aborted" : status,
            });
          }
        };
        try {
          const raw = await invoke(JSON.stringify({ input: snapshot.input, repair: null }));
          signal.throwIfAborted();
          const first = verify(raw);
          verified = first.verified;
          errors = first.errors;
          if (errors.length) {
            const repair = JSON.stringify({ input: snapshot.input, repair: { proposal: first.parsed, errors } });
            // Preflight repair before consuming its admission; a failed initial
            // transport call never reaches this branch.
            active.caller.preflight(repair, snapshot.sources.size);
            await runtime.commit(async tx => {
              const record = await tx.doc(PaperStructureDoc, key, seed);
              if (!owned(record, input) || record.status !== "initial_dispatched" || signal.aborted ||
                  !await active.isCurrent(tx, input)) throw new StructureCallFault("interrupted");
              record.receipts[0]!.usage = usage;
              record.receipts[0]!.errors = errors;
              record.errors = errors;
              record.status = "repair_admitted";
              return undefined;
            }, context);
            kind = "repair";
            const repaired = await invoke(repair);
            signal.throwIfAborted();
            const second = verify(repaired);
            verified = second.errors.some(e => e.global) ? first.verified : second.verified;
            errors = second.errors;
          }
          if (errors.length) code = "validation";
        } catch (error) {
          code = signal.aborted ? "interrupted" : safeCode(error);
          // The prior deterministic result may safely isolate components; a
          // transport failure never grants any additional readiness.
        }
        if (runtime.signal.aborted) return;
        if (signal.aborted) { verified = null; code = "interrupted"; }
        const assembleAt = performance.now();
        const final = verified ?? quarantineStructure(snapshot, code ?? "unverified");
        const projection = assembleStructure(snapshot, final);
        verifyMs += performance.now() - assembleAt;
        const commitAt = performance.now();
        let status: AgentLogStatus | undefined;
        await runtime.commit(async tx => {
          const record = await tx.doc(PaperStructureDoc, key, seed);
          if (!owned(record, input) || !pending(record.status)) return terminal({ status: "already_admitted", code: record.code });
          if (!await active.isCurrent(tx, input)) {
            record.status = uncertain(record.status) ? "uncertain" : "review";
            record.code = "stale";
            return terminal({ status: "stale", code: "stale" });
          }
          const receipt = record.receipts.at(-1);
          if (receipt?.kind === kind) { receipt.usage = usage; receipt.errors = errors; }
          if (signal.aborted) {
            const quarantined = quarantineStructure(snapshot, "interrupted");
            record.verified = quarantined;
            record.projection = assembleStructure(snapshot, quarantined);
            code = "interrupted";
          } else { record.verified = final; record.projection = projection; }
          record.errors = errors;
          record.code = code;
          record.committedAt = Date.now();
          const transportUncertain = (code === "response" || code === "interrupted" || code === "timeout") && uncertain(record.status);
          record.status = transportUncertain ? "uncertain" : code || errors.length || projection.reviewRegions.length || projection.pairing !== "paired" ? "review" : "ready";
          await active.publish?.(tx, record);
          status = signal.aborted ? "aborted" : record.status === "uncertain" ? "uncertain" : record.status === "ready" ? "committed" : "warning";
          return terminal({ status: record.status, code });
        }, context);
        if (status) active.report?.("settle", { verifyMs, commitMs: performance.now() - commitAt, status });
      },
    },
    abort: ({ input }, runtime, context) => runtime.commit(async tx => {
      const record = await tx.doc(PaperStructureDoc, paperStructureKey(input), identity(input));
      if (owned(record, input) && pending(record.status)) {
        record.status = uncertain(record.status) ? "uncertain" : "review";
        record.code = "interrupted";
        const active = live?.(input);
        if (matchesInput(active, input) && await active.isCurrent(tx, input)) {
          record.verified = quarantineStructure(active.snapshot, "interrupted");
          record.projection = assembleStructure(active.snapshot, record.verified);
          record.committedAt = Date.now();
          await active.publish?.(tx, record);
        }
      }
      return { status: "terminal", outcome: { status: "aborted" } };
    }, context),
  });
}
export const PaperStructureTask = createPaperStructureTask();
