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
| Per-page Task survives SIGKILL **inside** a page's call | 6 pages, **7 model calls**; p4 (in flight) re-paid once, p5–p6 never started |
| Rasterised page bitmap, renderer → main | 700 KiB round trip **6.4 ms**; 220 KiB **1.6 ms** |
| Renderer memory, analysis rasteriser | real papers peak **346.7 MiB** (29 scanned pages); 73.9 MiB synthetic 40-scan peaks **1150.4 MiB** (§20) |
| `imageBytesCap` = **3 000 000 B** (owner §15b.6) | real papers max **875 208 B** (3.43× headroom); synthetic full-page scans hit **1 742 334 B** (1.72× headroom); over-cap re-renders once at 1024, then `image_too_large` |
| Timeout (owner §15b.1) | hard **60 000 ms**, warn at **40 000 ms**; **9/31** calls exceed 60 s, **18/31** exceed 40 s — all at `high` |
| Digital/scanned test | `showText` count over **95 real pages**: digital **72–290**, scanned **0–2**; char count misclassifies 4 pages |
| All three suites | unit **30/30**, smoke **22/22**, Phase 2 **17/17** |

**Attribution correction.** "34–42 s per page" came from the **owner's Gate 2 start
message**, not `docs/phase3-prompt.md` (that string appears **0 times** there). The
range is real but it is **6 of 31** image calls; the median is 43.8 s and the tail
reaches 88.8 s. §7 has the full distribution.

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

**Consequence for the contract below:** every one of those **seven** is a way the
product Harness would appear to work while doing nothing. §19.2 collects them as
required Step-3 assertions.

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
  initial: () => EMPTY_PAGE,  // exact field list below — nothing elided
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

**`PageAnalysis` — the complete field list.** The first draft elided this with
`/* … */`, which is how the brief's per-page provenance requirement (prompt hash,
model id, render settings) went missing. Nothing is elided now.

| Field | Type | Why it exists |
|---|---|---|
| `pageKey` | `string` | Address key: `q:07` / `s:03` (slot-prefixed page number). |
| `slot` | `"question" \| "scheme"` | Which paper the page came from. |
| `pageNumber` | `number` | 1-based page number within its PDF. |
| `producer` | `"native" \| "vision"` | Which path produced it (§4). |
| `status` | `"committed" \| "failed"` | A failed page is stored, visible and re-runnable. |
| `approachEvidence` | `{ textRuns: number }` | The `showText` count that chose the path, kept for audit. |
| `pageHeightPt` | `number` | The page's own height in PDF points (see §4.1: a points box is unusable without it, and one document here has two heights). `0` when the page failed before a height was read. |
| `transcript` | `string` | Markdown with `<b>`/`<u>` and literal `<figure id="…"/>`. |
| `sectionHeading` | `string \| null` | Verbatim heading printed on/above the page. |
| `sectionTag` | `string` | Verbatim heading or `"unspecified"` (§15). |
| `blocks` | `readonly PageBlock[]` | Question blocks: boxes + typed mark observations. **Boxes are PDF points at scale 1, top-left origin, page-relative** (§3.3). |
| `figures` | `readonly FigureRef[]` | `{ figureId, box, caption, shared }` |
| `confidence` | `number` | Model-reported page confidence; `1` for native. |
| **`promptHash`** | `string` | **sha256 of the exact prompt text sent**, so a mid-run edit of `agents/vision.md` is visible per page. |
| **`promptSource`** | `"bundled" \| "user"` | Which prompt file won the shadowing rule (§16e). |
| **`modelId`** | `string` | e.g. `asai/gpt-6.1-sol`. Never a credential. |
| **`providerId`** | `string` | The configured provider that served it. |
| **`renderSettings`** | `{ longEdgePx, pixelWidth, pixelHeight, mimeType, encodedBytes }` | Exactly what the model saw. |
| **`requestSettings`** | `{ thinking, maxOutputTokens, temperature }` | The role settings in force for this page. |
| `usage` | `{ inputTokens, outputTokens, reasoningTokens, cost: null }` | `cost` stays `null` unless the endpoint reports pricing. |
| `latencyMs` | `number` | Wall time of the call (or of native extraction). |
| `attempts` | `number` | Calls this page took (1 + retries). |
| `error` | `{ code, message } \| null` | Taxonomy code (§16) when `status` is `failed`. |
| `committedAt` | `number` | Epoch ms of the commit. |

No field is named `key` or `token` — see §13.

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

**Corrected after the audit.** The first draft declared `history: "latest"` and
`fork: "current"` on a **session-scoped** document and omitted the required
`initial()`. That does not compile: the installed `DocumentSemantics` types
`history`/`fork` as `never` for `scope: "session"`. The compile proof is in §19.1.

```ts
defineDoc({
  kind: "spm.analysis.manifest", version: 1,
  scope: "session",              // session truth; history/fork are `never` here
  initial: () => ({
    runId: null, status: "not_started",
    questionSha256: null, schemeSha256: null,
    pageRanges: { question: null, scheme: null },   // owner §15b.3
    pairing: "unknown", pairingNote: null,
  }),
  checkpointWhen: () => true,    // rewritten rarely, always whole
})
```

| Declaration | Value | Reason |
|---|---|---|
| `scope` | `session` | Must outlive conversations; deleting a session must take it with it. |
| `history` | *(not declarable)* | `history?: never` for session scope. The first draft's `"latest"` was a compile error, not a design choice. |
| `fork` | *(not declarable)* | Same. |
| `initial` | **required** | `CommonDocDefinition.initial()` is mandatory. The first draft omitted it — the second reason it failed to compile. |
| `checkpointWhen` | `() => true` | Rewritten rarely (start, finish, page-range change, pairing, stale-marking) and always as a whole; a base each time is simplest and always bounded. |

Earlier analyses are kept as separate **run ids** in `previous`, never as document
history — history would make "the old analysis" reachable in two different ways.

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

**Round 2 (decisions §30):** unresolved identifiers have individual run/page/block addresses, their original spelling and mark provenance; they cannot certify pairing. Same-page child regions form one parent box if the union is safe; if it encloses known unrelated content or cannot be composed safely, retain source regions and flag the geometry. Do not draw a guessed union.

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

### 3.3 Both producers, one Task shape (Gate 3b-ii)

The phases are unchanged. What differs per page is **what `pick` and `call` do**:

| Phase | Vision page (`textRuns < digitalTextRunMin`) | Digital page (`textRuns ≥ digitalTextRunMin`) |
|---|---|---|
| `pick` | ask the renderer for a bitmap; record the chosen approach | read the page's own items, fonts, rectangle placements and ruled lines (main, PDF.js); record the chosen approach — **no bitmap is requested and none may be accepted** |
| `call` | the vision call (prompt + image), exactly as Gate 3b-i | the **structure call** (prompt + item digest, no image), §16j |
| `validate` | `validateReply` as documented in §5 | `validateStructure` in §16j, whose items are rebuilt from the **real source items** |
| `commit` | unchanged | unchanged, plus `pageHeightPt` and points-frame boxes |

Both producers reach one normaliser (`normalisePageContent`). The frame of a stored
box is named by the producer's `boxFrame` (`"normalised"` or `"pdf-points"`), so a
reader never has to guess which space it is looking at:

* **vision** keeps the 0–1 space it reported, untouched — Gate 4's overlay converts it
  against the page size it rendered;
