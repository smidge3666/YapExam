import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { connectTestPage, eventually, freePort, seedVoicePaper, voiceFixturePdf, startFakeSpeech, withPage, withSpeechPage, pageHelpers, seedPapers, configureSpeech, loopbackMainEntry } from "./harness.mjs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
async function runComposer(userData, launch, stop, check) {
  const address = { subjectId: 'a'.repeat(32), sessionId: 'b'.repeat(32), runId: 'run-composer', unitId: '1(a)' };
  await seedVoicePaper(userData, address, await readFile('fixtures/40-text.pdf'), 'Composer check');
  await writeFile(join(userData, 'subjects', address.subjectId, 'subject.json'), JSON.stringify({
    version: 1, id: address.subjectId, name: 'Composer', createdAt: new Date().toISOString(), sessionCount: 1,
    settings: { schemaId: 'general', roleOverrides: {}, customModels: [] },
  }));
  const entry = join(dirname(userData), 'composer-offline.mjs');
  await writeFile(entry, `globalThis.fetch = async () => { throw new Error('Network disabled for composer check'); }; await import(${JSON.stringify(pathToFileURL(resolve('out/main/index.mjs')).href)});`);
  const port = await freePort();
  const page = await connectTestPage(port, launch(port, 'ignore', entry));
  try {
    const poll = (expr, label) => eventually(() => page.evaluate(expr), label);
    await poll(`Boolean(document.querySelector('.session-entry'))`, 'composer fixture session');
    await page.evaluate(`document.querySelector('.session-entry').click()`);
    await poll(`Boolean(document.querySelector('.pdf-overlay-box'))`, 'composer overlay');
    await page.evaluate(`document.querySelector('.pdf-overlay-box').click()`);
    await poll(`document.querySelector('.hold-to-talk')?.disabled === false`, 'composer ready');
    await poll(`Boolean(document.querySelector('.pdf-overlay-box[aria-pressed=true]:not([data-just-selected])'))`, 'selection pulse settled');
    check('Selected question stays outlined after its pulse', await page.evaluate(`(() => {
      const style = getComputedStyle(document.querySelector('.pdf-overlay-box[aria-pressed=true]'));
      return style.borderTopStyle === 'solid' && style.boxShadow !== 'none';
    })()`));
    const layout = () => page.evaluate(`(() => { const panel = document.querySelector('.answer-panel'); const rect = s => panel.querySelector(s).getBoundingClientRect(); return !panel.querySelector('.answer-more') && rect('.hold-to-talk').width > 0 && rect('.answer-send').width > 0 && rect('.hold-to-talk').right <= rect('.answer-send').left; })()`);
    const visible = () => page.evaluate(`document.querySelector('.answer-normalize').getBoundingClientRect().width > 0`);
    const edit = async text => {
      await page.evaluate(`document.querySelector('.answer-editor textarea').focus(); document.querySelector('.answer-editor textarea').select()`);
      if (text) await page.send('Input.insertText', { text });
      else { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); }
      await poll(`document.querySelector('.answer-editor textarea').value === ${JSON.stringify(text)}`, 'draft change');
    };
    check('Empty composer exposes microphone and Send, without plus or Normalize', await layout() && !await visible());
    await edit('   ');
    check('Whitespace-only draft keeps Normalize hidden', !await visible());
    await edit('An answer');
    await poll(`document.querySelector('.answer-normalize').getBoundingClientRect().width > 0`, 'Normalize visible');
    check('Text exposes Normalize between microphone and Send', await page.evaluate(`(() => { const q = s => document.querySelector(s).getBoundingClientRect(); return q('.hold-to-talk').right <= q('.answer-normalize').left && q('.answer-normalize').right <= q('.answer-send').left; })()`));
    await edit('');
    check('Erasing text hides Normalize again', await layout() && !await visible());
  } finally { page.close(); }
}

