# Phase 3 gate plan for the owner

**Current handoff:** the owner approved Gate 3b-ii at `3a1cb86`; Gate 3c has not been launched. See [the fresh reviewer handoff](review-handoff-gate-3c.md). At the time of the original planning snapshot below, Steps 0 and 1 were done and the owner had approved Gate 2 with caveats (decisions §§18–19). The subsequent doc pass advanced no step (housekeeping report, heading and §6). This plan proposes how to run what remains; it does not amend the contract or authorize spending.

**Starting snapshot:** `main` in `/home/psyop/Projects/SPM-harness`, tip `cb1e8c847197f1669262fa1cd6d0f409a8e8cf50`, verified with `git cat-file`; spec v4.7. Reported baseline: unit **30/30**, smoke **22/22**, Phase 2 **17/17**, typecheck and build pass; first smoke attempt hit a cleanup error before a passing rerun (housekeeping report §3). This planning task did not rerun suites. `C` below means [`phase3-contract.md`](../phase3-contract.md), `D` means [`decisions.md`](decisions.md), and `P` means [`phase3-prompt.md`](../phase3-prompt.md). References to the reviewer brief mean its numbered sections, not owner decisions about the app.

## How we start and close every gate

1. The owner first names the implementor session. The reviewer lists live peers, matches that name to a unique live ID, and sends only this read-only handshake with `intercom` action `ask`:

   ```text
   Reply with pwd, git rev-parse --show-toplevel, git log --oneline -1.
   ```

   Compare all three to the reviewer's current shell. No reply, different checkout/tip, changed target, ambiguous delivery, or uncertain peer means stop; no automatic resend or new session. Give the owner the local prompt for manual handoff instead. Log sent/received messages with time, target and summary in `review-intercom-log.md`. This plan is not a gate message.
2. Require a clean index and no unrelated worktree changes. **Known exception to confirm:** this task intentionally leaves the plan, prompt files, intercom log, and reviewer-brief §14 uncommitted. Recommended default: the owner explicitly exempts exactly these reviewer files from the clean-tree check; preserve them and do not stage them with a gate. Otherwise the owner must resolve the clean-tree requirement before launch. For 3a, use the starting snapshot above unless the owner first accepts a new exact tip; for each later gate use the verified/owner-accepted tip of the predecessor, including any approved docs-only corrections. Those future hashes are **NOT FOUND yet**; fill them from Git at launch, not by prediction. Re-list and recheck the handshake/tip when they change. Reuse the baseline above, adding only previous verified tests; do not hide a regression behind a total.
3. Show the owner the actual prompt file and checksum, unresolved owner decisions, scope and maximum possible paid requests before sending. Require the owner to write `go gate <id>` in reviewer chat; **that does not authorize paid calls**. The owner separately authorizes any paid work and budget directly in implementor chat. One gate in flight. Send only the §14 pointer with exact path and SHA-256, not the prompt body, approvals or decisions. Reports live on disk; Intercom replies are a pointer, not proof. Show review to the owner and wait for their decision before starting the next gate.

### Fresh implementor routine — paste directly, not by Intercom

```text
You are the SPM Harness implementor. Start by reading AGENTS.MD, docs/phase3-prompt.md (OVERRIDES first), docs/phase3-progress.md, latest master-spec.md, git log -10, docs/handoff/decisions.md, the full docs/phase3-contract.md, and the latest reports/audits. Verify the checkout, exact starting tip and status; known reviewer files must be left alone. Say which gate is authorized, what is done, what remains and any contradiction. Wait for the owner if the gate, tip, or decision is unresolved. Read the exact gate prompt; do only that gate. Do not spend money without a separate direct go and request limit. Do not clean out files or real papers you did not create.
```

### Close-out prompt for each gate — substitute its ID, paste directly

```text
Close out gate <id> only. Stop implementation and paid requests. Update docs/phase3-progress.md CURRENT STATE and checklist before reporting. Put commands, outputs, exit codes, counts, exact verified start/content hashes, known failures and retries, evidence paths, decisions and a plain NOT DONE list in docs/handoff/gate-<id>-report.md. Describe actual cleanup/remaining files; remove or move nothing you did not create. Keep existing reviewer drafts unstaged and out of all commits. Record any direct owner decision in decisions.md and reconcile the spec before dependent code; no proposal is an owner decision. Follow the owner's scoped commit instructions; verify status and report actual tip from Git, not a guessed self-hash. Reply by intercom with: report written: docs/handoff/gate-<id>-report.md, tip <hash>. Stop; do not approve or start another gate.
```

