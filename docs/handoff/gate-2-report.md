# Gate 2 report — CONTRACT (Step 2 of 7)

**Status: contract produced, awaiting owner approval. Step 3 NOT started.**

The contract of record is [`docs/phase3-contract.md`](../phase3-contract.md). This
report is the evidence: commands, outputs, counts and hashes, plus a plain list of
what was not done.

No feature code was written. Throwaway spikes live in gitignored `tmp/spike2/`.
`src/` was not modified.

---

## 1. Commands run, with output

### Validation (all three, required by AGENTS.MD)

```
$ npm test
 Test Files  3 passed (3)
      Tests  30 passed (30)
   Duration  418ms

$ npm run typecheck
> tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.web.json --noEmit
(no output, exit 0)

$ npm run build
✓ 42 modules transformed.
out/renderer/assets/index-7gYvNxGT.js  1,619.44 kB
✓ built in 2.51s
pdf-assets copied to .../src/app/renderer/public/pdf-assets
(exit 0)
```

### The two integration suites (question 3 asked for all three)

```
$ node scripts/smoke.mjs
22/22 checks passed

$ npm run fixtures            # fixtures/ was absent and gitignored
fixtures/40-text.pdf  133 KiB
fixtures/40-scan.pdf  73.9 MiB

$ node scripts/test-phase2.mjs
17/17 checks passed
```

| Suite | Passed | Total |
|---|---:|---:|
| Unit (`npm test`) | 30 | 30 |
| Smoke | 22 | 22 |
| Phase 2 | 17 | 17 |
| **Total** | **69** | **69** |

### Per-page Task crash behaviour

```
$ SPIKE_PAGES=8 SPIKE_CALL_MS=100 node tmp/spike2/task.mjs write tmp/spike2/db5/s.sqlite 3
(bash) Killed — exit 137
$ cat tmp/spike2/db5/s.sqlite.before.json
{ "settledPage": "p3", "settledState": "terminal",
  "committedBefore": ["p1","p2","p3"], "modelCallsBefore": 3 }

$ SPIKE_PAGES=8 SPIKE_CALL_MS=100 node tmp/spike2/task.mjs resume tmp/spike2/db5/s.sqlite
case-between.json:
  committedBefore : ['p1','p2','p3']
  modelCallsBefore: 3
  pagesReSentOnResume: ['p4','p5','p6','p7','p8']
  modelCallsAfter : 8
  per-page calls  : {'p1':1,'p2':1,'p3':1,'p4':1,'p5':1,'p6':1,'p7':1,'p8':1}
  maxCallsAnyPage : 1
```

```
$ SPIKE_PAGES=6 SPIKE_CALL_MS=100 SPIKE_KILL_IN_CALL=p4 node tmp/spike2/task.mjs write tmp/spike2/db4/s.sqlite
(bash) Killed — exit 137   # killed INSIDE p4's model call, after memo, before commit

$ SPIKE_PAGES=6 SPIKE_CALL_MS=100 node tmp/spike2/task.mjs resume tmp/spike2/db4/s.sqlite
case-in-call.json:
  committedBefore : ['p1','p2','p3']   calls: [1,1,1]
  modelCallsBefore: 3
  pagesReSentOnResume: ['p4','p5','p6']
  modelCallsAfter : 7
  per-page calls  : {'p1':1,'p2':1,'p3':1,'p4':1,'p5':1,'p6':1}
  maxCallsAnyPage : 1
```

**6 pages cost 7 model calls** after a crash inside a call. The one extra call is the
in-flight page. This is rule 17's permitted ceiling, measured, not asserted as
exactly-once.

### Renderer → main bitmap transfer

```
$ node_modules/.bin/electron tmp/spike2/ipc/main.cjs
{"bytes":65536, "roundTripMs":2.6, "received":65536}
{"bytes":98304, "roundTripMs":0.9, "received":98304}
{"bytes":225280,"roundTripMs":1.6, "received":225280}
{"bytes":460800,"roundTripMs":2.8, "received":460800}
{"bytes":716800,"roundTripMs":6.4, "received":716800}
```
`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` — unchanged.

### Thinking-level timing (question 2)

```
$ SPIKE_PAGE=tmp/probe/out/bioq-subparts-hi-03.png \
  node_modules/.bin/electron tmp/probe/getkey3.mjs tmp/spike2/timeit.mjs medium time-med-p3
{"level":"medium","payload":{"model":"asai/gpt-6.1-sol","reasoning_effort":"medium"},
 "status":200,"seconds":22.062,"usage":{"prompt_tokens":8063,"completion_tokens":775},
 "costReported":false}

$ ... timeit.mjs low time-low-p3
{"level":"low","payload":{"model":"asai/gpt-6.1-sol","reasoning_effort":"low"},
 "status":200,"seconds":25.903,"usage":{"prompt_tokens":8063,"completion_tokens":864},
 "costReported":false}

$ SPIKE_PAGE=tmp/probe/out/bios-p2-hi-02.png ... timeit.mjs medium time-med-bios-p2
{"level":"medium","payload":{"model":"asai/gpt-6.1-sol","reasoning_effort":"medium"},
 "status":200,"seconds":40.943,"usage":{"prompt_tokens":7943,"completion_tokens":1667},
 "costReported":false}
```

