# Gate 3b-ii report — the digital page path

**Date:** 2026-11-21
**Gate:** 3b-ii only. No UI, no overlay, no stitching, no pairing, no paid model call.
**Starting tip:** `105f9d9547a21df69d93b023bf2059412ba0f665` — verified with `git cat-file -t`
(`commit`) and `git rev-parse HEAD` before any work, as the prompt requires. Direct child of
nothing else changed; `git log -10` showed the reviewed Gate 3b-i round-7 commit on top.
**Ending tip:** read `git log -1`. This report contains no self-referential hash.
**Paid model calls this gate: 0.** Every call in every test goes to an injected fake caller
or a pure function; nothing opened a socket, and no provider credential was read.
**Prompt of record verified:** `docs/handoff/prompts/gate-3b-ii-implementor.md`,
sha256 `1c95304a55c33abb2a80469c7ba48febfa10d6f09dde810480a5bfc4e5966a92` — matches the
pointer the reviewer sent.

**Evidence classes:** **[V]** a deterministic test or repeatable command I ran; **[I]** by
inspection only; **[N]** not done.

> **Round 3 (this file, §13) is the current state.** Round 2 (§12) closed five blocking areas
> from the review of `27334a5`; round 3 closes the four the re-review of `cdc08ae` reproduced —
> measurement teardown and identity, readable printed marks, the PDF.js viewport mismatch, and
> the missing production schema loader — plus the stale channel/preload claim. Each section
> records the reproduction first and the test that fails if the fix is undone. Sections above
> are left as written for their round so the reviewer can see what changed.
> Numbers: **531/531** unit across 37 files. **0 paid calls** throughout.

---

## 0. The one-line answer to each thing the prompt asked me to report

| Asked | Answer |
|---|---|
| Route counts / evidence by test PDF and page | **29/29** pages of the digital Biologi scheme route `digital`; **66/66** pages of the three scanned papers route `vision`. Per-file: Biologi scheme 29 digital / 0 vision, Biologi question 0/29, Sejarah K2 question 0/12, Sejarah K1+K2 scheme 0/25. §2 |
| Native bold found / expected / invented | **148** bold items on **21 of 29** pages, all from resolved font properties; **0 invented** by construction (an unresolvable font is *not* bold). The audited anchors `dua`/`two` on page 2 are found. §3 |
| Underline | **BUILT** for the digital path from drawing operators: **13** candidates out of 682 thin painted paths, all visually confirmed as real bilingual body underlines. **NOT BUILT** for the vision path. §4 |
| Text & position fidelity | Text is the file's `str` values in the file's own order, with only `<b>`/`<u>` wrapping. Boxes are PDF points at scale 1 measured from item transforms; no coordinate is accepted from a model. §5 |
| ID coverage / failure counterexamples | Each of unknown / duplicate / omitted / contradictory IDs is a refusal with its own test and its own counterexample. §6 |
| No image for digital calls | The structure call's input type has **no image field**; a test asserts the recorded call had no image; the broker refuses a bitmap for a digital page; the payload capture shows no image data. §7 |
| Local re-tag tests | 8 tests on one pure function; a committed page's tag re-derives with **zero** model calls and nothing but `sectionTag` changes. Round 2 wires it into `readPage` and proves a reopen makes **no** repeated structure call. §8, §12 C4 |
| Provenance & regression counts | Round 1: **421/421** unit across **30** files. Round 2 (current): **472/472** across **34** files, serial **and** default parallel; 17/17 Phase 2; typecheck PASS; build PASS. §9, §12 |
| Still needs real scans / a real provider / real underlined body | §10 says all of it plainly. |

---

## 1. What was built, and the spec amendments that preceded it (rule 19)

Master spec **v4.9 → v4.10** and `docs/phase3-contract.md` were amended **before** the code
that depends on them. New spec section **§4A.21** records eight clauses; each is also in the
contract with the reasoning:

| Clause | Amendment |
|---|---|
| §4A.17 "both paths emit the same shape" | **Two wire shapes, one normaliser.** The digital producer reads the PDF itself and makes the **structure call** (item IDs and roles only, never transcript/box/mark value/figure text); the vision producer still makes the **§5 transcription call**. Both replies are converted to one `PageAnalysis` by `page-normaliser.ts`. The vision path does **not** make a structure call in this gate — see §10, correction C5 |
| §2.1 `blocks[].box` | Stored boxes are **PDF points, scale 1, top-left origin, page-relative** for the digital path; the vision path stores its 0–1 boxes unchanged in that space, with the frame **named in the type** |
| New `PageAnalysis.pageHeightPt` | A points box is unusable without the page height, and one document here uses **two** heights |
| §6 `digitalTextRunMin` | **Unchanged (20)**; the run counter was fixed and re-measured on all 95 pages |
| New §16j | Structure-call independence: no cross-slot material **and** no mark value; IDs in, IDs out |
| New §16k | `retag` — the local, idempotent re-tag the staleness rule already required |
| New §16l | Native formatting is an **observation**, never a mark fact |
| Underline | Moves from "unbuilt on both paths" to **BUILT on the digital path only**, with its evidence and its one unresolved ambiguity |

Contract edits in the same commit: §2.1 (new fields), §3.3 (both producers, one task shape,
named frames), §4.1 (routing measurement and what the digital path may decide), §5 (pointer to
the structure validator), §9.1 (channel count re-stated: **3b-ii adds no channel**), §16j/§16k/
§16l (new).

**New code, 1 411 lines including the prompt file:**

| File | Lines | What it is |
|---|---:|---|
| `analysis/native-page.ts` | 325 | Pure rules: ruled-line candidate, underline decision, bold detection, page assembly, box union |
| `analysis/native-extract.ts` | 285 | The only PDF.js contact in the digital path: text items + operators → `native-page` |
| `analysis/page-normaliser.ts` | 337 | **The one normaliser both producers feed** (owner §1) |
| `analysis/structure-reply.ts` | 254 | Structure reply parse + the four ID validators |
| `analysis/structure-call.ts` | 94 | The text-only request: digest in, raw reply out |
| `analysis/retag.ts` | 38 | Local re-tagging (§16k) |
| `resources/agents/structure.md` | 78 | The structure role prompt (no prompt text in TypeScript) |

Modified: `analysis-config.ts` (8 new values, each justified), `analysis-docs.ts` (frame and
evidence fields), `page-task.ts` (digital `pick`/`call`/`validate`), `page-normaliser` wiring,
`page-model-caller.ts` (`callText` seam), `bitmap-broker.ts` (digital verdict + `digital_page`
refusal), `session-analysis.ts` (native extractor, structure prompt, `releaseBitmap`, read
mapping), `analysis-ipc.ts` (both producers on), `analysis-runner.ts`, `shared/analysis.ts`
(`Box` with `unit`, `NativeEvidence`, two error codes), `renderer/i18n.ts` (2 keys, en + ms).

---

## 2. Routing: mixed and watermark-only, measured per page **[V]**

`page-routing.test.ts` re-measures the `showText` count on all four supplied papers with the
renderer's own counter and asserts the decision **per page**:

| Paper | Pages | `showText` range | Routed digital | Routed vision |
|---|---:|---|---:|---:|
| `2026 Selangor Biologi K2 Skema.pdf` | 29 | 72–290 | **29** | 0 |
| `2026 Selangor Biologi K2 Set 1.pdf` | 29 | 0–2 | 0 | **29** |
| `2026 Johor Muar Sejarah K2.pdf` | 12 | 0–2 | 0 | **12** |
| `2026 Johor PG Sejarah K1 & K2 Skema.pdf` | 25 | 0–2 | 0 | **25** |
| **total** | **95** | | **29** | **66** |

