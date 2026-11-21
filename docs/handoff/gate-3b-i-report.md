# Gate 3b-i report — correction round 3

**Date:** 2026-11-21
**Gate:** 3b-i **Round-3 corrections only**, answering Round 3 of
[`review-gate-3b-i.md`](review-gate-3b-i.md) (sha256 `914220ee…b095`, verified before reading).
No Gate 3b-ii, no UI, no live diagnostic.
**Starting tip:** `143951cca276df32ef966759497981f0233891b5`, the reviewer's verified tip.
**Ending tip:** read `git log -1`; this report contains no self-referential hash.

**Paid model calls this round: 0.** Every measurement below ran against a loopback endpoint, a
synthetic document, or a generated fixture. The Sejarah diagnostic remains deferred and not run.

---

## 1. The shipped 1024 px fallback could never succeed

**Confirmed, and it was worse than "not tested".** The broker rejected *and removed* the pending
request on the **first** over-cap submission, and the page Task settled `image_too_large`
immediately. The renderer then rendered smaller, but there was no outstanding request left to
accept it. The earlier broker tests passed only because they manually opened a second request —
a sequence the shipped renderer-to-task path never produced.

### Fix

One request now survives exactly one fallback:

- The first over-cap submission is **not terminal**. Main keeps the same request pending and
  returns `retryLongEdgePx`, the size it expects next.
- The second over-cap render is terminal: the waiting page is settled `image_too_large`
  immediately, with zero model calls.
- Run, page, **sender** and **render phase** are checked **before** the payload is judged. A
  submission at any size other than the expected one is refused, so the single fallback cannot be
  turned into a third render.
- `fallbackLongEdgePx` comes from `ANALYSIS_CONFIG`, never written in the broker.

### Proof — `bitmap-broker.test.ts`, 5 rewritten tests, one outstanding request throughout

| Case | Result |
|---|---|
| First 1600 px over cap | `too_large` **+ `retryLongEdgePx: 1024`**; `pendingCount` **1**; page promise **not settled** |
| 1024 px under cap | **accepted**, resolves **once** at 1024 px — the shipped sequence |
| 1024 px also over cap | **terminal** `too_large`, no `retryLongEdgePx`, page settles, `pendingCount` 0 |
| Third submission afterwards | refused — the fallback is spent |
| Submission at 900 px when 1600 px expected | refused, request kept |
| Submission naming a different run | `unknown_run`, request kept |

**Regression check:** restoring the round-2 behaviour (drop the request on first oversize) makes
the first two tests fail. The tests detect the defect they were written for.

---

## 2. Read-before-resume and a failed join counted as a finished page

### Confirmed

`harness-manager.ts` called `resume()` inside the open, before the analysis service could register
its page-task host; the service *also* called `resume()` on a read-only open, before the live run
installed its selection and model dependencies. Separately, `waitForTask` failures were swallowed
(`.catch(() => undefined)`) and the run counted that page as processed.

### Fix

- The guard opens **paused** (`open(..., { resume: false })`). Default `true` preserves the
  reviewed Gate 3a behaviour for every other caller. `resumeSession()` is a no-op for a session
  the guard no longer owns, so a caller racing a close cannot resurrect a handle.
- The service resumes **only** in `start()` and `retryPage()`, after the host and the run's
  selection exist. A read never settles or sends recovered work.
- A join that throws, **or settles without recording a committed/failed page**, now writes the
  same truthful, retryable failure record the Task itself writes (via a newly exported
  `recordPageFailure`, so the document shape cannot drift). It never overwrites a committed page.

---

## 3. Retry accepted stale or historical input

**Confirmed.** `retryPage` used `#readPageDoc`, which falls back to `manifest.previous` runs, and
never rechecked the PDFs against the run's fingerprint.

**Fix.** Retry now reads **only** the current run's page (a historical page is refused with "that
page has never been analysed in the current run") and refuses when either PDF no longer matches the
run's recorded sha256. Reading still falls back across runs, deliberately: that path only displays.

---

## 4. The "trusted page count" was not a page-tree parser

**Confirmed with a decisive measurement.** The byte scan took the largest `/Count`, so a document
whose root says `/Count 99` but which really has 7 pages was reported as **99** — a caller could
claim 99 pages and pass validation for a 7-page file.

**Fix.** `pdf-page-count.ts` now parses with PDF.js, which is **already a production dependency**
(the viewer needs it) and is externalised by the main build, so no package was added. Parsing
disables evaluation, font loading, streaming and fetching: this call only needs the page tree.

### Proof — `pdf-page-count.test.ts`, 11 tests

| Case | Byte scan (before) | Parser (now) |
|---|---|---|
| Root `/Count 99`, 7 real pages | **99** | **7** |
| Three-level page tree (root → 2 intermediates → leaves), 5 pages | not covered | **5** |
| Root claims `/Count 3` but has no page objects | **3** | **null** — refused, not trusted |
| `fixtures/40-text.pdf` / `40-scan.pdf` | 40 / 40 | 40 / 40 |
| Not a PDF | null | null |

