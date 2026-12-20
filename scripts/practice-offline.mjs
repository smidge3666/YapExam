// Built-app offline Practice smoke. Run after npm run build, in a loopback-only
// Linux network namespace and on an isolated X display.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { seedVoicePaper } from "./smoke.mjs";
import { connectTestPage, eventually, freePort, openSessionByName, withTestElectron } from "./test-electron.mjs";

assert.ok(Object.values(networkInterfaces()).flat().every(address => address.internal),
  "Run in a network namespace with only loopback; refusing external network access.");
const subjectId = "7".repeat(32), sessionId = "8".repeat(32), runId = "offline-practice", unitId = "1(a)";
const address = {subjectId, sessionId, runId, unitId};
const subjectName = "Practice Biology", sessionName = "Practice fixture";
const prompt = 'Name the structure shown. <figure id="f1"/>';
const rubric = "chloroplast";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const base = {unitId, isContinuation:false, questionText:null, box:null, questionMarks:null,
  schemeMaxMarks:null, figureRefs:[],requiresVisualGrading:false};
const page = (slot, unit, figures=[]) => ({pageKind:slot, producer:"vision", sectionTag:"section b", sectionHeading:"Section B",
  openUnitAtPageEnd:null, figures, units:[unit]});

// Exact one-page PDF, including a vector figure whose crop can be tested as PNG pixels.
function pdf(stream) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [4 0 R] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
    "<< /Length "+Buffer.byteLength(stream)+" >>\nstream\n"+stream+"\nendstream",
  ];
  let result = "%PDF-1.4\n";
  const offsets = objects.map((object,i) => {
    const offset = Buffer.byteLength(result);
    result += (i+1)+" 0 obj\n"+object+"\nendobj\n";
    return offset;
  });
  const xref = Buffer.byteLength(result);
  return Buffer.from(result+"xref\n0 "+(offsets.length+1)+"\n0000000000 65535 f \n"+
    offsets.map(offset=>String(offset).padStart(10,"0")+" 00000 n \n").join("")+
    "trailer\n<< /Size "+(offsets.length+1)+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
}
const question = pdf("BT /F1 14 Tf 50 750 Td (Section B) Tj 0 -40 Td (1a Name the structure shown.) Tj ET\n0.2 0.6 0.2 rg 150 480 200 100 re f\n0 0 0 RG 3 w 150 480 200 100 re S");
const scheme = pdf("BT /F1 14 Tf 50 750 Td (Section B) Tj 0 -40 Td (1a chloroplast - 1 mark) Tj ET");
const box = [0.2,0.24,0.43,0.2];
async function seed(profile) {
  const folder = await seedVoicePaper(profile,address,question,sessionName,true,{
    schemeBytes:scheme,fixturePages:{
      "q:01":page("question",{...base,questionText:prompt,questionMarks:1,box:[0.06,0.09,0.88,0.42],figureRefs:["f1"],requiresVisualGrading:true},
        [{id:"f1",caption:"Cell structure",box,sharedAcrossUnits:false}]),
      "s:01":page("scheme",{...base,schemeMaxMarks:1,schemeText:rubric,box:[0.06,0.09,0.88,0.25]}),
    },
  });
  await mkdir(join(profile,"subjects",subjectId),{recursive:true});
  await writeFile(join(profile,"subjects",subjectId,"subject.json"),JSON.stringify({
    version:1,id:subjectId,name:subjectName,createdAt:new Date().toISOString(),sessionCount:1,
    settings:{schemaId:"spm-science-en",customModels:[],roleOverrides:{}},
  }));
  return folder;
}
let count = 0;
function check(name, predicate) {
  assert.ok(predicate,name);
  count++;
  console.log("PASS "+name);
}
const absent = path => access(path).then(()=>false,error=>{
  if(error.code!=="ENOENT") throw error;
  return true;
});
const q = JSON.stringify;

