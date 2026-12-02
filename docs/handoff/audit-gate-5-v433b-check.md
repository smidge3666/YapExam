# Independent Gate 5 four-input check source audit

## Verdict

**accept-check-source — unresolvedSourceIssues: 0.** Independent visual comparison of all four physical-page-2 source renders with the retained committed pages **and accepted units/fragments** supports source acceptance of this check only. No substantive source extraction, accepted-question-box, mark-scope, ID, tag, scheme-body bold/underline, or linkage issue was found within this four-input selection.

This is **not** full-stage admission, 94-page acceptance, heap acceptance, whole-paper pairing acceptance, or Gate 5 acceptance. Same-candidate guard verification and the full stage's own preflight remain separate requirements. Four commits were treated as operational coverage, not proof of correctness. Neither failed prior reviewer run was used as acceptance; the historical source-audit report was not used as truth.

Machine-readable judgment for parent serialization (no reviewerRunId or reportSha256 is invented):

```json
{
  "disposition": "accept-check-source",
  "unresolvedSourceIssues": 0,
  "approvalSha256": "93011d69b2c6bb4b66bb8f4c75b01123026973466606299852bdc565f46ed435",
  "journalSha256": "18e55bc541269d4156803b0d2b4893eece65a3f4dd38428d75b618d20d6abd4f",
  "evidenceSha256": "11208c3501ca0a1638ba1096d7a1064c605d15facb912d031761a890260aa5d1"
}
```

## Authority, method, and binding

Read relevant authority: `master-spec.md` §4A.34 and the adjacent source-correction scope (§4A.36), `docs/handoff/decisions.md` §§43–44, `docs/handoff/gate-5-plan.md`, the two bound schemas, and `scripts/gate-5-campaign-guards.mjs`'s audit contract. No app launch, network/provider request, credential/profile inspection, delegation, source-truth edit, or campaign change was made. Only this managed report was written.

Repository tip inspected: `2cb4eea8033cd7b51ca159ad4eb2ccb36e2f8b82` (documentation tip for candidate `557540e`). Read-only SHA-256 comparison found **220/220 approval-bound candidate files unchanged**, including built assets, prompts, schemas, and measurement scripts. All four original PDF hashes match `check/approval.json`'s source bindings. The `../full-gold/freeze-manifest.json` hash matches the approval's gold binding (`91231518bb60cac64c4f95ff3a21f683ffa3c02b711a3bc5959c752060ea1fed`); **97/97 manifest-listed render/ledger hashes match**. Hash verification of other pages is provenance verification, not visual review of those pages.

Personally opened and read all four `../full-gold/{biologi-question,biologi-scheme,sejarah-question,sejarah-scheme}/page-02.png` renders and all four corresponding `../../credential-restart/pilot/gold/*-p02.png` renders. Each corresponding pair is byte-identical. Compared their visible content with the frozen ledgers, then the retained page transcripts, blocks, observations and `units` in `../campaign-source-v433b/check/live/committed-pages.private.json`. Accepted geometry below comes from `units[].fragments[].box`, not merely raw proposed boxes. Geometry was compared against the source image using the recorded coordinate system; no newly drawn overlay or app screenshot is claimed.

| Physical page 2 source | SHA-256 of reviewed frozen render | Printed page |
|---|---|---|
| Biologi question | `586caa7d388a8d02e09abd6a4eaea428d07f8beeb689a8a972707fb58b9ca6ad` | 3 |
| Biologi scheme | `461b5aeb544625bfec6de687e9a538b3cf4438c87d4f5e6079128273cbb7030b` | 1 |
| Sejarah question | `15103db2b913d66e9af2b5c81520096874b58bbd56774116963d1a4f31876f0c` | 2 |
| Sejarah scheme | `3528e9c71069e87b9e4702181cd86cdde4a2bbcc481e790fa32b51e57e248dbb` | 1 |

`sha256sum` independently returned the three full artifact hashes above, exactly matching both the task's supplied pins and `check/finished.artifacts`. The retained journal has four ordered attempts (seq 1–4), one per approved fingerprint/label, all medium; no retry appears. The receipt records 4 check/campaign attempts, 14 preserved prior attempts, 18 aggregate attempts, and `sourcePass: false`. That false field is the collector's pre-audit state, not an independent source verdict, and was not modified. Both retained cases are complete, 2/2 pages each, zero failed pages, and not stale. Actual collection run IDs are `run-mx490bf1-ffd62a2f` (Biologi) and `run-mx4913xw-da844aed` (Sejarah).

## All-four source comparison

### 1. Biologi question — vision, evidence `[0].pages[0]`