The 11th test asserts the honest semantics for the old "largest `/Count` wins" fixture: a tree that
describes no pages is now unverifiable rather than answered with a number.

---

## 5. Product checks that were helpers, and the subject override

- **Staleness** is computed on every `analysis:state` read and now compares against the persisted
  user selection (`selectedRanges`), so a restart does not report a spurious `stale`.
- **Model routing** is subject-bound in both the call and the availability check.
- **Subject-only assignment is now proven at the real seam**, which Round 3 correctly said was
  missing. `page-model-seam.test.ts` drives the real pi-ai adapter against loopback:

  | Assertion | Result |
  |---|---|
  | `resolveRole("vision", global, subjectOverrides)` | `subject-only-vision` |
  | Model in the **outgoing request body** | **`subject-only-vision`**, not `global-vision` |
  | Same test without the override | `global-vision` — so the test can fail |

- The renderer rasteriser cache includes the **run id**, and older documents for the same
  session/slot are disposed, so a replaced PDF cannot be analysed from cached bytes.

---

## 6. Reproducible kill evidence — now self-checking

`scripts/gate-3b-i-kill-driver.mjs` no longer merely prints numbers. It **asserts**:

- the kill condition (exactly one request held in flight for `mid-call`, exactly zero for
  `between-pages`), and fails loudly otherwise;
- the call budget (`newCalls === pages − committed`, plus exactly one for a held request);
- that **no answered page is re-sent**;
- segmentation on an explicit kill marker in the call log, not on a mode-dependent guess.

Each call is audited by a digest of its image bytes plus its prompt, so "the same request twice"
is detectable.

Measured, 8 pages, a different generated PDF for each slot:

| Mode | Committed at kill | New calls | Endpoint calls total | Answered pages re-sent |
|---|---:|---:|---:|---|
| `mid-call` (1 confirmed in flight) | 5 | **3** (8−5) | **9** (8 + one in-flight re-pay) | **none** |
| `between-pages` | 6 | **2** (8−6) | **8** | **none** |

Same run id resumed both times; both finish `done=8 total=8 failed=0 status=complete`.

**A driver defect found and fixed while doing this, reported because it changes what the earlier
numbers mean:** `fixtures/40-text.pdf`'s pages differ only in **text**, and the analysis render
uses no font data, so every page rasterised to **byte-identical** output. Against that fixture a
per-page audit is impossible — page 1 and page 4 are indistinguishable on the wire. The driver now
generates a PDF whose pages differ geometrically, and gives each slot its own document (sharing one
made a question page and a scheme page collide). This is a fixture property, not a product defect:
the prompt genuinely carries no page identity, which is now stated as a limit.

---

## 7. Validation

```
$ npm test            → Test Files 22 passed (22), Tests 307 passed (307)
$ npm run typecheck   → tsc node + tsc web, exit 0
$ npm run build       → exit 0
$ npm run test:phase2 → 17/17 checks passed
$ node scripts/smoke.mjs → 22/22 checks passed
```

Baseline was 303/303 at `143951c`. Net **+4** tests, larger churn: the broker's over-cap suite was
rewritten (its old assertions encoded the round-2 behaviour that Round 3 found defective) and the
seam suite gained two subject-routing tests.

**Smoke cleanup flake, still reported and still not patched:** all 22 checks pass, but intermittent
runs then throw `ENOTEMPTY` from the script's own `rm(userData)` after `SIGKILL` (Chromium cache
files). The script is the reviewer's tool and remains unmodified; the fix is to retry that removal
once the process has exited.

---

## 8. What this round did NOT do

- **No paid call (0).** Real-paper accuracy, real provider image limits and the 60 s cap against a
  live model remain **unvalidated**; the deadline is proven as a mechanism at short thresholds.
- **Terminal faulted tasks are still not enumerated on resume.** The installed `Harness` exposes
  `inspect()` for live work only. Such a page is re-admitted (correct, but a re-pay) and logged as
  `analysis.task.faulted_on_resume`.
- **Channel count is still provisional:** 7 invoke + 1 push of the contract's 13.
- **No Gate 3b-ii, stitching, pairing, `analysis:progress` or UI.**
- **Unverified, unchanged:** packaged delivery of `vision.md`/schemas and the clean-source asset
  gap (release blockers), Windows locking, realistic memory, `<u>` recall.
- **A stated limit, not fixed:** the model prompt carries no page identity, so an independent
  per-page audit needs a page-distinct document. This is recorded rather than worked around in
  product code.

---

## 9. Assessment

All four Round-3 findings are fixed on the paths the product uses. The most serious was finding 1:
the advertised fallback could not succeed at all, and the tests that "covered" it were testing a
sequence the product never produced. That is now one request, one fallback, with the terminating
condition proven by a regression check that fails when reverted. The page count is now established
by a parser rather than a number found in a byte stream, with the 99-vs-7 case as evidence.

Approval is the owner's decision; this report does not make it.
