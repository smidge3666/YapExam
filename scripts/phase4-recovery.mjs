import assert from "node:assert/strict";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { eventually } from "./test-electron.mjs";

const answerRows = `SELECT r.content FROM document_revisions r JOIN documents d ON d.id = r.document_id
  WHERE d.kind = 'spm.voice.answer' ORDER BY r.seq DESC`;

function readDb(dir, read) {
  const db = new DatabaseSync(join(dir, "analysis-v5.sqlite"), { readOnly: true });
  try { return read(db); }
  finally { db.close(); }
}
export const readCell = dir => readDb(dir, db => JSON.parse(db.prepare(answerRows).get()?.content ?? "null"));
const formatTasks = dir => readDb(dir, db => db.prepare(`SELECT status, json_extract(record, '$.abandonOnRestart') AS abandon FROM tasks
  WHERE json_extract(record, '$.kind') = 'spm.voice.format' AND status <> 'terminal'`).all());
export const activeFormatTasks = dir => formatTasks(dir).length;

// Installed only by the disposable test entry, on the pinned Chord backend's actual
// DatabaseSync connection. No app switches, no imitation store, no timing guess.
export function installSqliteProbe({ gateFile, signalFile, dbPath, pathCanary }) {
  const exec = DatabaseSync.prototype.exec;
  const prepare = DatabaseSync.prototype.prepare;
  let fullDb;
  const reportFull = error => {
    if (error.errcode === 13) writeFileSync(signalFile, "SQLITE_FULL");
  };
  // A real SQLITE_FULL (13), produced by a page cap on one isolated DB, not by filling the host disk.
  DatabaseSync.prototype.exec = function (sql) {
    const verb = sql.trim().toUpperCase();
    if (!["BEGIN IMMEDIATE", "COMMIT", "ROLLBACK"].includes(verb) ||
      this.location() !== dbPath) return exec.call(this, sql);
    const gate = existsSync(gateFile) ? JSON.parse(readFileSync(gateFile, "utf8")) : null;
    if (verb === "BEGIN IMMEDIATE" && gate?.mode === "full") {
      unlinkSync(gateFile);
      const { page_count } = prepare.call(this, "PRAGMA page_count").get();
      exec.call(this, `PRAGMA max_page_count = ${page_count}`);
      if (!/^[a-z0-9-]+$/i.test(gate.marker)) throw Error("Invalid offline fault marker");
      // Force allocation even if the new answer itself fits in free pages.
      exec.call(this, `CREATE TEMP TRIGGER phase4_full BEFORE INSERT ON main.document_revisions
        WHEN instr(NEW.content, '${gate.marker}') > 0 BEGIN
          UPDATE durable_metadata SET next_id = hex(zeroblob(524288)) WHERE singleton = 1;
        END`);
      fullDb = this;
    }
    if (verb === "COMMIT" && (gate?.mode === "pre" || gate?.mode === "post") &&
      prepare.call(this, answerRows).get()?.content.includes(gate.marker)) {
      unlinkSync(gateFile);
      if (gate.mode === "post") exec.call(this, sql);
      writeFileSync(signalFile, gate.mode);
      // This thread cannot return an IPC result. Fail closed if the driver disappears.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);
      process.exit(90);
    }
    try { return exec.call(this, sql); }
    finally {
      if (verb === "ROLLBACK" && this === fullDb) {
        exec.call(this, "DROP TRIGGER phase4_full; PRAGMA max_page_count=1073741823");
        fullDb = undefined;
      }
    }
  };
  // Cached statements may have been prepared before the cap was armed.
  const memory = new DatabaseSync(":memory:");
  const statementProto = Object.getPrototypeOf(prepare.call(memory, "SELECT 1"));
  memory.close();
  const run = statementProto.run;
  statementProto.run = function (...args) {
    try { return run.apply(this, args); }
    catch (error) {
      if (fullDb && error.errcode === 13) {
        reportFull(error);
        // Seed a path in the lower-layer error (never in the answer/user payload).
        error.message += `: ${pathCanary}`;
      }
      throw error;
    }
  };
}

