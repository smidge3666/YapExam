# Gate 3a report — foundations (corrections round)

**Date:** 2026-11-21
**Gate:** 3a only, **corrections after independent review**
(`docs/handoff/review-gate-3a.md`, untracked reviewer note — not staged).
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
$ npx vitest run src/app/main/analysis/durable-assertions.test.ts
 Test Files  1 passed (1)
      Tests  11 passed (11)

$ npm test
 Test Files  9 passed (9)
      Tests  127 passed (127)          exit 0

$ npm run typecheck                  exit 0, no diagnostics

$ npm run build                      exit 0   (twice; second run for asset copy)
$ rm -rf out/renderer/pdf-assets && npm run build
                                     exit 0; wasm/ present incl. openjpeg.wasm

$ node scripts/smoke.mjs             22/22 checks passed   exit 0
$ npm run fixtures && npm run test:phase2
                                     17/17 checks passed   exit 0
```

**Test count accounting (baseline → now, new tests separated):**

| Suite | Baseline at `dd41073` | Now | Delta |
|---|---|---|---|
| unit | 104 | **127** | **+23** |
| smoke | 22 | 22 | 0 |
| Phase 2 | 17 | 17 | 0 |

Per file: `role-resolution.test.ts` 12 → **19** (+7), `harness-manager.test.ts`
12 → **16** (+4, incl. 2 real-SQLite), `session-log.test.ts` 5 → **14** (+9),
`durable-assertions.test.ts` 8 → **11** (+3). Total **+23**. Every previously passing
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
    unchanged; my attempt did not reproduce it.

---

## 10. Verdict

**Recommend: approve with conditions, or send back again if §5 must be settled
first.** All three blocking findings are fixed and proved with forced interleavings,
real SQLite, real Durable Harnesses, and tests that pass the forbidden fields rather
than asserting an absence they never created.

Conditions I would keep attached:

1. **§15 parser interface** — decide throw-vs-result before 3b-i consumes it.
2. **Assertion 6's finding** — Durable runs admitted tasks concurrently; the page
   pipeline **must** enforce `concurrency: 1` at admission or it will fan out.
3. **Packaged resources** — release blocker until a packaged build is proven.
4. **Failed-close handling** — the manager refuses correctly, but no product delete
   path calls it yet, so the EBUSY guarantee is unexercised in production until
   wiring lands.

**Next gate:** 3b-i — **not started**, awaiting your go.
