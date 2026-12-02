# Gate 5 — FINAL COLLECTION EVIDENCE addendum

## Disposition

**Collection settled; Gate 5 remains BLOCKED / acceptance incomplete. No Gate 5 PASS.** The same sealed full-stage resume finished the previously unstarted Sejarah selection without resending Biologi. Final collection contains **94 terminal records: 85 committed + nine failed**, not 94 successful source extractions. Sejarah satisfies the narrow technical completion/deadline criterion, **not source-quality acceptance**. The existing nine Biologi scheme failures and accepted-source P1 findings remain unchanged and sufficient blockers.

This is a separate addendum to `gate-5-incomplete-full-audit.md`, which was not rewritten. Its SHA-256 at this review is `5f08f02c2abe257021a001b154f30bc97d955e431ded05ed0d6f66cb884443ae`. That report's first78 checkpoint, sources and coverage qualifications remain valid historical evidence. Its then-missing finished receipt and zero-Sejarah result are interruption facts, not descriptions of the now-settled collection.

Method: read-only local artifact/source audit under decisions §§43–44 and master-spec §§4A.33–4A.36. No app requests, network/provider requests, profile/credential access, evidence edits or repository changes. Only this new managed report was written. No source-quality threshold, safety guard, retry rule or owner verdict is waived.

## Final receipt, provenance and reservation verification

All paths below are relative to `tmp/gate-5/source-corrections/` unless noted.

| Artifact | Independently computed SHA-256 |
|---|---|
| `campaign-source-v433b/full/finished` | `3e21b65b145ffdf7f42f00f68a5bc4efe2553f287f06ce4c9220fd3118763b9c` |
| `campaign-source-v433b/full/approval.json` | `5299ba083161e347c6f9d2c459278c11b507a7525eff37c4dcdf80a72b85202f` |
| `campaign-source-v433b/full/live/attempts.jsonl` | `502e0244eb67e065e6a591cd9ee0303a086f47ddd2feb1e596f92fd45de87b2f` |
| `campaign-source-v433b/full/live/committed-pages.private.json` | `96a176b2abb46e9bcf2b478e8b548181428b83f9f3e319eacca0ada34c573573` |
| `campaign-source-v433b-admission/full/reservations.jsonl` | `3f914df70a8b9769316297577f2679595bd53cd1a27ec7ca32ef05d53d0f07be` |

The three approval/journal/evidence hashes exactly match `full/finished.artifacts`. `finished` records **115 full, 119 campaign, 14 prior, 133 aggregate**, and **`sourcePass:false`**. It is an operational collection receipt, not independent source acceptance.

Independently rebuilt SHA-256 of the journal prefix through each attempt line: **115/115 ordered witness entries match exactly**, seq1–115. The final journal retains the entire frozen `v433b-full-interruption/attempts.jsonl` byte prefix. Reservations79–115 are **all Sejarah**, 37 sends; no Biologi attempt appears in this suffix. The final parsed Biologi case object is **deep-equal in its entirety** to the interruption export's Biologi object, including case/state, all58 page records and stitched units. This is stronger than checking its status totals alone; no failed-page repair, geometry rewrite or hidden Bio resend appears in the audited evidence.

Reverified **220/220 approval-bound execution files**, **97/97 gold manifest entries**, and **all four original PDF hashes**. The candidate binding remains the unchanged sealed candidate identified as `557540e` in the task. Every attempt fingerprint/label/effort matches the approved allowlist; no per-fingerprint count exceeds3. There is one journal approval, **115 attempts, 115 HTTP200 headers, three aborts and no transport-error records**. HTTP200 headers are not proof that a response finished: all three cutoffs obtained headers before body/deadline completion.

Accounting is **115/282 full; 119/294 fresh campaign; 14 historical +119 =133 aggregate (cap308)**. The 37 new reservations increase the earlier96 aggregate to133. Unspent allowance is not permission for manual Retry/Analyze again, a new campaign or terminal-page resend. The separately accepted exact four-input check is preserved, not rescored or widened by this addendum.