* **digital** boxes are already PDF points at scale 1, top-left origin, page-relative
  (Phase 2's viewer frame), unioned from source item rectangles and picture placements.

A points box without its height is meaningless, so `PageAnalysis.pageHeightPt` is
stored. Measured on the digital Biologi scheme: **two page heights in one document**
(544.32 × 849.16 pt on 28 pages, 595.32 × 953.92 pt on one), so a constant would be a
quiet lie on at least one page.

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

### 4.1 Which pages take which path, and what the digital path is allowed to decide (Gate 3b-ii)

**Routing is unchanged in value and corrected in wiring.** The decision stays "count
`showText` operators, compare to `digitalTextRunMin` (20)". The renderer's counter
counted `OPS.showText`/`OPS.showSpacedText` only, which is an incomplete measure of
what PDF.js emits: measured on all four supplied papers with the same counter, every
page of the three scanned files reports **0–2** runs and the digital scheme **72–290**,
so **29/29** pages of the digital paper route correctly and no scanned page is
misrouted. The watermarks on the scanned papers stay at 0–2 runs and do **not** make
them look digital, which is the exact failure a character count would produce (42
characters, 2 runs). No tuning was needed, and none was done.

**The digital path is deterministic and free.** For a digital page the app reads:

| What | From | Used for |
|---|---|---|
| text runs, in reading order | `getTextContent()` items | the transcript, verbatim |
| font name, weight, italic | item font (`bold`/`black`, or `Bold`/`Black`/`Heavy` in the resolved font name) | `<b>` spans, as **observation** (§16l) |
| item rectangle | item transform + width | block boxes, item addresses |
| picture placements | `paintImageXObject`/`paintInlineImageXObject` under its CTM | figure boxes |
| ruled lines | `constructPath` with a bbox ≤ 1.5 pt tall and ≥ 8 pt wide, painted in the text colour, sized 0.85–1.20× the run above it (baseline 0–5 pt) | `<u>` spans, as **observation** (§16l) |

**Measured on the digital Biologi scheme (29 pages):** 1 989 non-empty text items, max
106 on one page; 148 bold items on 21 pages; 3 picture placements; 682 thin filled
rules, of which **13** pass the ruled-underline test and each of those was visually
confirmed as a real bilingual body underline (pages 6, 10, 21, 23). Stroke-drawn
rules: **4** in the whole document, **1** matching a run. The rest of the thin fills
are table-cell shading — a cell fill is 2–10× wider than any single run it sits under.

**What the digital path may NOT decide.** Role. A bold item is `bold: true`; a bold
item reading `2` is not thereby a printed maximum. §16l records the boundary.

**The model's job on a digital page is structure only.** One text-only call whose reply
is item **IDs and roles** — which items are a section heading, which belong to which
question block as body / mark / total. That reply is validated against the page's real
items (§16j) and rebuilt by the host from those items. It carries no image, no
transcript, no box, no mark value and no figure text.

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
| **Empty or null HTTP-200 model result** (no JSON, empty body, or `null` root) | **page error** — never a success, never committed |
| **Vacuous JSON root** (`{}`, or an object with none of the required keys) | **page error** (`empty_model_result`) — an empty object is a delivery failure, not a page with no content |
| **A scheme page with mark observations but zero `<b>`/`<u>` anchors** | **commits** with the non-blocking flag `zero_anchor_scheme` (a warning, never a retry) |
| Observation ids unique within the page | retry |

Retry cap and backoff live in the config module (§6). After the cap, the page
settles as an error: `PageAnalysis` gets `status: "failed"`, `error: <taxonomy code>`,
and the failed page is **individually re-runnable** without touching committed pages.

**The null rule is the owner decision (decisions.md §3) and applies to both papers.**
It is not a warning: a null on a printed mark label is never committed as a number.
The empty/null rule is an owner guardrail (decisions.md §19): a model that returns
HTTP 200 with an empty body, a literal `null`, or a vacuous JSON root is **not** a
successful page — it is a page failure, re-runnable on its own, and never committed
as a page. This is independent of `malformed_output` (which covers unparseable
JSON): an empty body parses as `null`, which is valid JSON but not a page.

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
  readonly slowEndpointWarnMs: number;
  readonly retryCap: number;
  readonly backoffBaseMs: number;
  readonly backoffMaxMs: number;
  readonly lowConfidenceThreshold: number;
  readonly imageBytesCap: number;
  readonly imageBytesFallbackLongEdgePx: number;
  readonly digitalTextRunMin: number;
  readonly restartsBeforePageError: number;
  /** Digital producer: how a ruled line is recognised as an underline (§4.1). */
  readonly nativeRuleMaxHeightPt: number;
  readonly nativeRuleMinWidthPt: number;
  readonly nativeUnderlineBaselineMinPt: number;
  readonly nativeUnderlineBaselineMaxPt: number;
  readonly nativeUnderlineWidthRatioMin: number;
  readonly nativeUnderlineWidthRatioMax: number;
  /** Digital producer: how big a picture must be to be a figure, not an ornament. */
  readonly nativeFigureMinSidePt: number;
  /** Digital structure call: the most items one page may send (§16j). */
  readonly structureCallMaxItems: number;
  /** Digital marks: the longest printed label that can still be a mark cell (§16l). */
  readonly nativeMarkLabelMaxChars: number;
  /** Digital marks: the words a printed mark cell may carry beside its number (§16l). */
  readonly nativeMarkUnits: readonly string[];
}
```

| Key | Value | Justification (number → value) |
|---|---|---|
| `renderLongEdgePx` | **1600** | Gate 1 measured 1024 / 1600 / 2048 on the same page: **36.608 s / 34.051 s / 41.938 s**. 1600 was fastest *and* tied 2048 on every criterion (marks 1(b)=2, 1(c)=1, bilingual heading, figures). 2048 costs **+23%** time and **1.48×** bytes **on the same page** (670.7 KiB at 2048 vs 453.6 KiB at 1600) for no measured gain. 1024 is not chosen because it produced the `value: null` failures on the earlier prompt revision. |
| `pagesPerCall` | **1** | Every Gate 1 call sent exactly one image (`imageCount: 1`). No measurement exists for 2 pages/call, so the config records the only shape with evidence. Raising it later is a measurement task, not a guess. |
| `concurrency` | **1** | Owner decision: rasterise **one page at a time** (decisions.md §4). Also measured that Durable runs concurrently-created tasks in parallel, so this must be enforced by the host, not assumed from the runtime. |
| `timeoutMs` | **60 000** | **Owner decision** ([`decisions.md`](handoff/decisions.md) §15b.1): hard 60 s cap, slow warning at 40 s. In the n=31 Gate 1 image calls (`asai/gpt-6.1-sol`), **18 (58%) exceed 40 s** and **9 (29%) exceed 60 s**; every one of those 18 is a `high`-thinking call, and the slowest **sub-40 s** call in that set is **36.974 s**. **The cap is not proven safe at `medium`:** the medium/low evidence is only **three calls**, and one of them — `time-med-bios-p2` — is **40.943 s, above the 40 s warning**. So the setting **presumes** medium-or-lower and the **60 s limit is to be validated at Gate 5** (§7). |
| `slowEndpointWarnMs` | **40 000** | Owner decision, same section: emits `analysis.model.slow` (a warning) **without** aborting, so a slow endpoint is visible before it becomes a 60 s failure. |
| `retryCap` | **2** | Gate 1 had **one** prompt-revision-dependent null failure that resolved on re-run, and **0** failures across the final 10/10 round. 2 retries tolerates the observed transient class without turning a broken prompt into 3× spend per page. |
| `backoffBaseMs` | **2 000** | Chosen so 2 retries span 2 s + 4 s = 6 s, which is far below one call's p50 (43.8 s). Backoff must not dominate the run: at 6 s total it is **14%** of a page. |
| `backoffMaxMs` | **30 000** | Cap for the 429/5xx case, where the server's own `Retry-After` may ask for a long wait. Below the p50 so a capped backoff never exceeds the work it is delaying. |
| `lowConfidenceThreshold` | **0.80** | Gate 1 measured **page confidence 0.92–0.99** and **block confidence 0.90–1.00** (n=31 pages, 135 blocks). The prompt's own contract treats a page as uncertain below 0.8. **This gates a warning, not a retry**: below 0.80 the page commits but is flagged in the UI and logged. It is a UI/observability threshold with a measured band above it, not a correctness gate — the gate is the null rule. |
| `imageBytesCap` | **3 000 000** | **Owner decision** ([`decisions.md`](handoff/decisions.md) §15b.6). Measured real-page maximum at 1600 px: **875 208 B** (Biologi question), so the cap is **3.43×** the largest real render; a heavily scanned page renders **1 742 334 B** (`40-scan` fixture), which it clears by **1.72×**. A render over the cap is **re-rendered once** at `imageBytesFallbackLongEdgePx`; if still over, the page settles as the visible error **`image_too_large`**. No provider per-image limit is discoverable — `/models` carries no such field (§15b.6). |
| `imageBytesFallbackLongEdgePx` | **1024** | Owner decision §15b.6 requires one lower re-render. 1024 is the **lowest resolution Gate 1 measured**: 212.9 KiB pages vs 453.6 KiB at 1600 (2.13× smaller) and it still returned correct marks (1(c)=1, 2(a)=2) in the medium/low runs. It is a **fallback only** — never the default — so it is chosen for size, not quality. |
| `digitalTextRunMin` | **20** | Count of `showText` operators, measured on **every page of all four papers (95 pages)**. Digital pages span **72–290** runs; scanned pages span **0–2**. Lowest digital page is 72, highest scanned is 2, so 20 sits inside an empty band of 70. A char-count test *misclassifies 4 pages* (p22, p27 Biologi Q; p1, p6 Sejarah Q/K1 each have 42 chars of a "Join SPM Study Group" watermark but only 2 text runs and 2 image ops). 20 sits in the empty band **2 … 72**. |
| `restartsBeforePageError` | **3** | `TaskRecord.restarts` counts crashes that cut a task off without a state change; at `HarnessSettings.restartLimit` the task ends. Rather than inherit the default, the page Task sets its own limit at 3 so a page that kills the process three times settles as a page error and is visible, instead of blocking the run forever. |
| `nativeRuleMaxHeightPt` | **1.5** | A path this thin is a rule, not a box. Measured on the digital Biologi scheme (29 pages): every table-cell fill **and** every underline is 0.48 pt tall, while every drawn table border is a `stroke` path 1 pt tall. 1.5 separates rules from borders with 2× headroom on the rule side. |
| `nativeRuleMinWidthPt` | **8** | Below this a rule spans no glyph and cannot be an underline. The scheme's underlines are 97–343 pt wide; its cell fills are 100–500 pt. 8 is the "some text must fit on it" floor, not a tuned value. |
| `nativeUnderlineBaselineMinPt` / `MaxPt` | **0 / 5** | How far below a glyph baseline a rule may sit and still underline it. Measured: the 13 confirmed body underlines sit **3.16–4.16 pt** below their run's baseline (12 pt font). Decoys sat in the same band, so the band is **not** the discriminator — the width ratio is. It only rejects rules nowhere near a baseline. |
| `nativeUnderlineWidthRatioMin` / `Max` | **0.85 / 1.20** | Measured on the digital scheme: of 130 rule/text overlaps, the 13 genuine underlines fall at **1.03–1.20×** their run's width, while table-cell shading sits at 2–10× (63 overlaps) or 10×+ (27). A cell fill that happens to hug one run is indistinguishable from an underline by any means available in the content stream — that ambiguity is stated in the gate report, not hidden here. |
| `nativeFigureMinSidePt` | **8** | Below this a picture placement is an ornament (a bullet, a line), not a diagram worth a `<figure>` placeholder. The digital scheme places 3 images, all 45×45 or 100×100 pt; the scanned question papers place up to 31. |
| `structureCallMaxItems` | **400** | The most items one structure call may describe. Measured: the largest page of the digital Biologi scheme carries **106** non-empty items, so 400 is **3.8×** the largest observed page. Above it the page is refused as `page_too_complex` rather than truncated: a truncated item list would silently drop printed marks. |
| `nativeMarkLabelMaxChars` | **24** | How long a printed label may be and still be a mark cell rather than prose. Measured on the digital scheme: mark cells are **1–3** characters (`1`, `2`, `10`) and the longest printed mark phrase is `[2 markah]` at **10**; the shortest scheme answer line is **18**. 24 is above every mark label observed and below every answer line, so a mark-shaped label prints a mark (and settles the page if its number is lost), while prose that happens to contain a digit is not a mark. |
| `nativeMarkUnits` | **`["markah", "mark", "marks"]`** | The words a printed mark cell may carry beside its number. `[2 markah]` and `2 marks` print their number as legibly as a bare `2`, so calling them unreadable failed pages whose maximum was visible (measured: two tasks, 3 calls each, `null_mark_value`). The vocabulary is configuration because it is paper wording, not a rule of the glyphs. Listed as singular/plural rather than **stemmed**, so `marking`/`marked` cannot become a unit and `2a` stays a sub-part. |

**Deliberately not in the config:** model id, thinking level, the prompt, the
temperature, and the schema. Those come from the role setting and the schema file
(brief: "The default must come from the role setting, not from code").

---

## 7. Latency reality: what the owner's 60 s cap costs

**Attribution correction.** "34–42 s per page" came from the **owner's Gate 2 start
message**, not from `docs/phase3-prompt.md` — that string appears **0 times** in the
prompt of record. An earlier version of this contract attributed it to "the brief",
which was wrong. The measurement below stands; the citation did not.

From every Gate 1 `*.metrics.json` for the configured vision model
`asai/gpt-6.1-sol`, **image calls only** (n=31; the 32nd call is the text-only native
structure call at 12.356 s and is excluded):

| Statistic | Seconds |
|---|---:|
| min | 18.089 |
| p50 | **43.754** |
| p90 | 74.578 |
| p95 | **83.630** |
| max | **88.771** |

| Threshold | Calls over it | Their thinking level |
|---|---:|---|
| **> 40 s** (warning) | **18 of 31 (58%)** | 18/18 at `high` |
| **> 60 s** (hard cap) | **9 of 31 (29%)** | 9/9 at `high` |

The 34–42 s range is the three re-runs of **one** page recorded in
[`decisions.md`](handoff/decisions.md) §0 (36.608 / 34.051 / 41.938). Those calls are
real and are among the 31 samples — but they sit **below the median** and nowhere near
the tail.

**What the cap means, stated plainly.** At `high`, **29% of measured calls would be
killed** and re-paid under `retryCap`; **58% would raise a slow warning**.

**The medium/lower premise is NOT established, and an earlier draft of this section
stated the opposite.** That draft said "At `medium` or lower, none of the measured
calls exceeded even the 40 s warning". The same gate's own timing run contradicts it:

| Call | Level | Seconds | Over the 40 s warning? |
|---|---|---:|---|
| `time-med-p3` | medium | 22.062 | no |
| `time-low-p3` | low | 25.903 | no |
| **`time-med-bios-p2`** | **medium** | **40.943** | **YES** |

A `medium` call **did** exceed the warning. The medium/low evidence is **three calls
total** — two under, one over — which neither establishes nor refutes a rate. The
60 s limit is therefore **assumed**, not demonstrated, at the level the app will
actually run at. **Gate 5 must validate it**, not confirm it. The owner accepted the
trade-off knowing this ([`decisions.md`](handoff/decisions.md) §15b.1); the contract
records the uncertainty rather than softening it.

Also corrected: the earlier "slowest sub-40 s call was 39.694 s" was wrong — 39.694 s
is `bioq-diagram-lo-02` on **`asai/freemodel-5-kimi`**, a different model, and is not
in the n=31 `gpt-6.1-sol` set at all. The correct figure inside that set is
**36.974 s** (`gpt-high-bioq-diagram-lo-02`).

Gate 5 must measure:
1. the share of pages that time out at the default level, on a **real 30+ page scanned
   paper**;
2. marks and bold recall at medium vs high, page by page;
3. **analysis and the open viewer together in one renderer** — both were measured
   separately, and nothing has yet measured them interacting.

### 7.1 Gate 5 plan — the measurements this contract defers

Four things are **not** established by Gate 2 and are scheduled as Gate 5 work, each
with the number Gate 2 could not produce:

| # | Measurement | Why Gate 2 could not do it | Pass signal |
|---|---|---|---|
| 1 | **Timeout share** at the role's real thinking level, on a **real 30+ page scanned paper** | Gate 1 measured 31 calls on a handful of pages; the medium/low evidence is **3 calls**, one of which (40.943 s) already exceeded the 40 s warning | a measured timeout rate, and a decision to keep 60 s or move the default to medium |
| 2 | **Marks and bold recall, medium vs high**, page by page | Gate 2 had 3 calls on 2 pages | recall at medium at least equal to high on the audited anchors |
| 3 | **Analysis and the open viewer together, in one renderer** | §20 measured the analysis rasteriser with **no viewer open**; Phase 2 measured the viewer with **no analysis running** | combined peak RSS and no added timeouts, on real papers |
| 4 | **A real 30+ page scanned paper end to end** | Gate 2 measured 29-page rasterisation and 31 model calls, never a whole paper through the pipeline | the Phase 3 deliverable: every mark-bearing sub-part boxed with correct section tags |

Item 3 matters because the two memory measurements are separate: analysis peaks 346.7 MiB
with nothing else open, and Phase 2's viewer sits at 324.9–328.0 MiB. **Nothing measured
them at the same time**, and on a budget laptop that sum is the number that matters.

**Overlay attribution correction.** The prompt of record requires "a separate
instance-scoped layer **inside the existing page wrapper**"; it does **not** say "a
sibling of `canvasHost`". The sibling requirement is a consequence of the installed
code, not a quotation: `controller.ts` calls `record.canvasHost.replaceChildren()` in
`#render` (line 395) and `#release` (line 508), and `#release` also zeroes
`canvas.width/height`. A node inside `canvasHost` is destroyed on every page release
and every re-render. Recorded as hazard 8 in [`decisions.md`](handoff/decisions.md) §17.

## 8. Page data reaching main (measured, sandbox intact)

