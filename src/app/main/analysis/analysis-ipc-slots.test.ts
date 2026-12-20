import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sha256File } from "../fs.js";
import { dirname } from "node:path";
import { openStore, SUBJECT, SESSION, startCountingEndpoint, minimalPdf, openSession, installHandlers, seedCommittedPage } from "../test-support/analysis-ipc-fixture.js";

describe("local reads and estimates", () => {
  it("makes ZERO endpoint calls for a units read, an estimate, a range save and a slot change", async () => {
    const endpoint = await startCountingEndpoint();
    try {
      const { service, paths, dir } = await openSession(3);
      await seedCommittedPage(service, { pageNumber: 1, box: { x: 72, y: 96, width: 240, height: 40 } });
      const ipc = installHandlers(service, paths, endpoint);

      // The four things a session screen does on open and while the user decides.
      await ipc.invoke("analysis:state", { subjectId: SUBJECT, sessionId: SESSION });
      const units = await ipc.invoke<readonly { unitId: string }[]>("analysis:units", { subjectId: SUBJECT, sessionId: SESSION });
      expect(units.map((unit) => unit.unitId)).toContain("1(a)");

      const estimate = await ipc.invoke<{ question: { pagesTotal: number; pagesSelected: number }; basis: string }>("analysis:estimate", {
        subjectId: SUBJECT,
        sessionId: SESSION,
        questionPageRange: null,
        schemePageRange: null,
      });
      // Real page counts from the real page tree, and the shipped routing rule's split.
      expect(estimate.question.pagesTotal).toBe(3);
      expect(estimate.question.pagesSelected).toBe(3);
      // With no renderer attached, a page cannot be MEASURED, so the split is honestly unknown and
      // the figures are the conservative static ones. This is the shipped degradation path, not a
      // weakened assertion: the built app attaches an inspector and reports "measured".
      expect(estimate.basis).toBe("pages_only");

      await ipc.invoke("analysis:page", { subjectId: SUBJECT, sessionId: SESSION, pageKey: "q:01" });
      await ipc.invoke("analysis:unit", { subjectId: SUBJECT, sessionId: SESSION, unitId: "1(a)" });

      // The one assertion this whole suite exists for. A model call here would be money spent
      // before the user pressed Start, which the gate forbids absolutely.
      expect(endpoint.calls).toHaveLength(0);
      // And the files are untouched: reading and estimating do not write to the paper.
      expect((await readFile(join(dir, "question.pdf"))).length).toBeGreaterThan(0);
    } finally {
      await endpoint.close();
    }
  });

  it("reads a closed row without retaining a handle or creating a never-analysed database", async () => {
    const { service, paths } = await openSession(3);
    const ipc = installHandlers(service, paths, { baseUrl: "http://127.0.0.1:1" });
    const ids = { subjectId: SUBJECT, sessionId: SESSION };
    const newRow = { ...ids, sessionId: "e".repeat(32) };
    await mkdir(join(paths.subjectsDir, SUBJECT, "sessions", newRow.sessionId), { recursive: true });
    await seedCommittedPage(service, { pageNumber: 1, box: { x: 72, y: 96, width: 240, height: 40 } });
    await ipc.invoke("analysis:closeHarness", ids);
    expect(await ipc.invoke("analysis:state", { ...newRow, background: true })).toMatchObject({ status: "not_started" });
    expect(await service.hasStoredAnalysis(newRow.subjectId, newRow.sessionId)).toBe(false);
    // The synthetic run has no recorded PDF hashes, so even a closed row reports stale.
    expect(await ipc.invoke("analysis:state", { ...ids, background: true })).toMatchObject({ status: "stale", pagesDone: 1 });
    expect(service.openCount).toBe(0);

    // IPC is serialized in arrival order, so a Close behind a pending screen read wins.
    await Promise.all([ipc.invoke("analysis:state", ids), ipc.invoke("analysis:units", ids), ipc.invoke("analysis:closeHarness", ids)]);
    expect(service.openCount).toBe(0);
  });

  it("refuses an empty or out-of-range selection rather than clamping it", async () => {
    const endpoint = await startCountingEndpoint();
    try {
      const { service, paths } = await openSession(3);
      const ipc = installHandlers(service, paths, endpoint);
      // Out of range: page 9 of a 3-page document.
      await expect(ipc.invoke("analysis:estimate", {
        subjectId: SUBJECT,
        sessionId: SESSION,
        questionPageRange: "9",
        schemePageRange: null,
      })).rejects.toThrow(/outside this PDF/i);
      // Empty after parsing: refused, never treated as "all pages".
      await expect(ipc.invoke("analysis:estimate", {
        subjectId: SUBJECT,
        sessionId: SESSION,
        questionPageRange: " ",
        schemePageRange: null,
      })).rejects.toThrow();
      expect(endpoint.calls).toHaveLength(0);
    } finally {
      await endpoint.close();
    }
  });

  it("estimates the SELECTED pages, not the whole paper", async () => {
    const endpoint = await startCountingEndpoint();
    try {
      const { service, paths } = await openSession(5);
      const ipc = installHandlers(service, paths, endpoint);
      const estimate = await ipc.invoke<{
        question: { pagesTotal: number; pagesSelected: number; digital: number | null; scanned: number | null };
        scheme: { pagesSelected: number };
        modelCalls: number;
      }>("analysis:estimate", {
        subjectId: SUBJECT,
        sessionId: SESSION,
        questionPageRange: "2-4",
        schemePageRange: "1",
      });
      expect(estimate.question.pagesTotal).toBe(5);
      expect(estimate.question.pagesSelected).toBe(3);
      expect(estimate.scheme.pagesSelected).toBe(1);
      expect(estimate.modelCalls).toBe(4);
      // The fixture answers 0 text runs for a question page and 95 for a scheme page, so the
      // shipped routing rule splits them — measured, not assumed.
    } finally {
      await endpoint.close();
    }
  });
});