## Keys, routes, completion and deadline evidence

| Pair | Exact selected keys | Final status | Calls |
|---|---|---|---:|
| Biologi | q:01–q:29; s:01–s:29 | 29 question committed;20 scheme committed;9 scheme failed |78|
| Sejarah | q:01–q:12; s:02–s:25 | **36/36 committed**, zero failures |37|

There are no missing/duplicate selected page keys, no Sejarah s:01 K1 grid accidentally included, and no additional selected pages. Biologi uses vision question/digital scheme records; **all36 Sejarah records use vision**, both slots. Biologi's failed digital records remain placeholder failure documents, not successful native transcripts. The unchanged Biologi run is `run-mx4dbdrr-a7fec6f2`; Sejarah is `run-mx4ekafe-4cae9be3`, subject/session suffix52/5c and schema `spm-sejarah`. Every successful page records medium thinking, null maxOutputTokens and null temperature; no override was introduced. Approval/meter bindings remain the configured `asai/gpt-6.1-sol` chat-completions destination, not a new route or provider accuracy experiment.

### Sejarah narrow technical deadline criterion: satisfied

- Exactly one Sejarah retry: **scheme physical15 attempt1**, reservation104, started `08:06:55.360Z`; HTTP200 headers after5,607ms, abort after59,941ms on the reservation clock. Main log labels it `timeout` at `08:07:55.463Z`, with2,000ms backoff. Attempt2 succeeds; final page latency36,205ms and attempts2.
- Main Sejarah log independently records **37 task starts,36 commits,one retry**, and settled complete36/36 at `08:13:12.099Z`.
- Two Sejarah40s warnings: **s:12 attempt1** (40,077ms; committed latency45,957ms) and **s:15 attempt1** (40,004ms; cutoff). No other Sejarah retry/cutoff is present.
- Therefore **one of36 selected Sejarah pages had any cutoff (2.78%)**, meeting the criterion of at most one, with all36 eventually committed. This is not zero cutoffs, not37 clean first attempts, and not a semantic/source-quality pass.

Whole full-stage cutoffs are now **three**: Biologi q5, Biologi s4 and Sejarah s15, all on attempt1 then recovered automatically. Existing nine malformed Biologi pages exhausted their three attempts without success. Across full collection there are21 retries:18 malformed retries plus three timeout retries. Five Biologi40s warnings plus two Sejarah warnings give seven warning events. Biologi s12's slow malformed reply is not a fourth cutoff.

### Timings and usage: available, but censored

| Exported terminal reply latency | Min / median / max (ms) |
|---|---:|
| Biologi question (29) |13,854 /22,103 /53,088|
| Biologi scheme terminal records (29, including9 failed) |4,543 /14,436 /38,314|
| Sejarah question (12) |10,635 /21,232.5 /38,224|
| Sejarah scheme (24) |12,285 /27,266.5 /45,957|

These are **terminal reply fields**, not all-attempt latency distributions, page end-to-end time including retries, or uncensored provider response latency. In particular the successful36,205ms on Sejarah s15 excludes its first60s cutoff/backoff. Cutoffs are censored at the host deadline; do not present maximum45,957ms as proof every Sejarah request finished below60s. Biologi failed records retain final held-reply latency rather than total work across three attempts.

Summing exported terminal-record usage gives Biologi **287,404 input /37,078 output** tokens and Sejarah **216,372 /38,853**; combined **503,776 /75,931**. These are **available reported terminal usage only**, not all115-request billing totals: `page-task.ts` stores the final held/input reply usage, not a sum over retry attempts; timeout usage and discarded retry results are not recoverable from these terminal fields. Reasoning tokens report0, which is not independent proof no reasoning work occurred. All94 cost fields are null: no price or complete spend total is available. Biologi s19 retains `zero_anchor_scheme`; Sejarah records no page flags. Pairing logs include suspicious/unresolved signals, not semantic acceptance.

