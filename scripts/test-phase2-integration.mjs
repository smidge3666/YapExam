// Automated Phase 2 shell/error integration checks against the real Electron app.
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, copyFile, writeFile, rm, readFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const userData = await mkdtemp(join(tmpdir(), "spm-phase2-integration-"));
const port = await new Promise((resolve) => { const server = createServer(); server.listen(0, "127.0.0.1", () => { const value = server.address().port; server.close(() => resolve(value)); }); });
const ids = { validSubject: "1".repeat(32), validSession: "2".repeat(32), missingSubject: "3".repeat(32), missingSession: "4".repeat(32), corruptSubject: "5".repeat(32), corruptSession: "6".repeat(32) };
const manifest = (subjectId, sessionId, name) => ({ version: 1, id: sessionId, subjectId, name, createdAt: new Date().toISOString(), questionPdf: { fileName: "question.pdf", bytes: 100, sha256: "0".repeat(64) }, schemePdf: null, pairing: "unknown", pairingNote: null });
async function makeSubject(subjectId, name, sessionId, sessionName, file) {
  const dir = join(userData, "subjects", subjectId, "sessions", sessionId); await mkdir(dir, { recursive: true });
  await writeFile(join(userData, "subjects", subjectId, "subject.json"), JSON.stringify({ version: 1, id: subjectId, name, createdAt: new Date().toISOString(), settings: { medium: "BM", schemaId: null, customModels: [] }, sessionCount: 1 }));
  await writeFile(join(dir, "session.json"), JSON.stringify(manifest(subjectId, sessionId, sessionName)));
  if (file === "valid") await copyFile("fixtures/40-text.pdf", join(dir, "question.pdf"));
  if (file === "corrupt") await writeFile(join(dir, "question.pdf"), "%PDF-1.7\nthis is corrupt\n%%EOF\n");
}
await makeSubject(ids.validSubject, "Valid delete", ids.validSession, "Valid session", "valid");
await makeSubject(ids.missingSubject, "Missing test", ids.missingSession, "Missing session", "missing");
await makeSubject(ids.corruptSubject, "Corrupt test", ids.corruptSession, "Corrupt session", "corrupt");
const electron = spawn("node_modules/electron/dist/electron", ["out/main/index.mjs", `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { env: { ...process.env, NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
const cleanup = async () => { try { process.kill(-electron.pid, "SIGKILL"); } catch {} await rm(userData, { recursive: true, force: true }); };
const checks = [];
const check = (name, pass, detail = "") => { checks.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };
try {
  let page; for (let i = 0; i < 150; i++) { try { const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()); page = list.find((x) => x.type === "page" && x.webSocketDebuggerUrl); if (page) break; } catch {} await sleep(150); }
  const { default: WebSocket } = await import("ws"); const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
  let id = 0; const pending = new Map(); ws.on("message", (raw) => { const m = JSON.parse(raw); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(m.error) : p.resolve(m.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); });
  const evalJs = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  await send("Runtime.enable"); await sleep(1000);
  const open = async (subject, session) => evalJs(`(async()=>{const b=(t,c)=>[...document.querySelectorAll('button')].find(x=>x.textContent?.includes(t)&&(!c||x.className.includes(c)));b(${JSON.stringify(subject)},'tree-row')?.click();await new Promise(r=>setTimeout(r,150));b('Sessions')?.click();await new Promise(r=>setTimeout(r,150));b(${JSON.stringify(session)},'session-row')?.click();await new Promise(r=>setTimeout(r,900));return {viewer:!!document.querySelector('.pdf-viewer'),toasts:document.querySelectorAll('.toast').length};})()`);
  await open("Valid delete", "Valid session");
  await evalJs(`(async()=>{[...document.querySelectorAll('button')].find(x=>x.textContent?.includes('Delete session'))?.click();await new Promise(r=>setTimeout(r,500));})()`);
  check("deleting open session closes viewer", !(await evalJs("!!document.querySelector('.pdf-viewer')")));
  check("deleting open session removes folder", await access(join(userData, "subjects", ids.validSubject, "sessions", ids.validSession)).then(() => false).catch(() => true));
  await makeSubject(ids.validSubject, "Valid delete", ids.validSession, "Valid session", "valid");
  await open("Valid delete", "Valid session");
  await evalJs(`(async()=>{[...document.querySelectorAll('button')].find(x=>x.textContent?.trim()==='Close')?.click();await new Promise(r=>setTimeout(r,300));await window.harness['subject:delete']({subjectId:${JSON.stringify(ids.validSubject)}});})()`);
  check("deleting open subject closes viewer", !(await evalJs("!!document.querySelector('.pdf-viewer')")));
  check("deleting subject removes folder", await access(join(userData, "subjects", ids.validSubject)).then(() => false).catch(() => true));
  await open("Missing test", "Missing session"); await sleep(1800);
  const missingToast = await evalJs("[...document.querySelectorAll('.toast')].filter(x=>x.textContent.includes('Question paper error')).length");
  check("missing PDF produces one toast", missingToast === 1, String(missingToast));
  await open("Corrupt test", "Corrupt session"); await sleep(1800);
  const corruptToast = await evalJs("[...document.querySelectorAll('.toast')].filter(x=>x.textContent.includes('Question paper error')).length");
  check("corrupt PDF produces one toast", corruptToast === 2, String(corruptToast));
  const log = await readFile(join(userData, "logs", "main.log"), "utf8");
  check("missing PDF produces one error log", (log.match(/pdf\.render\.missing_file/g) ?? []).length === 1, log.split("\n").filter((x)=>x.includes("pdf.render")).join(" | "));
  check("corrupt PDF produces one error log", (log.match(/pdf\.render\.invalid_pdf/g) ?? []).length === 1, log.split("\n").filter((x)=>x.includes("pdf.render")).join(" | "));
  ws.close();
} finally { await cleanup(); }
if (checks.some((item) => !item.pass)) process.exitCode = 1;
