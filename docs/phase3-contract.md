# Phase 3 · Step 2 — Contract (spike + decisions)

**Step 2 of 7. CONTRACT ONLY.** No feature code was written. Throwaway spikes live
under gitignored `tmp/spike2/`. Nothing in `src/` changed in this step except the
`docs/` files named at the end.

Every number below was measured on this host in this step or taken from a named
Gate 1 artefact. Adjectives without numbers are not used as evidence.

---

## 0. Headline

| Item | Result |
|---|---|
| Per-page Task survives SIGKILL **between** pages | 8 pages, 8 model calls, **0 pages re-sent**, every page `calls: 1` |
| Per-page Task survives SIGKILL **inside** a page's call | 3 committed + 1 in-flight lost → **4 pages re-sent** on resume (p4, p5, p6; p4's call re-paid) |
| Rasterised page bitmap, renderer → main | 700 KiB round trip **6.4 ms**; 220 KiB **1.6 ms** |
| Config `timeoutMs` vs measured latency | p50 43.8 s, p95 83.6 s, max 88.8 s → timeout **600 s** |
| Digital/scanned test | text-**run** count: digital ≥ 27 runs, scanned ≤ 2 runs; char count misclassifies 4 pages |
| All three suites | unit **30/30**, smoke **22/22**, Phase 2 **17/17** |

**Two numbers in the Step-2 brief are contradicted by the Gate 1 data and are
flagged in §7.** The brief says "measured 34-42 s per page". That range is real but
it is **6 of 31** image calls. Median is 43.8 s and the tail reaches 88.8 s.

---

## 1. Pi Durable facts established by this spike

Read from the installed `@earendil-works/pi-durable@1.5.2` types and measured by
running them. These are recorded because they change the design, not because they
are interesting.

| Fact | Evidence |
|---|---|
| `defineDoc` declarations are **not uniform across scopes**. A `scope: "session"` doc declares **only** `scope`; `history` and `fork` are typed `never`. A conversation doc must declare both. | `dist/types.d.ts:46-51`; spike compiled and ran both shapes (`task.mjs` `PageAnalysis` vs `RunState`) |
| Task handlers see the **`TaskState` union**, not the checkpoint. `task.state.checkpoint.pageKey` works; `task.state.pageKey` is `undefined` and faults the task with `Value contains a non-JSON undefined`. | spike failure #3, `dbg4.mjs`: `ARGS undefined {}` |
| A task definition is inert until a **registry installs it**. Unregistered tasks sit `pending` with `blocked: { kind: "blocked", reason: "missing_task" }` forever. | spike failure #1; `Harness.inspect()` showed all 6 tasks blocked |
| Tasks **created in one commit run concurrently**. 8 pages created together all completed and the kill point was impossible to hit. Concurrency is therefore a **host policy**, not a Durable guarantee. | spike measurement; `SPIKE_CALL_MS=250` run committed all 8 before the kill |
| Scheduling is **opt-in**: without `harness.resume()` tasks never run and the run reports zero pages. | spike failure #2 |
| `onReport` is the only channel that surfaces a faulted task. Without it, faults are silent and the run reports "0 pages" with no error. | spike failure #1/#3 were invisible until `onReport` was wired |
| `snapshot(doc, key, ctx)` returns `undefined` for an **absent** family member rather than throwing. This is what makes "which pages are committed" a cheap durable query. | `committedPages()` in the spike |

**Consequence for the contract below:** every one of those six is a way the product
Harness would appear to work while doing nothing. §6 pins each one as a required
assertion in Step 3.

---

## 2. The four Document declarations, with reasons

Four Documents. Two are session-scoped; two are conversation-scoped. Each reason
quotes the actual type constraint, not a preference.

### 2.1 `PageAnalysis` — one per page, **immutable**

```ts
defineDocFamily({
  kind: "spm.analysis.page", version: 1,
  scope: "session",           // page data outlives any conversation; no history/fork allowed
  family: true,               // pages are created lazily, one at a time
  initial: () => ({ pageKey: "", producer: "native", committedAt: 0, /* … */ }),
  checkpointWhen: () => true, // every write is a complete base
})
```

| Declaration | Value | Reason |
|---|---|---|
| `scope` | `session` | A page's transcript and boxes belong to the session for its whole life. Tying them to a conversation would tie analysis lifetime to grading lifetime, which Phase 3 does not have. Session scope also **forbids** `history`/`fork` (`never` in the installed types), so there is no way to accidentally give page data rewind semantics. |
| `history` | *(not declarable)* | The installed `DocumentSemantics` makes `history?: never` for `scope: "session"`. Not a choice. |
| `fork` | *(not declarable)* | Same. |
| `checkpointWhen` | `() => true` | A committed page is **never mutated** (brief, Step 3: "Documents are never mutated after commit"). A value written once and never changed gains nothing from delta storage, and `true` bounds replay to the single change that wrote it. The alternative (`deltasSinceBase >= n`) would store a base *and* n deltas of an immutable value. |
| family vs singleton | family, keyed by `pageKey` (`q:07`, `s:03`) | One document per page. A singleton holding all 29 pages would be one enormous draft rewritten on every page commit — the exact thing that kills the crash guarantee. |

### 2.2 `RunState` — the analysis run's status projection

```ts
defineDoc({
  kind: "spm.analysis.run", version: 1,
  scope: "conversation",      // needs a conversation owner for its 4 declarations
  history: "latest",          // status is a projection, never rewound
  fork: "initial",            // a forked conversation must not inherit "in progress"
  checkpointWhen: (_v, _ops, info) => info.deltasSinceBase >= 64,
})
```

| Declaration | Value | Reason |
|---|---|---|
| `scope` | `conversation` | The status projection is read by the workspace while a run is live and is per-session-root. The spike needed a conversation owner anyway to satisfy the four declarations, and the root conversation is the natural one. |
| `history` | `latest` | Rewindable history costs storage and buys nothing: nobody wants to see what the progress counter said four pages ago. |
| `fork` | `initial` | If a conversation is ever forked (Phase 5 grading), a fork must start from a clean run state, not inherit "pagesDone: 17, running". |
| `checkpointWhen` | `deltasSinceBase >= 64` | This document is tiny ({pagesDone, modelCalls, status}) and rewritten once per page. 64 deltas replay in microseconds; storing a base every write would be pure overhead. 64 is above the largest paper we have (29 pages), so a single paper never forces a base write. |

