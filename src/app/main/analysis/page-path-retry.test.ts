import { visionPage, visionReply } from "../test-support/vision-page.js";
import { describe, expect, it } from "vitest";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { PageAnalysisDoc, PageAttemptDocFamily } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey } from "./run-manifest.js";
import { registerPageTaskDeps } from "./analysis-host.js";
import { type PageCallInput } from "./page-model-caller.js";
import { ctx, reply, fixture, createPage } from "../test-support/page-path-fixture.js";

describe("structured-output retries (contract §5)", () => {
  it("a malformed reply is retried up to the cap, then settles as a visible failure", async () => {
    const f = await fixture({ script: [{ text: "{not json" }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);

      expect(page!.status).toBe("failed");
      expect(page!.attempts).toBe(3);
      expect(page!.error!.code).toBe("malformed_output");
      expect(f.calls).toBe(3);
    } finally {
      await f.close();
    }
  });

  it("three empty HTTP-200 replies exhaust one retry budget without a success", async () => {
    const f = await fixture({ script: ["", "null", "{}", reply()].map(text => ({ text })) });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("failed");
      expect(page!.error!.code).toBe("empty_model_result");
      expect(page!.attempts).toBe(3);
      expect(page!.units).toEqual([]);
      expect(f.calls).toBe(3); // The scripted fourth (valid) reply was never requested.
      expect(f.logEvents.filter(e => e.event === "analysis.task.retry").map(e => e.code))
        .toEqual(["empty_model_result", "empty_model_result"]);
      for (const n of [1, 2, 3]) {
        expect(await f.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey("r1", "s:01"), n), ctx))
          .toMatchObject({ status: "failed", errorCode: "empty_model_result" });
      }
    } finally {
      await f.close();
    }
  });

  it.each([1, 2])("commits only the valid reply after %i empty attempt(s)", async empties => {
    const f = await fixture({ script: [...["{}", "null"].slice(0, empties), reply()].map(text => ({ text })) });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page).toMatchObject({ status: "committed", error: null, attempts: empties + 1, modelCalls: empties + 1 });
      expect(page!.units).toHaveLength(1);
      expect(f.calls).toBe(empties + 1);
      expect(f.logEvents.filter(e => e.event === "analysis.task.retry").map(e => e.code))
        .toEqual(Array(empties).fill("empty_model_result"));
      for (let n = 1; n <= empties; n++) {
        expect(await f.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey("r1", "s:01"), n), ctx))
          .toMatchObject({ status: "failed", errorCode: "empty_model_result" });
      }
    } finally {
      await f.close();
    }
  });

  it("a malformed scheme maximum retries, then fails — never guesses", async () => {
    const nullMark = reply({ units: [{ ...visionPage("scheme").units[0], schemeMaxMarks: "unreadable" }] });
    const f = await fixture({ script: [{ text: nullMark }], retryCap: 2 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("failed");
      expect(page!.error!.code).toBe("malformed_output");
      // 1 + 2 retries = the cap, all three attempts spent on the same unreadable label.
      expect(page!.attempts).toBe(3);
      expect(f.calls).toBe(3);
      expect(page!.units).toHaveLength(0);
    } finally {
      await f.close();
    }
  });

  it("the same null rule applies to the QUESTION slot (decisions §3 scope)", async () => {
    const nullMark = visionReply({ ...visionPage("question"), units: [{ ...visionPage("question").units[0]!, questionMarks: "unreadable" as unknown as number }] });
    const f = await fixture({ script: [{ text: nullMark }], retryCap: 1 });
    try {
      await createPage(f, { runId: "r1", pageKey: "q:01", slot: "question", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "q:01"), ctx);
      expect(page!.error!.code).toBe("null_mark_value");
      expect(page!.attempts).toBe(2);
    } finally {
      await f.close();
    }
  });

  it("a retry that succeeds commits once and records the attempt count", async () => {
    const f = await fixture({ script: [{ text: "not json" }, { text: reply() }], retryCap: 2 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("committed");
      expect(page!.attempts).toBe(2);
      expect(f.logEvents.filter((e) => e.event === "analysis.task.retry")).toHaveLength(1);
    } finally {
      await f.close();
    }
  });
});

describe("two guardrails (owner §19.2/§19.3)", () => {
  it("a 401 settles as unauthorized with no retry", async () => {
    const f = await fixture({ script: [{ text: "", status: 401 }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.error!.code).toBe("unauthorized");
      expect(page!.attempts).toBe(1);
      expect(f.calls).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("a 500 is retried to the cap with 2 s, then 4 s backoff", async () => {
    const sleeps: number[] = [];
    const f = await fixture({ script: [{ text: "", status: 500 }], retryCap: 2, sleepRecorder: sleeps });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.error!.code).toBe("server_error");
      expect(page!.attempts).toBe(3);
      expect(sleeps).toEqual([2_000, 4_000]);
      expect(f.calls).toBe(3);
    } finally {
      await f.close();
    }
  });

  it("a slow call warns at the configured threshold without failing", async () => {
    const f = await fixture({ script: [{ text: reply(), latencyMs: ANALYSIS_CONFIG.slowEndpointWarnMs }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("committed");
      expect(f.logEvents.map((e) => e.event)).toContain("analysis.model.slow");
    } finally {
      await f.close();
    }
  });

  it("low confidence commits and flags, and is not retried", async () => {
    const f = await fixture({ script: [{ text: reply({ confidence: 0.4 }) }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("committed");
      expect(page!.flags).toContain("low_confidence");
      expect(page!.attempts).toBe(1);
    } finally {
      await f.close();
    }
  });
});

describe("independent scheme extraction (owner §21.2, contract §16h)", () => {
  it("the scheme call input has no field that could carry question-paper marks", async () => {
    let captured: PageCallInput | null = null;
    const f = await fixture({ script: [{ text: reply() }] });
    try {
      // Re-read what the task actually passes to the model caller.
      const deps = (await import("./analysis-host.js")).pageTaskDeps(
        String((await f.harness.root(ctx)).id),
      );
      const original = deps.caller;
      const recording = {
        async call(target: never, input: PageCallInput) {
          captured = input;
          return original.call(target, input);
        },
      };
      registerPageTaskDeps(String((await f.harness.root(ctx)).id), { ...deps, caller: recording as never });

      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });

      expect(captured).not.toBeNull();
      const keys = Object.keys(captured!).sort();
      // The whole input shape, listed. Every field is either this page's own material
      // (prompt, image, slot, page number), its cancellation signal, or the timing policy.
      // Nothing here can carry another slot's marks — which is the property being proved.
      expect(keys).toEqual([
        "image",
        "onSlow",
        "pageNumber",
        "previousOpenUnitId",
        "previousSectionHeading",
        "promptText",
        "schemaBody",
        "signal",
        "slot",
        "slowWarnMs",
        "timeoutMs",
      ]);
      expect(captured!.schemaBody).toBeNull();
      expect(JSON.stringify(captured)).not.toMatch(/question_allocation|questionSha|allocation/);
    } finally {
      await f.close();
    }
  });

  it("both slots store their own mark roles, never merged", async () => {
    const questionMarks = visionReply(visionPage("question")), schemeMarks = reply();

    const f = await fixture({ script: [{ text: questionMarks }, { text: schemeMarks }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "q:01", slot: "question", pageNumber: 1 });
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });

      const questionPage = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "q:01"), ctx);
      const schemePage = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);

      expect(questionPage?.units[0]?.questionMarks).toBe(2);
      expect(schemePage?.units[0]?.schemeMaxMarks).toBe(2);
    } finally {
      await f.close();
    }
  });
});
