# PDF initialization and marks alignment — Phase 3 design

Status: documented design, **not implemented**. **Gate 1 PASSED** (spec §4A.18);
**Gate 2 contract APPROVED** with caveats ([`handoff/decisions.md`](handoff/decisions.md)
§18); **Step 3 not started** (split into 3b-vision then 3b-native, decisions §19.1).
Master spec **v4.7** is authoritative. Per §15b.4 the first analysis now begins only
after a single confirm dialog ([Start analysis] / [Not now]), so step 2 below is
amended: both PDFs initialise **after** that dialog, not unconditionally at creation.
This document explains initialization and the question-first data flow; the output
contract is in [`phase3-contract.md`](phase3-contract.md).

## Session creation and initialization

1. Copy the question and scheme PDFs into the session folder, leaving the
   originals untouched. Record their hashes and commit the manifest.
2. Initialize **both** PDFs after the owner presses **[Start analysis]** in the one
   confirm dialog (decisions §15b.4, spec §4A.19). [Not now] keeps the session with
   a red icon and Analyze available. Missing provider/model/schema prerequisites
   must leave a saved local session with a visible blocked reason, not select
   defaults or discard it.
3. Read each page through the hybrid path: usable native PDF text/font/position
   data supplies exact content; scanned or watermark-only pages require vision.
   A model supplies only structure that the native data cannot determine.
4. Preserve committed page results, progress and Stop/resume. Explicit re-runs
   create a new analysis. Opening a session must not silently pay to repeat all
   initialization. Detailed recovery/transport contracts belong to Gate 2.

## Recommended question-first data flow

Read the question paper first to produce a read-only index of:

- paper identity, question identifier and alphabetic subpart;
- raw section heading, or `unspecified`;
- printed mark allocations with source page/label evidence;
- roman-child observations and cross-page parent identity;
- question geometry, figure placeholders and stimulus references.

Pass that index as **context** to scheme structure analysis. The host passes
structured data; this does not require two autonomous agents talking to each
other. The scheme must still be transcribed faithfully, not rewritten to agree
with that index. The scheme phase reads all relevant scheme pages, preserving
bold/underlined body anchors and its own printed mark evidence.

Align using **paper + question + subpart**, not question number alone. The
owner-confirmed Sejarah scheme contains K1 and K2: exclude K1 entries from K2
alignment/totals, even where numbering overlaps. Roman children group under their
alphabetic parent. Page-fragment mark observations must not become duplicated
question totals. Compare question and scheme evidence and visibly flag mismatch,
missing context or ambiguous membership rather than guessing.

This ordering is a recommendation for the next contract/probe, not an implemented
scheduler. It must retain page-level recoverability when implemented.

## The scheme often already prints maximum marks

Yes: maximum marks need to be **extracted and classified**, not invented.
The supplied Biologi scheme has individual `Markah` cells and a separate `Jumlah`
column. The native probe associated the sampled rows as follows:

| Scheme unit on that page | Criterion mark cells | Explicit printed total |
|---|---|---|
| 1(a) | 1, 1 | 2 |
| 1(b) | 1, 1 | 2 |
| 1(c)(i), a fragment of parent 1(c) | 1 | 1 |

The last row's total is not automatically the whole parent 1(c) maximum.
Additional roman children may continue on another page.

The image path currently returns lists such as `[1, 1, 2]` without distinguishing
component marks from the total. Summing that list gives 4 instead of 2. The source
PDF is not missing the maximum; **the model-output shape loses the distinction**.
The native structure probe already keeps component and total cells separate.

A scheme may offer many acceptable points or alternatives but state “any two”
or “maximum 4”. The number of available points, their sum, or their largest value
is not a safe substitute for a printed cap. Preserve selection instructions
verbatim; extracting a cap is not grading a student's answer.

## Required distinctions for the next marks probe

The next shared output shape needs to distinguish:

- **Question allocation:** printed on the question paper, with evidence.
- **Scheme maximum:** explicit printed cap, scoped to paper/question/subpart/
  roman child as appropriate, with evidence; unknown remains null.
- **Criterion marks:** individual point values, not additional maxima.
- **Alternative/selection instructions:** the scheme's exact wording.
- **Alignment status:** agreement, mismatch or unresolved, preserving both sources.

Question marks can help locate and verify scheme entries. They must never silently
replace a conflicting printed scheme cap. A duplicated BM/English label is one
allocation, not two. Neither criterion values plus their total nor repeated page
fragments should be summed into an invented cap. Typed observations must produce
consistent semantics on both digital and scanned paths before Gate 1 passes.

## What remains in Gate 1

1. **Typed marks re-probe:** separate criterion values, explicit maxima and
   selection instructions on the existing digital and scanned scheme samples.
   Verify no duplicated totals, no fabricated caps and retained bold anchors.
2. **Answer-entry geometry decision and test:** proposed clarification is to
   retain response-only labels such as J:/K: in transcript but outside the
   question rectangle. This is not yet owner-approved. Then inspect annotations
   for complete question/own-diagram coverage and exclusion of answer lines.
3. **Continuation sanity check:** reconcile neighboring sample pages using actual
   identifiers, not the model's unreliable `continuesToNextPage` boolean. Prove
   parent grouping and marks counted once in a throwaway check; the checkpointed
   implementation and kill test belong to later gates.
4. Preserve raw outputs/annotations, run test/typecheck/build, update progress,
   commit and report an explicit GO/NO-GO. Stop for approval before Gate 2.

Already passed on the tested samples: scheme-body bold preservation (2/2 Biologi,
3/3 Sejarah at both resolutions), parent grouping/no furniture blocks, question
heading extraction, literal figure placeholders, and native scheme item
association (71/71 accounted once). These are sample passes, not whole-paper
certification. Genuine scheme-body underline recall is still unmeasured because
these sampled bodies contain no underlined anchors; decorative cover/header
underlines are not a gate blocker.

No new model search is currently indicated. Gate 1 does not require building the
Harness, production schema parser, IPC/UI or recovery machinery. Those must not
be added merely to make a probe appear complete.

Evidence: [closure probe](phase3-closure-probe.md),
[probe prompt](phase3-closure-prompt.md), master spec §4A.16.
