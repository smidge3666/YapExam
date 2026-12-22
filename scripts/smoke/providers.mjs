import { join } from "node:path";
import { withPage, startFakeProvider, loopbackMainEntry } from "./harness.mjs";
async function exercise(userData, launch, stop, check) {
  const fake = await startFakeProvider();
  const fakePort = fake.port;
  try {
    await withPage(launch, async page => {
      const { evaluate } = page;
      const bootstrap = await evaluate("window.harness['app:bootstrap'](undefined)");
      // --- providers --------------------------------------------------------
      const saved = await evaluate(
        `window.harness['provider:save'](${JSON.stringify({
          id: null,
          label: "Test Provider",
          baseUrl: `http://127.0.0.1:${fakePort}/v1`,
          apiKey: "sk-test-key-123456",
          thinkingLevelMap: { off: null, low: "low", medium: "medium", high: "high" },
        })})`,
      );
      check("provider saves", saved?.ok === true, saved?.error?.message ?? "");
      check("saved provider reports hasKey", saved?.value?.hasKey === true);
      check("provider summary carries no key field", saved?.value && !("apiKey" in saved.value));

      const discovered = await evaluate(
        `window.harness['provider:test']({ kind: 'saved', providerId: ${JSON.stringify(saved?.value?.id)} })`,
      );
      check("discovery succeeds", discovered?.ok === true && discovered?.value?.ok === true, discovered?.value?.error?.message ?? "");
      check(
        "discovered models are listed",
        discovered?.value?.models?.length === 3,
        `${discovered?.value?.models?.length ?? 0} models`,
      );
      check(
        "model metadata is parsed",
        discovered?.value?.models?.[0]?.contextLength === 128000 &&
          discovered?.value?.models?.[0]?.ownedBy === "test",
      );

      const badKey = await evaluate(
        `window.harness['provider:test']({ kind: 'draft', baseUrl: 'http://127.0.0.1:${fakePort}/v1', apiKey: 'sk-wrong-key-999999' })`,
      );
      check(
        "a bad key is classified as unauthorized",
        badKey?.value?.ok === false && badKey?.value?.error?.kind === "unauthorized",
        badKey?.value?.error?.kind ?? "",
      );

      // The file explorer remains writable; adding a provider changes Settings
      // availability, not subject/session folder permissions.
      const afterProvider = await evaluate("window.harness['app:bootstrap'](undefined)");
      check(
        "file explorer remains writable after provider setup",
        afterProvider?.value?.workspace?.readOnly === false,
      );
      // --- no key in persisted metadata -------------------------------------
      const providersJson = await import("node:fs/promises").then((fs) =>
        fs.readFile(join(userData, "providers.json"), "utf8"),
      );
      check(
        "providers.json contains no API key",
        !providersJson.includes("sk-test-key-123456"),
        providersJson.includes("sk-test-key") ? "KEY LEAKED" : "clean",
      );

      const keyBlob = await import("node:fs/promises").then((fs) =>
        fs.readdir(join(userData, "keys")),
      );
      check("key is stored as a separate encrypted blob", keyBlob.length === 1, keyBlob.join(","));

      const blobBytes = await import("node:fs/promises").then((fs) =>
        fs.readFile(join(userData, "keys", keyBlob[0])),
      );
      check(
        "key blob is not plaintext",
        !blobBytes.toString("utf8").includes("sk-test-key-123456"),
      );

      // --- log redaction ----------------------------------------------------
      const logText = await import("node:fs/promises")
        .then((fs) => fs.readFile(join(userData, "logs", "main.log"), "utf8"))
        .catch(() => "");
      check("main.log exists", logText.length > 0, `${logText.split("\n").filter(Boolean).length} lines`);
      check(
        "main.log contains no API key",
        !logText.includes("sk-test-key-123456"),
        logText.includes("sk-test-key") ? "KEY LEAKED" : "clean",
      );

      // 4a: exercise the write-only field in the real sandboxed renderer. No service probe.
      const canary = 'deepgram-plain-canary-smoke';
      const cleared = await evaluate(`(async()=>{
        const wait=async(fn)=>{for(let i=0;i<100;i++){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,30));}throw Error('Settings control unavailable');};
        (await wait(()=>document.querySelector('button[title="Settings"]'))).click();
        (await wait(()=>[...document.querySelectorAll('[role="tab"]')].find(t=>t.textContent.toLowerCase().startsWith('providers')))).click();
        const input=await wait(()=>document.querySelector('fieldset:not(:disabled) input[type=password]'));
        input.value=${JSON.stringify(canary)}; input.form.requestSubmit(); return input.value==='';
      })()`);
      check('Deepgram password field clears synchronously on Save',cleared);
      check('Deepgram credential input uses themed panel and text colors', await evaluate(`(() => {
        const input = document.querySelector('.deepgram-settings input[type=password]');
        const probe = document.createElement('div'); probe.style.backgroundColor = 'var(--panel)'; probe.style.color = 'var(--text)';
        document.body.append(probe);
        const actual = getComputedStyle(input), expected = getComputedStyle(probe);
        const matches = actual.backgroundColor === expected.backgroundColor && actual.color === expected.color;
        probe.remove(); return matches;
      })()`));

      const optIn = await evaluate(`(async () => {
        const wait = async fn => { for(let i=0;i<120;i++){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,25));}throw Error("ACP control unavailable");};
        const row = () => [...document.querySelectorAll(".provider-list details")].find(el=>el.querySelector("summary")?.textContent.includes("Google Antigravity"));
        const add = () => document.querySelector('button[aria-label="Add provider"]').click();
        const choice = () => [...document.querySelectorAll(".provider-add-options button")].find(el=>el.textContent==="Google Antigravity");
        if (row()) return false;
        add(); (await wait(choice)).click();
        const added = await wait(row);
        await wait(()=>added.open && document.activeElement === added.querySelector("summary"));
        if (added.querySelector("input, textarea")) return false;
        (await wait(()=>[...added.querySelectorAll("button")].find(b=>!b.disabled && b.textContent==="Remove provider"))).click();
        await wait(()=>!row() && document.activeElement === document.querySelector('button[aria-label="Add provider"]'));
        add(); await wait(choice); add();
        return true;
      })()`);
      check('Desktop Settings: ACP absent → ＋ Add provider → added → remove → choice available again', optIn);
      const stt=await evaluate(`window.harness['deepgram:status']()`);
      check('Deepgram status contains presence, no saved credential or default profile', stt.ok && stt.value.configured && stt.value.sttProfile===null && Object.keys(stt.value).sort().join(',')==='configured,storageAvailable,sttProfile,weakStorage');
      check('bootstrap no longer exposes local directory paths', !('schemasDir' in bootstrap.value) && !('userDataPath' in bootstrap.value));
      const fs=await import('node:fs/promises');
      check('Deepgram secret absent from logs, metadata and encrypted blob', (await Promise.all(['logs/main.log','providers.json','keys/deepgram-stt.bin'].map(p=>fs.readFile(join(userData,p))))).every(bytes=>!bytes.includes(canary)));
      check('Deepgram removal leaves model providers alone',(await evaluate(`window.harness['deepgram:deleteCredential']()`)).ok && (await evaluate(`window.harness['provider:list']()`)).value.length===1);
    }, { entry: await loopbackMainEntry(userData) });
  } finally {
    await fake.close();
  }
}

export async function run(suite) {
  await suite.run("credentials", exercise);
}