* The cutoff **20** is unchanged. The band it sits in is re-measured: the lowest digital page
  is **72**, the highest scanned page is **2**.
* **Watermark-only scans stay scanned.** The three scanned papers carry "Join SPM Study Group"
  watermarks; they produce **0–2** text runs, not the 42 characters a character count would
  see. The per-page assertion is what proves it, not a claim.
* **Mixed-document routing is measured, not one paper at a time:** one test walks all 95 pages
  in one run and asserts **29 digital / 66 vision**.
* Decision function unchanged in value; `producers.digital` is now `true` in the product
  (`analysis-ipc.ts`), so the `digital_path_not_built` fallback is a covered branch rather
  than the shipped behaviour.

**[V] The renderer's count is what routes.** The count travels with the bitmap
(`analysis:submitBitmap` already carried `textRuns`), and `pick` decides from it. A digital
page's bytes are then dropped and the broker told (`releaseBitmap`), so **the routing evidence
and the "no image sent" guarantee come from the same value**.

---

## 3. Native bold: found, expected, invented **[V]**

Measured on the real digital scheme by the product's own extractor:

| Measure | Value |
|---|---:|
| Non-empty text items, 29 pages | **1 989** |
| Largest page | **106** items |
| Bold items | **148** |
| Pages with any bold | **21 of 29** |
| Bold fonts resolved | `TimesNewRomanPS-BoldMT`, `BCDFEE+TimesNewRomanPS-BoldMT`, `BCDHEE+TimesNewRomanPS-BoldItalicMT`, `Helvetica-Bold` |

* **Expected:** every item whose font is bold. The paper's body anchors are
  `BCDFEE+TimesNewRomanPS-BoldMT` for the Malay/English term pairs.
* **Invented: 0 — and that is structural, not a measurement.** `isBoldFont` returns `true`
  only on a resolved `bold`/`black` flag or a `Bold`/`Black`/`Heavy`/`Semibold` name; an
  **unresolvable font returns `false`**, so "unknown" can never become "bold" (test:
  `an unknown font is NOT bold`).
* The two anchors Gate 1 audited on page 2 (`dua`, `two`) are found in the real document
  (`reads a real body underline and the real bold anchor on one page`).
* **Not measured:** recall against an annotated sample of the owner's papers. That is Gate 5,
  and §10 repeats it.

---

## 4. Underline: **BUILT** for the digital path; how it was distinguished from ruled lines **[V]**

The prompt required a decision, not a relabel, and this is the requirement that was open since
Gate 1. It is **BUILT** for digital pages, and the evidence is drawing operators:

| Evidence | Measurement |
|---|---|
| Thin painted paths in the whole document | **682** |
| … of which stroke-drawn | **4**, and only **1** matches a text run |
| … that pass the ruled-underline test | **13** |
| Visually confirmed as genuine body underlines | **13 of 13** (pages 6, 10, 21, 23) |
| Confirmed as table-cell shading or other | the remaining 669 (2–10× wider than any run) |

**The discriminator is width, and I measured why it has to be.** Height alone does **not**
separate them: every cell fill *and* every underline in this document is **0.48 pt** tall,
while borders are 1 pt strokes. What separates them is that an underline is about as long as
the run it marks:

* honest underlines sit at **1.03–1.20×** their run's width;
* cell shading sits at **2–10×** (63 overlaps) or **>10×** (27 overlaps).

So the rule is: a painted path ≤ 1.5 pt tall and ≥ 8 pt wide, painted in the text colour,
sitting **0–5 pt below a run's baseline** (the real underlines are 3.16–4.16 pt), overlapping
that run horizontally, and **0.85–1.20×** its width. All six limits live in the config module
with their measurements.

**Visually verified, not inferred.** I rendered pages 6, 10 and 21 with `pdftoppm` and read
them: page 6's `Able to explain the effect to the formation of tomato fruit…` is underlined on
both language lines; page 10's `Symptoms appear during/…` and `Symptoms appear before` are
underlined inside a comparison table; page 21's `in the gene that produces`,
`Causes sickle cell anemia`, `tangan /kaki membengkak` and `bayi/ pertumbuhan lambat/` are
underlined. Evidence: `tmp/gate3bii/p06-06.png`, `p10-10.png`, `p21-21.png` (gitignored).

**One ambiguity, reported not hidden:** a table cell that is exactly one run wide is
indistinguishable from an underline in the content stream, because both are the same operator
with the same geometry. No information available to the extractor resolves it. The rule
therefore *matches* it, and this is stated in the contract (§4.1), in the config's
justification, and pinned by a test named
`the ambiguous case is reported as matched, not hidden`.

**NOT BUILT on the vision path.** A scanned page has no drawing operators to read; the vision
prompt asks for `<u>` and Gate 1 could never confirm it, because no audited sample contained a
genuine body underline. That stays exactly as it was, and the report says so rather than
implying the requirement is closed for both paths.

---

## 5. Text and position fidelity **[V]**

* **Text** is the file's `str` values in the file's own stream order, each wrapped in `<b>`
  and/or `<u>` only where that item's own font or rule says so. No item text is rewritten,
  reordered, merged or split. Test: a synthetic page asserts the exact transcript line by line.
* **Order** is the stream's order, deliberately not re-sorted by y/x: the scheme's answer
  tables emit a row's cells left-to-right inside a content stream, so a geometric sort would
  interleave rows. **[I]** by code, **[V]** by the transcript test.
* **Boxes** are `{ unit: "pdf-points", x, y, width, height }`, measured from the item
  transform (`x`, `baselineY`, `width`, font size) and converted once to a top-left frame
  (`y = pageHeight − (baselineY + height)`). A block's box is the **union of its own body
  items**; no model-supplied geometry is read at all.
* **Two page heights in one document** — 544.32×849.16 pt (28 pages) and 595.32×953.92 pt
  (page 1) — which is why `pageHeightPt` is stored per page instead of assumed.
* **`<figure>` placement** comes from a picture placement's CTM-derived rectangle, and the
  placeholder is emitted at the item the picture was placed beside. A figure too small to be a
  diagram (≥ 8 pt per side) is ignored. 3 placements in the real scheme; the scanned question
  papers have up to 31 each, so this is exercised at the real scale for scans in Gate 3b-i.
* **The frame is named in the data**, so no reader has to guess: `Box.unit` is
  `"normalised"` for vision and `"pdf-points"` for digital. A test asserts that the two
  producers emit **the same field set** and that **neither inherits the other's units**.

---

## 6. ID coverage and the four counterexamples **[V]**

Wire shape (`structure-reply.ts`, `resources/agents/structure.md`): the model is given
`{ itemId, text, bold, underline }` per item and returns
`{ sectionItemIds, blocks[{number?, bodyItemIds, markItemIds, totalItemIds}], unassignedItemIds, confidence }`.

