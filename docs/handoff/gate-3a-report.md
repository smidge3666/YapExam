# Gate 3a report — foundations (corrections round)

**Date:** 2026-11-21
**Gate:** 3a only, **corrections after two independent review rounds**
(`docs/handoff/review-gate-3a.md`, untracked reviewer note — not staged).
This edition covers **Round 2** (below §4); Round 1's fixes remain in place and are
summarised in §1–§3.
**Starting tip:** `dd41073a44dada1e6d4cecb5020e0cd245461178` — verified with
`git cat-file -t` → `commit`, and `git rev-parse HEAD` matched before any edit.
**Ending tip:** committed in this round; read `git log -1` (no self-referential hash).

**Scope:** the three blocking findings only. No model call, no page pipeline, no new
UI, no Gate 3b-i. `roleOverrides`, the harness manager and the log sink were changed
because 3b-i depends on all three.

---

## 1. Blocking finding 1 — the SQLite guard could lose track of a live handle

### What was wrong

`harness-manager.ts` checked a `Map`, **awaited** the factory, then registered. Two
concurrent opens of the same session could both pass the check and each obtain its
own `node:sqlite` handle to one file. `close()` deleted the entry *before* awaiting
`close()`, so a delete check could see "not open" while the handle was still live
or while `close()` was failing — the exact EBUSY trap. The old "simultaneous" test
awaited the first open before issuing the second, so it never exercised the race.
It also contradicted contract §16b, which says a duplicate in-process open should
**return the existing handle**.

### Fix

- The guard entry is registered **synchronously, before any await**, in state
  `opening`. Concurrent callers receive the *same* `ready` promise, so the factory
  runs **exactly once** per session.
- Entries carry an explicit state: `opening` → `open` → `closing` → removed, or
  `failed`. The entry is removed **only after `close()` resolves**.
- A `failed` entry is **kept**. A second `closeForDeletion`, or a later `close()`,
  refuses again instead of concluding it is safe to delete.
- A duplicate in-process open now **returns the existing handle** (§16b), not an
  error. Re-opening a handle that is `closing` or `failed` is refused, because
  reviving a dying handle is the race itself.
- A failed open deletes its own phantom entry, so a bad open cannot block the session
  forever.

### Proof (measured, with forced interleavings)

The factory is injectable with **gates**, so the tests force the exact orderings
rather than hoping for them.

| Test | Result |
|---|---|
| Two concurrent opens, both issued before either resolves | factory called **1×**, `resume()` **1×**, both callers got the **same** object |
| Three concurrent opens | factory called **1×** |
| Duplicate open after completion | returns the same handle, factory **1×** |
| Open attempted while another close is in flight (`closing`) | **rejected**, entry still counted (`size` 1), state `closing` |
| `closeForDeletion` issued during an in-flight close | **does not settle** until close finishes (asserted after 30 ms) |
| Failed close, then `closeForDeletion` again | throws `HarnessCloseFailedError` **both** times; `size` stays 1; state `failed` |
| Failed close, then plain `close()` | throws again (never swallowed) |
| Failed open | no phantom entry (`size` 0) |
| Distinct sessions opened concurrently | 2 handles, both live |
| 20 open/close cycles | `created` 20, `closed` 20, `size` 0 after each |
| **Real SQLite**: open a real `session.sqlite` | file exists on disk, state `open` |
| **Real SQLite**: `closeForDeletion` then `rm -rf` the session dir | resolves, **no EBUSY on this host** |
| **Real SQLite**: two sessions concurrently, then `closeAll` | 2 → 0 |

`createRealHarness` is now exercised **end to end** against a real Durable Harness
and real SQLite in two of those tests, which the review correctly noted was missing.

**Still not wired into the deletion handlers.** No IPC or product delete path calls
this manager yet — that arrives with the analysis IPC in 3b-i/3c. So this is proven
foundation behaviour, not a live product guarantee.

---

## 2. Blocking finding 2 — the log sink was neither session-scoped nor field-restricted

### What was wrong

`session-log.ts` attached an **unfiltered global** sink, and `logger.ts` broadcasts
every record to every sink. Two sessions open at once would each have recorded the
other's events plus unrelated app events. The "never contains" test never actually
passed the forbidden fields, so it asserted nothing. The real Harness factory
returned a **no-op detach** and never attached the sink. Fire-and-forget writes did
not support the "one line lost" claim.

### Fix — two independent barriers

1. **Session scoping.** The sink parses each line and **drops any record whose
   `context.sessionId` is not this session's**. A record with no `sessionId` is an
   app-level event and is dropped too.