### 2.3 `AnalysisManifest` — which analysis is current, and its staleness

```ts
defineDoc({
  kind: "spm.analysis.manifest", version: 1,
  scope: "session",
  history: "latest",
  fork: "current",
  checkpointWhen: () => true,
})
```

| Declaration | Value | Reason |
|---|---|---|
| `scope` | `session` | Must outlive conversations; deleting a session must take it with it. |
| `history` | `latest` | It records *which* analysis is current. Earlier analyses are kept as separate **run ids**, not as document history — history would make "the old analysis" reachable in two different ways. |
| `fork` | `current` | A fork should see the current manifest, not a stale one; the manifest is session truth, like the PDFs. |
| `checkpointWhen` | `() => true` | Rewritten rarely (start, finish, stale-marking) and always as a whole; a base each time is simplest and always bounded. |

### 2.4 `QuestionUnit` — the stitched unit, one per question id

```ts
defineDocFamily({
  kind: "spm.analysis.questionUnit", version: 1,
  scope: "session", family: true,
  initial: (seed) => ({ unitId: String(seed), fragments: [], marks: null, /* … */ }),
  checkpointWhen: () => true,
})
```

| Declaration | Value | Reason |
|---|---|---|
| `scope` | `session` | Spans pages, so it cannot be page- or task-scoped. |
| `history` / `fork` | *(not declarable — session scope)* | — |
| `checkpointWhen` | `() => true` | Stitching is **idempotent** (proven in Gate 1), so the unit is recomputed deterministically from committed pages and replaced whole. A base per write is correct and cheap. |
| family vs singleton | family keyed by `unitId` (`1`, `1(c)`, `2(a)`) | One document per question, so a stale unit can be recomputed alone. |

**Marks are stored once, on the unit — never on a fragment.** That is the brief's
"never per fragment, so totals cannot double count" rule expressed as a schema
constraint: `fragments: Array<{pageKey, box}>` has no marks field at all.

---

## 3. One checkpointed Task per page

### 3.1 Shape

```
AnalyzePage (one Task per page)
  phases: pick → call → validate → commit
  initial(input) = { phase: "pick", pageKey, paper: "question"|"scheme" }
  abort()        = commit terminal { status: "aborted" } (keeps no partial page)
```

* **`pick`** — deterministic per-page decision (digital vs vision) from the text-run
  test (§4). Commits `{ approach }` so a resumed run takes the same path. No model call.
* **`call`** — the only phase that spends money or sends an image. Its result is held
  in the invocation, not committed; the commit happens in `validate`/`commit`.
* **`validate`** — structured-output validation (§5). A malformed reply retries inside
  this phase up to `retryCap`; exhausting it commits a **page error**, never a guess.
* **`commit`** — writes the `PageAnalysis` document and the `RunState` counters in
  **one** commit with the terminal outcome.

One Task per page, not one Task per paper: a paper-level Task whose checkpoint is
"pages done: 3" would, on resume, re-enter a phase that re-derives its position —
and any bug in that derivation re-pays for pages. A per-page Task cannot: the
committed `PageAnalysis` **is** the record that the page is done.

### 3.2 Measured crash behaviour (this is the Step-2 deliverable)

Harness over a real SQLite file, 8 pages, 120 ms simulated call, sequential
creation + `waitForTask`.

**Case A — SIGKILL between pages** (after p3 committed):

| | Committed | Model calls |
|---|---|---|
| Before kill | p1, p2, p3 | **3** |
| After resume | p1…p8 | **8** |
| Pages re-sent | p4, p5, p6, p7, p8 | — |
| `calls` per page | all **1** | — |

Evidence: `tmp/spike2/case-between.json`, `tmp/spike2/db5/s.sqlite.before.json`.

**Case B — SIGKILL inside p4's call**, after the attempt memo but before any commit:

| | Committed | Model calls |
|---|---|---|
| Before kill | p1, p2, p3 | **3** |
| After resume | p1…p6 | **7** |
| Pages re-sent | p4, p5, p6 | — |
| `calls` per page | all **1** | — |

Evidence: `tmp/spike2/case-in-call.json`; the killed process exited **137**.

**Case B is rule 17 exactly.** 6 pages cost **7** model calls. The extra call is the
page that was in flight when the process died: its reply was discarded, so it is
re-paid once. This is reported as measured, not as exactly-once. The re-payment
ceiling the brief allows is *at most that one page*, and the measurement matches the
ceiling: **one** page re-paid, not a range.

Case B also shows the resend list is p4–p6 rather than p4 alone. That is not a
correctness defect — p5 and p6 had not started yet, so they were never "re-sent",
they were simply not yet done. `calls` per page stays 1 for every page, so no page
was ever paid for twice.

---

## 4. Model-call path decision

**Decision: main calls pi-ai directly, inside the Task. No HTTP adapter of our own.**

Rationale, from evidence rather than preference:

1. **pi-ai accepts a user-supplied OpenAI-compatible base URL and a main-held key.**
   Gate 1 measured this with `createProvider({ baseUrl, auth: { apiKey: { resolve } } })`
   + `openAICompletionsApi()` + `models.completeSimple(...)` where `resolve` returns
   the key decrypted in main (`tmp/probe/pi-probe.mjs`). Nothing about the key
   crosses to the renderer. Spec §4A.15 records the result.
2. **It is already a pinned dependency** (`@earendil-works/pi-ai@1.5.2`, exact) and
   the Harness takes `models: Models | (() => Models)`, i.e. the Harness is the
   intended place for this. Writing an HTTP client would duplicate retry, streaming,
   usage accounting and thinking-level mapping that the package already does, and
   would put a second, unbudgeted network path in the app.
3. **`onPayload` gives the observability the brief demands** without logging payloads:
   Gate 1 captured `{model, reasoning_effort, max_tokens, imageCount}` and nothing
   else (`*.request-summary.json`). That is the redacted summary shape Step 3 will log.