### Independent audit — required at 5; others only if the owner asks

Trigger an extra audit after a recovery/security discrepancy, an unreported failure or a material spec correction if the owner wants independent confirmation. Gate 2's two audits are historical evidence, not verification of its second fix (D §18). Gate 5 gets a fresh auditor separate from both implementor and reviewer. Paste directly:

```text
Audit Gate 5 in a fresh session. Do not implement or approve. Read AGENTS.MD, the Phase 3 prompt and overrides, progress, latest spec, decisions, contract §7.1 and all relevant sections, gate-5-implementor.md and gate-5-report.md. Verify repo/tip/scope, all commit hashes, no undeclared deletes/dependencies or security/CSP weakening, spec-first chronology and owner decision citations. Re-run the baseline and non-paid new checks in isolation. Independently verify ground-truth tables/samples, timeout denominators, RSS/heap/worker evidence, kill call counts, and PDF removal/deletion evidence. Do not make live model requests without a separate direct owner go and spend cap. Write only docs/handoff/audit-gate-5.md: Confirmed / Not confirmed / Missing / Not tested, exact commands, exit codes, counts, limits and scope. Stop. The owner decides.
```

**Restart the reviewer** when the repo/peer identity changes, context has lost the current gate/evidence, or the reviewer's notes contradict the file history. Reread the brief (it has duplicated historical text; use its surviving §§8–10 and new §14), the current progress, decisions, contract, this plan, Git and latest report/audit; recheck the next prompt hash and pending log, then do a fresh named handshake. Don't treat old approval, cost scope, or queued delivery as current consent.

## Common evidence and review checklist (reviewer brief §10)

Each gate report has its own path below. Require exact commands (including feature tests), outputs or local evidence paths, exit codes and test counts, exact starting/content commit hashes, actual scope/diff and pre/post status, numeric results with units and denominators, honest failures/retries, limitations and a plain **NOT DONE** list. `npm test`, `npm run typecheck`, `npm run build` are required by AGENTS.MD; use `node scripts/smoke.mjs` and `npm run fixtures` followed by `npm run test:phase2` for baseline checks, using disposable copies to avoid overwriting owner fixtures. Prepared assets versus first build on a fresh copy must be labelled: the current `build` script copies assets **after** the bundler; the reviewer observed first build without generated assets leave `out/renderer/pdf-assets` missing despite exit 0. Do not treat a prepared build as a fresh-build pass. Report NOT RUN where needed.

Reviewer verifies counts independently; checks the tree (only documented reviewer files excepted), `git cat-file`, and scope/no unexpected deletes or moves; compares decisions against D and checks spec corrections precede code; checks no hardcoded models, role prompts, schema rules or unexplained config values; checks sandbox/CSP/redaction/credentials and dependencies; traces measurements to right pages/model and records source discrepancies and what could not be tested. Recommend **approve / approve with conditions / send back**; only owner approves. For each gate stop on unapproved scope or spend, disputed authority, security regression, missing evidence or failing prerequisite. See the gate-specific checks below.

## 3a — Foundation and log design

- **What you'll see:** a before-code sample of the session log; then local sessions with reliable storage opening/closing, editable scheme definitions and model settings under the hood. No page analysis or new screen yet.
- **In / out:** config, schema parser and two bundled SPM frontmatters, editable vision prompt loader, override data and routing, Harness/SQLite lifecycle, redacted `agent-log.jsonl`. No model calls, pipeline or UI. C §§1–2, 6, 9, 13–16b, 16e, 19.1–19.2; D §§2, 5–8, 12–13, 15b.5, 18–19; reviewer brief §8.
- **Before start:** Gate 2 accepted (D §18), verified current tip, common baseline/clean rules. **Before any code or install:** owner reviews log path, record shape and complete event list. Recommended default: a per-session `agent-log.jsonl` under the session folder (spec §§7/18; resolve real path against store), one record per transition with identity, timestamps, safe summaries/usage, existing redaction unchanged; no prompt, image, model output, reasoning or credentials. Shape/events exact contract: **NOT FOUND**; implementor must show proposed schema and event list first, then wait. Exact-pin `yaml@2.8.1` (D §15b.5), no other new dependency. Use **seven** C §19.2 tests, not six; see discrepancy list.
- **Report / review:** `docs/handoff/gate-3a-report.md` — inspect sample records, notifications and deny-list evidence, all seven tests separately, document scope/history/fork/initializer/checkpoints, double-open races and close-before-delete (including close failure), before-code approval and tests for science A/B/C, Sejarah A/B, bilingual matching and independent Part I / Part II custom schema. Check old settings, override clearing and bundled/user resource precedence. Stop for missing owner log approval, spec mismatch, secrets or duplicate handles.

