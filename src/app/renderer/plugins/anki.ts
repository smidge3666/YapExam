import type { AnkiSelection, CaptureAction, CaptureOutcome } from "@shared/anki.js";
import type { AnalysisBridge } from "../analysis-bridge.js";
import { capture } from "../../../plugins/core/anki/capture.js";
import { currentAppLanguage } from "../i18n.js";

import type { PracticeDetail } from "@shared/practice.js";
import type { GradeRow } from "@shared/analysis.js";
import type { AnswerRun } from "@shared/voice.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { unwrap } from "./host.js";

export async function flagForAnki(ctx: PluginContext, input: PracticeDetail) {
  let message: string;
  let tone: "success" | "error";
  try {
    const source = await unwrap(window.harness["plugins:ankiCapture"]({
      practiceId: input.id, revision: input.revision, assessmentRevision: input.assessmentRevision, digest: input.digest,
    }));
    const { flag } = await import("../../../plugins/core/anki/library.js");
    const added = await flag(source);
    message = added ? "Question saved to Anki." : "Already in Anki. Your edits are unchanged.";
    tone = "success";
  } catch (error) {
    message = error instanceof Error && error.name === "Error" ? error.message : "Could not save this question to Anki.";
    tone = "error";
  }
  try { ctx.ui.showToast(message, tone); } catch { /* Disabled during capture. */ }
}

function toast(ctx: PluginContext, message: string, tone: "info" | "success" | "error") {
  try { ctx.ui.showToast(message, tone); } catch { /* Plugin disabled. */ }
}

export async function submitAnki(ctx: PluginContext, input: AnkiSelection) {
  const ms = currentAppLanguage() === "ms";
  toast(ctx, ms ? "Anki · Menyimpan permintaan…" : "Anki · Submitting…", "info");
  try {
    const count = await unwrap(window.harness["plugins:ankiSubmit"](input));
    toast(ctx, (ms ? "Anki · Dalam giliran " : "Anki · Queued ") + count, "success");
    refreshAnkiCaptures();
  } catch {
    toast(ctx, ms ? "Anki · Permintaan gagal disimpan." : "Anki · Could not queue questions.", "error");
  }
}

export function flagGradesForAnki(ctx: PluginContext, run: AnswerRun, rows: GradeRow[]) {
  return submitAnki(ctx, { ...run, rows: rows.map(({ unitId, revision, grade }) => ({
    unitId, expectedGrade: { revision, digest: grade!.gradingInputDigest, committedAt: grade!.committedAt },
  })) });
}

export function flagUnitsForAnki(ctx: PluginContext, run: AnswerRun, unitIds: readonly string[]) {
  return submitAnki(ctx, { ...run, rows: unitIds.map(unitId => ({ unitId })) });
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
export function refreshAnkiCaptures() { capture.wake?.(); }

export function startAnki(ctx: PluginContext, bridge: AnalysisBridge, navigating: () => boolean) {
  const controller = new AbortController();
  const { signal } = controller;
  let running = false, requested = false;
  let action: CaptureAction | undefined;
  let failedIds: string[] = [];
  async function drain() {
    const { receipts, retire, flag } = await import("../../../plugins/core/anki/library.js");
    async function ack(id: string, outcome: CaptureOutcome) {
      signal.throwIfAborted();
      const summary = await unwrap(window.harness["plugins:ankiAck"]({ id, outcome }));
      if (outcome === "saved" || outcome === "existing") await retire(id);
      if (!summary || signal.aborted) return;
      const { saved, existing, failed } = summary;
      toast(ctx, currentAppLanguage() === "ms"
        ? `Anki · ${saved} disimpan · ${existing} sedia ada · ${failed} gagal`
        : `Anki · ${saved} saved · ${existing} already flagged · ${failed} failed`, failed ? "error" : "success");
    }
    // A committed copy may already have been edited, exported or removed.
    for (const receipt of await receipts()) await ack(receipt.id, receipt.outcome);
    while (!signal.aborted) {
      requested = false;
      const command = action;
      action = undefined;
      const status = await unwrap(window.harness["plugins:ankiStatus"](command));
      signal.throwIfAborted();
      failedIds = status.failedIds;
      capture.update(status);
      if (!status.next) return;
      if (navigating()) { await pause(100); continue; }
      const { id } = status.next;
      const outcome = await bridge.withCapture(status.next, async session => {
        const result = await unwrap(window.harness["plugins:ankiConsume"](id));
        signal.throwIfAborted();
        if (session.aborted) return "gone";
        if (typeof result === "string") return result;
        try { return await flag(result, id, AbortSignal.any([signal, session])) ? "saved" : "existing"; }
        catch { return session.aborted ? "gone" : "failed"; }
      });
      if (outcome === "busy") { await pause(500); continue; }
      if (outcome === "gone") continue;
      await ack(id, outcome);
      await pause(0);
    }
  }
  function wake(command?: "retry" | "dismiss") {
    if (signal.aborted) return;
    if (command) action = { kind: command, ids: failedIds };
    if (running) { requested = true; return; }
    running = true;
    void drain().catch(() => {
      if (signal.aborted) return;
      toast(ctx, currentAppLanguage() === "ms" ? "Anki · Semak storan dan cuba lagi." : "Anki · Check storage and retry.", "error");
      capture.update({ ...capture.snapshot(), storageError: true });
    }).finally(() => {
      running = false;
      if (requested) wake();
    });
  }
  ctx.onCleanup(() => controller.abort());
  capture.wake = wake;
  wake();
  return () => { controller.abort(); if (capture.wake === wake) capture.wake = undefined; };
}