The source prints `(b)`, `(c)`, and Roman `(i)`, but **no Arabic question-parent heading and no section heading**. The diagram caption `1.2` is not a question-parent ID. The accepted units correctly remain `unresolved:q:02:0` and `unresolved:q:02:1`, tagged `unspecified`; no parent `1` or section `A` was borrowed from the scheme.

- `(b)`: one allocation **2**, with its English duplicate separated in `duplicateMarks`; no Roman children. Accepted normalized box **(x .114, y .068, w .345, h .034)** covers both language prompts and excludes the three dotted answer lines and distant marks.
- `(c)`: one family with child **`(i)`**, allocation **1** scoped to `(c)(i)`, and the English repetition deduplicated. Raw intro block `(c)` plus `(c)(i)` are combined into accepted normalized box **(.115, .255, .620, .434)**, ending at y **.689**. It includes the introductory bilingual sentence, **the entire potted-plant Diagram 1.2**, its caption, the bilingual based-on line, and the final bilingual child prompt. The dotted answer line begins around y .717 and is outside. No unrelated/shared stimulus is swallowed.
- `figureRefs: ["fig-1"]` survives on the accepted `(c)` family; the recorded plant figure is `shared: false`. There is no missing/null overlay, no separate invented Roman unit, and no full `(c)` maximum inferred from this partial fragment.

Result: **2/2 expected mark-bearing families and 1/1 own figure covered**, with correct local identity limits.

### 2. Biologi scheme — native/digital structure, evidence `[0].pages[1]`

Visible `SOALAN 1` supports `1(a)`, `1(b)`, `1(c)`; `BAHAGIAN A` maps to tag **A**, retained on all three accepted units. Expected and actual observations agree:

| Accepted family | Printed criteria | Explicit maximum and scope |
|---|---|---|
| `1(a)` | X: 1; Y: 1 | 2 at `1(a)` |
| `1(b)` | P1: 1; P2: 1 | 2 at `1(b)` |
| `1(c)` with child `(i)` | Karnivor/Carnivorous: 1 | **1 at `1(c)(i)`, not `1(c)`** |

Both the raw `obs:i:136` maximum and `obs:i:134` criterion name `printedNumber: "1(c)(i)"` with `scopeItemIds: ["i:107"]`. The accepted `1(c)` unit retains both marks at **child scope**. Merely storing them under a family does not invent a parent maximum. No summing of criteria or scope loss was found.

Accepted scheme boxes (PDF points, page height 953.92) are respectively **(79.5,197.9,228.1,149.94)**, **(79.2,377.78,362.756,177.62)**, and **(79.5,599.08,373.792,122.42)**. They cover the associated scheme text/answers without merging adjacent families; there are no scheme figures. Distant numerical mark columns need not be included to preserve their separate observations.

Body bold anchors **`dua` and `two` are both retained as `<b>` spans: 2/2**, no body-anchor invention found. The actual source has no body underline; transcript has no invented `<u>` span. Underline recall is **unexercised**, not 100%. Cover, running/table headings and numeric marks are excluded from body-anchor scoring.

Result: **3/3 families, 5/5 criteria, 3/3 explicit maxima with correct scopes**.

### 3. Sejarah question — vision, evidence `[1].pages[0]`

Visible Arabic parent `1` and `Bahagian A` support resolved **`1(a)` and `1(b)`, tag A**. The source's answer-entry `i)` and `ii)` under `(a)` are blank response labels, not independently worded questions. Both raw blocks and accepted units have **no Roman children**.

- `1(a)`: allocation **2**; accepted normalized box **(.177,.222,.532,.015)** covers the nation-state-characteristics prompt and excludes response labels, answer lines, and marks below.
- `1(b)`: allocation **4**; accepted box **(.177,.352,.686,.042)** covers the complete administrative-excellence stem and instruction, ending before the first answer line.
- The Parameswara/Melaka introduction remains a separate `kind: stimulus`, `stimulusId: "stim-1"`, numbered `1`, with box **(.140,.170,.724,.038)**. **Both accepted units retain `stimulusRefs: ["stim-1"]`** without absorbing that paragraph into either question overlay. No figure is expected or invented.
- The printed **40** is preserved as a `maximum` observation in an unnumbered raw block (`number: ""`), not a subpart allocation or additional accepted question unit; the source places it under the section heading. Its whole-section scope is **not_comparable** to these two partial question allocations. `Jawab semua soalan` remains in the transcript.

Result: **2/2 expected families/allocations**, correct response-label exclusion and shared-stimulus linkage.

### 4. Sejarah scheme — vision, evidence `[1].pages[1]`

Visible `SOALAN 1` and `BAHAGIAN A` support **`1(a)` and `1(b)`, tag A**.