## 3b-i — Scanned pages end to end

- **What you'll see:** a test run can turn selected scanned pages into saved text and boxes, pause/restart, and not resend work already saved. The finished screen is not part of this gate.
- **In / out:** separate renderer rasterizer, bounded transfer, single-page Durable Task and main-only model call, output validation and retries, immutable history/provenance, ranges, staleness and recovery via tests. No native producer, stitching/pairing, public progress push or screen. C §§2–10, 13–14, 16–16b, 16e–16f, 19.2; D §§1, 3–6, 8–12, 15b.1/.3/.6/.7, 18–19.
- **Before start:** Gate 3a reviewed and owner-accepted at `9e08d64`; verify the named implementor, tip, status and final prompt hash. The owner deferred the paid Sejarah diagnostic: it does not block the local build and the gate has a **0 paid-call cap**. The owner selected independent scheme extraction (no question marks as context; compare sources in 3c) and the contract §15 public parser result format. The owner confirms these directly with the implementor, who records them in decisions.md and reconciles conflicting spec/contract wording before dependent code (rule 19).
- **Report / review:** `docs/handoff/gate-3b-i-report.md` — check 3a log records against outcomes; real Task on local fake endpoint, actual stop/resume and process-kill cases, finished pages resent **zero** (C §3, rule 17), only in-flight page may repeat. Verify 40 s warning/60 s timeout, `3,000,000 B` cap then **one** 1024 px fallback (D §§15b.1/.6; primary 1600 px C §6); two guardrails (`empty_model_result` failure and non-blocking `zero_anchor_scheme`, D §19), null printed marks on both slots, range misses never rasterized/sent, and PDF/range-only staleness. Stop on unexpected live requests, unrecorded owner decisions before dependent code, invisible failures, forbidden log contents or finished-page repeats. Report the paid diagnostic as deferred/not run.

## 3b-ii — Digital pages

- **What you'll see:** digital PDFs keep their own text and formatting instead of sending an image; the model only helps group existing items. One result format for both paths.
- **In / out:** PDF.js-native extraction/routing (cutoff 20 `showText` operations per C §6), structure-only text/ID exchange, common normalizer, native bold/underline evidence. No stitching, UI, or required live calls. C §§2, 4–6, 8–10, 15–16, 17 Q1, 19.2; D §§1–4, 9, 12–13, 15b.3/.7, 19.1.
- **Before start:** reviewed 3b-i tip plus common checks. Recommended default: use synthetic underlined-body examples to test the requirement; ask the owner to identify real examples for recall. Real underlined body example in audited sample: **NOT FOUND** (D §§0, 12, 17). Do not assume underlines do not exist or remove them from scope. Use local replies for build; any optional live structure request separately authorized.
- **Report / review:** `docs/handoff/gate-3b-ii-report.md` — mixed/watermark routing, rejected malformed ID assignments, source-faithful text/geometry/formatting, counts found/expected/invented, no image sent on digital path, `BUILT`/`NOT BUILT` for underline detection, and local re-tag without page rewrite/model call. Stop for lost or invented body evidence, unresolved underline implementation blocker, unstable ordering or extra calls.

## 3c — Questions and pairing

