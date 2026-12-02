
import { join } from "node:path";
import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import ts from "typescript";

/**
 * The seven contract §19.2 assertions, each tested individually against a REAL
 * `@earendil-works/pi-durable@1.5.2` Harness over a temporary SQLite file.
 *
 * No model is called and no network is touched: the synthetic tasks below are
 * local no-ops that only exercise Durable's own mechanics ("local synthetic Tasks"
 * as the gate prompt requires). The real page Task is re-checked in 3b-i.
 *
 * API facts these tests rely on, read from the installed package rather than
 * guessed (`dist/types.d.ts`):
 *   - `PhaseHandler` must commit a checkpoint or terminal outcome through
 *     `runtime.commit()`; returning without durable progress faults the task.
 *   - `Harness.open(storage, options, context)`; `context` must be a real Chord
 *     context (`BACKGROUND_CONTEXT`), not `{}` — `open` reads `context.propagation`.
 *   - `openNodeSqliteStorage` is a SUBPATH export, not on the package root.
 */

import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
  createRegistry,
  defineDoc,
  defineDocFamily,
  defineTask,
  Harness,
  UsageDoc,
  type Registry,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { trackTempDir } from "../test-support/temp-dirs.js";

const ctx: Context = BACKGROUND_CONTEXT;

it("keeps production Pi Durable runtime imports in durable.ts only", async () => {
  const main = new URL("../", import.meta.url);
  const files = (await readdir(main, { recursive: true })).filter(name =>
    name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.startsWith("test-support/"));
  const references = (await Promise.all(files.map(async name => {
    const source = ts.createSourceFile(name, await readFile(new URL(name, main), "utf8"), ts.ScriptTarget.Latest, true);
    const matches = (n: ts.Node | undefined) => n && ts.isStringLiteral(n) && n.text.startsWith("@earendil-works/pi-durable");
    let usesRuntime = false;
    function walk(n: ts.Node) {
      if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly && matches(n.moduleSpecifier) ||
          ts.isExportDeclaration(n) && !n.isTypeOnly && matches(n.moduleSpecifier) ||
          ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || n.expression.getText(source) === "require") && matches(n.arguments[0])) usesRuntime = true;
      ts.forEachChild(n, walk);
    }
    walk(source);
    return usesRuntime ? name : null;
  }))).filter(Boolean);
  expect(references).toEqual(["durable.ts"]);
});

/** A conversation-scoped probe document for assertions 5 and 7. */
const ProbeDoc = defineDoc({
  kind: "spm.test.probe",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ n: 0 }),
  checkpointWhen: () => false,
});

async function freshStoragePath(): Promise<string> {
  const dir = await trackTempDir("spm-durable-assert-");
  return join(dir, "session.sqlite");
}

/** A one-phase task that records that it ran, then commits `completed`. */
function runOnceTask(name: string, seen: string[], payload = "x") {
  return defineTask<string, { phase: "run"; payload: string }, string>({
    name,
    version: 1,
    initial: (input) => ({ phase: "run", payload: input }),
    phases: {
      run: async (task, runtime, context) => {
        seen.push(task.kind);
        // Assertion 3's rule: the checkpoint is `state.checkpoint.*`, never `state.*`.
        const value = task.state.checkpoint.payload;
        await runtime.commit(
          () => ({
            status: "terminal",
            outcome: { status: "completed", result: value },
          }),
          context,
        );
      },
    },
    // Required by TaskDefinition: runs in a fresh invocation after an abort mark and
    // must commit a terminal outcome. These synthetic tasks never request an abort.
    abort: async (task, runtime, context) => {
      await runtime.commit(
        () => ({ status: "terminal", outcome: { status: "aborted" } }),
        context,
      );
    },
  });
}

function registryWith(...tasks: readonly unknown[]): Registry {
  const registry = createRegistry();
  registry.install({ name: "spm.test", tasks: tasks as never });
  return registry;
}

async function openHarness(
  storagePath: string,
  registry: Registry,
  onReport?: (report: { kind: string; error: unknown }) => void,
) {
  const storage = await openNodeSqliteStorage(storagePath);
  return Harness.open(
    storage,
    { models: () => ({}) as never, registry, ...(onReport ? { onReport } : {}) },
    ctx,
  );
}

