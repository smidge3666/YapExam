# Gate 5 continuation — isolated source corrections and campaign preflight

**Disposition: incomplete.** The source corrections reproduced locally; the §43 paid check and 94-page run have not run. Prior pilot: **10 actual upstream attempts**, unchanged. New campaign: **0/294**. The four exact medium-only inputs were exercised offline, not scored as provider output. Neither this checkpoint nor a terminal app status is Gate 5 or owner acceptance.

## Candidate and source evidence

Persistent ignored execution checkout: `tmp/gate-5/source-corrections/execution`, based on `gate5-pilot-collected` (`4b037c4`). Main stays at `83093b6` with its pre-existing changes; only the authorized overlay was copied. Four original PDFs and the owner lockfile still match their recorded SHA-256 checksums. No real paper, PNG, private normalized output, or ciphertext is committed. Prior reports and failed receipts are preserved.

The native path now keeps validated product-visible printed-parent provenance; the stitcher retains unresolved same-page Roman families without inventing an Arabic parent; shared text is linked separately rather than counted as a question. When the union would enclose unrelated/shared material, the accepted `QuestionUnit.fragments[].box` stays null. [Source review round 1](review-gate-5-source-corrections.md) blocked unsafe foreign-figure unions and native stimulus/figure identifier collisions. Both assertion-level negative controls and corrected checks are retained; [round 2](review-gate-5-source-corrections-round2.md) closed those findings. The only deadline change is a controlled clock in its test. Nothing here demonstrates accuracy of the edited prompts at the real provider.

[Independent provenance review](review-gate-5-frozen-provenance.md) checked the source inventory before new collection. The driver rehashed all **94 source renders**, **3 frozen ledgers**, **4 original PDFs** and the prior journal, without correcting frozen source truth. Sejarah scheme physical page 1 (K1 answer grid) remains out of scope. Do not treat limited typography anchors as exhaustive recall or score raw block boxes as accepted overlay geometry.

## Offline validation

| Check | Result |
| --- | --- |
| `npm run fixtures`; `npm test` | **711/711**, 52 suites; focused source/deadline historical receipt **19/19** |
| `npm run typecheck`; `npm run build` | Both pass in the isolated checkout |
| `node scripts/smoke.mjs`; `npm run test:phase2`; `node scripts/gate-4-app.mjs` | **22/22**, **18/18**, **40/40**, respectively |
| `node --test scripts/gate-5-{campaign-guards,attempt-meter,credential-context}.test.mjs` | **20/20**; includes rollback to older valid prefixes, removed rows/witness, evidence aliases/hardlinks, and malformed/unbound approval/audit controls |
| `node scripts/gate-5-recovery.mjs <private-output>` | **3/3** real-PDF loopback UI cases, same run and no committed resend: mid-vision **2 before / 4 after**, between pages **1 / 4**, mid-native **4 / 2** |
| `node scripts/gate-5-remove-order.mjs <slot>` | Both Linux slot controls passed; independent originals retained unchanged. No Windows claim |
| Anchored four-input `prepare` | **4/4** unique medium payloads learned; **4/4** strict loopback sends and commits, no paid sends. Normal product main confirmed available protected credential with no transport and no plaintext export. This is not provider auth/quality evidence |

The [first campaign guard review](review-gate-5-campaign-preflight.md) blocked paid use. Its follow-up candidate keeps controller/writer leases and the one-shot admission and fsynced reservation-prefix witness outside the movable output tree. Resume rejects inconsistent journals and missing evidence. It also rejects aliased evidence, uses separate write-once boot config per collector launch, and expects a positive source audit from separately managed reviewer artifacts, not a campaign-local Boolean. Independence relies on those managed outputs as a trusted local boundary, not on a cryptographic signature. The revised driver and frozen preflight are awaiting independent re-review.

The first controller SIGKILL rehearsal exposed a real measurement-driver race: Continue was clicked before verified counts and main refused Start. The corrected driver waits for the ordinary estimate, never falls back to new Analyze, and checks admission of the same run. The newest rehearsal retained **2 local attempts before / 3 after** with one interrupted request repeated and no committed-page resend. The two journals retained all five entries; concurrent resume and a newly restored approval/proof without the original stage were both refused. The old bootstrap identity was refused before any shared trace or staged key. Staged synthetic key material was absent both after watchdog exit and after resumed collection. These are deliberately loopback controls, not provider billing or live recovery measurements. Logs, including failed runs, are under `tmp/gate-5/source-corrections/continuation-*.log`.

## Viewer and lifecycle

Fresh `gate-5-controls.mjs` run used the same two vision/native payloads and loopback schedule in both arms, GPU on and cleanup off, both PDFs visible. Each arm committed **2/2** with no deadline aborts. Frame p95 was **17.7 ms** (314 intervals) with no active scroll and **18.0 ms** (236 intervals) while scrolling. The control is not near-deadline or live causal evidence.

The app opened an analysed session with box overlay and scheme viewer, then closed it twenty times per arm. Each Close drained workers, SQLite descriptors, viewers, canvases, and box DOM to zero. Peak open counts were three SQLite descriptors and three PDF worker targets. Heap deltas below are final post-GC minus warm baseline; main RSS is reported separately, not used as a pass threshold.

| Arm | Renderer heap change (work / idle) | Main heap change (work / idle) | Main RSS change (work / idle) |
| --- | ---: | ---: | ---: |
| Normal use; no between-cycle GC | +193,084 / 0 B | +98,364 / +26,812 B | −50,688,000 / −24,530,944 B |
| GC-controlled cycles | +45,388 / 0 B | +95,360 / 0 B | +2,736,128 / −4,956,160 B |

**Heap stays open:** the nonzero controlled delta reproduces the earlier unexplained renderer delta, and the main delta also needs explanation. Workload-before-idle order is not randomized. Handle drain cannot substitute for heap acceptance. This does not measure live provider interaction, Windows locking, or a single long scanned document.

## Remaining Gate 5 work

- Finish technical re-review before the first paid four-input check, then independently score the actual units, source identities, marks/roles, tags, anchors, stimuli and safe overlay boxes. No live medium quality or timeout verdict exists yet.
- Only a source-accepted check bound to the same build and inputs can unlock the full 94-page stage. That stage needs a new offline allowlist and measured real-provider deadlines/usage, per-subpart and per-section comparisons, independent audit, and the planned combined active viewer sample. No fabricated completeness or cost estimate.
- Investigate residual heap growth; finish the remaining actual analysed-session resource/deletion and manual evidence. Owner verdict is pending. No Steps 6–7 work.
