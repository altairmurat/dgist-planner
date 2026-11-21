"""Download DGIST undergraduate offered courses for every term from the public welcome.dgist.ac.kr page.

  python3 scripts/fetch_offerings.py [--from 2023] [--to 2026]   -> data/offerings/<year>-<season>.json

Same source as the OfferedCourses .xls exports (ucsqProfRespSbjtInq), but complete: the xls exports we
had missed ~40 sections per term (e.g. EE302/EE306 in Fall 2026). Public page, no login.
Each file: {"year", "season", "source", "rows": [raw records]}.
"""
import argparse, datetime, http.cookiejar, json, os, sys, time, urllib.parse, urllib.request

BASE = "https://welcome.dgist.ac.kr/ucs/ucsqProfRespSbjtInq"
SEASONS = {"spring": "CMN17.10", "summer": "CMN17.11", "fall": "CMN17.20", "winter": "CMN17.21"}
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "offerings")
FORM = {  # the page's search form; curriculum 2020~ covers all current undergrad cohorts
    "pageNum": "1", "pageSize": "9999", "sortName": "", "sortOrder": "", "commonMenuId": "", "commonProgramId": "UcsqProfRespSbjtInq",
    "dummytext": "", "searchLang": "en", "searchLang2": "en", "selectCdDiv": "", "strDiv": "", "langPssbFlag": "Y",
    "searchOrgnClsfDcd": "CMN12.03", "searchOrgnClsfDcd1": "CMN12.03", "searchOrgnClsfDcd2": "", "searchCuriShyy": "2020",
    "searchSust": "", "searchCors": "", "searchCptnDcd": "", "searchSbjtDetaDcd": "", "searchSbNo": "", "searchNm": "",
    "searchSPnt": "", "searchEPnt": "", "searchProfNm": "", "searchEmpNo": "",
    "_search": "false", "rows": "9999", "page": "1", "sidx": "", "sord": "asc",
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from", dest="first", type=int, default=2023)
    ap.add_argument("--to", dest="last", type=int, default=datetime.date.today().year)
    ap.add_argument("--titles-ko", action="store_true", help="only build data/offerings/titles_ko.json (Korean course titles)")
    a = ap.parse_args()
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [("User-Agent", "Mozilla/5.0 (course-planner)")]
    op.open(f"{BASE}/index.do", timeout=30).read()
    os.makedirs(OUT, exist_ok=True)
    if a.titles_ko:
        titles = {}
        for y in range(a.first, a.last + 1):  # later terms overwrite earlier ones: newest Korean title wins
            for season, code in SEASONS.items():
                form = dict(FORM, searchLang="ko", searchLang2="ko", selectYearTerm=f"{y}{code}", nd=str(int(time.time() * 1000)))
                req = urllib.request.Request(f"{BASE}/list.do", urllib.parse.urlencode(form).encode(),
                                             {"X-Requested-With": "XMLHttpRequest", "Referer": f"{BASE}/index.do"})
                for r in json.load(op.open(req, timeout=60)).get("user", []):
                    t = (r.get("SBJT_NM") or "").strip()
                    if r.get("SBJT_NO") and t:
                        titles[r["SBJT_NO"].strip()] = t
                time.sleep(0.3)
        with open(os.path.join(OUT, "titles_ko.json"), "w", encoding="utf-8") as f:
            json.dump(dict(sorted(titles.items())), f, ensure_ascii=False, indent=0)
        print(f"titles_ko.json: {len(titles)} titles", file=sys.stderr)
        return
    for y in range(a.first, a.last + 1):
        for season, code in SEASONS.items():
            form = dict(FORM, selectYearTerm=f"{y}{code}", nd=str(int(time.time() * 1000)))
            req = urllib.request.Request(f"{BASE}/list.do", urllib.parse.urlencode(form).encode(),
                                         {"X-Requested-With": "XMLHttpRequest", "Referer": f"{BASE}/index.do"})
            rows = json.load(op.open(req, timeout=60)).get("user", [])
            if not rows:
                print(f"{y} {season}: no data", file=sys.stderr)
                continue
            with open(os.path.join(OUT, f"{y}-{season}.json"), "w", encoding="utf-8") as f:
                json.dump({"year": y, "season": season, "source": f"{BASE}/list.do", "rows": rows}, f, ensure_ascii=False, separators=(",", ":"))
            print(f"{y} {season}: {len(rows)} rows", file=sys.stderr)
            time.sleep(0.5)


if __name__ == "__main__":
    main()
