# Gate 2 report — CONTRACT (fixed after audit)

**Status: contract fixed; awaiting owner approval. Step 3 NOT started.**

Contract of record: [`../phase3-contract.md`](../phase3-contract.md).
Audit answered: [`audit-gate-2.md`](audit-gate-2.md).
Owner decisions recorded: [`decisions.md`](decisions.md) §15b.

**Documentation only. `src/` was not touched. No dependency was added. No model call
was made.**

---

## 1. Commands run, verbatim

### Required validation

```
$ npm test
 Test Files  3 passed (3)
      Tests  30 passed (30)
   Duration  625ms

$ npm run typecheck
> tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.web.json --noEmit
(exit 0, no output)

$ npm run build
out/renderer/assets/index-7gYvNxGT.js  1,619.44 kB
✓ built in 3.10s
pdf-assets copied to .../src/app/renderer/public/pdf-assets
(exit 0)
```

### Integration suites

```
$ node scripts/smoke.mjs
22/22 checks passed

$ node scripts/test-phase2.mjs
17/17 checks passed
```

| Suite | Passed | Total |
|---|---:|---:|
| Unit | 30 | 30 |
| Smoke | 22 | 22 |
| Phase 2 | 17 | 17 |
| **Total** | **69** | **69** |

### Compile proof (audit finding B)

```
$ npx tsc -p tmp/spike2/compile/tsconfig.json
(no output — exit 0)          # corrected declarations: all four compile

$ npx tsc -p tmp/spike2/compile/bad/tsconfig.json
tmp/spike2/compile/bad/manifest-bad.ts(7,3): error TS2769: No overload matches this call.
  The last overload gave the following error.
    Type '"session"' is not assignable to type '"task"'.      # original §2.3, reproduced
```

### YAML registry check (owner decision 5)

```
$ npm view yaml@2.8.1 version license dist-tags
version = '2.8.1'
license = 'ISC'
dist-tags = { next: '3.0.0-2', latest: '2.9.1' }

$ npm view yaml@2.8.1
yaml@2.8.1 | ISC | deps: none | versions: 105
unpackedSize: 683.0 kB
```

**Reported:** version **2.8.1 exists**; licence **ISC**; **no dependencies**.
**Licence compatibility with AGPLv3 distribution:** compatible — ISC is permissive and
imposes no copyleft, so it adds no obligation to an AGPLv3 work and its notice can be
preserved alongside it. Not installed yet (Step 3).

### Latency recount (audit finding 6 — the 15-vs-9 error)

Recomputed from every Gate 1 `*.metrics.json`, filtered to `asai/gpt-6.1-sol` with
`payload.imageCount === 1`:

```
n=31  min=18.089  p50=43.754  p90=74.578  p95=83.630  max=88.771
> 40 s : 18 of 31  → thinking levels: ['high']
> 60 s :  9 of 31  → thinking levels: ['high']
slowest call ≤ 40 s: 39.694 s
```

**9 of 31 exceed 60 s, 18 of 31 exceed 40 s, and every call above 40 s was `high`.**
The audit's "15 of 31" was the >45 s count; that error is corrected in three places.

### Confidence recount (audit finding 8)

```
page confidence : n=31  min=0.92  max=0.99
block confidence: n=135 min=0.90  max=1.00
```

### Token medians (audit finding 11)

```
n=31 image calls: input median 6898, output median 1410
```

The earlier 1357.5 came from the 32-call set including the 340-token native call.

### Text-run recount (audit finding 9)

Every page of all four papers (95 pages):

| File | Pages | Digital pages | Scanned pages | Digital runs | Scanned runs |
|---|---:|---:|---:|---|---|
| Biologi K2 Set 1 | 29 | 0 | 29 | — | 0–2 |
| Biologi K2 Skema | 29 | 29 | 0 | **72–290** | — |
| Johor Muar Sejarah K2 | 12 | 0 | 12 | — | 0–2 |
| Johor PG Sejarah K1&K2 Skema | 25 | 0 | 25 | — | 0–2 |

Minimum digital is **72** (not 27); threshold 20 sits in a band of 70.

---

## 2. Task A — memory measurement

Throwaway probe `tmp/spike2/mem/` (Electron + separate PDF.js instance, one page at a
time, 1600 px long edge, `page.cleanup()` per page, canvas zeroed and removed, PNG
encoded then released). Renderer RSS read from `/proc/<pid>/status` for the renderer
process family by unique `--user-data-dir` — **the same method as
`scripts/measure-viewer.mjs`**. `sandbox: true`, `contextIsolation: true`,
`nodeIntegration: false`.