## Selected Sejarah source-first comparison — limited coverage

Personally read eight frozen Sejarah PNGs and their source-ledger entries **before comparing the corresponding collected blocks, marks, transcripts and available accepted units**:

- Question physical **2,3,4**.
- Scheme physical **2,3,5,15,16**.

This is **8/36**, not exhaustive Sejarah source scoring. Together with the prior report, this reviewer has directly inspected31 full-stage source renders, including nine failed sources; that is still not94-page quality acceptance. Hashing97 gold entries does not expand visual coverage.

### Confirmed source-appropriate extraction within this selection

- **q2:** accepted1(a)/1(b) boxes `(.177,.222,.531,.015)` and `(.177,.352,.687,.042)` cover the actual prompts, excluding dotted writing lines and the separately linked shared Melaka introduction. Allocations2/4 and local tagA match. The i)/ii) response-line labels are not promoted into independently worded Roman questions. Section40 is separate, not a question maximum.
- **q3:** accepted unresolved `(c)` box `(.177,.112,.695,.155)` retains own administration extract/source and follow-up question, stops before writing lines, allocation4, unspecified section. No absent Arabic1 is borrowed from q2 or the scheme.
- **q4 / s5:** question2(a)/(b) allocations are visibly **3/3**, while scheme2(a)/(b) maxima are visibly **2/4**. Both are correctly retained with `mark_mismatch` drift, not rewritten to match. Scheme criterion counts6/12 and selection2×1 /4×1 agree in these two groups. Question2(c) retains its own boxed extract and allocation4. These mismatches are **genuine source disagreements**, unlike the invented Biologi q4 IDs diagnosed previously.
- **s2:** correct1(a) maximum2 with two criterion1s;1(b) has15 printed criterion1s and **no maximum printed on this page**. No copied4 is inserted. Body-bold instruction/law anchors retained. The scheme asks written laws/content, while q2 asks general state characteristics/administrative excellence: the real differing stems remain in transcripts.
- **s3:** unnumbered continuation remains unnumbered, retaining21 separately printed1s, including the anomalous standalone1 above the law heading; final cap4 is separate from criteria. Bold `Undang-undang Laut Melaka` and candidate instruction retained. Literal **H51 /H6f /H7c /H7d** sequence preserved rather than “corrected.” Do not infer1(b) solely from previous-page context or silently assign the stray1 to a fabricated criterion.
- **s15:** physical page15 has printedSOALAN6, so6(a)/6(b) are source-backed; maxima4/8, criteria9/13, selection4×1 /8×1 and bold task instructions are retained. Correct successful retry is technical evidence, not authority to ignore the initial cutoff.
- **s16:** `(c)` remains unresolved, unspecified section; own eyewitness extract, task, nine criterion1s, maximum8 and bold `Mesej (dalam petikan)`/`Kesan buruk` are retained. No Arabic6 is invented. The question/scheme extracts must not be conflated across slots.

None of the eight inspected renders prints a body underline, so this subset supplies **no Sejarah underline recall measurement**.

### Additional source discrepancies requiring offline follow-up

1. **s16 spurious figure:** collected `fig-1` at normalized `(.693,.938,.068,.042)` encloses the **promotional QR code** below the scheme content, not a question/scheme stimulus. Frozen ledger's source figure count is0, consistent with direct render inspection. The figure is not referenced by the `(c)` unit and lies outside its accepted fragment; report the extra figure evidence precisely, not an alleged swallowed question box. Exclude promotional furniture without suppressing real stimulus figures.
2. **s15 transcript glyph corruption:** source prints `[Mana-mana 4 x 1]`, and the structured selection label correctly retains that string; the transcript instead contains **`[หมana-mana 4 x 1]`**, introducing Thai-script characters absent from the source. Preserve raw evidence and correct source transcription offline; structured marks being right does not make the transcript exact. No conclusion about the prevalence of confusable/script corruption on unreviewed pages is justified.