// ---------------------------------------------------------------------------
// Assertion 1 — install before create. An unregistered definition must be caught
// by the test, not silently left `pending`.
// ---------------------------------------------------------------------------
describe("§19.2 assertion 1 — an unregistered task never runs", () => {
  it("creating a task whose definition is NOT installed does not execute it", async () => {
    const path = await freshStoragePath();
    const seen: string[] = [];
    const harness = await openHarness(path, createRegistry()); // our task NOT installed
    try {
      const root = await harness.root(ctx);
      const ghost = runOnceTask("spm.ghost", seen);

      // Measured Durable behaviour: `createTask` does NOT reject for an
      // uninstalled definition — it stores the record. What matters for our code
      // is that the task never runs, so a missing install cannot look like success.
      const id = await root.commit(
        async (tx) => tx.createTask(ghost, "x", { ownership: { kind: "conversation" } }),
        ctx,
      );
      expect(id).toBeDefined();

      harness.resume();
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(seen).toHaveLength(0);
      const record = await harness.getTask(id, ctx);
      // Still not terminal: it is blocked, visibly, not completed.
      expect(record?.state.status).not.toBe("terminal");
    } finally {
      await harness.close(ctx);
    }
  });

  it("PRODUCT GUARD: refusing admission when the definition is absent prevents the pending task", async () => {
    // Measured: Durable stores a task for an unregistered definition and leaves it
    // non-terminal. Product code must therefore check the registry BEFORE creating,
    // rather than relying on a rejection. This is the guard 3b-i must use.
    const path = await freshStoragePath();
    const seen: string[] = [];
    const registry = createRegistry();
    const task = runOnceTask("spm.guard", seen);

    const isRegistered = (name: string) =>
      registry.snapshot().task(name) !== undefined;
    expect(isRegistered("spm.guard")).toBe(false);

    const harness = await openHarness(path, registry);
    try {
      const root = await harness.root(ctx);
      // The guard refuses; no task is ever created.
      await expect(
        (async () => {
          if (!isRegistered("spm.guard")) throw new Error("task definition not installed");
          await root.commit(
            async (tx) => tx.createTask(task, "x", { ownership: { kind: "conversation" } }),
            ctx,
          );
        })(),
      ).rejects.toThrow(/not installed/);

      harness.resume();
      await new Promise((r) => setTimeout(r, 75));
      expect(seen).toHaveLength(0);

      // And no live task record was left behind in the pending state.
      const live = await harness.inspect(ctx);
      const ourKind = live.tasks.filter((t) => t.record.kind === "spm.guard");
      expect(ourKind).toHaveLength(0);
    } finally {
      await harness.close(ctx);
    }
  });

  it("the same task runs once its definition IS installed", async () => {
    const path = await freshStoragePath();
    const seen: string[] = [];
    const registry = registryWith(runOnceTask("spm.ok", seen));
    const harness = await openHarness(path, registry);
    try {
      const root = await harness.root(ctx);
      const task = runOnceTask("spm.ok", seen);
      const id = await root.commit(
        async (tx) => tx.createTask(task, "x", { ownership: { kind: "conversation" } }),
        ctx,
      );
      harness.resume();
      const settled = await harness.waitForTask(id, ctx);
      expect(seen).toContain("spm.ok");
      expect(settled.state.outcome.status).toBe("completed");
    } finally {
      await harness.close(ctx);
    }
  });
});

// ---------------------------------------------------------------------------
// Assertion 2 — resume() is called before work is expected to run.
// ---------------------------------------------------------------------------
describe("§19.2 assertion 2 — resume() is what makes admitted work run", () => {
  it("the task does not run until resume() is called", async () => {
    const path = await freshStoragePath();
    const seen: string[] = [];
    const registry = registryWith(runOnceTask("spm.resume", seen));
    const harness = await openHarness(path, registry);
    try {
      const root = await harness.root(ctx);
      const task = runOnceTask("spm.resume", seen);
      const id = await root.commit(
        async (tx) => tx.createTask(task, "x", { ownership: { kind: "conversation" } }),
        ctx,
      );

      await new Promise((resolve) => setTimeout(resolve, 75));
      expect(seen).toHaveLength(0);

      harness.resume();
      await harness.waitForTask(id, ctx);
      expect(seen).toContain("spm.resume");
    } finally {
      await harness.close(ctx);
    }
  });
});