Marks still correct at every level: `1(c)=1, 2(a)=2` on the question page;
`maximum 2/2/1 + criterion 1+1/1+1/1` on the scheme page.

### Digital/scanned page test

```
$ node tmp/spike2/digitest.mjs
 file                                        page  chars  showText  imageOps
 2026 Selangor Biologi K2 Skema.pdf          1     248    72        1
 2026 Selangor Biologi K2 Skema.pdf          2     665    201       0
 2026 Selangor Biologi K2 Skema.pdf          5     761    217       0
 2026 Selangor Biologi K2 Skema.pdf          14    915    179       0
 2026 Selangor Biologi K2 Skema.pdf          25    448    132       1
 2026 Selangor Biologi K2 Set 1.pdf          1     0      0         1
 2026 Selangor Biologi K2 Set 1.pdf          22    42     2         2
 2026 Selangor Biologi K2 Set 1.pdf          27    42     2         2
 2026 Selangor Biologi K2 Set 1.pdf          3     0      0         1
 2026 Johor Muar Sejarah K2.pdf              1     42     2         2
 2026 Johor Muar Sejarah K2.pdf              6     42     2         2
 2026 Johor Muar Sejarah K2.pdf              2     0      0         1
 2026 Johor Muar Sejarah K2.pdf              5     0      0         1
 2026 Johor PG Sejarah K1 & K2 Skema.pdf     1     42     2         2
 2026 Johor PG Sejarah K1 & K2 Skema.pdf     6     0      0         1
 2026 Johor PG Sejarah K1 & K2 Skema.pdf     3     0      0         1
```

A **character-count** test misclassifies 4 pages: the "Join SPM Study Group" watermark
gives 42 chars on scanned pages. A **text-run (`showText`) count** separates them
cleanly — digital **72–217** runs, scanned **0–2** runs. Threshold set at 20.

### Latency distribution used for the timeout (question for owner)

Computed from every Gate 1 `*.metrics.json` for the configured vision model, image
calls only (n=31):

```
min=18.089  p50=43.754  p90=74.578  p95=83.630  max=88.771
calls in 34-42 s: 6 of 31
calls > 45 s     : 15 of 31
calls > 60 s     : 9 of 31
```

---

## 2. Gate 2 questions — direct answers

### 1. Which path produced the Gate 1 bold results? Does the native path call a model for structure?

**Native font data produced the bold.** `tmp/probe/raw/bios-p2.native-marked.md`
contains `<b>dua</b>` and `<b>two</b>` — the two audited Biologi anchors — derived
from the embedded font name `BCDFEE+TimesNewRomanPS-BoldMT`. No model is involved in
deciding bold. Underline spans found: **0** (underlining is a drawing operator, not a
font property; `<u>` detection is unbuilt).

**Yes, the native path calls a model — for structure only, with no image.**
`closure-native-bios-p2.metrics.json`: `imageCount: 0`, `asai/gpt-6.1-sol` at
`reasoning_effort: high`, **12.356 s**, 7625 in / 340 out tokens. Output is ID-only
(`bodyItemIds`/`markItemIds`/`totalItemIds`/`sectionItemIds`), which the shared host
normaliser converts to the same `PageAnalysis` shape.

### 2. Lower thinking level: seconds and correctness

| Level | Page | Seconds | Marks correct? |
|---|---|---:|---|
| high (Gate 1 baseline) | bioq-subparts p3 | 46.626 | ✔ |
| **medium** | bioq-subparts p3 | **22.062** | ✔ 1(c)=1, 2(a)=2 |
| **low** | bioq-subparts p3 | **25.903** | ✔ 1(c)=1, 2(a)=2 |
| high (Gate 1 baseline) | bios-p2 scheme | 54.546 | ✔ max 2/2/1 |
| **medium** | bios-p2 scheme | **40.943** | ✔ max 2/2/1, criterion 1+1/1+1/1 |

Medium was **2.1× faster** than high on the question page and **1.33×** faster on the
scheme page, with identical scored marks. One reported difference: at medium the
scheme page **omitted bold on the header `SOALAN 1`**; both audited **body** anchors
(`dua`, `two`) were kept. Header styling is out of scope by owner decision (v4.3), so
the acceptance criterion is unaffected.

**The default comes from the role setting, not code.** The config module contains no
thinking level; it resolves from `roleOverrides.vision?.thinking ?? roleRouting.vision.thinking`
at invocation. The owner's saved `high` was not changed.

### 3. Suite counts

30 unit · 22 smoke · 17 Phase 2 = **69 passed, 0 failed**.

### 4. Hazard added to `decisions.md` §17

