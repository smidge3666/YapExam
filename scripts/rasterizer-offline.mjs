// Built Electron acceptance for the analysis raster and minimized-window handoff. Requires npm run build, Node 22+,
// the repository's ignored paper-pdfs fixtures, and a desktop. All model traffic
// is sent to the counted localhost endpoint; the supplied API key is a dummy.
// Usage: node scripts/rasterizer-offline.mjs [--png-only] [--webp-only] [--close-only] [--cap-only] [--terengganu]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withTestElectron, freePort, connectTestPage, eventually, sessionDescriptors, openSessionByName } from "./test-electron.mjs";
import { loopbackMainEntry } from "./smoke/harness.mjs";

const SUBJECT = "a".repeat(32), PROVIDER = "c".repeat(32);
const id = n => n.toString(16).padStart(32, "0");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = (path, value) => writeFile(path, JSON.stringify(value));
const args = new Set(process.argv.slice(2));
// --terengganu: two real lanes with the production window minimized throughout.
const terengganu = args.has("--terengganu");
const WEBP_FLAG = process.env.SPM_WEBP_TEST_FLAG || "--analysis-encoding-profile=webp-trial";
const PNG_FLAG = "--analysis-encoding-profile=png";
const sparseText = "(ii) Nyatakan satu sebab. [1 markah]";
const SCAN_QUESTION = "paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf";
const SCAN_SCHEME = "paper-pdfs/2026 Johor PG Sejarah K1 & K2 Skema.pdf";
const samples = { png: [], webp: [] };

// Assemble PDF objects with byte-accurate offsets, including binary image streams.
function pdf(objects) {
  const chunks = [Buffer.from("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets = [];
  let size = chunks[0].length;
  for (const [i, object] of objects.entries()) {
    offsets.push(size);
    const bytes = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]);
    chunks.push(bytes); size += bytes.length;
  }
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`));
  return Buffer.concat(chunks);
}
const stream = (data, extra = "") => {
  const bytes = Buffer.from(data);
  return Buffer.concat([Buffer.from(`<< /Length ${bytes.length} ${extra} >>\nstream\n`), bytes, Buffer.from("\nendstream")]);
};
function pagePdf(contents, extraObjects = [], resources = "/Font << /F1 3 0 R >>") {
  const start = 4 + extraObjects.length;
  const leaves = contents.map((_c, i) => start + i * 2);
  return pdf(["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${leaves.map(n => n + " 0 R").join(" ")}] /Count ${leaves.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", ...extraObjects,
    ...contents.flatMap((c, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << ${resources} >> /Contents ${leaves[i] + 1} 0 R >>`,
      stream(c),
    ])]);
}
function sparsePdf() {
  const escaped = sparseText.replace(/[()\\]/g, "\\$&");
  return pagePdf(["", ...[[24, 790], [245, 420], [465, 12]].map(([x,y]) =>
    `BT /F1 7 Tf 0 g ${x} ${y} Td (${escaped}) Tj ET\n`),
    "0.98 g 594 0 1 1 re f\n", "", ""]);
}
function noisyPdf() {
  // Full-page deterministic RGB noise, intentionally incompressible enough to force
  // the WebP cap. This fixture is a cap stressor, never included in scan savings.
  const width = 1130, height = 1600, bytes = Buffer.alloc(width * height * 3);
  let seed = 123456789;
  for (let i = 0; i < bytes.length; i++) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    bytes[i] = seed & 255;
  }
  return pagePdf(["q 595 0 0 842 0 0 cm /Im Do Q\n"],
    [stream(deflateSync(bytes), `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`)],
    "/XObject << /Im 4 0 R >>");
}
const oneInk = pagePdf(["0 g 100 500 3 3 re f\n"]);
const oneBlank = pagePdf([""]);

async function seedSession(userData, n, name, question, scheme, ranges, counts) {
  const sessionId = id(n);
  const folder = join(userData, "subjects", SUBJECT, "sessions", sessionId);
  await mkdir(folder, { recursive: true });
  await Promise.all([writeFile(join(folder, "question.pdf"), question), writeFile(join(folder, "scheme.pdf"), scheme)]);
  await json(join(folder, "session.json"), {
    version: 1, id: sessionId, subjectId: SUBJECT, name, createdAt: new Date().toISOString(),
    questionPdf: { fileName: "question.pdf", bytes: question.length, sha256: hash(question) },
    schemePdf: { fileName: "scheme.pdf", bytes: scheme.length, sha256: hash(scheme) },
    pairing: "unknown", pairingNote: null,
    pageRanges: { question: ranges[0], scheme: ranges[1] },
  });
  return { subjectId: SUBJECT, sessionId, name, folder, ranges, counts };
}

