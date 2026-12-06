import { copyFile, readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { expect, it } from "vitest";
import { loadDurable } from "../durable.js";
import { AnalysisRunner } from "./analysis-runner.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily } from "./analysis-docs.js";
import { pageDocKey, attemptDocKey } from "./run-manifest.js";
import { ManualSchemeDoc, repairKey } from "./manual-scheme.js";
import { AnswerDoc, answerKey } from "../voice/answer-docs.js";
import { GradeDoc, gradeKey, GraderTask } from "../grading/grade-task.js";
import { FormatterTask } from "../voice/formatter-task.js";
import { AnalyzePageTask } from "./page-task.js";

// Explicit migration rehearsal only. The directory is always under ignored tmp/;
// this test never enumerates or opens any real app profile.
const mode = process.env.YAPEXAM_MIGRATION_MODE;
const dir = join(process.cwd(), "tmp", "pi-legacy-rehearsal");
const source = join(dir, "legacy.sqlite");
const backup = join(dir, "backup.sqlite");
const candidate = join(dir, "candidate.sqlite");
const expectedPath = join(dir, "expected.json");
const runId = "migration-run";
const seed = { runId, unitId: "1(a)" };
const gradeId = { ...seed, answerRevision: 1, gradingInputDigest: "fixture-digest" };
const uncertainId = { ...gradeId, unitId: "1(b)" };

async function open(path: string) {
  const d = await loadDurable();
  const registry = AnalysisRunner.registry(() => { throw new Error("Unexpected provider dispatch"); });
  registry.install({ name: "voice", tasks: [FormatterTask] as never });
  registry.install({ name: "grade", tasks: [GraderTask] as never });
  return d.Harness.open(await d.openNodeSqliteStorage(path), { models: () => { throw new Error("Unexpected model lookup"); }, registry }, ctx);
}

async function evidence(h: Awaited<ReturnType<typeof open>>) {
  return {
    root: (await h.root(ctx)).id,
    manifest: await h.snapshot(AnalysisManifestDoc, ctx),
    page: await h.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:01"), ctx),
    attempt: await h.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, "q:02"), 1), ctx),
    repair: await h.snapshot(ManualSchemeDoc, repairKey(runId, seed.unitId), ctx),
    answer: await h.snapshot(AnswerDoc, answerKey(seed), ctx),
    grade: await h.snapshot(GradeDoc, gradeKey(gradeId), ctx),
    uncertain: await h.snapshot(GradeDoc, gradeKey(uncertainId), ctx),
    tasks: (await h.inspect(ctx)).tasks.map(t => t.record.id).sort(),
  };
}

it.skipIf(!mode)("rehearses the pinned Durable storage transition on synthetic app documents", async () => {
  const d = await loadDurable();
  if (mode === "seed") {
    expect(d.version).toBe("1.5.2");
    await mkdir(dir, { recursive: true });
    await expect(stat(source)).rejects.toMatchObject({ code: "ENOENT" });
    const h = await open(source);
    try {
      const root = await h.root(ctx);
      await h.commit(async tx => {
        Object.assign(await tx.doc(AnalysisManifestDoc), { runId, status: "stopped", pageKeys: ["q:01", "q:02"] });
        Object.assign(await tx.doc(PageAnalysisDoc, pageDocKey(runId, "q:01"), "q:01"), { runId, status: "committed", pageNumber: 1, transcript: "Synthetic question", committedAt: 1 });
        Object.assign(await tx.doc(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, "q:02"), 1), "q:02"), { runId, pageNumber: 2, attempt: 1, status: "failed", errorCode: "page_failed", committedAt: 2 });
        const repair = await tx.doc(ManualSchemeDoc, repairKey(runId, seed.unitId), seed.unitId);
        repair.correction = { revision: "correction-1", regions: [], content: { criteria: [{ id: "P1", text: "Synthetic criterion", marks: 1 }], schemeMaxMarks: 1, scoringRule: "sum_all", selectionInstruction: null } };
        const answer = await tx.doc(AnswerDoc, answerKey(seed), seed);
        answer.current = { ...seed, revision: 1, submissionId: "synthetic-submission", finalText: "Synthetic answer", rawTranscript: "", segments: [], normalizedText: null, formatId: null, answered: true, committedAt: 3, language: { status: "unassessed", basis: "typed_only", policyDigest: "synthetic", medium: "English", totalWords: 0, taggedWords: 0, exemptWords: 0, foreignWords: 0, proceeded: false } };
        answer.receipts.push({ submissionId: "synthetic-submission", digest: "synthetic-digest", revision: 1 });
        const grade = await tx.doc(GradeDoc, gradeKey(gradeId), gradeId);
        grade.state = "committed";
        grade.grade = { gradingInputDigest: gradeId.gradingInputDigest, committedAt: 4, route: { providerId: "synthetic", model: "synthetic", thinking: null }, criteria: [], sectionPolicy: { sectionTag: "A", lengthLimit: "none" }, lengthDeduction: null, awardedMarks: 1, finalMarks: 1, schemeMaxMarks: 1, confidence: { source: "grader_estimate", value: 1 } };
        const uncertain = await tx.doc(GradeDoc, gradeKey(uncertainId), uncertainId);
        uncertain.state = "uncertain";
        uncertain.attempt = { ...uncertainId, epoch: "lost", attemptId: "synthetic-attempt" };
        await tx.createTask(AnalyzePageTask, { runId, slot: "question", pageKey: "q:02", pageNumber: 2 }, { conversationId: root.id, ownership: { kind: "conversation" } });
      }, ctx);
      const saved = await evidence(h);
      expect(saved.tasks).toHaveLength(1);
      await writeFile(expectedPath, JSON.stringify(saved));
    } finally { await h.close(ctx); }
    const db = new DatabaseSync(source);
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" }); } finally { db.close(); }
    await copyFile(source, backup);
    await copyFile(backup, candidate);
  } else {
    expect(d.version).toBe(mode === "restore" ? "1.5.2" : "1.8.0");
    const expected = JSON.parse(await readFile(expectedPath, "utf8"));
    const file = mode === "restore" ? join(dir, "restored.sqlite") : candidate;
    if (mode === "restore") await copyFile(backup, file);
    for (let i = 0; i < 2; i++) {
      const h = await open(file);
      try { expect(await evidence(h)).toEqual(expected); } finally { await h.close(ctx); }
    }
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
      const kind = mode === "restore" ? JSON.stringify("spm.voice.answer") : "spm.voice.answer";
      expect(db.prepare("SELECT kind FROM documents WHERE kind=?").all(kind)).toHaveLength(1);
    } finally { db.close(); }
    if (mode === "migrate") {
      const invalid = join(dir, "unmigratable.sqlite");
      await copyFile(backup, invalid);
      const corrupt = new DatabaseSync(invalid);
      try { corrupt.prepare("UPDATE documents SET key_value=? WHERE kind=?").run(JSON.stringify("synthetic\0key"), JSON.stringify("spm.voice.answer")); } finally { corrupt.close(); }
      const before = await readFile(invalid);
      await expect(open(invalid)).rejects.toThrow(/lone surrogate or NUL/);
      expect(await readFile(invalid)).toEqual(before);
      const check = new DatabaseSync(invalid, { readOnly: true });
      try { expect(check.prepare("SELECT kind FROM documents WHERE kind=?").all(JSON.stringify("spm.voice.answer"))).toHaveLength(1); } finally { check.close(); }
    }
  }
});