2. **Field projection.** `projectLogContext()` copies the record onto an
   **allowlist** (`APPROVED_LOG_FIELDS`). Anything not listed is dropped —
   `promptText`, `imageBase64`, `rawResponse`, `reasoningText` and every other
   `FORBIDDEN_LOG_FIELDS` entry never reach disk even when a caller passes them.
   Nested `usage` keeps only `inputTokens`/`outputTokens`/`reasoningTokens`/`cost`.

The **existing redactor is unchanged** — no key added to or removed from
`SECRET_KEYS`. Redaction still runs (the sink is an ordinary logger sink), so a
secret in an *approved* field is still scrubbed. Two barriers, not one.

Writes are serialised through a promise chain, and `flush()` resolves only when
every queued write has been handed to the file.

### Proof

| Test | Result |
|---|---|
| Two session logs open, one event each | each file contains **only** its own `pageKey`; cross-contamination asserted absent both ways |
| App-level event with no `sessionId` | reaches **neither** log |
| All 18 forbidden fields passed to **both** logs | none of the sentinel strings appear in either file; approved `pageKey` still present, proving the record was not merely dropped |
| Secret in an approved field (`model`) | scrubbed to `[REDACTED]` — redactor still works on top of projection |
| `close()` then log again | file length unchanged |
| `flush()` after 25 records | exactly 25 commit records + 1 attach on disk |
| Reopen | **appends**, both `run.stop` and `run.resume` present |
| Approved ∩ forbidden lists | empty (asserted) |

### Crash guarantee — stated only as tested

`flush()` proves that writes queued before it are on disk. That is **ordering and
durability after flush**, nothing more. `appendFile` is **not fsync'd**, so a power
loss can lose buffered data beyond the last flush. I therefore **do not claim** a
one-line-loss bound on `SIGKILL`; the only crash claim in this report is the
pre-existing Phase 1 result (a committed Durable document survives SIGKILL), which is
a different mechanism.

### Wiring status

`createRealHarness` now accepts a real `detachLog` and stores it on the entry, so a
Harness close detaches its session log. Attaching the log to the Harness in the
product path happens with the analysis IPC in 3b-i; **no product code opens a
session log yet.**

---

## 3. Blocking finding 3 — "Use global" and field-by-field inheritance contradicted §14

### What was wrong

- The store **persisted `model: null`** and turned absent `thinking` into an
  `off` preset, so a "Use global" entry was stored and thinking could be silently
  disabled.
- `resolveRole` returned the **whole override**, so overriding only the model
  dropped the global thinking level, temperature and output limit.
- Tests explicitly asserted that wrong behaviour.

### Fix (contract §14 followed literally)

```ts
effective.model = overrides[role]?.model ?? global[role].model ?? null
thinking        = override.thinking        ?? global.thinking        ?? off-preset
temperature     = override.temperature     ?? global.temperature     ?? null
maxOutputTokens = override.maxOutputTokens ?? global.maxOutputTokens ?? null
```

- `RoleOverride` type added exactly as §14 specifies: `{ model: null }` or a full
  entry with **nullable** thinking/temperature/output-limit.
- `normaliseOverrideInput()` maps `{ model: null }` (and an absent model) to
  **`undefined` = override absent**, so the store never holds two representations
  of "use global".
- Absent thinking becomes **`null` (inherit)**, never an `off` preset.
- The `off` preset survives only as the last resort when **both** sides are silent,
  and it is a thinking setting, not a model — no default model is introduced.

### Proof

| Test | Result |
|---|---|
| Override sets only the model | global **thinking preserved** (`high`, not `off`) |
| Override sets only the model | global temperature `0.7` and output limit `4096` inherited |
| Override sets explicit fields | override wins on all three |
| Mixed: thinking explicit, others null | thinking from override, temperature and output limit inherited |
| Legacy stored `{ model: null }` | reads through to the global model, origin `global` |
| Clear override, then global changes | the **new** global model flows through (proves clearing, not copying) |
| `normaliseOverrideInput({model:null})` | `undefined` — not persisted |
| Absent thinking in a stored override | `null`, **not** `{kind:"preset",level:"off"}` |
| Malformed model ref / non-object | dropped |
| Neither side sets a model | `model: null`, origin `unassigned` — no built-in default |

