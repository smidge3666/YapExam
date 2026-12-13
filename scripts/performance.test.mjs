import { it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { statSync, readFileSync, copyFileSync, writeFileSync } from "node:fs";
import { trackTempDir } from "../src/app/main/test-support/temp-dirs.js";
import { appPaths, practiceDatabaseFile } from "../src/app/main/paths.js";
import { SubjectStore } from "../src/app/main/subject-store.js";
import { SessionStore } from "../src/app/main/session-store.js";
import { countPdfPages } from "../src/app/main/analysis/pdf-page-count.js";
import { PracticeStore, practiceContentDigest } from "../src/app/main/practice-store.js";
import { emptyUnit } from "../src/shared/gradable-unit.js";
import { encodeBase64 } from "../src/platform/mobile/capacitor-bridge.js";
import { createCapacitorFsBackend } from "../src/platform/mobile/capacitor-fs-backend.js";
import * as mobile from "../src/platform/mobile/shims/node-fs-promises.js";

const corpus = process.env.YAPEXAM_CORPUS;
const scan = "fixtures/40-scan.pdf";
const text = "fixtures/40-text.pdf";
const median = values => values.sort((a,b) => a-b)[Math.floor(values.length/2)];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
async function measure(label, run, repetitions = 5) {
  const samples = [];
  for (let i = 0; i <= repetitions; ++i) {
    global.gc?.();
    const cpu = process.cpuUsage();
    const start = performance.now();
    const result = await run();
    const wallMs = performance.now() - start;
    const { user, system } = process.cpuUsage(cpu);
    if (i) samples.push({ wallMs, cpuMs: (user + system)/1000,
      ...result });
  }
  console.log(label, Object.fromEntries(Object.keys(samples[0]).map(k =>
    [k, +median(samples.map(s => s[k])).toFixed(3)])));
}

// Optional, offline. See docs/testing.md. Setup and rasterization are outside timed regions.
it.runIf(process.env.YAPEXAM_BENCH === "1")("measures paper workflows", async () => {
  const root = await trackTempDir("yapexam-perf-");
  const paths = appPaths(root);
  const subjects = new SubjectStore(paths);
  const subjectId = (await subjects.create("Benchmark")).id;
  const sessions = new SessionStore(paths, subjects);
  const inventory = corpus ? JSON.parse(readFileSync("test-manifest.json", "utf8")).inventory : [];
  for (const item of inventory) {
    const path = join(corpus, item.name);
    expect(hash(readFileSync(path))).toBe(item.sha256);
  }
  const papers = corpus ? inventory.map(item => join(corpus, item.name)) : [text];
  const pick = path => sessions.pickPdf("question", async () => path);
  await measure("pick scan", () => pick(scan).then(() => ({})));
  await measure("pick corpus", async () => { for (const path of papers) await pick(path); });
  await measure("count scan", async () => { expect(await countPdfPages(scan)).toBe(40); });
  await measure("count corpus", async () => {
    for (const [i,path] of papers.entries()) expect(await countPdfPages(path)).toBe(inventory[i]?.pages ?? 40);
  });
  const q = corpus ? join(corpus, inventory[7].name) : scan;
  const s = corpus ? join(corpus, inventory[3].name) : text;
  await measure("pick + import pair", async () => {
    const pdfs = [];
    for (const [slot,path] of [["question",q],["scheme",s]]) {
      const { selectionId } = await sessions.pickPdf(slot, async () => path);
      pdfs.push({ slot, selectionId });
    }
    const session = await sessions.create({ subjectId, name: "Pair", pdfs });
    expect(session.questionPdf.bytes).toBe(statSync(q).size);
  });
  // Actual shim and codec, Node substitutes for the native filesystem and its JSON transport.
  const from = "/__yapexam_data__/picked.pdf", to = "/__yapexam_data__/copy.pdf";
  const dest = join(root,"copy.pdf");
  let base64Bytes;
  mobile.setMobileFsBackend(createCapacitorFsBackend({
    fsStat: async () => ({ kind:"file", size:statSync(q).size, mode:384, mtimeMs:1, ctimeMs:1 }),
    fsReadFile: async () => {
      const bytes = readFileSync(q).toString("base64");
      base64Bytes += bytes.length;
      return { bytes };
    },
    fsWriteFile: async ({ bytes }) => {
      base64Bytes += bytes.length;
      writeFileSync(dest, Buffer.from(bytes,"base64"));
    },
    fsCopyFile: async () => copyFileSync(q,dest),
  }));
  try {
    await measure("mobile copy mock", async () => {
      base64Bytes = 0;
      await mobile.copyFile(from,to);
      return { base64Bytes };
    }, 3);
    expect(hash(readFileSync(dest))).toBe(hash(readFileSync(q)));
  } finally { mobile.setMobileFsBackend(undefined); }

  const raster = (path,page) => {
    const bytes = execFileSync("pdftoppm", ["-png","-scale-to","1800","-f",String(page),"-singlefile",path], { maxBuffer: 8388608 });
    return { bytes, checksum:hash(bytes), visualDigest:hash(bytes), box:[0,0,1,1], mimeType:"image/png" };
  };
  const source = { subjectId, sessionId:"b".repeat(32), runId:"c".repeat(32), sessionLabel:"Paper",
    questionSha256:hash(readFileSync(q)), schemeSha256:hash(readFileSync(s)) };
  const snapshots = [];
  for (const page of [2,3,4]) {
    const qKey = "q:0"+page, sKey = "s:0"+page;
    const assets = [
      { ...raster(q,page), id:"q", pageKey:qKey, figureId:"source-page-"+qKey, evidenceKind:"question" },
      { ...raster(s,page), id:"s", pageKey:sKey, figureId:"source-page-"+sKey, evidenceKind:"scheme" },
    ];
    for (let part = 0; part < 4; part++) {
      const unitId = page + "-" + part;
      const box = [0,part/4,1,0.25];
      const region = { pageKey:sKey, pageNumber:page, partIndex:0, fragmentId:"scheme", box };
      const marks = { status:"resolved", maximum:2, source:"agreement", questionMaximum:2, schemeMaximum:2, childrenMaximum:null };
      const snapshot = {
        snapshotVersion:4, practiceSubjectKey:subjectId, liveSubjectId:subjectId, subjectLabel:"Benchmark",
        settings:{ schemaId:"fixture" }, schemaDigest:"a".repeat(64), schemaLanguage:"en", schemaVisionGrading:true,
        source:{ ...source, unitId, locator:unitId },
        unit:{ ...emptyUnit(unitId), runId:source.runId, questionText:"Explain.", structureRevision:"d".repeat(64),
          requiresVisualGrading:true, fragments:[{pageKey:qKey,partIndex:0,fragmentId:"question",box}],
          marks:{...marks,children:[],shared:false}, schemeRegions:[region],
          rubric:{contractVersion:4, unitId, schemeText:"Explanation", completeness:"complete", fragments:[region], marks} },
        stimuli:[{pageKey:qKey,text:"Explain."}], assets, capture:"automatic", gradingBlock:null, originalGrade:null,
      };
      snapshot.digest = practiceContentDigest(snapshot);
      snapshots.push(snapshot);
    }
  }
  const png = new Uint8Array(snapshots[0].assets[0].bytes);
  expect(encodeBase64(png)).toBe(Buffer.from(png).toString("base64"));
  await measure("encode page PNG", () => ({ base64Bytes: encodeBase64(png).length }));
  const store = await PracticeStore.open(paths);
  try {
    const ids = [];
    const start = performance.now();
    for (const snapshot of snapshots) ids.push((await store.save(snapshot,snapshot.source)).card.id);
    console.log("save 12 cards ms", performance.now()-start);
    await measure("review 12 cards", async () => {
      let imageBytes = 0;
      for (const id of ids) {
        const card = await store.detail(id,"display");
        expect(card.assets.length).toBe(2);
        for (const image of card.images) imageBytes += image.bytes.length;
      }
      return { imageBytes };
    });
    await measure("read grading evidence", async () => {
      for (const id of ids) expect((await store.detail(id)).images.length).toBe(2);
    });
  } finally { await store.close(); }
  console.log("closed SQLite bytes", statSync(practiceDatabaseFile(paths)).size);
}, 180000);

// Separate worker so corpus reads, SQLite and earlier measurements do not set the peak.
it.runIf(process.env.YAPEXAM_SCAN_ONLY === "1")("measures isolated scan count", async () => {
  expect(await countPdfPages(text)).toBe(40);
  const before = process.memoryUsage().rss;
  const start = performance.now();
  expect(await countPdfPages(scan)).toBe(40);
  console.log({ ms: performance.now()-start, before, peak: process.resourceUsage().maxRSS * 1024 });
});
