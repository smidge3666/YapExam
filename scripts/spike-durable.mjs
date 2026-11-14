// Phase 1 SPIKE (gate 1).
//
// Proves, outside of Electron, that:
//   1. @earendil-works/pi-durable@1.5.2 loads through a *dynamic* import() from ESM.
//   2. A Harness opens over a real SQLite file.
//   3. One application Document commits.
//   4. The process dies (hard kill, no close()).
//   5. A fresh process reopens the same file and reads the Document back.
//
// Run: node scripts/spike-durable.mjs write <file>
//      node scripts/spike-durable.mjs read  <file>
// The gate runner (scripts/spike-gate.mjs) drives both halves and asserts.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";

const mode = process.argv[2];
const file = process.argv[3];

if (!mode || !file) {
  console.error("usage: spike-durable.mjs <write|read> <sqlite-file>");
  process.exit(2);
}

const context = BACKGROUND_CONTEXT;

// Dynamic import on purpose: this is the pattern Electron main must use.
const { defineDoc, createRegistry, Harness } = await import("@earendil-works/pi-durable");
const { openNodeSqliteStorage } = await import("@earendil-works/pi-durable/storage/sqlite/node");

// A minimal stand-in for the app's first real document.
const SpikeDoc = defineDoc({
  kind: "spm.spike",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ marker: "", writtenAt: 0 }),
  checkpointWhen: () => false,
});

const storage = await openNodeSqliteStorage(file);
const harness = await Harness.open(
  storage,
  { models: createModels(), registry: createRegistry() },
  context,
);

const root = await harness.root(context);

if (mode === "write") {
  const marker = `spike-${Date.now()}`;
  await root.commit(async (tx) => {
    const doc = await tx.doc(SpikeDoc, root.id);
    doc.marker = marker;
    doc.writtenAt = Date.now();
  }, context);
  const readBack = await harness.snapshot(SpikeDoc, root.id, context);
  console.log(JSON.stringify({ ok: true, mode, marker, readBack }));
  // Deliberately no harness.close(): the gate kills this process.
  process.kill(process.pid, "SIGKILL");
} else {
  const readBack = await harness.snapshot(SpikeDoc, root.id, context);
  console.log(JSON.stringify({ ok: true, mode, readBack }));
  await harness.close(context);
}
