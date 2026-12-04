# Phase 8 — Hardening and recovery rehearsal

**Historical record: 8a–8c offline checks PASS; software frame-time target missed.** On 2026-12-04 the owner declared the base application complete and retired the phased roadmap. The original reports below preserve their status at the time of testing; no additional verification or separate gate approval is claimed. Phase 7 is deferred, not complete. Use the shipped SPM workflow and offline fixtures. No live calls, real keys, dependency upgrades or schema changes. [Master spec](../master-spec.md) §§13, 18–21 and 23 govern.

**What changes for the student:** One new button: **Export** in **Agent log**. The rest should feel familiar. After a crash, the student reopens the paper, sees their saved answers and marks, and decides when to continue. Opening the paper never starts grading. The three gates below are also the three acceptance checks.

## 8a — Interrupt grading and reopen the paper

[Phase 5b](phase5-plan.md#5b-gate-report--offline-pass-awaiting-owner-review-2026-12-03) proved recovery behind the scenes. Test what the student sees in the built desktop app; don't build another recovery system. Use saved answers, a disposable session and a local test grader that counts requests per answer. Force the app to quit at two observable moments, then relaunch with the same session:

| When the app quits | What must happen |
|---|---|
| A's mark is saved, B's request has arrived but has no reply, and C hasn't been sent. | All three saved answers survive. A keeps its mark and evidence; B is **unmarked**, not zero. Opening the paper or log sends nothing. **Continue grading** sends only C. B shows a possible-charge warning; only clicking **Retry** on B sends it once more. |
| A's mark has just been saved, before the grading caller is told, and the next answer hasn't been sent. | On reopen, A's mark appears exactly once. **Continue grading** sends only the remaining untouched answers, once each. |

Record what triggered each forced quit, the marks on screen and the request counts. A normal close or a timed guess doesn't prove either case. Fix only a demonstrated gap; this checks process crashes, not power loss or provider billing.

## 8b — Save a troubleshooting record without sharing private information

Add **Export** to the existing Agent log panel in English and Malay. The student chooses where to save a JSON file of the same safe entries the panel can show. The main process checks the selected session and handles the save dialog; never copy raw log lines. Cancel must leave the destination untouched. A failed save must not damage an existing file and must produce a safe notice and log entry.

**Check:** With two papers available, trigger the same logged error twice within five seconds on one paper, then export that paper's log. Expect one warning with a count of two but both occurrences in the file. Compare the export with the panel's safe records: no entries from the other paper, answers, prompts, keys, private paths or raw replies. Reuse the existing log reader and warning logic.

As part of this privacy check, save disposable provider and Deepgram keys and reopen the app. Confirm they remain usable without appearing in settings replies, manifests, logs or the export. Record which storage backend was tested: on a secure backend verify encrypted files; on a weak backend verify the warning rather than claiming protection. Keep existing key handling and tests; no new key-rotation simulation.

## 8c — Use and close a 40-page paper

**Check:** Use one setup comparable to the [Phase 2 viewer baseline](phase2.md#pdf-viewer-regression-baseline). In the built app, scroll the 40-page paper and scheme, inspect a saved mark, then repeatedly close and reopen the session. Record the fixture, machine, display mode and pass count. Track peak memory **during use** separately from memory **after close**. Expect bounded page canvases, no stale pages or marks, and both readers and workers released on close. Report responsiveness and investigate repeatable memory growth; don't invent a memory cutoff or claim results for untested hardware. No sweep across display modes.

Confirm the installed Pi Durable, Pi AI and Chord pins are still `1.5.2` with one Chord resolution. Add the 8a desktop check to the [existing upgrade notes](phase1.md#pi-durable-recovery); don't write a second guide or install an upgrade.

## File budget and approval

This plan is one new file. Extend the existing log panel, main/preload wiring, translations, tests and measurement scripts in place. Allow **at most one additional file**, a desktop crash test if it is clearer kept separate. No new screen or service.

After each implementation gate, run its check plus `npm test`, `npm run typecheck` and `npm run build`. Record the tested revision, PASS/FAIL, and any missing evidence here. Remove disposable test data and stop for owner review before starting the next gate.

## Gate 8a report — offline PASS, awaiting owner review

Tested the built application at `7b84291` with the uncommitted test-driver changes in `scripts/phase5-offline.mjs` and `scripts/phase8-recovery.mjs`. No application code changed. The driver uses UI controls to save, grade, reopen, inspect, continue and retry; a separate read-only SQLite connection verifies the first grade before each kill and after completion.

| Witnessed crash | Requests by unit, in order (A/B/C = subparts a/b/c) | Student-visible result |
|---|---|---|
| First grade committed; local grader holding B's unanswered request; C untouched | Before kill: A, B. Reopen and inspect: none. Continue: C. Retry B: B. | All three saved texts survived. A showed 1/2 and the original hit/missed keywords; B was **Not marked** with a possible-charge warning. Final scores: 1/2, 1/1, 1/1. |
| Fresh two-answer paper; native SQLite COMMIT succeeded for A, test probe held the main thread before return to the caller | Before kill: A. Reopen and inspect: none. Continue: B. | Both saved texts survived; progress reopened at 1 of 2. A still showed 1/2 and its evidence; B finished at 1/1. |

Both kills were SIGKILL, not window closes. In both papers A had exactly one committed revision and its full grade cell, including attempt identity and commit time, stayed unchanged. No other grader routes, unexpected requests or renderer exceptions. No recovery fix needed.

- `npm test`: **525/525** (48 files); `npm run typecheck` and `npm run build`: **PASS**.
- Built Electron: `node scripts/phase5-offline.mjs --gate-8a`: **10/10** checks; default `node scripts/phase5-offline.mjs`: **40/40** regression checks. Isolated Linux Xephyr display, loopback-only network namespace, Node 26.13.0, Electron 45.3.2. Both runs verified disposable profile/temp-root cleanup.
- The first launcher attempt mapped the test user to root; Electron refused startup before testing. Reran as the mapped non-root user without disabling the sandbox. No live provider, billing, power-loss, Windows or macOS claims. Stop before 8b.

## Gate 8b report — offline PASS, awaiting owner review

The owner directed continuation to 8b. In the existing Agent log panel, **Export** (**Eksport** in Malay) opens a main-owned save dialog. The file is a JSON array of safe records from the whole selected log, not just the visible page. The main process binds the request to the trusted frame and the same foreground visit throughout; the renderer supplies neither a path nor log contents. The exporter uses the panel's existing projection, reads bounded pages through a fixed file length, writes a private temporary file beside the destination and replaces the destination only after success. It refuses app-storage destinations. No new product files, dependencies or key-storage/notification changes.

**Verified on the working tree based on `7b84291`:** `npm test` **526/526** (48 files), `npm run typecheck` and `npm run build` **PASS**. `node scripts/phase5-offline.mjs --gate-8b` **7/7** on built Electron 45.3.2, Node 26.13.0, isolated Linux display and loopback-only network. The real Export button, handler and disk writer ran; only the native picker result was scripted.

- Two counted local grader failures for one paper produced one visible **×2** warning. Both entries appeared in the projected log and export. The file matched the safe reader's rows exactly, without the other paper's distinct entry or the private fixture markers. Unit/service checks also exercised 131 projected rows, malformed input, foreign identities, stale visits across a dialog and preserving an existing file when interrupted. Cancel left the destination intact; a failed replacement surfaced a safe notice and log entry.
- Both disposable credentials worked after a full restart: the grader fixture checked the recovered provider credential and a local stand-in for the Deepgram auth check verified the recovered speech credential. Neither appeared in checked settings replies, key blobs as plaintext, manifests, logs or export. The tested backend was Linux **basic_text**; the warning was visible. This is **not** secure-keyring verification.
- The first desktop run stopped at a tab selector that did not account for the provider count. Corrected the fixture and reran. No real credentials, live calls, native picker interaction, macOS or Windows verification. Disposable profile and Chromium temp root removed. Stop before 8c.

## Gate 8c report — offline profile and teardown PASS; software frame-time target missed

On owner instruction, ran `node scripts/phase5-offline.mjs --gate-8c` on the working tree based on `7b84291`. No application or dependency changes in 8c. The built app opens the Phase 2 synthetic `fixtures/40-scan.pdf` question paper (73.9 MiB) and `fixtures/40-text.pdf` scheme. One synthetic unit on the first page has a saved answer and a real persisted **1/2** from the counted local grader. This tests saved review and viewer lifetime, not extraction accuracy.

**Ten witnessed close/reopen cycles:** Both 40-page documents painted pages 1 and 40, scrolled back to page 1, and the saved 1/2 reopened without another grading request. The last pages showed neither the first page's mark nor its feedback popup. Peak reported canvases **8 per viewer** (cap 8); no reported stale paints or page errors. Each close removed page wrappers, marks and feedback, took worker targets from **2 to 0** and left **zero main-process file descriptors** pointing into the paper directory. One setup grading request, no live calls or renderer exceptions.

**Measurements:** Linux Mint 22.3 x86_64, Xeon E-2176M, 30 GiB RAM, Node 26.13.0, Electron 45.3.2. Xephyr 1440×1000, GPU disabled with the Phase 2 flags, synthetic 4× renderer CPU throttle, loopback-only namespace. Both panes scrolled together for the measurement, one outward/return sweep per visit. RSS is the renderer process family only, identified via browser diagnostics and sampled from Linux every ~180 ms; it is not total app memory. Post-close is a separate reading after teardown plus 1.8 s idle, without forced cleanup or GC.

| Renderer RSS (MiB) | Passes 1 → 10 |
|---|---|
| Sampled peak while in use | 626, 570, 556, 594, 596, 620, 620, **652**, 630, 623 |
| After closing | 197, 200, 204, 204, 208, 208, 206, 207, 212, **209** |

The initial closed reading after fixture setup was 163 MiB. Post-close memory rose during warm-up and did not return to that reading; passes 5–10 stayed within 206–212 MiB. An earlier partial run also reached a live peak of 652 MiB but settled at 207–208 MiB on closes 4–7. The live spikes did not accumulate at close, and workers/handles did not accumulate. This is not proof of zero leaks, and there is no agreed RSS threshold. Scroll frame p95 was **66.6 ms** over 1,160 frame intervals: above the **33 ms** target. Phase 2's software real-use reference was 56.7 ms; the fixtures and flags match, but this run scrolls *both* panes with saved review and remounts between passes. No performance improvement or modest-laptop, GPU, Windows or macOS result is claimed.

**Verification and limitations:** The first sampler could not identify this sandboxed renderer from its command line; it now gets the actual renderer PIDs from Chromium. A subsequent run stopped during pass 8 when the test clicked a score anchor while the scheme pane was redrawing. The driver now waits for stable anchor identity and position before clicking; the ten-cycle rerun passed. `npm test` **526/526**, typecheck and production build **PASS**. Pi Durable, Pi AI and Chord resolve to **1.5.2**, one deduped Chord; the Node marker spike passed. The [existing upgrade notes](phase1.md#pi-durable-recovery) now require the built-app 8a rehearsal on baseline and candidate; the baseline rehearsal reran **10/10 PASS**. No candidate installed. Disposable profile and Chromium temp roots removed. All three planned gates are reported; owner sign-off is pending and Phase 7 remains deferred.