- **What you'll see:** a question crossing pages becomes one unit; the app keeps both printed marks and flags disagreements. Progress data is ready for the next gate’s UI.
- **In / out:** checkpointed deterministic stitching, marks once, roman grouping/shared stimulus links, compare selected question/scheme IDs, marks and printed totals, pairing and non-blocking drift, `analysis:progress` subscription. No paid calls, no final visual controls. C §§2.4, 3, 9–10, 15, 16c–16f; D §§1–3, 8–9, 11, 13, 15b.3/.7, 19.1; P Step 3.
- **Before start:** reviewed 3b-ii tip/Common checks. Owner or implementor must resolve overlapping pairing rules and partial-run behavior before coding. Recommended default: known disagreement takes precedence over equal question IDs; don't certify a pair on missing/failed/unselected evidence. Compare selected K2 only, using the owner's ranges, not label guessing (D §15b.3). No new model calls.
- **Report / review:** `docs/handoff/gate-3c-report.md` — compare truth tables and both printed values, verify highest-risk equal IDs/different marks, partial coverage, conflicting sections, repeat/reorder same unit and mark totals, shared stimulus exclusion and no filename heuristic, progress push scope/teardown. Stop for double-counted marks, unclassified partial runs or silent mismatches.

## 4 — Session screen, icon and overlay

- **What you'll see:** manage both PDFs and selected pages, preview scope/cost, choose whether to analyze, see progress and click a visible box just to select it. Red/grey/in-progress states also have readable EN/MS labels.
- **In / out:** session screen and overrides control, local PDF operations, confirmation, estimates and progress, state icon, question-only overlay next to `canvasHost` inside the page wrapper. No answer input, voice/grading/log panel, scroll sync or new Recent-sessions tracking. C §§9–12, 14, 16–16g; D §§2, 7–8, 10–13, 15b.2–.4/.7, 17, 19.2; P Step 4.
- **Before start:** reviewed 3c tip/Common checks. Recommended default: **no analysis until Start**, [Not now] keeps session, no exact price unless reported, leave original PDF untouched. Settle repeated-confirm/rerun wording if needed and verify authorized IPC for ranges/replace before writing UI. Synthetic results/loopback only; no paid use.
- **Report / review:** `docs/handoff/gate-4-report.md` — localized accessible states, no-call before confirmation, accurate range/estimate and retry rules, close-before-remove, overlay survives scroll/zoom/resize/release with no drift or leak. Re-run Phase 2 scroll and **20-cycle** leak test with overlay (Phase 2 viewer measurements, frame-time and leak sections). Report actual renderer RSS, frame p95 separated by GPU/software, cleanup mode, box/canvas/worker counts, placement evidence. Stop for stale overlay, unintended analysis, accessibility regression, legacy suite failure or hidden leak.

## 5 — Real-paper acceptance measurements and audit

- **What you'll see:** a verified list of the questions/marks the app found, what it missed, how often it timed out, how restart worked, and what your laptop/OS hasn't been tested for.
- **In / out:** full selected Biologi/Sejarah pairs and all four C §7.1 items, recovery, EBUSY, no provider, non-SPM, Stop/Resume, **20 cycles** and baseline suites (P Step 5). Vision and native measurements separate (D §19.1). No product feature fixes during measurement; report them and stop. C §§3.2, 6–8, 10, 16b–16g, 20–21; D §§1–4, 8–13, 15b, 18–19.
- **Before start:** reviewed Gate 4 tip/common checks. Owner names approved files, K2 selections and independent ground-truth method; confirms named hardware/Windows availability and the required real **30+ page** scanned paper or approves an amendment (C §7.1; no qualifying single file documented in C §20.2). Separate paid go for exact datasets/thinking levels and max attempts including comparisons, retries and live kill test. Recommended default: preflight repeatability and cap fallback offline, then buy only approved tests, record money as unknown if pricing absent, keep Windows untested unless separately run. C §11's historical Biologi **58 initial calls** is one all-page example, not this gate’s budget; selected K2 page range and authorized total **NOT FOUND**.
- **Report / review:** `docs/handoff/gate-5-report.md`, then `docs/handoff/audit-gate-5.md` — every detection plus missing/invented and expected counts, section totals vs printed totals, timeout share at actual configured thinking, per-page medium vs high marks/body bold recall, combined viewer+analysis RSS/heap/worker data and timeout comparison, real 30+ scan coverage or pending amendment, cap fallback evidence, actual kill request memo/counters, retries, no-provider and custom schema, Stop/Resume, teardown order, file SHA-256 before/after, OS and manual owner checklist. No claim of Windows test from Linux. Stop if data is missing, paid ceiling would be crossed, or gate still needs review/audit.

