# YapExam live testing bug log

Owner-reported issues collected during live testing. New reports are open until investigated and verified fixed.

## BUG-001 — Model picker selects on mouse release after opening

- Reported: 2026-12-04
- Category: UI/UX / input handling
- Status: Open (owner-reported; not independently reproduced)
- Area: Model selection dropdown
- Steps: Press and hold the mouse button on the model picker, move over a model, then release.
- Actual: The opening press and subsequent release act as one selection gesture. Releasing over a model selects it, so the user cannot freely release the mouse without committing that choice.
- Expected: Opening the picker and selecting a model should be two separate clicks. The opening click should finish without selecting an option; a subsequent deliberate click should select a model. The user should be able to dismiss the picker without changing the selection.
- Root cause: Not yet investigated.
