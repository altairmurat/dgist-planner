# Agent B — web UI

You own `web/`. Plain HTML/CSS/JS (no build step) so it runs with `python3 -m http.server` from the repo root at `/web/`.
Load `../engine/engine.js` and `fetch("../data/data.json")`. SheetJS from cdnjs for xls upload.
Code against the API in `CLAUDE.md`. Don't edit `engine/`: if you need something, send a `request` on the bus.

## Screens (one page, tabs)
1. **Profile** (sidebar, always visible): enrollment year (2023–2026), semesters completed, track, 2nd track + mode (none/2nd major/minor), max credits per term (12–21), target term (default = term after the latest loaded table). Persist in localStorage (wrap in try/catch).
2. **Completed courses**: paste box ("BE101a, BS101, …": extract codes with a regex), plus a searchable checklist grouped by area. A "fill standard plan up to my semester" button uses `guideSem`.
3. **Graduation**: progress bars from `evaluate().credits`, checklist from `evaluate().needs` (met ✓ / missing).
4. **Next term**: `planTerm()` picks with reasons and an availability badge (confirmed/likely/possible). A **weekly timetable** (Mon–Fri, 09:00–21:00) of the chosen sections; a section dropdown per course; red outline on conflicts; add/remove courses from `eligible[]`; a "blocked by prerequisites" list from `blocked[]`.
5. **Roadmap**: one column per term from `roadmap()`, with credits per term.
6. **Data**: loaded tables, an xls upload button (ask for year + season, then `parseSheetRows` → rebuild the catalog in memory), and per-course regularity (room/time stability).

Until A's tests are green, work off the current draft engine. If it throws, mock the return shapes from the contract and keep going.
Send `done` on the bus after each merge, with what changed visibly.