| Step | Mechanism | Measurement |
|---|---|---|
| Rasterise | renderer, **separate** PDF.js instance, one page at a time (owner §4) | not re-measured here; Phase 2's renderer numbers stand |
| Encode | `OffscreenCanvas.convertToBlob()` for an OffscreenCanvas, `HTMLCanvasElement.toBlob()` otherwise → `ArrayBuffer` | size at chosen res (1600 px long edge, measured): real **question** pages **up to 875 208 B**; real **scheme** pages **up to 446 110 B**; heavily scanned pages reach **1 742 334 B** on the `40-scan` fixture (see §20.5) |
| Transfer | one `ipcRenderer.invoke` with an `ArrayBuffer` (`Uint8Array` is structured-cloned, not copied per-field) | **6.4 ms** round trip at 700 KiB, **1.6 ms** at 225 KiB, **2.8 ms** at 460 KiB, measured in this step over the real bridge with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` |
| Cap | above `imageBytesCap` (**3 000 000**) → re-render once at `imageBytesFallbackLongEdgePx` (**1024**), then `image_too_large` if still over (§15b.6) | max real render 875 208 B; synthetic scan 1 742 334 B |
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

New domain `analysis`. **13 invokable channels plus 1 push channel = 14 channels
total**, which is the document-wide count: the **11** in the table below plus the
**2** Harness-lifecycle channels specified in §16b (`analysis:harnessState`,
`analysis:closeHarness`). Existing `notify:push` stays the only other push.

*History of this count, since it has been wrong twice: the first draft said "12
invokable + 1 push" and double-counted the push. The second draft fixed that table to
11 + 1 but added two channels in §16b without updating the total, so the document
claimed 12 while defining 14. **The number to implement is 13 invoke + 1 push.***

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
| `analysis:submitBitmap` | invoke | `{ subjectId, sessionId, runId, pageKey, bytes: ArrayBuffer, longEdgePx, sha256 }` | `{ accepted: true } \| { accepted: false; code: "already_committed" \| "too_large" }` |
| **`analysis:progress`** | **push (main → renderer)** | `AnalysisProgress` | — |
| `session:removePdf` | invoke | `{ subjectId, sessionId, slot }` | `SessionSummary` |
| `session:sha256` | invoke | `{ subjectId, sessionId }` | `{ question: string \| null; scheme: string \| null }` |
| `analysis:harnessState` | invoke | `{ subjectId, sessionId }` | `{ open: boolean; since: string \| null; error: string \| null }` |
| `analysis:closeHarness` | invoke | `{ subjectId, sessionId }` | `{ closed: boolean }` |

**13 invoke + 1 push = 14.** The last two rows are specified in §16b (Harness
lifecycle); they are listed here as well so this table is the single place a reader
counts channels from.

> **This table is the PLANNED surface, not the shipped one — read §9.4, §9.5 and §9.6 for the
> count the code actually implements.** Three plan rows were never built and two are not needed:
> `analysis:rerun` (Gate 4: §9.6 and owner §33.3 show `analysis:start` already gives it the
> semantics — no channel added), `session:removePdf` and `session:sha256` (Gate 4 ships slot and
> range mutation on the existing `session:*` surface with hashing kept in main — see §17 below),
> and `analysis:harnessState` (never built; `analysis:state` opens for read instead). The shipped
> surface after Gate 4 is **10 analysis invokes + 3 pushes** (§9.6), against this table's 13 + 1.

### 9.1 Gate 3b-i transport clarification: the page request must be pushed

**Found while building, recorded before the channel was added** (gate prompt: clarify an
underspecified page-request transport in the docs first, do not quietly extend the
allowlist).

The §9 table is one-directional for rasterisation: the renderer *submits* a bitmap. But
the page image can only be produced **in the renderer** (owner §4), and main is what
decides *which* page to analyse next and *when* — only main knows whether a page is
already committed, whether the run was stopped, and which retry is due. With no
main→renderer request, main would have to poll or the renderer would have to guess, and
both break the "one page at a time" and "never re-render a committed page" rules.

So one push channel is added, and exactly one:

| Channel | Direction | Payload |
|---|---|---|
| **`analysis:requestPage`** | **push (main → renderer)** | `{ subjectId, sessionId, runId, pageKey, slot, pageNumber, longEdgePx, reason: "initial" \| "fallback_after_cap" }` |

The reply is not a response on this channel: the renderer renders and calls
`analysis:submitBitmap`, which resolves the pending request. That keeps the one
request/one reply pairing explicit and means a dropped or duplicated render is visible as
an `unknown_page`/`already_committed` refusal rather than as a silent second model call.

**Channel count after this gate:** the analysis domain declares **7 invokable**
channels in code (`state`, `start`, `stop`, `retryPage`, `page`, `submitBitmap`,
`closeHarness`) plus **1 push** (`requestPage`). The remaining channels in §9's table are
**not** built and are still owed by their own gates — `estimate` and `rerun`
(Step 4 UI), `unit` (3c stitching), `progress` (3c), `removePdf` and `sha256` (Step 4).
The document-wide total is therefore **provisional** and must be recounted when each of
those lands. Counting 13 invoke + 1 push at this point would be false.

**Gate 3b-ii DID add two channels and a preload method (§9.4).** An earlier draft of this
paragraph said the digital path needed nothing new over the wire. That was wrong the moment
routing stopped depending on a successful bitmap: the renderer is the only place the page's
`showText` operator count can be read without producing pixels, so a **measurement request**
had to exist. The channels, their payloads and the corrected counts are in §9.4. What is still
true is that no channel was added for a **later** gate's feature.

### 9.2 A renderer-side rate limiter was tried and removed

First implementation added a sliding-window limiter on `analysis:submitBitmap`
(30 submissions per 10 s) to stop a runaway renderer loop. **It throttled a legitimate
run**: the loopback end-to-end probe stalled at page 30 of 42 because honest submissions
were arriving faster than 30 per 10 s, and the refusal is silent from the page Task's
point of view.

It was removed rather than tuned, because it duplicated a guarantee the pipeline already
has: `BitmapBroker` admits **one** page at a time and refuses a second request while one
is pending (measured: `page-path.test.ts`, "only one bitmap may be in flight"). With that,
the number of submissions is bounded by the number of pages analysed, so a limiter can
only misfire. Recorded here so the idea is not "rediscovered" as an untried improvement.

**Why `analysis:submitBitmap` exists at all:** main cannot rasterise (owner §4), so
the renderer hands each page's bytes to main *per page*, keyed by run and page. Main
does not trust the ordering; the page Task asks for its bitmap and waits. A bitmap
for a page already committed is **rejected** (`accepted: false` is a bug in the
caller; main logs it), so a duplicated render cannot cause a second model call.

`preload/index.ts` gains `analysis:*` invokables and one `onAnalysisProgress`
subscriber, mirroring the existing `onNotification` shape (returns an unsubscribe
function; `ipcRenderer.on` with exactly one handler).

### 9.4 Gate 3b-ii round 3: the page measurement, and the channel count recounted

**Why the channels exist.** Routing needs one number per page: how many text operators the
page draws. Gate 3b-i obtained it as a side effect of rendering, which made a digital page
depend on a **successful PNG**: a page over the image cap failed `image_too_large` before its
text-only path was ever reached, and a page that did route digital lost its measured count when
the bitmap was discarded. The measurement therefore has its own request, produces no canvas and
no pixels, and rides the **same queue** as a render so "one page's PDF.js work at a time" (the
premise of §20's memory measurement) still holds.

| Channel | Direction | Payload | Notes |
|---|---|---|---|
| **`analysis:requestInspection`** | **push (main → renderer)** | `{ subjectId, sessionId, runId, slot, pageNumber }` | Main asks; the reply is not on this channel |
| **`analysis:submitInspection`** | **invoke (renderer → main)** | `{ subjectId, sessionId, runId, pageKey, textRuns, widthPt, heightPt, rotation }` → `{ accepted: boolean }` | No pixels, no text, no path |
| `onAnalysisRequestInspection` | preload | one named listener, returns an unsubscribe | Same shape as `onAnalysisRequestPage`; exposes no file, shell, path or credential |

**Identity is decided in main, from the IPC frame.** The reply is accepted only when its
`runId` and `pageKey` match the pending measurement **and** the sender `webContents` id is the
window that was asked. A sender id supplied by the renderer is never consulted. The payload is
runtime-validated (`isValidInspection`) before use: ids are 32 hex characters, `pageKey` is
`q:`/`s:` plus a zero-padded number, `textRuns` is an integer in `0 … 100 000`, the sizes are
finite and positive, and `rotation` normalises onto `0/90/180/270`.

**Teardown, identity and freshness, in one place each.** Closing or deleting cancels every
pending measurement for the session *before* draining, exactly like `BitmapBroker.abortAll`, and
both the settle and the fail paths refuse once teardown has begun. The renderer caches the
measured document under the **run** (not a constant), and opening a new run disposes the older
document for that session/slot, so a replaced PDF can never be measured against stale bytes.

**An open failure is a measurement failure (§4A.23).** Opening the document happens **inside**
the guarded region on both paths, and a rejection is reported as the same bound failure (run,
page, `phase=inspect` for a measurement, `phase=initial|fallback_after_cap` for a render) that
`ipc-handlers.ts` already parses. Before this, the open was awaited outside the `try` and the
render queue swallowed the rejected handler: measured, the open was attempted **once** and
**zero** reports were sent, so main settled nothing until its own 120 s timer expired. The
render path had the identical defect and is fixed beside the measurement path — a fix on only
the named path would have left a render hanging on the broker's timer for the same reason.

**The count, recounted rather than adjusted.** This contract's §9 table totals a **planned**
13 invoke + 1 push. What the code implements today is **8 analysis invokes** (`state`, `start`,
`stop`, `retryPage`, `page`, `submitBitmap`, `submitInspection`, `closeHarness`) and **2
analysis pushes** (`requestPage`, `requestInspection`). Still unbuilt, each owed by its own
gate: `estimate` and `rerun` (Step 4), `unit` (3c), `progress` (3c). `removePdf` and `sha256`
(Step 4) are a different domain. The earlier "7 invoke + 1 push is unchanged" line was true for
3b-i only and stale for 3b-ii.

### 9.5 Gate 3c: `analysis:unit` and `analysis:progress`, and the count recounted again

**Recounted from the code, not adjusted to the plan.** Gate 3c adds exactly the two channels
§9.4 named as its own:

| Channel | Direction | Payload | Notes |
|---|---|---|---|
| **`analysis:unit`** | **invoke** | `{ subjectId, sessionId, unitId }` → `QuestionUnitView \| null` | One stitched question (§2.4). `null` when the question is not in the current run — an ordinary outcome, not an error |
| **`analysis:progress`** | **push (main → renderer)** | `{ subjectId, sessionId, runId, seq, status, pagesDone, pagesTotal, pagesFailed, modelCalls, currentPageKey, pairing, pairingReasons, pairingCoverage }` | Sequence-numbered per run; a renderer drops a non-advancing `seq` |

**Totals after Gate 3c Round 2: 9 registered analysis invokes + 3 pushes = 12.** Round 1
allowlisted `analysis:unit` but did not register it. The three pushes are the page request,
inspection request and run progress. `estimate` and `rerun` remain unbuilt (Step 4); the earlier
planning count is not the shipped count.

**Validation and teardown, both on the real seam.**

* `unitId` is runtime-checked in the handler before it reaches storage: non-empty, at most 64
  characters, no control characters. The check deliberately does **not** attempt to parse a
  question identity — that is paper wording (spec §22 rules 3–4) — it only refuses a key that
  could not be a document key.
* Progress events carry the **run id** and a **per-run `seq`**, so a superseded run cannot move
  the display and a duplicated delivery is distinguishable from a real advance.
* A push sends to **every live window**, unlike a page request. Progress is read-only and any
  window showing the session may display it; a page request can be answered with bytes, so it
  stays bound to the one window that was asked.
* `onAnalysisProgress` returns an unsubscribe, like every other listener, so a component that
  unmounts cannot leave a handler writing into a dead tree.
* Pairing is derived when the run **settles** and never mid-run, because a verdict is a
  statement about committed evidence.

---

### 9.6 Gate 4: `analysis:estimate` — a read that starts nothing

**Recounted from the code after Gate 4: 10 analysis invokes + 3 pushes.** Gate 3c shipped 9 + 3;
Gate 4 adds exactly one channel and no push.

`analysis:rerun` is deliberately **not** added — see owner decision §33.3 and §10.1's reconciled row.
"Analyze again" is `analysis:start`, whose run identity is already decided in main from the file
hashes plus the recorded selection.

| Channel | Direction | Payload | Notes |
|---|---|---|---|
| **`analysis:estimate`** | **invoke** | `{ subjectId, sessionId, questionPageRange, schemePageRange }` → `AnalysisEstimate` | Contract §11's pre-Start figures. A **read**: no model call, no render, no Harness opened for work |

```ts
interface AnalysisEstimate {
  readonly question: SlotEstimate;
  readonly scheme: SlotEstimate;
  readonly modelCalls: number;
  readonly timeMs: { readonly p50: number; readonly p95: number } | null;
  readonly tokens: { readonly input: number; readonly output: number } | null;
  /** `null` because no measured call reported pricing (spec §15b.4: "cost unknown"). */
  readonly cost: null;
  /** Calibration source: measured routing, or the static §11 sample. */
  readonly basis: "measured" | "pages_only";
}

