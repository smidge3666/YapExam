# Phase 3 · Gate 4 — report

**Gate:** 4 — session screen, explorer status, question overlay
**Mode:** solo (build, validate, self-review; no separate reviewer, per `AGENTS.MD`)
**Start commit:** `b187f2d` (owner-approved Gate 3c tip `76bc3c0`, close-out `1401176`)
**Final commit:** `4c79222`
**Spec:** v4.18 read → **v4.19** written (§4A.28, before the dependent code)
**Paid app-model calls:** **0**

---

## 1. Verdict

**PASS**, with one recorded limitation (§9) approved by the owner before close-out: an
`analysis:estimate` walk already in flight is not cancellable when the session screen closes.

Nothing was started for Gate 5. No answer input, no voice, no formatter/grader, no grading colours,
no scroll synchronisation, no log panel, no Recent-sessions tracking.

---

## 2. Baseline, re-measured (not trusted)

Measured at `b187f2d` before any edit, in this checkout:

| Command | Result |
|---|---|
| `npm run fixtures` | PASS (regenerated; gitignored artefacts) |
| `npm test` | **639 / 639**, 45 files |
| `npm run typecheck` | PASS (both projects) |
| `npm run build` | PASS |
| `node scripts/smoke.mjs` | **22 / 22** |
| `npm run test:phase2` | **18 / 18** |
| `/tmp/spm-*` after the run | 0 |

These match the numbers the owner supplied. Host: Linux, Node **v22.23.4**, npm **10.9.9**,
Electron **45.3.2**. **Windows was not exercised** and is reported as untested.

---

## 3. The two seams settled *before* any code (rule 19)

### 3.1 The IPC surface, recounted from `INVOKABLE_CHANNELS`

The handoff asked for this to be verified from the code, not the contract table. Verified in
`src/shared/ipc.ts`:

- **9 analysis invokes** — `state`, `start`, `stop`, `retryPage`, `page`, `unit`, `submitBitmap`,
  `closeHarness`, `submitInspection`
- **3 analysis pushes** — `requestPage`, `requestInspection`, `progress`
- Absent, as the handoff stated: `analysis:estimate`, `analysis:rerun`, `session:removePdf`,
  `session:sha256`

The extension was **specified first** (contract §9.6 + `decisions.md` §33) and only then built. See
§4 for what was added and, more importantly, what was deliberately **not**.

### 3.2 Contract §12's "all stored boxes are already points" — **retracted**

This was a genuine contradiction, not a wording slip:

| Document | Claim | Verdict |
|---|---|---|
| `master-spec.md` §4A.21 | Vision boxes stay 0–1; digital boxes are points | **correct** |
| `phase3-contract.md` §3.3 | `boxFrame` is `normalised` **or** `pdf-points` | **correct** |
| `src/shared/analysis.ts` `Box.unit` | The frame is in the type | **correct, and enforced** |
| `phase3-contract.md` §12 | "the stored value is already points" | **false — retracted** |

The code agreed with the three that were right: `page-normaliser.ts` stores
`unit: "normalised"` on a vision page, and no conversion into points exists on that path anywhere.

**Reconciled in the same change, before the geometry code:** spec v4.19 §4A.28, contract §12 (the
sentence replaced by the reader-converts rule and what a layer may contain), contract §9.6, contract
§10.1, `docs/handoff/decisions.md` §33.1.

**The rule now written down:** a stored `Box` names its own frame in `Box.unit`, and the **reader**
converts. A reader with no page geometry **draws nothing** rather than assuming a size.

---

## 4. What was built

### 4.1 Channels

| Channel | Direction | Why it exists | Why nothing else was added |
|---|---|---|---|
| **`analysis:estimate`** | invoke | Contract §11's pre-Start figures. A **read**: no model call, no render, no Harness opened for work | — |
| **`analysis:units`** | invoke | The overlay needs the current run's units; `analysis:unit` takes a **known** id and the renderer cannot derive ids without guessing the paper's wording (spec §22 rules 3–4) | Bounded, main-side projection — the alternative the handoff names |
| **`session:setPdf`** | invoke | Put a chosen PDF into one existing slot; picker token only, digest recorded | `session:sha256` **not** added — hashing stays in main, and staleness is already main's answer |
| **`session:removePdf`** | invoke | Unlink the **session copy** of one slot; recorded digest kept so §10.2 reports it | The contract's planned row, now actually implemented |
| **`session:setPageRanges`** | invoke | Validate both selections against the PDF's real page count and persist them | — |