// Install observation hooks only in the test renderer. No app bundle changes.
// getImageData timing extends until toBlob entry (nonwhite) or the next microtask
// (white), covering native readback plus the actual synchronous density scan.
// The latter is a small upper bound including microtask scheduling overhead.
const instrumentation = String.raw`(() => {
  const canvasProto = HTMLCanvasElement.prototype, contextProto = CanvasRenderingContext2D.prototype;
  const originalBlob = canvasProto.toBlob, originalRead = contextProto.getImageData;
  const records = [], requests = [], pending = [], canvases = [], seen = new WeakMap(), callbacks = [];
  const matches = canvas => !canvas.isConnected && [1600,1024].includes(Math.max(canvas.width, canvas.height));
  let lastKey, cut = null, closedAtRead = false, requestsAtBlankClose = [];
  const unsubscribe = window.harness.onAnalysisRequestPage(request => {
    if (request.purpose === "analysis") { requests.push(request); pending.push({...request, receivedAt:performance.now(), receivedWallMs:Date.now()}); }
  });
  const starts = new WeakMap(), originalContext = canvasProto.getContext;
  canvasProto.getContext = function(...args) {
    if (matches(this) && !starts.has(this)) starts.set(this, performance.now());
    return originalContext.apply(this,args);
  };
  const create = canvas => {
    const edge = Math.max(canvas.width,canvas.height);
    const request = edge === 1600 ? pending.shift() : lastKey;
    if (!request) return null;
    lastKey = request;
    const rec = {request,edge,width:canvas.width,height:canvas.height,scanMs:null,encodeMs:null,mime:null,bytes:null};
    seen.set(canvas, rec); records.push(rec); canvases.push(canvas);
    return rec;
  };
  contextProto.getImageData = function(...args) {
    const canvas = this.canvas;
    const measure = matches(canvas) && Math.max(canvas.width,canvas.height) === 1600
      && args[0] === 0 && args[1] === 0 && args[2] === canvas.width && args[3] === canvas.height;
    if (!measure) return originalRead.apply(this,args);
    const rec = seen.get(canvas) || create(canvas);
    if (!rec) return originalRead.apply(this,args);
    const t = performance.now(), data = originalRead.apply(this,args);
    rec.readAt = t;
    queueMicrotask(() => { if (rec.scanMs === null) rec.scanMs = performance.now()-t; });
    // Trigger the actual UI departure while the white readback is in hand, before
    // the synchronous proof returns its blank result to the asynchronous bridge.
    if (cut === "blank" && !closedAtRead && rec.request.pageKey === "q:01") {
      closedAtRead = true;
      requestsAtBlankClose = requests.map(r=>r.pageKey);
      const button = [...document.querySelectorAll(".paper-session-options button")].find(b => b.textContent.trim() === "Delete session");
      if (!button) throw Error("Delete session control absent at blank proof");
      button.click();
    }
    return data;
  };
  canvasProto.toBlob = function(callback,...args) {
    if (!matches(this)) return originalBlob.call(this,callback,...args);
    const rec = seen.get(this) || create(this);
    if (!rec) return originalBlob.call(this,callback,...args);
    if (rec.scanMs === null && rec.readAt !== undefined) rec.scanMs = performance.now()-rec.readAt;
    const t = performance.now();
    return originalBlob.call(this, blob => {
      rec.queuedRenderMs = performance.now()-rec.request.receivedAt;
      rec.renderMs = performance.now()-starts.get(this);
      rec.encodeMs = performance.now()-t; rec.mime = blob?.type; rec.bytes = blob?.size;
      if ((cut === "initial" && rec.edge === 1600) || (cut === "fallback" && rec.edge === 1024)
        || (cut === "blank" && rec.request.pageKey === "s:01")
        || (cut === "mixed" && rec.edge === 1600 && rec.request.pageKey === "s:01")) {
        callbacks.push(() => callback(blob));
      } else callback(blob);
    },...args);
  };
  window.rasterTest = {
    records,requests,pending,callbacks,canvases,
    get closedAtRead() {return closedAtRead;},
    get requestsAtBlankClose(){return requestsAtBlankClose;},
    arm(value){cut=value; closedAtRead=false;requestsAtBlankClose=[];},
    reset(){if(callbacks.length)throw Error("held callback"); records.length=0;requests.length=0;pending.length=0;canvases.length=0;lastKey=null;},
    release(){cut=null;for(const cb of callbacks.splice(0))cb();},
    released(){return canvases.every(c=>c.width===0&&c.height===0);},
    restore(){this.release();unsubscribe();canvasProto.getContext=originalContext;canvasProto.toBlob=originalBlob;contextProto.getImageData=originalRead;}
  };
})()`;

function latestPages(folder, runId) {
  const db = new DatabaseSync(join(folder, "analysis-v5.sqlite"), { readOnly: true });
  try {
    const rows = db.prepare(`SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
      WHERE d.kind='spm.analysis.page' ORDER BY r.seq DESC`).all();
    const pages = new Map();
    for (const row of rows) {
      const page = JSON.parse(row.content);
      if (page.runId === runId && !pages.has(page.pageKey)) pages.set(page.pageKey, page);
    }
    return pages;
  } finally { db.close(); }
}

