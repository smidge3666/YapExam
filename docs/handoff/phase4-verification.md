# Phase 4d — offline verification handoff

**Offline PASS; stopped for owner review.** Tested `27fc8a0ffe4f48dde4689bf64ef64d78f589030f` on **Linux Mint 22.3, x86_64, kernel 7.0.0-44-generic**, Electron 45.3.2, driver Node 22.23.4. The starting commit was `302106f7f095a165040b25ff6b4824ac0f561295`; approved 4c/4c.5 already existed in that working tree, not as separate commit hashes. The candidate captures that baseline and the offline gate. No changes to either package file.

| Validation | Measured result |
|---|---:|
| `npm test` | 473/473, 45/45 files |
| `npm run typecheck` / `npm run build` | Both passed |
| `node scripts/smoke.mjs` | 58/58 |
| `node scripts/test-phase2.mjs` | 18/18 |
| `node scripts/phase4-offline.mjs` | 43/43 |

All six commands exited 0. The three Electron scripts also passed consecutively on the committed candidate. They ran on a dedicated Xephyr/Metacity display in a network namespace with only loopback up and no external route. The 4d entry used Chromium fake input (not fake permission approval), an isolated `basic_text` test credential store and only local endpoints. Six launches shared one disposable profile and two sessions. No owner profile, key or real device was needed.

## Recovery: independent observer, not a simulated exception

The parent observed the trigger outside the app, killed the tracked Electron process group, required `SIGKILL` as the exit signal, and reopened the **same** profile. For the two save cuts, the test entry stopped the main thread at `DatabaseSync.exec('COMMIT')` only when the transaction contained the intended answer marker. A separate read-only SQLite connection checked visibility while main was still stopped; the renderer's Send was unresolved and disconnected without a reply.

| SIGKILL point | Witness at kill | Reopened answer | Reopen STT / Formatter / Vision request deltas |
|---|---|---|---|
| Mid-capture | Live fake audio track, WebSocket connected, PCM received | Original revision 1, same content and receipt; interrupted-capture notification | 0 / 0 / 0 |
| In-flight Normalize | Local server held the HTTP request; one nonterminal Formatter task | Original revision 1; interrupted-format notification; no restored text draft | 0 / 0 / 0 |
| Immediately before COMMIT | Marker visible inside transaction, original wording still visible outside | Original revision 1, one receipt | 0 / 0 / 0 |
| Immediately after COMMIT, before IPC ACK | New wording visible outside while main could not return | New revision 2, two receipts. Explicit retry returned revision 2, not 3 | 0 / 0 / 0 |

Each observation covered launch, foreground opening/answer read, opening the other session (a seeded 3/4-page Vision run projected as stopped), and another 1.2 seconds idle. No media request, `voice:start`, `answer:normalize` or `analysis:start` was observed during these reopen checks. A crashed Formatter leaves a **pending, `abandonOnRestart` identity** while scheduling is paused. This is not an active HTTP request or a resumed draft. The separate unit regression explicitly schedules that checkpoint later and requires local abort without a provider call.

## Faults and privacy

- A SQLite page cap and allocation trigger produced native `SQLITE_FULL` (13) during the answer write. No host disk was filled. The old answer and receipts survived; the user got the write fault, and following its Close/reopen instruction restored the previous answer. Malformed schema, malformed custom route JSON and blank shadow prompt all failed before service I/O.
- Both servers returned 401, 429 and 503. **9 STT wire handshakes** overall: 5 upgraded and closed; 4 were rejected. One explicit 401 start made **two HTTP authentication handshakes with the same WebSocket key** in pinned Electron/Undici. The 429 and 503 each took one. This is not zero wire retries or an exactly-once billing guarantee. There were **7 Formatter HTTP requests**, **0 Vision requests**, 5 received PCM frames in the final run, and no unexpected routes. No repeat on reopen.
- Speech without word language tags was `unassessed` before and after Normalize/Send. A typed-only answer persisted with no credential, no transcript/segments and `typed_only` provenance. The F2 hold binding survived a process restart; default-off Debug rendered no linked criteria.
- Positive controls planted distinct synthetic credentials, profile/source paths, PCM and answer markers. The PCM token was observed at the local STT server. A field-aware main IPC observer allowed intentional write-only credential input, PCM ingress and authorized answer/transcript fields, not metadata or other outbound fields. The sink scan covered **569 IPC/permission observations**, **11 app files plus renderer preferences**, **18 SQLite tables** and **6 SQLite/WAL/SHM files** across the two sessions: **zero detected leaks**. The files included `main.log`, the voice session log, both manifests and agent logs, provider/settings/subject metadata and encrypted test blobs. The typed-only session did not create a voice log. Startup was corrected to omit the absolute profile path. The authorized answer rows and the Answer Panel contained the expected positive text; log/manifest absence alone was not counted as proof.

## Session departure and cleanup

Three cycles used **40-page text + 40-page scanned PDFs**: render pages 1 → 20 → 40 → 1 in both slots; then Close, Switch or Delete. The driver identified both real workers before departure. Close stopped a live track/socket. Switch aborted an active Formatter HTTP request; a late server completion and a separate late speech final did not change the other session. Delete raced with an already-buffered successful Formatter response delivered only after the abort signal. At the Delete handler **before unlink**, the driver found zero worker targets, live fake tracks, open STT sockets, nonterminal Formatter tasks and main-process descriptors into the session directory. The previous answer was unchanged, deletion removed only the intended directory, and the other answer remained readable. Zero renderer exceptions/console errors and zero leftover smoke, Phase 2 or 4d profile roots.

## Reproduction and limits

From the tested checkout with installed dependencies, use `npm run fixtures` if the generated PDFs are missing, then the commands above on a dedicated display. On this host the external network guard was `unshare -Urn`, `ip link set lo up`, then a nested `unshare -U --map-user=1000 --map-group=1000` to run the driver and Electron as the ordinary desktop user. Do not disable the Electron sandbox or production media checks. Group termination, `/proc` descriptors and the SQLite probe are intentionally Linux/pinned-backend evidence. The runner's timing, frame count and IPC poll count need not be identical on another run.

During development, failed probes exposed fixture/readiness mistakes (including the persisted document-kind encoding and incomplete Vision run counters), the native 401 authentication fetch, and the distinction between a paused checkpoint and an executing Formatter. The final checks distinguish these cases rather than dropping the failing assertions. The storage fault test models SQLite full, not OS power loss or a whole-volume outage. The canary scan covers the named boundaries, not a forensic audit of all OS caches. **Windows/macOS file locking, live provider auth/recognition, language-tag quality and physical microphone/shortcut delivery remain unverified.**

**Live boundary: 0 live Deepgram calls, 0 live LLM calls, 0 real microphone accesses, 0/5 live subparts attempted.** Separate owner authorization of the paper/subparts, microphone, service/profile and spending limit is required before any live check.
