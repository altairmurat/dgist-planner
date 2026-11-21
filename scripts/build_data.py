"""Builds data.json for the DGIST course planner.

Usage: uv run --with xlrd python3 scripts/build_data.py [data_dir] [out.json]
  (defaults: data/ and data/data.json)

Inputs: every data/<year>-<season>_*.xls OfferedCourses export + curriculum knowledge
hand-transcribed from 20260707_School_of_Undergraduate_Studies_Curriculum.pdf and
Track_Curriculum_Guide_250407.pdf.
"""
import sys, json, re, os, glob, xlrd

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "data")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(DATA_DIR, "data.json")
SEASONS = {"spring": (1, "Spring"), "summer": (2, "Summer"), "fall": (3, "Fall"), "winter": (4, "Winter")}
FILE_RE = re.compile(r"^(\d{4})-(spring|summer|fall|winter)_.*\.xlsx?$", re.I)


def find_semester_files():
    """(id, label, season, path) for every <year>-<season>_*.xls in DATA_DIR, oldest first."""
    found = {}
    for path in glob.glob(os.path.join(DATA_DIR, "*.xls*")):
        m = FILE_RE.match(os.path.basename(path))
        if not m:
            continue
        year, season = int(m.group(1)), m.group(2).lower()
        n, name = SEASONS[season]
        sid = f"{year}-{season}"
        if sid in found:
            sys.exit(f"two files for {year} {season}: {found[sid][3]} and {path}")
        found[sid] = (sid, f"{year} {name}", season, path)
    return [found[k] for k in sorted(found, key=lambda k: (int(k[:4]), SEASONS[k[5:]][0]))]


def find_offering_files():
    """data/offerings/<year>-<season>.json from scripts/fetch_offerings.py (complete; preferred over .xls)."""
    found = {}
    for path in glob.glob(os.path.join(DATA_DIR, "offerings", "*.json")):
        m = re.match(r"^(\d{4})-(spring|summer|fall|winter)\.json$", os.path.basename(path))
        if m:
            year, season = int(m.group(1)), m.group(2)
            found[f"{year}-{season}"] = (f"{year}-{season}", f"{year} {SEASONS[season][1]}", season, path)
    return found


XLS_FILES = {f[0]: f for f in find_semester_files()}
JSON_FILES = find_offering_files()
SEMESTER_FILES = [v for k, v in sorted({**XLS_FILES, **JSON_FILES}.items(), key=lambda kv: (int(kv[0][:4]), SEASONS[kv[0][5:]][0]))]
if not SEMESTER_FILES:
    sys.exit(f"no offerings in {DATA_DIR}")

DAY_RE = re.compile(r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(\d\d:\d\d)-(\d\d:\d\d)\(([^)]*)\)")
CODE_RE = re.compile(r"\(([A-Z]{2,5}\d{3}[a-z]?)\)")


def parse_slots(s):
    out = []
    for d, a, b, room in DAY_RE.findall(s):
        out.append({"day": d, "start": a, "end": b, "room": re.sub(r"\s*-\s*", "-", room.strip())})
    return out


def parse_prereq(s):
    """'(A) x 또는 (B) y, (C) z' -> [[A,B],[C]]  (AND of OR-groups)."""
    if not s.strip():
        return []
    groups = re.split(r",\s*(?=\([A-Z]{2,5}\d{3})", s)
    res = []
    for g in groups:
        codes = CODE_RE.findall(g)
        if codes:
            res.append(codes)
    return res


def parse_tracks(s):
    out = []
    for t in s.split("/"):
        t = t.strip()
        if not t:
            continue
        primary = t.endswith("(*)")
        name = t.replace("(*)", "").strip()
        name = {"Computer science and Engineering": "Computer Science and Engineering"}.get(name, name)
        out.append({"name": name, "primary": primary})
    return out


