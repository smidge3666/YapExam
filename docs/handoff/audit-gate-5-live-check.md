# Gate 5 §43 — Independent four-input source audit

## Review

**Disposition: BLOCK-FULL.** All four medium inputs committed on their first attempt, but two material source checks failed. The accepted Biologi question `(c)` fragment omits its own diagram and introductory text. The Biologi scheme preserves the printed one-mark value for `(c)(i)` but assigns it to the whole `1(c)` unit as its maximum. Neither result can unlock the 94-page stage. No acceptance receipt was issued.

**Scope:** User-run four-input check; supplied candidate `4e0fda2`, supplied execution checkout tip `b1f79f7`. I opened the four frozen page-2 renders and `pilot-ledger.json` under `tmp/gate-5/credential-restart/pilot/gold/` before inspecting the live output. I cross-checked the relevant full-source ledger entries and the Biologi scheme continuation. I then scored the committed pages and stitched units, using the existing accepted-box illustrations only to cross-check the rectangles in the export. I did not run the app or tests, use the network, inspect profiles or keys, send requests, or modify any files.

### Confirmed meets — collection and source evidence

`C` below is `tmp/gate-5/source-corrections/campaign/check/`; `R` is `C/live/committed-pages.private.json`.

`C/approval.json:2–41,277–298` names physical page **2** in both slots of both pairs, with `asai/gpt-6.1-sol` at `medium`, a stage cap of 12 and a per-fingerprint cap of 3. All four journaled tuples (fingerprint, label, effort) match the allowlist. `C/live/attempts.jsonl:1–9` records **4/12 attempts**, one per input, four HTTP 200 header events, and no retries or aborts. The two terminal runs exported **4/4 committed pages**, separately establishing completion. The historical pilot journal still contains ten attempt rows, separate from this check’s **4/294** new-campaign count. The reported caller latencies, in the order below, were **23,861 / 10,583 / 20,207 / 36,577 ms**. The two Sejarah completions do not test the 36-page timeout criterion.

| Input — physical page 2 | Printed page | Confirmed source results |
|---|---:|---|
| Biologi question · vision | 3 | No printed Arabic parent or section heading; `(b)` and the `(c)` family correctly remain unresolved and `unspecified`. There are two answerable units, with `(i)` nested in the second and no separate Roman unit. Allocations are **2** and **1**, with the English duplicates retained but not counted twice. The 1 applies to the selected `(i)` fragment, not the entire `(c)` family. Figure ownership and enclosure fail below. `R:27–163,349–475`. |
| Biologi scheme · native/digital | 1 | `BAHAGIAN A` → `A`. Native `numberSources` cite the actual `SOALAN 1` heading and the local letter labels, yielding `1(a)`, `1(b)`, `1(c)`, with `(i)` under `1(c)`. The **3/3 printed maximum values** are **2, 2, 1**, and the **5/5 criterion values** are **1 + 1**, **1 + 1**, **1**. The last maximum has the wrong scope, described below. `R:167–347,477–673`. |
| Sejarah question · vision | 2 | `Bahagian A` → `A`. `1(a)` and `1(b)` carry **2** and **4**; `i)/ii)` are response-entry labels, not Roman children. The Melaka/Parameswara paragraph is one linked text stimulus, referenced by both units, not a standalone answerable `1`. `R:701–833,1052–1158`. |
| Sejarah scheme · vision | 1 | `BAHAGIAN A` → `A`. `SOALAN 1` supports `1(a)` and `1(b)`. `1(a)` retains two one-mark criteria, `[Mana-mana 2 x 1]` separately as selection count **2**, and the explicit maximum **2**. `1(b)` retains all **15** printed one-mark criteria, F1 through H4a in source order, with **no maximum on this page**. Neither the question’s 4 nor the sum 15 is substituted. The answer-list `(i)/(ii)` and F/H labels create no extra units. The written-laws introduction is retained separately and linked, not promoted to a question. `R:835–1047,1160–1402`. |

**Totals.** The Sejarah question retains `[ 40 markah ]` as an unnumbered section-total observation, not as a question unit. The selected allocations sum to **6**; comparing them to **40** for all of Bahagian A is **not comparable**, not a mismatch or verification. The Biologi question’s visible allocations sum to **3** and the Biologi scheme’s visible maximum cells sum to **5**; neither is a printed aggregate or a like-for-like pair comparison. The Sejarah scheme’s **17** criterion observations are not an aggregate maximum. This is a source-scope assessment, not a claim that the export includes a rendered totals verdict. See `R:714–738` and `docs/phase3-contract.md:1453–1469`.

**Genuine stem disagreement.** Sejarah question `1(a)` asks for two characteristics of the Melaka nation-state; scheme `1(a)` asks for two written laws. Question `1(b)` asks the student to substantiate the excellence of Melaka’s administration; scheme `1(b)` asks about the contents of the laws named in `1(a)`. Both versions are preserved in their respective transcripts (`R:714,847`). Empty structural `drift` arrays do **not** mean the stems agree: that comparison checks identities, comparable marks and section tags, not semantic equivalence. There is no false standalone-stimulus drift in this check.

**Body anchors.** Biologi scheme has **2/2** frozen body-bold spans (`dua`, `two`); Sejarah scheme has **3/3** (the two instruction stems and the bold `Hukum Kanun Melaka` subheading, distinct from the plain answer entry of the same wording). No extra body-bold span was identified after excluding headings, numeric mark cells and row identifiers. Neither scheme page exercises body underline recall. The narrower anchor check is not a verbatim transcript certification: native line breaks and punctuation spacing differ, and the Sejarah H2b transcript regularises the printed `Tememnggung` to `Temenggung`. These do not change the rubric or resolve the genuine stem disagreement. The older Cyrillic-initial selection-label error is not present here (`R:183,847,893–895`).