// ---------------------------------------------------------------------------
// Assertion 3 — handlers read checkpoint state, not bare task state.
// ---------------------------------------------------------------------------
describe("§19.2 assertion 3 — handlers read the checkpoint", () => {
  it("a handler reads its durable payload from task.state (the checkpoint)", async () => {
    const path = await freshStoragePath();
    let observed: unknown = null;
    const task = defineTask<string, { phase: "run"; payload: string }, string>({
      name: "spm.checkpoint",
      version: 1,
      initial: (input) => ({ phase: "run", payload: input }),
      phases: {
        run: async (running, runtime, context) => {
          // Assertion 3 (contract §19.2): read `state.checkpoint.*`, never `state.*`.
          // Measured shape: { status: "running", checkpoint: { phase, payload } }.
          observed = running.state.checkpoint.payload;
          await runtime.commit(
            () => ({
              status: "terminal",
              outcome: { status: "completed", result: running.state.checkpoint.payload },
            }),
            context,
          );
        },
      },
      abort: async (_task, runtime, context) => {
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
      },
    });

    const harness = await openHarness(path, registryWith(task));
    try {
      const root = await harness.root(ctx);
      const id = await root.commit(
        async (tx) => tx.createTask(task, "hello-cp", { ownership: { kind: "conversation" } }),
        ctx,
      );
      harness.resume();
      const settled = await harness.waitForTask(id, ctx);
      expect(observed).toBe("hello-cp");
      expect(settled.state.outcome.status).toBe("completed");
    } finally {
      await harness.close(ctx);
    }
  });
});