**`analysis:rerun` was deliberately NOT added** (owner §33.3). `analysis:start` already mints a new
run id for `complete` / `complete_with_failures` / `stale` and reuses the run only for `stopped` /
`running`. Run identity is decided in main from the file hashes plus the recorded selection, never
from which button was pressed, so "Analyze again" **cannot** be routed through Resume by accident.
Adding a second channel would have duplicated that rule in a second place.

`analysis:state` gained two **read-only** fields rather than a new channel: `failedPages` (so Retry
can name pages the current run actually recorded) and `stale`/`staleReasons` (so the renderer never
computes staleness itself).

**Final shipped analysis surface: 11 invokes + 3 pushes** (Gate 3c: 9 + 3). Pinned by a test.

### 4.2 Session screen and lifecycle

- Reuses the import/session UI; each slot is assigned, replaced or removed **independently**. Slots
  are never inferred from filenames.
- **Remove warns at the control** ("Analysis will need re-running"), with **no extra confirmation**
  — owner §33.4 keeps confirmation for spending, not for scope.
- Slot removal happens **after** the renderer has torn the viewer down; `session:removePdf` unlinks
  the session copy only, and a test proves the original is **byte-identical** afterwards.
- Per-slot ranges are validated **against the real page count in main** — refused, never clamped,
  empty refused rather than widened to "all". Default is All pages and stays All.
- Missing PDF / provider / model / schema **block Analyze with a stated reason**; import, rename,
  slot change and delete keep working (spec §22 rule 21, owner §8).
- Effective model = **subject override → global routing → nothing**, resolved for display only; main
  resolves the real target at call time. **No default model** (rule 12).

### 4.3 Confirmation flow (owner §33.4)

`Analyze → dialog → [Not now]` closes and changes nothing; Analyze stays available; **the dialog is
never suppressed** — pressing Analyze again re-opens it. Resume from `stopped` does **not**
re-confirm (same run continuing); Analyze again from `complete`/`stale` **does** (a second spend).
**Nothing calls a model before an explicit Start.** Pinned in the built app.

### 4.4 Explorer status

Each row has a **real `<button>`** with an `aria-label` and a `title`, in the app language, plus a
tone dot that is decoration only. `complete` is grey; `not_started`, `stopped`, `stale`,
`complete_with_failures` are red; `running`/`stopping` get a distinct pulsing indicator. Page
failures, pairing, drift and total uncertainty are shown **without blocking local work**, and a
partial or ambiguous comparison is never presented as verified.

### 4.5 Question overlay

- Layer is a **sibling of `canvasHost`** inside the page wrapper, created and destroyed with it.
  The scheme viewer is constructed **without** a layer (verified in the built DOM).
- Both frames map explicitly: `pdf-points` → page points × scale; `normalised` → fraction of the
  page's **own displayed** size × scale. Mixed page sizes exercised (the measured
  `544.32×849.16` and `595.32×953.92` pt pair).
- **A `null` safe box draws nothing.** The renderer never unions `sources` to recover one — that is
  the material the stitcher rejected (spec §4A.27).
- Evidence is bound to subject + session + **run**: an `analysis:page` reply from an older run is
  discarded, not painted, because that fallback is *readable evidence and wrong geometry*.
- Stale → hidden, not deleted. Section tag shown; keyboard-operable select/highlight only.

---

## 5. Defects found by this gate's own tests and fixed

Five real defects, four found by the built-app harness rather than by a unit test:

| # | Defect | How it surfaced | Fix |
|---|---|---|---|
| 1 | Estimate ran and raised a toast when a PDF was **missing** | built-app probe (5 identical toasts) | guarded: estimate only when both slots hold a file |
| 2 | Estimate effect depended on the `analysis` object identity → **re-fired forever** | same probe, 5 calls in a second | dependency list narrowed to the drafts + a stable callback |
| 3 | Shell's subject **snapshot** left Analyze **permanently disabled** after assigning a model | built-app test: "Assign a vision model" with one assigned | the session screen now re-reads its subject from main on open |
| 4 | Estimate's rasteriser was cached with no run to release it → **2 PDF.js workers survived** | 20-cycle worker count | `ephemeral` measurement flag: the renderer releases the document once answered (2 → 1, per-cycle component gone) |
| 5 | Estimate could queue behind itself; a second walk is not cancelled by close | 225 s probe estimate, then worker→0 in 761 ms | **recorded as the limitation in §9**, not hidden; the harness drains rather than sleeps |

Also corrected a real test-harness regression while doing this: an earlier `QuestionPaper` change
rendered a "no file" placeholder for a missing PDF, which **swallowed the toast Phase 2 asserts**.
Reverted — the viewer must mount so the failure is visible. `test:phase2` went 16/18 → **18/18**.

