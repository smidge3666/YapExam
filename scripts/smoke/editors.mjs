import { readFile } from "node:fs/promises";
import { connectTestPage, eventually, freePort } from "./harness.mjs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
// A focused built-app schema editor acceptance, using the same disposable
// profile and CDP infrastructure as the rest of this smoke script.
async function runSchemaEditor(userData, launch, stop, check) {
  const bundledPath = resolve("resources/schemas/spm-science.md");
  const copyPath = join(userData, "schemas/spm-science.md");
  const original = await readFile(bundledPath, "utf8");
  const port = await freePort();
  const electron = launch(port, "ignore");
  const page = await connectTestPage(port, electron);
  const { evaluate, send } = page;
  const poll = (expression, label) => eventually(() => evaluate(`Boolean(${expression})`), label);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const choose = async (selector, value) => {
    await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  };
  const key = async (key, code, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
  };
  const field = '[data-schema-field="matching_policy.bold_underline"]';
  const editor = ".schema-notebook .cm-content";
  const text = "\n\n## Underlining test\n\n- Underlined definitions need keywords.";
  const finalText = text.slice(0, -1) + " and examples.";
  const selectScience = async () => {
    await click('[data-schema-id="spm-science"]');
    await poll(`document.querySelector('[data-schema-id="spm-science"]').getAttribute("aria-pressed")==="true" && document.querySelector(${JSON.stringify(field)}) && document.querySelector(${JSON.stringify(editor)})`, "science schema detail");
  };
  const end = async () => {
    await evaluate(`document.querySelector(${JSON.stringify(editor)}).focus()`);
    await key("End", "End", 2);
  };
  try {
    await poll('Boolean(document.querySelector(".sidebar-footer .nav-item"))', "app startup");
    const subject = await evaluate(`window.harness['subject:create']({name:'Schema editor subject',settings:{medium:'DLP',schemaId:'spm-science',routing:{}}})`);
    check("subject already points to bundled schema", subject.ok);
    await click(".sidebar-footer .nav-item");
    await evaluate('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent==="Schemas").click()');
    await poll(`Boolean(document.querySelector('[data-schema-id="spm-science"]'))`, "schema list");
    await selectScience();
    check("schema opens by filename with settings and a formatted read-only body", await evaluate(`(() => {
      const notebook=document.querySelector(${JSON.stringify(editor)});
      return document.querySelector('[data-schema-id="spm-science"] strong').textContent==='spm-science.md' &&
        document.querySelector('.schema-detail-title h2').textContent==='spm-science.md' &&
        notebook.querySelector('.notebook-heading')?.textContent.includes('SPM Science (Paper 2)') &&
        notebook.getAttribute('aria-readonly')==='true' && notebook.getAttribute('contenteditable')==='false' &&
        Boolean(notebook.querySelector('.notebook-heading')) && !document.querySelector('.schema-file-editor textarea') &&
        !notebook.textContent.includes('schema_id: spm-science');
    })()`));
    check("settings uses one title and dividers at the header and vertical tab boundary", await evaluate(`(() => {
      const settings = document.querySelector(".settings-page"), bar = settings.querySelector(".page-bar"), tabs = settings.querySelector(".tabs");
      return bar.querySelector("h1").textContent === "Settings" && !bar.querySelector(".section-label") &&
        settings.querySelectorAll(".page-bar h1").length === 1 &&
        tabs.getAttribute("aria-orientation") === "vertical" &&
        getComputedStyle(bar).borderBottomWidth === "1px" &&
        getComputedStyle(tabs).borderRightWidth === "1px" &&
        getComputedStyle(tabs).borderBottomWidth === "0px" &&
        tabs.getBoundingClientRect().top - bar.getBoundingClientRect().bottom < 30 &&
        Math.abs(tabs.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - parseFloat(getComputedStyle(settings).rowGap)) < 2 &&
        Math.abs(tabs.getBoundingClientRect().right - settings.querySelector(".settings-content").getBoundingClientRect().left) < 2;
    })()`));
    check("schema groups are unboxed and save actions follow the notebook in normal flow", await evaluate(`(() => {
      const actions = document.querySelector(".schema-actions"), notebook = document.querySelector(".schema-notebook");
      return [...document.querySelectorAll(".schema-settings-group")].every(g => getComputedStyle(g).borderTopWidth === "0px") &&
        getComputedStyle(actions).position === "static" &&
        actions.getBoundingClientRect().top >= notebook.getBoundingClientRect().bottom &&
        !document.querySelector('[data-schema-field="matching_policy.alternative_separators"]');
    })()`));
    const allowed = '[data-schema-field="language.by_medium.DLP.allowed"]';
    const normalize = '[data-schema-field="language.by_medium.DLP.normalize_to"]';
    await click(allowed + " summary");
    await poll(`document.querySelector(${JSON.stringify(allowed)}).open`, "allowed language dropdown");
    check("allowed languages are a multi-select dropdown with readable names", await evaluate(`(() => {
      const picker = document.querySelector(${JSON.stringify(allowed)});
      return picker.querySelectorAll("input:checked").length === 2 && picker.querySelector("summary").textContent.includes("English") &&
        picker.querySelector("summary").textContent.includes("Malay") && document.querySelector(${JSON.stringify(normalize)}).tagName === "SELECT";
    })()`));
    await click(allowed + ' input[value="ms"]');
    await poll(`document.querySelector(${JSON.stringify(normalize)}).options.length === 1`, "normalization choices follow allowed languages");
    check("unchecking a language changes the draft and normalization choices", await evaluate(`!document.querySelector(".schema-actions .primary-button").disabled &&
      !document.querySelector(${JSON.stringify(allowed + ' input[value="ms"]')}).checked &&
      document.querySelector(${JSON.stringify(normalize)}).value === "en"`));
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(${JSON.stringify(normalize)}).options.length === 2 && document.querySelector(".schema-actions .primary-button").disabled`, "cancel language edit");
    await choose(field, "required_exact");
    await click(".schema-pencil");
    await poll(`document.querySelector(${JSON.stringify(editor)}).getAttribute('contenteditable') === 'true'`, "notebook editable");
    await end();
    await key("Enter", "Enter");
    await key("Enter", "Enter");
    await send("Input.insertText", { text: "## Underlining test" });
    await key("Enter", "Enter");
    await key("Enter", "Enter");
    await send("Input.insertText", { text: "- Underlined definitions need keywords." });
    await poll(`document.querySelector(${JSON.stringify(editor)}).textContent.includes('Underlined definitions need keywords.')`, "inserted notebook text");
    await key("Backspace", "Backspace");
    await send("Input.insertText", { text: " and examples." });
    await click(".schema-pencil");
    await poll(`document.querySelector(${JSON.stringify(editor)}).textContent.includes('and examples.')`, "edited bullet");
    check("heading and bullet appear formatted in the same notebook after in-place editing", await evaluate(`(() => {
      const notebook=document.querySelector(${JSON.stringify(editor)});
      return [...notebook.querySelectorAll('.notebook-heading')].some(n=>n.textContent.includes('Underlining test')) &&
        [...notebook.querySelectorAll('.cm-line')].some(n=>n.textContent.includes('Underlined definitions need keywords and examples.') && n.querySelector('.notebook-bullet'));
    })()`));
    check("bundled editor offers Save as your copy", await evaluate('document.querySelector(".schema-actions .primary-button").textContent === "Save as your copy"'));
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved"', "schema save");
    const saved = await readFile(copyPath, "utf8");
    const expected = original.replace("bold_underline: required_near_exact", 'bold_underline: "required_exact"') + finalText;
    check("save changes only the selected setting and edited body, preserving all other bytes", saved === expected,
      saved === expected ? "" : (() => { let i=0; while(i<saved.length&&i<expected.length&&saved[i]===expected[i]) i++; return `first difference at ${i}; actual ${JSON.stringify(saved.slice(Math.max(0,i-25),i+80))}; expected ${JSON.stringify(expected.slice(Math.max(0,i-25),i+80))}`; })());
    if (saved !== expected) {
      const expectedPath = join(userData, "expected-schema.md");
      await writeFile(expectedPath, expected);
      try { execFileSync("diff", ["-u", expectedPath, copyPath], { stdio: ["ignore", "pipe", "pipe"] }); }
      catch (error) { console.log(String(error.stdout ?? "").split("\n").slice(2).join("\n")); }
    }
    check("bundled original is untouched", await readFile(bundledPath, "utf8") === original);
    await click('[data-schema-id="spm-sejarah"]');
    await poll(`document.querySelector('[data-schema-id="spm-sejarah"]').getAttribute("aria-pressed")==="true"`, "other schema");
    await selectScience();
    check("reopen shows the saved exact matching choice and still uses the same schema ID", await evaluate(`document.querySelector(${JSON.stringify(field)}).value === "required_exact" && document.querySelector(".schema-actions .primary-button").textContent==="Save"`) &&
      (await evaluate(`window.harness['subject:list']().then(r=>r.value.find(s=>s.name==='Schema editor subject').settings.schemaId)`)) === "spm-science");
    await choose(field, "required_near_exact");
    await click(".schema-pencil");
    await end();
    await key("Home", "Home", 8);
    await key("Backspace", "Backspace");
    await poll(`!document.querySelector(${JSON.stringify(editor)}).textContent.includes('Underlined definitions need keywords and examples.')`, "removed bullet");
    await evaluate('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent==="Appearance").click()');
    await poll('Boolean(document.querySelector("[role=alertdialog]"))', "discard confirmation");
    await click('[role=alertdialog] .secondary-button');
    check("declining discard retains the dirty settings and body", await evaluate(`!document.querySelector('[role=alertdialog]') && document.querySelector(${JSON.stringify(field)}).value==="required_near_exact" && !document.querySelector(".schema-actions .primary-button").disabled`));
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(${JSON.stringify(field)}).value === "required_exact" && document.querySelector(".schema-actions .primary-button").disabled`, "cancel restore");
    check("Cancel restores both prior edits and disk bytes", await readFile(copyPath, "utf8") === saved);
    await click('[data-schema-id="spm-sejarah"]');
    await poll(`document.querySelector('[data-schema-id="spm-sejarah"]').getAttribute("aria-pressed")==="true"`, "switch after cancel");
    await selectScience();
    await click(".schema-pencil");
    await end();
    check("saved bullet survived cancel and reopen", await evaluate(`document.querySelector(${JSON.stringify(editor)}).textContent.includes("Underlined definitions need keywords and examples.")`));
    const warningField='[data-schema-field="language.code_switch.mixed_above"]';
    await evaluate(`(() => {const input=document.querySelector(${JSON.stringify(warningField)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await poll(`document.querySelector(${JSON.stringify(warningField)}).value==="2" && !document.querySelector(".schema-actions .primary-button").disabled`, "invalid draft");
    await click(".schema-actions .primary-button");
    await poll('Boolean(document.querySelector(".schema-status")?.textContent.includes("invalid policy"))', "invalid save status");
    check("invalid policy is rejected without losing the draft or replacing a good copy", await readFile(copyPath,"utf8") === saved &&
      await evaluate(`document.querySelector(${JSON.stringify(warningField)}).value==="2" && !document.querySelector(".schema-actions .primary-button").disabled`));
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(".schema-actions .primary-button").disabled`, "cancel invalid draft");
    await click(".schema-source-toggle");
    await poll('Boolean(document.querySelector(".schema-file-editor textarea"))', "whole-file source fallback");
    check("source editor exposes the exact saved file for structural changes", await evaluate(`document.querySelector(".schema-file-editor textarea").value`) === saved);
    await click(".schema-source-toggle");
    await poll(`Boolean(document.querySelector(${JSON.stringify(editor)}))`, "return to settings");
    await click(".schema-pencil");
    await end();
    const pasted = "\n\n## Clipboard check\n\n- A pasted line.\n- A second line.";
    const paste = () => evaluate(`(() => {
      const transfer = new DataTransfer(); transfer.setData("text/plain", ${JSON.stringify(pasted)});
      document.querySelector(${JSON.stringify(editor)}).dispatchEvent(new ClipboardEvent("paste", {clipboardData: transfer,bubbles:true,cancelable:true}));
    })()`);
    await paste();
    await poll(`document.querySelector(${JSON.stringify(editor)}).textContent.includes("A second line.")`, "clipboard paste");
    await key("z", "KeyZ", 2);
    await poll('document.querySelector(".schema-actions .primary-button").disabled', "undo pasted body");
    check("keyboard undo restores the source draft", await evaluate(`!document.querySelector(${JSON.stringify(editor)}).textContent.includes("A second line.")`));
    await paste();
    await poll('!document.querySelector(".schema-actions .primary-button").disabled', "paste again");
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved" && document.querySelector(".schema-actions .primary-button").disabled', "save pasted source");
    check("multiline clipboard paste preserves all other source bytes", await readFile(copyPath,"utf8") === saved + pasted);

    // Existing aliases must stay intact while the UI offers a single section ID.
    const sectionIds = 'input[data-schema-field^="sections."][data-schema-field$=".id"]';
    const sectionId = index => `[data-schema-field="sections.${index}.id"]`;
    const lengthField = index => `[data-schema-field="sections.${index}.length_limit"]`;
    const removeSection = index => `button[aria-label="Remove section: Section ${index + 1}"]`;
    const addSection = () => evaluate('[...document.querySelectorAll(".schema-settings button")].find(b=>b.textContent.includes("Add section")).click()');
    const setInput = (selector, value) => evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,${JSON.stringify(value)});
      input.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    const { parse } = await import("yaml");
    const header = source => parse(source.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1]);
    const scienceBefore = await readFile(copyPath, "utf8");
    check("legacy sections show IDs and word-limit controls without a duplicate heading-pattern field",
      await evaluate(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 3 &&
        !document.querySelector('[data-schema-field$=".heading_pattern"]') &&
        document.querySelector(${JSON.stringify(sectionId(0))}).closest("label").textContent.includes("Edit source") &&
        document.querySelector(${JSON.stringify(lengthField(0))}).value === "per_scheme"`));
    await click(removeSection(0));
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 2`, "legacy section removal");
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 3 && document.querySelector(".schema-actions .primary-button").disabled`, "cancel legacy section removal");
    check("Cancel restores legacy section controls and preserves exact file bytes",
      await readFile(copyPath,"utf8") === scienceBefore &&
      await evaluate(`document.querySelector(${JSON.stringify(sectionId(0))}).value === "A"`));

    const newId = "smoke-sectionless";
    const newPath = join(userData,"schemas",newId+".md");
    const newSelector = `[data-schema-id="${newId}"]`;
    await click('button[aria-label="New schema"]');
    await poll('Boolean(document.querySelector(".schema-file.creating"))', "new schema form");
    check("new schema defaults to zero configured sections",
      header(await evaluate('document.querySelector(".schema-file.creating textarea").value')).sections.length === 0);
    await setInput(".schema-id-input",newId);
    await poll('!document.querySelector(".schema-file.creating .primary-button").disabled', "new schema ID");
    await click(".schema-file.creating .primary-button");
    await poll(`Boolean(document.querySelector(${JSON.stringify(newSelector)}))`, "new schema created");
    const emptyFile = await readFile(newPath,"utf8");
    await click(newSelector);
    await poll('Boolean(document.querySelector(".schema-settings"))', "open new schema");
    check("sectionless schema saves and opens with an Add section control",
      header(emptyFile).sections.length === 0 &&
      await evaluate(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0 &&
        [...document.querySelectorAll(".schema-settings button")].some(b=>b.textContent.includes("Add section"))`));

    await addSection();
    await poll(`Boolean(document.querySelector(${JSON.stringify(sectionId(0))}))`, "first section added");
    await setInput(sectionId(0),"Part I");
    await choose(lengthField(0),"max_words");
    const maxWords = '.schema-length input[type="number"]';
    await setInput(maxWords,"35");
    await addSection();
    await poll(`Boolean(document.querySelector(${JSON.stringify(sectionId(1))}))`, "second section added");
    await setInput(sectionId(1),"Part II");
    await choose(lengthField(1),"none");
    check("added sections expose only ID and independent word-limit settings",
      await evaluate(`document.querySelector(${JSON.stringify(sectionId(0))}).value === "Part I" &&
        document.querySelector(${JSON.stringify(sectionId(1))}).value === "Part II" &&
        document.querySelector(${JSON.stringify(maxWords)}).value === "35" &&
        document.querySelector(${JSON.stringify(lengthField(1))}).value === "none" &&
        !document.querySelector('[data-schema-field$=".heading_pattern"]') &&
        document.querySelector(${JSON.stringify(sectionId(0))}).closest("label").textContent.includes("full heading printed")`));
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved" && document.querySelector(".schema-actions .primary-button").disabled', "save section settings");
    const twoSections = await readFile(newPath,"utf8");
    const sections = header(twoSections).sections;
    check("Save persists ID-only sections and independent word limits",
      sections.length === 2 && sections[0].id === "Part I" && sections[0].length_limit?.max_words === 35 &&
      sections[1].id === "Part II" && sections[1].length_limit === "none" &&
      sections.every(section => !("heading_pattern" in section)));
    await selectScience();
    await click(newSelector);
    await poll(`document.querySelector(${JSON.stringify(sectionId(1))})?.value === "Part II"`, "reopen saved sections");
    await click(removeSection(0));
    await poll(`document.querySelector(${JSON.stringify(sectionId(0))})?.value === "Part II" && !document.querySelector(${JSON.stringify(sectionId(1))})`, "remove first section");
    await click(removeSection(0));
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0`, "remove final section");
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(${JSON.stringify(sectionId(1))})?.value === "Part II"`, "cancel all section removals");
    check("Cancel restores both saved sections after removing them", await readFile(newPath,"utf8") === twoSections &&
      await evaluate(`document.querySelector(${JSON.stringify(sectionId(0))}).value === "Part I" && document.querySelector(".schema-actions .primary-button").disabled`));
    await click(removeSection(1));
    await poll(`!document.querySelector(${JSON.stringify(sectionId(1))})`, "remove second section again");
    await click(removeSection(0));
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0`, "remove last section again");
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved" && document.querySelector(".schema-actions .primary-button").disabled', "save zero sections");
    await selectScience();
    await click(newSelector);
    await poll('Boolean(document.querySelector(".schema-settings"))', "reopen sectionless schema");
    check("removing the final section saves and reopens a valid zero-section schema",
      header(await readFile(newPath,"utf8")).sections.length === 0 &&
      await evaluate(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0 && document.querySelector(".schema-actions .primary-button").disabled`));
  } finally { page.close(); }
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
    check("Agents shows three role prompts and the handwriting prompt without schema controls", await page.evaluate(`[...document.querySelectorAll("[data-agent-id]")].map(e=>e.dataset.agentId).join(",")==="vision,grader,formatter,handwriting" && !document.querySelector("[data-schema-field]") && document.querySelector(".schema-notebook .cm-content").getAttribute("contenteditable")==="false"`));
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
  } finally { page?.close(); }
}


export async function run(suite, only) {
  if (!only || only === "schema") await suite.run("schema", runSchemaEditor);
  if (!only || only === "agents") await suite.run("agents", runAgentEditor);
}