These bounded checks distinguish genuine paper disagreements from extraction defects. They do **not** establish scheme-body formatting precision/recall, every accepted box, all IDs/marks, figure recall or semantic pairing over36 Sejarah pages. Unscored Sejarah question pages: **1,5–12** (nine); scheme pages: **4,6–14,17–25** (19). All36 have technical/status/accounting review;28 lack direct visual quality scoring here. Prior Biologi visual/scoring limitations remain unchanged.

## Supplemental viewer: isolated intervals reproducible, whole acceptance unmet

Second launch `campaign-source-v433b/supplemental-viewer/launch-EhZJ36/summary.json` SHA-256 is `6ce7b5f6d58fdb0e4efe70400fdd33ec84bb211b092eb62b7b92b448f9aaddf2`. It contains **one Sejarah receipt only**, run `run-mx4ekafe-4cae9be3`, renderer isolate `de53b6443e3bd6bb`, no forced cleanup, and an explicit **`Supplement CDP timeout: Runtime.evaluate`**. The summary's `exit.code:0` is collection/controller exit, not proof the observer succeeded: resume log explicitly prints `SUPPLEMENT UNMEASURED` after the stage stop.

Recomputed using exact observer frame-count boundaries: **92 retained same-running-run observations,59,464.5ms,172 actual scroll changes,3,567 frame deltas,p95 16.70000000001164ms**. Every retained observation shows visible document, painted question and scheme panes, legacy sampler stopped, and bracketing state on the same running run. Three setup observations were excluded. This is a small10px alternating-scroll sample, not fast whole-paper stress.

The prior launchddJUg9 supplies isolated Biologi metrics and its own global failure; EhZJ36 supplies isolated Sejarah metrics and another global failure. **Do not merge the two partial receipts into a successful whole-viewer acceptance receipt**, or hide the global CDP errors because individual p95 values are reproducible. A final whole-viewer acceptance claim is unavailable. The initial sealed viewer-preparation timeout cause also remains unestablished; successful resumed collection does not retrospectively diagnose that interruption.

## Offline heap snapshot/extended-series cross-check

Read `v433b-heap-retainers/snapshot-summary.private.json` and independently parsed all four V8 snapshots' node metadata, type/name counts and `self_size` fields. **Both type-delta summaries match exactly.** These are JavaScript heap self-size observations, not retained-size ownership or total-process/native-memory accounting.

| Process | Non-native self-size growth | Code contribution | Object self-size net | Selected object counts baseline→after40 |
|---|---:|---:|---:|---|
| Main |305,312B|300,484B|+740B|Object6641→6668;Promise418→418;Map135→135;Set108→108|
| Renderer |215,576B|212,412B|+1,788B|Object1162→1210;Promise5→5;Map17→17;Set14→14;FiberNode212→212|

Snapshot native names are literally `LayoutShift` **44→150** and `LayoutShiftAttribution` **73→215**; native self-size net is+18,024B main /+89,684B renderer. These names/counts suggest measurement/browser activity worth investigating, **not a demonstrated application leak or proof of harmlessness**. The parent-supplied attribution of new main objects to stack-rooted measurement metrics was not independently reconstructed with retaining-path/dominator analysis in this addendum; do not elevate that assertion from counts alone. Likewise zero counts under particular unminified constructor names would not prove minified equivalents absent.

Snapshot evidence hashes:

- baseline-main: `d0a988b7b75d9d9ac90055aa4264c86c516b5703efbb22856e096988638f3779`
- after40-main: `ee74743eafb175f734ca1ce4636febbf38a94e635283c4bfb6d2105369368ecc`
- baseline-renderer: `2f397aae8083aa183f9295539099230b156b9ca9f2a9b90a0d1ac8e1835f7643`
- after40-renderer: `cdbf72f361f1489b52e20ce3c1e7c73d25b888b737cf25b10b897295c898b34e`
- summary: `52bf3f557e0c8087fceefd344d5db00c7d8e7297bfb3191af8b6fc53a7215360`

