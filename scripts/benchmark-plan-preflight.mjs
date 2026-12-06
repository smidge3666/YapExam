// Linux only. Explicitly supply the source profile. No model calls, login,
// catalogue refresh, key export, CDP socket, or write to the source profile.
// node scripts/benchmark-plan-preflight.mjs ~/.config/yapexam
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const script=fileURLToPath(import.meta.url), repo=dirname(dirname(script));
const expectedHash='4ae191a75277b47dd35ebdc5a98a084096dd7a8302d3a72820c2e0ccbdcabaa1';
const sha=b=>createHash('sha256').update(b).digest('hex');
const noShadow=async dir=>{try{await lstat(join(dir,'agents/vision.md'));return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}};

async function probe(){
  const { app, BrowserWindow, shell }=await import('electron');
  const profile=process.env.BENCH_PROFILE;
  if(!profile || app.commandLine.getSwitchValue('user-data-dir')!==profile ||
      Object.values(networkInterfaces()).flat().some(i=>!i.internal)) throw Error('Isolation check failed');
  let denied=0;
  globalThis.fetch=shell.openExternal=async()=>{denied++;throw Error('Offline preflight');};
  // Only operate the read-only preload API of the freshly built application.
  const windowReady=new Promise(ok=>app.once('browser-window-created',(_,w)=>w.webContents.once('did-finish-load',()=>ok(w))));
  await import('../out/main/index.mjs');
  const w=await windowReady;
  if(!BrowserWindow.getAllWindows().includes(w) || app.getPath('userData')!==profile) throw Error('Wrong profile');
  const invoke=async(ch,arg)=>{const r=await w.webContents.executeJavaScript(`window.harness[${JSON.stringify(ch)}](${JSON.stringify(arg)??'undefined'})`);if(!r?.ok)throw Error('Preflight IPC refused');return r.value;};
  const boot=await invoke('app:bootstrap');
  const roles={};
  for(const role of ['vision','grader']){
    const route=boot.roleRouting[role], provider=boot.providers.find(p=>p.id===route?.model?.providerId);
    const model=provider?.models.find(m=>m.id===route.model.modelId);
    roles[role]={model:model?.id??null,kind:provider?.kind??null,thinking:route?.thinking?.level??null,image:model?.inputModalities?.includes('image')??false};
  }
  const auth=await invoke('provider:chatgpt-status');
  const promptSource=(await invoke('agent:list')).find(p=>p.id==='vision')?.source;
  const promptHash=sha(await invoke('agent:read',{id:'vision'}));
  const bundledHash=sha(await readFile(join(repo,'resources/agents/vision.md')));
  const ok=denied===0 && boot.safeStorage.available && !boot.safeStorage.weak && boot.safeStorage.backend==='gnome_libsecret' &&
    roles.vision.kind==='chatgpt-plan' && roles.vision.model==='gpt-6.1-terra' && roles.grader.kind==='api-compatible' && roles.grader.model==='asai/deepseek-v4.1-flash-1017' &&
    await noShadow(profile) && promptSource==='bundled' && promptHash===expectedHash && bundledHash===expectedHash;
  const admission=!ok?'configuration-blocked':auth.renewalRequired?'renew-in-normal-app':(auth.state!=='connected' || auth.renewalRequired!==false || auth.providerId!==boot.roleRouting.vision.model.providerId)?'connection-blocked':'fresh';
  await writeFile(join(dirname(profile),'receipt.json'),JSON.stringify({safeStorage:boot.safeStorage,roles,promptSource,promptHash,bundledHash,
    connectionState:auth.state,renewalRequired:!!auth.renewalRequired,admission,denied,externalRequests:0}),{mode:0o600});
  app.quit();
}
async function host(){
  if(!process.argv[2])throw Error('Specify the source profile');
  const source=resolve(process.argv[2]);
  if(!await noShadow(source))throw Error('Personal Vision shadow present');
  await access(join(repo,'out/main/index.mjs'));
  const root=await mkdtemp(join(tmpdir(),'yap-benchmark-admission-')),profile=join(root,'profile');
  try{
    await mkdir(profile,{mode:0o700});
    for(const file of ['chatgpt-plan-auth.json','chatgpt-plan-catalog.json','settings.json','providers.json','Local State'])await copyFile(join(source,file),join(profile,file));
    // Read-only filesystem except disposable storage; no routable network in ANY child.
    const child=spawnSync('bwrap',['--unshare-net','--unshare-pid','--die-with-parent','--ro-bind','/','/','--dev-bind','/dev','/dev','--proc','/proc',
      '--tmpfs',source,'--bind',root,root,join(repo,'node_modules/electron/dist/electron'),script,`--user-data-dir=${profile}`,
      '--password-store=gnome-libsecret','--disable-background-networking'],{env:{...process.env,TMPDIR:root,NODE_ENV:'production',BENCH_PROFILE:profile},timeout:45000,stdio:'ignore'});
    if(child.status!==0)throw Error('Isolated desktop probe failed; do not admit');
    const r=JSON.parse(await readFile(join(root,'receipt.json'),'utf8'));
    console.log(JSON.stringify(r,null,2));process.exitCode=r.admission==='fresh'?0:3;
  }finally{await rm(root,{recursive:true,force:true,maxRetries:4});}
}
if(process.versions.electron)void probe().catch(()=>process.exit(1));else await host();