| Class | Counterexample used | Outcome | Retryable |
|---|---|---|---|
| **Unknown** | `bodyItemIds: ["i:0","i:999"]` where `i:999` is not on the page | `unknown_item`, page failure | yes |
| **Duplicate** | `i:1` in block `(a)` **and** block `(b)`; also `i:0` as body *and* as mark; also body *and* unassigned | `duplicate_item` | yes |
| **Omitted** | an item in no block and not in `unassignedItemIds` | `omitted_item` | yes |
| **Contradictory** | `number: "1(a)(ii)"` (a roman child promoted to a unit); marks with an empty body | `contradictory_assignment` | yes |
| **Empty delivery** | `""`, `"   "`, `"null"`, `"{}"` | `empty_model_result`, **terminal**, 1 call, no retry | no |

* **Omission is refused because silence loses printed marks.** Every item on the page must be
  assigned or explicitly declared unassigned; the check is a set comparison against the page's
  real item list, not a count.
* **Every assignment is rebuilt from real items.** The block's text, box, bold, underline and
  figure references come from the source items; the reply contributes identifiers and an
  optional printed number only.
* **Retry cap proven on this path:** a stubbornly wrong reply takes **1 + `retryCap` = 3**
  structure calls and then settles `malformed_output` (test asserts both the call count and the
  stored `attempts`).
* **A page with more items than one call may describe** settles `page_too_complex` with **0
  model calls** rather than being truncated (`structureCallMaxItems: 400`, 3.8× the largest
  observed page).

---

## 7. No image for a digital call — proven four ways **[V]**

1. **By type.** `PageTextCallInput` has `promptText`, `signal`, `timeoutMs`, `slowWarnMs`,
   `onSlow` — and **no image field**. `PageCallInput` (the vision input) requires one. A digital
   page cannot use the vision seam without fabricating an image.
2. **By capture.** The structure payload on real pages carries 4 keys per item
   (`itemId`, `text`, `bold`, `underline`) and a test asserts the JSON contains no `"image"`,
   no `base64`, no `data:image`. Measured payload sizes: page 1 **1 180 B**, page 2 4 961 B,
   page 6 4 807 B, page 21 6 449 B.
3. **By the broker.** `markOutcome({digital:true})` makes `accept()` return
   `{accepted:false, code:"digital_page"}`; a test submits a bitmap for a digital page and is
   refused. So even a buggy renderer cannot get an image into a digital page's analysis.
4. **By the committed record.** A digital page's `renderSettings` are all zero
   (`longEdgePx: 0`, `encodedBytes: 0`) — an audit can see that no image existed rather than
   reading a plausible-looking default.

**And the other direction is proven too:** with **both** producers installed (the shipped
configuration), a page with 2 text runs routes to **vision**, makes **1 vision call with an
image**, makes **0 structure calls**, and stores `nativeEvidence: null`.

**A note on how routing learns the count.** The count is measured by the renderer's pass, so a
digital page *is* rendered once in the renderer and its bytes are then discarded. Nothing is
sent to a model: the call carries no image and the broker refuses a late submission. This is
the one design cost of keeping a single measured routing signal, and it is stated here rather
than buried: a future refactor could count runs in main and avoid the render, at the cost of a
second document parse. Not done in this gate.

---

## 8. Local re-tagging **[V]**

`retag.ts` is one pure function: `retagPage(page, schema)` re-derives `sectionTag` from the
page's **own recorded** `sectionHeading`, writes nothing else, and is idempotent.

| Test | Result |
|---|---|
| A stale tag is corrected from the recorded heading | `unspecified` → `A` |
| Only `sectionTag` changes (field-by-field diff) | exactly `["sectionTag"]` |
| Observations, boxes, figures, provenance are the **same objects** | identity-equal |
| Re-tagging twice | returns the **same object** (identity), so a caller detects "nothing to do" |
| Heading matches nothing / no heading | `unspecified`, never guessed |
| A whole run's pages | tags updated, order and keys preserved |
| Two different schemas over one page | section names are data: `A` vs `one`, no code knows either |

**And no model call:** the real-Harness test re-tags a freshly committed digital page against a
schema authored inside the test and asserts the structure call count **did not change** and the
stored page's own tag is **untouched** (a committed page is immutable evidence).

---

## 9. Validation **[V]**

All commands run in `/home/psyop/Projects/SPM-harness`, on this host, this gate.

| Command | Result | Notes |
|---|---|---|
| `npm test -- --fileParallelism=false` | **531/531**, 37 files, exit 0 | round 1: 421/421, 30 files · round 2: 472/472, 34 · round 3: 489/489, 36 (498/498 after my own additions) · baseline: 337/337, 24. **Requires `npm run fixtures` first** (§14) |
| `npm test` (default parallel) | **531/531**, 37 files, exit 0, **3 consecutive runs** | one 500 ms wall-clock assertion flaked under load and was replaced by a state assertion (§13 R6c) |
| `npm run typecheck` | exit 0 | node + web, no errors |
| `npm run build` | exit 0 | `pdf-assets copied`; main bundle carries the digital path and keeps PDF.js external (`import("pdfjs-dist/legacy/build/pdf.mjs")`, 2 dynamic imports) |
| `node scripts/smoke.mjs` | **22/22**, exit 0 | first run, no retry needed this gate |
| `npm run fixtures` | exit 0 | `40-text.pdf` 133 KiB, `40-scan.pdf` 73.9 MiB regenerated (gitignored) |
| `npm run test:phase2` | **17/17**, exit 0 | assets present (prepared baseline, labelled as such in §9.2) |