def load_semester(path):
    sh = xlrd.open_workbook(path).sheet_by_index(0)
    hi = next((r for r in range(min(sh.nrows, 20)) if "Course Number" in [str(h).strip() for h in sh.row_values(r)]), None)
    if hi is None:
        sys.exit(f"{path}: no 'Course Number' header row")
    hdr = [str(h).strip() for h in sh.row_values(hi)]
    rows = []
    for r in range(hi + 1, sh.nrows):
        v = dict(zip(hdr, [str(x).strip() for x in sh.row_values(r)]))
        if not v.get("Course Number"):
            continue
        rows.append({
            "code": v["Course Number"],
            "sec": v["Section"],
            "title": re.sub(r"\s*-\s*EMI \(English-Medium Instruction\) course", "", v["Course Title"]).strip(),
            "instructor": v["Instructor"],
            "dept": v["Department"],
            "classification": v["Classification"],
            "category": v["Course Category"],
            "field": v["Course Fields"],
            "area": v["Course Areas"],
            "tracks": parse_tracks(v["Track"]),
            "credits": float(v["Credit"] or 0),
            "type": v["Theory/Lab"],
            "english": v["Delivered in English"] == "Y",
            "slots": parse_slots(v["Day/Time/Class Room"]),
            "prereqRaw": v["Prerequisite Course"],
            "prereq": parse_prereq(v["Prerequisite Course"]),
            "remarks": v["Remarks"],
        })
    return rows


def load_offerings_json(path):
    """welcome.dgist list.do records -> Section rows (Thesis/URP/UGRP per-student sections skipped; the engine models UGRP itself)."""
    rows = []
    for v in json.load(open(path, encoding="utf-8"))["rows"]:
        if (v.get("FELD_DETA_NM") or "") in ("Thesis", "URP", "UGRP"):  # per-student research sections
            continue
        g = lambda k: str(v.get(k) or "").strip()
        prereq_raw = g("FORS_SBJT_INFM")
        rows.append({
            "code": g("SBJT_NO"), "sec": g("CLSS_NO"),
            "title": re.sub(r"\s*-\s*EMI \(English-Medium Instruction\) course", "", g("SBJT_NM")).strip(),
            "instructor": g("PROF_NM"), "dept": g("ASGN_SUST_NM"), "classification": g("CPTN_NM"),
            "category": g("SBJT_L_NM"), "field": g("SBJT_FELD_NM"), "area": g("FELD_DETA_NM"),
            "tracks": parse_tracks(g("TRACK_LIST")), "credits": float(g("PNT") or 0), "type": g("LT_PRAC_NM"),
            "english": g("ENG_LT_YN") == "Y", "slots": parse_slots(g("TLSN_TIME")),
            "prereqRaw": prereq_raw, "prereq": parse_prereq(prereq_raw), "remarks": g("REMK"),
        })
    return rows


# Korean course titles (scripts/fetch_offerings.py --titles-ko); "(이,공)"-style degree markers stripped
_tko_path = os.path.join(DATA_DIR, "offerings", "titles_ko.json")
TITLES_KO = {}
if os.path.exists(_tko_path):
    for _c, _t in json.load(open(_tko_path, encoding="utf-8")).items():
        _t = re.sub(r"\s*\((?:[이공반의자,·\s]|IC|EMI)+\)\s*$", "", _t).strip()
        if _t and re.search(r"[가-힣]", _t):
            TITLES_KO[_c] = _t

semesters = []
for sid, label, season, path in SEMESTER_FILES:
    rows = load_offerings_json(path) if path.endswith(".json") else load_semester(path)
    for _r in rows:
        if _r["code"] in TITLES_KO:
            _r["titleKo"] = TITLES_KO[_r["code"]]
    semesters.append({"id": sid, "label": label, "season": season, "rows": rows})

# ---------------------------------------------------------------------------
# Courses that exist in the curriculum PDFs but were not offered in either
# loaded semester (codes from the Track Curriculum Guide).
CURRICULUM_ONLY = [
    # code, title, credits, area, tracks(primary first), prereq, guide semester
    ("EE302", "Fundamentals of Electronic Devices", 3, "Track", ["Electronics Engineering"], [["EE304", "SM203a"]], "3-1"),
    ("EE303", "Introduction to Electronic Circuits", 3, "Track", ["Electronics Engineering"], [["BE205"], ["BE206"]], "3-1"),
    ("EE304", "Introduction to Semiconductor Physics", 3, "Track", ["Electronics Engineering", "Physics", "Chemical Engineering"], [["BS105a"]], "3-1"),
    ("EE306", "Analog Electronic Circuits", 3, "Track", ["Electronics Engineering"], [], "3-2"),
    ("EE404", "Device Fabrication Process for Nanotechnology", 3, "Track", ["Electronics Engineering"], [], "4-1"),
    ("EE405", "Semiconductor Fabrication Lab", 3, "Track", ["Electronics Engineering"], [["EE404"]], "4-2"),
    ("EE408", "Digital System Design", 3, "Track", ["Electronics Engineering"], [], "4-2"),
    ("CSE402", "Reinforcement Learning", 3, "Track", ["Computer Science and Engineering", "Electronics Engineering"], [["CSE204", "BE201"]], "3-2"),
    ("CHEM401", "Electrochemistry", 3, "Track", ["Chemistry", "Chemical Engineering"], [["CHEM306"]], "4-1"),
    ("CHEM402", "Solid State Chemistry I", 3, "Track", ["Chemistry"], [["CHEM202"]], "4-1"),
    ("MECH405", "Fundamental of Heat Transfer", 3, "Track", ["Mechanical Engineering"], [["MECH204"]], "4-1"),
    ("MSE405", "Electronic Properties of Materials", 3, "Track", ["Materials Science and Engineering"], [], "4-1"),
    ("LS310", "Anatomy and Physiology", 3, "Track", ["Life Science"], [], "3-2"),
    ("LS402", "Convergence Biology", 3, "Track", ["Life Science"], [], "4-1"),
    ("LS405", "Bioinformatics", 3, "Track", ["Life Science"], [], "4-1"),
    ("LS408", "Circadian Rhythm", 3, "Track", ["Life Science"], [], "4-2"),
    ("LS409", "Molecular Plant", 3, "Track", ["Life Science"], [], "4-2"),
    ("LS414", "Cancer Biology", 3, "Track", ["Life Science"], [], "4-2"),
    ("LS411", "Introduction to Computational Brain Science", 3, "Track", ["Brain Science", "Life Science"], [], "3-1"),
]

