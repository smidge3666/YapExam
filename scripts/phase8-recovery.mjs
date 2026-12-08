// Gate 8a. Run scripts/phase5-offline.mjs --gate-8a on an isolated Linux display after building.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { readdir, readFile, readlink } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { eventually } from "./test-electron.mjs";

// 8c: same built-app fixture as 8a, but on 40 scanned question pages + 40 text scheme pages.
export async function profileLongPaper({browser, pid, dir, page, poll, close, open, inspect}) {
  const evaluate = expr => page.evaluate(expr);
  const workers = async () => (await page.send("Target.getTargets")).targetInfos.filter(t => t.type === "worker").length;
  const slotFds = async () => (await Promise.all((await readdir(`/proc/${pid}/fd`)).map(async fd => {
    try { return await readlink(`/proc/${pid}/fd/${fd}`); } catch (e) { if (e.code !== 'ENOENT') throw e; return ''; }
  }))).filter(path => path.startsWith(dir + '/'));
  // Like Phase 2, report RSS of the profile's renderer process(es), not Electron main or system RAM.
  const renderers = async () => (await browser.send('SystemInfo.getProcessInfo')).processInfo
    .filter(p => p.type.toLowerCase() === 'renderer').map(p => p.id).sort();
  const pids = await renderers(); assert.ok(pids.length, 'dedicated renderer for this profile');
  const rss = async () => Math.round((await Promise.all(pids.map(async id => Number(/^VmRSS:\s+(\d+) kB$/m.exec(await readFile(`/proc/${id}/status`,'utf8'))[1])))).reduce((a,b)=>a+b,0)/1024);
  await page.send('Emulation.setCPUThrottlingRate',{rate:4});
  await eventually(async () => await workers() === 0 && !(await slotFds()).length, 'setup paper released');
  const initial = await rss();
  const endPage = n => `[...document.querySelectorAll('.pdf-scroll')].every(el=>el.querySelector('.pdf-page[data-page="${n}"] canvas[data-page="${n}"]'))`;
  const sweep = direction => evaluate(`(async () => {
    const panes = [...document.querySelectorAll('.pdf-scroll')];
    const steps = Math.max(...panes.map(p=>Math.ceil((p.scrollHeight-p.clientHeight)/(p.clientHeight*0.8))));
    const times = []; let last;
    for (let i=0; i<=steps; i++) {
      const ts = await new Promise(r=>requestAnimationFrame(r)); if(last!==undefined) times.push(ts-last); last=ts;
      for(const p of panes) p.scrollTop = (p.scrollHeight-p.clientHeight)*(${direction}===1 ? i/steps : 1-i/steps);
    }
    return times;
  })()`);
  await evaluate(`window.addEventListener('pdf-viewer-metrics', ({detail:m}) => {
    const s=window.viewerSample; if(!s) return;
    s.canvases=Math.max(s.canvases,m.liveCanvases); s.stale=Math.max(s.stale,m.stalePaints); s.errors=Math.max(s.errors,m.pageErrors);
  })`);
  const frames=[], runs=[];
  for(let pass=1;pass<=10;pass++) {
    await evaluate('window.viewerSample={canvases:0,stale:0,errors:0}');
    let sampling=true, peak=0;
    const samples=(async()=>{while(sampling){ peak=Math.max(peak,await rss()); await sleep(180); }})();
    try {
      await open();
      await evaluate(`document.querySelector('.pdf-pane-actions button[aria-pressed="false"]').click()`);
      await poll(`document.querySelectorAll('.pdf-scroll').length===2 && [...document.querySelectorAll('.pdf-scroll')].every(p=>p.querySelectorAll('.pdf-page').length===40) && ${endPage(1)}`, 'both 40-page viewers painted page 1');
      assert.equal(await workers(),2);
      await inspect();
      frames.push(...await sweep(1));
      await poll(endPage(40), 'both last pages painted');
      await poll(`!document.querySelector('[data-testid=grade-review]') && !document.querySelector('.pdf-page[data-page="40"] .pdf-overlay-mark')`, 'last pages have no stale feedback or marks');
      frames.push(...await sweep(-1));
      await poll(endPage(1), 'both first pages repainted');
      await inspect();
    } finally { sampling=false; await samples; }
    const m=await evaluate('window.viewerSample');
    assert.ok(m.canvases>0 && m.canvases<=8 && m.errors===0 && m.stale===0,JSON.stringify(m));
    await close();
    await poll(`!document.querySelector('.pdf-page, .pdf-scroll canvas, .pdf-overlay-mark, [data-testid=grade-review]')`, 'paper canvases and feedback removed');
    await eventually(async()=>await workers()===0 && !(await slotFds()).length,'no PDF workers or main paper handles');
    await sleep(1800); // fixed idle delay; no forced PDF cleanup or GC
    assert.deepEqual(await renderers(),pids);
    const row={pass,peakMiB:peak,closedMiB:await rss(),...m}; runs.push(row); console.log('8c cycle',JSON.stringify(row));
  }
  frames.sort((a,b)=>a-b);
  console.log('8c profile',JSON.stringify({initialClosedMiB:initial,frames:frames.length,p95ms:+frames[Math.floor(frames.length*.95)].toFixed(1),peakMiB:Math.max(...runs.map(r=>r.peakMiB))}));
}

const committed = `SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
  WHERE d.kind='spm.grading.grade' AND json_extract(r.content,'$.state')='committed'
  AND json_extract(r.content,'$.unitId')=? ORDER BY r.seq`;