Added as hazard 8, with line numbers: `controller.ts:395` (`#render`) and
`controller.ts:508` (`#release`) both call `record.canvasHost.replaceChildren()`, and
`#release` zeroes the canvas backing store. The overlay must be a sibling of
`canvasHost` (a child of `div.pdf-page`, beside `div.pdf-page-inner`), never inside it.

---

## 3. Numbers asserted in the contract

| Claim | Number |
|---|---|
| Config `timeoutMs` | 600 000 ms = 6.8× observed max 88.771 s |
| Config `renderLongEdgePx` | 1600 (fastest of 1024/1600/2048; tied 2048 on all criteria) |
| 2048 cost vs 1600 | +23% time, 1.55× bytes, no measured quality gain |
| Config `imageBytesCap` | 1 500 000 = 3.3× largest measured render (453.6 KiB) |
| Config `digitalTextRunMin` | 20, in the empty band 2…72 |
| Config `retryCap` / backoff | 2 retries; 2 s + 4 s = 6 s = 14% of one p50 page |
| Config `lowConfidenceThreshold` | 0.80, below every accepted page (0.93–0.99) |
| IPC cost at 700 KiB | 6.4 ms = 0.015% of a 43.8 s page |
| Biologi pair estimate | 58 calls → p50 42.3 min, p95 80.8 min |
| Documents declared | 4 (`PageAnalysis`, `RunState`, `AnalysisManifest`, `QuestionUnit`) |
| IPC channels added | 12 invokable + **1 new push** (`analysis:progress`) |

---

## 4. What I did NOT do / could not test

1. **No feature code.** No Harness in `src/`, no analysis pipeline, no schema parser,
   no IPC implementation, no overlay, no session screen, no explorer icon.
2. **`roleOverrides` not implemented.** Specified in contract §14 only; not added to
   `SubjectSettings`, the store, or the UI.
3. **`resources/schemas/*.md` remain 0 bytes** and `resources/agents/` still does not
   exist (hazard 4). The parser spec has no real input; the prompt loader has no file.
4. **No YAML parser written or tested**, including the required non-SPM
   "Part I / Part II" proof. Specified only.
5. **The "34-42 s per page" figure in the brief is contradicted by the Gate 1 data.**
   That range is 6 of 31 image calls; p50 is 43.754 s, p95 83.630 s, max 88.771 s. The
   timeout was therefore justified from the distribution (600 s), not the range.
   **This needs an owner decision** — it is not something I should settle alone.
6. **Kill test simulated the model call** (a 100 ms timer), not a real model call in a
   real Electron Harness. Real-SIGKILL-mid-model-call is Step 5's gate.
7. **Whole-paper analysis not run.** 2 pages per paper, as in Gate 1.
8. **`<u>` detection unbuilt and unmeasured** in scheme bodies, on both paths.
9. **Native structure cost modelled, not measured per paper.** One call measured
   (12.356 s); "one call per digital page" is an extrapolation.
10. **Thinking-level sweep is 3 calls on 2 pages**, not a level study.
11. **Windows PDF-handle behaviour untested** (as in Phase 2).
12. **`fixtures/` was absent** (gitignored) and had to be regenerated to run the
    Phase 2 suite. A fresh clone cannot run `test:phase2` without `npm run fixtures`.
13. **`low_confidence` is specified as a warning, not a retry** — my reading of the
    brief's "low confidence" error-taxonomy item. Flagged as assumption 2 in the
    contract; the brief lists it under errors "each = toast AND log line", which the
    design satisfies, but the recovery differs from other errors.
14. **YAML dependency is a proposal (`yaml@2.8.1`), not an owner decision**
    (decisions.md §16 still lists it open).
15. **Six spike failures are recorded, not hidden**: unregistered task definitions
    (`missing_task`), missing `resume()`, `task.state.pageKey` vs
    `task.state.checkpoint.pageKey`, missing `onReport`, conversation-doc owner ID,
    and unordered concurrency when tasks are created in one commit. All six are
    pinned as Step-3 assertions in contract §1.

---

## 5. One thing I want the owner's ruling on before Step 3

The contract sets `timeoutMs` to **600 s** because the measured n=31 distribution has
p95 **83.6 s** and max **88.8 s**, and a 60 s timeout would have failed **15 of 31**
measured calls. The brief's "above the measured 34-42 s per page" is satisfied but
understates the real tail. Two questions:

1. Is 600 s accepted, or should the owner cap it lower with a "slow endpoint" warning?
2. Should the estimate shown to the user use p50 only (42.3 min for the Biologi pair)
   or the p50–p95 range (42.3–80.8 min)?

Everything else in the contract is a decision I can defend from measurement.

---

## 6. Commit

```
fdac9b1  docs: phase3 step 2 contract (spike, durable facts, IPC, config)
3990f03  docs: record gate 2 commit hash
0f22823  docs: correct gate 2 commit hash after fixup squash
```

Files: `docs/phase3-contract.md` (new), `docs/handoff/gate-2-report.md` (new),
`docs/phase3-progress.md`, `docs/handoff/decisions.md` (hazard 8).
No `src/`, no dependency, no CSP change.
