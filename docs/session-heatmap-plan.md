# Home wordmark and session heatmap

Reference: [Anki Review Heatmap](https://github.com/glutanimate/review-heatmap) by Glutanimate, particularly its calendar layout and configurable colors. Implement independently; do not copy add-on code.

## Design and counting contract

- Center the Home wordmark within the main content area. Use the supplied mathematical y and summation artwork for Y and E, without the surrounding icon frame. Keep the rest of the name readable. Use the active theme text color for all letters and glyph masks (owner correction v5.99); omit the welcome eyebrow. The wordmark is non-selectable, the glyph spans contain no fallback letters, and the heading retains its accessible name.
- Place a compact calendar before Recent sessions. Each tile is one local calendar day; rows are weekdays, columns are weeks. Label months, use a neutral zero and four increasing intensity levels (1, 2, 3–4, 5+). No visible numbers inside tiles. Hover/focus shows the date and count. Show the total for the selected period.
- Count each currently existing session once, on its creation date. This measures sessions created, not completed or reopened; do not infer study completion or record artificial activity. Use existing session summaries across all subjects, independent of the sidebar search.
- Derive the calendar from the current session list, never a separate history or counter. Existing sessions appear immediately after loading; deletion of a session or subject removes its contribution, including after restart. Renaming does not affect counts. Archived Practice cards are not sessions.
- Use local civil dates, not UTC date slicing or fixed 24-hour millisecond increments; ignore invalid and future timestamps. Use no network, new IPC, dependencies or database migration.
- Settings → Appearance → Session heatmap: show/hide, last 90/180/365 days (default 365), theme accent or custom color, Monday/Sunday first, reset. Preferences persist separately from theme presets. No streaks, goals, pressure or fabricated sample activity on Home.

## Implementation and acceptance

1. Extract monochrome glyph masks from the supplied icon artwork and center the wordmark; preserve existing accessible name and navigation.
2. Implement pure date aggregation and calendar generation; connect to the existing live session rows. Render compact tiles, a legend and accessible date/count labels.
3. Add persistent renderer-local settings and immediate updates; ensure narrow windows can scroll the calendar without widening the page.
4. Test duplicate IDs, invalid/future dates, local-day boundaries, range/weekday alignment, deletion, empty data, levels and preference validation. Run typecheck, tests and build; manually inspect both themes and deletion/restart when available.