async function runRecentVoice(userData, launch, stop, check) {
  const address = {subjectId:"a".repeat(32), sessionId:"b".repeat(32), runId:"run-recent-voice", unitId:"1(a)"};
  const dir = await seedVoicePaper(userData,address,voiceFixturePdf(),"Recent voice fixture");
  await writeFile(join(userData,"subjects",address.subjectId,"subject.json"),JSON.stringify({
    version:1,id:address.subjectId,name:"No schema fixture",createdAt:new Date().toISOString(),sessionCount:1,
    settings:{schemaId:null,roleOverrides:{},customModels:[]},
  }));
  const logPath = join(dir,"agent-log.jsonl");
  const safeRow = (scope, pageKey, status) => JSON.stringify({
    sid:address.sessionId,sub:address.subjectId,ts:new Date().toISOString(),scope,status,context:{pageKey},
  })+"\n";
  await writeFile(logPath, Array.from({length:60},(_,i)=>safeRow("analysis.task.start","q:"+String(i+1).padStart(2,"0"),"running")).join(""));
  // Deterministic, varying amplitude PCM into Chromium's real capture path.
  const audioFile = join(dirname(userData),"synthetic-amplitude.wav");
  const rate=48000, samples=rate*4, wav=Buffer.alloc(44+samples*2);
  wav.write("RIFF",0); wav.writeUInt32LE(wav.length-8,4); wav.write("WAVEfmt ",8);
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*2,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
  wav.write("data",36); wav.writeUInt32LE(samples*2,40);
  for(let i=0;i<samples;i++) {
    const amplitude=[0.02,0.10,0.36,0.15][Math.floor(i/(rate/4))%4];
    wav.writeInt16LE(Math.round(32767*amplitude*Math.sin(2*Math.PI*440*i/rate)),44+2*i);
  }
  await writeFile(audioFile,wav);
  const speech=await startFakeSpeech(userData,{audioFile});
  speech.stats.interimText="offline interim sample";
  speech.stats.tags=["fr"];
  let page;
  try {
    const port=await freePort();
    page=await connectTestPage(port,launch(port,"ignore",speech.entry));
    const evaluate=expr=>page.evaluate(expr);
    const poll=(expr,label)=>eventually(()=>evaluate(expr),label);
    const invoke=async(channel,args)=>{
      const result=await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(args)??"undefined"})`);
      if(!result.ok) throw Error(channel+": "+result.error.code);
      return result.value;
    };
    await poll("Boolean(document.querySelector('.session-entry'))","fixture session");
    const subjects=await invoke("subject:list");
    check("Fixture subject has no grading schema",subjects.find(s=>s.id===address.subjectId)?.settings.schemaId===null);
    await invoke("deepgram:setCredential",{credential:"synthetic-recent-voice-only"});
    await invoke("deepgram:setProfile",{sttProfile:"nova-3-multilingual"});
    await evaluate("document.querySelector('.session-entry').click()");
    await poll("Boolean(document.querySelector('.agent-log-dock'))","agent log disclosure");
    check("Agent log starts collapsed and Analysis filter starts expanded",await evaluate(`(()=>{
      const dock=document.querySelector('.agent-log-dock'), filter=document.querySelector('.pdf-filter-disclosure');
      return dock.parentElement.classList.contains('session-side-panel') && dock.parentElement.lastElementChild===dock &&
        !dock.querySelector('details').open && !dock.querySelector('.agent-log-recent') && filter.open && !!filter.closest('#session-panel-analysis');
    })()`));
    await evaluate("document.querySelector('.pdf-filter-disclosure summary').click()");
    check("Filter collapses without changing the selected tab",await evaluate("!document.querySelector('.pdf-filter-disclosure').open && Boolean(document.querySelector('.pdf-display-filter input[type=range]'))"));
    await evaluate("document.querySelector('.pdf-filter-disclosure summary').click()");
    await evaluate("document.querySelector('.agent-log-toggle').click()");
    await poll("document.querySelectorAll('.agent-log-recent li').length===5","expanded recent activity");
    check("Recent log preserves newest-first preview",await evaluate(`(()=>{
      const recent=document.querySelector('.agent-log-recent');
      return recent.innerText.includes('q:60') && !recent.innerText.includes('q:01');
    })()`));
    await import("node:fs/promises").then(fs=>fs.appendFile(logPath,safeRow("analysis.page.zero_anchor","s:99","warning")));
    await poll("document.querySelector('.agent-log-recent li')?.textContent.includes('s:99')","recent warning refresh");
    check("New log diagnostic appears first without a toast",await evaluate(`document.querySelector('.agent-log-recent li').textContent.includes('No anchors detected') && !document.querySelector('.toast')?.textContent.includes('No anchors')`));
    await poll("document.querySelectorAll('.agent-log-row').length===50","chronological detail first page");
    check("Detail and export retained, with chronological first page",await evaluate(`document.querySelector('.agent-log-panel').open && document.querySelector('.agent-log-rows').textContent.includes('q:01') && !document.querySelector('.agent-log-next').disabled && Boolean(document.querySelector('.agent-log-export'))`));
    await evaluate("document.querySelector('.agent-log-next').click()");
    await poll("document.querySelector('.agent-log-page')?.textContent==='Page 2' && document.querySelector('.agent-log-rows')?.textContent.includes('s:99')","detail next page");
    check("Detail pagination reaches the newest diagnostic",true);
    await evaluate("document.querySelector('.agent-log-toggle').click()");
    await poll("!document.querySelector('.agent-log-panel').open && !document.querySelector('.agent-log-recent') && !document.querySelector('.agent-log-rows')","return to compact disclosure");
    await poll("Boolean(document.querySelector('.pdf-overlay-box'))","question overlay");
    await evaluate("document.querySelector('.pdf-overlay-box').click()");
    await poll("document.querySelector('.hold-to-talk')?.disabled===false","mic enabled without schema");
    await page.send("Page.bringToFront");
    await evaluate("document.querySelector('.hold-to-talk').focus()");
    await page.send("Input.dispatchKeyEvent",{type:"keyDown",key:" ",code:"Space",windowsVirtualKeyCode:32});
    const bars=await poll(`(()=>{const w=document.querySelector('.answer-waveform[data-phase=recording]');if(!w)return false;
      const h=[...w.querySelectorAll('span')].map(b=>parseFloat(b.style.height)); return h.length===36 && Math.max(...h)>3.5 && new Set(h).size>2?h:false;})()`,"real PCM waveform",);
    await poll(`(()=>{const w=document.querySelector('.answer-waveform[data-phase=recording]');if(!w)return false;const h=[...w.querySelectorAll('span')].map(b=>parseFloat(b.style.height));return h.length===36 && Math.max(...h)>3.5 && JSON.stringify(h)!==${JSON.stringify(JSON.stringify(bars))};})()`,"changing waveform levels");
    await poll("document.querySelector('.answer-preview em')?.textContent==='offline interim sample'","interim text alongside waveform");
    check("Real capture PCM produces changing 36-bar waveform and interim text",speech.stats.frameSizes.length>0 && await evaluate("document.querySelector('.answer-waveform').getBoundingClientRect().height>0"));
    await page.send("Input.dispatchKeyEvent",{type:"keyUp",key:" ",code:"Space",windowsVirtualKeyCode:32});
    await poll("document.querySelector('.answer-editor textarea')?.value==='offline spoken sample' && !document.querySelector('.answer-editor textarea').readOnly && !document.querySelector('.answer-waveform')","final dictation and waveform teardown");
    check("No-schema dictation remains editable and stops waveform after release",speech.stats.takes===1 && speech.stats.finish && await evaluate("!document.querySelector('.answer-warning.red') && !document.querySelector('.answer-send').disabled"));
    await evaluate("document.querySelector('.answer-send').click()");
    const saved=await eventually(async()=>{const r=await invoke("answer:get",address);return r.answer?.answered?r.answer:null;},"saved answer");
    check("Schema-independent spoken answer saved unassessed without override",saved.finalText==="offline spoken sample" && saved.rawTranscript==="offline spoken sample" && saved.language.status==="unassessed" && !saved.language.proceeded);
    check("Normalize remains disabled without applicable configuration",await evaluate("document.querySelector('.answer-normalize').disabled"));
    check("Audio permission revoked after capture",await evaluate("navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false},e=>e.name==='NotAllowedError')"));
  } finally {
    try { page?.close(); } finally { await speech.close(); }
  }
}

// Isolated, unanalysed paper; no model request or real provider credentials.
async function runUx(userData, launch, stop, check) {
  const subjectId = "a".repeat(32), sessionId = "b".repeat(32), olderSessionId = "c".repeat(32);
  const subjectDir = join(userData,"subjects",subjectId);
  const sessionDir = join(subjectDir,"sessions",sessionId);
  const olderSessionDir = join(subjectDir,"sessions",olderSessionId);
  const pdf = voiceFixturePdf();
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const olderCreatedAt = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString();
  await mkdir(sessionDir,{recursive:true});
  await mkdir(olderSessionDir,{recursive:true});
  await writeFile(join(subjectDir,"subject.json"), JSON.stringify({
    version:1,id:subjectId,name:"UX Physics",createdAt:new Date().toISOString(),sessionCount:2,
    settings:{schemaId:null,roleOverrides:{},customModels:[]},
  }));
  await writeFile(join(sessionDir,"question.pdf"),pdf);
  await writeFile(join(sessionDir,"scheme.pdf"),pdf);
  await writeFile(join(sessionDir,"session.json"),JSON.stringify({
    version:1,id:sessionId,subjectId,name:"Unanalysed UX paper",createdAt:new Date().toISOString(),
    questionPdf:{fileName:"question.pdf",sha256,bytes:pdf.length},schemePdf:{fileName:"scheme.pdf",sha256,bytes:pdf.length},
    pairing:"unknown",pairingNote:null,pageRanges:{question:null,scheme:null},
  }));
  await writeFile(join(olderSessionDir,"question.pdf"),pdf);
  await writeFile(join(olderSessionDir,"scheme.pdf"),pdf);
  await writeFile(join(olderSessionDir,"session.json"),JSON.stringify({
    version:1,id:olderSessionId,subjectId,name:"Older heatmap fixture",createdAt:olderCreatedAt,
    questionPdf:{fileName:"question.pdf",sha256,bytes:pdf.length},schemePdf:{fileName:"scheme.pdf",sha256,bytes:pdf.length},
    pairing:"unknown",pairingNote:null,pageRanges:{question:null,scheme:null},
  }));
  let page;
  try {
    const port = await freePort();
    page = await connectTestPage(port,launch(port, "ignore", await loopbackMainEntry(userData)));
    const evaluate = expr => page.evaluate(expr);
    const poll = (expr,label) => eventually(() => evaluate(expr),label);
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const button = (label,root="document") => `[...${root}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
    const openHeatmapSettings = async () => {
      await click(".sidebar-footer button[title='Settings']");
      await poll("Boolean(document.querySelector('.settings-window'))","Settings open for heatmap");
      await click(".settings-nav [data-settings-tab='appearance']");
      await poll("Boolean(document.querySelector('#heatmap-range-setting'))","heatmap settings ready");
    };
    const closeHeatmapSettings = async () => {
      await click(".settings-window button[title='Close settings']");
      await poll("!document.querySelector('.settings-window')","Settings closed after heatmap change");
    };
    const setHeatmapRange = async value => {
      await openHeatmapSettings();
      await evaluate(`(() => { const select=document.querySelector('#heatmap-range-setting'); if(!select)return false; select.value=${JSON.stringify(String(value))}; select.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
      await poll(`document.querySelector('#heatmap-range-setting')?.value===${JSON.stringify(String(value))}`,`heatmap range ${value} saved in Settings`);
      await closeHeatmapSettings();
    };
    const setHeatmapWidth = async width => {
      const applied = await evaluate(`(() => { const scroll=document.querySelector('.session-heatmap-scroll'); if(!scroll)return false; scroll.style.width='${width}px'; scroll.style.maxWidth='none'; scroll.style.boxSizing='content-box'; return true; })()`);
      if (!applied) throw new Error("Heatmap width probe could not find the mounted scroll container");
      await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    };
    const checkHeatmap = async (days,total,label) => check(label,await poll(`(() => {
      const section=document.querySelectorAll('.session-heatmap'), grids=document.querySelectorAll('.session-heatmap-grid');
      const cells=[...document.querySelectorAll('.session-heatmap-grid [data-date]')];
      const scroll=document.querySelector('.session-heatmap-scroll');
      const note=document.querySelector('.session-heatmap .section-note')?.textContent.trim();
      return section.length===1 && grids.length===1 && cells.length===${days}
        && new Set(cells.map(cell=>cell.dataset.date)).size===${days}
        && note===${JSON.stringify(`${total} session${total === 1 ? "" : "s"} created · Last ${days} days`)}
        && scroll.scrollWidth<=scroll.clientWidth+1;
    })()`,label));
    await poll("Boolean(document.querySelector('.session-entry'))","seeded session");
    check("Distinct Home, Subjects, Practice and Sessions labels",await evaluate("(() => { const nav=[...document.querySelectorAll('.sidebar-main-nav button')].map(b=>b.textContent.trim()); return nav[0]?.includes('HOME') && nav[1]?.includes('SUBJECTS') && nav[2]?.includes('PRACTICE') && document.querySelector('.sidebar-section-head .section-label').textContent==='SESSIONS' && !document.querySelector('.sidebar-subjects-button'); })()"));
    await click(".folder-name");
    await poll("Boolean(document.querySelector('.subject-settings-toggle'))","subject page");
    check("Subject has one Sessions add action, no redundant creation/import controls and hidden configuration",await evaluate(`(() => {
      const subject = document.querySelector('main .page');
      const heading = subject?.querySelector('.subject-sessions-head');
      const configuration = subject?.querySelector('#subject-configuration');
      if (!subject || !heading || !configuration) return false;
      const add = heading.querySelector('button[aria-label="New session"]');
      const actions = [...subject.querySelectorAll('button')].filter(b =>
        [b.textContent.trim(), b.getAttribute('aria-label'), b.title].some(label =>
          /^(?:new|create) (?:session|subject)$|^import(?: pdfs| paper pair)?$/i.test(label ?? '')));
      return heading.querySelector('h2')?.textContent === 'Sessions'
        && heading.querySelectorAll('button').length === 1 && !!add && !add.disabled
        && actions.length === 1 && actions[0] === add
        && !subject.querySelector('.page-actions')
        && configuration.hidden && configuration.inert;
    })()`));
    await click('.subject-sessions-head button[aria-label="New session"]');
    await poll("document.querySelector('.modal-header h2')?.textContent==='Import paper pair'","existing import workflow");
    check("Sessions add opens the existing question and scheme import workflow",await evaluate(`(() => {
      const modal = document.querySelector('dialog.paper-operation-modal[open]');
      const slots = [...(modal?.querySelectorAll('.pdf-slot') ?? [])];
      const create = [...(modal?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === 'Create session');
      return Boolean(modal?.querySelector('input[placeholder="Question paper filename"]'))
        && slots.length === 2 && slots[0].textContent.includes('Question paper')
        && slots[1].textContent.includes('Answer scheme') && slots.every(b => !b.disabled)
        && create?.disabled && modal.querySelectorAll('select').length === 1 && modal.querySelector('select').value === 'auto';
    })()`));
    await evaluate(`${button("Cancel","document.querySelector('dialog.paper-operation-modal[open]')")}.click()`);
    await poll("!document.querySelector('dialog.paper-operation-modal[open]') && document.querySelector('.subject-hero h1')?.textContent==='UX Physics' && document.querySelector('#subject-configuration')?.hidden","import cancelled on same subject");
    await click(".subject-settings-toggle");
    check("Delete subject is within expanded settings",await poll("!document.querySelector('#subject-configuration').hidden && document.querySelector('.subject-danger-zone button').textContent==='Delete subject'","subject settings"));
    await click(".sidebar-subjects-tab");
    await poll("document.querySelector('.page-hero h1')?.textContent==='Subjects'","subjects index");
    check("Subjects index provides New subject",await evaluate(`Boolean(${button("New subject")})`));
    await click(".sidebar-main-nav button");
    await poll("document.querySelector('.page-hero h1')?.getAttribute('aria-label')==='YapExam'","home navigation");
    check("Home opens dashboard with recent cover, New session, Manage subjects above heatmap",await evaluate("(() => { const recent=document.querySelector('.home-recent-tile .session-cover-preview'), create=document.querySelector('.home-new-session-tile'), manage=document.querySelector('.home-manage-subjects button'), heat=document.querySelector('.session-heatmap'); return Boolean(recent && create && manage && heat) && manage.getBoundingClientRect().bottom <= heat.getBoundingClientRect().top + 2; })()"));
    const olderDateKey = await evaluate(`(() => { const d=new Date(${JSON.stringify(olderCreatedAt)}); return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); })()`);
    await setHeatmapWidth(718);
    await checkHeatmap(90,1,"Automatic heatmap uses 90 days at 718 CSS px");
    const automaticPreference = await evaluate("localStorage.getItem('yapexam-session-heatmap')");
    await setHeatmapWidth(719);
    await checkHeatmap(365,2,"Automatic heatmap uses 365 days at 719 CSS px");
    await page.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
    await page.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
    await evaluate("document.querySelector('[data-today=true]').focus()");
    await poll("document.activeElement?.matches('[data-today=true]:focus-visible')","annual edge tile keyboard focus");
    const measureAnnual = () => evaluate(`(() => {
      const scroll=document.querySelector('.session-heatmap-scroll'), grid=document.querySelector('.session-heatmap-grid');
      const scrollRect=scroll.getBoundingClientRect(), gridRect=grid.getBoundingClientRect(), style=getComputedStyle(scroll);
      const left=scrollRect.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft);
      const right=scrollRect.right-parseFloat(style.borderRightWidth)-parseFloat(style.paddingRight);
      const dates=[...grid.querySelectorAll('[data-date]')], last=dates.at(-1), lastRect=last.getBoundingClientRect();
      const labels=[...grid.querySelectorAll('.heatmap-month')];
      const bounds=labels.map(label=>{const range=document.createRange();range.selectNodeContents(label);return range.getBoundingClientRect();});
      const inside=bounds.every((r,i)=>r.width>0 && r.left>=(bounds[i-1]?.right ?? left) && r.right<=right);
      const focusStyle=getComputedStyle(last), outlineWidth=parseFloat(focusStyle.outlineWidth), outlineOffset=Math.max(0,parseFloat(focusStyle.outlineOffset));
      const outline=outlineWidth+outlineOffset, clipLeft=scrollRect.left+parseFloat(style.borderLeftWidth), clipRight=scrollRect.right-parseFloat(style.borderRightWidth);
      const clipTop=scrollRect.top+parseFloat(style.borderTopWidth), clipBottom=scrollRect.bottom-parseFloat(style.borderBottomWidth);
      const focusVisible=last.matches(':focus-visible') && focusStyle.outlineStyle!=='none' && outlineWidth>0;
      return {contentWidth:right-left,gridWidth:gridRect.width,labelsInside:inside,finalDateInside:lastRect.left>=left && lastRect.right<=right,focusVisible,outlineWidth,outlineOffset,
        focusRingInside:focusVisible && lastRect.left-outline>=clipLeft && lastRect.right+outline<=clipRight && lastRect.top-outline>=clipTop && lastRect.bottom+outline<=clipBottom,
        scrolls:scroll.scrollWidth>scroll.clientWidth};
    })()`);
    const annualGeometry = await measureAnnual();
    check("Annual grid, rendered month labels, final date and keyboard focus ring fit at the 719 px threshold",annualGeometry.contentWidth>=719 && annualGeometry.gridWidth<=annualGeometry.contentWidth+1 && annualGeometry.labelsInside && annualGeometry.finalDateInside && annualGeometry.focusVisible && annualGeometry.outlineWidth===2 && annualGeometry.outlineOffset===1 && annualGeometry.focusRingInside && !annualGeometry.scrolls,JSON.stringify(annualGeometry));
    await evaluate("document.querySelector('[data-today=true]').blur()");
    await poll("document.querySelector('.heatmap-detail')?.textContent===''","focused edge tile detail cleared");
    await evaluate(`document.querySelector('[data-date="${olderDateKey}"]').click()`);
    check("Annual view exposes details for a session older than 90 days",await poll("document.querySelector('.heatmap-detail')?.textContent.endsWith(': 1 session')","older session details"));
    await setHeatmapWidth(720);
    await checkHeatmap(365,2,"Automatic heatmap remains annual at 720 CSS px");
    await setHeatmapWidth(718);
    await checkHeatmap(90,1,"Automatic heatmap returns to 90 days at 718 CSS px");
    check("Details clear when the inspected date leaves the automatic range",await poll("document.querySelector('.heatmap-detail')?.textContent===''","stale heatmap details cleared"));
    await setHeatmapWidth(719);
    await checkHeatmap(365,2,"Automatic heatmap switches annual again after repeated resizing");
    await setHeatmapWidth(718);
    await checkHeatmap(90,1,"Automatic heatmap switches back again without oscillation");
    check("Automatic resizing does not write the saved preference",await evaluate(`localStorage.getItem('yapexam-session-heatmap')===${JSON.stringify(automaticPreference)}`));
    for (const days of [30,60,90]) {
      await setHeatmapRange(days);
      const manualPreference = await evaluate("localStorage.getItem('yapexam-session-heatmap')");
      await setHeatmapWidth(718);
      await checkHeatmap(days,1,`Manual ${days}-day range stays fixed at 718 CSS px`);
      await setHeatmapWidth(720);
      await checkHeatmap(days,1,`Manual ${days}-day range stays fixed at 720 CSS px`);
      check(`Manual ${days}-day resizing does not rewrite the saved preference`,await evaluate(`localStorage.getItem('yapexam-session-heatmap')===${JSON.stringify(manualPreference)}`));
    }
    await openHeatmapSettings();
    await click(".heatmap-settings > button.secondary-button");
    await poll("document.querySelector('#heatmap-range-setting')?.value==='auto'","Reset selects Automatic");
    await closeHeatmapSettings();
    await setHeatmapWidth(718);
    await checkHeatmap(90,1,"Reset restores Automatic and measures the narrow container");
    await openHeatmapSettings();
    await evaluate("document.querySelector('.heatmap-settings input[type=checkbox]').click()");
    await poll("!document.querySelector('.session-heatmap')","heatmap hidden from Home");
    await closeHeatmapSettings();
    check("Disabling the heatmap removes its single rendered instance",await evaluate("!document.querySelector('.session-heatmap') && !document.querySelector('.session-heatmap-grid')"));
    await openHeatmapSettings();
    await evaluate("document.querySelector('.heatmap-settings input[type=checkbox]').click()");
    await poll("Boolean(document.querySelector('.session-heatmap-grid'))","heatmap re-enabled on Home");
    await closeHeatmapSettings();
    await setHeatmapWidth(718);
    await checkHeatmap(90,1,"Re-enabled Automatic heatmap measures a narrow container");
    await setHeatmapWidth(719);
    await checkHeatmap(365,2,"Re-enabled Automatic heatmap measures a wide container");
    await evaluate("document.querySelector('[data-today=true]').scrollIntoView({block:'center',inline:'nearest'})");
    const todayPoint = await evaluate("(() => { const r=document.querySelector('[data-today=true]').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()");
    await page.send("Input.dispatchMouseEvent",{type:"mouseMoved",...todayPoint});
    check("Hovering a heatmap date shows its local-day detail",await poll("document.querySelector('.heatmap-detail')?.textContent.endsWith(': 1 session')","heatmap hover detail"));
    await evaluate("document.querySelector('[data-today=true]').focus()");
    check("Keyboard focus on today's tile retains its accessible detail",await poll("document.activeElement?.matches('[data-today=true]') && document.querySelector('.heatmap-detail')?.textContent.endsWith(': 1 session')","heatmap keyboard focus"));
    await evaluate("document.querySelector('.session-heatmap-scroll').removeAttribute('style')");
    await page.send("Emulation.setDeviceMetricsOverride",{width:1024,height:768,deviceScaleFactor:1,mobile:false});
    const contentWidth = "(() => { const el=document.querySelector('.session-heatmap-scroll'),s=getComputedStyle(el),r=el.getBoundingClientRect(); return r.width-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)-parseFloat(s.borderLeftWidth)-parseFloat(s.borderRightWidth); })()";
    await poll(`${contentWidth}<719 && document.querySelectorAll('[data-date]').length===90`,"desktop sidebar leaves a narrow heatmap");
    check("Desktop sidebar-open layout keeps Automatic at 90 days",await evaluate(`${contentWidth}<719 && document.querySelector('.section-note').textContent.includes('Last 90 days')`));
    await click(".window-chrome .sidebar-toggle");
    await poll(`${contentWidth}>=719 && document.querySelectorAll('[data-date]').length===365`,"desktop sidebar closes and heatmap expands");
    check("Desktop sidebar collapse expands Automatic to 365 days",await evaluate(`${contentWidth}>=719 && document.querySelector('.section-note').textContent.includes('Last 365 days')`));
    await click(".window-chrome .sidebar-toggle");
    await poll(`${contentWidth}<719 && document.querySelectorAll('[data-date]').length===90`,"desktop sidebar reopens and heatmap narrows");
    check("Desktop sidebar reopening returns Automatic to 90 days",await evaluate(`${contentWidth}<719 && document.querySelector('.section-note').textContent.includes('Last 90 days')`));
    await page.send("Emulation.clearDeviceMetricsOverride");
    const mobileCss = await readFile(resolve("src/app/renderer/ui/mobile.css"),"utf8");
    await evaluate(`(() => { document.documentElement.dataset.mobile='true'; const style=document.createElement('style'); style.id='heatmap-mobile-visual-probe'; style.textContent=${JSON.stringify(mobileCss)}; document.head.append(style); return true; })()`);
    await page.send("Emulation.setDeviceMetricsOverride",{width:360,height:800,deviceScaleFactor:1,mobile:true});
    await evaluate("(() => { const toggle=document.querySelector('.window-chrome .sidebar-toggle'); if(toggle?.getAttribute('aria-expanded')==='true')toggle.click(); })()");
    await poll("document.querySelector('.window-chrome .sidebar-toggle')?.getAttribute('aria-expanded')==='false'","phone drawer closed for Home layout check");
    await sleep(320);
    await evaluate("document.querySelector('.session-heatmap').scrollIntoView({block:'center'})");
    await poll(`${contentWidth}<719 && document.querySelectorAll('[data-date]').length===90`,"360 px mobile heatmap layout");
    const phoneGeometry = await evaluate(`(() => { const root=document.documentElement,main=document.querySelector('.main-content'),scroll=document.querySelector('.session-heatmap-scroll'),grid=document.querySelector('.session-heatmap-grid'); const r=scroll.getBoundingClientRect(),s=getComputedStyle(scroll),width=r.width-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight); return {viewport:innerWidth,contentWidth:width,gridWidth:grid.getBoundingClientRect().width,scrolls:scroll.scrollWidth>scroll.clientWidth+1 || main.scrollWidth>main.clientWidth+1 || root.scrollWidth>root.clientWidth+1,cells:grid.querySelectorAll('[data-date]').length,annual:grid.dataset.annual==='true'}; })()`);
    check("Narrow mobile Home fits its 90-day heatmap without horizontal scrolling",phoneGeometry.cells===90 && !phoneGeometry.annual && !phoneGeometry.scrolls && phoneGeometry.gridWidth<=phoneGeometry.contentWidth+1,JSON.stringify(phoneGeometry));
    await page.send("Emulation.setDeviceMetricsOverride",{width:800,height:360,deviceScaleFactor:1,mobile:true});
    await poll(`${contentWidth}>=719 && document.querySelectorAll('[data-date]').length===365`,"mobile landscape rotation expands the heatmap");
    check("Rotating the mobile viewport to landscape selects the annual range",await evaluate(`${contentWidth}>=719 && document.querySelector('.section-note').textContent.includes('Last 365 days')`));
    await page.send("Emulation.setDeviceMetricsOverride",{width:1024,height:768,deviceScaleFactor:1,mobile:true});
    await evaluate("(() => { const toggle=document.querySelector('.window-chrome .sidebar-toggle'); if(toggle?.getAttribute('aria-expanded')==='true')toggle.click(); })()");
    await poll(`${contentWidth}>=719 && document.querySelectorAll('[data-date]').length===365`,"wide tablet annual heatmap layout");
    await sleep(320);
    await evaluate("document.querySelector('.session-heatmap').scrollIntoView({block:'center'})");
    const tabletGeometry = await evaluate(`(() => { const scroll=document.querySelector('.session-heatmap-scroll'),grid=document.querySelector('.session-heatmap-grid'),r=scroll.getBoundingClientRect(),s=getComputedStyle(scroll); const width=r.width-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight); return {viewport:innerWidth,contentWidth:width,gridWidth:grid.getBoundingClientRect().width,cells:grid.querySelectorAll('[data-date]').length,annual:grid.dataset.annual==='true',scrolls:scroll.scrollWidth>scroll.clientWidth+1}; })()`);
    check("Wide tablet Home uses the annual grid when at least 719 px is available",tabletGeometry.contentWidth>=719 && tabletGeometry.cells===365 && tabletGeometry.annual && tabletGeometry.gridWidth<=tabletGeometry.contentWidth+1 && !tabletGeometry.scrolls,JSON.stringify(tabletGeometry));
    await page.send("Emulation.clearDeviceMetricsOverride");
    await evaluate("(() => { document.getElementById('heatmap-mobile-visual-probe')?.remove(); document.documentElement.removeAttribute('data-mobile'); const toggle=document.querySelector('.window-chrome .sidebar-toggle'); if(toggle?.getAttribute('aria-expanded')==='false')toggle.click(); document.querySelector('.main-content').scrollTop=0; })()");
    await poll("document.querySelector('.window-chrome .sidebar-toggle')?.getAttribute('aria-expanded')==='true'","desktop sidebar restored after visual probes");
    check("Home wordmark is non-selectable and uses theme text color", await evaluate(`(() => {
      const heading = document.querySelector('.home-hero h1');
      const colorProbe = document.createElement('span');
      colorProbe.style.color = 'var(--text)';
      heading.append(colorProbe);
      const expected = getComputedStyle(colorProbe).color;
      colorProbe.remove();
      return getComputedStyle(heading).userSelect === 'none'
        && getComputedStyle(heading).color === expected
        && [...heading.querySelectorAll('.wordmark-y, .wordmark-sum')].length === 2
        && [...heading.querySelectorAll('.wordmark-y, .wordmark-sum')].every(glyph =>
          glyph.textContent === '' && getComputedStyle(glyph).userSelect === 'none'
          && getComputedStyle(glyph).backgroundColor === expected
          && getComputedStyle(glyph).maskImage !== 'none');
    })()`));
    await click(".session-entry");
    await poll("document.querySelector('.analysis-disabled-reason')?.textContent.includes('Assign a vision model')","missing vision model");
    check("PDF names are fully visible above separate actions",await evaluate(`[...document.querySelectorAll('.analysis-slot')].every(slot=>{
      const file=slot.querySelector('.analysis-slot-file'), actions=slot.querySelector('.analysis-slot-actions');
      return file.textContent.endsWith('.pdf') && file.scrollWidth<=file.clientWidth+1 && file.getBoundingClientRect().bottom<=actions.getBoundingClientRect().top;
    })`));
    await poll("Boolean(document.querySelector('.agent-log-panel'))","initial log");
    check("Agent log starts closed and Filter starts open",await evaluate("!document.querySelector('.agent-log-panel').open && document.querySelector('.pdf-filter-disclosure').open && !document.querySelector('.agent-log-recent')"));
    await click(".pdf-filter-disclosure summary");
    check("Filter collapses",await evaluate("!document.querySelector('.pdf-filter-disclosure').open"));
    await click(".pdf-filter-disclosure summary");
    await click("#session-tab-grading");
    await poll("!document.querySelector('#session-panel-grading').hidden","grading tab");
    check("Blocked grading offers analysis and model setup",await evaluate("document.querySelector('.inspector-recovery').textContent.includes('Open analysis') && document.querySelector('.inspector-recovery').textContent.includes('Configure model')"));
    await evaluate(`${button("Open analysis","document.querySelector('.inspector-recovery')")}.click()`);
    await poll("!document.querySelector('#session-panel-analysis').hidden","return to analysis");
    await evaluate(`${button("Configure model","document.querySelector('.analysis-disabled-reason')")}.click()`);
    await poll("Boolean(document.querySelector('.settings-content[aria-label=models]'))","direct model setup");
    check("Configure model opens Models through departure",await evaluate("!document.querySelector('.question-paper-page') && document.querySelector('.model-setup-note').textContent.includes('Add a provider before assigning models') && document.querySelector('.subject-selection button').disabled"));
    await evaluate(`${button("Configure providers","document.querySelector('.model-setup-note')")}.click()`);
    await poll("Boolean(document.querySelector('.settings-content[aria-label=providers]'))","provider setup");
    check("Provider prerequisite links directly to Providers",true);
    await click(".settings-window button[title='Close settings']");
    await poll("!document.querySelector('.settings-window')","settings closed");
    await click(".session-entry");
    await poll("Boolean(document.querySelector('#session-tab-grading'))","paper reopened");
    await click("#session-tab-grading");
    await poll("Boolean(document.querySelector('.inspector-recovery'))","grading recovery");
    await evaluate(`${button("Configure model","document.querySelector('.inspector-recovery')")}.click()`);
    await poll("Boolean(document.querySelector('.settings-content[aria-label=models]'))","grading direct model setup");
    check("Grading's Configure model opens Models directly",true);
    // Force a long localized label in the last and penultimate weeks.
    await page.send("Page.enable");
    for (const [locale, day] of [["vi-VN", 1], ["vi-VN", 8], ["hu-HU", 8]]) {
      await page.send("Emulation.setLocaleOverride", { locale });
      const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `window.Date = class extends Date {
          constructor(...args) { if (args.length) super(...args); else super(2026, 8, ${day}, 12); }
        };`,
      });
      try {
        await page.send("Page.reload");
        await poll(`document.querySelector('[data-today=true]')?.dataset.date === '2026-09-0${day}' && new Intl.DateTimeFormat().resolvedOptions().locale === '${locale}'`, "localized Home");
        await setHeatmapWidth(719);
        await poll("document.querySelectorAll('[data-date]').length===365", "localized annual grid");
        const desktop = await measureAnnual();
        await evaluate(`(() => {document.documentElement.dataset.mobile='true'; const style=document.createElement('style');style.textContent=${JSON.stringify(mobileCss)};document.head.append(style)})()`);
        const mobile = await measureAnnual();
        check(`Annual month labels fit in ${locale} on September ${day} on desktop and mobile`,
          [desktop, mobile].every(g => g.labelsInside && !g.scrolls), JSON.stringify({ desktop, mobile }));
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        await page.send("Emulation.setLocaleOverride", { locale: "" });
      }
    }
  } finally { page?.close(); }
}

async function runShell(userData, launch, stop, check) {
  await withPage(launch, async ({ evaluate, send }) => {
    const shellGeometry = await evaluate(`(() => {
      const sidebar = document.querySelector('.sidebar-clip'), chrome = document.querySelector('.window-chrome');
      const header = sidebar.querySelector('.sidebar-header'), toggle = chrome.querySelector('.sidebar-toggle'), brand = header.querySelector('.brand-button');
      const r = toggle.getBoundingClientRect(), edge = sidebar.getBoundingClientRect(), c = chrome.getBoundingClientRect();
      const footer = sidebar.querySelector('.sidebar-footer');
      return { seamless: getComputedStyle(sidebar,'::after').width === '1px' && getComputedStyle(chrome).borderBottomWidth === '0px' && getComputedStyle(footer).borderTopWidth === '0px',
        layout: r.left >= edge.right && r.left - edge.right <= 20 && Math.abs(r.top + r.height / 2 - (c.top + c.height / 2)) < 2 && !!footer.querySelector('button[title="Settings"]') && !chrome.querySelector('.brand-button'),
        drag: getComputedStyle(chrome).getPropertyValue('-webkit-app-region') === 'drag' && getComputedStyle(toggle).getPropertyValue('-webkit-app-region') === 'no-drag' && getComputedStyle(brand).getPropertyValue('-webkit-app-region') === 'no-drag',
        width: edge.width, point: { x: r.x+r.width/2, y:r.y+r.height/2 } };
    })()`);
    check('sidebar divider is restored, toggle is outside its right edge and drag regions are safe', shellGeometry.seamless && shellGeometry.layout && shellGeometry.drag);
    await send('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',clickCount:1,...shellGeometry.point});
    await send('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',clickCount:1,...shellGeometry.point});
    const transition = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {const pane=document.querySelector('.sidebar-clip'); resolve({width:pane.getBoundingClientRect().width, inert:pane.inert, reduced:matchMedia('(prefers-reduced-motion: reduce)').matches});})))`);
    check('sidebar collapses with a width transition and inactive hidden controls', transition.inert && (transition.reduced || (transition.width > 0 && transition.width < shellGeometry.width)));
    await sleep(300);
    const collapsedGeometry = await evaluate(`(() => { const b = document.querySelector('.window-chrome .sidebar-toggle'); const r = b.getBoundingClientRect(); return { collapsed: document.querySelector('.sidebar-clip').getBoundingClientRect().width < 1 && r.left < 40 && b.getAttribute('aria-expanded') === 'false', point:{x:r.x+r.width/2,y:r.y+r.height/2} }; })()`);
    check('sidebar toggle stays at the top left when collapsed', collapsedGeometry?.collapsed);
    await send('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',clickCount:1,...collapsedGeometry.point});
    await send('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',clickCount:1,...collapsedGeometry.point});
    await sleep(300);
    check('sidebar opens again through the same visible toggle', await evaluate(`Math.abs(document.querySelector('.sidebar-clip').getBoundingClientRect().width - ${shellGeometry.width}) <= 1 && !document.querySelector('.sidebar-clip').inert && document.querySelector('.window-chrome .sidebar-toggle').getAttribute('aria-expanded') === 'true'`));
  }, { entry: await loopbackMainEntry(userData) });
}

