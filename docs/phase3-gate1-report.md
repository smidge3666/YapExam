# Gate 1 report — PASS

Phase 3, step 1 of 7. Gate 2 has **not** started. The phase deliverable is **not**
met; this gate established the analysis contract and its per-page behaviour on
real pages.

Evidence: raw probe artefacts under gitignored `tmp/probe/` (SSE, content,
metrics, annotated PNGs); owner decisions in `docs/handoff/decisions.md`;
spec result in §4A.18.

## What was tested

Configured vision role at the time of the final probe: `asai/gpt-6.1-sol`, preset
`high` confirmed present in the request payload (`reasoning_effort: high`). Pinned
`pi-ai@1.5.2` custom-provider path, host-held credential, streaming, 16 000-token
cap, zero client retries. Real pages from `paper-pdfs/`, rendered at 1024 and 1600
long edge; final comparison added 2048.

| Sample | Real? |
|---|---|
| Biologi K2 question p1–p3 | real scanned paper |
| Biologi K2 scheme p1–p2 | real digital scheme |
| Sejarah scheme p2 | real **scanned** scheme — no simulation used |

## Results

| Criterion | Result |
|---|---|
| Scheme-body bold anchors, vision | Biologi **2/2**, Sejarah **3/3**, at 1024 and 1600; **0 invented** in audited scope |
| Scheme-body bold, digital path | Native fonts give both terms exactly; a typed structure pass over PDF item IDs associated **71/71** items once (0 unknown/duplicate/omitted) |
| Question subpart grouping | Parent units only; **0** standalone roman, F/H/P or furniture blocks |
| Boxes | Question text + own diagram enclosed; answer lines excluded; distant marks labels outside by design; repeated `J :`/`K :` response labels excluded from geometry while the diagram keeps its own labels |
| Marks typing | `criterion` / `maximum` / `selection_instruction` separated. Biologi maxima **2/2/1** (not the earlier wrong 4/4/2); Sejarah 1(a) gives 1+1 criteria, `[Mana-mana 2 x 1]` selection and `[2 markah]` maximum; 1(b) 15 criteria with a **null** maximum rather than an invented cap |
| Section heading | Raw bilingual heading preserved (`Bahagian A` / `Section A`) |
| Figures | Literal `<figure id="…"/>` placeholders present in transcript text |
| Cross-page check (throwaway) | `1(c)(i)` + `1(c)(ii)` merge into one `1(c)` with observation total 2; idempotent, order-independent, independent of the continuation flags |
| 1024 null values | **Did not reproduce** with the current typed prompt |

### Seconds per page (same physical page, one call each)

| Long edge | Pixels | Seconds | In / out tokens |
|---|---:|---:|---:|
| 1024 | 681 × 1024 | **36.608** | 6898 / 1305 |
| 1600 | 1064 × 1600 | **34.051** | 8094 / 1235 |
| 2048 | 1362 × 2048 | **41.938** | 9356 / 1566 |

Single samples on a developer host. **No cost was reported by the endpoint on any
call**, so no dollar figure is quoted and no 40-page cost projection is derivable.

## Corrections made to earlier reports

1. **The `-retry1` call was not aborted.** An earlier statement in this session
   said it was cancelled. It completed (51.556 s) and still returned `value: null`.
   The null failure was therefore reproduced twice at 1024 — but only against an
   earlier prompt revision; it did not recur with the current typed prompt. The
   reader should treat it as a **transient, prompt-version-dependent** failure that
   the null-as-page-error rule covers.
2. **A 2048 sample was rendered from the wrong physical page.** It returned `2(a)`
   because it was page 3, not page 2. The sample was deleted and re-rendered
   correctly; it is not part of any table above.

## Not certified by this gate

- Whole-paper accuracy. Two pages per paper, not 29.
- `<u>` recall in answer-scheme **bodies**: no sampled page contains a genuine body
  underline, so recall is **unmeasured**, not proven. Decorative cover/header
  underlines are out of scope by owner decision.
- The 12-page Sejarah question paper was not OCR'd.
- Shared stimuli spanning several alphabetic units.
- Model-delivery reliability: an earlier round returned 10 of 18 empty HTTP-200
  responses. The final round was 10/10 non-empty, which is not a reliability proof.
- Digital/vision shape equivalence was demonstrated through a throwaway normaliser,
  not a product one (owner decision: one shared host step, handoff §1).

## Recorded, not built

- `pi-ai@1.5.2` ships `classify()`, the "Judge API equivalent" the spec said did
  not exist. Spec §4A.3 corrected. Phase 5 scope; nothing built.
- `pi-listen@1.0.3` exists on the registry (published 2026-03-12). Its exports,
  license and Deepgram relationship are unverified. Spec §4A.3b. Phase 4 scope;
  nothing built.

## Validation

`npm test` **30/30 PASS** · `npm run typecheck` **PASS** · `npm run build` **PASS**.

Code change in this gate: `src/app/main/logger.ts` comments only — the stale
"agent-log.jsonl belongs to Phase 5" note is corrected to Phase 3 scope, and the
redaction list documents that colliding payload fields are renamed, never exempted.
No behaviour change, no new dependency, no CSP change.
