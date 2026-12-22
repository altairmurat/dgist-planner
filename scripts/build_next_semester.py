"""Builds web/next-semester.json for the Schedule builder (web/schedule.html).

Usage: python scripts/build_next_semester.py [offered.xls] [--term 2027-spring]
  default input: data/next/offeredcourses.xls  (the official "Offered Courses" export for the upcoming term)

The official export lists every section that WILL run (100% offered), but usually before the
timetable is published, so Day/Time/Class Room is empty. For each section we therefore predict
day/time/room from past semesters (data/offerings/*.json), preferring the same season, the same
instructor and the same section number, most recent first. If the export already has times, they
are used as-is and marked "official".
"""
import argparse, glob, json, os, re, sys, time
import xlrd

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
SEASONS = {"spring": (1, "Spring"), "summer": (2, "Summer"), "fall": (3, "Fall"), "winter": (4, "Winter")}
DAY_RE = re.compile(r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s*(\d\d:\d\d)\s*-\s*(\d\d:\d\d)\s*\(([^)]*)\)")
CODE_RE = re.compile(r"\(([A-Z]{2,5}\d{3}[a-z]?)\)")


def parse_slots(s):
    return [{"day": d, "start": a, "end": b, "room": re.sub(r"\s*-\s*", "-", room.strip())}
            for d, a, b, room in DAY_RE.findall(s or "")]


def parse_prereq(s):
    if not (s or "").strip():
        return []
    res = []
    for g in re.split(r",\s*(?=\([A-Z]{2,5}\d{3})", s):
        codes = CODE_RE.findall(g)
        if codes:
            res.append(codes)
    return res


def parse_tracks(s):
    out = []
    for t in (s or "").split("/"):
        t = t.strip()
        if t:
            name = t.replace("(*)", "").strip()
            name = {"Computer science and Engineering": "Computer Science and Engineering"}.get(name, name)
            out.append({"name": name, "primary": t.endswith("(*)")})
    return out


def norm_name(s):
    return re.sub(r"[^a-z]", "", (s or "").lower())


def base_code(c):
    return re.sub(r"[a-z]$", "", c)


def load_history():
    """[{code, sec, prof, slots, year, season, order}] from data/offerings/<year>-<season>.json."""
    rows = []
    for path in glob.glob(os.path.join(ROOT, "data", "offerings", "*.json")):
        m = re.match(r"^(\d{4})-(spring|summer|fall|winter)\.json$", os.path.basename(path))
        if not m:
            continue
        year, season = int(m.group(1)), m.group(2)
        d = json.load(open(path, encoding="utf-8"))
        for r in d.get("rows", []):
            slots = parse_slots(r.get("TLSN_TIME", ""))
            if not slots:
                continue
            rows.append({"code": r.get("SBJT_NO", ""), "sec": r.get("CLSS_NO", ""), "prof": r.get("PROF_NM", ""),
                         "slots": slots, "year": year, "season": season,
                         "order": year * 10 + SEASONS[season][0]})
    return rows


def next_term(history):
    last = max((r["order"] for r in history), default=None)
    if last is None:
        return 2027, "spring"
    y, s = divmod(last, 10)
    # the next *regular* term after the latest one we know about
    return (y, "fall") if s in (1, 2) else (y + 1, "spring")