# Prerequisites stated in the curriculum PDF that are missing from the Excel column.
PDF_PREREQ = {
    "CSE205": [],  # Theory of Computation: Discrete Math only *recommended*
    "PHY402": [],
    "LS309": [["LS308"]],
    "MSE309": [["MSE305a"]],
    "CHEM305": [["CHEM202"]],
    "CHEM304": [["CHEM203"]],
    "PHY403": [["PHY304"]],
    "MECH306": [["MECH203"]],
}

# Equivalent / renamed / cross-listed codes (any one satisfies the others).
EQUIV = [
    ["BE201", "CSE204"],                 # AI Basics (basic eng. for 2023-24, CS track for 2025+)
    ["LS305", "BR201"], ["LS306", "BR202"], ["LS302b", "BR307"],
    ["MECH404", "MECH404a"], ["LS313", "LS313a"],
    ["BS103", "BS103a", "BS107", "BS107a", "BS108", "BS108a"],
    ["BS104", "BS104a"], ["BS113", "SE108", "SE108a"], ["BS118", "BS112", "SE107"],
    ["BS201", "BS201a", "BS201b"], ["BS203", "BS203a"], ["BS202", "BS202a"],
    ["EE304", "SM203a"], ["EE302", "SM303"], ["EE303", "SM304"], ["EE404", "SM204"], ["EE405", "SM305"],
    ["EE306", "SM308"],
]

