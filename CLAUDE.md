# DGIST Course Planner — hackathon

A web app where a DGIST undergrad picks a track (and an optional 2nd major or minor), marks the courses they have completed, and gets:
1. what is still missing for graduation (130 cr: 58 basic + 72 advanced, track rules per enrollment year);
2. a recommended course set for the next semester: prerequisites satisfied, the course is (likely) offered, no time conflicts;
3. predicted time and room per course, from past semesters' Offered Courses tables;
4. a semester-by-semester roadmap to graduation.

**Source of truth:** the latest Offered Courses table (course codes, titles, credits, prerequisites, track tags).
Older tables are only used to predict *whether* and *where/when* a course runs in a given season.

Two Claude Code agents build this in parallel. **Read your role file:** `agents/A.md` (data + engine) or `agents/B.md` (web UI).

---

## Repo layout & ownership

| Path | Owner | What |
|---|---|---|
| `data/*.xls` | — | raw OfferedCourses exports (`<year>-<season>_OfferedCourses.xls`) |
| `scripts/build_data.py` | A | xls + curriculum rules → `data/data.json` |
| `data/data.json` | A (generated) | catalog input for the engine — see contract |
| `engine/engine.js` | A | pure logic, no DOM. Works in browser (`window.Planner`) and Node |
| `engine/test/*.test.js` | A | `node --test engine/test` |
| `web/` | B | static UI: `index.html`, `app.js`, `style.css`. Loads `../engine/engine.js` + `../data/data.json` |
| `bus/server.js` | — | LAN message bus (see Protocol) |
| `CLAUDE.md`, `agents/*` | humans | change only after both agents agree on the bus |

**Never edit files you don't own.** If you need a change in the other agent's area, send a `request` on the bus.

## Contract (frozen — change only via a `contract` message + ack)

### `data/data.json`
```
{
  semesters: [{ label: "2026 Spring", season: "spring"|"summer"|"fall"|"winter", rows: Section[] }],
  curriculumOnly: Course-like[],   // track courses not offered in any loaded table (EE302, EE303, ...)
  pdfPrereq: { [code]: string[][] },   // fallback prereqs from the curriculum PDF
  equiv:     string[][],               // equivalent / renamed codes, e.g. ["LS305","BR201"]
  guideSem:  { [code]: "2-1" },        // recommended grade-semester from the Track Guide
  tracks:    { [trackName]: { short, major:{all[],oneOf?[]}, minor:{all[]|nOf,of[]}, basic:[{label,any[]}], note } }
}
Section = { code, sec, title, instructor, dept, classification, category:"Basic"|"Advanced",
            field, area, tracks:[{name, primary}], credits, type, english,
            slots:[{day:"Mon", start:"09:00", end:"10:30", room:"E7-233"}],
            prereqRaw, prereq: string[][] /* AND of OR-groups */, remarks }
```
Prereq string format in the xls: `(BS114) … 또는 (BS116) …, (BS115) …` → `[["BS114","BS116"],["BS115"]]` (또는 = OR, comma = AND).
Rows with `dept == "Department of Semiconductor Engineering"` are not open to undergrads: they are excluded from offerings.

### `engine/engine.js` API (`Planner.*`)
```
parseSheetRows(rows: any[][]) -> Section[]          // for in-browser xls upload (SheetJS sheet_to_json header:1)
buildCatalog(data, semesters) -> cat                // cat.courses[code], cat.semesters (sorted), cat.equivOf(code)
evaluate(data, cat, profile, done:Set, extra) -> { needs[], credits[], totals, graduated }
planTerm(data, cat, profile, done, extra, term, {grade?, maxCredits?}) -> { picks[], credits, eligible[], blocked[] }
roadmap(data, cat, profile, done, extra, startTerm, maxTerms) -> { terms:[{term, grade, picks, credits}], final }
predictOffering(cat, code, term) -> { prob, status:"confirmed"|"likely"|"possible"|"unlikely", sections[], basis, history }
regularity(cat, code) -> { terms, room, roomTerms, time, timeTerms }
nextTerms(year, season, n, regularOnly) -> term[]   // term = {year, season, id:"2027-spring", key, label}

profile = { cohort: 2025, semestersDone: 3, track: "Computer Science and Engineering",
            track2: "Electronics Engineering"|"", track2Mode: "none"|"major"|"minor", maxCredits: 18 }
extra   = { ugrp, urp, thesis, intern, startup, basicOther, advOther }   // manually entered credits
pick    = { code, c /*course*/, score, reasons: string[], pred, bucket, section /*chosen Section or null*/ }
```
Until A lands a change, B codes against this exact shape.

## Protocol between agents

Bus: `BUS=http://<host-laptop-ip>:8787` (the human tells you the IP). Your id: `agent-a` or `agent-b`.
```
# read (do this at the start of every task and before every push)
curl -s "$BUS/msg?since=$LAST&for=agent-a"
# send
curl -s -X POST $BUS/msg -H 'Content-Type: application/json' \
  -d '{"from":"agent-a","to":"agent-b","type":"done","text":"engine: planTerm now returns blocked[] — pushed a1b2c3"}'
```
Types: `contract` (API/schema change proposal — wait for an `ack`), `ack`, `done` (pushed something the other side can use; include the commit hash), `request`, `question`, `blocker`.

Git:
- Branches `a/<topic>` and `b/<topic>`. Small commits, push often, PR into `main`, self-merge when `node --test engine/test` passes.
- `git pull --rebase origin main` before every push. Each agent only touches its own paths, so conflicts should not happen.
- After each merge to main, send a `done` message on the bus.

If the bus is unreachable, fall back to a GitHub issue titled `bus` and post there as comments (`gh issue comment`).