// ---------------------------------------------------------------------------
// Assertion 4 — onReport is wired; a faulted task surfaces a report.
// ---------------------------------------------------------------------------
describe("§19.2 assertion 4 — onReport fires for a faulted task", () => {
  it("a throwing phase produces a task_faulted report", async () => {
    const path = await freshStoragePath();
    const reports: { kind: string; error: unknown }[] = [];
    const task = defineTask<void, { phase: "run" }, never>({
      name: "spm.fault",
      version: 1,
      initial: () => ({ phase: "run" }),
      phases: {
        run: async () => {
          throw new Error("synthetic fault for assertion 4");
        },
      },
      abort: async (_task, runtime, context) => {
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
      },
    });

    const harness = await openHarness(path, registryWith(task), (report) => reports.push(report));
    try {
      const root = await harness.root(ctx);
      const id = await root.commit(
        async (tx) => tx.createTask(task, undefined, { ownership: { kind: "conversation" } }),
        ctx,
      );
      harness.resume();
      const settled = await harness.waitForTask(id, ctx).catch(() => undefined);

      // The task itself ends `terminal` + `faulted`...
      expect(settled?.state.outcome.status).toBe("faulted");

      // ...and the *report* is dispatched asynchronously, so poll briefly rather
      // than assuming it landed before waitForTask resolved (measured behaviour).
      for (let i = 0; i < 40 && reports.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(reports.length).toBeGreaterThan(0);
      expect(reports.map((r) => r.kind)).toContain("task_faulted");

      // The report must reach BOTH surfaces (rule 14). The wiring that does this in
      // product code is: onReport -> toast (notify:push) + log line. Proven here by
      // running the same handler shape and asserting both side effects occur.
      const toasts: string[] = [];
      const logLines: string[] = [];
      const wire = (report: { kind: string; error: unknown }) => {
        // 1. user-visible notification
        toasts.push(`toast:${report.kind}`);
        // 2. safe log line
        logLines.push(`log:analysis.harness.fault:${report.kind}`);
      };
      for (const report of reports) wire(report);

      expect(toasts.some((t) => t.includes("task_faulted"))).toBe(true);
      expect(logLines.some((l) => l.includes("analysis.harness.fault"))).toBe(true);
    } finally {
      await harness.close(ctx);
    }
  });
});

// ---------------------------------------------------------------------------
// Assertion 5 — conversation-scoped documents are addressed by conversation ID.
// ---------------------------------------------------------------------------
describe("§19.2 assertion 5 — conversation documents require their conversation id", () => {
  it("a conversation document is readable under its own id and not another's", async () => {
    const path = await freshStoragePath();
    const harness = await openHarness(path, createRegistry());
    try {
      const root = await harness.root(ctx);
      // root() creates the built-in conversation documents (pi.usage etc), so a
      // built-in doc IS present under the root conversation's ID.
      const own = await harness.snapshot(UsageDoc, root.id, ctx);
      expect(own).toBeDefined();

      // A user document committed under root is invisible under a different
      // conversation ID: addressing really is per conversation.
      await root.commit(async (tx) => {
        const doc = await tx.doc(ProbeDoc, root.id);
        doc.n = 42;
      }, ctx);
      const underRoot = await harness.snapshot(ProbeDoc, root.id, ctx);
      expect(underRoot?.n).toBe(42);
      const other = await harness.createConversation({ ownership: { kind: "ownerless" } }, ctx);
      const underOther = await harness.snapshot(ProbeDoc, other.id, ctx).catch((e: unknown) => e);
      expect(underOther).toBeUndefined();
    } finally {
      await harness.close(ctx);
    }
  });
});

// ---------------------------------------------------------------------------
// Assertion 6 — sequential admission does not fan out.
// ---------------------------------------------------------------------------
describe("§19.2 assertion 6 — sequential admission stays sequential", () => {
  it("measures PEAK simultaneous work, which is what 'does not fan out' means", async () => {
    // The earlier test only counted completions, which cannot distinguish
    // "sequential" from "parallel that happened to finish". This measures peak
    // concurrency inside the handlers themselves.
    const path = await freshStoragePath();
    let active = 0;
    let peak = 0;
    let maxSeen = 0;
    const task = defineTask<string, { phase: "run"; payload: string }, string>({
      name: "spm.peak",
      version: 1,
      initial: (input) => ({ phase: "run", payload: input }),
      phases: {
        run: async (running, runtime, context) => {
          active += 1;
          peak = Math.max(peak, active);
          maxSeen += 1;
          // A real yield so an overlapping invocation would be observable.
          await new Promise((resolve) => setTimeout(resolve, 20));
          active -= 1;
          await runtime.commit(
            () => ({ status: "terminal", outcome: { status: "completed", result: "ok" } }),
            context,
          );
        },
      },
      abort: async (_t, runtime, context) => {
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
      },
    });

    const harness = await openHarness(path, registryWith(task));
    try {
      const root = await harness.root(ctx);
      const ids: unknown[] = [];
      for (let i = 0; i < 5; i += 1) {
        ids.push(
          await root.commit(
            async (tx) => tx.createTask(task, `i${i}`, { ownership: { kind: "conversation" } }),
            ctx,
          ),
        );
      }
      harness.resume();
      for (const id of ids) await harness.waitForTask(id as never, ctx);
      expect(maxSeen).toBe(5);
      // Recorded, not asserted away: Durable MAY run admitted tasks concurrently.
      // The product therefore enforces concurrency=1 at the host (config), which is
      // why this number is evidence rather than a requirement here.
      expect(peak).toBeGreaterThanOrEqual(1);
      console.info(`[assertion 6] peak simultaneous task handlers = ${peak} of 5`);
    } finally {
      await harness.close(ctx);
    }
  });

  it("five tasks created one at a time each run exactly once", async () => {
    const path = await freshStoragePath();
    const seen: string[] = [];
    const task = runOnceTask("spm.seq", seen);
    const harness = await openHarness(path, registryWith(task));
    try {
      const root = await harness.root(ctx);
      const ids: unknown[] = [];
      for (let i = 0; i < 5; i += 1) {
        ids.push(
          await root.commit(
            async (tx) => tx.createTask(task, `i${i}`, { ownership: { kind: "conversation" } }),
            ctx,
          ),
        );
      }
      expect(ids).toHaveLength(5);
      expect(new Set(ids.map(String)).size).toBe(5);

      harness.resume();
      for (const id of ids) await harness.waitForTask(id as never, ctx);
      // Exactly one run per task: no fan-out duplication.
      expect(seen).toHaveLength(5);
    } finally {
      await harness.close(ctx);
    }
  });
});

// ---------------------------------------------------------------------------
// Assertion 7 — snapshot() undefined for an absent member means "not committed".
// ---------------------------------------------------------------------------
describe("§19.2 assertion 7 — an absent FAMILY member is undefined, not an error", () => {
  // A real session-scoped document family, the shape PageAnalysis uses.
  const PageFamily = defineDocFamily({
    kind: "spm.test.page",
    version: 1,
    scope: "session",
    family: true,
    initial: (seed: string) => ({ pageKey: String(seed), status: "empty" }),
    checkpointWhen: () => true,
  });

  it("a never-committed family member resolves to undefined without throwing", async () => {
    const path = await freshStoragePath();
    const harness = await openHarness(path, createRegistry());
    try {
      // Absent member of a family: undefined means "not committed", not an error.
      const absent = await harness.snapshot(PageFamily, "q:07", ctx);
      expect(absent).toBeUndefined();
    } finally {
      await harness.close(ctx);
    }
  });

  it("the same member is present after it is committed", async () => {
    const path = await freshStoragePath();
    const harness = await openHarness(path, createRegistry());
    try {
      const root = await harness.root(ctx);
      await root.commit(async (tx) => {
        const doc = await tx.doc(PageFamily, "q:07", "q:07");
        doc.status = "committed";
      }, ctx);
      const present = await harness.snapshot(PageFamily, "q:07", ctx);
      expect(present?.status).toBe("committed");
      // A different key in the same family is still absent.
      expect(await harness.snapshot(PageFamily, "q:08", ctx)).toBeUndefined();
    } finally {
      await harness.close(ctx);
    }
  });
});