interface SlotEstimate {
  readonly pagesTotal: number;
  readonly pagesSelected: number;
  readonly digital: number | null;   // null when no page of the slot was measured yet
  readonly scanned: number | null;
}
```

Rules, all enforced in main:

* **Nothing is sent anywhere.** Routing evidence comes from the already-shipped measurement path
  (§4.1: `analysis:requestInspection` → `analysis:submitInspection`) or from pages a current run
  already committed. Measuring a page is not analysing it.
* **The renderer's page count is a claim.** The estimate reads the PDF's real page count with the
  same `trustedPageCount` the start path uses, and validates both ranges against it with
  `parsePageRange`. An empty or out-of-range selection is refused, never clamped (§16f).
* **The routing decision is the shipped one.** `decideApproach` with `ANALYSIS_CONFIG.digitalTextRunMin`
  decides the split; neither the threshold nor its justification is duplicated in the renderer.
* **`basis`** says whether the digital/scanned split was measured for every selected page
  (`"measured"`) or whether the split is unknown and only page counts are real (`"pages_only"`, in
  which case `digital`/`scanned` are `null` and the call/token figures fall back to the §11 static
  sample). A narrowed estimate is never presented as a measured one.
* **Estimates are estimates.** `timeMs`/`tokens` are the §11 measured sample multiplied by
  `modelCalls`; the renderer labels them as estimates (owner §15b.2) and replaces the static range
  with the run's observed pace once enough of the current run has committed.
* **No cost figure is invented.** `cost` is `null` unless a measured call reported pricing, and no
  Gate 1 call did.

---

## 10. Status states and staleness

### 10.1 State machine

```
not_started ──confirm dialog [Start]──▶ running ──finish all ok──▶ complete
                 │         │
                 │         ├── some pages failed ──▶ complete_with_failures
                 │         ├── stop ──▶ stopping ──▶ stopped   (committed pages kept)
                 │         └── fatal (no provider mid-run, storage) ──▶ blocked
                 └── blocked (prerequisite missing) ──▶ (Analyze disabled, reason shown)

complete | complete_with_failures | stopped ──PDF removed/replaced──▶ stale
                 └──page range changed──▶ stale
stale ──new analysis commits──▶ complete          (old run kept in `previous`)
```

| State | Explorer icon | Overlay | Analyze button |
|---|---|---|---|
| `not_started` | red | hidden | enabled if no `blockReason`; opens the confirm dialog (§16g) |
| `running` / `stopping` | **in-progress** (distinct: animated ring, not a 3rd colour alone) | shown for committed pages | disabled |
| `complete` | grey | shown | "Analyze again" (new run, re-confirms) |
| `complete_with_failures` | **red** (with failure count) | shown for committed pages | "Retry failed pages" + "Analyze again" |
| `stopped` | red (with "stopped at N") | shown for committed pages | "Resume" |
| `stale` | red | **hidden** | "Analyze again" |
| `blocked` | red | hidden | disabled, reason shown |

**"Analyze again" needs no channel of its own.** *(Gate 4 reconciliation, owner decision §33.3.)*
Contract §9's planned row listed an `analysis:rerun` that was never shipped and is not needed:
`analysis:start` already mints a **new** run id for `complete`, `complete_with_failures` and `stale`,
and reuses the existing run only for `stopped` or `running`. Run identity is decided in main from
the file hashes plus the recorded selection, never from which button was pressed, so "Analyze again"
invokes `analysis:start` and **cannot** be routed through Resume by accident. `complete` and
`complete_with_failures` re-confirm through the §16g dialog because they are a second spend;
`stopped` resumes without a dialog because it is the same run continuing.

**Schema and prompt edits are deliberately absent from this diagram.** They do **not**
make an analysis stale (owner decision, [`decisions.md`](handoff/decisions.md) §15b.7):
a schema edit re-runs the host normaliser locally on committed pages with **no model
call**, and a prompt edit is shown per page through `promptHash` with a re-run banner.
§10.2 defines staleness once.

Never colour alone: every state carries an i18n tooltip and an `aria-label`, in
**English and Bahasa Melayu**, from the shared language module. The module **already
has** `analysis.status.notAnalysed`, `.inProgress`, `.complete`, `.stale`, `.failed`
and `analysis.openSessionScreen`; use those where their semantics match rather than
inventing an `analysis.icon.*` family (the first draft claimed such keys existed —
they do not). Genuinely new keys are added in Step 4.

### 10.2 Staleness — one definition (owner §15b.7)

`AnalysisManifest` records `questionSha256`, `schemeSha256` (as copied into the
session folder) and `pageRanges`. Staleness is exactly one rule, recomputed on session
open and after any remove/replace/range change:

```
stale  ⟺  manifest.questionSha256 ≠ current question.pdf sha256
        ∨  manifest.schemeSha256   ≠ current scheme.pdf   sha256
        ∨  manifest.pageRanges     ≠ current page selection
```

**Nothing else makes an analysis stale.**

| Change | Stale? | What happens instead |
|---|---|---|
| PDF replaced or removed | **Yes** | icon red, overlay hidden, **old data kept** until a new analysis commits or the session is deleted |
| Per-slot page range changed | **Yes** | same |
| **Schema edited** | **No** | re-run the **host normaliser locally on committed pages** — deterministic and idempotent (owner §1), **no model call, no re-payment**. Section tags are re-derived from the committed page text against the new schema. |
| **Role prompt edited** | **No** | every page already records `promptHash`/`promptSource`, so the difference between pages is visible; a **banner** offers a re-run. The app never re-runs by itself. |

* Re-hashing PDF bytes is cheap (bytes, not renders) and happens on session-screen
  open, not per scroll.
* **Old analyses are never deleted implicitly.** `analysis:rerun` creates a new
  `runId`; `previous` lists old runs. Deleting the session deletes all of them.

## 11. Estimated-time display (Analyze screen)

**Before Start** the estimate is a **p50–p95 range**, computed in main from the
**selected** page counts. **After the first pages commit**, that static range is
**replaced by an estimate derived from this run's observed live pace** (owner
decision, [`decisions.md`](handoff/decisions.md) §15b.2).

| Field shown | Source |
|---|---|
| Question pages / scheme pages | page count per PDF (Biologi: 29 + 29 measured via `pdfinfo`) |
| Digital vs scanned | `digitalTextRunMin` test per page, counted |
| Model calls | scanned pages + one native structure pass per digital page (the native path also calls a model — see §13 Q1) |
| Estimated time (p50 and p95) | `modelCalls × {43.754 s, 83.630 s}` from the n=31 distribution |
| Estimated tokens | `modelCalls × {6898 in, 1410 out}` — both medians over the same n=31 image calls (the first draft mixed in 1357.5 from the 32-call set that included the 340-token native call) |
| **Cost** | A cost line is required in the pre-analysis dialog. Show **"cost unknown"** when the provider reports no pricing (owner §15b.4); no Gate 1 call reported pricing (`costReported: false`), so no figure is invented. |

Worked example, Biologi pair, **all pages selected**: 29 scanned question pages + 29
digital scheme pages → **58** model calls → p50 **42.3 min**, p95 **80.8 min**
sequentially. That is the pre-start range; after early pages commit it is replaced by
the live-pace figure. Both are labelled as estimates from measured samples, never as
promises. Because the 60 s cap kills 29% of `high`-thinking calls (§7), the live pace
after a timeout is the honest signal, not the pre-start projection.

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
* **Coordinates — the reader converts, the producer never does.** *(Reconciled at Gate 4;
  owner decision §33.1. The earlier sentence here — "model boxes arrive normalised 0–1 and
  are converted once, in the shared host normaliser, before storage, so the stored value is
  already points" — was **false** and is retracted. It contradicted §3.3, spec §4A.21 and the
  typed `Box.unit`, and it never matched the code.)*

  A stored box names its own frame in `box.unit`, and that frame decides the arithmetic:

  | `box.unit` | Frame | Overlay arithmetic |
  |---|---|---|
  | `pdf-points` | PDF points at scale 1, top-left origin, page-relative, **displayed** (rotation applied) — Phase 2's page frame | `left: box.x * scale`, `top: box.y * scale`, `width: box.width * scale`, `height: box.height * scale` |
  | `normalised` | 0–1 of the page's **displayed** width/height, top-left origin | multiply by the page's own displayed point size first, then by `scale` |

  `scale` is the controller's current scale, and the page's displayed size is the same
  `PageGeometry.width/height` the controller already holds per page (`getViewport({ scale: 1 })`,
  rotation applied). **A reader with no page geometry draws nothing and refuses**; it must never
  fall back to a page size, because a vision box scaled by a wrong height looks plausible at the
  wrong zoom (owner §33.1). No producer gains a conversion: the vision path keeps the 0–1 space it
  reported, because converting it needs a page measurement that path does not make.
* **Survives** scroll (the layer is inside the page wrapper, so it scrolls with it),
  zoom (positions recomputed in `#measure()`, which `setZoom()` and the resize
  observer both call — the first draft named a `#applyScale` method that does not
  exist), page release/re-render (the layer is not touched by `#release`), and page
  teardown (removed with the wrapper — no leaked nodes).
* **Question viewer only.** The scheme viewer is constructed without an overlay
  layer.
* **Click = select/highlight only** (Phase 3 scope). No answer input.
* **What a layer may contain.** Only the **current run's** committed question fragments, taken
  from the stitched unit's own accepted `fragments[].box` (§2.4). A `null` safe box means "this
  unit has no box on this page" and draws **nothing**: the renderer never unions the fragment's
  `sources` to recover one, and never falls back to a larger region. Source boxes inside a unit
  that failed the overlap/enclosure test depict exactly what the test rejected — answer lines,
  unrelated shared stimuli, or a distant mark label.
* **Evidence that gates it.** Overlay data is bound to subject + session + **run** + the recorded
  page selection. `analysis:page` may return a page from an **older** run when the current run has
  no record for that page key (contract §16g-quater), so a reply whose `runId` is not the run the
  viewport is displaying is **discarded, not painted**. A PDF or range change makes the evidence
  stale, which hides the overlay without deleting it (§10.2).
* **Teardown.** Removed with the wrapper, so the layer cannot outlive the page; the listener that
  feeds it unsubscribes on unmount and on viewer switch, so a late reply from a prior run, range
  or viewer cannot write into a dead tree.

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

**Scope: what the files carry vs what Phase 3 reads.** The schema file is the app's grading-rule
file (spec §1, §2, §16, §18, §19, §22 rule 11). Phase 3 implements the **section mapping** and
nothing else; the remaining rules are authored in the same header, **commented out**, and each is
uncommented in the commit that adds the code reading it.

| State | Keys | Reader today |
|---|---|---|
| **Active** | `schema_id`, `display_name`, `sections[].id`, `sections[].heading_pattern` | `schema-parser.ts` |
| **Parked** (`#`) | per-section `length_limit`, `matching`; `language`, `matching_policy`, `diagram_policy`, `judge`; `regions`, `levels`, `mediums` | none |

Parked keys are **not** dead text and are never deleted: they are the authored policy, kept where
the spec says it lives, with a `#` that keeps them inert. Uncommenting one before its reader
exists changes nothing — it is carried and ignored. `schema-files.test.ts` pins the rule: every
bundled schema parks the whole vocabulary, and no parked key may appear uncommented.

