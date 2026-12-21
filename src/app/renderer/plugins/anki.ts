import type { PracticeDetail } from "@shared/practice.js";
import type { GradeRow } from "@shared/analysis.js";
import type { AnswerAddress, AnswerRun } from "@shared/voice.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { unwrap } from "./host.js";

export async function flagForAnki(ctx: PluginContext, input: AnswerAddress | PracticeDetail) {
  let message: string;
  let tone: "success" | "error";
  try {
    const source = await unwrap(window.harness["plugins:ankiCapture"]("images" in input ? {
      practiceId: input.id, revision: input.revision, assessmentRevision: input.assessmentRevision, digest: input.digest,
    } : input));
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

export async function flagGradesForAnki(ctx: PluginContext, run: AnswerRun, rows: GradeRow[],
  progress: (done: number) => void, language: "en" | "ms") {
  let added = 0, existing = 0, failed = 0;
  for (const { unitId, revision, grade } of rows) {
    if (!grade) continue;
    try {
      const source = await unwrap(window.harness["plugins:ankiCapture"]({
        ...run, unitId, expectedGrade: { revision, digest: grade.gradingInputDigest, committedAt: grade.committedAt },
      }));
      const { flag } = await import("../../../plugins/core/anki/library.js");
      if (await flag(source)) added++;
      else existing++;
    } catch { failed++; }
    progress(added + existing + failed);
  }
  const message = language === "ms"
    ? `Anki · ${added} disimpan · ${existing} sedia ada · ${failed} gagal`
    : `Anki · ${added} saved · ${existing} already flagged · ${failed} failed`;
  try { ctx.ui.showToast(message, failed ? "error" : "success"); } catch { /* Disabled during capture. */ }
}