async function runToast(userData, launch, stop, check) {
  await withSpeechPage(userData, launch, async (page, speech) => {
    const { evaluate, send, poll, startHeld, space, openPaper, openAnswer, clickPoint } = pageHelpers(page);
    await seedPapers(userData, evaluate, { second: false });
    await configureSpeech(evaluate);
    await send("Page.reload");
    await openPaper("Offline Voice Paper");
    await openAnswer();
    // Exercise a genuine error notification from loopback, then use pointer input,
    // not HTMLElement.click(), for its close button and the underlying composer.
    speech.malformedFinal = true;
    await startHeld();
    await eventually(() => speech.frameSizes.length > 0, "loopback received audio before release");
    await space("keyUp");
    await poll(`[...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('The speech service returned an incomplete or invalid result'))`, 'invalid speech notification');
    await poll(`!document.querySelector('.answer-editor textarea')?.readOnly`, 'failed capture released composer');
    await evaluate(`Promise.allSettled(document.querySelector('.toasts').getAnimations({subtree:true})
      .filter(animation => animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished)).then(() => true)`);
    const geometry = await evaluate(`(() => {
      const stack = document.querySelector('.toasts'), chrome = document.querySelector('.window-chrome');
      const toast = [...stack.querySelectorAll('.toast')].find(el=>el.textContent.includes('The speech service returned an incomplete or invalid result'));
      const button = toast.querySelector('button[aria-label="Dismiss notification"]');
      const b = button.getBoundingClientRect(), t = toast.getBoundingClientRect(), c = chrome.getBoundingClientRect();
      return { belowChrome: t.top >= c.bottom, passesGaps: getComputedStyle(stack).pointerEvents === 'none',
        interactive: getComputedStyle(toast).pointerEvents === 'auto',
        noDrag: getComputedStyle(toast).getPropertyValue('-webkit-app-region') === 'no-drag',
        close: { x: b.x + b.width / 2, y: b.y + b.height / 2 } };
    })()`);
    check("voice notification stays below window chrome and only its cards intercept input", geometry.belowChrome && geometry.passesGaps && geometry.interactive && geometry.noDrag);
    const composerPoint = await evaluate(`(() => { const b = document.querySelector('.answer-editor textarea').getBoundingClientRect();
      return { x: b.x + 12, y: b.y + b.height / 2 }; })()`);
    await clickPoint(composerPoint);
    check("composer remains clickable with speech failure notification visible", await evaluate(`document.activeElement === document.querySelector('.answer-editor textarea')`));
    await clickPoint(geometry.close);
    await poll(`![...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('The speech service returned an incomplete or invalid result'))`, 'voice notification dismissed by pointer');
    check("voice failure notification can be dismissed with pointer input", true, process.env.SPM_NATIVE_MOUSE === "1" ? "native X11" : "CDP");
  });
}

export async function run(suite, only) {
  if (!only) await suite.run("shell", runShell);
  if (!only) await suite.run("toast", runToast);
  if (!only || only === "ux") await suite.run("navigation", runUx);
  if (!only || only === "composer") await suite.run("composer", runComposer);
  if (!only || only === "recent-voice") await suite.run("recent-voice", runRecentVoice);
}