## 6 — Spec and operator documentation

- **What you'll see:** one current description of the app and what passed or remains open.
- **In / out:** version/changelog, §4A verified facts/conflicts, acceptance status, architecture/session model/new vision docs, D1 (progress deferred TODO). No new product code, paid call or later-phase design. P Step 6; spec §§4A, 22 rule 19, 23; D §§14–15, 18–19; C §21 plus observed results.
- **Before start:** reviewed 5 tip, independent audit and owner disposition; common checks. Recommended default: mark only proven results, keep historical measurements labelled and D2 for before Phase 5 unless directly authorized. Record conflicts before code at previous gates, not retroactively here.
- **Report / review:** `docs/handoff/gate-6-report.md` — version/changelog in same commit, each changed section cites tests/decisions, accurate owner verdict and deferred risks, `git diff` shows docs only; check no invented retrospective approval. Stop if docs overstate what was measured.

## 7 — Package evidence only

- **What you'll see:** a short report on whether the future voice and grading building blocks are available, how they are exposed and what still isn't known.
- **In / out:** read-only registry/manifest/type inspection for versions and exports, no install, no execution of downloaded code, no inference, no eventual Phase 4/5 backend choice. P Step 7; spec §§4A.3–4A.3b and 22 rules 18–19; D §§14.1–14.2; recovery doc §7.
- **Before start:** reviewed 6 tip/Common checks. Recommended default: report registry and pinned results separately, keep unknowns as NOT VERIFIED. If new findings conflict with spec, report first; ask permission for a separate docs change rather than exceeding report-only scope.
- **Report / review:** `docs/handoff/gate-7-report.md` — exact commands/URLs, timestamps, registry versions, pinned installed versions, named/subpath exports or extension manifest, check licence/Deepgram/Electron placement only where evidence supports them; distinguish `Models.classify()` from the unavailable `Judge::evaluate`, classifier from chat. Verify no package or application changes. Stop if verification would require install, secrets or inference.

## Prompt files (SHA-256 of exact file bytes)

| Gate | Local prompt | SHA-256 |
|---|---|---|
| 3a | [gate-3a-implementor.md](prompts/gate-3a-implementor.md) | `0e393941b8ca6e58ff927c55309d251590f9af6377f5e2d5d2971ab7cdded6b5` |
| 3b-i | [gate-3b-i-implementor.md](prompts/gate-3b-i-implementor.md) | `d1787490bdc016c2f0ab5709a88fa5d0ae3e0ff9faf6b638b49c2587faf4798f` |
| 3b-ii | [gate-3b-ii-implementor.md](prompts/gate-3b-ii-implementor.md) | `3869e5cc23a00a59a346127af69eab45872e070e9eee33ce3ff7104099aefec6` |
| 3c | [gate-3c-implementor.md](prompts/gate-3c-implementor.md) | `626491b82dc9c1e19ecd4dfb8a5e4d914a0920a7d86ac09d928656b242430a40` |
| 4 | [gate-4-implementor.md](prompts/gate-4-implementor.md) | `11e00cd3d0688f1542a4e0a51bbcd2870b47d6c668eeabad6b9079db90c33966` |
| 5 | [gate-5-implementor.md](prompts/gate-5-implementor.md) | `d0b5e088cee2e68a46887ca3f986550cc285cce05ed55c372302397d2084a9ab` |
| 6 | [gate-6-implementor.md](prompts/gate-6-implementor.md) | `e54869a1081055e5c134240d3dda92283643fbcf1c50f8e066ee2388a8571e5e` |
| 7 | [gate-7-implementor.md](prompts/gate-7-implementor.md) | `e3f39808adce5382a364d784575d93f1d7b9d3901302a89bf8e0ad3cfbfd884a` |

## One-page timeline