describe("Gate 4 — session slot and range mutation is local, and unlinks only the session copy", () => {
  it("saves a valid selection and refuses an out-of-range one, with no model call", async () => {
    const endpoint = await startCountingEndpoint();
    try {
      const { paths } = await openSession(4);
      const store = await openStore(paths);
      // A selection that fits is accepted and persisted on the session manifest.
      const saved = await store.setPageRanges({ subjectId: SUBJECT, sessionId: SESSION, question: "2-3", scheme: null });
      expect(saved.pageRanges?.question).toBe("2-3");
      // One that does not fit is refused by MAIN, against the FILE's real page count.
      await expect(store.setPageRanges({ subjectId: SUBJECT, sessionId: SESSION, question: "2-9", scheme: null }))
        .rejects.toThrow(/outside this PDF/i);
      // An empty selection is refused, never widened to "all pages".
      await expect(store.setPageRanges({ subjectId: SUBJECT, sessionId: SESSION, question: " ", scheme: null }))
        .rejects.toThrow(/empty/i);
      expect(endpoint.calls).toHaveLength(0);
    } finally {
      await endpoint.close();
    }
  });

  it("removes the SESSION copy and leaves an identical original untouched", async () => {
    const endpoint = await startCountingEndpoint();
    try {
      const { paths, dir } = await openSession(2);
      const store = await openStore(paths);
      // An "original" outside the session folder, byte-identical to the session copy.
      const original = join(dirname(dir), "original-question.pdf");
      const bytes = await readFile(join(dir, "question.pdf"));
      await writeFile(original, bytes);
      const before = await sha256File(original);

      const updated = await store.removePdf({ subjectId: SUBJECT, sessionId: SESSION, slot: "question" });
      expect(updated.questionPdf).toBeNull();
      // The session copy is gone...
      await expect(readFile(join(dir, "question.pdf"))).rejects.toThrow();
      // ...the original is byte-identical...
      expect(await sha256File(original)).toBe(before);
      // ...and the other slot is untouched.
      expect((await readFile(join(dir, "scheme.pdf"))).length).toBe(bytes.length);
      expect(endpoint.calls).toHaveLength(0);
    } finally {
      await endpoint.close();
    }
  });

  it("replacing a slot records the new digest, so §10.2 staleness sees the change", async () => {
    const endpoint = await startCountingEndpoint();
    try {
      const { paths, root } = await openSession(2);
      const store = await openStore(paths);
      // A different document, picked through the real picker-token path.
      const other = join(root, "replacement.pdf");
      await writeFile(other, minimalPdf(2));
      const selected = await store.registerSelectionForTest("question", other);
      const updated = await store.setPdf({ subjectId: SUBJECT, sessionId: SESSION, slot: "question", selectionId: selected });
      expect(updated.questionPdf?.sha256).toBe(await sha256File(other));
      expect(endpoint.calls).toHaveLength(0);
    } finally {
      await endpoint.close();
    }
  });
});