**Round 3 added 26 tests** (472 → 498, 34 → 37 files): `inspection-teardown.test.ts` **7**
(teardown cancellation, late-reply refusal, run/sender identity, failure routing),
`digital-reopen.test.ts` **1** (a real close and reopen with exactly 4 calls for 4 outstanding
pages), `retag-product.test.ts` **+1** (the product's own registration proves a re-tag), and the
bridge **+2** (one document per run; the run travels with the measurement). My own
verification pass added **9** more: `analysis-config.test.ts` (new, **6** — the shipped config
projection and the one-vocabulary rule, §13 R6a) and `digital-routing.test.ts` **+3** (the
reviewer's two mark cases run through the real task at the shipped retry cap, plus the
unreadable-label negative control, §13 R6b).

**New tests: 84** across 6 new files (337 → 421): `native-page.test.ts` **27** (synthetic
rules + real-paper extraction), `structure-reply.test.ts` **18**, `page-normaliser.test.ts`
**13**, `digital-page.test.ts` **11** (real Durable Harness, end to end),
`page-routing.test.ts` **7**, `retag.test.ts` **8**.

### 9.1 A real intermittent failure was found and fixed (not papered over)

While proving the suite in the **default parallel** mode I hit an intermittent failure I had
not seen before:

```
FAIL session-lifecycle.test.ts > close-before-delete > the session log is attached, scoped and drained on close
AssertionError: expected false to be true   (existsSync(logPath))
```

**Diagnosis, measured:** the parent commit (`105f9d9`) is **8/8 clean** on the same suite shape,
so this was not simply inherited. The cause is a genuine product ambiguity that my change
exposed: `openSessionLog` created the file **lazily** in the first queued `appendFile`, so "is
the log attached?" depended on whether a record happened to be projected before the check — a
scheduling race, and a real problem for anyone diagnosing a session.

**Fix (product, not test):** `openSessionLog` now creates the file when it attaches, so an
attached log is observable immediately. The test also stops racing the queue: it calls the
log's documented `flush()` (contract §20.8) through a new
`sessionService.sessionLogForTest(...)` seam that belongs to the object owning the log, and it
asserts the file contains at least the session's own open line. **No assertion was loosened** —
the per-line `sid`/`sub` scoping checks and the drain-on-close check are unchanged.

**Evidence:** after the fix, **8 consecutive default-parallel runs** of the full suite were
green (421/421); before it, 2 of 6 were red. Serial mode was green throughout.

### 9.2 Prepared vs clean build — stated honestly

`npm run build` here ran **after** fixtures and PDF assets already existed, so the Phase 2
**17/17** is a **prepared-baseline** result, not a clean-build one. The reviewer's standing
release blocker (a first build on a fresh clone omitting `out/renderer/pdf-assets`) is
**unchanged by this gate** and was not re-tested; this gate adds no asset and changes no
build step. `npm run build` in this run did print `pdf-assets copied to …`.

### 9.3 What was NOT run

* **No paid model call.** No real structure call, no real vision call, no provider contact, no
  credential read. The Sejarah diagnostic remains deferred (owner §21.1).
* **No Electron end-to-end run of the digital path.** The digital path is proven at the
  Durable-Harness level plus the file level, not by launching the app and watching a page
  commit. The renderer already reports `textRuns` and needs no change for this gate; I did not
  add a UI to trigger a run (that is Gate 4).
* **No kill test on the digital path.** Round 3 added a **real close/reopen** recovery test
  (§12 C4): a run stopped with 1 of 5 pages committed, then closed and reopened, made exactly
  **4** further structure calls — the outstanding pages and no others. That is recovery
  evidence, not a SIGKILL: a crash *between* pages is the same shape, but a crash **mid-call**
  still re-pays the page whose request was in flight.

  **Corrected claim (the review caught the old wording).** "A digital page's crash cost is
  zero" was wrong as stated. Native **extraction** is free — a resumed page re-reads the file
  and calls nothing to obtain its text, boxes and formatting. The **structure call is not
  free**: a page whose structure reply was in flight when the process died has no committed
  page, so resuming sends it again. A digital page's crash cost is therefore *one structure
  call for the page in flight at the crash, and zero for every page already committed* — which
  is the same re-pay bound the vision path has (§9.3, round 2's kill driver), not zero.
* **Windows anything** — untested, as always.

---

## 10. Known limits, stated plainly

1. **Real-body recall is NOT MEASURED.** The counts in §3/§4 are what the file states, not what
   an annotated sample says the paper means. Gate 5 owns that.
2. **No real structure call has been made.** The wire is validated against local replies; real
   model behaviour on this digest (does a real model cover every item?) is unmeasured. The
   `omitted_item` refusal exists precisely because a real model probably will.
3. **The vision path still has no `<u>` of its own**, and no audited sample contains a genuine
   body underline to check it against.
4. **The one-cell-wide rule ambiguity** (§4) is real and unresolvable from the content stream.
5. **Digital pages are not covered by Gate 5's scanned-paper requirement.** Those numbers
   remain NOT MEASURED until the owner asks for them.
6. **`retag` runs in the product, but no command exposes it.** Round 2 made `readPage` re-tag a
   committed page, and round 3 wired the loader at product registration (§13 R4), so a schema
   edit now changes what a read returns. There is still no channel or UI that *asks* for a
   re-tag; that is Gate 4.
7. **A digital page is no longer rendered at all.** Round 2 replaced the render-and-count with
   an operator-counting inspection pass that creates no canvas (§12 C2), so the "renders once"
   cost recorded in round 1 is gone. Round 3 gave that pass the teardown, identity and
   cache-freshness properties a render already had (§13 R1).
8. **`boxFrame`** is expressed as `Box.unit` rather than a page-level field, so a page whose
   producers disagree would be visible per box rather than per page. No page can currently
   disagree.

---

## 11. Plain list of what was NOT done

* No UI: no session screen, no explorer icon, no overlay, no confirm dialog, no progress bar.
* No cross-page stitching, no `QuestionUnit`, no pairing, no drift flags, no printed-total
  comparison (Gate 3c).
* No `analysis:progress` push, no `analysis:estimate`, no `analysis:rerun`, no `unit` channel,
  no `removePdf`, no `sha256` channel (their own gates).

  **Correction: 3b-ii DID add two channels and a preload method.** Round 2 added
  `analysis:requestInspection` (main → renderer push) and `analysis:submitInspection` (renderer
  → main invoke), plus `onAnalysisRequestInspection` on the preload surface. Saying "no channel
  was added" was stale as of round 2 and the review is right to flag it. The exact boundary:

  | Channel | Direction | Payload | Why it has to exist |
  |---|---|---|---|
  | `analysis:requestInspection` | main → renderer (push) | ids, run, slot, page number | Only the renderer's PDF.js has the page open; routing must read its operator count without producing a bitmap |
  | `analysis:submitInspection` | renderer → main (invoke) | ids, run, page key, `textRuns`, `widthPt`, `heightPt`, `rotation` | The measurement comes back with **no pixels, no text and no path**; it is runtime-validated before use |

  Both are in the same shape as the existing `analysis:requestPage` / `analysis:submitBitmap`
  pair (contract §9.1), validated in `isValidInspection`, and bound to the requesting renderer
  and run (§12 C1). They carry no credential, prompt or model output in either direction. What
  the round-1 sentence was trying to say — and should have said — is that 3b-ii adds **no
  channel for a later gate's feature** (no progress, estimate, rerun, `unit`, `removePdf` or
  `sha256`).
* No paid call of any kind, and no live provider contact.
* No real-paper measurement, no kill test for the digital path, no Phase 2 clean-build rerun.
* No change to the timeout, the image cap, the guardrails, `SECRET_KEYS`, the sandbox, the CSP or
  any dependency (`yaml@2.8.1` was already pinned in Gate 3a).
* The **preload surface did change**, deliberately: `onAnalysisRequestInspection` was added in
  round 2 alongside the two channels above. It exposes one named listener and returns an
  unsubscribe function, exactly like `onAnalysisRequestPage`; it exposes no file access, no
  shell, no path and no credential. See the table above and §12 C1.
* No reviewer file was staged, edited or committed; `docs/handoff/reviewer-brief.md` remains
  modified and unstaged exactly as it was found.

---

## 12. Round 2 — the five blocking findings and what closed them **[V]**

The review of `27334a5` found five blocking areas. Each is listed here with the reproduction
I ran first, the fix, and the test that now fails if the fix is undone. **0 paid calls**: every
PDF below is generated in-process, and every model reply is a local fixture.

### C1. Marks and identity came from the model, not the file

**Reproduced, not argued.** Two temporary tests written before any fix:

* `REPRO1` — a reply assigning an invented `999(a)` with a mark of `2` **committed**, and the
  page's real printed maximum `2` **vanished** (it lived in `totalItemIds`, which the
  normaliser never read).
* `REPRO2` — a source-backed total of `10` was **silently dropped** for the same reason.

**Cause.** `normaliseDigitalPage` ignored `totalItemIds` entirely; it trusted the reply's
free-text `number`; it wrote every observation with role `criterion`; a mark item whose text
was not a bare number (e.g. `2 markah`, `[2]`) was skipped without a word; and the "derive the
number from the body" fallback could pick up a question number as a criterion.

