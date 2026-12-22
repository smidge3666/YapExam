import { readFile } from "node:fs/promises";
import { connectTestPage, eventually, freePort } from "./harness.mjs";
import { join, resolve } from "node:path";
// A focused built-app schema editor acceptance, using the same disposable
// profile and CDP infrastructure as the rest of this smoke script.
async function runSchemaEditor(userData, launch, stop, check) {
  const id = "general", selector = '[data-schema-id="' + id + '"]';
  const bundledPath = resolve("resources/schemas", id + ".md");
  const copyPath = join(userData, "schemas", id + ".md");
  const original = await readFile(bundledPath, "utf8");
  const language = '[data-testid="schema-answer-language"]';
  const customLanguage = '[data-testid="schema-custom-language"]';
  const applyLanguage = '[data-testid="schema-custom-language-apply"]';
  const cancelLanguage = '[data-testid="schema-custom-language-cancel"]';
  const editor = ".schema-notebook .cm-content";
  const source = ".schema-file-editor textarea";
  const primary = ".schema-save-header .primary-button";
  const cancel = ".schema-actions .secondary-button";
  const otherId = "smoke-other", other = '[data-schema-id="' + otherId + '"]';
  let electron, page;
  const evaluate = expression => page.evaluate(expression);
  const poll = (expression, label) => eventually(() => evaluate(`Boolean(${expression})`), label);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const tab = name => evaluate(`[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent===${JSON.stringify(name)}).click()`);
  const value = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).value`);
  const choose = (selector, value) => evaluate(`(() => { const el=document.querySelector(${JSON.stringify(selector)}); el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event("change",{bubbles:true})); })()`);
  const input = (selector, value) => evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto,"value").set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event("input",{bubbles:true}));})()`);
  const key = async (key, code, modifiers = 0) => {
    await page.send("Input.dispatchKeyEvent", {type:"keyDown", key, code, modifiers});
    await page.send("Input.dispatchKeyEvent", {type:"keyUp", key, code, modifiers});
  };
  const end = async () => {
    await evaluate(`document.querySelector(${JSON.stringify(editor)}).focus()`);
    await key("End", "End", 2);
  };
  const select = async item => {
    await poll(`document.querySelector(${JSON.stringify(item)}) && !document.querySelector(${JSON.stringify(item)}).disabled`, "schema selection enabled");
    await click(item);
    await poll(`document.querySelector(${JSON.stringify(item)})?.getAttribute("aria-pressed")==="true" && (document.querySelector(${JSON.stringify(editor)}) || document.querySelector(${JSON.stringify(source)}))`, "selected schema");
  };
  const open = async () => {
    const port = await freePort();
    electron = launch(port, "ignore");
    page = await connectTestPage(port, electron);
    await poll('Boolean(document.querySelector(".sidebar-footer .nav-item"))', "startup");
  };
  const settings = async () => {
    await click(".sidebar-footer .nav-item");
    await tab("Schemas");
    await poll(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, "schema list");
  };
  const dirty = () => poll(`!document.querySelector(${JSON.stringify(primary)}).disabled`, "dirty draft");
  const clean = () => poll(`document.querySelector(${JSON.stringify(primary)}).disabled`, "clean draft");
  const save = async () => {
    await click(primary);
    await poll('document.querySelector(".schema-status")?.textContent==="Saved"', "schema saved");
    await clean();
  };
  const paste = text => evaluate(`(() => {const data=new DataTransfer(); data.setData("text/plain",${JSON.stringify(text)}); document.querySelector(${JSON.stringify(editor)}).dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));})()`);
  try {
    await open();
    const subject = await evaluate(`window.harness["subject:create"]({name:"Schema editor subject",settings:{schemaId:${JSON.stringify(id)},customModels:[],roleOverrides:{}}})`);
    check("subject points to bundled schema with no medium override", subject.ok && !("medium" in subject.value.settings));
    await settings();
    const expectedIds = ["anki:cards", "general"];
    check("fresh profile lists the Anki contract and general grading schema", await evaluate(`JSON.stringify([...document.querySelectorAll("[data-schema-id]")].map(e=>e.dataset.schemaId).sort())===${JSON.stringify(JSON.stringify(expectedIds))}`));
    await select('[data-schema-id="anki:cards"]');
    await click(".schema-source-toggle");
    await poll('document.querySelector(".schema-file-editor textarea")?.value.includes("Anki batch schema")', "Anki schema source");
    check("Anki schema opens without grading controls", await evaluate('!document.querySelector("[data-testid=schema-answer-language]")'));
    await select(selector);
    check("schema opens by filename with one language setting and directly editable formatted body", await evaluate(`(() => {
      const notebook=document.querySelector(${JSON.stringify(editor)});
      return document.querySelector(${JSON.stringify(selector)}+" strong").textContent===${JSON.stringify(id+".md")} &&
        document.querySelector(".schema-detail-title h2").textContent===${JSON.stringify(id+".md")} &&
        document.querySelectorAll(".schema-settings select").length===1 &&
        document.querySelector(${JSON.stringify(language)}).value==="en" &&
        !document.querySelector(".schema-source-toggle") &&
        notebook.querySelector(".notebook-heading")?.textContent.includes("General marking guide") &&
        notebook.getAttribute("contenteditable")==="true" && !document.querySelector(".schema-pencil") && !document.querySelector(${JSON.stringify(source)}) &&
        !notebook.textContent.includes("language: en");
    })()`));
    check("settings has one title, vertical navigation and footer actions in normal flow", await evaluate(`(() => {
      const settings=document.querySelector(".settings-page"), bar=settings.querySelector(".page-bar"), tabs=settings.querySelector(".tabs");
      const actions=document.querySelector(".schema-actions"), notebook=document.querySelector(".schema-notebook");
      return bar.querySelector("h1").textContent==="Settings" && settings.querySelectorAll(".page-bar h1").length===1 &&
        tabs.getAttribute("aria-orientation")==="vertical" && getComputedStyle(bar).borderBottomWidth==="1px" &&
        getComputedStyle(tabs).borderRightWidth==="1px" && getComputedStyle(actions).position==="static" &&
        actions.getBoundingClientRect().top>=notebook.getBoundingClientRect().bottom &&
        document.querySelector(".schema-save-header .primary-button").getBoundingClientRect().bottom <= notebook.getBoundingClientRect().top;
    })()`));
    await choose(language,"ms");
    await dirty();
    await click(cancel);
    await clean();
    check("Cancel restores the language without writing an override", await value(language)==="en" && await readFile(copyPath,"utf8").then(()=>false,e=>e.code==="ENOENT"));
    await choose(language,"ms");
    await dirty();
    const expectedLanguage = original.replace("language: en",'language: "ms"');
    check("Edit Source is absent and bundled deletion is protected", await evaluate('!document.querySelector(".schema-source-toggle") && document.querySelector(".schema-actions .danger-link").disabled'));
    await end();
    const suffix="\n\n## Underlining test\n\n- Underlined definitions need keywords and examples.";
    await paste(suffix);
    await poll(`document.querySelector(${JSON.stringify(editor)}).textContent.includes("Underlined definitions need keywords and examples.")`, "notebook paste");
    await evaluate('document.activeElement.blur()');
    await poll('[...document.querySelectorAll(".schema-notebook .cm-line")].some(n=>n.textContent.includes("Underlined definitions need keywords and examples.") && n.querySelector(".notebook-bullet"))', "formatted bullets on blur");
    check("heading and bullet display formatted after editing", await evaluate(`(() => {
      const notebook=document.querySelector(${JSON.stringify(editor)});
      return [...notebook.querySelectorAll(".notebook-heading")].some(n=>n.textContent.includes("Underlining test")) &&
        [...notebook.querySelectorAll(".cm-line")].some(n=>n.textContent.includes("Underlined definitions need keywords and examples.") && n.querySelector(".notebook-bullet"));
    })()`));
    check("bundled editor offers Save as your copy", await evaluate(`document.querySelector(${JSON.stringify(primary)}).textContent==="Save as your copy"`));
    await save();
    const saved=await readFile(copyPath,"utf8");
    check("save preserves exact header and body bytes; bundled source unchanged", saved===expectedLanguage+suffix && await readFile(bundledPath,"utf8")===original);
    await evaluate(`window.harness["schema:write"]({id:${JSON.stringify(otherId)},text:"---\\nlanguage: ms\\n---\\n\\n# Other guide\\n"})`).then(result=>{if(!result.ok)throw Error(result.error.message)});
    await tab("Appearance");
    await tab("Schemas");
    await poll(`Boolean(document.querySelector(${JSON.stringify(other)}))`, "second schema listed");
    await select(other);
    await select(selector);
    check("reopen retains saved language and stable subject selection", await value(language)==="ms" &&
      (await evaluate('window.harness["subject:list"]().then(r=>r.value.find(s=>s.name==="Schema editor subject").settings.schemaId)'))===id);
    await choose(language,"en");
    await dirty();
    await tab("Appearance");
    await poll('Boolean(document.querySelector(".schema-discard-dialog"))', "discard guard");
    await click(".schema-discard-dialog .secondary-button");
    check("Keep editing preserves dirty draft", await value(language)==="en" && await evaluate(`!document.querySelector(${JSON.stringify(primary)}).disabled`));
    await click(cancel);
    await clean();
    check("Cancel restores saved language and disk bytes", await value(language)==="ms" && await readFile(copyPath,"utf8")===saved);
    await end();
    const pasted="\n\n## Clipboard check\n\n- A pasted line.\n- A second line.";
    await paste(pasted);
    await dirty();
    await key("z","KeyZ",2);
    await clean();
    check("keyboard undo restores saved source", await evaluate(`!document.querySelector(${JSON.stringify(editor)}).textContent.includes("A second line.")`));
    await paste(pasted);
    await dirty();
    await save();
    check("multiline paste changes only body bytes", await readFile(copyPath,"utf8")===saved+pasted);
    await choose(language,"");
    await poll(`Boolean(document.querySelector(${JSON.stringify(customLanguage)}))`, "custom language control");
    await input(customLanguage,"en_US");
    await click(applyLanguage);
    await poll(`document.querySelector(${JSON.stringify(customLanguage)})?.getAttribute("aria-invalid")==="true"`, "invalid custom tag feedback");
    await clean();
    check("invalid custom tag leaves existing schema unchanged", await readFile(copyPath,"utf8")===saved+pasted &&
      await evaluate('Boolean(document.querySelector(".schema-settings [role=alert]"))'));
    await click(cancelLanguage);
    check("Cancel custom language restores selected language", await value(language)==="ms" &&
      await evaluate(`!document.querySelector(${JSON.stringify(customLanguage)})`));
    await choose(language,"");
    await input(customLanguage,"zh-hant-tw");
    await click(applyLanguage);
    await dirty();
    check("existing schema accepts canonical custom language without a source toggle", await value(language)==="zh-Hant-TW" &&
      await evaluate('!document.querySelector(".schema-source-toggle") && !document.querySelector(".schema-file-editor textarea")'));
    await save();
    const customSaved=(saved+pasted).replace('language: "ms"','language: "zh-Hant-TW"');
    check("custom language save changes only the header value", await readFile(copyPath,"utf8")===customSaved);
    await select(other);
    await select(selector);
    check("custom language remains selectable after reopening the schema", await value(language)==="zh-Hant-TW");

    const newId="smoke-language-only", newSelector='[data-schema-id="'+newId+'"]', newPath=join(userData,"schemas",newId+".md");
    await click('button[aria-label="New schema"]');
    await poll('Boolean(document.querySelector(".schema-file.creating"))', "new schema");
    const creating=".schema-file.creating";
    check("new schema defaults to English and has a single language control", await value(creating+" "+language)==="en" &&
      /^---\nlanguage: en\n---\n/.test(await value(creating+" textarea")));
    await input(creating+" .schema-id-input",newId);
    await input(creating+" textarea","---\nlanguage: en\n---\n");
    await choose(creating+" "+language,"");
    await input(creating+" "+customLanguage,"pt-br");
    await click(creating+" "+applyLanguage);
    await click(creating+" .primary-button");
    await poll(`Boolean(document.querySelector(${JSON.stringify(newSelector)}))`, "created schema");
    await select(newSelector);
    check("language-only schema with custom BCP-47 tag opens and persists", await value(language)==="pt-BR" && await readFile(newPath,"utf8")==='---\nlanguage: "pt-BR"\n---\n');
    const deleteButton = ".schema-actions .danger-link", confirmation = ".schema-discard-dialog";
    await click(deleteButton);
    await poll('Boolean(document.querySelector(".schema-discard-dialog"))', "delete confirmation");
    check("confirmation names target and defaults to cancel", await evaluate('document.querySelector(".schema-discard-dialog").textContent.includes("smoke-language-only.md") && document.activeElement===document.querySelector(".schema-discard-dialog .secondary-button")'));
    await click(confirmation+" .secondary-button");
    check("cancel leaves unused schema intact", await value(language)==="pt-BR" && await readFile(newPath,"utf8").then(()=>true,()=>false));
    await click(deleteButton);
    await click(confirmation+" .primary-button");
    await poll(`!document.querySelector(${JSON.stringify(newSelector)})`, "unused schema deleted");
    check("unused schema is removed from disk", await readFile(newPath,"utf8").then(()=>false,e=>e.code==="ENOENT"));
    // Reopen app to verify saved schema assignment and display language.
    page.close(); page=null;
    await stop(electron);
    await open();
    await poll('[...document.querySelectorAll(".folder-name")].some(el=>el.textContent.includes("Schema editor subject"))',"subject restored");
    await evaluate('[...document.querySelectorAll(".folder-name")].find(el=>el.textContent.includes("Schema editor subject")).click()');
    await poll('Boolean(document.querySelector(".subject-settings-toggle"))',"subject settings");
    await click(".subject-settings-toggle");
    await poll('document.querySelector("[data-testid=subject-answer-language]")?.textContent.includes(new Intl.DisplayNames(["en"], {type:"language"}).of("zh-Hant-TW"))',"resolved custom language after restart");
    check("subject language is read-only and resolved from saved override", await evaluate('document.querySelectorAll(".subject-settings select").length===1 && document.querySelector(".subject-settings select").value==='+JSON.stringify(id)));
    await settings();
    await select(selector);
    check("deleted schema remains absent after restart", await evaluate(`!document.querySelector(${JSON.stringify(newSelector)})`));
    await click(deleteButton);
    await click(confirmation+" .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent.includes("assigned")', "assigned schema blocked");
    check("assigned override and subject remain intact after restart", await value(language)==="zh-Hant-TW" &&
      await readFile(copyPath,"utf8")===customSaved &&
      (await evaluate('window.harness["subject:list"]().then(r=>r.value.find(s=>s.name==="Schema editor subject").settings.schemaId)'))===id);
    await evaluate(`window.harness["subject:updateSettings"]({subjectId:${JSON.stringify(subject.value.id)},settings:{schemaId:${JSON.stringify(otherId)},customModels:[],roleOverrides:{}}})`).then(result=>{if(!result.ok)throw Error(result.error.message)});
    await click(deleteButton);
    await click(confirmation+" .primary-button");
    await poll(`document.querySelector(${JSON.stringify(selector)})?.getAttribute("aria-pressed")==="false"`,"restore bundled schema");
    await select(selector);
    check("deleting unused override restores original language and bytes", await value(language)==="en" &&
      await readFile(copyPath,"utf8").then(()=>false,e=>e.code==="ENOENT") &&
      await evaluate(`window.harness["schema:read"]({id:${JSON.stringify(id)}}).then(r=>r.value)`)===original);
  } finally { page?.close(); }
}