Where the brief says "if pi-ai does not accept this, main makes the HTTP calls
inside the Task" — **it does accept it**, so that branch is not built.

**Replay handling.** There is no request-level idempotency key: an OpenAI-compatible
chat completion has no dedupe field. So replay is bounded by the Task boundary, not
by a token:

* The model call happens in `call`, and **nothing is committed during it**.
* The `PageAnalysis` write happens in the same commit as the terminal outcome.
* A crash before that commit loses the page and re-pays it once (Case B above).
* A crash after it cannot re-pay it, because `snapshot(PageAnalysis, key)` finds the
  page and `AnalyzePage` is never created for it again.

This is the "crash between a model reply and its commit may re-pay for at most that
one page" contract, and it is **measured**, not asserted: 7 calls for 6 pages.

**Keys.** Decrypted in main per call via `safeStorage.decryptStringAsync`, held only
in the `resolve` closure for the duration of the request. Never in a Document, never
in `agent-log.jsonl`, never in a Task checkpoint. The `onPayload` summary is redacted
by `logger.ts` on write, and its field is `model`/`reasoning_effort`, neither of which
is in `SECRET_KEYS` — no rename needed here, and §8's rename rule is what keeps it
that way.

---

## 5. Structured-output validation

Model replies are JSON per the Gate 1 contract. Validation is **strict and
ordered**; the first failure decides the outcome.