**Fix, all in the file's favour.** `totalItemIds` is now a first-class list mapped to role
`maximum`. A reply's `number` is accepted **only if the block's own body items print it**;
otherwise the page settles `contradictory_assignment` quoting the invented value (§5's
`validateStructure` gained a `sourceText` option for exactly this). Role follows the **slot**:
a scheme's cells are `criterion`, a question paper's printed allocation is
`question_allocation`. `readPrintedMark` recognises a mark by its **shape** (a bare number; a
bracketed leading digit or `?`; digit plus unit) and explicitly excludes sub-part labels and
prose; anything mark-shaped that cannot be read is returned in `unreadableMarks` and the page
**retries, then fails visibly** — it is never dropped. The fallback applies only when a block
has **no** mark list at all.

**Pinned by:** `source-marks.test.ts` (17) — including `refuses the reviewer's invented
999(a)`, `accepts a number the block's body actually prints`, `keeps both the criterion and the
total, each with its own value and role`, `a scheme page's mark cell is a criterion, and its
total stays a maximum`, `a short printed label with no bare number is unreadable, not absent`.

### C2. Routing depended on a bitmap succeeding

**Cause, three parts.** `approachEvidence.textRuns` was stored as **0** because the count lived
on a bitmap that the digital path then discarded; the digital path's `pick` phase required a
bitmap anyway, so an `image_too_large` rejection could block a text-only page; a reply with no
blocks failed as `malformed_output` even when the page legitimately had nothing to organise;
and `flags: []` from the model suppressed the zero-anchor guardrail.

**Fix.** A new renderer **inspection** pass counts text operators for a page through PDF.js
without creating a canvas (`inspectPage`), carried over new IPC (`analysis:requestInspection` /
`analysis:submitInspection`) and fastened to the same queue as renders. `page-task` now
**inspects first**, routes on that count, and the digital path never requests a bitmap at all —
so `image_too_large` is structurally unable to affect it. Furniture-only replies commit in one
call; the guardrail is computed by the host from the page's own observations, so the model's
`flags` can no longer cancel it.

**Pinned by:** `digital-routing.test.ts` (9) — `a digital page commits the MEASURED count, not
0`, `a known digital page is not blocked by the image caps` (broker rejecting `too_large`, page
still commits), `a scanned page still takes the vision path and still needs its image`,
`commits with no blocks and no failure, in ONE call`, `still refuses a reply that NAMES blocks
it cannot build`, `a scheme page with marks and no anchors commits WITH the flag and a log
line`, `a scheme page WITH an anchor is not flagged`.

### C3. Geometry proved the wrong frame; paint and colour were never read

**The reviewer's counterexample was real.** Figure↔block linkage compared a print-space
rectangle to a viewer-space box, so a figure at `x = 400 pt` was accepted as "inside" a block
ending at `297.6 pt`. Rotation was ignored. `isRuleCandidate` treated every `constructPath` bbox
as filled and never looked at the paint operator or the colour.

**Fix.** One module, `page-frame.ts`, owns print→viewer (`toViewerBox`) and back
(`fromViewerBox`), for rotations 0/90/180/270, with the table written down and round-trip
tested. `RasterisedPage` and `NativePage` now carry `pageWidthPt`/`pageHeightPt`/`rotation`, so
nothing converts blind. `RuleCandidate` carries `paint` (`fill`/`eoFill`/`stroke`) and
`colour`, and `isTextColour` rejects a grey band. Figure anchoring now prefers an item whose
band **overlaps the picture's own line**, with one item-height of tolerance for a diagram
printed above its caption.

**Two product defects found by the new proofs and fixed:** the old "nearest by top edge" rule
anchored a diagram to a **block identifier** far above it rather than its own caption; and the
first overlap test was too strict, leaving a diagram printed 8 pt above its caption
anchorless.

**Evidence with ground truth, not just positive detections.** `test-pdf-generator.ts` writes a
PDF whose tagged `groundTruth` is what the writer draws, so a test cannot drift from its
document. It carries **one file with three kinds of page**: a digital page (one genuine
underline, a wide table-cell fill, a grey band over a run), a scanned page with no text layer,
and a page rotated 90°. `native-pdf.test.ts` (17) asserts the mixed-file routing, the rotated
page's displayed size, the round-trip for all four rotations, exactly one underlined run, and
both near misses rejected. On the **real** paper, `native-page.test.ts` now pins **all 13**
body underlines across 29 pages and asserts no other page carries a marked run — precision, so
a future extractor change cannot inflate the count silently.

### C4. Product paths: re-tag, and re-analysis on reopen

**Re-tag** was a pure function nothing called. `readPage` now runs `#retagIfSchema` for a
committed page under the session's current schema, reusing `retag` and `ParsedSchema`, with no
model call. `retag-product.test.ts` exercises it through the reader (applies the current
schema, leaves observations and boxes untouched, returns the stored tag when there is no
schema, does not hide a committed page when the schema cannot be parsed, turns an unknown
heading into `unspecified` rather than guessing).

**No repeated structure call on reopen.** A committed page must not be re-analysed. The first
version of this test was **weak** — it asserted the page's address and status, which would pass
even if a second call happened — so it was replaced with a runner-level test using a **counting
caller**: one digital page, `start()` → exactly **1** structure call; a second `start()` on the
same run → still **1**, and `pagesDone` 1; a **new run id** → **2**, because new work is new
work. That is the property the review asked to see proven, and it fails if the skip is broken.

### C5. Report and spec claimed something false

"The structure call is used on both paths" was **wrong today**: the digital path makes it, the
vision path still makes the §5 transcription call. Corrected in `master-spec.md` §4A.21,
`docs/phase3-contract.md` §16j and §1/§4 of this report. The documents now say: one wire shape,
**one producer in this gate**, and whether the vision path gets a structure call is a Gate 4
question (it is the prerequisite for re-tagging a scanned page's blocks without
re-transcribing).

---

## 13. Round 3 — the four blockers from the round-2 re-review **[V]**

The re-review of `cdc08ae` reproduced four blockers and one stale claim. Each is fixed below
with a reproduction first and a test that fails if the fix is undone. **0 paid calls**; the
reviewer's own reproduction files were run against my tree unchanged.

### R1. Closing or deleting waited on a pending measurement, and accepted a late reply

**Reproduced:** the reviewer withheld a measurement reply, then called `close()` and
`closeForDeletion()`. Neither settled inside 500 ms, and **both accepted** the late reply. Cause:
closing aborted the bitmap broker but had no equivalent for `#inspections`, so a page waiting
on a renderer that had gone away sat on the inspection's own **120 s** timer and held the close
open. An explicit measurement failure also went through the bitmap-only handler, which could
never find a matching request.

**Fix.** Measurements now have the same three properties bitmaps already had:

* **Cancellation.** `#abortInspections` clears every waiter for the session, and both teardown
  paths call it next to `broker.abortAll`, before draining.
* **A latch.** `#requestInspection` refuses while the session is closing, and `settleInspection`
  / `failInspection` refuse a reply or a report once teardown has begun.
* **Identity.** A waiter carries the **run**, slot and page number, plus the sender id of the
  window that was asked. A reply is accepted only when it matches, so a late answer for an older
  measurement of the same page, or an answer from a window that was never asked, cannot settle
  a newer request. `analysis:submitInspection` gained `runId`, and the sender comes from the IPC
  frame rather than from anything the renderer can claim.
* **Failure routing.** `failInspection` settles the pending measurement; the handler offers a
  report to it first and only falls through to the bitmap path when no measurement matches.

**Stale cache, also fixed.** Inspections were cached under the constant key `"inspect"`, so a
replaced PDF in the same session/slot was measured against the **previous file's** document. The
key is now the run, exactly like a render, and `#rasteriserFor` disposes the older document for
that session/slot.