async function runProfile(profile) {
  const calls = [], held = [], failures = [], disconnected = [];
  let hold = false, app;
  const server = createServer(async (req,res) => {
    try {
      assert.ok(req.socket.remoteAddress === "127.0.0.1" || req.socket.remoteAddress === "::ffff:127.0.0.1");
      if (req.url.endsWith("/models")) {
        res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify({data:[{id:"fake-vision",context_length:128000,max_output_tokens:16384,input_modalities:["text","image"]}]})); return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const content = body.messages.find(m => m.role === "user").content;
      const parts = Array.isArray(content) ? content : [{type:"text",text:content}];
      const prompt = JSON.parse(parts.find(p => p.type === "text").text);
      const base={id:"c",object:"chat.completion.chunk",created:1,model:"fake-vision"};
      const reply = answer => {
        res.writeHead(200,{"content-type":"text/event-stream"});
        res.write(`data: ${JSON.stringify({...base,choices:[{index:0,delta:{role:"assistant",content:answer},finish_reason:null}]})}\n\n`);
        res.write(`data: ${JSON.stringify({...base,choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:900,completion_tokens:60,total_tokens:960}})}\n\n`);
        res.end("data: [DONE]\n\n");
      };
      if (prompt.input) {
        // Match synthetic fragments by ordinal only; raster assertions count Vision calls.
        const question = prompt.input.pages.filter(p=>p.slot==="question").flatMap(p=>p.fragments);
        const scheme = prompt.input.pages.filter(p=>p.slot==="scheme").flatMap(p=>p.fragments);
        return reply(JSON.stringify({version:5,inputDigest:prompt.input.inputDigest,units:question.map((q,i)=>({
          label:q.printedLabel,question:[q.id],scheme:scheme[i]?[scheme[i].id]:[],marks:scheme[i]?1:null,
        }))}));
      }
      assert.equal(prompt.version,4);
      const image = parts.find(p => p.type === "image_url");
      const uri = typeof image.image_url === "string" ? image.image_url : image.image_url.url;
      const match = /^data:(image\/(?:png|webp));base64,(.+)$/.exec(uri);
      assert.ok(match, "model receives actual image data URI");
      assert.equal(match[1], profile === "webp" ? "image/webp" : "image/png");
      const bytes = Buffer.from(match[2], "base64");
      // Decode the actual bytes received by the endpoint in Chromium, independently
      // of the production encoding canvas. No guessed MIME or dimensions.
      const decoded = await app.evaluate(`(async()=>{const raw=atob(${JSON.stringify(match[2])});const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);const blob=new Blob([bytes],{type:${JSON.stringify(match[1])}});const bitmap=await createImageBitmap(blob);const result=[bitmap.width,bitmap.height];bitmap.close();return result})()`);
      const {slot,pageNumber} = prompt;
      const pageKey = `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2,"0")}`;
      calls.push({pageKey,bytes:bytes.length,mime:match[1],decoded,previousOpenUnitId:prompt.previousOpenUnitId,previousSectionHeading:prompt.previousSectionHeading});
      const answer = JSON.stringify({version:4,fragments:[{
        printedLabel:String(pageNumber),markdown:slot==="question"?"State one. [1]":"**one** [1]",
        kind:"text",box:[0.1,0.1,0.5,0.1],marks:{text:"[1]",amounts:[1]},
        requiresVisualGrading:false,figureRefs:[],
      }],figures:[]});
      const respond = () => reply(answer);
      if(hold) {
        held.push(respond);
        res.on("close", () => {
          const index = held.indexOf(respond);
          if (index !== -1) {
            held.splice(index, 1);
            if (!res.writableEnded) disconnected.push(pageKey);
          }
        });
      } else respond();
    } catch(error) { failures.push(String(error)); res.writeHead(500).end("offline fixture failed"); }
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const modelPort = server.address().port;
  try {
    await withTestElectron(`spm-raster-${profile}-`, async (userData,launch) => {
      const root = join(userData,"subjects",SUBJECT);
      await mkdir(root,{recursive:true});
      const sessions = [];
      if (terengganu) {
        const [q,s] = await Promise.all([
          readFile("paper-pdfs/SOALAN TRIAL FIZIK K2 TERENGGANU MPP3 2026 ES.pdf"),
          readFile("paper-pdfs/SKEMA TRIAL FIZIK K1&K2 TERENGGANU MPP3 2026 ES.pdf"),
        ]);
        sessions.push(await seedSession(userData,1,"MPP3 minimized",q,s,["4-22,25-27,30-32","3-15"],[33,15]));
      } else if (!args.has("--close-only")&&!args.has("--cap-only")) {
        const sparse = sparsePdf();
        sessions.push(await seedSession(userData,1,"Sparse and blank",sparse,sparse,["1-7","1-7"],[7,7]));
        const [question,scheme] = await Promise.all([readFile(SCAN_QUESTION),readFile(SCAN_SCHEME)]);
        sessions.push(await seedSession(userData,2,"Real scans",question,scheme,["13-15","12-14"],[29,25]));
      }
      const closeSessions = [];
      let nextSession;
      let capSession;
      if (!terengganu && !args.has("--close-only")) capSession = await seedSession(userData,6,"Cap stress",noisyPdf(),oneInk,["1","1"],[1,1]);
      if (profile === "webp" && !args.has("--benchmark-only")&&!args.has("--cap-only")) {
        closeSessions.push([ "initial", await seedSession(userData,3,"Close initial",oneInk,oneInk,["1","1"],[1,1]) ]);
        closeSessions.push([ "blank", await seedSession(userData,4,"Close blank",oneBlank,oneInk,["1","1"],[1,1]) ]);
        closeSessions.push([ "fallback", await seedSession(userData,5,"Close fallback",noisyPdf(),oneInk,["1","1"],[1,1]) ]);
        const twoInk=pagePdf(["0 g 100 500 3 3 re f\n","0 g 120 510 4 4 re f\n"]);
        closeSessions.push(["mixed",await seedSession(userData,7,"Close mixed lanes",twoInk,twoInk,["1-2","1-2"],[2,2])]);
        const nextInk=pagePdf(["0 g 300 200 12 12 re f\n"]);
        nextSession=await seedSession(userData,8,"Independent next session",nextInk,nextInk,["1","1"],[1,1]);
      }
      await json(join(root,"subject.json"),{version:1,id:SUBJECT,name:"Raster offline",createdAt:new Date().toISOString(),settings:{schemaId:"spm-science-en",customModels:[],roleOverrides:{}},sessionCount:sessions.length+closeSessions.length+Number(Boolean(capSession))+Number(Boolean(nextSession))});
      const timestamp = new Date().toISOString(), baseUrl = `http://127.0.0.1:${modelPort}/v1`;
      await json(join(userData,"providers.json"),{version:1,providers:[{id:PROVIDER,label:"loopback",baseUrl,hasKey:true,manualModelIds:[],thinkingLevelMap:{},models:[{id:"fake-vision",ownedBy:null,contextLength:128000,maxOutputTokens:16384,inputModalities:["text","image"],reportedThinkingLevelMap:null}],modelConfigs:[],createdAt:timestamp,updatedAt:timestamp,lastDiscovery:null}]});
      const route={model:{providerId:PROVIDER,modelId:"fake-vision"},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:4096};
      await json(join(userData,"settings.json"),{version:1,roleRouting:{vision:route,formatter:route}});
      const port = await freePort();
      const child = launch(port,"ignore",await loopbackMainEntry(userData),["--password-store=basic", profile==="webp" ? WEBP_FLAG : PNG_FLAG]);
      app = await connectTestPage(port,child);
      const evaluate = app.evaluate;
      await eventually(()=>evaluate("Boolean(window.harness && document.querySelector('.session-entry'))"),"desktop preload and seeded sessions",20000);
      const value = async (channel,input) => {
        const result = await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)})`);
        assert.equal(result?.ok,true,`${channel}: ${JSON.stringify(result)}`);
        return result.value;
      };
      const click = (selector,label) => evaluate(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>!x.disabled&&x.textContent.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`);
      const openDeleteMenu = async () => {
        await eventually(()=>evaluate(`(()=>{const b=document.querySelector('.paper-session-menu-toggle');if(!b||b.disabled)return false;if(b.getAttribute('aria-expanded')!=='true')b.click();return true})()`),"open session actions");
        await eventually(()=>evaluate("Boolean(document.querySelector('.paper-session-options button:not(:disabled)'))"),"delete menu ready");
      };
      const state = session => value("analysis:state",{subjectId:SUBJECT,sessionId:session.sessionId});
      const open = async session => {
        const result = await evaluate(openSessionByName(session.name));
        assert.equal(result.clicked,true,session.name);
        await eventually(()=>evaluate("Boolean(document.querySelector('.analysis-panel .analysis-actions button.primary-button:not(:disabled)'))"),session.name+" Start enabled");
      };
      const start = (session, fresh=false) => value("analysis:start",{
        subjectId:SUBJECT,sessionId:session.sessionId,questionPageRange:session.ranges[0],schemePageRange:session.ranges[1],
        questionPageCount:session.counts[0],schemePageCount:session.counts[1],fresh,
      });
      const close = async session => {
        await eventually(()=>click(".page-bar button","Close"),"Close "+session.name);
        await eventually(()=>evaluate("!document.querySelector('.question-paper-page')"),"closed "+session.name,20000);
        await eventually(async()=>(await sessionDescriptors(child.pid,session.folder)).length===0,"released descriptors");
        await eventually(async()=>!(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).some(t=>t.type==="worker"),"released PDF workers");
        assert.equal(await evaluate("window.rasterTest.released()"),true,"analysis canvas backing stores released");
      };
      await value("provider:save",{id:PROVIDER,label:"loopback",baseUrl,apiKey:"sk-raster-offline-only",thinkingLevelMap:{off:"off"},modelConfigs:[],manualModelIds:[]});
      await evaluate(instrumentation);
      for (const session of sessions) {
        await open(session);
        const estimate=await value("analysis:estimate",{subjectId:SUBJECT,sessionId:session.sessionId,questionPageRange:session.ranges[0],schemePageRange:session.ranges[1]});
        if (terengganu) {
          assert.equal(estimate.modelCalls,38);
          await value("window:minimize");
          const admitted = await start(session);
          // Observe main's log from Node: a CDP loop must not wake the renderer
          // to make the minimized acceptance pass. No launch-time throttle overrides.
          const logFile = join(userData,"logs","main.log");
          await eventually(async()=>(await readFile(logFile,"utf8")).includes('"scope":"analysis.run.finished"'),"minimized MPP3 run",600000);
          const done = await state(session);
          assert.deepEqual([done.pagesDone,done.pagesFailed,done.modelCalls],[38,0,38]);
          const records=await evaluate("window.rasterTest.records");
          const expected=[...Array.from({length:19},(_,i)=>i+4),25,26,27,30,31,32].map(n=>`q:${String(n).padStart(2,'0')}`)
            .concat(Array.from({length:13},(_,i)=>`s:${String(i+3).padStart(2,'0')}`));
          assert.deepEqual(calls.map(c=>c.pageKey).sort(),expected.sort());
          assert.deepEqual(records.map(r=>r.request.pageKey).sort(),expected);
          assert.deepEqual(records.slice(0,2).map(r=>r.request.pageKey).sort(),['q:04','s:03']);
          assert.ok(records.every(r=>r.edge===1600 && r.bytes>0));
          assert.ok(calls.every(c=>Math.max(...c.decoded)===1600));
          const events=(await readFile(logFile,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
          for (const r of records) {
            const dispatch=events.find(e=>e.scope==='analysis.task.start' && e.context.runId===admitted.runId && e.context.pageKey===r.request.pageKey);
            // Includes queue, PDF open, render, encode, digest, IPC, main verification
            // and local pre-dispatch work. No endpoint/model latency in this interval.
            r.toDispatchMs=Date.parse(dispatch.ts)-r.request.receivedWallMs;
          }
          for (const metric of ['renderMs','queuedRenderMs','toDispatchMs']) {
            const times=records.map(r=>r[metric]);
            assert.ok(times.every(Number.isFinite));
            console.log(metric,{min:Math.min(...times),...stats(times),max:Math.max(...times)});
          }
          await close(session);
          console.log('PASS minimized MPP3: 38/38 decoded PNGs, two lanes, zero failed pages');
          continue;
        }
        const sparse=session.name==="Sparse and blank";
        const total=sparse?14:6;
        assert.equal(estimate.modelCalls,total,"pre-scan estimate is selected-page upper bound");
        for (let repeat=0;repeat<4;repeat++) {
          await evaluate("window.rasterTest.reset()");
          const offset=calls.length;
          const admitted=await start(session,repeat>0);
          const done=await eventually(async()=>{const s=await state(session);return s.status==="complete"&&s.structure?.state!=="structuring"&&s.structure?.state!=="extracting"&&s;},session.name+" completed",90000);
          assert.deepEqual([done.pagesDone,done.pagesFailed,done.modelCalls],[total,0,sparse?8:6]);
          assert.equal(failures.length,0,failures.join("\n"));
          const actual=calls.slice(offset);
          const records=await evaluate("window.rasterTest.records");
          assert.equal(await evaluate("window.rasterTest.released()"),true);
          assert.equal(actual.length,sparse?8:6);
          for (const call of actual) {
            const page=await value("analysis:page",{subjectId:SUBJECT,sessionId:session.sessionId,pageKey:call.pageKey});
            assert.equal(page.producer,"vision");
            assert.equal(page.renderSettings.mimeType,call.mime);
            assert.equal(page.renderSettings.encodedBytes,call.bytes);
            assert.deepEqual([page.renderSettings.pixelWidth,page.renderSettings.pixelHeight],call.decoded);
          }
          if(sparse) {
            for(const prefix of ["q","s"]) {
              const expected=[2,3,4,5].map(n=>prefix+":0"+n);
              assert.deepEqual(actual.filter(c=>c.pageKey.startsWith(prefix)).map(c=>c.pageKey).sort(),expected);
              for(const n of [1,6,7]) {
                const key=prefix+":0"+n;
                const page=await value("analysis:page",{subjectId:SUBJECT,sessionId:session.sessionId,pageKey:key});
                assert.equal(page.pageKind,"cover_or_blank",key);
                assert.equal(page.producer,"local_blank",key);
                assert.equal(page.renderSettings,null,key);
                assert.equal(page.usage,null,key);
                assert.equal(page.prompt,null,key);
                assert.deepEqual(page.units,[],key);
                const renders=records.filter(r=>r.request.pageKey===key);
                assert.equal(renders.length,1,key);
                assert.equal(renders[0].bytes,null,"blank never encoded");
              }
            }
            if(repeat===0) {
              const rows=(await value("agentLog:read",{subjectId:SUBJECT,sessionId:session.sessionId,limit:100})).rows;
              const blankRows=rows.filter(r=>r.scope==="analysis.task.commit"&&r.context.imageCount===0);
              assert.equal(blankRows.length,6);
              assert.ok(blankRows.every(r=>r.worker==="vision"&&r.status==="committed"&&r.context.model===undefined&&r.context.usage===undefined));
              await eventually(()=>evaluate(`(()=>{const s=document.querySelector(".agent-log-toggle");if(!s)return false;s.click();return true})()`),"agent log open");
              const rendered=await eventually(()=>evaluate(`(()=>{const rows=[...document.querySelectorAll('.agent-log-row[data-worker="vision"][data-status="committed"]')];for(const row of rows){const fields=Object.fromEntries([...row.querySelectorAll("dt")].map(dt=>[dt.textContent,dt.nextElementSibling.textContent]));if(fields.Images==="0")return fields;}return null})()`),"agent log renders local blank");
              assert.equal(rendered.Model,"Unavailable");
              assert.equal(rendered["Input tokens"],"Unavailable");
              assert.equal(rendered["Output tokens"],"Unavailable");
              assert.equal(rendered.Duration,"Unavailable");
              console.log("PASS projected blank rows "+JSON.stringify({blankRows,rendered}));
            }
          }
          if(repeat>0) samples[profile].push({session:session.name,repeat,records,calls:actual});
          console.log("PASS run "+JSON.stringify({profile,session:session.name,repeat,runId:admitted.runId,done:done.pagesDone,modelCalls:done.modelCalls,edges:records.map(r=>[r.request.pageKey,r.edge,r.bytes]),calls:actual}));
        }
        await close(session);
      }
      if(capSession) {
        await open(capSession);
        await evaluate("window.rasterTest.reset()");
        const offset=calls.length;
        await start(capSession);
        const done=await eventually(async()=>{const s=await state(capSession);return s.status==="complete"&&s.structure?.state!=="structuring"&&s.structure?.state!=="extracting"&&s;},capSession.name+" completed",90000);
        assert.deepEqual([done.pagesDone,done.pagesFailed,done.modelCalls],[2,0,2]);
        const records=await evaluate("window.rasterTest.records");
        const stress=records.filter(r=>r.request.pageKey==="q:01");
        assert.deepEqual(stress.map(r=>r.edge),[1600,1024]);
        const cap=profile==="webp"?1000000:3000000;
        assert.ok(stress[0].bytes>cap&&stress[1].bytes<=cap);
        const actual=calls.slice(offset);
        const wire=actual.find(c=>c.pageKey==="q:01");
        assert.equal(Math.max(...wire.decoded),1024);
        assert.equal(wire.bytes,stress[1].bytes);
        console.log("PASS cap "+JSON.stringify({profile,cap,initialBytes:stress[0].bytes,fallbackBytes:stress[1].bytes,decoded:wire.decoded,calls:actual}));
        await close(capSession);
      }
      // The departure fixture deliberately holds one page per slot; pin its
      // concurrency independently of the production default and benchmarks.
      if (closeSessions.length) await value("settings:updateAnalysisPreferences",{visionConcurrency:2});
      for(const [cut,session] of closeSessions) {
        await open(session);
        await evaluate(`window.rasterTest.reset();window.rasterTest.arm(${JSON.stringify(cut)})`);
        await evaluate(`(() => {window.rasterCloseNotifications=[];window.rasterCloseUnsubscribe?.();window.rasterCloseUnsubscribe=window.harness.onNotification(n=>window.rasterCloseNotifications.push({title:n.title,message:n.message,severity:n.severity}));return true})()`);
        const offset=calls.length;
        const disconnectedOffset=disconnected.length;
        const logText=()=>readFile(join(userData,"logs","main.log"),"utf8").catch(error=>{if(error.code==="ENOENT")return "";throw error;});
        const logOffset=(await logText()).length;
        hold=true;
        if(cut==="blank") await openDeleteMenu();
        const admitted=await start(session);
        let beforeDeparture;
        if(cut==="blank") {
          await eventually(()=>evaluate("window.rasterTest.closedAtRead"),"departure during blank proof",20000);
          beforeDeparture=await evaluate("window.rasterTest.requestsAtBlankClose");
        } else {
          await eventually(()=>evaluate("window.rasterTest.callbacks.length>0"),"held real "+cut+" encode",25000);
          beforeDeparture=await eventually(async()=>{
            const keys=await evaluate("window.rasterTest.requests.map(r=>r.pageKey)");
            return keys.includes("q:01")&&keys.includes("s:01")&&keys;
          },"both lanes delivered first-page requests before "+cut+" Close");
          if(cut==="mixed") {
            await eventually(()=>held.length===1,"first slot held inside loopback Vision");
            assert.deepEqual(calls.slice(offset).map(c=>c.pageKey),["q:01"]);
          }
          await openDeleteMenu();
          await eventually(()=>click(".paper-session-options button","Delete session"),"Delete during "+cut);
        }
        await eventually(()=>evaluate("Boolean(document.querySelector('.analysis-departure-dialog'))"),"departure confirmation "+cut);
        if(cut==="blank") await eventually(()=>evaluate("window.rasterTest.callbacks.length>0"),"held scheme encode while warning is open");
        if(cut==="mixed") {
          assert.equal(await click(".analysis-departure-dialog button","Cancel"),true);
          await eventually(()=>evaluate("!document.querySelector('.analysis-departure-dialog')"),"dismiss departure warning");
          assert.equal((await state(session)).status,"running","Cancel leaves analysis running");
          assert.equal(held.length,1,"no provider cancellation on Cancel");
          await openDeleteMenu();
          await eventually(()=>click(".paper-session-options button","Delete session"),"reopen deletion warning");
          await eventually(()=>evaluate("Boolean(document.querySelector('.analysis-departure-dialog'))"),"deletion warning");
        }
        const beforeConsent=await evaluate(`(() => {const before={notifications:window.rasterCloseNotifications.slice(),errorToasts:[...document.querySelectorAll('.toast.error')].map(e=>e.textContent)};window.rasterCloseNotifications.length=0;return before})()`);
        const departureStarted=performance.now();
        assert.equal(await click(".analysis-departure-dialog button","Stop and delete"),true);
        assert.deepEqual([...new Set(beforeDeparture)].sort(),["q:01","s:01"],"both lane requests delivered before Close");
        await eventually(async()=>/"scope":"analysis\.harness\.(?:stopping|close)"/.test((await logText()).slice(logOffset)),"main departure reached while renderer work held");
        // No provider reply is supplied. The held renderer encode may finish only
        // after the departure latch, and the actual HTTP request must disconnect.
        await evaluate("window.rasterTest.release()");
        if(cut==="mixed") {
          await eventually(()=>held.length===0&&disconnected.slice(disconnectedOffset).includes("q:01"),"held provider request cancelled by confirmed departure",10000);
          assert.deepEqual(calls.slice(offset).map(c=>c.pageKey),["q:01"],"no additional model call during departure");
        }
        hold=false;
        assert.equal(held.length,0,"no provider reply is required to close");
        await eventually(()=>evaluate("!document.querySelector('.question-paper-page')"),"closed "+cut,20000);
        const departureMs=+(performance.now()-departureStarted).toFixed(1);
        await eventually(async()=>(await sessionDescriptors(child.pid,session.folder)).length===0,"closed descriptors "+cut);
        await eventually(async()=>!(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).some(t=>t.type==="worker"),"closed workers "+cut);
        assert.equal(await evaluate("window.rasterTest.released()"),true);
        const records=await evaluate("window.rasterTest.records");
        // Deletion unlinks the database after the acknowledged drain. Inspect commit
        // events from the same run and require the source directory to be gone.
        await assert.rejects(access(session.folder), {code:"ENOENT"});
        const pageCommits=(await logText()).slice(logOffset).trim().split("\n").filter(Boolean).map(line=>JSON.parse(line))
          .filter(e=>e.scope==="analysis.task.commit"&&e.context?.runId===admitted.runId);
        const seen=calls.slice(offset);
        const interrupted=records.find(r=>cut==="fallback"?r.edge===1024:cut==="mixed"||cut==="blank"?r.request.pageKey==="s:01":r.edge===1600);
        assert.ok(interrupted);
        assert.ok(!seen.some(c=>c.pageKey===interrupted.request.pageKey),"stale interrupted page not sent");
        assert.ok(!pageCommits.some(e=>e.context.pageKey===interrupted.request.pageKey),"stale result did not commit");
        const commits=pageCommits.filter(e=>e.context.status==="committed").map(e=>e.context.pageKey).sort();
        assert.deepEqual(seen.map(c=>c.pageKey),cut==="mixed"?["q:01"]:[]);
        if(cut==="blank") assert.ok(commits.every(key=>key==="q:01"),"a blank committed before consent may be retained");
        else assert.deepEqual(commits,[]);
        assert.ok(pageCommits.every(e=>e.context.status==="committed"),"interruption does not write failed page evidence");
        assert.ok(!/"scope":"analysis\.task\.commit"[^\n]*"status":"failed"/.test((await logText()).slice(logOffset)),"no page failure on departure");
        const allRequests=await evaluate("window.rasterTest.requests.map(r=>r.pageKey)");
        assert.deepEqual([...new Set(allRequests)].sort(),["q:01","s:01"],"no next-page request after departure");
        let staleBlankRefusal;
        if(cut==="blank") {
          const blank=records.find(r=>r.request.pageKey==="q:01");
          const {subjectId,sessionId,runId,pageKey,requestId,purpose,reason}=blank.request;
          const stale=await value("analysis:submitBitmap",{subjectId,sessionId,runId,pageKey,requestId,purpose,reason,
            kind:"blank",longEdgePx:blank.edge,pixelWidth:blank.width,pixelHeight:blank.height});
          assert.equal(stale.accepted,false);
          staleBlankRefusal=stale.code;
          assert.equal(staleBlankRefusal,"unknown_run");
          await assert.rejects(access(session.folder), {code:"ENOENT"}, "late blank cannot recreate deleted evidence");
        }
        assert.equal(failures.length,0,failures.join("\n"));
        assert.equal(held.length,0);
        const notifications=await evaluate("window.rasterCloseUnsubscribe?.();window.rasterCloseNotifications");
        assert.deepEqual(notifications.filter(n=>n.severity==='error'||/analysis failed|page analysis failed/i.test(n.title)),[],"no departure failure notifications");
        const errorToasts=await evaluate("[...document.querySelectorAll('.toast.error')].map(e=>e.textContent)");
        assert.deepEqual(errorToasts.filter(n=>!beforeConsent.errorToasts.includes(n)),[],"no newly rendered failure toasts on confirmed departure");
        console.log("PASS delete "+JSON.stringify({cut,runId:admitted.runId,beforeDeparture,allRequests,interrupted:interrupted.request.pageKey,records:records.map(r=>[r.request.pageKey,r.edge,r.bytes]),calls:seen,commits,departureMs,beforeConsent,notifications,errorToasts,disconnected:disconnected.slice(disconnectedOffset),descriptors:0,workers:0,canvasReleased:true,staleBlankRefusal}));
        if(cut==="mixed") {
          await open(nextSession);
          await evaluate("window.rasterTest.reset()");
          const nextOffset=calls.length;
          // Model WebView Home/minimized frame suspension without pausing
          // timers or the worker. The detached raster must still finish.
          await evaluate("window.savedFrame = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; void 0");
          const next=await start(nextSession);
          assert.notEqual(next.runId,admitted.runId);
          const done=await eventually(async()=>{const s=await state(nextSession);return s.status==="complete"&&s.structure?.state!=="structuring"&&s.structure?.state!=="extracting"&&s;},"independent next session complete");
          await evaluate("window.requestAnimationFrame = window.savedFrame; delete window.savedFrame");
          assert.deepEqual([done.pagesDone,done.pagesFailed,done.modelCalls],[2,0,2]);
          const requests=await evaluate("window.rasterTest.requests");
          assert.equal(requests.length,2);
          assert.ok(requests.every(r=>r.sessionId===nextSession.sessionId&&r.runId===next.runId));
          assert.deepEqual(calls.slice(nextOffset).map(c=>c.pageKey).sort(),["q:01","s:01"]);
          assert.deepEqual([...latestPages(nextSession.folder,next.runId).values()].filter(p=>p.status==="committed").map(p=>p.pageKey).sort(),["q:01","s:01"]);
          await assert.rejects(access(session.folder), {code:"ENOENT"});
          await close(nextSession);
          console.log("PASS next session "+JSON.stringify({oldRunId:admitted.runId,newRunId:next.runId,requests:requests.map(r=>[r.sessionId,r.runId,r.pageKey]),calls:calls.slice(nextOffset),commits:2,oldCommits:0}));
        }
      }
      await evaluate("window.rasterTest.restore()");
      app.close();
    });
  } finally {
    app?.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
}

function stats(values) {
  if (!values.length) return null;
  const sorted=[...values].sort((a,b)=>a-b);
  const median=sorted.length%2?sorted[(sorted.length-1)/2]:(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2;
  return {n:sorted.length,medianMs:+median.toFixed(2),p95Ms:+sorted[Math.ceil(sorted.length*.95)-1].toFixed(2)};
}
function report() {
  const rows={};
  for (const profile of ["png","webp"]) {
    const sparse=samples[profile].filter(s=>s.session==="Sparse and blank").flatMap(s=>s.records);
    const scans=samples[profile].filter(s=>s.session==="Real scans").flatMap(s=>s.records);
    if(!sparse.length&&!scans.length)continue;
    rows[profile]={
      blankReadbackPlusScan:stats(sparse.filter(r=>r.edge===1600&&r.bytes===null).map(r=>r.scanMs).filter(Number.isFinite)),
      sparseReadbackPlusScan:stats(sparse.filter(r=>r.edge===1600&&r.bytes!==null).map(r=>r.scanMs).filter(Number.isFinite)),
      sparseEncode:stats(sparse.filter(r=>r.edge===1600&&r.bytes!==null).map(r=>r.encodeMs)),
      scansEncode:stats(scans.filter(r=>r.edge===1600&&r.bytes!==null).map(r=>r.encodeMs)),
      scanPages:Object.fromEntries([...new Set(scans.map(r=>r.request.pageKey))].sort().map(key=>{
        const records=scans.filter(r=>r.request.pageKey===key);
        return [key,{fullResolutionBytes:records.filter(r=>r.edge===1600).map(r=>r.bytes),fallbackBytes:records.filter(r=>r.edge===1024).map(r=>r.bytes)}];
      })),
      totalFullResolutionBytes:scans.filter(r=>r.edge===1600).reduce((sum,r)=>sum+r.bytes,0),
      downscaled:scans.filter(r=>r.edge===1024).length,
    };
  }
  console.log("BENCHMARK "+JSON.stringify({...rows,equalResolutionRatio:rows.png&&rows.webp?rows.png.totalFullResolutionBytes/rows.webp.totalFullResolutionBytes:null}));
}
if (terengganu) {
  if (args.size !== 1) throw Error('Use --terengganu on its own');
  await runProfile('png');
} else {
  if(!args.has("--webp-only")&&!args.has("--close-only"))await runProfile("png");
  if(!args.has("--png-only"))await runProfile("webp");
  report();
}
