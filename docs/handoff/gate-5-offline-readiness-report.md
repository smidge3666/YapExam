# Gate 5 offline readiness and lifecycle follow-up

**Disposition: incomplete.** The live check is still unstarted. §43 authorization was reaffirmed; this continuation performed only offline work. New campaign **0/294**, prior pilot **10** unchanged. Offline test responses are fixtures, not source accuracy or provider timing evidence. No Steps 6–7.

## Start / Continue readiness

The earlier pre-pilot audit found an enabled Start with no verified estimate; the renderer could send `0` as both page counts and main would refuse it. Spec v4.31 §4A.35 records the correction before the product changes. Start, Analyze again, and Continue now wait for a verified estimate bound to the session, the two PDF hashes and the current range drafts. The latest-issued query wins. A scope edit discards the old confirmation and requires a fresh click after verification. There is no zero-count fallback; main retains count/range authority. No wire shape, page settings, timeout, or retry policy changed.

Validations on the isolated candidate:

| Check | Result |
| --- | --- |
| `npm test` | **711/711**, 52 files |
| `npm run typecheck`; `npm run build` | PASS; both commands completed |
| Smoke; Phase 2 | **22/22**; **18/18** |
| Built-app Gate 4 regression plus readiness checks | **44/44**, zero model sends. Initial candidate test used stale role settings and tried to finish the full fixture selection within a short UI wait; the corrected driver reloads roles and uses a small verified scope for the interaction, while retaining the separate complete 40+40-page estimate check. Initial **36/44** receipt retained. |
| Old build `516150e` with the new assertion driver | **40/44**, expected exit 1; early Start could be clicked and a changed scope left its previous confirmation open. No model send was triggered. |
| Real-PDF loopback UI Continue | **3/3**: mid-vision **2 before / 4 after**, between-pages **1 / 4**, mid-native **4 / 2**; same run, no committed-page resend. |
| Campaign guard, meter, and credential-context component checks | **21/21** |
| Renewed anchored four-input preflight | **4/4** exact medium payloads learned and replayed against loopback. Main-only key availability was observed with a synthetic no-transport result. No request to the provider. The superseded offline approval was archived while both leases were held and no live stage existed. |

## Whole-session Delete and heap follow-up

`node scripts/gate-5-lifecycle-detail.mjs <private-output> delete-only` passed on the rebuilt app. Before clicking Delete the analysed session had two painted viewers, one accepted overlay box, three PDF workers and three SQLite descriptors. The IPC trace shows successful `analysis:closeHarness` completion **before** `session:delete` began, then successful deletion. The target folder was removed and the settled resource counts were all zero. Both originals and the untouched second session's manifest and PDFs stayed byte-identical. The two synthetic analysis calls were the entire loopback count, with no resend during reopen/Delete. This is Linux IPC ordering and handle evidence, not a syscall-level removal trace or Windows lock test.

The follow-up heap driver uses one renderer isolate, six warm-up visits, and 20 samples per block in the order **idle → work → work → idle**. Both arms use the same minimum cycle duration and GC/sample cadence. The work arm opens the analysed question and scheme with an overlay, then closes and waits for viewer, canvas, worker and SQLite counts to drain. Renderer used heap comes from CDP, and main heap comes from the fresh acknowledged GC sample, not from a later periodic sample.

| Rebuilt candidate, settled after GC | Renderer used heap change | Main used heap change |
| --- | ---: | ---: |
| Idle 1 (20 cycles) | 0 B | −242,052 B |
| Work 1 (20 cycles) | +183,440 B | +266,704 B |
| Work 2 (20 cycles) | +45,368 B | +68,288 B |
| Idle 2 (20 cycles) | 0 B | +1,984 B |

All settled resource counts were zero in all four blocks, and the final run also passed Delete. The preceding build reproduced the same direction (renderer idle **0 / 0 B**, work **+166,904 / +41,016 B**; main idle **−243,944 / +13,396 B**, work **+248,384 / +61,720 B**), but its post-series attempt to open the scheme for Delete timed out. That failure is retained separately; it is not counted as a deletion pass. The second work blocks grow less but still grow in both processes. This supports a workload association on this host; it does not identify the retained allocations, establish a steady state, or prove an unbounded leak.

## Remaining gate requirements

- The provider account holder has not started the bounded four-page check. Its live output needs independent comparison to the frozen sources before the full stage can be unlocked. The 94-page run still needs its own offline allowlist and followed-through live/source audit. The combined viewer workload and the Sejarah criterion (all 36 complete, at most one hits the 60 s cutoff on any attempt) are not measured.
- Heap acceptance remains open: handle drain is supported, but work-linked retained heap is not yet explained. Final manual checks and independent Gate 5 evidence audit/owner verdict remain pending; managed review artifacts are sufficient, no reviewer session is required (§44).

Private reproduction receipts, including failed runs, are under `tmp/gate-5/source-corrections/`. Only scripts and redacted conclusions are versioned. Owner lockfile, all four source PDF hashes, and the preserved prior journal were checked.