**Pinned by:** `inspection-teardown.test.ts` (7) and two bridge tests. Negative controls: with
the constant key restored, `opens the document once per run, and disposes the older one` fails.

### R2. Readable printed marks failed after three calls

**Reproduced:** the reviewer's two cases — `[2 markah]` and `2 marks`, each assigned as a
maximum with a known source item — used **3** structure calls each and failed
`null_mark_value`. The parser returned a value only for bare digits, and my own round-2 tests
**pinned that as correct** (`{ text: "[2 markah]", expected: "unreadable" }`).

**Fix.** `readPrintedMark` now reads the value out of a mark-shaped label: a bracketed quantity
(`[2 markah]`, `(1)`), or a number followed by a configured mark unit (`2 marks`, `2 markah`).
`null` is reserved for a cell that is mark-shaped but prints **no** number — `[?]`,
`[? markah]`, `[ markah ]` — which is the case decisions §3 says must fail the page. The unit
vocabulary is **configuration** (`nativeMarkUnits: ["markah", "mark", "marks"]`), not a rule in
code, so a fourth language is a config change. A number followed by a non-unit word (`2a`) stays
prose, so a numbered sub-part cannot become a mark.

**Pinned by:** the reviewer's own two cases now commit in **1 call** with the exact printed
label and value; `source-marks.test.ts` (22) covers five readable forms, three unreadable ones
and the prose/identifier cases. Negative control: restoring the bare-digit-only rule fails the
readable-mark cases.

### R3. A rotated page's box did not match what the viewer draws

**Reproduced:** on my own `/Rotate 90` fixture, PDF.js maps the run to **(400, 200)** while the
product stored **(430, 306.944)**. My tests passed because they compared **dimensions** and
round-tripped through the same transform they were testing — which cannot catch a swapped case.

**Cause.** The 90° and 270° rows of my transform table were **swapped**: 90° was written as
`(H − y, W − x)`, which is PDF.js's 270°. The view box's own origin was also ignored, so a
cropped or offset page would be displaced by exactly that amount.

**Fix.** `page-frame.ts` now carries the transform **read off PDF.js's `PageViewport`**, for all
four rotations, with `originX`/`originY` for a non-zero view box. `native-extract.ts` passes the
view box origin, and `buildNativePage` threads it into the frame.

**Pinned by:** `native-pdf.test.ts` now compares against **PDF.js itself** — the generated
rotated page's box against `getViewport().convertToViewportPoint`, and all four rotations
(including an offset view box) against the `PageViewport` transform table. The reviewer's exact
`(400, 200)` case is a named test.

**Also from this finding:** the mixed-file fixture now carries enough real body lines to clear
the **shipped** cutoff of 20, so the routing test exercises production behaviour instead of a
cutoff of 1; and a second test counts the page's real `showText` operators for routing rather
than its extracted item count.

### R4. Re-tag and reopen were not proven in the product

**Reproduced:** a repo-wide search showed `setSchemaLoader()` called **only in tests**. Every
seam-level test passed while the shipped app installed no loader, so a schema edit changed
nothing on screen.

**Fix.** `registerAnalysisIpc` — the function `ipc-handlers.ts` calls at startup — now installs
the loader, using the same `schemaFor` the analysis paths use. A schema that cannot be read
yields `null` rather than throwing, so displaying an already-committed page never depends on
the schema file.

**Pinned by:** `retag-product.test.ts` now registers the **product's handler set** and asserts
that a page committed with `sectionTag: "unspecified"` reads back as `bahagian-a` under a schema
the product's own loader finds, with observations, transcript and box unchanged. Negative
control: removing the registration makes that test fail with `'unspecified'`.

**Recovery after a real reopen.** The round-2 test used the **same open Harness** for both
starts, which proved the skip rule but not a reopen. `digital-reopen.test.ts` now runs a 5-page
digital run, stops it with **1** page committed, **closes** the session (releasing SQLite),
reopens through the read path, and resumes the same run: **4** further structure calls — exactly
the outstanding pages — then 5/5 committed. Measured, printed during development, and asserted.

### R5. The stale channel/preload claim

Corrected in §11: 3b-ii **did** add `analysis:requestInspection`, `analysis:submitInspection`
and `onAnalysisRequestInspection`, with a table of direction, payload and justification. The
crash-cost sentence in §9.3 was also wrong and is corrected there: native extraction is free on
resume, but a structure call that was in flight at a crash is re-sent.

### R6. Two defects this round's own verification found (not in the review)

While re-checking R2 and R5 against the shipped code I found two more, both real, and both
fixed rather than reported as "already correct":

**(a) `nativeMarkUnits` reached no production path.** The key was declared in
`analysis-config.ts`, documented in the contract, and passed by **no** deps builder — neither
`analysis-ipc.ts` nor the read-only builder in `session-analysis.ts`. Nothing failed, because
`page-normaliser.ts` carried its **own** hardcoded copy of `['markah','mark','marks']`, so the
product got the right words by luck while the config key was dead weight and the contract's
"a fourth language is a config change" claim was **false**. Fixed three ways: the projection is
now one exported function (`pageTaskConfigFrom`, so the shipped config is a value a test can
inspect instead of a literal buried in Electron registration); the normaliser's default **is**
`ANALYSIS_CONFIG.nativeMarkUnits` rather than a second literal; and `analysis-config.test.ts`
pins both the projection's contents and the absence of a duplicate list. Negative control:
deleting one line from `pageTaskConfigFrom` fails 2 of its 6 tests.

**(b) The reviewer's two mark cases were pinned only at parser level.** The blocker was
measured on **two real Durable tasks** that spent **3** calls each and committed
`null_mark_value`. The round-3 fix added parser and normaliser tests but no task-level one, so
"commits in 1 call" was asserted, not measured. `digital-routing.test.ts` now runs the
reviewer's exact two cases through the real task at the **shipped** `retryCap` of 2: each
commits in **1** call with the printed label and value, and `[?]` still fails `null_mark_value`
with no invented value. Negative control: restoring the pre-fix "bare digits only" rule fails
**both** readable-mark cases and leaves the unreadable-mark case passing, so the pair is a real
discriminator rather than a test that always passes.

**(c) A wall-clock assertion was replaced by a state assertion.** `inspection-teardown.test.ts`
asserted that `close()` settled inside **500 ms** — the reviewer's own observation window, and
the right shape for their reproduction. But it is a **race**: measured on an idle host, close
takes **20–130 ms**, and the bound went red once when all 36 other files ran at once, then
passed in 9 of 10 subsequent runs including 5 consecutive parallel ones. It was not a product
regression (**removing the fix reproduces the failure deterministically**, as a 30 s timeout),
but a test that is green or red depending on machine load proves nothing and trains a reader to
ignore red. It is now asserted as what the product actually promises: the pending measurement
count goes 1 → 0 across the close, the close still completes (bounded generously at 30 s, not
used as the discriminator), and a late reply is still refused. Negative control: deleting the
`#abortInspections` call in `close` now fails **3** of the 7 tests, with `expected 1 to be +0`
on the state assertion and two 30 s timeouts that reproduce the reviewer's original hang.