export async function recoveryChecks(ctx) {
  const { A, B, names, marks, loop, check } = ctx;
  await ctx.openAnswer(A);
  await ctx.type(marks.baseline);
  await ctx.click(".answer-panel button", "Send");
  await ctx.waitSaved(marks.baseline);
  const baseline = readCell(ctx.dir(A));
  check("baseline answer committed at revision 1", baseline?.current?.revision === 1 && baseline.current.finalText === marks.baseline);

  for (const point of ["warm", "capture", "format", "pre", "post"]) {
    const counts = loop.counts();
    const before = await ctx.audit();
    let pending;
    if (point === "warm") {
      await ctx.startHold();
      await eventually(() => loop.frames > counts.frames && loop.clients.size === 1, "live fake mic PCM before kill");
      assert.equal(await ctx.evaluate("window.phase4Tracks.at(-1)?.readyState"), "live");
    } else if (point === "capture") {
      // Only the single-take API owns a durable capture operation. Paper
      // holds use a warm connection and have no recoverable operation marker.
      const { captureId } = await ctx.value("voice:start", A);
      await ctx.evaluate(`window.harness["voice:chunk"]({...${JSON.stringify(A)},captureId:${JSON.stringify(captureId)},seq:0,pcm:new ArrayBuffer(3200)}).then(r=>{if(!r.ok)throw Error(r.error.code)})`);
      await eventually(() => loop.frames > counts.frames && loop.clients.size === 1, "live single-take PCM before kill");
    } else if (point === "format") {
      loop.holdFormatter = true;
      // Keep this canary out of the editor's independent draft autosave.
      const text = marks.interrupted;
      const { draftId, reviewId } = await ctx.value("answer:review", { ...A, draftId: null, text });
      pending = ctx.invoke("answer:normalize", { ...A, draftId, reviewId, text, requestId: "offline-interrupted" })
        .then(() => false, error => { if (!/CDP disconnected/.test(error.message)) throw error; return true; });
      await eventually(() => loop.held.at(-1)?.active, "Formatter request held at loopback before kill");
      assert.equal(activeFormatTasks(ctx.dir(A)), 1);
    } else {
      const text = point === "pre" ? marks.pre : marks.post;
      const reviewed = await ctx.value("answer:review", { ...A, draftId: null, text });
      const request = { ...A, draftId: reviewed.draftId, reviewId: reviewed.reviewId, submissionId: `offline-${point}`,
        expectedRevision: 1, finalText: text, formatId: null, proceedWrong: false };
      if (point === "post") ctx.postRequest = request;
      await ctx.arm(point, text);
      pending = ctx.invoke("answer:send", request).then(() => false, error => {
        if (!/CDP disconnected/.test(error.message)) throw error;
        return true;
      });
      await ctx.signal(point);
      assert.deepEqual(readCell(ctx.dir(A))?.current?.finalText, point === "pre" ? marks.baseline : marks.post);
      assert.equal((await ctx.audit()).counts["out:answer:send"], before.counts["out:answer:send"]);
    }
    const atKill = loop.counts();
    const exit = await ctx.kill();
    check(`${point}: SIGKILL at the witnessed boundary, no Send ACK`, exit.signal === "SIGKILL" && (!pending || await pending));
    await eventually(() => !loop.clients.size && !loop.held.some(x => x.active), "crash closed loopback connections");
    loop.holdFormatter = false;
    await ctx.boot();
    await ctx.openAnswer(A);
    const answer = (await ctx.value("answer:get", A)).answer;
    const visible = await ctx.waitSaved(point === "post" ? marks.post : marks.baseline);
    check(`${point}: reopen preserves exactly the committed revision and wording`, point === "post"
      ? answer.revision === 2 && answer.finalText === marks.post && visible.includes(marks.post) && readCell(ctx.dir(A)).receipts.length === 2
      : JSON.stringify(answer) === JSON.stringify(baseline.current) && visible.includes(marks.baseline) && readCell(ctx.dir(A)).receipts.length === 1);
    // A read-only reopen deliberately leaves the scheduler paused. Durable carries
    // the abandoned identity, not an executing task or replayable student text.
    const dangling = formatTasks(ctx.dir(A));
    assert.equal(dangling.length, Number(point !== "capture" && point !== "warm"));
    assert.ok(dangling.every(task => task.status === "pending" && task.abandon === 1));
    const expectedNotice = point === "capture" || point === "format";
    const notices = (await ctx.audit()).notifications.filter(n => n.code === "E_VOICE_INTERRUPTED");
    check(`${point}: only a durable interrupted capture/format reports interruption; no unsaved draft`,
      notices.length === Number(expectedNotice) && (!expectedNotice || notices[0].operation === point) &&
      await ctx.evaluate(`!document.querySelector('.answer-preview') && document.querySelector('.answer-editor textarea')?.value === ''`));
    if (point === "post") {
      const receipt = await ctx.value("answer:send", ctx.postRequest);
      check("explicit retry of lost ACK returns revision 2 without another write", receipt.revision === 2 && readCell(ctx.dir(A)).receipts.length === 2);
    }
    // Negative control for Vision: another session actually has a durable incomplete run.
    await ctx.open(names.vision);
    const unfinished = await ctx.value("analysis:state", B);
    assert.equal(unfinished.status, "stopped");
    assert.equal(unfinished.runId, B.runId);
    assert.ok(unfinished.pagesDone < unfinished.pagesTotal, "Vision fixture must be incomplete");
    await sleep(1200);
    const now = loop.counts();
    const audit = await ctx.audit();
    check(`${point}: zero automatic mic, STT, Formatter or Vision activity after both opens`,
      now.speech === atKill.speech && now.format === atKill.format && now.vision === atKill.vision &&
      ["in:voice:start", "in:voice:sessionOpen", "in:answer:normalize", "in:analysis:start", "media"].every(key => !audit.counts[key]),
      `trigger deltas STT=${atKill.speech - counts.speech} Formatter=${atKill.format - counts.format} Vision=${atKill.vision - counts.vision}; reopen deltas ${now.speech - atKill.speech}/${now.format - atKill.format}/${now.vision - atKill.vision}`);
    await ctx.openAnswer(A);
  }
  const log = await readFile(join(ctx.dir(A), "session-log.jsonl"), "utf8");
  const recovered = log.trim().split("\n").map(line => JSON.parse(line))
    .filter(row => row.scope === "voice.failure" && row.context?.code === "E_VOICE_INTERRUPTED");
  check("session log records both recoveries as safe metadata", ["format", "capture"].every(kind => recovered.some(row => row.context.operation === kind)));
}

export const writeGate = (path, mode, marker) => writeFile(path, JSON.stringify({ mode, marker }));