async function runAgentEditor(userData, launch, stop, check) {
  const original = await readFile(resolve("resources/agents/grader.md"), "utf8");
  const copyPath = join(userData, "agents/grader.md");
  const suffix = "\n\n## Test instruction\n\n- Keep this exact Markdown.";
  const selector = '[data-agent-id="grader"]';
  let electron, page;
  const open = async () => {
    const port = await freePort();
    electron = launch(port, "ignore");
    page = await connectTestPage(port, electron);
    await poll('Boolean(document.querySelector(".sidebar-footer .nav-item"))', "startup");
    await click(".sidebar-footer .nav-item");
    await tab("Agents");
    await poll('document.querySelectorAll("[data-agent-id]").length===4', "agent list");
    await click(selector);
    await poll('Boolean(document.querySelector(".schema-notebook .cm-content"))', "grader notebook");
  };
  const poll = (expression, label) => eventually(() => page.evaluate(`Boolean(${expression})`), label);
  const click = selector => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const tab = name => page.evaluate(`[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent===${JSON.stringify(name)}).click()`);
  const key = async (key, code, modifiers = 0) => {
    await page.send("Input.dispatchKeyEvent", {type:"keyDown", key, code, modifiers});
    await page.send("Input.dispatchKeyEvent", {type:"keyUp", key, code, modifiers});
  };
  try {
    await open();
    check("Agents shows four role prompts without schema controls", await page.evaluate(`[...document.querySelectorAll("[data-agent-id]")].map(e=>e.dataset.agentId).join(",")==="vision,grader,formatter,cardmaker" && !document.querySelector("[data-testid=schema-answer-language]") && document.querySelector(".schema-notebook .cm-content").getAttribute("contenteditable")==="false"`));
    await click(".schema-pencil");
    await page.evaluate('document.querySelector(".schema-notebook .cm-content").focus()');
    await key("End", "End", 2);
    await page.evaluate(`(() => { const data=new DataTransfer(); data.setData("text/plain",${JSON.stringify(suffix)}); document.querySelector(".schema-notebook .cm-content").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true})); })()`);
    await poll('!document.querySelector(".schema-actions .primary-button").disabled', "dirty agent prompt");
    await tab("Schemas");
    await poll('Boolean(document.querySelector(".schema-discard-dialog"))', "guarded tab switch");
    await click(".schema-discard-dialog .secondary-button");
    check("Keep editing retains the unsaved prompt", await page.evaluate('document.querySelector("[role=tab][aria-selected=true]").textContent==="Agents" && !document.querySelector(".schema-actions .primary-button").disabled'));
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent==="Saved"', "agent saved");
    const actual = await readFile(copyPath, "utf8"), expected = original + suffix;
    let diffAt = 0;
    while (diffAt < actual.length && diffAt < expected.length && actual[diffAt] === expected[diffAt]) diffAt++;
    check("Notebook saves exact source as a user copy", actual === expected && await readFile(resolve("resources/agents/grader.md"), "utf8") === original,
      actual === expected ? "" : `first difference at ${diffAt}; actual ${JSON.stringify(actual.slice(Math.max(0,diffAt-25),diffAt+100))}; expected ${JSON.stringify(expected.slice(Math.max(0,diffAt-25),diffAt+100))}`);
    page.close(); page = null;
    await stop(electron);
    await open();
    await click(".schema-source-toggle");
    await poll('Boolean(document.querySelector(".schema-file-editor textarea"))', "source editor");
    check("Saved agent prompt persists after restart", await page.evaluate('document.querySelector(".schema-file-editor textarea").value') === original + suffix);
    await page.evaluate(`(() => { const el=document.querySelector(".schema-file-editor textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"unsaved"); el.dispatchEvent(new Event("input",{bubbles:true})); })()`);
    await poll('!document.querySelector(".schema-actions .primary-button").disabled', "source edit");
    await click(".schema-actions .secondary-button");
    await poll('document.querySelector(".schema-actions .primary-button").disabled && Boolean(document.querySelector(".schema-notebook"))', "cancel edit");
    check("Cancel restores saved instructions", await readFile(copyPath,"utf8") === original + suffix);
    await click(".schema-actions .danger-link");
    await poll('document.querySelector(".schema-status")?.textContent==="Default restored"', "restore default");
    check("Restore default removes override and exposes original", await readFile(copyPath,"utf8").then(()=>false,e=>e.code==="ENOENT") && await page.evaluate('window.harness["agent:read"]({id:"grader"}).then(r=>r.value)') === original);
    await tab("Models");
    await poll('Boolean(document.querySelector(".individual-models summary"))', "role settings");
    await click(".individual-models summary");
    check("Anki can be assigned before plugin activation", await poll(
      `document.querySelectorAll('.individual-models button[aria-label="Anki model"]:enabled').length === 1`, "independent Anki model"));
  } finally { page?.close(); }
}


export async function run(suite, only) {
  if (!only || only === "schema") await suite.run("schema", runSchemaEditor);
  if (!only || only === "agents") await suite.run("agents", runAgentEditor);
}