await withTestElectron("yapexam-practice-offline-", async (profile,launch,stop) => {
  const sourceFolder = await seed(profile);
  let electron, page;
  const start = async () => {
    const port = await freePort();
    electron = launch(port,"ignore","out/main/index.mjs",["--disable-gpu","--disable-background-networking"]);
    page = await connectTestPage(port,electron);
    await eventually(()=>page.evaluate("Boolean(window.harness && document.querySelector('.nav-item'))"),"application boot",20000);
  };
  const ev = expression => page.evaluate(expression);
  const poll = (expression,label,timeout=15000) => eventually(()=>ev(expression),label,timeout);
  const call = async (channel,request) => {
    const result=await ev("window.harness["+q(channel)+"]("+ (request===undefined?"":q(request))+")");
    assert.equal(result.ok,true,channel+" "+JSON.stringify(result.error??null));
    return result.value;
  };
  const button = async (label,scope="body") => {
    await poll("Boolean([...document.querySelectorAll("+q(scope+" button")+")].find(b=>!b.disabled&&!b.hidden&&b.textContent.trim()==="+q(label)+"))","enabled "+label);
    await ev("[...document.querySelectorAll("+q(scope+" button")+")].find(b=>!b.disabled&&!b.hidden&&b.textContent.trim()==="+q(label)+").click()");
  };
  const click = async selector => {
    await poll("Boolean(document.querySelector("+q(selector)+"))",selector);
    await ev("document.querySelector("+q(selector)+").click()");
  };
  const list = ()=>call("practice:list");
  const detail = id=>call("practice:detail",{id});
  // Use the actual nav control, and avoid reliance on any decorative glyph.
  const practiceNav = async () => {
    await click('button.nav-item[title="Practice"]');
    await poll("Boolean(document.querySelector('.practice-page'))","practice screen");
  };
  const choose = async () => {
    await click(".practice-card-choice");
    await poll("Boolean(document.querySelector('.practice-prompt'))","saved prompt");
  };
  const setMarkingDebug = async enabled => {
    await click('button[title="Settings"]');
    await button("Debug", ".settings-nav");
    const selector = '[data-testid="debug-marking-scheme"]';
    await poll("Boolean(document.querySelector("+q(selector)+"))","marking debug control");
    if (await ev("document.querySelector("+q(selector)+").checked") !== enabled) await click(selector);
    await poll("document.querySelector("+q(selector)+").checked === "+enabled+" && localStorage.getItem('yapexam-debug-mode') === "+q(String(enabled)),"marking debug preference");
    await click('button[title="Close settings"]');
    await poll("!document.querySelector('.settings-window')","settings closed");
  };
  const rubricHidden = "(() => { const p=document.querySelector('.practice-page'); return !!p && !p.querySelector('.practice-rubric,.answer-debug') && !p.textContent.includes("+q(rubric)+"); })()";
  const imageLoaded = () => poll("Boolean(document.querySelector('.practice-prompt img')?.complete && document.querySelector('.practice-prompt img')?.naturalWidth > 0)","saved crop displayed");
  const pngDigest = async id => ev("(async()=>{const r=await window.harness['practice:detail']({id:"+q(id)+"});return {len:r.value.images[0].bytes.length,checksum:r.value.images[0].checksum,head:Array.from(r.value.images[0].bytes.slice(0,8))}})()");
  try {
    await start();
    await click(".home-recent-tile");
    await button("Close", ".page-bar-actions");
    check("closing a Home paper returns to Home", await poll("!!document.querySelector('.home-recent-tile')", "Home return"));
    check("seeded session opens via real explorer", (await ev(openSessionByName(sessionName))).clicked);
    const overlay = '.pdf-overlay-box[data-unit-id="1(a)"]';
    await click(overlay);
    const bookmark='.practice-overlay-bookmark:not([hidden])';
    await poll("Boolean(document.querySelector("+q(bookmark)+") && !document.querySelector("+q(bookmark)+").disabled)","enabled bookmark");
    await click(bookmark);
    try { await poll("document.querySelector("+q(bookmark)+")?.getAttribute('aria-pressed')==='true'","durable saved bookmark",25000); }
    catch(error) { console.log("SAVE UI",await ev("[...document.querySelectorAll('[role=alert]')].map(x=>x.textContent)")); throw error; }
    const cards=await list();
    assert.equal(cards.length,1);
    const card=cards[0], id=card.id;
    check("bookmark persists one exact question and scheme",card.unit.questionText===prompt && card.unit.rubric?.schemeText===rubric);
    const schema=await call("schema:read",{id:"spm-science-en"});
    check("bookmark pins raw schema digest and language",card.settings.schemaId==="spm-science-en" && card.schemaDigest===sha(schema) && card.schemaLanguage==="en" && !Object.hasOwn(card.settings,"medium"));
    const image=await pngDigest(id);
    const captured=await detail(id);
    check("page-linked crop is stored independently",captured.images.length===3 && captured.images[0].pageKey==="q:01" &&
      captured.images[0].figureId==="f1" && image.len>100 && image.head.join(",")==="137,80,78,71,13,10,26,10");
    const visualAssets = captured.images.filter(a=>a.evidenceKind);
    check("independent clean question and scheme crops are stored in physical order",card.unit.requiresVisualGrading===true &&
      visualAssets.length===2 && visualAssets[0].evidenceKind==="question" && visualAssets[1].evidenceKind==="scheme");
    const bytes=await ev("(async()=>Array.from((await window.harness['practice:detail']({id:"+q(id)+"})).value.images[0].bytes))()");
    check("stored crop checksum matches bytes",sha(Buffer.from(bytes))===image.checksum);
    const duplicate=await call("practice:save",address);
    check("repeated exact save is idempotent",duplicate.kind==="unchanged"&&duplicate.card.id===id&&(await list()).length===1);
    // A source schema change must not silently recapture or alter the independent card.
    await call("schema:write",{id:card.settings.schemaId,text:schema+"\nOffline source context change.\n"});
    const stalePreview=await call("practice:save",address);
    check("schema edit requires explicit card update and new analysis",stalePreview.kind==="update" &&
      stalePreview.preview.schemaDigest===null && stalePreview.preview.schemaLanguage===null && !!stalePreview.preview.gradingBlock &&
      (await detail(id)).schemaDigest===card.schemaDigest && (await detail(id)).revision===card.revision);
    await call("schema:write",{id:card.settings.schemaId,text:schema});
    check("restoring exact schema leaves original card unchanged",(await call("practice:save",address)).kind==="unchanged");
    await setMarkingDebug(true);
    await practiceNav();
    await poll("Boolean(document.querySelector('.practice-card-choice'))","saved card listed");
    check("marking debug does not leak criteria into the Practice card list",await ev(rubricHidden));
    // Simulate a long list without creating extra copies of the saved card.
    await ev("document.querySelector('.practice-card-choice').style.marginTop = '150vh'");
    await ev("document.querySelector('.practice-card-choice').scrollIntoView({block:'center'})");
    assert.ok(await ev("document.querySelector('.practice-review').getBoundingClientRect().top < 0"));
    await choose();
    await imageLoaded();
    check("opening a card far down the list brings its question into view", await ev("(() => {const r=document.querySelector('.practice-question-head').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight})()"));
    await ev("document.querySelector('.practice-card-choice').style.removeProperty('margin-top')");
    check("saved prompt shows native text and decoded crop without scheme even with marking debug enabled",await ev("document.querySelector('.practice-prompt').textContent.includes('Name the structure shown.') && "+rubricHidden));
    const space = "new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })";
    check("Practice leaves Space alone in the answer editor", await ev("document.querySelector('.practice-answer textarea').dispatchEvent(" + space + ")"));
    check("Practice consumes Space outside editors", await ev("!document.body.dispatchEvent(" + space + ")"));
    await poll("!!document.querySelector('.practice-rubric')", "shortcut reveal");
    await button("Hide scheme", ".practice-review");
    await button("Reveal scheme",".practice-review");
    check("reveal displays original rubric and scheme crop",await poll("document.querySelector('.practice-rubric')?.textContent.includes("+q(rubric)+") && document.querySelector('.practice-rubric img')?.naturalWidth>0","revealed rubric"));
    await button("Hide scheme",".practice-review");
    check("explicit Hide scheme hides all criteria with marking debug enabled",await poll(rubricHidden,"hidden rubric"));
    await button("Reveal scheme",".practice-review");
    await poll("Boolean(document.querySelector('.practice-rubric'))","revealed again before departure");
    await click('button.nav-item[title="Home"]');
    await poll("!document.querySelector('.practice-page')","depart Practice");
    await practiceNav(); await choose(); await imageLoaded();
    check("reopening the saved card resets reveal while marking debug remains enabled",await ev(rubricHidden+" && localStorage.getItem('yapexam-debug-mode')==='true'"));
    await setMarkingDebug(false);
    await button("Open original", ".practice-question-head");
    check("original selects the saved question", await poll(`document.querySelector('.pdf-overlay-box[aria-pressed="true"]')?.dataset.unitId === ${q(unitId)}`, "source selection"));
    await button("Close", ".page-bar-actions");
    await choose();
    await imageLoaded();
    await button("Reveal scheme",".practice-review");
    await ev("(()=>{const t=document.querySelector('.practice-answer textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'chloroplast');t.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await button("Try again",".practice-review");
    await poll("document.querySelector('.practice-result')?.textContent.includes('Attempts: 1')","first review");
    check("offline self-check records answer and wrong status",(await detail(id)).status==="needs-practice"&&(await detail(id)).latest.answer==="chloroplast");
    await button("Known",".practice-review");
    await poll("document.querySelector('.practice-result')?.textContent.includes('Attempts: 2')","second review");
    check("visit tracks both reviews", await ev("document.querySelector('.practice-actions .practice-status')?.textContent === '2 reviewed · 1 known'"));
    check("known review supersedes previous status",(await detail(id)).status==="correct");
    await click('button.nav-item[title="Home"]');
    await poll("document.querySelector('.page-hero h1')?.getAttribute('aria-label')==='YapExam'","home after practice departure");
    assert.ok((await ev(openSessionByName(sessionName))).clicked);
    await click(".paper-session-menu-toggle");
    await button("Delete session", ".page-bar");
    await button("Delete session", ".analysis-departure-dialog");
    await eventually(()=>absent(sourceFolder),"source session deleted",20000);
    check("deleting original session leaves card and image",(await detail(id)).id===id && (await pngDigest(id)).checksum===image.checksum &&
      (await call("practice:source",{id}))===null);
    await click(".folder-name");
    await poll("Boolean(document.querySelector('.subject-settings-toggle'))","subject detail");
    await click(".subject-settings-toggle");
    await poll("!document.querySelector('#subject-configuration')?.hidden","subject settings");
    await button("Delete subject");
    await poll("Boolean(document.querySelector('[role=alertdialog]'))","subject deletion choice");
    await button("Keep in Practice","[role=alertdialog]");
    try { await eventually(()=>absent(join(profile,"subjects",subjectId)),"subject deleted",20000); }
    catch (error) {
      console.log("DELETE UI",await ev("[...document.querySelectorAll('[role=alert], [role=alertdialog], .notification')].map(x=>x.textContent)"));
      console.log("DELETE LOG", (await readFile(join(profile,"logs","main.log"),"utf8")).split("\n").slice(-20).join("\n"));
      throw error;
    }
    await eventually(async()=> (await detail(id)).liveSubjectId===null,"archive commit");
    check("keep detaches card while retaining original identity",(await detail(id)).practiceSubjectKey===subjectId);
    page.close(); await stop(electron); page=null;
    await start();
    await practiceNav(); await choose(); await imageLoaded();
    const reopened=await detail(id);
    check("restart preserves archived card, review and exact image",reopened.liveSubjectId===null &&
      reopened.attemptCount===2 && reopened.status==="correct" && (await pngDigest(id)).checksum===image.checksum);
    check("archive has no source link or enabled grade",await ev("!Array.from(document.querySelectorAll('.practice-review button')).some(b=>b.textContent.trim()==='Open original'||b.textContent.trim()==='Grade'&&!b.disabled) && Array.from(document.querySelectorAll('.practice-list option')).some(o=>o.textContent.includes('Archived'))"));
    const recreated=await call("subject:create",{name:subjectName,settings:{schemaId:"spm-science-en",customModels:[],roleOverrides:{}}});
    check("same-name subject receives independent identity and no archived cards",recreated.id!==subjectId &&
      (await call("practice:subjectCount",{subjectId:recreated.id}))===0 && (await detail(id)).liveSubjectId===null);
    const log=await readFile(join(profile,"logs","main.log"),"utf8");
    check("no practice model admissions",!log.includes("Practice grade admitted")&&!log.includes("Practice grade phase"));
    console.log("Practice offline smoke: "+count+"/"+count+" passed.");
  } finally { page?.close(); }
});
