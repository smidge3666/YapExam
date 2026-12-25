import type { AnkiSelection, CaptureAction, CaptureOutcome, CaptureStatus, CaptureSummary, ExpectedGrade } from "@shared/anki.js";
import { isUnitKey } from "@shared/gradable-unit.js";
import type { AnswerAddress } from "@shared/voice.js";
import { newId, readJson, writeJsonAtomic } from "./fs.js";
import { ankiQueueFile, assertId, type AppPaths } from "./paths.js";

export type CapturePin = AnswerAddress & {
  paper: string; content: string; revision: number | null; expectedGrade?: ExpectedGrade;
};
export type CaptureItem = CapturePin & { id: string; batch: string; outcome?: CaptureOutcome };
type File = { version: 1; items: CaptureItem[] };
const hash = (s: string) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const outcomes = ["saved", "existing", "failed", "changed"];
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid Anki capture request.");
}
function grade(g: ExpectedGrade) {
  check(g && positive(g.revision) && positive(g.committedAt) && hash(g.digest));
  return { revision: g.revision, committedAt: g.committedAt, digest: g.digest };
}
export function selection(input: AnkiSelection) {
  const { subjectId, sessionId, runId } = input;
  check(typeof subjectId === "string" && typeof sessionId === "string" && assertId(subjectId) && assertId(sessionId));
  check(typeof runId === "string" && runId.length && runId.length <= 128);
  check(!("expectedGrade" in input));
  const bulk = "rows" in input;
  check(!bulk || !("unitId" in input));
  const rows = bulk ? input.rows : [{ unitId: input.unitId, expectedGrade: undefined }];
  check(Array.isArray(rows) && rows.length && rows.length <= 1000);
  const unique = new Map<string, ExpectedGrade | undefined>();
  for (const row of rows) {
    check(row && typeof row === "object" && isUnitKey(row.unitId));
    const expected = bulk && row.expectedGrade !== undefined ? grade(row.expectedGrade) : undefined;
    check(!unique.has(row.unitId) || JSON.stringify(unique.get(row.unitId)) === JSON.stringify(expected));
    unique.set(row.unitId, expected);
  }
  return [...unique].map(([unitId, expectedGrade]) => ({ subjectId, sessionId, runId, unitId, expectedGrade }));
}

function validate(file: File) {
  check(file.version === 1 && Array.isArray(file.items) && file.items.length <= 5000);
  const seen = new Set<string>();
  for (const item of file.items) {
    check(typeof item.id === "string" && typeof item.batch === "string" && assertId(item.id) && assertId(item.batch) && !seen.has(item.id));
    seen.add(item.id);
    check(Object.keys(item).every(k => ["id","batch","subjectId","sessionId","runId","unitId","paper","content","revision","expectedGrade","outcome"].includes(k)));
    const { subjectId, sessionId, runId, unitId } = item;
    selection({ subjectId, sessionId, runId, unitId });
    if (item.expectedGrade !== undefined) grade(item.expectedGrade);
    check(hash(item.paper) && hash(item.content) && (item.revision === null || positive(item.revision)));
    check(item.outcome === undefined || outcomes.includes(item.outcome));
  }
}

const pending = (i: CaptureItem) => !i.outcome;
const failed = (i: CaptureItem) => i.outcome === "failed" || i.outcome === "changed";
const identity = (i: CapturePin) => JSON.stringify([i.subjectId,i.sessionId,i.runId,i.unitId,i.paper,i.content,i.revision,i.expectedGrade]);

// Serialize only metadata. A slow bitmap or an IndexedDB transaction never owns this lock.
export class AnkiQueue {
  private tail = Promise.resolve();
  constructor(private paths: AppPaths) {}
  private access<T>(write: boolean, fn: (file: File) => T) {
    const work = this.tail.then(async () => {
      const path = ankiQueueFile(this.paths);
      const file = await readJson<File>(path, { version: 1, items: [] });
      validate(file);
      const existed = file.items.length > 0;
      const result = fn(file);
      if (write && (file.items.length || existed)) {
        validate(file);
        await writeJsonAtomic(path, file);
      }
      return result;
    });
    this.tail = work.then(() => {}, () => {});
    return work;
  }
  enqueue(pins: CapturePin[], authorize: () => void) {
    return this.access(true, file => {
      authorize();
      const batch = newId();
      const keys = new Set(file.items.filter(pending).map(identity));
      for (const pin of pins) {
        if (!keys.has(identity(pin))) file.items.push({ ...pin, batch, id: newId() });
        keys.add(identity(pin));
      }
      return pins.length;
    });
  }
  status(action?: CaptureAction): Promise<CaptureStatus> {
    return this.access(action !== undefined, file => {
      // Keep outcomes intact until the last acknowledgement reports batch totals.
      const active = new Set(file.items.filter(pending).map(i => i.batch));
      const settledFailure = (i: CaptureItem) => failed(i) && !active.has(i.batch);
      // The worker may have finished another batch since the user clicked.
      if (action !== undefined) {
        check(Array.isArray(action.ids) && action.ids.length <= 5000);
        for (const id of action.ids) check(typeof id === "string" && assertId(id));
      }
      const selected = new Set(action?.ids);
      if (action?.kind === "dismiss") file.items = file.items.filter(i => !selected.has(i.id) || !settledFailure(i));
      else if (action?.kind === "retry") {
        const retries = new Map<string, string>();
        for (const i of file.items) if (selected.has(i.id) && settledFailure(i) && i.outcome === "failed") {
          if (!retries.has(i.batch)) retries.set(i.batch, newId());
          i.batch = retries.get(i.batch)!;
          delete i.outcome;
        }
      } else check(action === undefined);
      const next = file.items.find(pending);
      const failures = file.items.filter(settledFailure);
      return { pending: file.items.filter(pending).length, failed: failures.length, failedIds: failures.map(i => i.id),
        retryable: failures.filter(i => i.outcome === "failed").length,
        ...(next && { next: { id: next.id, subjectId: next.subjectId, sessionId: next.sessionId } }) };
    });
  }
  get(id: string) {
    return this.access(false, file => file.items.find(i => i.id === id && pending(i)));
  }
  finish(id: string, outcome: CaptureOutcome): Promise<CaptureSummary | null> {
    return this.access(true, file => {
      check(outcomes.includes(outcome));
      const item = file.items.find(i => i.id === id && pending(i));
      if (!item) return null;
      item.outcome = outcome;
      const batch = file.items.filter(i => i.batch === item.batch);
      if (batch.some(pending)) return null;
      file.items = file.items.filter(i => i.batch !== item.batch || failed(i));
      return { saved: batch.filter(i => i.outcome === "saved").length,
        existing: batch.filter(i => i.outcome === "existing").length, failed: batch.filter(failed).length };
    });
  }
  cancel(subjectId: string, sessionId?: string) {
    return this.access(true, file => {
      file.items = file.items.filter(i => i.subjectId !== subjectId || sessionId !== undefined && i.sessionId !== sessionId);
    });
  }
}