const database = dir => join(dir, "analysis-v5.sqlite");
function firstGrade(dir) {
  const db = new DatabaseSync(database(dir), { readOnly: true });
  try {
    const rows = db.prepare(committed).all("1(a)");
    assert.equal(rows.length, 1, "exactly one committed revision for the first grade");
    return JSON.parse(rows[0].content);
  } finally { db.close(); }
}

// Disposable test entry only. Paper B is fresh. Its first committed grade is the cut.
// Block *inside* the SQLite call after native COMMIT, so the task cannot acknowledge it.
export function installCommitProbe(dir, witness) {
  if (existsSync(witness)) return; // never arm again on recovery
  const exec = DatabaseSync.prototype.exec;
  DatabaseSync.prototype.exec = function(sql) {
    if (sql.trim().toUpperCase() === "COMMIT" && this.location() === database(dir) &&
        this.prepare(committed).get("1(a)")) {
      exec.call(this, sql);
      writeFileSync(witness, "post-commit");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);
      process.exit(91); // fail if the driver didn't kill this blocked process
    }
    return exec.call(this, sql);
  };
}

export async function checkRecovery({ A, B, loop, witness, open, select, button, saved, answerAll, openLog,
  waitState, progress, verifyScores, openFeedback, score, poll, check, noExtra, boot, kill }) {
  const gradeButton = label => button(label, "#session-panel-grading");
  const retryRow = '[data-testid=grade-failure][data-unit-id="1(b)"]';
  for (const [paper, mid] of [[A, true], [B, false]]) {
    const start = loop.requests.length;
    const assertCalls = (...ids) => assert.deepEqual(loop.requests.slice(start).map(row => row.unitId), ids);
    await open(paper);
    await answerAll(paper);
    if (mid) loop.holdUnit = "1(b)";
    await gradeButton("Grade saved answers");
    if (mid) await eventually(() => loop.held && !loop.held.closed, "second request held at local grader");
    else await eventually(() => existsSync(witness), "native grade COMMIT returned; task still blocked");
    const first = firstGrade(paper.dir); // independent read before SIGKILL
    assert.equal(first.answerRevision, 1);
    assert.equal(first.grade.finalMarks, 1);
    await kill();
    if (mid) await eventually(() => loop.held.closed, "SIGKILL closed the unanswered second request");
    const atKill = mid ? ["1(a)", "1(b)"] : ["1(a)"];
    assertCalls(...atKill);
    check(mid ? "SIGKILL: A committed, B request received without reply, C never sent" :
      "SIGKILL: A readable after native COMMIT, caller blocked before acknowledgement; B never sent", true);

    await boot();
    await open(paper);
    await openLog();
    const expected = mid ? ["committed", "uncertain", "ungraded"] : ["committed", "ungraded"];
    const s = await waitState(paper, s => !s.running && s.rows.length === expected.length, "paused grading");
    assert.deepEqual(s.rows.map(row => row.state), expected);
    assert.deepEqual(s.rows[0].grade, first.grade);
    assert.ok(s.rows.slice(1).every(row => row.grade === null));
    for (const [i, u] of paper.units.entries()) { await select(paper, i); await saved(u.text); }
    await progress(1, paper.units.length);
    await select(paper, 0);
    await openFeedback(); await score(1, 2);
    await poll(`document.querySelector('.grade-items li:nth-child(1)')?.textContent.includes('Correct: light energy') && document.querySelector('.grade-items li:nth-child(2)')?.textContent.includes('Missing: chlorophyll')`, "saved mark-item evidence");
    await noExtra(start + atKill.length, "paused reopen: exact answers, A's score and evidence, and log read with zero calls");
    if (mid) await poll(`document.querySelector(${JSON.stringify(retryRow)})?.innerText.includes('Not marked') &&
      document.querySelector(${JSON.stringify(retryRow)}).innerText.includes('may already have been charged')`, "B unmarked with possible-charge warning");
    await gradeButton("Continue grading");
    if (mid) {
      await progress(2, 3);
      await waitState(paper, s => !s.running && s.rows[1].state === "uncertain" && s.rows[2].state === "committed", "Continue finished C only");
      assertCalls(...atKill, "1(c)");
      await button("Retry", retryRow);
    }
    try {
      await verifyScores(paper);
    } catch (error) {
      const state = await waitState(paper, () => true, "recovery failure snapshot");
      const db = new DatabaseSync(database(paper.dir), { readOnly: true });
      try {
        console.error("Recovery diagnostics", JSON.stringify({ mid, rows: state.rows.map(({ unitId, state, code }) => ({ unitId, state, code })), requests: loop.requests.slice(start).map(row => row.unitId),
          tasks: db.prepare("SELECT id,kind,status,abort_requested FROM tasks ORDER BY id").all(),
          grades: db.prepare("SELECT json_extract(content,'$.unitId') unit, json_extract(content,'$.state') state, json_extract(content,'$.code') code FROM document_revisions r JOIN documents d ON d.id=r.document_id WHERE d.kind='spm.grading.grade' ORDER BY r.seq").all() }));
      } finally { db.close(); }
      throw error;
    }
    assertCalls(...atKill, ...(mid ? ["1(c)", "1(b)"] : ["1(b)"]));
    assert.deepEqual(firstGrade(paper.dir), first); // same grade identity, attempt, marks and timestamp
    check(mid ? "Continue sent only C; targeted Retry sent B once; all 3 scores visible, A unchanged" :
      "Continue sent only B; both scores visible, exactly one unchanged committed grade for A", true);
  }
}
