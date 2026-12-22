import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withPage, pageHelpers, seedVoicePaper, voiceFixturePdf, loopbackMainEntry } from "./harness.mjs";
async function exercise(userData, launch, stop, check) {
  await withPage(launch, async page => {
    const { evaluate, send, poll } = pageHelpers(page);
    // --- gate 5: read-only with zero providers -----------------------------
    const bootstrap = await evaluate("window.harness['app:bootstrap'](undefined)");
    check("bootstrap resolves", bootstrap?.ok === true);
    check(
      "file explorer is writable with no providers",
      bootstrap?.value?.workspace?.readOnly === false &&
        bootstrap?.value?.workspace?.reason === null,
      JSON.stringify(bootstrap?.value?.workspace),
    );
    check("no connected providers or models ship by default", bootstrap?.value?.providers?.every(p => p.kind === "antigravity-acp" && p.connectionState !== "connected" && !p.models.length));
    const localSubject = await evaluate(
      `window.harness['subject:create']({ name: 'Local folder', settings: { schemaId: null, customModels: [], roleOverrides: {} } })`,
    );
    check(
      "subject creation works without a provider",
      localSubject?.ok === true,
      localSubject?.error?.code ?? "",
    );
    // --- subjects ---------------------------------------------------------
    const subject = await evaluate(
      `window.harness['subject:create']({ name: 'Biology (SPM)', settings: { schemaId: 'general', customModels: [], roleOverrides: {} } })`,
    );
    check("subject creates", subject?.ok === true, subject?.error?.message ?? "");
    check("subject settings round-trip", subject?.value?.settings?.schemaId === "general" && !("medium" in subject.value.settings));

    const listed = await evaluate("window.harness['subject:list'](undefined)");
    check("subject is listed", listed?.value?.some((s) => s.id === subject?.value?.id));
    // --- session creation via explicit slots ------------------------------
    const pdfBytes = voiceFixturePdf();
    const questionPath = join(userData, "question-paper.pdf");
    const schemePath = join(userData, "answer-scheme.pdf");
    await writeFile(questionPath, pdfBytes);
    await writeFile(schemePath, pdfBytes);

    // Drive creation through the same main-process path the dialog uses.
    const sessionCreated = await evaluate(`window.harness['session:create']({
      subjectId: ${JSON.stringify(subject?.value?.id)},
      name: '2023 Trial Paper 2',
      pdfs: [
        { slot: 'question', selectionId: 'not-a-real-token' },
        { slot: 'scheme', selectionId: 'not-a-real-token-2' }
      ]
    })`);
    check(
      "session rejects unknown PDF selections",
      sessionCreated?.ok === false,
      sessionCreated?.error?.code ?? "",
    );

    await seedVoicePaper(userData, { subjectId: subject.value.id, sessionId: "4".repeat(32), runId: "run-smoke", unitId: "1(a)" }, pdfBytes);
    await send("Page.reload");
    // Owner's Phase 4 manual-testing blockers: empty folders must remain reachable,
    // and selecting a real bundled schema must persist through the subject UI.
    await poll(`[...document.querySelectorAll('.folder-name')].some(el => el.textContent.includes('Local folder'))`, 'empty subject folder');
    await poll(`Boolean(document.querySelector('[aria-label="Collapse Biology (SPM)"]')?.closest('.subject-folder')?.querySelector('.session-entry'))`, 'subject session rows loaded');
    const treeCheck = await evaluate(`(() => {
      const name = [...document.querySelectorAll('.folder-name')].find(el => el.textContent.includes('Biology (SPM)'));
      const folder = name.closest('.subject-folder'), toggle = folder.querySelector('[aria-expanded]');
      const before = folder.querySelectorAll('.session-entry').length;
      toggle.click();
      return before > 0;
    })()`);
    await poll(`document.querySelector('[aria-label="Expand Biology (SPM)"]') !== null`, 'collapsed subject');
    check('Subject folders show sessions and collapse without navigation', treeCheck && await evaluate(`!document.querySelector('[aria-label="Expand Biology (SPM)"]').closest('.subject-folder').querySelector('.session-entry')`));

    await evaluate(`document.querySelector('[aria-label="Expand Biology (SPM)"]').click()`);
    await poll(`Boolean(document.querySelector('[aria-label="Collapse Biology (SPM)"]')?.closest('.subject-folder')?.querySelector('.session-entry'))`, "expanded subject");
  }, { check, entry: await loopbackMainEntry(userData) });
}

export async function run(suite) {
  await suite.run("workspace", exercise);
}