---

## 6. Validation

All commands from `/home/psyop/Projects/SPM-harness` unless noted. Host stated in §2.

| Command | Result | Exit |
|---|---|---|
| `npm run fixtures` | PASS | 0 |
| `npm test` | **683 / 683**, 50 files (baseline 639/45; **+44**) | 0 |
| `npm test -- --fileParallelism=false` | **683 / 683**, 50 files | 0 |
| `npm run typecheck` | PASS, both projects | 0 |
| `npm run build` | PASS | 0 |
| `node scripts/smoke.mjs` | **22 / 22** | 0 |
| `npm run test:phase2` | **18 / 18** | 0 |
| `node scripts/gate-4-app.mjs` | **40 / 40** | 0 |
| `node scripts/measure-viewer.mjs` | *see §7 — superseded by `measure-overlay.mjs` for the Gate 4 surface* | — |

**No intermittent failures were observed** in this gate's runs; `test:phase2` was 18/18 on every
run. `smoke.mjs` passed 22/22 every time but still leaves its `userData` directory behind after its
own `SIGKILL` (the documented Phase 2 `ENOTEMPTY` cleanup flake); the **test suite** leaves 0.

**Prepared vs clean build:** `fixtures/` was generated before every matrix row
(`npm run fixtures`), so Phase 2's 18/18 is the **prepared** figure. A clean build without fixtures
is the known 14/17 missing-assets case and was not re-run.

---

## 7. Viewer and overlay measurements

`scripts/measure-overlay.mjs` drives the **built** app. Boxes are seeded through the same
`setOverlay` → `placeBox` path the product uses; the **expected** rect is recomputed independently
in the measurement script from the page's own scale-1 size × scale, so a shared bug cannot agree
with itself.

**Placement error, CSS pixels** — a full-page box in **both** frames must cover the canvas exactly:

| Configuration | Initial | Through zoom (3 steps) | After resize (narrow → wide) | After scroll release |
|---|---:|---:|---:|---:|
| GPU, forced cleanup | 0.01 | 0.01 | 0.00 | 0.00 |
| GPU, real use | 0.01 | 0.01 | 0.00 | 0.00 |
| Software, forced cleanup | 0.01 | 0.01 | 0.00 | 0.00 |
| Software, real use | 0.01 | 0.01 | 0.00 | 0.00 |

**Worst error across all four runs: 0.01 px** (one sub-pixel rounding from `devicePixelRatio` on the
canvas backing store). Both frames are exact; a frame mix-up would show as hundreds of pixels.

**20 open/close cycles with nonempty overlays actually mounted** — every run:

| Metric | GPU clean | GPU real | SW clean | SW real |
|---|---:|---:|---:|---:|
| Cycles with mounted boxes | **20/20** | 20/20 | 20/20 | 20/20 |
| Peak boxes mounted | 12 | 12 | 12 | 12 |
| Layers leaked | **0** | 0 | 0 | 0 |
| Boxes leaked | **0** | 0 | 0 | 0 |
| Pages leaked | **0** | 0 | 0 | 0 |
| Viewers leaked | **0** | 0 | 0 | 0 |
| Worker targets after | **0** | 0 | 0 | 0 |

**Frame time (40-page 40-scan fixture):**

| Configuration | p50 | p95 | Worst |
|---|---:|---:|---:|
| GPU clean | 16.7 | **17.7** | 18.3 |
| GPU real | 16.7 | **17.5** | 19.2 |
| SW clean (10 passes) | 16.6 | **22.5** | 39.1 |
| SW real (10 passes) | 16.7 | **17.6** | 45.4 |

The **software p95 exceeds the Phase 2 33 ms target in one configuration (22.5 ms acquired, 39.1 ms
worst frame)**. This is reported, not claimed closed: the historical software p95/hardware gap is
**not** marked resolved.

**RSS** (renderer working set, MiB): GPU clean 332.6 → 421.0 → 377.7; GPU real 304.8 → 305.8 →
431.9; SW clean 290.6 … 361.9 across 10 passes; SW real 310.7 … 359.0 across 10 passes. End-of-run
RSS after 20 cycles: 163–167 MiB in all four runs.

**There is no memory threshold.** These are measurements against the Phase 2 baseline, not a target,
and the pass-10 software spike recorded there remains **deferred/open**.

---

## 8. Zero paid calls, and the evidence for it

