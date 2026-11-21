# Agent A — data + engine

You own `scripts/`, `data/data.json`, `engine/`. No DOM code.

Starting point already in the repo: `build_data.py` (parses both xls files + curriculum rules for all 9 tracks) and a first draft of `engine/engine.js`. The draft is **untested**: assume bugs.

## Tasks, in order
1. `engine/test/engine.test.js` (node:test) against the real `data/data.json`:
   - prereq parsing: MECH312 → `[["BE205","BE206","MECH313"],["MECH309"]]`; PHY304 → OR group.
   - equivalence: `BR201` is satisfied by `LS305`; `BS203a` is satisfied by `BS203`.
   - evaluate(): a fresh CSE 2025 student has 0 credits and all needs unmet; marking the 7 CSE major courses makes their needs met.
   - planTerm() for CSE, cohort 2025, 2 semesters done, done = standard 1st-year courses, target 2027 Spring:
     no time conflicts, ≤ maxCredits, every pick has satisfied prereqs, Data Structure (CSE203) is picked.
   - predictOffering(): CSE202 Discrete Math only appears in the Fall 2026 table → status "unlikely" for 2027 Spring.
2. Fix whatever the tests expose. Send `done` with the commit hash after each green push.
3. Roadmap quality: make sure `roadmap()` reaches `final.graduated === true` within 8 terms for each of the 9 tracks, starting from 0 courses (add a test that loops over tracks). If a track can't graduate, find out why (a missing code? a course never offered?) and report it on the bus.
4. Room/time prediction: `regularity()` plus a new `roomForecast(cat, term)` → `{ room: [{code, day, start, end}] }` built from predicted sections. Propose it as a `contract` message first.
5. If the humans drop new xls files into `data/` (e.g. 2025 semesters, Winter), extend `build_data.py` to pick them up by filename (`<year>-<season>_*.xls`) and regenerate `data.json`.

Write a `done` message whenever the API's *behaviour* changes so B can refresh the UI.

## Known bugs found in the first smoke run (CSE, 2025 cohort, 1st year done, target 2027 Spring)
- `BS114 Introduction to Biology` is recommended although `BS116 General Biology I` is done (the curriculum forbids Intro Bio after Gen Bio I). The "Basic Science credits" filler should exclude courses that are alternatives to an already-met need.
- `CSE201 OOP` is picked with status "unlikely" and no section. "unlikely" courses must not fill the term unless the user forces them.
- `roadmap()` stops at advanced 43/72 and total 101/130: once the required courses run out, it doesn't fill with track/advanced electives. The fillers need to keep going until the credit totals are met, including the advanced total.
- Linear Algebra (required for CSE) should be pulled earlier: give track-specific basic needs a higher weight.