### Real papers, GPU enabled (app default)

| Source | Pages | Baseline | **Peak** | Final | Peak JS heap |
|---|---:|---:|---:|---:|---:|
| Biologi question (scanned) | 29 | 306.5 MiB | **346.7 MiB** | 268.5 MiB | 125.9 MiB |
| Biologi scheme (digital) | 29 | 172.7 MiB | **187.5 MiB** | 163.9 MiB | 18.2 MiB |
| Sejarah question (scanned) | 12 | 192.1 MiB | **246.1 MiB** | 246.1 MiB | 57.7 MiB |
| Sejarah K1/K2 scheme (scanned) | 25 | 250.8 MiB | **316.3 MiB** | 316.3 MiB | 108.3 MiB |

Per-page samples, Biologi question, every 10 pages: `341.7 → 346.7 → 268.5` MiB.

**Comparison with Phase 2's 324.9–328.0 MiB cleaned band:** the largest real-paper peak
(346.7 MiB) is **+18.7 MiB (+5.8%)** above the top of that band, and RSS returns to
268.5 MiB, i.e. **below** the band. Different workload: one page at a time, no
virtualised scroll, no second viewer.

### 40-page fixtures

| Fixture | Pages | Baseline | **Peak** | Final | Peak JS heap |
|---|---:|---:|---:|---:|---:|
| `40-text.pdf` | 40 | 122.8 MiB | **158.2 MiB** | 158.2 MiB | 7.9 MiB |
| `40-scan.pdf` (73.9 MiB scans) | 40 | 1005.3 MiB | **1150.4 MiB** | 574.7 MiB | 770.5 MiB |

The **1150.4 MiB** peak is reported, not hidden. It is the synthetic stress fixture,
not the owner's material; the peak is JS-heap decoded image data (770.5 MiB) and RSS
falls to 574.7 MiB when the document image cache is released. With GPU disabled:
1113.0 MiB (vs 1150.4) on `40-scan`, 142.1 MiB (vs 158.2) on `40-text`.

**Diagnostic that changed the conclusion.** An early run with the GPU **disabled**
appeared to grow monotonically to **832.3 MiB**. A control rendering **one page 25
times** grew **+237.9 MiB**, proving the growth was per-render software-compositing
allocation, not retained page data. GPU enabled — the app's real configuration —
peaks at 346.7 MiB and returns to 268.5 MiB.

**No target invented.** §4A.11's dropped 500 MiB figure is not reintroduced.

### Discovered problem: `imageBytesCap` is too low

| Source | Max encoded page | Pages over 1 500 000 B |
|---|---:|---:|
| Biologi question (real) | 875 208 B | 0 |
| Sejarah K1/K2 scheme (real) | 446 110 B | 0 |
| Biologi scheme (real) | 217 226 B | 0 |
| `40-text.pdf` | 32 603 B | 0 |
| **`40-scan.pdf`** | **1 742 334 B** | **all sampled** |

The 1 500 000 B cap would **reject every page** of a paper shaped like `40-scan`.
Flagged for an owner decision; not silently changed.

---

## 3. Task B — `AnalysisManifest` compiles

Original declaration (session scope with `history`/`fork`, no `initial`) reproduced the
audit's `TS2769` exactly. Corrected declaration — session scope, **no** history/fork,
`initial()` present — compiles clean. Both outputs are in §1 above and in contract
§19.1.

---

## 4. Task C — contract additions

| Added | Section |
|---|---|
| Harness lifecycle: close-before-delete ordering, double-open guard, `analysis:harnessState`/`analysis:closeHarness`, error path, EBUSY test, original-file byte-identical | §16b |
| Pairing verification (set equality of question ids, selected pages only, non-blocking notification) | §16c |
| Question-to-scheme drift flagging (4 flag kinds, per unit, yellow marker, never reconciles) | §16d |
| Role prompt loading + user-copy shadowing (`<userData>/agents/vision.md` wins, bundled fallback, fresh read, `promptHash` recorded) | §16e |
| Per-slot page range (`PageRangeSpec`, validation, stale-on-change, K1 skipped) | §16f |
| Pre-analysis confirm dialog (counts, range, model, cost/"cost unknown", Start/Not now, en+ms) | §16g |
| Full `PageAnalysis` field list — no `/* … */`, including `promptHash`, `promptSource`, `modelId`, `providerId`, `renderSettings`, `requestSettings`, `usage`, `latencyMs`, `attempts`, `error` | §2.1 |