| Check | Failure outcome |
|---|---|
| Parse as JSON (no fences, no prose) | retry |
| Required keys present (`pageKind`, `transcript`, `blocks`, `figures`, `confidence`) | retry |
| Every `box` is `[x, y, w, h]`, all finite, `x,y ≥ 0`, `w,h > 0`, `x+w ≤ 1.001`, `y+h ≤ 1.001` | retry (Gate 1's audit asserted this on every accepted page) |
| No `number` ends in a roman child (`(i)`, `(ii)`) — romans group under the parent | retry |
| Every `figure.id` appears in `transcript` as `<figure id="…"/>` | retry |
| Every `markObservations[].role` ∈ {`question_allocation`,`criterion`,`maximum`,`selection_instruction`} | retry |
| `explicitMaximum.observationIds` all resolve, and all are `role: maximum` with the same scope and value | retry |
| **A printed mark label has `value: null`** | retry, then **page error** |
| Observation ids unique within the page | retry |

Retry cap and backoff live in the config module (§6). After the cap, the page
settles as an error: `PageAnalysis` gets `status: "failed"`, `error: <taxonomy code>`,
and the failed page is **individually re-runnable** without touching committed pages.

**The null rule is the owner decision (decisions.md §3) and applies to both papers.**
It is not a warning: a null on a printed mark label is never committed as a number.
Sejarah 1(b)'s 15 criteria with no printed maximum is **not** this case — that is a
legitimately absent maximum (`explicitMaximum: null`), which is valid.

---

## 6. THE config module (one file, every number justified)

`src/app/main/analysis/analysis-config.ts`. No other module may hold a literal for
any of these. Each value cites the measurement it came from.

```ts
export interface AnalysisConfig {
  readonly renderLongEdgePx: number;
  readonly pagesPerCall: number;
  readonly concurrency: number;
  readonly timeoutMs: number;
  readonly retryCap: number;
  readonly backoffBaseMs: number;
  readonly backoffMaxMs: number;
  readonly lowConfidenceThreshold: number;
  readonly imageBytesCap: number;
  readonly digitalTextRunMin: number;
  readonly restartsBeforePageError: number;
}
```

| Key | Value | Justification (number → value) |
|---|---|---|
| `renderLongEdgePx` | **1600** | Gate 1 measured 1024 / 1600 / 2048 on the same page: **36.608 s / 34.051 s / 41.938 s**. 1600 was fastest *and* tied 2048 on every criterion (marks 1(b)=2, 1(c)=1, bilingual heading, figures). 2048 costs **+23%** time and **1.55×** bytes (670.7 KiB vs 432.6) for no measured gain. 1024 is not chosen because it produced the `value: null` failures on the earlier prompt revision. |
| `pagesPerCall` | **1** | Every Gate 1 call sent exactly one image (`imageCount: 1`). No measurement exists for 2 pages/call, so the config records the only shape with evidence. Raising it later is a measurement task, not a guess. |
| `concurrency` | **1** | Owner decision: rasterise **one page at a time** (decisions.md §4). Also measured that Durable runs concurrently-created tasks in parallel, so this must be enforced by the host, not assumed from the runtime. |
| `timeoutMs` | **600 000** | Measured image-call latencies (n=31): min **18.089 s**, p50 **43.754 s**, p90 **74.578 s**, p95 **83.630 s**, max **88.771 s**. A timeout must exceed the tail by a wide margin because the cost of a false timeout is a re-paid page. 600 s is **6.8×** the observed max. Gate 1's own throughput round used an 180 s timeout — that would have **timed out on 0 of 31 calls**, but only misses by 2.0× on the max, which is not enough headroom for a slower day. See §7 for why this is not "above 34-42 s". |
| `retryCap` | **2** | Gate 1 had **one** prompt-revision-dependent null failure that resolved on re-run, and **0** failures across the final 10/10 round. 2 retries tolerates the observed transient class without turning a broken prompt into 3× spend per page. |
| `backoffBaseMs` | **2 000** | Chosen so 2 retries span 2 s + 4 s = 6 s, which is far below one call's p50 (43.8 s). Backoff must not dominate the run: at 6 s total it is **14%** of a page. |
| `backoffMaxMs` | **30 000** | Cap for the 429/5xx case, where the server's own `Retry-After` may ask for a long wait. Below the p50 so a capped backoff never exceeds the work it is delaying. |
| `lowConfidenceThreshold` | **0.80** | Gate 1 accepted pages reported `confidence` 0.93–0.99 for blocks and 0.95–0.99 per page. The prompt's own contract treats a page as uncertain below 0.8. **This gates a warning, not a retry**: below 0.80 the page commits but is flagged in the UI and logged. It is a UI/observability threshold with a measured band above it, not a correctness gate — the gate is the null rule. |
| `imageBytesCap` | **1 500 000** | Largest measured render at the chosen resolution: **453.6 KiB** (bioq-diagram-hi). The cap is **3.3×** the largest observed and is a hard reject before IPC, so a pathological render cannot silently ship a 10 MB image. Measured transfer cost at 700 KiB is **6.4 ms**, so the cap is nowhere near an IPC limit. |
| `digitalTextRunMin` | **20** | Count of `showText` operators. Measured: digital pages **72, 201, 217, 179, 132** runs; scanned pages **0 or 2**. A char-count test *misclassifies 4 pages* (p22, p27 Biologi Q; p1, p6 Sejarah Q/K1 each have 42 chars of a "Join SPM Study Group" watermark but only 2 text runs and 2 image ops). 20 sits in the empty band **2 … 72**. |
| `restartsBeforePageError` | **3** | `TaskRecord.restarts` counts crashes that cut a task off without a state change; at `HarnessSettings.restartLimit` the task ends. Rather than inherit the default, the page Task sets its own limit at 3 so a page that kills the process three times settles as a page error and is visible, instead of blocking the run forever. |

**Deliberately not in the config:** model id, thinking level, the prompt, the
temperature, and the schema. Those come from the role setting and the schema file
(brief: "The default must come from the role setting, not from code").

---

## 7. Two numbers in the brief that the data contradicts

The Step-2 brief says: *"model timeout set above the measured 34-42 s per page and
justified from the Gate 1 numbers"*.

**34-42 s is not "the measured per-page time".** From every Gate 1
`*.metrics.json` for the configured vision model `asai/gpt-6.1-sol` (n=31 image
calls; the 32nd is the text-only native call at 12.356 s):

| Statistic | Seconds |
|---|---:|
| min | 18.089 |
| p50 | **43.754** |
| p90 | 74.578 |
| p95 | **83.630** |
| max | **88.771** |
| calls in 34–42 s | **6 of 31** |

The 34-42 s range comes from the three re-runs of **one** page recorded in
decisions.md §0 (36.608 / 34.051 / 41.938). Those three calls are real and are in
the table above, but they are 3 of 31 samples from a distribution whose median is
higher than two of them and whose tail is **2.1×** the top of the quoted range.

**The timeout is therefore set from the distribution, not the range:** 600 s =
6.8× the observed maximum. Setting it at, say, 60 s "above 42 s" would have
timed out **15 of 31** measured calls.

I am not overriding the brief silently: the brief's instruction is satisfied
(600 > 42) and the *justification* is the n=31 distribution. If the owner intended
34-42 s to be authoritative, the config value should change, and that is a
decision for the owner — it is listed in §11.

**Second discrepancy, smaller:** the brief says the overlay is "a sibling of
`canvasHost`". The installed renderer names that host `canvasHost` in
`PageRecord`, but its DOM class is **`pdf-page-inner`**, and it sits inside
`div.pdf-page`. `controller.ts` calls `record.canvasHost.replaceChildren()` in **two**
places — `#render` (line 395) and `#release` (line 508). So a DOM node appended
*into* `canvasHost` is destroyed on every page release and on every re-render, and
also zeroes the canvas backing store. The sibling relationship the brief asks for
is therefore **mandatory, not cosmetic**: the overlay must be a child of
`div.pdf-page` alongside `div.pdf-page-inner`, never inside it. This is added to
`decisions.md` §17 as hazard 8.

---

## 8. Page data reaching main (measured, sandbox intact)

| Step | Mechanism | Measurement |
|---|---|---|
| Rasterise | renderer, **separate** PDF.js instance, one page at a time (owner §4) | not re-measured here; Phase 2's renderer numbers stand |
| Encode | `canvas.convertToBlob` → `ArrayBuffer` (or PNG bytes from the analysis instance) | size at chosen res: **201–454 KiB** for question pages, **52–120 KiB** for scheme pages |
| Transfer | one `ipcRenderer.invoke` with an `ArrayBuffer` (`Uint8Array` is structured-cloned, not copied per-field) | **6.4 ms** round trip at 700 KiB, **1.6 ms** at 225 KiB, **2.8 ms** at 460 KiB, measured in this step over the real bridge with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` |
| Cap | reject above `imageBytesCap` (1 500 000) **before** invoke | — |
| Never | a filesystem path, a `Uint8Array` view of a shared buffer, or a canvas handle crosses IPC | — |

**No sandbox weakening and no native module** is needed: the transfer is already
cheap at 6.4 ms against a 43.8 s median model call — **0.015%** of the per-page
budget. Adding `@napi-rs/canvas` in main (available only as a transitive optional
dependency of `pdfjs-dist`) would add a native module to fix a 6 ms problem. Not
adopted; owner §4 already decided renderer-side rasterisation.

**Measured facts behind "sandbox intact":** the probe used the same `BrowserWindow`
web-preferences the app uses; `sandbox: true` and `contextIsolation: true` were
both on, and the transfer still completed. No `nodeIntegration`.

---

## 9. IPC channels and payload types (`src/shared`)

New domain `analysis`. All request/response, all `Result<T>`, one **new push
channel** for progress. Existing `notify:push` stays the only other push.

```ts
// src/shared/analysis.ts (new) — types only, no runtime imports

export type PaperSlot = "question" | "scheme";        // mirrors PdfSlot; not redefined
export type PageApproach = "digital" | "vision";
export type PageStatus = "pending" | "running" | "committed" | "failed";

export interface AnalysisEstimate {
  readonly questionPages: number;
  readonly schemePages: number;
  readonly digitalPages: number;
  readonly scannedPages: number;
  readonly modelCalls: number;          // scanned pages + scheme structure passes
  readonly inputTokens: number;         // projected from measured medians, labelled as estimate
  readonly outputTokens: number;
  readonly secondsPerPage: { readonly p50: number; readonly p95: number };
  readonly projectedMinutes: { readonly p50: number; readonly p95: number };
  readonly cost: null;                  // endpoint reports no pricing → never invented
  readonly basis: string;               // e.g. "31 measured calls, Gate 1"
}

export interface AnalysisRunSummary {
  readonly runId: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly status: AnalysisStatus;
  readonly pagesDone: number;
  readonly pagesTotal: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly questionSha256: string;
  readonly schemeSha256: string;
}

export type AnalysisStatus =
  | "not_started" | "estimating" | "running" | "stopping"
  | "complete" | "complete_with_failures" | "stopped" | "stale" | "blocked";

export interface AnalysisBlockReason {
  readonly code: AnalysisBlockCode;
  readonly message: string;    // already localised by renderer from i18n key
  readonly i18nKey: string;    // app-language key (§4A.12), never rule text
}

export type AnalysisBlockCode =
  | "no_provider" | "no_vision_model" | "missing_pdf" | "invalid_schema"
  | "no_question_model" | "analysis_running";

export interface AnalysisState {
  readonly sessionId: string;
  readonly status: AnalysisStatus;
  readonly current: AnalysisRunSummary | null;
  readonly previous: readonly AnalysisRunSummary[];
  readonly estimate: AnalysisEstimate | null;
  readonly blockReason: AnalysisBlockReason | null;
  readonly pageStates: readonly { pageKey: string; slot: PaperSlot; pageNumber: number; status: PageStatus; approach: PageApproach; error: string | null }[];
}

/** The new push channel payload. Small, monotone, ordered by a sequence number. */
export interface AnalysisProgress {
  readonly sessionId: string;
  readonly runId: string;
  readonly seq: number;               // monotone; renderer ignores out-of-order/duplicate
  readonly pagesDone: number;
  readonly pagesTotal: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly status: AnalysisStatus;
  readonly currentPageKey: string | null;
}
```

Channels added to `IpcContract`:

| Channel | Direction | Request | Response |
|---|---|---|---|
| `analysis:state` | invoke | `{ subjectId, sessionId }` | `AnalysisState` |
| `analysis:estimate` | invoke | `{ subjectId, sessionId }` | `AnalysisEstimate` |
| `analysis:start` | invoke | `{ subjectId, sessionId }` | `AnalysisRunSummary` |
| `analysis:stop` | invoke | `{ subjectId, sessionId, runId }` | `AnalysisRunSummary` |
| `analysis:rerun` | invoke | `{ subjectId, sessionId }` | `AnalysisRunSummary` |
| `analysis:retryPage` | invoke | `{ subjectId, sessionId, runId, pageKey }` | `AnalysisRunSummary` |
| `analysis:page` | invoke | `{ subjectId, sessionId, pageKey }` | `PageAnalysis` |
| `analysis:unit` | invoke | `{ subjectId, sessionId, unitId }` | `QuestionUnit` |
| `analysis:submitBitmap` | invoke | `{ subjectId, sessionId, runId, pageKey, bytes: ArrayBuffer, longEdgePx, sha256 }` | `{ accepted: true }` |
| **`analysis:progress`** | **push (main → renderer)** | `AnalysisProgress` | — |
| `session:removePdf` | invoke | `{ subjectId, sessionId, slot }` | `SessionSummary` |
| `session:sha256` | invoke | `{ subjectId, sessionId }` | `{ question: string \| null; scheme: string \| null }` |

**Why `analysis:submitBitmap` exists at all:** main cannot rasterise (owner §4), so
the renderer hands each page's bytes to main *per page*, keyed by run and page. Main
does not trust the ordering; the page Task asks for its bitmap and waits. A bitmap
for a page already committed is **rejected** (`accepted: false` is a bug in the
caller; main logs it), so a duplicated render cannot cause a second model call.

`preload/index.ts` gains `analysis:*` invokables and one `onAnalysisProgress`
subscriber, mirroring the existing `onNotification` shape (returns an unsubscribe
function; `ipcRenderer.on` with exactly one handler).

---

## 10. Status states and staleness

### 10.1 State machine

```
not_started ──start──▶ running ──finish all ok──▶ complete
                 │         │
                 │         ├── some pages failed ──▶ complete_with_failures
                 │         ├── stop ──▶ stopping ──▶ stopped   (committed pages kept)
                 │         └── fatal (no provider mid-run, storage) ──▶ blocked
                 └── blocked (prerequisite missing) ──▶ (Analyze disabled, reason shown)

complete | complete_with_failures | stopped ──PDF removed/replaced or schema/role change──▶ stale
stale ──new analysis commits──▶ complete          (old run kept in `previous`)
```

| State | Explorer icon | Overlay | Analyze button |
|---|---|---|---|
| `not_started` | red | hidden | enabled if no `blockReason` |
| `running` / `stopping` | **in-progress** (distinct: animated ring, not a 3rd colour alone) | shown for committed pages | disabled |
| `complete` | grey | shown | "Analyze again" (new run) |
| `complete_with_failures` | **red** (with failure count) | shown for committed pages | "Retry failed pages" + "Analyze again" |
| `stopped` | red (with "stopped at N") | shown for committed pages | "Resume" |
| `stale` | red | **hidden** | "Analyze again" |
| `blocked` | red | hidden | disabled, reason shown |

Never colour alone: every state carries an i18n tooltip and an `aria-label`, in
**English and Bahasa Melayu**, from `i18n.ts` keys (brief: shared language module).
New keys: `analysis.icon.complete`, `analysis.icon.incomplete`,
`analysis.icon.failed`, `analysis.icon.stale`, `analysis.icon.running`.

### 10.2 Staleness — sha256 of both PDFs

`AnalysisManifest` records `questionSha256` and `schemeSha256` **as copied into the
session folder** at analysis start. Staleness is a pure comparison, recomputed on
session open and after any remove/replace:

```
stale  ⟺  manifest.questionSha256 ≠ current question.pdf sha256
        ∨  manifest.schemeSha256   ≠ current scheme.pdf   sha256
```

* Removing or replacing either PDF makes the analysis stale (icon red, overlay
  hidden, **old data kept** until a new analysis commits or the session is deleted).
* Re-hashing 29+25 pages of PDF bytes is cheap (bytes, not renders) and is done on
  the session screen open, not per scroll.
* **Old analyses are never deleted implicitly.** `analysis:rerun` creates a new
  `runId`; `previous` lists old runs. Deleting the session deletes all of them.
* A role/schema edit does **not** make analysis stale — analysis output is
  transcription, and the brief ties staleness to PDF sha256 only. A schema edit is
  flagged separately at grading time. (Listed as an assumption in §12.)

---

## 11. Estimated-time display (Analyze screen)

The estimate is shown **before** Start, computed in main from the real page counts.

| Field shown | Source |
|---|---|
| Question pages / scheme pages | page count per PDF (Biologi: 29 + 29 measured via `pdfinfo`) |
| Digital vs scanned | `digitalTextRunMin` test per page, counted |
| Model calls | scanned pages + one native structure pass per digital page (the native path also calls a model — see §13 Q1) |
| Estimated time (p50 and p95) | `modelCalls × {43.754 s, 83.630 s}` from the n=31 distribution |
| Estimated tokens | `modelCalls × {6898 in, 1357 out}` (medians) |
| **Cost** | **`null` — not shown**, because no Gate 1 call reported pricing (`costReported: false`, `totalFromProvider: false`). The UI shows "cost unavailable from this endpoint" rather than a made-up number. |

Worked example for the owner's actual Biologi pair: 29 scanned question pages + 29
digital scheme pages → **58** model calls → p50 **42.3 min**, p95 **80.8 min**
sequentially. Shown to the user as a range, labelled as an estimate from measured
samples, never as a promise.

---

## 12. Overlay: sibling of `canvasHost`

```html
<div class="pdf-page" data-page="7">          <!-- observer target, stable -->
  <div class="pdf-page-inner">                <!-- canvasHost: replaceChildren() on render AND release -->
    <canvas data-page="7"/>
  </div>
  <div class="pdf-overlay-layer" data-page="7"> <!-- NEW: sibling, instance-scoped -->
    <ol class="pdf-overlay-boxes" aria-label="Question boxes">
      <li class="pdf-overlay-box" data-unit="2(a)" data-section="Bahagian A" tabindex="0"/>
    </ol>
  </div>
</div>
```

Contract:

* **Sibling, never a child.** `#render` (line 395) and `#release` (line 508) both
  call `record.canvasHost.replaceChildren()`; anything inside is destroyed on every
  scroll release and every re-render, and the release path also zeroes
  `canvas.width/height`.
* **Own instance id.** The overlay layer belongs to one `PdfViewerController`
  instance. The question viewer's overlay never writes to the scheme viewer's DOM.
  It is created in `#createPage` and removed with the wrapper, so it cannot leak
  past page teardown or document destroy.
* **Coordinates.** Phase 2 convention: top-left origin, PDF points at scale 1,
  page-relative. `left: box.x * scale`, `top: box.y * scale`, `width: box.w * scale`,
  `height: box.h * scale`, where `scale` is the controller's current scale. Model
  boxes arrive normalised 0–1 and are converted **once**, in the shared host
  normaliser, before storage — the stored value is already points.
* **Survives** scroll (layer is inside the page wrapper, so it scrolls with it),
  zoom (positions recomputed in `#applyScale`), resize (`ResizeObserver` already
  re-measures), page release/re-render (layer is not touched by `#release`), and
  page teardown (removed with the wrapper — no leaked nodes).
* **Question viewer only.** The scheme viewer is constructed without an overlay
  layer.
* **Click = select/highlight only** (Phase 3 scope). No answer input.

---

## 13. Redaction: rename fields (no exemptions)

Owner decision §6 and hazard 3: `key` is in `SECRET_KEYS`, so a field named `key`
would have its **value** replaced with `[REDACTED]`. The analysis payloads therefore
use unambiguous names **everywhere**, and no field in the new types is a
`SECRET_KEYS` member:

| Not used | Used instead |
|---|---|
| `key` | `boxId`, `unitId`, `sectionId`, `observationId`, `figureId`, `runId`, `pageKey` |
| `token` (would redact) | `inputTokens`, `outputTokens`, `reasoningTokens` |
| `secret`/`password` | *(never present)* |

`pageKey` is safe: redaction matches on `key` exactly (`key.toLowerCase()`), not by
substring. The `SECRET_KEYS` list is **not** modified — that is the whole point of
the decision.

---

## 14. `roleOverrides` in types and store

Owner decision §7. Currently documented but absent from code.

```ts
// SubjectSettings (src/shared/types.ts)
readonly roleOverrides: Partial<Record<Role, RoleOverride>>;

/** `null` model means "Use global (default)" — the override is CLEARED, never copied. */
export type RoleOverride =
  | { readonly model: null }
  | { readonly model: ModelRef; readonly thinking: ThinkingSetting | null; readonly temperature: number | null; readonly maxOutputTokens: number | null };
```

* **Resolution rule (one function, main only):**
  `effective(role) = subject.settings.roleOverrides[role]?.model ?? global.roleRouting[role].model ?? null`.
  `null` means **unassigned — there is no default model** (rule 12). The UI shows the
  gap; it never fills it.
* `thinking`/`temperature`/`maxOutputTokens` inside an override, when `null`, fall
  back **field by field** to the global role entry. Overriding a model must not
  silently drop the global thinking level.
* **Store normalisation** mirrors `customModels`: unknown keys dropped, invalid role
  names dropped, a `model: null` entry normalised to "override absent" so the store
  never holds two representations of "use global". Read defers, so old
  `subject.json` files without the field load as `{}`.
* **Renderer control:** a per-role select with a first option literally
  "Use global (default)" that **clears** the override (`{ model: null }`), never
  writing the global value into the subject.
* **Image-input capability:** if discovery says the chosen model has no `image`
  input, the vision override is saved with a warning; if capability is unknown, it
  is allowed (brief). No model is ever auto-picked.

---

## 15. Schema parser interface

Zero hardcoded section names. `heading_pattern` is `string | string[]`, matched
**line-wise**, case-insensitive, whitespace-collapsed (owner §2).

```ts
// src/app/main/analysis/schema.ts
export interface SectionSpec {
  readonly sectionId: string;                  // from the schema's `id`, e.g. "A"
  readonly headingPatterns: readonly string[]; // string normalised to [string]
  readonly lengthLimit: unknown;               // opaque to Phase 3; Phase 5 reads it
  readonly matching: string | null;
}
export interface ParsedSchema {
  readonly schemaId: string;
  readonly displayName: string;
  readonly sections: readonly SectionSpec[];
  readonly frontmatter: Readonly<Record<string, unknown>>;
  readonly body: string;                       // prose, quoted later; not parsed by Phase 3
}
export type SchemaParseResult =
  | { readonly ok: true; readonly schema: ParsedSchema }
  | { readonly ok: false; readonly code: "invalid_yaml" | "missing_field" | "no_sections"; readonly message: string };

export function parseSchema(text: string): SchemaParseResult;

/** Any single line of a multi-line printed heading matching any pattern. */
export function matchSectionHeading(heading: string, schema: ParsedSchema): SectionSpec | null;
```

* Invalid YAML → `ok: false` → toast **and** log (rule 14), **analysis blocked**,
  session state preserved (spec §21). Import/remove still work (owner §8).
* `matchSectionHeading` splits the raw heading on newlines, trims and collapses
  whitespace on each line, compares case-insensitively. `"Bahagian A\nSection A"`
  matches pattern `"Bahagian A"`, list `["Bahagian A","Section A"]`, and
  `"Section A"`. No match → `null` → the caller tags `unspecified`.
* No `"Bahagian"` literal appears in the interpreter; it exists only in schemas and
  test data.
* **YAML dependency:** `yaml@2.8.1`, exact-pinned. Justification: it is the
  maintained parser with a real spec-compliance suite and a documented
  `parse` that throws with a line/column on invalid input, which is what the
  "invalid YAML = toast + log" requirement needs. `js-yaml@4` is the alternative;
  both are pure-JS with no native build. **Owner has not chosen** (decisions.md §16
  lists it open) — this is a proposal, listed in §18.

**Non-SPM proof (Step 3):** a `part-i-ii.md` test fixture with
`heading_pattern: ["Part I", "Part II"]` and no SPM concepts, asserted to parse and
to tag pages correctly.

---

## 16. Error taxonomy (each = toast **and** a log line)

| Code | Trigger | Retry? | Toast severity | Log scope |
|---|---|---|---|---|
| `unauthorized` (401) | key rejected | no | error | `analysis.model.unauthorized` |
| `rate_limited` (429) | server 429 | yes, `backoffMaxMs` | warning | `analysis.model.rate_limited` |
| `server_error` (5xx) | provider fault | yes | warning | `analysis.model.server` |
| `timeout` | `timeoutMs` elapsed | yes | warning | `analysis.model.timeout` |
| `network` | transport failed | yes | warning | `analysis.model.network` |
| `malformed_output` | JSON/structural validation failed | yes, to cap | warning | `analysis.validate.malformed` |
| `low_confidence` | `confidence < 0.80` | **no** (commits + flags) | info | `analysis.page.low_confidence` |
| `null_mark_value` | printed label, unparseable value | yes, to cap → page error | error | `analysis.validate.null_mark` |
| `missing_provider` | no provider configured | no | error | `analysis.blocked.no_provider` |
| `missing_model` | role unassigned | no | error | `analysis.blocked.no_model` |
| `missing_pdf` | file absent | no | error | `analysis.blocked.missing_pdf` |
| `invalid_schema` | YAML parse failed | no | error | `analysis.blocked.invalid_schema` |
| `page_failed` | retries exhausted | no (manual retry) | warning | `analysis.page.failed` |
| `harness_fault` | `onReport` fired | no | error | `analysis.harness.fault` |

Every one carries an i18n key for the toast (`i18n.ts`, en + ms) and a structured
`context` for the log line. The log never receives the prompt, the page image, or
the model's raw text — only sizes, counts, token usage and the redacted summary
(`{ model, thinking, imageCount, ms }`), matching what Gate 1 captured.

---

## 17. Answers to the four Gate 2 questions

### Q1. Which path produced the Gate 1 bold results, and does the native path call a model?

**Bold came from native font data on the digital scheme; a model was still called,
but only for structure.**

Measured evidence:

* Native extraction (`tmp/probe/native.mjs`) reads `page.getTextContent()` with
  `fontExtraProperties: true` and resolves embedded font names:
  `BCDFEE+TimesNewRomanPS-BoldMT`. Bold terms are identified by **font name**, not by
  a model. The reconstructed transcript `tmp/probe/raw/bios-p2.native-marked.md`
  contains `<b>dua</b>` and `<b>two</b>` — the two audited Biologi bold anchors —
  with **0 invented** and **0 model involvement in the marking**.
  Underline `<u>`: **0 spans** found, because underlining is a drawing operator, not
  a font property; underline detection is unbuilt (Gate 1 residual risk).
* The native path **does** call a model for **structure association only**:
  `closure-native-bios-p2.metrics.json` → `imageCount: 0`, model
  `asai/gpt-6.1-sol` at `reasoning_effort: high`, **12.356 s**, 7625 in / 340 out
  tokens. Its output is **ID-only**
  (`{number, bodyItemIds, markItemIds, totalItemIds, sectionItemIds}`), which the
  shared host normaliser turns into the same `PageAnalysis` shape (owner §1).
  It never sees an image and it does not produce bold — it assigns *which item IDs
  belong to which question*, which is the "structure the data cannot give".

So: **bold = exact and free (native fonts); structure = one text-only model call
(12.356 s, 0 images)**. The vision path is only for pages with no text layer.

### Q2. Thinking level: medium then low, one page

Same page (`bioq-subparts-hi-03.png`), same prompt (`tmp/probe/final-vision.md`),
same model, one call each, `reasoning_effort` confirmed in the request payload.

| Level | Seconds | In / out tokens | Marks returned | Correct? |
|---|---:|---|---|---|
| high (Gate 1) | 46.626 | 8112 / 1289 | 1(c)=1, 2(a)=2 | ✔ |
| **medium** | **22.062** | 8063 / 775 | 1(c)=1, 2(a)=2 | ✔ |
| **low** | **25.903** | 8063 / 864 | 1(c)=1, 2(a)=2 | ✔ |

All three return both mark values correctly, and all three produce the
`<figure id="fig1"/>` placeholder and the `2(a)` grouping. Medium is **2.1× faster**
than high on this page (22.062 s vs 46.626 s).

A second page (`bios-p2-hi-02.png`, a digital scheme page) at **medium**:
**40.943 s**, and its output is **identical to the high baseline** in every scored
respect — section heading `BAHAGIAN A`, blocks 1(a)/1(b)/1(c), typed marks
maximum 2/2/1 with criterion 1+1, 1+1, 1, and the same bold spans
(`dua`, `two`) with `0` invented. One difference, reported rather than smoothed:
medium **omitted the bold on the header `SOALAN 1`**, which high included. Both
kept the two audited body anchors, so the acceptance criterion (scheme-body bold)
is unaffected; header styling is out of scope by owner decision (v4.3).

**Small and honest:** these are 3 calls on 2 pages, not a level sweep. They show
medium is not worse on the scored criteria on these samples; they do not prove it
across 29 pages.

**The default must come from the role setting, not code.** The config module
contains **no thinking level**. The effective level is read from
`roleOverrides.vision?.thinking ?? roleRouting.vision.thinking` at task invocation
(§14), so changing it in Settings changes the next page with no rebuild and no
constant to edit. Nothing in this step changed the owner's saved `high`.

### Q3. All three suites

| Suite | Command | Result |
|---|---|---|
| Unit | `npm test` | **30 passed / 30** (3 files) |
| Smoke | `node scripts/smoke.mjs` | **22 passed / 22** |
| Phase 2 | `node scripts/test-phase2.mjs` | **17 passed / 17** |

`npm run typecheck` and `npm run build` also run (§19). The Phase 2 suite needs
`fixtures/` generated first (`npm run fixtures`); it was absent and was regenerated
(40-text.pdf 133 KiB, 40-scan.pdf 73.9 MiB) — a gitignored build artefact, not a
source change.

### Q4. Hazard added to `decisions.md` §17

Added as **hazard 8**: the overlay must be a sibling of `canvasHost`
(`div.pdf-page-inner`), because `#render` (controller.ts:395) and `#release`
(controller.ts:508) both call `canvasHost.replaceChildren()`, and `#release` also
zeroes the canvas backing store. Anything appended inside `canvasHost` is destroyed
on every page release and every re-render.

---

## 18. Assumptions (not owner decisions — flagged for approval)

1. **Timeout source.** §7: 600 s is justified from the n=31 distribution (p95 83.6 s,
   max 88.8 s), not from the brief's "34-42 s". If the owner meant 34-42 s to be
   authoritative, the value changes.
2. **`low_confidence` threshold 0.80** gates a **warning**, never a retry. Measured
   accepted pages reported 0.93–0.99, so the threshold is below every observed good
   page. It is a UI/observability number, not a correctness gate.
3. **YAML dependency proposal: `yaml@2.8.1`**, exact-pinned. Owner has not chosen
   (decisions.md §16). `js-yaml@4` is the alternative; no native build either way.
4. **Schema/role edits do not mark analysis stale.** Staleness is bound to PDF
   sha256 only, per the brief. A schema edit changes *grading*, which is Phase 5.
5. **Shared stimulus:** a stimulus shared by several sub-parts is linked by
   `stimulusRefs` and is **outside** every sub-part box unless it is specific to one
   (brief's stated assumption, carried unchanged).
6. **Initial analysis on session creation** (owner §10, v4.2) runs the same pipeline
   as Analyze; that supersedes "analysis is NEVER automatic" for creation only.
   Explicit re-run always creates a new run.
7. **One Harness per open session, opened on session selection**, closed on switch
   and before session/subject deletion. This resolves decisions.md §16's open
   question the only way that satisfies §4A.7 (one writer) without paying to
   re-analyse on every open.
8. **`blocked` mid-run** (provider removed while running) converts to `stopped`, not
   an error, so committed pages stay and the user can resume.

---

## 19. Validation

```
npm test                → 30 passed (30), 3 files          PASS
npm run typecheck       → tsc node + tsc web, no errors     PASS
npm run build           → electron-vite build + assets      PASS
node scripts/smoke.mjs  → 22/22 checks                      PASS
node scripts/test-phase2.mjs → 17/17 checks                 PASS
```

No dependency was added in this step. No CSP change. No `src/` behaviour change.

---

## 20. What this step did NOT do (plain list)

* **No feature code.** No Harness in `src/`, no analysis pipeline, no schema parser,
  no IPC channel implemented, no overlay, no session screen, no explorer icon. All
  of it is specified above for Step 3/4, not built.
* **`roleOverrides` not implemented.** Types and store behaviour are specified
  (§14); no field was added to `SubjectSettings`, no store normalisation, no UI
  control.
* **`resources/schemas/*.md` are still 0 bytes** and `resources/agents/` still does
  not exist (hazard 4). The schema parser has no bundled input and the role-prompt
  loader has no file to load until Step 3 authors them. The schema interface (§15)
  is therefore unexercised against real content — only specified.
* **No schema YAML parser was written or tested**, including the non-SPM
  "Part I / Part II" proof. That is Step 3.
* **Model-call count for the digital native path is modelled, not measured per
  paper.** One native structure call was measured (12.356 s, 0 images); the
  estimate's "one call per digital page" is an assumption from that single sample,
  not a whole-paper measurement.
* **The 34-42 s question was not opened with the owner.** §7 reports the
  contradiction and the value chosen; it is a flagged assumption, not an approved
  decision.
* **No whole-paper analysis was run.** 2 pages per paper, as in Gate 1.
  Whole-paper accuracy remains uncertified.
* **Underline (`<u>`) detection is still unbuilt** on both paths and unmeasured in
  scheme bodies.
* **Windows PDF-handle behaviour untested**, as in Phase 2.
* **The kill test was a spike with a simulated call**, not a real model call inside
  a real Harness in Electron. Real-SIGKILL-mid-model-call remains Step 5's gate.
* **`fixtures/` had to be regenerated** to run the Phase 2 suite; it is gitignored,
  so nothing was committed, but the suite cannot run on a fresh clone without
  `npm run fixtures`.

---

## 21. Files changed in this step

* `docs/phase3-contract.md` (this file) — new.
* `docs/phase3-progress.md` — Step 2 row + section updated.
* `docs/handoff/decisions.md` — §17 hazard 8 added.
* `docs/handoff/gate-2-report.md` — new.
* `tmp/spike2/**` — throwaway spikes, gitignored, not committed.
