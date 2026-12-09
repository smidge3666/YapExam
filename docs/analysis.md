# Paper analysis

Analysis converts selected physical pages from two PDFs into committed question and marking-scheme evidence. The application uses Unified Vision for both slots, with deterministic host assembly and validation. It does not use a separate digital-text extraction path.

## Pipeline

1. Verify session, PDF hashes, page counts, saved scope, schema identity and model route. Start is explicit, with a confirmation of selected pages and estimates.
2. Create a run manifest with selected physical pages, schema snapshot and prompt provenance. Two independent lanes (question and scheme) share one Harness and writer. Each lane has at most one unsettled page; a shared FIFO raster bridge admits one raster through submission acknowledgement, allowing the two provider calls to overlap.
3. Rasterize using a separate PDF.js reader. Send a clean page image, slot-specific instructions and bounded prior same-slot committed context to Vision. A proven opaque-white initial render can be committed locally without a model call; only proven blank chains are transparent to adjacency.
4. Validate the slot-specific reply before committing it. Store source rectangles, page keys, fragment identities, text, mark evidence and visual classification. Failed attempts retain bounded diagnostics, not raw unsafe replies in logs.
5. Assemble committed fragments into flat gradable units. Resolve scope, pairing, marks and visual/stimulus links. Publish committed progress and question overlays. Finalize pairing after both lanes settle.

Key files: [analysis-ipc.ts](../src/app/main/analysis/analysis-ipc.ts), [analysis-runner.ts](../src/app/main/analysis/analysis-runner.ts), [page-task.ts](../src/app/main/analysis/page-task.ts), [page-model-caller.ts](../src/app/main/analysis/page-model-caller.ts), [page-validation.ts](../src/app/main/analysis/page-validation.ts), [analysis-rasteriser.ts](../src/app/renderer/analysis-rasteriser.ts).

## Question extraction and identity

Question records retain printed unit IDs, geometry, verbatim Markdown, printed mark allocations, continuation flags, figure/stimulus associations and explicit requiresVisualGrading classification. A gradable unit represents one answering unit even when it has multiple page fragments or scoped Roman allocations. Its stable internal identity is distinct from its printed label.

Resolve standalone labels only using established local or adjacent family context and printed ordering. A closed previous ID helps establish numbering but does not authorize continuation. Do not infer a missing parent across a gap or merge ambiguous occurrences. A numbered stimulus-only setup is not an extra answering unit. Objective-only answer-key roots unrelated to the selected structured paper are excluded.

Each question fragment may have a normalized click rectangle; selecting any fragment selects the same unit and answer. Shared stimuli are reference context, not automatically separate questions or additional marks.

## Marking-scheme extraction

The v3 scheme envelope contains verbatim Markdown fragments, canonical unit identity, continuation metadata, nullable printed maximum, parent-total observations, source rectangles and explicit visual classification. It is deliberately not a compiled semantic rubric.

Stitch positively connected fragments in physical order. Keep page/part provenance and original text; do not cross unknown gaps or invent an identity or maximum. A subtotal must not be treated as a complete parent total. A closed label is not an open continuation. An incomplete or ambiguous chain stays ungradable rather than being silently completed.

Pair question and scheme by grounded identity, never filename or visual proximity alone. Incomplete coverage yields unknown pairing; complete evidence with drift is suspicious. Maximums use the common resolver described in [grading](grading.md). Conflicts are local to the affected unit/aggregate.

Source: [question-identity.ts](../src/app/main/analysis/question-identity.ts), [pairing.ts](../src/app/main/analysis/pairing.ts), [figure-links.ts](../src/app/main/analysis/figure-links.ts), [scheme-rules.ts](../src/app/main/analysis/scheme-rules.ts), [marks.ts](../src/app/main/analysis/marks.ts), [shared unit types](../src/shared/gradable-unit.ts).

## Recovery and staleness

- Stop halts new admissions and drains current work. Confirmed departure cancels pending provider/raster operations and waits for resource release.
- Continue resumes the same interrupted run explicitly. Retry N failed pages admits only currently failed targets and keeps earlier successful commits. Neighboring physical pages in the same slot may be sent as reference-only context; only the target is committed.
- Retry diagnostics are host-authored bounded error codes/context. Do not replay uncertain dispatches or pass raw failed outputs as instructions.
- Analyze all again is a separate confirmed fresh run. Source, scope and schema changes invalidate the affected analysis; old evidence remains readable where appropriate, not eligible as current evidence.
- Required visual classification must be explicit. Legacy evidence without classification needs reanalysis rather than a guessed routing decision.

## Manual repair

Manual scheme repair uses continuous cross-page selection, clean local crop previews, one explicit Vision Read, an editable Markdown/printed-mark preview and Apply/Restore. Main validates the foreground session, run, source hashes, range, image budget and one-use preview identity. Conflicting manual maxima require confirmation. The correction is separate from original page records, and the active correction is shared by display, grading and Practice. Applying or restoring does not grade.

Manual question repair is wired in the current working tree (not yet covered by a confirmed integrated acceptance result). A finalized run can expose Select question for a missed unit, or Fix question for an existing unit. Select a complete question and optionally a separate stimulus, explicitly Read, review its ID/text/marks, then Add/Apply. Main validates identity/collisions and crop provenance. Fix preserves internal unit identity and the existing saved answer, re-pairs by confirmed printed ID, and invalidates stale grades. Restore/remove is local; unresolved context, marks or scheme linkage must block grading. A repair is not evidence that an automatic failed page succeeded.

Source: [manual-scheme.ts](../src/app/main/analysis/manual-scheme.ts), [manual-question.ts](../src/app/main/analysis/manual-question.ts), [session-analysis.ts](../src/app/main/analysis/session-analysis.ts), [question-repair.tsx](../src/app/renderer/ui/question-repair.tsx). See [known issues](known-issues.md) for verification limits.