| Gate | Delivers | Owner decides first | Independent audit? | Paid model calls? |
|---|---|---|---|---|
| 3a | Schema + local storage + log | Name implementor; confirm clean-tree exception; review log design before code | No by default | No |
| 3b-i | Scanned path and restart | Gate 3a accepted; owner to confirm independent extraction and §15 parser format directly with implementor; settle storage/IPC gaps before dependent code | No by default | **0** (local fake); Sejarah diagnostic deferred |
| 3b-ii | Digital path | Resolve underline blocker if any; identify real body underline examples | No by default | No build calls (local fake) |
| 3c | Stitching, pair warnings, progress | Resolve pairing precedence and partial evidence | No by default | No |
| 4 | Session screen and boxes, scroll/leak checks | Accept interpretation of confirmation/rerun scope if needed | No by default | No |
| 5 | Both named pairs, recovery, cost/time/memory evidence | Select pages, real ≥30-page scan or amendment, hardware and separate budget/go | **Yes** | Yes, budget to approve |
| 6 | Spec and how it actually works | Disposition of measurement gate and any deferred limits | No by default | No |
| 7 | Voice/grading registry report | Decide any later follow-up, not backend selection here | No by default | No |

## Caveats that remain open

- **60 s limit at configured thinking:** 9 of 31 historical image calls exceeded it; the comparison sample was three calls on two pages including a medium call at 40.943 s (C §§7/17 Q2; D §15b.1). Three new medium attempts would still be a diagnostic, not Gate 5 validation.
- **Provider image limit:** the app's cap is 3,000,000 B; provider cap NOT FOUND in its discovery data (D §§15b.6, 18; C §20.5). Over-cap branch and actual provider behavior still need evidence.
- **Windows EBUSY/file locking:** untested (C §§16b, 21). Linux results are not evidence for Windows.
- **Viewer + analysis memory:** unmeasured together (C §§7.1, 20 and 21). Synthetic large-scan peak 1150.4 MiB and real Biologi scanned-question peak 346.7 MiB are rasterizer-only measurements, not targets (C §§20.2/.4; spec §4A.11).
- **Whole-paper analysis:** not run; probe samples do not validate both real pairs or the 30+ scanned-paper requirement (C §§7.1, 20.2, 21; D §19.1).
- **Scheme-body underline recall:** unmeasured, not zero; genuine underlined body anchors not found on audited samples (D §§0, 12, 17; C §§17 Q1, 21).
- **`classify()` probabilities for Phase 5:** typed surface exists in pinned `pi-ai@1.5.2`; actual provider/model availability or need for token probabilities is unverified (spec §4A.3; reviewer brief §9; recovery doc §7.1). Do not treat a chat model as a classifier. `pi-listen` installed-in-app/API status still unverified beyond historical registry evidence (spec §4A.3b; Step 7).

## Future feature — session maximum and optional mark review

Owner-requested backlog item. **Not part of Gate 3b-ii corrections or any current gate.** Decide scope with the owner before implementation.

- **Session maximum:** Let the user optionally enter the expected total marks for the paper in this session. Default: unset. Use it as a cross-check, not as a source of individual marks. Compare like-for-like totals only when coverage and choice rules allow it (for example, “answer one of two”); on partial or failed runs show “not verified” rather than a false mismatch. Never force the extracted marks to add up to the expected total.
- **Optional manual check in Analysis mode:** Default off. Let users review flagged or missing marks beside the source PDF and confirm, correct, or leave them unresolved. Keep the extracted value and the user's correction separate, with the source page and label visible. Save decisions across reopen and recheck totals locally without new model calls.
- **If estimates are supported later:** Keep them opt-in and visibly provisional until confirmed. For example, an 80-mark maximum can rule out a proposed total of 82; it cannot prove that an unreadable item is worth 2 just because the readable items add up to 78. This proposal does not change the current fail-visibly rule for unreadable printed marks.

## Disagreements and gaps found (not resolved by this plan)