### Actual accepted fragment geometry

Rectangles below are **`units[].fragments[].box`**, not source rectangles or figure metadata. The question rows are normalised `(x, y, width, height)`, rounded for display. I checked whether each rectangle covers the intended printed content, not whether it clears an IoU threshold against the approximate gold. The renderer does not draw scheme fragments or `null` boxes (`src/app/renderer/pdf/overlay-evidence.ts:73–82`).

| Question fragment | Accepted rectangle | Visual result |
|---|---|---|
| Biologi `(b)` | `(.113, .067, .348, .034)` | **Meets.** Covers both prompt lines; excludes dotted answer lines and distant marks. `R:355–383`. |
| Biologi `(c)` family with `(i)` | `(.159, .654, .575, .035)` | **Misses.** Covers only the final bilingual `(i)` prompt. The `(c)` introduction, plant, caption and bilingual “Based on Diagram 1.2” lead-in are all outside. `R:416–444`. |
| Sejarah `1(a)` | `(.178, .222, .529, .015)` | **Meets.** Tight around the stem; excludes the shared paragraph, `i)/ii)` and the answer lines. `R:1056–1084`. |
| Sejarah `1(b)` | `(.178, .352, .685, .042)` | **Meets.** Encloses the complete prompt, including `Buktikan pernyataan tersebut.`; excludes the writing area and distant marks. `R:1110–1138`. |

**3/4 question fragments meet source geometry.** All four boxes are non-null in this run; the Biologi miss is **incomplete coverage**, not a recurrence of the previous null parent box. Scheme geometry was diagnostic only: the native fragments follow the three corresponding row bodies at approximately `(79.50,197.90,228.10,149.94)`, `(79.20,377.78,362.76,177.62)` and `(79.50,599.08,373.79,122.42)` PDF points, with tight text edges and the separate marks columns outside. The Sejarah scheme’s two normalised fragments `(.089,.208,.819,.080)` and `(.083,.297,.783,.499)` follow their rubric rows and exclude the separate introduction. None of these five scheme boxes is a rendered question overlay (`R:481–642,1164–1269`).

### Material blockers

1. **P0 — Biologi `(c)` loses its own figure and lead-in from the accepted overlay.** The frozen render and `full-gold/biologi-question-ledger.json:131–143` identify Diagram 1.2 as specific to the `(c)` family, not shared with `(b)` or any other family. The export detects the figure and caption but classifies the parent introduction as `stim-1` and marks `fig-1` as `shared: true`. The stitched question has `stimulusRefs: ["stim-1"]`, no `figureRefs`, and only the `(i)` rectangle (`R:72–133,412–474`). This contradicts the own-figure rule in `master-spec.md` §4A.33 and `resources/agents/vision.md:34–57`. **Smallest corrective direction:** keep the unresolved family and child mark, attach the intro and figure to that family, and verify the resulting **accepted** box encloses them without including the answer line. Drawing raw rectangles would not correct the evidence.

2. **P0 — Biologi scheme promotes the `(i)` maximum into a parent maximum.** The far-right one-mark cell is in the `(i)` row, not a `(c)` aggregate. The frozen full-source ledger explicitly scopes it to `(i)` (`full-gold/biologi-scheme-ledger.json:90–105`), and the continuation on physical page 3 visibly gives `(ii)` a separate one-mark cell before the table closes. The committed block puts `obs:i:136` (`maximum: 1`) on `number: "1(c)"`; the accepted mark likewise has `printedNumber: "1(c)"`, even though `(i)` appears in `romanChildren` (`R:276–313,613–671`). This is not just a display label: `src/app/main/analysis/pairing.ts:108–147` treats a maximum on a block whose number equals the canonical parent as an **own**, comparable parent value. The current selection does not demonstrate a false paired mark comparison, but the evidence already asserts the wrong scope. **Smallest corrective direction:** preserve the `(i)` scope of the printed maximum through normalisation and pairing while retaining one stitched `1(c)` unit. Do not infer a whole-family maximum from the partial page.

### Evidence binding and limits

Exact SHA-256 values **recorded by the collector** in `C/finished:6–9`:

| Artifact | SHA-256 |
|---|---|
| `C/approval.json` | `5b8c71f62b4a3fdda13dfabaac5c9d3b54cb1d1174f7857e3358ec6e433e4051` |
| `C/live/attempts.jsonl` | `cb8969873f0e79b9ef66ba3967bdf130a8d589db3ed01490cae5f91a8d3a50ed` |
| `C/live/committed-pages.private.json` | `ea8ce628edd39bb06bcaafb3e3a8df11a1846d4b611eeb89f9bd89be89582944` |

I matched the approval digest to `campaign-admission/check/prepared`, the two exported run IDs to their anchored `.run` records, and the four journal entries to the approval. The collector checks the approval hash before launch and computes the other two file hashes at close (`scripts/gate-5-campaign.mjs:290–299,331–336`). **Independent byte-level rehashing was not available with this review’s read-only tools.** These values identify the retained collection but are not independently recomputed digests. A read-only `sha256sum` of the three named files is still needed to close that provenance check; a match would not alter the source verdict. The Git tips above are supplied identifiers, not an independently verified committed range.

**Merge verdict: BLOCK — BLOCK-FULL.** Retain the frozen truth, output and journals as collected. This is not full-paper source or pairing acceptance, the 36-page timeout result, a viewer or heap acceptance result, or the owner’s Gate 5 verdict. It authorizes no further requests.