- `1(a)`: two criterion marks **1,1**, selection instruction **`[Mana-mana 2 x 1]`**, and explicit maximum **2**. Roman `(i)/(ii)` label the two answer entries (Hukum Kanun Melaka and Undang-undang Laut Melaka); they are **not invented children** in either raw or accepted evidence.
- `1(b)`: **15/15 distinct criterion 1s**, corresponding to F1, H1a–H1d, F2, H2a–H2c, F3, H3a–H3c, F4, H4a. **No maximum is printed on this selected page and none is accepted.** In particular, no 4 is copied from the question and no 15 is promoted from a criterion sum. F/H labels are not additional question units.
- Accepted boxes are normalized **(.088,.208,.822,.080)** and **(.083,.296,.788,.500)**. They cover their scheme text/visible criteria, stop within their own table regions, and do not absorb the introduction above `(a)`.
- The separate written-laws introduction is `stim-1`; its linkage remains on accepted scheme units, including `(b)`'s explicit reference to `1(a)`. It is not lost or duplicated inside the accepted boxes. This is a page/slot-local stimulus, not the question slot's different `stim-1` text.
- All **3/3 genuine body bold anchors** are retained: **`Nyatakan dua undang-undang bertulis tersebut.`**, **`Jelaskan perkara yang terkandung dalam 1 (a)`**, and the **`Hukum Kanun Melaka`** subheading. No missing or invented body anchor found. No body underline is visible or invented: underline recall **unexercised**. Numeric cells, F/H identifiers and table/running headings are excluded from the anchor denominator.

Result: **2/2 expected families, 17/17 criteria, 1/1 explicit maximum, and the selection instruction**, with no invented children or parent cap.

## Genuine source disagreement and limits

The Sejarah documents genuinely differ: question `1(a)` asks for general Melaka nation-state characteristics, while scheme `1(a)` asks for two written laws; question `1(b)` concerns administrative excellence, while scheme `1(b)` asks about the contents of those laws. The retained transcripts preserve **both actual stems**. This is a source disagreement, **not** an extraction error to repair by replacing either text. The partial Sejarah scheme `(b)` has no page-local cap, independently of the question's allocation 4. Biologi's missing question-parent context versus the scheme's printed `SOALAN 1` is likewise a legitimate selection asymmetry, not permission to resolve the question IDs from the scheme.

No whole-section/whole-paper total reconciliation is supported by this selection. No cross-page accuracy, full-paper semantic pairing, timeout rate, causal viewer interference, recovery, heap, Windows or owner-hardware result is claimed. Scheme underline behavior remains unexercised by these pages. Geometry conclusions concern the retained accepted fragment coordinates against the frozen renders, not a newly launched UI. All four expected question overlays are non-null and source-appropriate. No unresolved substantive source issue remains **within this exact four-input check**.

```acceptance-report
{
  "criteriaSatisfied": [
    {
      "id": "criterion-1",
      "status": "satisfied",
      "evidence": "Independently read all four physical-page-2 source renders, compared committed page evidence and accepted units/boxes, verified source/candidate/evidence hashes, and recorded scoped accept-check-source with zero unresolved substantive source issues."
    }
  ],
  "changedFiles": ["review/gate-5-check-source-audit.md (managed artifact only)"],
  "testsAddedOrUpdated": [],
  "commandsRun": [
    {"command": "sha256sum check approval.json, live/attempts.jsonl, live/committed-pages.private.json", "result": "passed", "summary": "All three full hashes match check/finished and supplied pins."},
    {"command": "Read-only Python SHA-256 comparisons of approval-bound files, original PDFs and frozen manifest entries", "result": "passed", "summary": "220 candidate files, four original PDFs, gold manifest binding and 97 manifest entries match; all four reviewed renders equal the pilot renders."},
    {"command": "git rev-parse HEAD", "result": "passed", "summary": "2cb4eea8033cd7b51ca159ad4eb2ccb36e2f8b82"}
  ],
  "validationOutput": ["4/4 source inputs visually reviewed; 4/4 question overlays non-null and appropriate; scheme body bold anchors 2/2 native and 3/3 vision; child-scoped Biologi maximum retained; no substantive source blockers found."],
  "residualRisks": ["Only this four-input selection is source-accepted; full-stage preflight/admission and full94, heap and Gate5 acceptance remain outside this audit.", "Underlines are absent in these scheme bodies and remain unexercised; accepted coordinate geometry was reviewed without launching the app."],
  "noStagedFiles": true,
  "diffSummary": "Only the managed standalone audit report was created; repository and evidence were not modified or staged.",
  "reviewFindings": ["No substantive source blockers within the exact retained four-input check; genuine Sejarah source disagreement preserved separately."],
  "manualNotes": "Directly inspected the four source images in each frozen location and the actual retained accepted fragments and marks. No previous reviewer verdict, complete status, or commit count was substituted for source comparison. Parent must serialize the judgment using the actual reviewer run identity and compute reportSha256 after finalization."
}
```