| Where | What differs / recommended handling |
|---|---|
| Reviewer brief §§7–9, current progress, spec §23 | Brief's latest "Next" says 3b-vision, but its plan and this task start at 3a. Progress omits separate 3a/3c rows; spec §23 still says Steps 2–5 not started. Gate 2 is approved per D §18 and progress, not reopened. Keep housekeeping (report §6) separate from Step 3. Record accurate rows when implementor updates progress. |
| This task and brief §9 vs C §19.2 | "Six" vs seven named tests. Both stated; proposed use all seven so none is skipped. |
| Spec §4A.4 / §4A.19 vs C §§2/19.1 and installed Durable types | Spec says every document declares all four fields, then says two of four lack history/fork. Contract defaults have **three** session docs without history/fork and one conversation doc with both; installed 1.5.2 forbids them on session/task. Correct §4A first under rule 19. |
| P OVERRIDES / spec §7 / D §10 vs D §15b.4 and C §16g | Initializing both PDFs "at creation" can imply paid work starts automatically; later decision requires [Start analysis]. P Step 3/4 and spec §9 overlay wording also differ on click behavior for Phase 3; only select/highlight here, not answer input. C §10.1 also says rerun re-confirms; D settles first launch only, so clarify subsequent UI wording if needed. |
| D §9 vs `pdf-initialization.md` question-first and C §§3–5 | May pass read-only question marks / supporting doc recommends passing broader index / contract doesn't define the input. Ask owner; preserve both sources in all cases. |
| C §§5/16, D §§3/19.2–.3 and spec v4.7 changelog | §5 specifies empty/null failure but doesn't mention zero-anchor warning; that warning is in §16. Distinguish an empty body (not parseable JSON) from JSON `null` or `{}` and malformed nonempty output; don't treat `{}` as a different retried error due to validation ordering. Distinguish an absent maximum from printed but unreadable marks. |
| C §§2–3, 5, 9–10 vs P Step 3 and D §§3/19.3 | Examples use `pageKey`/`unitId` without run namespace yet require prior runs, immutable results and separate failure retries; a failed attempt must not masquerade as a successful page or overwrite evidence. Resolve persistence/addressing model before code. C §3.2 says 7 calls/6 pages yet also says "no page … paid for twice"; only the in-flight page may repeat; do not mix unique pages with attempts. |
| C §§9–10/16f–16g vs P session requirements | Count is 13 invokes + 1 push in C §9, but a concrete per-slot range write, bitmap request, digital evidence channel, and replace wiring are not named there; prefer existing validated seams if sufficient, otherwise put clarified payloads/IPC count into contract first. C §10.1 fatal mid-run provider removal says blocked; C §18 says stopped. Define progress and valid saved page visibility without guessing. C §10.2 hash comparison also doesn't distinguish byte-identical replacement from no change, while D §15b.7 says replacement is stale; clarify if identical-byte replacement matters. |
| C §16c and `session-model.md` pairing vs D §§9/15b.3 | Set equality and mark disagreement can meet both "paired" and "suspicious"; unknown defined only for a slot with zero pages, not partial runs. Printed-total checks in P Step 3 need the same selected-scope care. Resolve precedence/partial coverage in 3c. |
| C §7.1 and D §15b.1 vs files listed in C §20.2; D §19.1 | Required single real ≥30-page scanned paper not identified; recorded scanned sizes are 29, 12, 25 pages. Combined pages or 40-page synthetic fixture do not satisfy it. D §19.1's 25-page combined scheme is file length, not the permitted selected K2 count (D §15b.3). Ask for fixture or written amendment. |
| New three-call Sejarah diagnostic vs C §7/§17 Q2 | Prior medium/low evidence is different and smaller in scope; owner must separately approve this new test. No implied change to cap, configured level or spend. |
| Architecture, progress D1/D2, spec §§14/20/23/24 and §4A | "Never parse" is true only before Step 3, deferred doc update at 6. Judge names survive in later sections despite actual `classify()` surface; D2 before Phase 5. Spec §18 describes a later log panel/expanded outputs; Phase 3 only writes a redacted log (D §§5–6, C §16), no panel/full model output. |
| Housekeeping/older review documents vs actual baseline | A smoke retry passed after an ENOTEMPTY teardown failure. Initial clean production build may omit PDF assets unless generation preceded bundling; report environment and both outcomes, don't quietly treat them as the same baseline. Historical audit/report status prose and archived progress are not newer than D §18/current progress. |
| Requested clean tree vs required uncommitted reviewer files; sending prompt vs §14 | Confirm the named worktree exception, do not stage reviewer drafts. Send only the checksum pointer, not prompt body; the file is source of truth. Fresh auditor is mandatory only at 5, and can't spend again by default. |