**Vocabulary note (v4.18, owner decision [`decisions.md`](handoff/decisions.md) §32):** every key
above has **exactly one** future reader, the **grader** role (`language` and per-section
`length_limit` are also read by the formatter's language warning). There is no checker role: the
dual-model cross-checking architecture was removed at v4.18, so no parked key is described as
"grader and checker" and none is written for a second consumer of the same rule. A rule with two
readers would be a rule that can be read two ways.

Zero hardcoded section names. `heading_pattern` is `string | string[]`, matched
**line-wise**, case-insensitive, whitespace-collapsed (owner §2).
**Owner decision §21.3 (this gate): the public boundary is this result union.** A typed
throw may exist inside the module; it must not be the way a caller learns that a user's
schema file is broken.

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
* **YAML dependency: decided — `yaml@2.8.1`, exact-pinned** (owner decision
  [`decisions.md`](handoff/decisions.md) §15b.5). Registry-verified: version **2.8.1**
  exists, licence **ISC**, **no dependencies**, 683.0 kB unpacked. ISC is permissive
  and imposes no copyleft on an AGPLv3 work, so it is compatible with the owner's
  distribution intent. It provides a `parse` that fails with line/column, which is what
  "invalid YAML = toast + log" needs. **Installed in Step 3, not here.**

**Non-SPM proof (Step 3):** a `part-i-ii.md` test fixture with
`heading_pattern: ["Part I", "Part II"]` and no SPM concepts, asserted to parse and
to tag pages correctly.

### 15.1 Schema files are editable documents (v4.17 amendment)

Section names and structure above are unchanged. Two things about the *files* changed:

1. **Live keys are the read ones; the rest are parked, not deleted.** `schema_id`,
   `display_name`, `sections[].id`, `sections[].heading_pattern` are active. The policy
   vocabulary (`regions`, `levels`, `mediums`, per-section `length_limit`/`matching`,
   `language`, `matching_policy`, `diagram_policy`, `judge`) stays in each file **with a
   `#` in front of it** (v4.17, option 1): the authored rule is kept where the spec says
   it lives, and nothing claims it is applied. `SchemaSection.raw` carries whatever a
   section declares, so a policy reader needs no interface change. Each key has exactly
   one planned reader, the grader role (owner §32 removed the checker).
2. **The body is written for a person.** Each bundled schema is a short English
   document — what the file is, what each header key means, how line-wise heading
   matching actually behaves, how to add or remove a section, what the file does not
   decide — following the Learn Harness prompt fragments. `generic-keyword.md`
   declares `sections: []` on purpose, which is also the honest shape for a paper with
   no printed headings: every page tags `unspecified`.

`schema-files.test.ts` holds the shipped files to that contract (non-empty, English
prose, frontmatter keys limited to the three above, ids match file names, the declared
section lists unchanged for `spm-science` A/B/C and `spm-sejarah` A/B).

### 15.2 Editing schemas in the app

Settings → Schemas is a **file list with an inline editor**, not a form (the Learn
Harness prompt-segment pattern: one editor open at a time, `Save` only when the draft
differs from disk, inline confirmation, `Delete` only where it is legal).

```
schema:list   → readonly SchemaRef[]   (read from disk, not from the bootstrap snapshot)
schema:read   → string                 (exact file text)
schema:write  → SchemaRef              (create or replace; always a user file)
schema:delete → void                   (user file only; bundled is refused)
```

Main-side rules, in `schema-service.ts`:

* Ids are file stems matching `^[a-z0-9][a-z0-9._-]*$i`, validated on read, write and
  delete — a request cannot walk out of the schema directory.
* Only direct `*.md` children of either directory are listed; a subdirectory or a
  non-`.md` file can never become a schema.
* Bundled files are never written. `schema:write` always lands in
  `<userData>/schemas/<stem>.md`, which shadows the bundled file of the same stem
  (`loadSchema` already prefers the user copy — contract §16e).
* `schema:delete` refuses a bundled schema (`E_INVALID`): there would be nothing left
  to fall back to, and "restore the shipped file" is what deleting the user copy does.
* 512 KiB cap on both read and write; writes are temp-file + rename.
* Errors surface as toasts and log lines like every other channel (rule 14).

A saved edit reaches the **next page analysed**: `loadSchema` re-reads the file per
call. Pages already analysed keep their tag until retagged (§16k).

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
| `empty_model_result` | empty/null HTTP-200 model result | **no** → page error | error | `analysis.validate.empty_result` |
| `zero_anchor_scheme` | scheme page with marks but zero bold/underline anchors | **no** (commits + flags) | info | `analysis.page.zero_anchor` |
| `missing_provider` | no provider configured | no | error | `analysis.blocked.no_provider` |

The `zero_anchor_scheme` code is an **owner guardrail** (decisions.md §19): a scheme
page that contains mark observations but no bold/underline anchors is committed
normally with its marks, but receives a **visible non-blocking flag** in the UI and a
log line. It is **not** a page error and does **not** block analysis; it signals that
the grading-anchor extraction (bold/underline) found nothing on a page that clearly
has marks, which usually means a prompt or rasterisation problem. The flag is cleared
when the page is re-run and yields anchors.
| `missing_model` | role unassigned | no | error | `analysis.blocked.no_model` |
| `missing_pdf` | file absent | no | error | `analysis.blocked.missing_pdf` |
| `invalid_schema` | YAML parse failed | no | error | `analysis.blocked.invalid_schema` |
| `page_failed` | retries exhausted | no (manual retry) | warning | `analysis.page.failed` |
| `image_too_large` | still over `imageBytesCap` after the one fallback re-render | **no** (terminal) | error | `analysis.page.image_too_large` |
| `slow_endpoint` | a call passed `slowEndpointWarnMs` (40 s) but finished | no (warning only) | warning | `analysis.model.slow` |
| `harness_fault` | `onReport` fired | no | error | `analysis.harness.fault` |
| `harness_already_open` | storage held by another process (§16b) | no | error | `analysis.harness.already_open` |
| `harness_close_failed` | `close()` rejected before a delete (§16b) | no | error | `analysis.harness.close_failed` |
| `missing_role_prompt` | no bundled or user `agents/vision.md` (§16e) | no | error | `analysis.blocked.no_prompt` |

Every one **must be assigned** an i18n key for the toast (`i18n.ts`, en + ms) in
Step 3 — the analysis-specific error keys described here **do not exist yet**; the
first draft's present tense made them sound implemented. Each also carries a
structured `context` for the log line. The log never receives the prompt, the page image, or
the model's raw text — only sizes, counts, token usage and the redacted summary
(`{ model, thinking, imageCount, ms }`), matching what Gate 1 captured.

---

## 16b. Harness lifecycle, deletion safety, and the double-open guard

Phase 2 lost time to `EBUSY` on file handles, and the brief names the same hazard for
session and subject deletion. Contracted here so Step 3 does not discover it late.

**One Harness per open session.** Opened on session selection, closed on switch and
**before** any delete. `Harness.open` takes an exclusive `node:sqlite` handle, so an
open Harness pins the session directory on this host.

**Deletion order is fixed, not advisory:**

```
session:delete / subject:delete
  1. close the workspace viewer holding any of the session's PDFs   (Phase 2 rule)
  2. await harness.close(context)          ── the SQLite handle is released here
  3. assert the handle is gone             ── see the double-open guard below
  4. rm -rf the session (or subject) directory
```

Step 3 exists because `close()` is asynchronous and `rm` is not: without an explicit
await, the `rm` races the handle release and produces the `EBUSY`/`EPERM` class of
failure Phase 2 already paid for.

**Double-open guard.** An in-process registry `Map<sessionId, Handle>` enforces §4A.7's
"one writer per storage":

| Situation | Behaviour |
|---|---|
| Session already open **in this process** | return the existing handle; never open twice |
| Storage held by **another process** (stale lock) | `node:sqlite` errors → `harness_already_open` toast **and** log line; do **not** delete |
| Re-open **after a crash** | allowed — the previous process is gone and never called `close()`; SQLite recovery is the whole point |

**IPC.** Two invokable channels, also listed in §9's table so the document-wide count
(13 invoke + 1 push) is countable in one place:

| Channel | Request | Response |
|---|---|---|
| `analysis:harnessState` | `{ subjectId, sessionId }` | `{ open: boolean; since: string \| null; error: string \| null }` |
| `analysis:closeHarness` | `{ subjectId, sessionId }` | `{ closed: boolean }` |

**Error path.** A failed `close()` is **never** swallowed: it becomes
`harness_close_failed` (toast + log, §16), the directory is **not** deleted, and the UI
reports that deletion failed and why. A half-deleted analysed session is worse than an
undeleted one.

**EBUSY test (Step 5).** Delete an analysed session while its Harness is open, assert:
1. the viewer for its PDFs closes first;
2. `harness.close()` resolved **before** `rm` ran;
3. `rm` completes with no `EBUSY`/`EPERM` **on this host** (Windows untested, stated);
4. the owner's **original** PDF, outside the session folder, is **byte-identical**
   (sha256 before/after) — only the session's copy is ever unlinked.

---

## 16c. Pairing verification

Phase 2 left `SessionSummary.pairing` as `"unknown"`. Phase 3 resolves it
deterministically from committed analysis, with **no model call**.

**Amended at Gate 3c (owner §29, recorded before the code).** The earlier definition below
was self-contradictory and is kept visible so the change is auditable rather than silent:

```
OLD (contradictory):
  paired     ⟺ qNumbers == sNumbers (set equality)
  suspicious ⟺ symmetric difference non-empty, OR a shared question's marks disagree
  unknown    ⟺ either slot has zero committed pages
```

Equal ID sets with one unequal mark satisfied `paired` **and** `suspicious` simultaneously,
and `unknown` was defined only for a zero-page slot, so **a partial run had no defined
outcome**. The gate prompt requires stopping if "both paired and suspicious can be true
under unresolved wording", which was exactly the case. Owner decision §29 resolves it:

```
NEW (normative):
  covered      = the selected pages of BOTH slots all committed
  comparable   = both values present (neither null) and same question id

  paired     ⟺ covered
               ∧ qNumbers == sNumbers
               ∧ no comparable question where allocation ≠ scheme maximum

  suspicious ⟺ (a comparable question where allocation ≠ scheme maximum)   -- beats ``paired``
               ∨ (symmetric difference non-empty after coverage)
               ∨ (NOT covered ∧ a comparable disagreement proven on covered questions)
                          -- carries an explicit partial-coverage flag (§29.3)

  unknown    ⟺ either slot has zero committed pages
               ∨ (NOT covered ∧ no proven disagreement)                     -- §29.2
```

* **A proven comparable disagreement beats equal ID sets** (owner §29.1): the ID match is
  still reported, because "same numbers, disagreeing marks" is a stronger finding than
  "numbers differ".
* **Coverage is part of the definition.** A failed or uncommitted selected page is never
  read as an absent question and never as a mark of zero (owner §29.2).
* **A proven mismatch on a partial run is `suspicious` + a partial-coverage flag + a
  warning** (owner §29.3) — it is neither withheld until the selection completes nor shown
  as a clean status.
* **`maximum: null` is absence, not a mismatch** (owner §29.4). Sejarah 1(b) prints 15
  criteria and no cap; that is correct behaviour and raises neither `suspicious` nor
  `mark_mismatch`.
* **Section-tag disagreement never changes pairing** (owner §29.6): it is per-unit drift
  (§16d), because pairing asks "right pair of documents?" and a tag asks "did both
  extractions label this question the same way?".
* Result stored in the **manifest** and mirrored to `SessionSummary.pairing`.
* A mismatch raises a **non-blocking notification** naming the differing question ids;
  the session stays usable.
* **Only the owner's selected page range is compared** (owner §15b.3); a page outside it
  is excluded entirely — it cannot create an ID difference, a mark mismatch, a coverage
  gap or a total difference (owner §29.5).
* No filename, header or heuristic is used — the Phase 2 "pairing heuristic" was
  removed at Gate 0 and is not reintroduced.
* The status is **derived** from committed pages on every evaluation, never incremented,
  so a replay or a reordering of the same input cannot change it.

---

## 16d. Question-to-scheme drift flagging

Distinct from pairing: pairing asks "same paper?"; drift asks "did the two analyses
disagree about **this** question?".

| Condition | Flag |
|---|---|
| Scheme criteria exist, no question text | `scheme_only` |
| Question text exists, no scheme entry | `question_only` |
| `question_allocation` ≠ scheme `maximum` for the same question, **both values present** | `mark_mismatch` |
| Section tags differ between the two slots for the same question | `section_mismatch` |

Gate 3c clarifications (owner §29.4, §29.6):

* `mark_mismatch` requires **both** values to be present. A `maximum: null` is **absence of a
  printed maximum**, not a disagreement, so it never raises `mark_mismatch` and never makes
  pairing `suspicious` on its own.
* `section_mismatch` is a **per-unit** flag and never changes the overall pairing status.
* A flagged unit keeps **both** values and their provenance; nothing is reconciled, averaged
  or overwritten (decisions §9).

* Stored per **unit** (`QuestionUnit.drift: readonly { kind, detail }[]`), never per
  fragment.
* Surfaced as a **yellow per-box marker** plus one summary notification. Never blocks
  analysis and never changes a mark.
* The app **never** reconciles by guessing: both values are kept and both are shown
  (owner §9, "preserve both and flag the mismatch").
* No drift is computed for K1 multiple-choice content — K1 is out of scope (§15b.3).

---

## 16c-bis. Printed-total comparison (Gate 3c)

Pairing (§16c) asks whether the two documents are the same paper. A **printed total** check is
a narrower question — "do the totals each source prints agree for the scope I actually
analysed?" — and it is **not comparable** by default.

| Condition | Result |
|---|---|
| The covered question set equals the printed paper's scope **and** the same choice rules apply | **comparable** → compare detected total with the printed total |
| The selected range is a subset, or optional/choice questions are in play | **not comparable** — never mismatch, never "verified" |
| The paper prints no grand total | **not comparable** (nothing to compare against) |

Rules (owner §29.4):

* A total is **never inferred** — not from criterion sums, not from a printed grand total, not
  by scaling a partial range to the whole paper.
* `not comparable` is a first-class outcome with its own label, because reporting a narrowed
  selection as "mismatch" would accuse the user's own scope choice, and reporting it as
  "verified" would assert something never checked.
* Both slots' printed observations are preserved with provenance even when comparison is skipped. An unnumbered mark is a candidate observation, not proof of the total's scope; a page tag alone does not establish membership. Without proven scope or choice rules return `not_comparable`; automatic choice-rule detection is out of scope (decisions §30.2).

---

## 16e. Role prompt loading and user-copy shadowing

| Location | Precedence | Notes |
|---|---|---|
| `<userData>/agents/vision.md` | **1 (wins)** | Optional; created by the user, never written by the app. |
| `resources/agents/vision.md` | 2 | Bundled default, shipped read-only. |
| neither present | — | Analysis **blocked** as `missing_role_prompt`. No inline prompt fallback exists in TypeScript (rule 2). |

* Read **fresh at every Task invocation** — no cache — so an edit takes effect on the
  next page (spec §21).
* Same shadowing shape as schemas: user file first, bundled second, **no merge**.
* The **sha256 of the bytes actually read** is stored per page as `promptHash`, with
  `promptSource` (`"user"`/`"bundled"`), so a mid-run edit is visible per page rather
  than inferred.
* `resources/agents/` does not exist yet (hazard 4). Step 3 authors `vision.md` there
  before any analysis can run. **No prompt text is ever placed in TypeScript.**

---

## 16f. Per-slot page range (owner §15b.3)

```ts
/** "5-12, 14" — inclusive ranges and single pages, 1-based. `null` = all pages. */
export type PageRangeSpec = string | null;
```

| Rule | Behaviour |
|---|---|
| Default | `null` for both slots → **all pages** |
| Syntax | `"5-12"`, `"5-12, 14"`, `"3, 7, 9-11"`; whitespace tolerated |
| Validation | every index **≥ 1** and **≤ that PDF's page count**; `from ≤ to`; non-empty after parsing |
| Empty selection | **rejected**, never silently treated as "all pages" |
| Out of range | **rejected**, never clamped |
| Storage | `AnalysisManifest.pageRanges.{question,scheme}` — session manifest, not renderer state |
| Effect | pages outside the range are **never rasterised and never sent to a model** |
| Change | makes the analysis **stale** (§10.2) |
| Pairing / totals | computed from **selected pages only** (§16c) |
| K1 | **unsupported and skipped** — no K1 detection, no K1 label, no Paper 1 support. A scope statement, not a feature. |

Parsing and validation are pure and unit-testable, with no I/O:

```ts
export function parsePageRange(spec: PageRangeSpec, pageCount: number):
  | { ok: true; pages: readonly number[] }
  | { ok: false; code: "empty" | "out_of_range" | "malformed"; message: string };
```

---

## 16g. Pre-analysis confirm dialog (owner §15b.4)

**One** dialog, before the first analysis of a session. It replaces v4.2's silent
initialisation at session creation: work now starts on **[Start analysis]**.

| Element | Content |
|---|---|
| Title | "Analyse this paper now?" |
| Body | says analysis sends page images to the configured model and **may cost money** |
| Page counts | **selected** pages per slot, e.g. "Question: 12 of 29 · Scheme: 29 of 29" |
| Estimated time | the **p50–p95 range** (§11) |
| Model | the effective vision model's display name (§14) |
| Cost | an amount, or **"cost unknown"** when the provider reports no pricing |
| Buttons | **[Start analysis]** / **[Not now]** |

[Not now] keeps the session, leaves the **red** icon, and leaves **Analyze** available.
It is a normal outcome — not an error, not a cancellation toast.

All text comes from `src/app/renderer/i18n.ts` in **English and Bahasa Melayu**
(§4A.12); the typed `AppStrings` interface makes a missing `ms` value a compile error.
Keys to add in Step 4: `analysis.confirm.title`, `.body`, `.pages`, `.estimate`,
`.model`, `.cost`, `.start`, `.notNow`.

---

## 16g-bis. Gate 3b-i corrections that change the contract text

Recorded because the first build and this document disagreed (review findings 1–3).

| Was | Now | Why |
|---|---|---|
| §5 listed `pageKind` as a required key and did not define a blank page | A blank page is a **valid page** (empty transcript, empty blocks, low confidence) that commits; an empty body / `null` / `{}` stays a **delivery failure** | The prompt and the validator disagreed, and "no content" was being confused with "no delivery" |
| §5 implied `observations` directly on a block | The prompt documents `blocks[].marks.observations`; the validator accepts that **and** the bare form | A printed mark was silently dropped when the prompt's own shape was used |
| §2.1 `PageAnalysis` keyed by `pageKey` | Stored at a **run-scoped** address `<runId>/<pageKey>`; `pageKey` remains the slot-page identity | A new run overwrote the previous run's page, destroying the evidence Gate 3c compares |
| A single-page retry is "a new run" | A retry **reuses the current run** and preserves the paper's totals | Promoting a one-page retry reset counters and hid every other result |
| The renderer answers every request; failures are invisible | Requests are **queued** one at a time; a render failure is reported and settles the page | Returning early refused every page after the first, silently |

---

## 16g-octies. Round-7 corrections that change the contract text

| Was | Now | Why |
|---|---|---|
| `abortAll()` cleared registered requests only | It latches a shutdown state that `request()` re-checks before, between and at registration | A request held in `isCommitted`/`isSelected` registered after the abort and waited out the request timer |
| The broker had no way to re-open | `reset()` clears the latch at a deliberate boundary | Closing latched a state that a later run would inherit |

The latch is scoped to **teardown**. An ordinary Stop does not abort the broker, so a stopped run
resumes on the same broker.

---

## 16g-septies. Round-6 corrections that change the contract text

| Was | Now | Why |
|---|---|---|
| `isRunning` was checked, then session state mutated after several awaits | `AnalysisRunner.claim()` checks and claims in one synchronous operation; state mutates only after the claim | A refused retry corrupted the winning run's page selection |
| The retry reservation lasted the whole run | It ends at admission; the run's lifetime is the runner's | A close polled a reservation that could not clear |
| Close drained the runner before aborting the bitmap | Abort the outstanding bitmap, THEN drain | A blocked page held close for up to 120 s |

---

## 16g-sexies. Round-5 corrections that change the contract text

| Was | Now | Why |
|---|---|---|
| `{null, null}` meant both "All" and "never saved" | `selectedRangesSaved` records an explicit save | Narrow → All was invisible to retry, so a stale page ran |
| `analysis:state` and retry had separate staleness rules | One `#staleVerdict` serves both | They could disagree about the same run |
| A retry could await preflight then mutate after a close began | Admission is reserved synchronously, re-checked after every await, released in `finally` | Admission and teardown could interleave |
| Closing did not wait for in-flight preflights | Closing sets its flag synchronously, then waits (bounded) for admissions | A preflight past its last check could mutate during teardown |
| A failure report's identity was optional | Run and phase are REQUIRED; the phase is the render CURRENTLY awaited | A report missing fields could settle any outstanding request |
| The fallback render ran outside the error handler and reported the initial phase | It has its own handler and reports `fallback_after_cap` | A fallback throw escaped; its failure report was rejected by identity |

---

## 16g-quinquies. Round-4 corrections that change the contract text

| Was | Now | Why |
|---|---|---|
| Retry could run against a session opened for reading | Retry opens the session for WORK through the same helper as start | A read-only host's dependencies throw, so every repair failed with zero calls |
| Upgrading a read-only session replaced `service.deps` only | The registered page-task host is re-registered too | A running page reads the host, not the service field |
| A session accepted new work while closing | A synchronous closing flag refuses work (start/retry/ranges/bitmap); reads still answer | Work could be admitted into a Harness being torn down |
| `close` awaited runner idle before publishing anything | One shared shutdown promise is published first and joined by late callers | A late caller could start a competing teardown |
| A render failure was bound to sender + page | Also bound to the run and render phase | A late failure could settle a newer request for the same page |
| `recordPageFailure` required all of `PageTaskDeps` | Names only `logEvent`/`now` | The runner's cast made a fault throw and be swallowed |

`pagesDone` semantics are **unchanged**: it counts pages that reached a terminal state,
including failures (owner §23.1).

---

## 16g-quater. Round-3 corrections that change the contract text

| Was | Now | Why |
|---|---|---|
| The first over-cap render settled the page and removed the request | The request stays outstanding through exactly one 1024 px re-render; only the second over-cap render is terminal | The shipped fallback had nothing to land on, so it could never succeed |
| Acceptance did not check the render phase | Main names the size it expects next; any other size is refused | Otherwise the single fallback could be used to obtain a third render |
| `resume()` ran when the handle was created | The handle opens **paused**; the analysis service resumes after the host and selection exist | A resumed page could start with no host and no selection |
| A failed task join was swallowed and the page counted | A join that does not settle writes a visible, retryable failure | The run could report completion for work it had not done |
| Retry read any run that had the page | Retry is confined to the current run, with the run's fingerprints rechecked | A retry could mix two documents in one run |
| Page count came from scanning bytes | Parse the document with PDF.js; refuse what cannot be parsed | A byte scan reported 99 pages for a 7-page file |

---

## 16g-ter. Round-2 corrections that change the contract text

| Was | Now | Why |
|---|---|---|
| `RunStateDoc` counters were incremented per settlement | Counters are **derived** from the run's recorded `pageKeys`; `pagesTotal` never shrinks | A repaired page was counted twice and a one-page retry shrank the paper to 1 |
| A page's failed record was overwritten by its repair | `PageAttemptDoc` family at `<runId>/<pageKey>#<attempt>` keeps every attempt | "Preserve both sources" cannot be true if the earlier attempt is erased |
| The renderer's page count validated the range | Main reads the PDF's page tree and validates against **that** | A self-consistent claim is not evidence |
| The IPC handler enforced `imageBytesCap` itself | The **broker** accepts or refuses, in one place | The handler's early return left the waiting page unsettled, so the fallback path never ran in the product |
| Staleness compared the manifest to itself when no live range was supplied | The user's selection is persisted (`selectedRanges`) and compared | A tautology cannot detect a change |
| `resume()` ran before the host was registered | Host registered, **then** `resume()` | A resumed page could start with no dependencies and fault |

---

## 16h. Independent extraction of scheme marks (owner §21.2)

**Normative for Phase 3.** Scheme analysis must be able to disagree with the question
paper, so it must never be told what the question paper says.

### 16h.1 What goes into a scheme page call

| Input | Included? |
|---|---|
| The scheme page image (or, in 3b-ii, the scheme page's own PDF-native text) | **yes** |
| The vision role prompt bytes read this invocation (§16e) | **yes** |
| The page's own identity: `slot`, `pageNumber` for logging only | **yes** |
| Question-paper numbers, allocations, maximums or section tags | **no** |
| Any earlier slot's extracted marks, or a partially built question index | **no** |
| Any scheme mark derived from the question paper | **no** |

The page prompt contains **no cross-slot material of any kind**. This is enforced by
the shape of the call input: `PageCallInput` (see §9) has no field for another slot's
data, so independent extraction is a **type-level** property, not a convention a caller
could forget.

### 16h.2 Both sources are preserved, with provenance

Every mark observation keeps its own origin. `MarkObservation` is stored under the
page that printed it, with:

| Field | Meaning |
|---|---|
| `observationId` | unique within the page (`obs:<pageKey>:<n>`) — the join key, never a bare `key` (§13) |
| `slot` | `question` \| `scheme` — which paper printed it |
| `pageKey` | the page it was read from |
| `role` | `question_allocation` \| `criterion` \| `maximum` \| `selection_instruction` |
| `label` | the printed label exactly as it appears, e.g. `[2 markah]` |
| `value` | the parsed number, or `null` when printed-but-unreadable (§3) |

Nothing is merged or overwritten at extraction time. Two observations that disagree
are **two records**, not a conflict to resolve.

### 16h.3 Comparison is a later, local step

Pairing, drift and printed-total checks (§16c/§16d) run in **Gate 3c**, over committed
pages, **without a model call**. Because extraction never saw the other source, a
matching total is genuine agreement. The comparison never writes back into a page:
committed page documents are immutable (§2.1).

---

## 16i. The vision build gate runs with zero paid calls (owner §21.1)

Gate 3b-i is built and tested against a **local fake OpenAI-compatible endpoint** on
`127.0.0.1`. Consequences that must hold in the code, not just in the test:

| Requirement | How it is satisfied |
|---|---|
| No provider credential is needed to build or test | the fake endpoint accepts a fixed dummy key; nothing reads `safeStorage` on this path |
| The real call seam is exercised | the test drives the **same** `models.completeSimple(...)` path and `createProvider({ baseUrl, auth })` shape the product uses; only the URL differs |
| No request leaves the host | the fake binds `127.0.0.1` on an ephemeral port |
| The page pipeline is real | the Task, validation, commit, counters, retry and range logic are production code, not stubs |

**Nothing in this gate validates the 60 s cap, the provider's per-image behaviour, or
real-paper accuracy.** Those remain Gate 5 measurements. A test that must wait out a
timeout uses an injected clock or a very short configured limit in the test harness —
never a real 60 s wall-clock wait unless it is explicitly reported.

---

## 16j. The structure call: IDs in, IDs out, and no cross-material (Gate 3b-ii)

**The wire shape.** The structure call has **one** wire shape, used by the producer that
needs it. In this gate that is the **digital path only** — a scanned page's model call is
still the §5 transcription call, whose reply already carries the transcript, boxes and mark
observations in that shape. The two replies are converted into one `PageAnalysis` by the
shared normaliser (Gate 3b-ii §3.3), but **the vision path does not make a structure call
today**, and this document must not claim it does.

Whether the vision path ever gets the structure call is a Gate 4 question (it is the
prerequisite for re-tagging a scanned page's blocks without re-transcribing). Until then:
one wire shape, one producer.

```ts
// what the model is sent (text only, never an image)
{
  slot: "question" | "scheme",
  pageNumber: number,
  sectionHeadings: string[],        // lines already recognised as section headings
  items: [{ itemId: string, text: string, bold: boolean, underline: boolean }],
}

// what the model may reply
{
  sectionItemIds: string[],                                   // items that ARE a section heading and were missed
  blocks: [{
    number?: string,                                          // the printed identifier, optional
    bodyItemIds: string[], markItemIds: string[], totalItemIds: string[],
  }],
  unassignedItemIds: string[],
  confidence: number,
}
```

**Validation is strict and every failure is retryable up to the same cap as §5:**

| Check | Outcome |
|---|---|
| Reply is JSON with the four keys and a numeric `confidence` | retry |
| Every ID in every list **exists on this page** (no invented IDs) | retry |
| No ID appears **twice across the whole reply** (duplicate assignment) | retry |
| Every page item is either assigned or listed in `unassignedItemIds` — **no silent omission** | retry |
| No item is both body and mark, or both body and total (contradictory role) | retry |
| A block's `number`, when present, is not a roman child (`(i)`) | retry (§5's rule, same reason) |
| Empty body / `null` / `{}` | **page error**, `empty_model_result` (§5's guardrail, unchanged) |

**The host builds the page, not the model.** Text, boxes, bold, underline and figure
geometry come from the page's own items. The block box is the union of its body items'
rectangles in PDF points; nothing about geometry is accepted from the reply.

**No cross-material, by construction.** The request type has no field for a mark value,
for another page, or for another slot. The digital path additionally strips this page's
own extracted mark values before sending: the model receives the item's **text and
formatting**, never a parsed value. `§16h`'s independence is thereby extended to the
structure path, and the vision path is unaffected (its prompt is an image).

**No paid calls in this gate.** The structure call is exercised through the same
`PageModelCaller` seam as the vision call, against the local fake endpoint (§16i). A
real structure call is still a model call and needs its own owner go and call count.

**Block identity comes from the page, not the reply (§4A.22).** A reply may *suggest* a
block `number`, but it is accepted only when one of that block's own body items prints
textually the same identifier. A suggested number with no printed origin — a reviewer's
invented `999(a)` — is refused as `contradictory_assignment`, not committed and not
silently replaced. The stored `number` is the source item's own text.

**A printed mark is read, never failed for being printed (§4A.22, §16l).** The value is
the number the cell prints: a bare digit, a bracketed quantity (`[2 markah]`, `(1)`), or a
number followed by a unit from `nativeMarkUnits` (`2 marks`, `2 markah`). A label that is not
a mark at all — prose containing a digit, a sub-part `(a)`, a numbered child `2a` — is ignored
rather than guessed, and the mark-unit vocabulary is configuration, never a literal in code.

**The whole label is matched as a grammar, not scanned for digits (§4A.23, §4A.24).** This is
the round-4 and round-5 narrowing. "Is this cell a mark?" and "what number does it print?" are
**one** decision, because taking them separately is what produced both rounds of defects: a
separate shape test plus a digit scan let a cell the file marks as uncertain become a definite
maximum, and let a label the shape test called prose disappear entirely.

Exactly **three** forms are supported. A label reads only when the **whole** label is one of
them:

| Form | Readable when | Examples |
|---|---|---|
| bare digits | the whole label is a number | `2`, `10`, `7` |
| bracketed `[q]` / `(q)` | the interior is one number, optionally followed by **one** unit word | `[2]`, `[2 markah]`, `[10 marks]`, `(1)` |
| number + unit | the digits and **one** configured unit are the whole label, whitespace only between | `2 markah`, `2 marks` |

Anything else that is **mark-shaped** is **unreadable**: a bracket whose interior contains a
digit, a `?` or a unit word but is not one number; or a label that starts with digits and ends
with a unit but does not have them adjacent. That includes `[?]`, `[ markah ]`, `[? markah]`,
`[2? markah]`, `[?2 markah]`, `[2 or 3 markah]`, `[2 / 3 markah]`, `[2 + 2 markah]`,
`[2\uFFFD markah]` (a missing-character glyph) and `2? marks`. In every such case the label is
preserved **verbatim**, the cell is reported in `unreadableMarks`, the page is retried to the
cap, and it then settles as `null_mark_value`.

**THE ASSIGNMENT INVARIANT (§4A.25): an assigned cell yields a value or fails visibly, and
never disappears.** This is the rule that supersedes spelling-by-spelling recognition. On the
explicit mark/total path the normaliser does **not** treat a parse miss as permission to skip:
every item the structure call named as a `markItemId` or `totalItemId` either produces an
observation with a value, or is reported in `unreadableMarks` using the item's **own printed
text** as the label. The page then retries to the cap and settles `null_mark_value`.

The reason is bounded vs unbounded: round 4 fixed a digit scan, round 5 fixed a grammar over the
whole label, and both left `if (!mark) continue` in place — so each round recognised the
spellings it was shown and the next mangled form (`? marks`, `?2 marks`, `\uFFFD marks`,
`[\uFFFD]`) vanished again, with four real tasks committing **zero** maximum observations.
Requiring the parser to recognise every possible mangling is unbounded; requiring an **assigned**
cell to be readable is one rule, and it is the rule the contract now states.

**Prose or an identifier assigned as a mark is REJECTED visibly**, not stored and not dropped: a
prose line named as a `maximum` is a false claim, so nothing is stored as a mark and the
contradiction is reported.

**Scanning is a different question, and is unchanged.** When the reply names **no** mark lists
the body heuristic scans the block's own items, and there a line that is not a mark is still
simply not a mark — so an unassigned question number still cannot become a criterion. Applying
the invariant to the scan would turn every prose line into an unreadable mark, which is the
opposite failure.

**Roles follow the slot.** On a scheme page a `markItemIds` cell is a `criterion` and a
`totalItemIds` cell is a `maximum`. On a question paper the printed allocation is a
`question_allocation`. A reply's role word is never stored as the observation's role.

---

## 16k. Re-tagging without a model (`retag`)

Owner decision §15b.7 requires a schema edit to re-derive section tags locally on
committed pages with **no model call**. That is one pure function:

```ts
retagPage(page: PageAnalysis, schema: ParsedSchema): PageAnalysis
```

* It reads the page's stored `sectionHeading` and item text; it writes only
  `sectionTag`. Observations, boxes, transcript and provenance are copied unchanged,
  because a committed page is immutable evidence.
* It is **idempotent**: `retag(retag(p))` equals `retag(p)`.
* It never makes a committed page older than the analysis that produced it: the result
  is a new value, and the caller decides whether to store a re-tagged projection.
* Because the page document is immutable, the product form of "re-tag" is a local
  re-derivation at read time, not a rewrite of stored evidence.

**The PRODUCT installs the loader (§4A.22).** A pure function called only by tests changed
nothing on screen: the reviewer's repo-wide search found `setSchemaLoader()` called **nowhere in
`src` outside tests**. `registerAnalysisIpc` — the function `ipc-handlers.ts` calls at startup —
now installs it, resolving the schema through the same `schemaFor` the analysis paths use. An
unreadable schema yields `null` rather than throwing, so displaying an already-committed page
never depends on the schema file.

**What proves it.** The test registers the **product's own handler set** (not a seam), writes a
schema under the same `userData` the session was opened with, and asserts that the same
`readPage` call returns `unspecified` before registration and `bahagian-a` after — with
observations, transcript and box byte-identical. A test against a second temp root, or one that
called the loader directly, would prove nothing about the shipped path.

---

## 16l. Native formatting is an observation, never a mark fact

On a digital page the app records, per item, **what the file shows**: its text, whether
its font is bold, and whether a ruled line sits under it. It does not decide that the
item is a criterion, a maximum or a question allocation.

| Recorded | Not recorded |
|---|---|
| `bold: true` on `dua` (font `TimesNewRomanPS-BoldMT`) | "this is a grading anchor" |
| `underline: true` under `Causes sickle cell anemia` (a 139 pt rule 4 pt below the baseline) | "this criterion scores 1" |
| the item's PDF-point rectangle | any interpretation of its role |

A printed mark is still read where §16h says: from the page's own printed label, with
its role assigned by the vision path or by the structure call — never by a font or a
box.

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
is unaffected. Careful: the owner decision ([`decisions.md`](handoff/decisions.md) §12)
excludes missing **cover/header underlines** and prioritises **body** bold; it does
**not** say a bold in-body section header is out of scope. The omission is a real,
reportable difference between medium and high, not a permitted one.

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

**On the wording.** The prompt of record says "inside the existing page wrapper", not
"sibling of `canvasHost`". The stricter sibling rule is derived from the installed
code above, and it satisfies the prompt: the overlay stays inside `div.pdf-page`.

---

## 18. Decisions and remaining assumptions

Seven items an earlier draft listed here as assumptions are now **owner decisions**
in [`decisions.md`](handoff/decisions.md) §15b:

| Was an assumption | Now |
|---|---|
| Timeout value | **Owner decision §15b.1** — 60 s hard, 40 s warning; medium safety unproven |
| Estimate display | **Owner decision §15b.2** — p50–p95 before start, live pace after |
| YAML dependency | **Owner decision §15b.5** — `yaml@2.8.1`, ISC, registry-verified |
| Per-slot page range | **Owner decision §15b.3** — default all pages, validated, stale on change |
| Confirm dialog | **Owner decision §15b.4** — one dialog before the first analysis |
| Image size cap | **Owner decision §15b.6** — 3 000 000 B, one re-render at 1024, then `image_too_large` |
| Staleness triggers | **Owner decision §15b.7** — one definition; schema/prompt edits are not stale |

Still assumptions (mine, flagged, not owner decisions):

1. **`low_confidence` threshold 0.80** gates a **warning**, never a retry. Measured
   page confidence 0.92–0.99 and block confidence 0.90–1.00, so 0.80 sits below every
   observed value. A UI/observability number, not a correctness gate.
2. **Schema/role edits do not mark analysis stale — owner-decided (§15b.7), not my
   assumption.** Staleness is bound to PDF sha256 **and** the page selection. A schema
   edit re-runs the host normaliser locally on committed pages (no model call); a
   prompt edit is visible per page through `promptHash` and offers a re-run banner.
3. **Shared stimulus:** linked by `stimulusRefs` and outside every sub-part box unless
   specific to that sub-part (the brief's stated assumption, carried unchanged).
4. **One Harness per open session, opened on session selection**, closed on switch and
   before any session/subject deletion. Full lifecycle, ordering, double-open guard
   and EBUSY test in §16b. Resolves [`decisions.md`](handoff/decisions.md) §16's open
   question the only way that satisfies §4A.7 without re-analysing on every open.
5. **`blocked` mid-run** (provider removed while running) converts to `stopped`, not
   an error, so committed pages stay and can be resumed.
6. **The first analysis now waits for the confirm dialog** (owner §15b.4). This
   supersedes v4.2/§10's "initialise at session creation" for the *start* of work:
   the dialog's [Start analysis] begins it; [Not now] leaves the session red with
   Analyze available.
7. **`imageBytesCap` is now owner-decided at 3 000 000 B** with one fallback re-render
   at 1024 px, then a visible `image_too_large` error (§15b.6, §20.5). No provider
   per-image limit is discoverable, so the local cap is the only enforced one.
8. **Schema and prompt edits are not staleness triggers** (owner §15b.7). §10.2 states
   the single definition; the schema case re-runs the host normaliser locally with no
   model call, and the prompt case is visible per page via `promptHash`.

## 19. Validation

```
npm test                     → 30 passed (30), 3 files       PASS
npm run typecheck            → tsc node + tsc web, no errors  PASS
npm run build                → electron-vite build + assets   PASS
node scripts/smoke.mjs       → 22/22 checks                   PASS
node scripts/test-phase2.mjs → 17/17 checks                   PASS
```

No dependency was added in this gate. No CSP change. No `src/` change of any kind.

The 60 s timeout is a **contract value change only**: no `analysis-config.ts` exists
yet (Phase 3 has written no feature code), so there was nothing in `src/` to edit. It
is written at `60_000` in Step 3.

### 19.1 Document declarations compile (audit finding B)

The first draft's `AnalysisManifest` did not compile. Both the corrected declarations
and the original failing one were compiled against the installed
`@earendil-works/pi-durable@1.5.2` types.

**Corrected — all four declarations compile, exit 0, no output:**

```
$ npx tsc -p tmp/spike2/compile/tsconfig.json
(no output — exit 0)
```

That file declares `PageAnalysis` (session + family), `RunState` (conversation,
`history: "latest"`, `fork: "initial"`), `AnalysisManifest` (session, **no**
history/fork, with `initial()`) and `QuestionUnit` (session + family).

**Original §2.3 reproduced the audit's failure exactly:**

```
$ npx tsc -p tmp/spike2/compile/bad/tsconfig.json
tmp/spike2/compile/bad/manifest-bad.ts(7,3): error TS2769: No overload matches this call.
  The last overload gave the following error.
    Type '"session"' is not assignable to type '"task"'.
```

### 19.2 Step-3 assertions (audit finding 13)

§1's Durable facts are assertions **for Step 3**, collected here. (An earlier draft
said they were "pinned in §6", which is the config module, and said "six" while
listing seven.) Step 3 needs a test for each:

| # | Assertion |
|---|---|
| 1 | Every task definition is installed in the registry before a task is created; an unregistered task must **fail the test**, not sit `pending`. |
| 2 | `harness.resume()` is called before work is expected to run. |
| 3 | Task handlers read `task.state.checkpoint.*`, never `task.state.*`. |
| 4 | `onReport` is wired; a faulted task surfaces as a toast **and** a log line. |
| 5 | Conversation-scoped documents are addressed with their conversation ID. |
| 6 | Page-task creation is sequential (or explicitly bounded); the suite proves it does not fan out. |
| 7 | `snapshot()` returning `undefined` for an absent family member means "not committed", not an error. |

---

## 20. Renderer memory for the analysis rasteriser (measured)

The Gate-2 deliverable the audit found missing entirely: **memory-bounded for a budget
laptop**, with numbers, "reported like the Phase 2 memory results (measurements; no
invented target)" ([`decisions.md`](handoff/decisions.md) §4).

### 20.1 Method

A throwaway Electron probe (`tmp/spike2/mem/`) loads the **analysis** rasteriser shape,
not the visible viewer:

* a **separate** PDF.js instance, **one page at a time**, long edge **1600 px** (the
  contract value), `page.cleanup()` after each page, canvas backing store zeroed and
  the element removed, PNG-encoded with `toBlob`, then released;
* renderer RSS read from `/proc/<pid>/status` for the **renderer process family**,
  attributed by a unique `--user-data-dir` — the **same method** as
  `scripts/measure-viewer.mjs`, so the numbers are comparable;
* in-renderer `performance.memory.usedJSHeapSize` also sampled, because RSS alone
  cannot separate a leak from memory freed but not returned to the OS;
* `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` — unchanged.

### 20.2 Real papers, GPU enabled (the app's default)

| Source | Pages | Baseline | **Peak RSS** | Final | Peak growth | Peak JS heap |
|---|---:|---:|---:|---:|---:|---:|
| Biologi **question** (scanned) | 29 | 306.5 MiB | **346.7 MiB** | 268.5 MiB | +40.2 MiB | 125.9 MiB |
| Biologi **scheme** (digital) | 29 | 172.7 MiB | **187.5 MiB** | 163.9 MiB | +14.8 MiB | 18.2 MiB |
| Sejarah **question** (scanned) | 12 | 192.1 MiB | **246.1 MiB** | 246.1 MiB | +54.0 MiB | 57.7 MiB |
| Sejarah **K1/K2 scheme** (scanned) | 25 | 250.8 MiB | **316.3 MiB** | 316.3 MiB | +65.5 MiB | 108.3 MiB |

Per-page samples on the largest paper (every 10 pages): 341.7 → 346.7 → **268.5** MiB.

**Return behaviour, stated exactly as measured: two of the four real papers return
memory and two do not.** Biologi question returns 346.7 → 268.5 MiB and Biologi scheme
returns 187.5 → 163.9 MiB; **Sejarah question (246.1 → 246.1) and Sejarah K1/K2 scheme
(316.3 → 316.3) stay at peak**. An earlier draft generalised "RSS comes back down"
from the one paper whose samples were printed. The accurate claim is: the rasteriser's
peak is bounded on real material, and **half the measured papers retain their peak**
rather than releasing it.

### 20.3 Against Phase 2's band

Phase 2's cleaned steady state was **324.9 → 328.0 MiB** for the *visible viewer* under
a 40-page fixture, over a **10-pass** run. The analysis rasteriser peaks **346.7 MiB**
on the largest real paper, **+18.7 MiB (+5.8%)** above the top of that band.

**This is a reference point, not a threshold.** §4A.11 records that the owner dropped
the memory target and that no figure is a pass/fail bound; the comparison is here
because a reader will otherwise make it unstated. The two measurements are also **not
like-for-like**: Phase 2's is a cleaned 10-pass figure with a forced cleanup between
passes, while §20.2 is a **single run** per configuration with no leak test. Different
workload too — one page at a time, no virtualised scroll, no second viewer.

### 20.4 The 40-page fixtures — and the one result that is not bounded

| Fixture | Pages | Baseline | **Peak RSS** | Final | Peak JS heap |
|---|---:|---:|---:|---:|---:|
| `40-text.pdf` (vector text) | 40 | 122.8 MiB | **158.2 MiB** | 158.2 MiB | 7.9 MiB |
| `40-scan.pdf` (73.9 MiB of full-page scans) | 40 | 1005.3 MiB | **1150.4 MiB** | 574.7 MiB | 770.5 MiB |

**The 1150.4 MiB peak is reported, not excused.** `40-scan.pdf` is the **synthetic**
Phase 2 stress fixture (73.9 MiB of full-page images), not the owner's paper; real
papers peak at +65.5 MiB of growth. Two measured facts follow:

* the peak is dominated by **decoded image data in the JS heap** — 770.5 MiB of JS
  heap at peak — which is why a 73.9 MiB image PDF is expensive regardless of path;
* RSS falls to **574.7 MiB** once the document's image cache is released, so the
  high-water mark is transient, not retained.

**Sensitivity, since no target may be invented.** With GPU **disabled**, `40-scan`
peaks at 1113.0 MiB (vs 1150.4) and `40-text` at 142.1 MiB (vs 158.2). The peak is a
memory-availability effect, not a GPU effect.

**The control that changed my conclusion.** An early run of this probe had the GPU
disabled and looked like steady growth to **832.3 MiB** on the Biologi question paper.
Rendering **one page 25 times** grew it by **+237.9 MiB**, proving the growth was
**per-render allocation** under software compositing, not retained page data. With the
GPU enabled — the app's real configuration — the same paper peaks at **346.7 MiB** and
returns to 268.5 MiB. The software-path growth is recorded because it is a real
software-rendering cost, in the same spirit as Phase 2 leaving its software p95 open.

**No target is asserted.** The owner dropped the 500 MiB figure (§4A.11); none is
reintroduced, and §20.3's band comparison is labelled as a reference rather than a
bound.

### 20.5 Why `imageBytesCap` is 3 000 000 B

Measured PNG sizes at 1600 px long edge:

| Source | Max encoded page | vs 3 000 000 cap |
|---|---:|---|
| Biologi question (real) | 875 208 B | 3.43× headroom |
| Sejarah K1/K2 scheme (real) | 446 110 B | 6.72× headroom |
| Biologi scheme (real) | 217 226 B | 13.81× headroom |
| `40-text.pdf` | 32 603 B | 92× headroom |
| `40-scan.pdf` (synthetic full-page scans) | 1 742 334 B | 1.72× headroom |

The earlier contract value of **1 500 000 B** would have **rejected every page** of a
paper shaped like `40-scan` — the shape of a poorly scanned real paper. The owner set
**3 000 000 B, fixed** ([`decisions.md`](handoff/decisions.md) §15b.6), which clears
the largest measured real render by **3.43×** and the largest synthetic scan by
**1.72×**. Over-cap pages get **one** re-render at 1024 px long edge; if still over,
the page settles as the visible error **`image_too_large`** — never a silent skip and
never a third attempt.

**Provider per-image limit checked: none discoverable.** The configured provider's
`GET /models` returns no per-image byte limit for `asai/gpt-6.1-sol`
(`contextLength: 1050000`, `inputModalities: ["text","image","file"]`,
`reportedThinkingLevelMap: null`), and `DiscoveredModel` has no field for one. The
local cap is the only enforced limit; a provider-side rejection would surface as
`server_error`/`bad_response`, not as a guessed size.

## 21. What this gate did NOT do (plain list)

* **No feature code.** No Harness in `src/`, no analysis pipeline, no schema parser,
  no IPC implementation, no overlay, no session screen, no explorer icon, no confirm
  dialog. Everything above is a contract for Steps 3–5.
* **`src/` was not touched at all in either fix gate** — including `src/shared`, so
  "payload types in `src/shared`" remains a Markdown design, not code.
* **`roleOverrides` not implemented** (§14 specifies it; nothing exists in code).
* **`resources/schemas/*.md` are still 0 bytes** and `resources/agents/` still does not
  exist (hazard 4). The schema parser has no bundled input and the prompt loader
  (§16e) has no file to load. Both are authored in Step 3.
* **No YAML parser written or tested**, including the required non-SPM
  "Part I / Part II" fixture. `yaml@2.8.1` is chosen and registry-verified but **not
  installed** — it is added in Step 3.
* **The analysis-specific i18n keys do not exist yet.** The module already has
  `analysis.status.*`, `analysis.estimate.*`, `analysis.start/stop/rerun/resume` and
  `analysis.disabled.*` in English and Bahasa Melayu. This gate's new keys
  (`analysis.confirm.*`, `analysis.model.slow`, the error-taxonomy keys) are **required
  by contract and absent from code**; Step 4 adds them. No `analysis.icon.*` family is
  claimed to exist.
* **Memory was measured on the rasteriser shape, not inside the app.** The probe is a
  throwaway Electron window using the same PDF.js API and the same `measure-viewer.mjs`
  RSS method, but it does not run the Phase 3 pipeline, because that pipeline does not
  exist yet. Step 5 repeats it with the real pipeline.
* **Memory is one run per fixture.** No 10-pass leak test as in Phase 2. The two-sweep
  runs were to diagnose the software-path growth, not to certify a leak bound.
* **`imageBytesCap` is now decided (3 000 000 B) but the fallback path is unbuilt and
  unexercised.** No page has ever rendered over 3 000 000 B in any measurement, so the
  one-shot re-render at 1024 px and the `image_too_large` terminal error are
  **specified, never triggered**. Step 5 should construct a page that exceeds the cap to
  prove the path, rather than assuming it works.
* **`timeoutMs` was changed by owner decision, not by measurement preference.** The
  60 s cap will kill 29% of the measured `high`-thinking calls. **The medium-safety
  premise is unproven**: one measured `medium` call was 40.943 s, above the 40 s warning,
  and the medium/low sample is 3 calls (§7). To be validated at Gate 5, not re-litigated
  here.
* **Windows PDF-handle/EBUSY behaviour untested**; §16b says so explicitly.
* **The EBUSY deletion test is specified, not run** — it needs the Harness (Step 3/5).
* **Pairing verification and drift flagging are contracted, not built.**
* **No model call was made in this fix gate.** Every latency figure is re-read from the
  Gate 1 artefacts.
* **The kill test remains a spike with a simulated call**, not a real model call in a
  real Harness in Electron. Real-SIGKILL-mid-model-call is still Step 5's gate.
* **No whole-paper analysis was run.** 2 pages per paper, as in Gate 1.
* **`<u>` detection is still unbuilt** on both paths and unmeasured in scheme bodies.
* **`fixtures/` is gitignored** and must be regenerated (`npm run fixtures`) before
  `test:phase2` will run on a fresh clone.

---

## 22. Files changed in this gate

* `docs/phase3-contract.md` — corrected: §6 (timeout premise + `imageBytesCap` 3 000 000 B
  + `imageBytesFallbackLongEdgePx`), §7 (medium-safety correction, 39.694 s→36.974 s,
  new §7.1 Gate 5 plan), §8 (encode sizes + cap path), §9 (13 invoke + 1 push, both
  lifecycle channels listed), §10.1 (diagram: PDF/range only), §10.2 (single definition,
  schema/prompt rows), §15 (YAML decided), §18 (seven decisions, cap and staleness
  moved), §20.2 (return behaviour: 2 of 4 flat), §20.3 (reference not threshold,
  not like-for-like), §20.5 (`imageBytesCap` now decided, provider limit checked),
  §21, §22.
* `master-spec.md` — **v4.5 → v4.6**: changelog entry, §4A.19 (six Gate 2 clauses that
  amend the spec + the `defineDoc` conflict), §7 initial-analysis paragraph amended for
  the confirm dialog.
* `docs/handoff/decisions.md` — §15b.1 premise corrected; new §15b.6 (`imageBytesCap`)
  and §15b.7 (one staleness definition); §16 rewritten to stop contradicting §15b.
* `docs/handoff/gate-2-report.md` — round-2 evidence, self-check table, corrected
  attribution of the "15 of 31" error.
* `docs/handoff/audit-gate-2-round2.md` — the audit being answered (unchanged).
* `docs/phase3-progress.md` — Step 2 row and section.
* `tmp/spike2/**` — throwaway spikes, gitignored, not committed.