# Recommended grade-semester from the Track Curriculum Guide (by code).
GUIDE_SEM = {
    "BS102a": "1-1", "BS101": "1-1", "BS103a": "1-1", "BS104a": "1-1", "BS105a": "1-2", "BS106a": "1-2",
    "BS118": "1-1", "BS113": "1-1", "BS119": "1-2", "BS114": "1-1", "BS116": "1-1", "BS115": "1-1", "BS117": "1-2",
    "BE101a": "1-2", "BS203a": "2-1", "BS201b": "2-1", "BS202a": "2-1", "BE202": "2-1", "BE201": "2-2",
    "BE203": "2-1", "BE205": "2-1", "BE206": "2-2", "BE204": "2-2", "GC101": "1-1", "GC102": "1-2",
    "HSS109a": "1-1", "HSS301a": "3-1", "HSS118": "1-1", "HSS119": "1-1", "HSS120": "1-2",
    "CSE203": "2-1", "CSE202": "2-1", "CSE201": "2-2", "EE201": "2-2", "CSE204": "2-2", "CSE205": "2-2",
    "CSE305": "3-1", "CSE306": "3-1", "CSE302": "3-1", "CSE307": "3-1", "CSE301": "3-2", "CSE304": "3-2",
    "CSE303": "3-2", "CSE402": "3-2", "CSE404": "4-1", "EE401": "4-1", "CSE405": "4-1", "CSE403": "4-2", "EE402": "4-2",
    "EE301": "3-1", "EE303": "3-1", "EE302": "3-1", "EE304": "3-1", "MECH309": "3-1", "EE305": "3-2",
    "MECH304a": "3-2", "EE306": "3-2", "EE403": "4-1", "EE406": "4-1", "EE404": "4-1", "EE407": "4-1",
    "EE405": "4-2", "EE408": "4-2", "MECH205": "2-2",
    "PHY202a": "2-1", "PHY205a": "2-1", "PHY203a": "2-2", "PHY204": "2-2", "PHY302a": "3-1", "PHY304": "3-1",
    "PHY306": "3-1", "PHY308": "3-1", "PHY303": "3-2", "PHY305": "3-2", "PHY301": "3-2", "PHY201a": "3-2",
    "PHY307": "3-2", "PHY309": "3-2", "PHY403": "4-1", "PHY401": "4-1", "PHY405": "4-1", "PHY406": "4-1",
    "PHY408": "4-1", "PHY407": "4-2", "PHY409": "4-2",
    "CHEM206": "2-1", "CHEM205": "2-1", "CHEM201": "2-1", "CHEM202": "2-2", "CHEM203": "2-2", "CHEM204": "2-2",
    "CHEM306": "3-1", "CHEM305": "3-1", "CHEM301": "3-1", "MSE305a": "3-1", "CHEM302": "3-2", "CHEM303": "3-2",
    "CHEM304": "3-2", "CE401": "4-1", "CHEM404": "4-1", "CHEM402": "4-1", "CHEM401": "4-2", "MSE404a": "4-2",
    "CHEM403": "4-2", "CHEM406": "4-2",
    "LS204": "2-1", "LS203": "2-1", "LS202": "2-2", "LS205": "2-2", "LS206": "2-2", "LS308": "3-1",
    "LS304": "3-1", "LS312": "3-1", "LS314": "3-1", "LS307": "3-2", "LS309": "3-2", "LS303b": "3-2",
    "LS310": "3-2", "LS311": "3-2", "LS313a": "3-2", "LS403": "4-1", "LS402": "4-1", "LS406": "4-1",
    "LS405": "4-1", "LS410": "4-1", "LS407a": "4-1", "LS401a": "4-2", "LS408": "4-2", "LS409": "4-2",
    "LS414": "4-2", "LS415": "4-2",
    "BR201": "2-1", "BR202": "2-2", "BR301": "3-1", "BR302": "3-2", "BR303": "3-2", "BR306": "3-2",
    "BR307": "3-2", "BR403": "4-1", "BR404": "4-1", "BR402": "4-2", "BR406": "4-2", "BR407": "4-2",
    "MECH201": "2-1", "MECH203": "2-1", "MECH204": "2-2", "MECH311": "3-1", "MECH301": "3-1",
    "MECH306": "3-1", "MECH313": "3-1", "MECH307": "3-2", "MECH303": "3-2", "MECH312": "3-2",
    "MECH405": "4-1", "MECH401": "4-1", "MECH402": "4-1", "MECH407": "4-1", "MECH404a": "4-2", "MECH406": "4-2",
    "MSE307": "3-1", "MSE306a": "3-2", "MSE303": "3-2", "MSE302": "3-2", "MSE308": "3-2", "MSE309": "3-2",
    "MSE402": "4-1", "MSE405": "4-1", "MSE407": "4-1", "MSE403": "4-2",
    "CE201a": "2-2", "CE303": "3-1", "CE301": "3-1", "CE302": "3-2", "CE402": "4-1",
}