- Every built-app run (`gate-4-app.mjs`, `measure-overlay.mjs`) points at a **loopback** endpoint or
  none at all. `gate-4-app.mjs` additionally **counts** requests and asserts **0 across the whole
  run** — including after opening a session, estimating, reading units, \[Not now], and Analyze
  again.
- `estimate.test.ts` and `gate-4-integration.test.ts` assert **0 endpoint calls** for a units read,
  an estimate, a range save and a slot change, against a real counting HTTP server.
- No credential appears in any log or commit; the built-app harness asserts the main log contains no
  `Bearer sk-` and no prompt/transcript body.

---

## 9. Known limitation (owner-approved before close-out)

**An `analysis:estimate` walk already in flight is not cancelled when the session screen closes.**

The estimate walks the selected pages one at a time in main (contract §9.6) — 80 pages for a full
pair. Closing the screen does not abort a walk in progress, so:

- the estimate's rasteriser can still be open for **one** document when a measurement samples
  workers — measured **1**, never 2+, and **0** once the walk completes (observed in 761 ms after a
  draining estimate);
- the walk keeps running to completion and its result is simply discarded by the identity check.

**Bounded, non-accumulating, self-clearing.** The 20-cycle test asserts both facts: the count returns
to 0 and the peak never exceeds 1. A real leak — which *would* accumulate per cycle — still fails the
test.

**Owner decision:** "Pass." Recorded here and in contract §9.6. A future fix would be a cancellation
token on the inspection path; it is **out of Gate 4's scope** and is not stubbed.

---

## 10. Scope compliance

| Forbidden by the brief | Status |
|---|---|
| Answer input | not built |
| Voice path | not built |
| Formatter / grader | not built |
| Grading colours | not built |
| Scroll sync | not built |
| Log panel in the UI | not built |
| Recent-sessions tracking | not built |
| Paid model call | **0** |
| Delegation | none |
| Gate 5 work | not started |

Dependency pins, sandbox, `contextIsolation`, CSP unchanged. No new dependency.

---

## 11. Test inventory added

| File | Tests | What it pins |
|---|---:|---|
| `src/app/main/analysis/estimate.test.ts` | 8 | Selection not whole paper; digital-page call count; producer capability; unmeasured split is `null`, not 0; `cost` is `null`; threshold comes from config |
| `src/app/main/analysis/gate-4-integration.test.ts` | 8 | Channels are **registered**; exactly the expected analysis-channel count; **0 model calls** for read/estimate/save; range refusal; slots; original hash unchanged |
| `src/app/renderer/pdf/overlay.test.ts` | 14 | Both frames as numbers; reader-converts **negative control**; `null` box draws nothing; run binding; stale hides; ordering; failure carries its page |
| `src/app/renderer/ui/progress-binding.test.ts` | 7 | Run A → B with **lower** B seq; late A refused; duplicate/out-of-order dropped; **negative control** for the dropped displayed-run check |
| `src/app/renderer/ui/session-status.test.ts` | 7 | Every state has a non-empty label **in both languages**; failure count in the text; tone matrix; partial ≠ complete by text; null/unknown status |
| **Total added** | **44** | 639 → **683** |

---

## 12. Files

**New:** `estimate.ts`, `overlay-geometry.ts`, `overlay-evidence.ts`, `SessionAnalysisPanel.tsx`,
`use-session-analysis.ts`, `progress-binding.ts`, `session-status.ts`, plus the 5 test files,
`scripts/gate-4-app.mjs`, `scripts/measure-overlay.mjs`.

**Changed:** `shared/ipc.ts`, `shared/analysis.ts`, `shared/types.ts`, `analysis-ipc.ts`,
`session-analysis.ts`, `session-store.ts`, `ipc-handlers.ts`, `analysis-bridge.ts`, `controller.ts`,
`PdfViewer.tsx`, `QuestionPaper.tsx`, `App.tsx`, `i18n.ts`, `pdf-viewer.css`, `styles.css`,
`master-spec.md`, `phase3-contract.md`, `handoff/decisions.md`, `phase3-progress.md`,
`doc-map.md`.

---

## 13. What this report does **not** claim

- **Windows, packaging, real-paper accuracy, live-provider behaviour:** unverified.
- **Real-body recall on the owner's papers:** not measured (Gate 5).
- **The software frame-p95 gap:** not closed; one configuration still exceeds 33 ms.
- **The estimate's token/time sample:** still the Gate 1 n=31 image distribution; a digital page's
  cheaper structure call is costed conservatively as a full image call.
- **`analysis:estimate` under concurrent edits:** the identity check discards a late result, but the
  walk itself is not cancelled (§9).