**Channel count, recounted.** The contract's "13 invoke + 1 push" is a **planned** total and
was still being quoted as current. Implemented today: **8 analysis invokes** and **2 analysis
pushes**. The unbuilt three (`estimate`, `rerun`, `unit`) and the unbuilt push (`progress`)
belong to Steps 4 and 3c. Contract §9.4 now carries the implemented count so a reader cannot
mistake the plan for the state; `src/shared/ipc.ts`'s citation of a non-existent `§9.4` now
resolves, because the section exists.

---

## 14. Round 4 — the two blockers from the round-3 re-review **[V]**

The re-review of `6641db4` reproduced two concrete gaps with negative controls, and asked for
the report to be reconciled with its independent run. Both are fixed below with the
reproduction first. **0 paid calls**; synthetic PDFs and injected rasterisers only.

### S1. A partly unreadable mark was committed as a definite value

**Reproduced, not argued.** Two real Durable tasks with `[2? markah]` and `[?2 markah]`
explicitly assigned as printed maxima **both committed `maximum: 2` after one local call.** My
own parser probe agreed: `[2? markah]`, `[?2 markah]` and `[ 2 ? ]` all returned `value: 2`.

**Cause.** `readPrintedMark` asked `markShape` whether a label *was a mark* and then ran a
**separate** `/(\d{1,3})/` to find the number. Those two steps could disagree: the shape test
accepted `[2? markah]` as mark-shaped (correctly — it *is* a printed mark cell) and the digit
scan then took the `2` out of a quantity the file itself marks as uncertain. That is a definite
maximum invented from an ambiguous cell, the exact thing decisions §3 forbids, and a false
total waiting to reach Gate 3c.

**Fix, one source for the value.** The two steps are now one: `readQuantity()` decides both
whether the quantity is readable *and* what it is. A quantity is read only when it is
**complete** — no `?` anywhere in the cell, and exactly one distinct run of digits. Anything
else keeps its label verbatim and returns `value: null`, so the page retries and then settles
`null_mark_value` rather than committing a guess. A two-number cell (`[2 / 3 markah]`, a range
or a correction) is unreadable for the same reason. The readable forms are untouched.

**Pinned by:** `source-marks.test.ts` (28, was 22) — five ambiguous labels are unreadable with
their exact label preserved, six complete forms still read, and the shape table gains the three
reviewer rows. **Negative controls:** restoring the old "first digits" scan fails **all five**
ambiguous cases *and* the shape table. My own earlier task-level suite keeps `[2 markah]` and
`2 marks` committing in **one** call.

### S2. A PDF that would not open was swallowed before the inspection failure handler

**Reproduced.** In the real bridge with an injected opener that rejects, the open was attempted
**once** and **zero** failure reports were sent.

**Cause.** `#handleInspection()` awaited the opener **outside** its `try`, and the render queue
catches a rejected handler so the rejection disappeared. Main then waited out its 120 s
inspection timer on a failure the renderer already knew about.

**Fix.** Opening is now inside the guarded region, and a rejection reports the **same bound
failure** as an inspection rejection — same run, page and `phase=inspect`, which is the shape
`ipc-handlers.ts` parses to settle the waiter.

**The render path had the identical defect, and is fixed beside it.** `#handle` awaited
`#rasteriserFor` outside its `try` for exactly the same reason, so a PDF that would not open
also left a *render* waiting on the broker's 120 s timer with no report. Fixing only the path
the review named would have been half a fix.

**Pinned by:** `analysis-bridge.test.ts` **+2** plus `inspection-teardown.test.ts` **+1** (the
report side, and the main side: the waiter is gone, the run settles instead of hanging, and the
`pendingInspectionsForTest` count goes 1 → 0). **Negative controls:** moving the inspection open
back outside the `try` fails the bridge test; making `failInspection` never settle fails the
service test.

### Reconciling the report with the independent run

The review asked for four distinctions the earlier wording blurred. Recorded as it measured
them, not as I would prefer them to read:

* **Crash driver, two attempts, not one.** `mid-call --pages 1-5` passed (**1** durable commit,
  **9** new calls, **11** total). The **first between-pages run did not** — it sampled the run
  still `running` at **4/10** after the driver's fixed wait, and the cause was **not
  established**. Its rerun passed (**3** durable commits, **7** new calls, **10** total). Both
  *passing* runs finished 10/10 on the same run ID with no committed-page resend. Earlier
  report text quoting the between-pages numbers without that failed attempt was incomplete.
* **Fixture preparation is a precondition, not a detail.** In an isolated archive before
  `npm run fixtures`, the suite was **484 passed, 5 failed, 9 skipped** in both modes, and all
  five failures were fixture-dependent PDF page-count checks. After `npm run fixtures`, both
  modes pass. Every figure in this report (498/498 as reported, **531/531** now) is a run with
  the gitignored papers present; a fresh clone that skips `npm run fixtures` will not see it.
* **Built-app mixed-wire evidence is separate and temporary.** A temporary
  `scripts/reviewer-mixed-wire.mjs mid-call --pages 1-5` run, exit 0, on one synthetic PDF with
  text and image pages, captured **3 digital calls (all text-only)** and **8 vision calls with
  images**; the app saved `textRuns: 24` and the exact `[2 markah]` maximum of `2`, and the
  non-text page saved `producer: vision`. **The kill was during a vision call**, so this is
  **not** a digital in-flight kill test.
* **The digital recovery evidence is injected, not built-app.** The digital close/reopen suite
  uses an **injected** caller; it is not a built-app run.
* **Unverified, unchanged:** first clean build assets (**14/17** before `npm run fixtures`,
  **17/17** prepared), packaged resources, live provider behaviour, Windows, real underline
  recall. Smoke **22/22**.

---

## 15. Round 5 — the three remaining assigned-mark forms **[V]**

The round-4 re-review reproduced three more forms of an **explicitly assigned** printed maximum.
All three are fixed below, with the reproduction first. **0 paid calls**; local replies only.

### T1. Three forms that committed a wrong page

**Reproduced, all three.** My own parser probe agreed with the reviewer's task-level run:

| Source label | Before | After |
|---|---|---|
| `2? marks` | **silently vanished** — read as prose, so the assigned maximum disappeared and the page committed with none | unreadable, label kept, page fails `null_mark_value` |
| `[2� markah]` (`�` = missing-character glyph) | committed a definite **2** | unreadable, label kept, page fails `null_mark_value` |
| `[2 + 2 markah]` | committed a definite **2** (a `Set` collapsed two tokens to one value) | unreadable, label kept, page fails `null_mark_value` |

**Cause, and why round 3 did not catch it.** The round-3 fix replaced the digit scan with a
`readQuantity()` that rejected any `?` and collapsed digits into a `Set`. That is a **scan over
the label**, not a match of the label. It therefore had three holes: a `?` that was not literal
(the replacement glyph) passed; two equal-digit tokens (`+ 2`) collapsed to one value; and a
label the *shape* test called prose (`2? marks`) never reached the extractor at all, so an
assigned cell vanished through `if (!mark) continue`.

**Fix: a grammar, not a scan.** `parseMarkCell()` matches the **whole label** against exactly
three supported forms and returns the value (or `unreadable`) in one step:

| Form | Readable when |
|---|---|
| bare digits | the whole label is one number (`2`, `10`) |
| bracketed `[q]` / `(q)` | the interior is one number, optionally followed by one unit word (`[2]`, `[2 markah]`, `(1)`) |
| number + unit | the digits and one unit are the whole label, whitespace only between (`2 markah`, `2 marks`) |