Separately inspected `v433b-heap-plateau/lifecycle.json` (SHA-256 `6a467710ba5ae084aec6d49adaa979c4e502044f0537333faf3922f1feae5094`): idle20, **eight20-cycle work blocks**, idle20. Every work block's own baseline→last-closed main/renderer delta remains positive:

| Work block | Main heapUsed delta B | Renderer usedSize delta B |
|---|---:|---:|
|1|362,216|169,412|
|2|131,108|67,616|
|3|156,716|86,796|
|4|126,132|26,616|
|5|126,684|13,648|
|6|110,880|42,208|
|7|108,452|106,888|
|8|124,072|9,148|

The last idle block has zero within-block delta, but that is **not a demonstrated work plateau**; each work block is positive and renderer deltas are not monotonically decreasing. Snapshot code-dominated growth narrows a diagnostic hypothesis but does not close the sustained-growth criterion. **No heap acceptance**, bounded steady-state verdict, causal provider claim or leak-free verdict follows from these observations. Instrumentation contamination and retained paths still require separation.

## Final constraints / owner checklist implications

The final immutable receipt resolves the earlier lack of full collection accounting and establishes the narrow Sejarah completion/deadline result. It does not resolve:

- nine failed Biologi scheme pages and original accepted-ID/box/criterion/underline P1 findings;
- partial source-quality coverage (including28 unscored Sejarah pages and35 visually unscored committed Biologi pages);
- whole-viewer acceptance and the global observer failures;
- work-linked heap growth/steady-state acceptance;
- final independent source-quality tables and the owner's verdict.

Parent's Gate5 BLOCKED/incomplete evidence report should preserve these distinctions, the exact accepted check, original interruption artifacts, full115 witness and immutable final receipt. Offline corrections must not replace the live output, invent missing parents, waive guards or relabel corrected replay as fresh provider accuracy. **Collection completion is now established; Gate5 source/heap/viewer acceptance is not.**

```acceptance-report
{
  "criteriaSatisfied": [{"id":"criterion-1","status":"satisfied","evidence":"Final finished hashes and115 reservation witnesses verified; original Biologi case deep-equal and no resend; Sejarah technical deadline result distinguished from unmeasured source quality and blocked Gate5 acceptance."}],
  "changedFiles": ["/home/psyop/.pi/agent/sessions/--home-psyop-Projects-SPM-harness--/subagent-artifacts/outputs/ae45ec39-9eaf-49c9-ab90-4efadcd0327e/review/gate-5-incomplete-full-audit.01b19d75.md"],
  "testsAddedOrUpdated": [],
  "commandsRun": [{"command":"Read-only Python JSON/hashlib journal, witness, export, observer and V8 snapshot checks","result":"passed","summary":"115/115 witness entries, finished hashes,220 candidate files,97 gold entries,four PDFs and both heap type summaries verified; isolated Sejarah metrics recomputed."}],
  "validationOutput": ["94 terminal records =85 committed +9 failed", "115full /119fresh /133aggregate attempts", "Sejarah36 committed in37 sends; one of36 pages had any cutoff", "Eight selected Sejarah source renders directly inspected;28 remain visually unscored"],
  "residualRisks": ["Known Biologi source P1 failures unchanged; no exhaustive94-page source-quality pass", "Global observer errors prevent whole-viewer acceptance", "Positive extended heap work-block growth remains; counts do not establish retaining paths or acceptance"],
  "diffSummary": "New managed final-collection addendum only; original interruption audit and repository/evidence preserved.",
  "manualNotes": "No app/network/provider requests or profile/credential access. Snapshot summaries independently recomputed, but supplied stack-root attribution not independently reconstructed. Gate5 remains blocked; no owner verdict supplied."
}
```