---

## 5. Task D — every audit number corrected

| Audit item | Was | Now |
|---|---|---|
| 6. 60 s failures | 15 of 31 | **9 of 31** (18 of 31 > 40 s) |
| 5. channel count | 12 invokable + 1 push | **11 invokable + 1 push** |
| 7 / 18. re-sent | "4 pages re-sent" vs a 3-item list | **6 pages, 7 calls, 1 re-paid**; "unfinished" not "re-sent" |
| 8. confidence | page 0.93–0.99, block 0.95–0.99 | page **0.92–0.99**, block **0.90–1.00** |
| 10. size ratio | 1.55× (cross-page) | **1.48× same page** (670.7 / 453.6) |
| 11. token medians | 6898 / 1357 (mixed samples) | **6898 / 1410**, both n=31 |
| 9. text runs | "digital ≥ 27" | **digital 72–290** over 95 pages |
| 12. zoom reference | `#applyScale` | **`#measure()`** |
| 17. encode API | `canvas.convertToBlob` | **`OffscreenCanvas.convertToBlob` / `HTMLCanvasElement.toBlob`** |
| 1 / 2. attribution | both quotes attributed to the brief | **"34–42 s" from the owner's Gate 2 start message**; the overlay "sibling" wording is derived from code, not quoted |
| 13. assertions | "pinned in §6", "six" of seven | **§19.2**, seven rows |
| 19. i18n tense | keys described as existing | **present tense corrected**; `analysis.icon.*` claim removed |
| 3. `AnalysisManifest` | did not compile | compiles (§19.1) |
| 14. decisions status | "not started" | **"contract awaiting approval"** + §15b |

---

## 6. Commits

```
fdac9b1  docs: phase3 step 2 contract (spike, durable facts, ipc, config)
3990f03  docs: record gate 2 commit hash
0f22823  docs: correct gate 2 commit hash after fixup squash
8a7dda7  docs: record gate 2 commit hashes in the report
<fix>    docs: gate 2 fix — owner decisions, audit corrections, memory measurement
```

The earlier history contains a self-correction: `3990f03` recorded `ece6742`, a hash
that a subsequent `--fixup` squash invalidated, and `0f22823` corrected it. Disclosed
rather than tidied away.

---

## 7. Not done / could not test (plain list)

1. **No feature code.** No Harness in `src/`, no pipeline, no parser, no IPC, no
   overlay, no session screen, no icon, no confirm dialog.
2. **`src/` untouched in this fix**, including `src/shared` — payload types are still a
   Markdown design, not code.
3. **`roleOverrides` still not implemented** — specified only.
4. **`resources/schemas/*.md` still 0 bytes; `resources/agents/` still absent.** The
   prompt-loading contract (§16e) has no file to load.
5. **No YAML parser written or tested**, including the non-SPM "Part I / Part II"
   proof. `yaml@2.8.1` chosen and verified but **not installed**.
6. **Analysis i18n keys not added.** `analysis.confirm.*`, `analysis.model.slow` and the
   error-taxonomy keys are required by contract and absent from code (Step 4).
7. **Memory measured on the rasteriser shape, not the real pipeline**, which does not
   exist yet. Same PDF.js API and same RSS method as Phase 2, but not the product path.
8. **No 10-pass leak test.** One run per fixture; the two-sweep runs were diagnostic.
9. **`timeoutMs` changed to 60 s by owner decision.** It will kill 29% of measured
   `high`-thinking calls. Not re-litigated; Gate 5 must measure the real timeout share
   and marks/bold recall at medium vs high.
10. **No model call in this gate.** All latency figures are re-read from Gate 1.
11. **EBUSY deletion test specified, not run** — needs the Harness.
12. **Pairing verification and drift flagging contracted, not built.**
13. **Windows untested.**
14. **Kill test remains a spike with a simulated call.**
15. **No whole-paper analysis** (2 pages per paper).
16. **`<u>` detection unbuilt.**
17. **`imageBytesCap` known wrong for true scans** and left unchanged pending the
    owner's decision.
18. **`fixtures/` is gitignored**, so `test:phase2` needs `npm run fixtures` on a fresh
    clone.

---

## 8. One item for the owner

`imageBytesCap` = 1 500 000 B cannot hold a true full-page scan: the synthetic
`40-scan` fixture renders **1 742 334 B** pages. Options for Step 3: raise the cap to
~2 500 000, or make it scale with resolution. Nothing is changed until the owner says.