Any mark-*shaped* label that is not one of those is **unreadable**: a bracket containing a
digit, `?` or a unit word, or a label starting with digits and ending with a unit. That covers
all three of the reviewer's forms plus the round-3 ones, without enumerating them.

**Assigned cells can no longer vanish.** The `if (!mark) continue` path is unchanged for genuine
prose, but every mark-shaped form now returns a `PrintedMark` with `value: null` rather than
`null`, so the normaliser reports it in `unreadableMarks` and the page fails visibly. That is
the property the reviewer's `2? marks` case turned on.

**Pinned by:** `source-marks.test.ts` (**34**, was 22) — the three new forms plus `[2 / 3 markah]`
as unreadable-in-`unreadableMarks`, six readable forms still committing their printed values, and
prose/identifiers still not marks so the body scan stays excluded. The round-3 forms and the
shape table keep passing. **Negative controls:** restoring the round-3 "first digits" scan fails
**all five** ambiguous bracketed cases *and* the shape table; restoring the prose classification
for `2? marks` makes it vanish again.

### What this round did NOT change

* The readable forms (`[2 markah]`, `2 marks`, `[10 marks]`, `(1)`, `2 markah`, `7`) read at the
  same values, in **one** call.
* The PDF-open fix from round 4 is untouched: both the measurement and render paths still report
  a bound failure, and both regression tests still pass.
* Prose and identifiers are still excluded from automatic body scanning; the grammar only
  widens what counts as *unreadable*, never what counts as a mark.
* No limit (timeout, image cap, guardrails), owner decision, dependency, IPC, preload or CSP
  change. No UI, no future features, no Gate 3c.

### Model and session (owner asked for this to be recorded)

The owner changed the underlying model for this correction, so it is recorded here rather than
left implicit:

| | |
|---|---|
| Model | **`asai/deepseek-v4.1-flash-1017`**, provider `asai`, reasoning `high` |
| Session | **`01a1fda3-6e06-7571-bd10-6cc02b03b9d2`** (`/home/psyop/Projects/SPM-harness`) |
| Tip at start | `379dbc58678ba4211ce67670fa3c970515fea8f1` (verified, plus the Round-4 review SHA-256 `d49dc02a…`) |

Every number in this section was produced **in this session, on this host, with that model**,
using the same tests, the same generated fixtures and the same scope as the previous rounds.
Nothing was carried over from a different model's run: the three cases were reproduced from
scratch first (my parser probe matched the reviewer's task-level result before I changed any
code), the negative control was re-run against the new implementation, and the full matrix was
re-executed after `npm run fixtures`. The correction is deterministic — a label grammar, not a
model judgement — so the model choice does not affect the evidence, but the provenance is
stated so the reviewer can hold it to the same standard.

---

## 16. Round 6 — the explicit-assignment invariant **[V]**

The round-5 re-review reproduced **four** forms and, more importantly, named the actual defect:
`? marks`, `?2 marks`, `\uFFFD marks` and `[\uFFFD]` were each **explicitly assigned** as a
printed maximum, and all four pages **committed after one call with zero maximum observations**.
That is not a spelling problem. **0 paid calls**; local replies only.

### U1. The invariant, not another spelling

**Reproduced.** My own probe returned `null` for all four labels, and `addMarks()` did
`if (!mark) continue` — so a **parser miss** on an item the model had **explicitly named** was
treated as permission to skip it.

**Why rounds 4 and 5 did not catch it, and why this fix is different.** Both earlier rounds
narrowed the *parser*: round 4 rejected a literal `?`, round 5 replaced the scan with a grammar
over the whole label. Each fixed exactly the spellings it was shown, and each left `if (!mark)
continue` untouched. Recognising every possible way a printed quantity can be mangled is
**unbounded** — the next spelling always exists. Requiring an **assigned** cell to be readable is
**one rule**.

**Fix, one line of policy in one place.** On the explicit mark/total path only:

* a readable value is stored, exactly as before;
* a cell that yields no value **or no parse at all** is reported in `unreadableMarks`, using the
  **item's own printed text** as the label — because an unrecognised cell has no parsed label, and
  the failure must still name the cell;
* the page then retries to the cap and settles `null_mark_value` instead of committing without
  its assigned maximum.

**Genuine prose or an identifier, assigned as a mark, is REJECTED rather than stored** — which is
what the review asked for explicitly. A prose line named as a `maximum` now reports as unreadable
and fails the page; it does not become a mark, and it does not vanish.

**The body-text heuristic is untouched.** The invariant applies to **assignment**, never to
scanning. When the reply names no mark lists, an unassigned body line that is not a mark is still
simply not a mark, so a question number still cannot become a criterion.

**Pinned by the invariant, deliberately not by a spelling table.**
`digital-routing.test.ts` **+3** (20, was 12) runs **six** assigned forms through the **real
Durable task** — including `marks` and `[ ]`, which were never in any review — and asserts the
page **fails** `null_mark_value` after **2** calls (`retryCap: 1`), nothing stored, nothing
skipped. `source-marks.test.ts` **+3** (44, was 34) pins the same invariant at the normaliser
level over eight forms, plus prose/identifier rejection and the unaffected scan. A suite that
enumerated characters would repeat the mistake, so the assertion is *"assigned ⇒ value or
visible failure"*, which no new spelling can escape.

**Negative controls:** restoring `if (!mark) continue` fails **all six** task-level cases and the
normaliser cases; the readable forms (`[2 markah]`, `2 marks`, `[10 marks]`, `(1)`, `2 markah`,
`7`) still commit in **one** call.

### Two pre-existing tests this change corrected, stated plainly

Neither was weakened to make the suite green; both were **wrong** under the invariant:

* `a scheme page's mark cell is a criterion…` used the shared fixture whose criterion slot holds
  `(i)`. With the invariant, an **assigned identifier** is now (correctly) reported instead of
  skipped, so the test now uses its own page with a real criterion `1` and asserts **both**
  observations. The claim it exists for is unchanged and strengthened.
* My own round-4 test asserted that prose **assigned** as a total is "not a mark" with no
  unreadable report — which is precisely the silent-skip path the review reproduced. It now
  distinguishes the two questions: **scanning** prose is not a mark; **assigning** prose is a
  claim to reject visibly.

### Model and session

| | |
|---|---|
| Model | **`asai/deepseek-v4.1-flash-1017`**, provider `asai`, reasoning `high` |
| Session | **`01a1fda3-6e06-7571-bd10-6cc02b03b9d2`** |
| Tip at start | `c49dcb557a815367600534bbeaa8d1e8064d1f9c` (verified, plus Round-5 review SHA-256 `b1631185…`) |

The four forms were reproduced from scratch before any code changed, the negative control was
re-run against the new implementation, and the full matrix was re-executed after
`npm run fixtures`. The fix is deterministic policy, not model judgement.

---

## 17. Recommendation

**This gate is ready for review.** It is a build gate with **0 paid calls**, so nothing here
depends on a provider being reachable or affordable. What the reviewer should check hardest:

* that the digital path really cannot send an image (§7 lists four independent proofs, and one
  test per proof);
* that a structure reply which would change what the page means is refused rather than
  repaired (§6);
* that "underline is BUILT" is scoped to the digital path only, with its ambiguity stated
  (§4, §10.4);
* that the parallel-suite fix in §9.1 is a product fix, with the parent's clean 8/8 and the
  post-fix 8/8 both given.

**Not reviewed, not approved, not continued:** Gate 3c has not started, and I am stopping here.