Old `subject.json` files without `roleOverrides` load as `{}` (unchanged behaviour,
still covered by the store's existing normalisation path).

---

## 4. §19.2 assertions — what is proved, and what is deferred

The review was right that four checks were partial. Each is now either strengthened
or explicitly labelled.

| # | Status | Evidence | What is still deferred |
|---|---|---|---|
| 1 | **Proved as a product guard** | A registry check *before* `createTask` refuses admission; `seen` empty; `harness.inspect()` shows **0** `spm.guard` tasks. Also measured: Durable itself accepts an unregistered definition and leaves it non-terminal. | The **product page Task's** admission path — 3b-i. |
| 2 | **Proved** | `seen` empty after 75 ms, non-empty after `resume()`; `resume()` called at manager open. | Product invocation — 3b-i. |
| 3 | **Proved** | Payload read from `state.checkpoint.payload`; measured shape recorded. | Page Task checkpoint shape — 3b-i. |
| 4 | **Proved (foundation)** | `task_faulted` report observed; the handler shape that feeds **both** a toast and a safe log line is exercised and both side effects asserted. | The **real** `notify:push` toast + real log sink for a real fault — 3b-i. |
| 5 | **Proved** | A document is visible under its own conversation id and `undefined` under another. | — |
| 6 | **Proved, with a measured surprise** | Peak simultaneous handlers **= 5 of 5**. Durable **does** run admitted tasks concurrently. The old test counted completions and could not see this. | Host-enforced `concurrency: 1` (config) must gate admission — 3b-i. |
| 7 | **Proved on a real family** | A session-scoped `defineDocFamily` member is `undefined` before commit, present after, and a sibling key stays `undefined`. Replaces the standalone probe document the review rejected. | `PageAnalysis` family — 3b-i. |

**Assertion 6 is the most useful outcome of this round:** it converts "sequential"
from an assumption into a requirement. The config's `concurrency: 1` is now
demonstrably load-bearing, not decorative.

---

## 4b. Round 2 corrections (`45b762e` → this commit)

### R2-1 — closure was not shared (finding 1)

**Defect.** A caller arriving **after** `harness.close()` had started awaited the
**open** promise (already resolved) rather than the pending close, so it returned
immediately while the handle was still closing. The reviewer verified this by holding
shutdown open: a later delete request rejected immediately instead of waiting. The old
test launched both calls before the state flipped, so both entered `harness.close()`
and the invocation count was never checked.

**Fix.** `close()` now creates **one** shutdown promise and stores it on the entry
**before** awaiting it. Every caller — arriving before or after the close starts —
joins that same promise, so:

- `harness.close()` runs **exactly once**;
- no caller settles early;
- all callers observe the **same** success or the same failure.

A failed close keeps the entry in state `failed`, so repeated delete checks keep
refusing.

**Proof (all measured, with gates):**

| Test | Result |
|---|---|
| Caller arrives strictly **after** close starts | does **not** settle at 30 ms; settles after release; `closed` = **1** |
| Two callers both arriving **before** close starts | `closed` = **1** |
| Three overlapping closes | `closed` = **1** |
| Shared failure | **both** callers receive `HarnessCloseFailedError`; state stays `failed`; `size` 1 |
| Drain before success | `close()` does **not** resolve while `drainLog` is gated; drains before returning |

### R2-2 — log routing and value validation (finding 2)

**Defects.** Two, both reproduced by the reviewer:

1. The sink matched **`sessionId` only**, while the filesystem and Harness key sessions
   by `(subjectId, sessionId)`. Two subjects sharing a session id cross-recorded — B
   received A's record.
2. The projection copied **unchecked values** under approved keys. A synthetic
   forbidden marker nested in an object under `checkpoint` stayed on disk.

**Fix.** The sink requires **both** `subjectId` and `sessionId` to match. Approved keys
are validated **by shape**: string fields trimmed, length-capped (256) and
control-character-stripped; number fields must be finite; `thinking` accepts only the
two documented shapes; `usage` is rebuilt from approved numeric leaves only. Values
failing validation are **dropped, not coerced**. `message` and `detail` are reduced to
bounded safe summaries.

**Proof:**

| Test | Result |
|---|---|
| Same `SESSION_A` under **two different subjects** | B's file does **not** contain A's `pageKey` |
| Nested marker under `checkpoint`, in `usage.rawBody`, and as an object `message` | marker absent from the file; record still present |
| Newline injection in an approved string | newline replaced; file still has exactly 2 lines (no injected line) |
| `close()` without `flush()` | all 10 queued commits on disk |
| Existing forbidden-field, redaction, reopen, flush tests | still pass |

**Drain on close.** `SessionLog.close()` now returns a promise that drains the write
queue, and the manager awaits it before reporting a close or permitting a delete.

### R2-3 — conflicting crash claims reconciled (finding 2, last clause)

`decisions.md` §20.5 said a SIGKILL "loses at most the in-flight log line", while §20.7
said no such bound was demonstrated. **§20.5 is corrected to match §20.7.** The
demonstrated properties are exactly two: `flush()` resolves only after queued writes are
handed to the file, and `close()` drains before resolving. **No data-loss bound at
SIGKILL is claimed**, because `appendFile` is not fsync'd. The only kill-durability
claim in Phase 3 remains the Phase 1 result for committed Durable documents (SQLite
WAL), a different mechanism.

### R2-4 — what round 2 did **not** change

- **§19.2 registry check and toast/log handler remain test-local examples.** The
  reviewer is right that they are not product wiring. The product assertions move to
  3b-i, as stated in §4.
- **§15 parser interface still unresolved.** Review's recommended default: retain the
  contract's **result shape at the public boundary** with the typed throw internal.
  That is a decision for you, not something I should quietly pick; it is recorded in
  §5 below.
- Packaged resources, fresh-build assets and Windows locking remain **release
  blockers**, unchanged.

---

## 5. §15 parser interface difference (review point)

The contract §15 specifies a **result/data** shape; the implementation returns a
`ParsedSchema` object and throws `SchemaParseError` on invalid YAML. The difference:

| Contract §15 | Implemented |
|---|---|
| A result object distinguishing success from failure | success returns `ParsedSchema`; failure **throws** `SchemaParseError` |
| Implies the caller renders a decision from the result | the caller must `try/catch` |

This is a real boundary mismatch, not cosmetic. I did **not** change the interface in
this round, because changing it changes what 3b-i consumes and no consumer exists
yet. **Decision needed** (recommended default: keep throwing, and wrap it at the
`analysis:blocked` boundary where the toast + log are emitted, since a thrown typed
error composes better with `try/catch` around a page or subject operation than a
union the caller must remember to inspect). Recorded here rather than silently
reconciled.

Also still true: **invalid YAML blocking is not wired to a user notification**, since
no analysis IPC exists. `invalid_schema` toast + log lands with 3b-i. Taxonomy
localisation remains owed (contract §16).

---

## 6. Progress and report corrections the review asked for

- `docs/phase3-progress.md` now records 3a as **committed** (it said uncommitted) and
  names **spec v4.8** as current.
- The file inventory is stated correctly: **12 new files in `src/app/main/analysis/`**
  = **6 implementation + 6 test** files.
- §20.3's "10 rows" group multiple concrete event names; `AGENT_EVENTS` in code is
  the authoritative list of **11 scoped event names**, and dynamic taxonomy scopes
  (`analysis.validate.*`, `analysis.model.*`, …) are additional. Stated explicitly
  so the count is not read as 10 exactly.

---

## 7. Spec and decisions changed in this round

- **Spec v4.8** (§4A.4 correction) — made in the previous round and unchanged here.
- **`decisions.md` §20** — the approved log design. In this round I added **§20.7**
  recording the review-driven refinement (session scoping + approved-field
  projection) as a clarification of §20.2/§20.4, not a new owner decision, because
  it implements the privacy boundary the owner already approved rather than changing
  it.
- No owner decision was altered, invented or reinterpreted. The review's
  recommendation was a recommendation; the owner's send-back message is the
  instruction I acted on.

---

## 8. Validation — exact commands, counts, exit codes

```
$ npm test
 Test Files  9 passed (9)
      Tests  136 passed (136)          exit 0

$ npm run typecheck                  exit 0, no diagnostics

$ npm run build                      exit 0; out/renderer/pdf-assets/wasm/openjpeg.wasm present
$ rm -rf out/renderer/pdf-assets && npm run build
                                     exit 0; wasm/ present incl. openjpeg.wasm

$ node scripts/smoke.mjs             22/22 checks passed   exit 0  (ran 4x: 3 clean)
$ npm run fixtures && npm run test:phase2
                                     17/17 checks passed   exit 0
```

**Smoke flake, reported as it happened.** One smoke invocation printed
`[Error: ENOTEMPTY: directory not empty, rmdir '/tmp/spm-smoke-.../Cache/Cache_Data/index-dir']`
— a teardown race in the smoke harness's own `/tmp` cleanup, in a directory it created.
Three consecutive reruns passed 22/22. This is pre-existing and unrelated to this
round (no `scripts/` file was touched); it is the same class as the flake reported in
the previous gate, not a new regression.

**Test count accounting (baseline → now, new tests separated):**

| Suite | At `dd41073` (round 1 start) | At `45b762e` (round 1) | Now (round 2) |
|---|---|---|---|
| unit | 104 | 127 | **136** |
| smoke | 22 | 22 | 22 |
| Phase 2 | 17 | 17 | 17 |

Round 2 delta: **+9** tests. Per file now: `schema-parser.test.ts` 31,
`role-resolution.test.ts` **19**, `role-prompt.test.ts` 6,
`session-log.test.ts` **18**, `harness-manager.test.ts` **21** (incl. 2 real-SQLite),
`durable-assertions.test.ts` 11. Every previously passing
test still passes; tests that asserted the *wrong* behaviour were **rewritten**, not
deleted, and the count change is shown above.

**First build vs prepared build (review point):** `rm -rf out/renderer/pdf-assets`
followed by a single `npm run build` now leaves `wasm/openjpeg.wasm` present, so I
could **not** reproduce the reviewer's missing-asset observation on this attempt. The
copy-after-bundle ordering in `package.json` is unchanged and remains a latent
release risk; I am reporting the discrepancy rather than claiming the issue fixed.
The smoke and Phase 2 runs above were against a **prepared** build.

### Failures during this round, reported as they happened

- `harness-manager.test.ts` 1 failure: asserted `closing` immediately after calling
  `close()`, but the state flips after a microtask. Fixed the **test** (added two
  `await Promise.resolve()`), not the code.
- `durable-assertions.test.ts` typecheck failures: `TaskInspection` exposes
  `record.kind` not `kind`; the session-scoped family `snapshot` takes
  `(token, key, ctx)` with no seed. Both were my misuse of the real API; fixed.
- `harness-manager.ts` typecheck failure: TypeScript narrowed `entry.state` to
  `"closing"`, making the post-await `failed` check "unintentional comparison". Fixed
  with a `currentState()` reader so the re-check is genuinely re-read, not dead code.

---

## 9. What is NOT done (plain list)

1. **No model call.** None at all, in either round.
2. **No page pipeline**, no rasterisation, no image transport, no `PageAnalysis`
   instances.
3. **No native/digital path**, no shared normaliser (3b-ii).
4. **No stitching, pairing or drift** (3c).
5. **No IPC additions.** Still 13 invoke + 1 push. The manager and the log sink are
   not wired to any channel.
6. **No UI.** `roleOverrides` remains data + resolution; the control is Gate 4.
7. **The four product Documents are not shipped.** The four policies in the previous
   report are the contract's; this gate ships no `defineDoc` for them.
8. **`invalid_schema` / taxonomy toasts are not wired**; taxonomy i18n still owed.
9. **§15 interface left as-is** pending the decision in §5 above.
10. **Packaged-resource delivery still unverified** — no packager config exists in
    the repo, so a real packaged build could not be produced.
11. **No independent audit** of this correction round; it is submitted for one.
12. **Windows / real EBUSY untested**; real-paper recall and budget-laptop
    performance untested.
13. **The clean-build asset issue is not fixed** — copy-after-bundle ordering is
    unchanged. The reviewer reproduced it from a *clean source* tree; my attempt only
    removed `out/`, leaving prepared source assets, so it did not reproduce. The
    reviewer's finding stands and this remains a release blocker.
14. **No persisted-JSON round-trip test** for the override settings. The reviewer is
    right: the null-model migration and inheritance tests exercise the helpers
    directly. A save→reload through `subject.json` is still owed.
15. **No product wiring** for the log sink onto a real Harness open (the manager
    accepts `detachLog`/`drainLog`; nothing supplies them yet).

---

## 10. Verdict

**Recommend: approve with conditions, or send back if §5 must be settled first.**
Round 1's three blocking findings are fixed; round 2's two findings (shared close,
log routing/validation) are fixed and proved with gated interleavings, a real
same-session-id/different-subject case, nested forbidden markers, and close-by-drain
tests.

Conditions I would keep attached:

1. **§15 parser interface** — your decision: keep the typed throw internally but
   return the contract's result shape at the public boundary (review's recommended
   default), or keep throwing at the boundary. Do not let 3b-i consume it undecided.
2. **Assertion 6's finding** — Durable runs admitted tasks concurrently (measured
   peak **5 of 5**); the page pipeline **must** enforce `concurrency: 1` at
   admission or it will fan out.
3. **Packaged resources** — release blocker until a packaged build is proven; no
   packager config exists in the repo.
4. **The manager is still unwired** to any delete path, so the EBUSY guarantee is
   proven foundation behaviour, not a live product guarantee, until 3b-i/3c wire it.
5. **§19.2 #1 and #4** remain test-local examples; the product-specific assertions
   are deferred to 3b-i by design.

**Next gate:** 3b-i — **not started**, awaiting your go.