def predict(sec, hist_by_code, season):
    cands = hist_by_code.get(sec["code"], []) + [h for h in hist_by_code.get(base_code(sec["code"]), []) if h["code"] != sec["code"]]
    if not cands:
        # also try any variant sharing the base code (BE202 vs BE202a)
        cands = [h for k, v in hist_by_code.items() if base_code(k) == base_code(sec["code"]) for h in v]
    if not cands:
        return None
    prof = norm_name(sec["instructor"])

    def score(h):
        same_season = h["season"] == season
        same_prof = bool(prof) and norm_name(h["prof"]) == prof
        same_sec = h["sec"] == sec["sec"]
        exact = h["code"] == sec["code"]
        return (same_season * 4 + same_prof * 4 + same_sec * 2 + exact * 1, h["order"]), same_season, same_prof, same_sec

    best = max(cands, key=lambda h: score(h)[0])
    _, ss, sp, sc = score(best)
    conf = "high" if ss and sp else "medium" if ss and (sc or not prof) or sp else "low"
    label = f"{best['year']} {SEASONS[best['season']][1]}"
    who = f"{best['prof']}'s class" if best["prof"] else f"section {best['sec']}"
    return {"slots": best["slots"], "conf": conf, "basis": f"{label}, {who}"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xls", nargs="?", default=os.path.join(ROOT, "data", "next", "offeredcourses.xls"))
    ap.add_argument("--term", help="e.g. 2027-spring (default: next regular term after the history)")
    ap.add_argument("--out", default=os.path.join(ROOT, "web", "next-semester.json"))
    a = ap.parse_args()

    history = load_history()
    if a.term:
        y, s = a.term.split("-")
        year, season = int(y), s.lower()
    else:
        year, season = next_term(history)
    hist_by_code = {}
    for h in history:
        hist_by_code.setdefault(h["code"], []).append(h)
        if base_code(h["code"]) != h["code"]:
            hist_by_code.setdefault(base_code(h["code"]), []).append(h)

    titles_ko = {}
    tk = os.path.join(ROOT, "data", "offerings", "titles_ko.json")
    if os.path.exists(tk):
        titles_ko = json.load(open(tk, encoding="utf-8"))

    sh = xlrd.open_workbook(a.xls).sheet_by_index(0)
    hi = next((r for r in range(min(sh.nrows, 20)) if "Course Number" in [str(h).strip() for h in sh.row_values(r)]), None)
    if hi is None:
        sys.exit(f"{a.xls}: no 'Course Number' header row")
    hdr = [str(h).strip() for h in sh.row_values(hi)]

    courses, stats = {}, {"sections": 0, "official": 0, "high": 0, "medium": 0, "low": 0, "tba": 0}
    for r in range(hi + 1, sh.nrows):
        v = dict(zip(hdr, [str(x).strip() for x in sh.row_values(r)]))
        code = v.get("Course Number")
        if not code or v.get("Department") == "Department of Semiconductor Engineering":
            continue
        title = re.sub(r"\s*-\s*EMI \(English-Medium Instruction\) course", "", v.get("Course Title", "")).strip()
        title = re.sub(r"^(Thesis|URP|UGRP|Internship)\s*-\s*\1$", r"\1", title)
        c = courses.get(code)
        if not c:
            c = courses[code] = {
                "code": code, "title": title, "titleKo": titles_ko.get(code, ""),
                "credits": float(v.get("Credit") or 0),
                "category": v.get("Course Category", ""), "classification": v.get("Classification", ""),
                "field": v.get("Course Fields", ""), "area": v.get("Course Areas", ""),
                "tracks": parse_tracks(v.get("Track", "")), "type": v.get("Theory/Lab", ""),
                "grade": v.get("Grade Method", ""),
                "prereqRaw": v.get("Prerequisite Course", ""), "prereq": parse_prereq(v.get("Prerequisite Course", "")),
                "research": bool(re.match(r"^RP\d", code)),
                "sections": [],
            }
        sec = {"code": code, "sec": v.get("Section", ""), "instructor": v.get("Instructor", ""),
               "english": v.get("Delivered in English") == "Y", "remarks": v.get("Remarks", "")}
        official = parse_slots(v.get("Day/Time/Class Room", ""))
        stats["sections"] += 1
        if official:
            sec["slots"], sec["conf"], sec["basis"] = official, "official", "Official timetable"
            stats["official"] += 1
        elif c["research"]:
            sec["slots"], sec["conf"], sec["basis"] = [], "tba", "Individual research - no fixed class time"
            stats["tba"] += 1
        else:
            p = predict(sec, hist_by_code, season)
            if p:
                sec["slots"], sec["conf"], sec["basis"] = p["slots"], p["conf"], "Same time as " + p["basis"]
                stats[p["conf"]] += 1
            else:
                sec["slots"], sec["conf"], sec["basis"] = [], "tba", "New course - time not announced yet"
                stats["tba"] += 1
        del sec["code"]
        c["sections"].append(sec)

    out = {
        "term": {"year": year, "season": season, "id": f"{year}-{season}", "label": f"{year} {SEASONS[season][1]}"},
        "source": os.path.basename(a.xls),
        "generated": time.strftime("%Y-%m-%d %H:%M"),
        "stats": stats,
        "courses": sorted(courses.values(), key=lambda c: (c["research"], c["code"])),
    }
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{out['term']['label']}: {len(courses)} courses, {stats} -> {a.out}")


if __name__ == "__main__":
    main()