# ---------------------------------------------------------------------------
TRACKS = {
    "Computer Science and Engineering": {
        "short": "CSE",
        "major": {"all": ["CSE203", "CSE202", "CSE201", "CSE305", "CSE306", "CSE301", "CSE304"]},
        "minor": {"nOf": 6, "of": ["CSE203", "CSE202", "CSE201", "CSE305", "CSE306", "CSE301", "CSE304"]},
        "basic": [{"label": "Linear Algebra (required for CSE)", "any": ["BS203a"]}],
        "note": "Probability & Statistics with R recommended. AI Basics counts as CSE track credit for 2025+ entrants.",
    },
    "Electronics Engineering": {
        "short": "EE",
        "major": {"all": ["EE301", "EE303", "EE302"]},
        "minor": {"all": ["EE301", "EE303", "EE302"]},
        "basic": [
            {"label": "General Physics II (required for EE)", "any": ["BS105a"]},
            {"label": "Circuit Theory & Measurement Lecture (required for EE)", "any": ["BE205"]},
            {"label": "Circuit Theory & Measurement Lab (required for EE)", "any": ["BE206"]},
        ],
        "note": "Linear Algebra and Probability & Statistics with R recommended.",
    },
    "Physics": {
        "short": "PHY",
        "major": {"all": ["PHY202a", "PHY203a", "PHY304", "PHY201a"], "oneOf": ["PHY302a", "PHY301"]},
        "minor": {"all": ["PHY202a", "PHY203a", "PHY304"]},
        "basic": [{"label": "General Physics II (required for Physics)", "any": ["BS105a"]}],
        "note": "Linear Algebra and Circuit Theory & Measurement recommended.",
    },
    "Chemistry": {
        "short": "CHEM",
        "major": {"all": ["CHEM205", "CHEM201", "CHEM202", "CHEM203"], "oneOf": ["CHEM301", "CHEM302"]},
        "minor": {"all": ["CHEM205", "CHEM201", "CHEM202", "CHEM203"]},
        "basic": [{"label": "General Chemistry II (required for Chemistry)", "any": ["BS119"]}],
        "note": "",
    },
    "Life Science": {
        "short": "LS",
        "major": {"all": ["LS204", "LS202", "LS308", "LS307"]},
        "minor": {"all": ["LS204", "LS202", "LS308", "LS307"]},
        "basic": [
            {"label": "General Biology I (required for Life Science)", "any": ["BS116"]},
            {"label": "General Biology II (required for Life Science)", "any": ["BS117"]},
        ],
        "note": "Max 6 credits of LS lab courses count toward the track.",
    },
    "Brain Science": {
        "short": "BR",
        "major": {"all": ["BR201", "BR202"]},
        "minor": {"all": ["BR201", "BR202"]},
        "basic": [],
        "note": "2026+ entrants must also take Neurochemistry (new course, not yet in loaded tables).",
    },
    "Mechanical Engineering": {
        "short": "MECH",
        "major": {"all": ["MECH201", "MECH203", "MECH204", "MECH311", "MECH309", "MECH307"]},
        "minor": {"all": ["MECH201", "MECH203", "MECH204", "MECH311", "MECH309", "MECH307"]},
        "basic": [{"label": "Creative Mechanical Design (required for MECH)", "any": ["BE203"]}],
        "note": "Linear Algebra recommended.",
    },
    "Materials Science and Engineering": {
        "short": "MSE",
        "major": {"all": ["MSE305a", "MSE307", "MSE306a", "MSE303", "MSE302", "MSE402", "MSE404a"]},
        "minor": {"nOf": 6, "of": ["MSE305a", "MSE307", "MSE306a", "MSE303", "MSE302", "MSE402", "MSE404a"]},
        "basic": [{"label": "General Chemistry II (required for MSE)", "any": ["BS119"]}],
        "note": "",
    },
    "Chemical Engineering": {
        "short": "CE",
        "major": {"all": ["CHEM205", "CHEM202", "CE303", "CE301", "CE302"]},
        "minor": {"all": ["CE303", "CE301", "CE302"]},
        "basic": [{"label": "Introduction to Chemical Engineering (required for CE)", "any": ["BE204"]}],
        "note": "",
    },
}

data = {
    "generated": "2026-11-21",
    "sources": [
        *[f"{os.path.basename(f[3])} ({f[1]}) from welcome.dgist.ac.kr" for f in SEMESTER_FILES],
        "data/offerings/*.json via scripts/fetch_offerings.py (welcome.dgist.ac.kr ucsqProfRespSbjtInq/list.do)",
        "School of Undergraduate Studies Curriculum (2026.07.07)",
        "Track Curriculum Guide (2025.04.07)",
    ],
    "semesters": semesters,
    "curriculumOnly": [
        {"code": c, "title": t, **({"titleKo": TITLES_KO[c]} if c in TITLES_KO else {}), "credits": cr, "category": "Advanced", "field": "Major", "area": a,
         "tracks": [{"name": n, "primary": i == 0} for i, n in enumerate(tr)], "prereq": p, "guide": g}
        for c, t, cr, a, tr, p, g in CURRICULUM_ONLY
    ],
    "pdfPrereq": PDF_PREREQ,
    "equiv": EQUIV,
    "guideSem": GUIDE_SEM,
    "tracks": TRACKS,
}

with open(OUT, "w") as f:
    json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
print("wrote", OUT)
print("sections:", [(s["label"], len(s["rows"])) for s in semesters])
codes = set(r["code"] for s in semesters for r in s["rows"]) | set(c[0] for c in CURRICULUM_ONLY)
missing = sorted({c for t in TRACKS.values() for k in ("major", "minor") for c in t[k].get("all", []) + t[k].get("of", []) + t[k].get("oneOf", [])} - codes)
print("track-required codes missing from catalog:", missing)
print("guide codes missing:", sorted(set(GUIDE_SEM) - codes))
