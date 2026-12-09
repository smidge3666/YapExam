# Unmatched corpus QA — v3 built Electron

**PASS 12/12, process exit 0.** Isolated disposable workspace v3, headless Ozone 1920×1080, loopback-only Linux namespace. One local model discovery GET, zero inference requests and zero recorded external network attempts. No tracked/runtime changes.

## Inventory and applicability

- Pahang Physics question PDF: `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES.pdf`, 51 pages, SHA-256 `cfb9e218849f39efff8d21ac6d348dcbce64907b59578aa227dd97a584ad3a41`.
- `SOALAN TRIAL FIZIK K2 PAHANG 2026 ES-1.pdf` is a byte duplicate (same hash, same 51 pages). Both picker tokens tested, count one unique document.
- Perlis scheme-only `TRIAL SPM26 - JAWAPAN K2 - edited perlis.pdf`, 13 pages, SHA-256 `0273cb23ef9b40ae8361e88c7c6d2de328f31813d671a6016c6ff41706497315`. No matched question paper in corpus.

## Actual app evidence

1. New-session UI disables Create after Pahang question selection alone; screenshot `question-only-import.png`.
2. All three unmatched filenames individually selected using real picker IPC tokens; single-slot create refused `E_SLOT_MISSING` for each; no partial session persisted.
3. To exercise the legitimate missing-scheme state, created a valid MRSM pair in the isolated profile, removed its scheme through supported IPC, then replaced the question slot with the real Pahang file. No unrelated scheme was ever paired with Pahang; copied bytes match original SHA-256 and scheme.pdf is absent.
4. Opened the resulting session in actual UI; Pahang page 1 renders. Analysis button is disabled with title `Import the Marking scheme first.` Screenshot `question-only-viewer.png`.
5. Configured loopback model route. Estimate refused `E_INVALID`, `The scheme PDF could not be read.` Direct start refused `E_INVALID`, `Answer scheme: the PDF's page count could not be verified`. State remained `not_started`, runId null, all page/model counters zero. No question overlay, answer editor, Write Mode or Practice bookmark controls. Practice list empty. No fabricated grading request or score.

## Contract and limits

Master spec lines 489 and 1544 explicitly require two PDFs at creation; renderer App.tsx:746 onward requires both selections, session-store.ts:73–85 enforces the same in main. Existing-session slot removal is supported (session-store.ts:247 onward). App.tsx:1672–1678 and SessionAnalysisPanel.tsx:104–131 block analysis admission without both slots; analysis-ipc.ts:330–346 and 613–632 require trusted readable page counts in both. Question-only viewing is supported after slot removal/replacement, but fresh question-only analysis is intentionally unsupported, so downstream per-question answer/drawing/Practice/grade workflows are not executable in this state. This test does not certify partially matched units from a valid analyzed pair or stale historical answer behavior. It does not infer that a missing scheme is equivalent to a zero-mark answer. No live-model fidelity was tested. No invented scheme, synthetic session manifest, or runtime edits used.

Artifacts: `unmatched.mjs`, `run.log`, `results.json`, two PNG screenshots. The result manifest records each of the 12 assertions and the sole GET /v1/models request. Source hashes in `results.json`.
