"""Fetch the courses you have taken from sugang.dgist.ac.kr (per semester).

Minimal extract of the sugang login + "registered courses" call from dgist-sdk
(services/sugang.py): ID/password only, no 2FA, no captcha, no portal SSO.

Usage:
  uv run --with requests python3 scripts/fetch_taken.py [--from 2025] [--include-current] [--json out.json]

Credentials: DGIST_USER / DGIST_PASS env vars, otherwise asked interactively.
They are only sent to sugang.dgist.ac.kr and never written anywhere.

Output: completed course codes (comma-separated, ready to paste into the planner),
a ?done=… link for the web page, and a per-semester breakdown.
"""
import argparse, datetime, getpass, json, os, re, sys, time
import urllib.parse

import requests

BASE = "https://sugang.dgist.ac.kr"
TERMS = [("spring", "CMN17.10"), ("summer", "CMN17.11"), ("fall", "CMN17.20"), ("winter", "CMN17.21")]
ORGN, CORS, CURI_SHYY = "CMN12.03", "CMN59.01", "2020"  # undergrad defaults (from dgist-sdk HAR)
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


class SugangError(Exception):
    pass


def _input_value(html, name):
    m = re.search(r'<input[^>]*name=["\']%s["\'][^>]*>' % re.escape(name), html)
    if not m:
        return None
    v = re.search(r'value=["\']([^"\']*)["\']', m.group(0))
    return v.group(1) if v else ""


class Sugang:
    def __init__(self):
        self.s = requests.Session()
        self.s.headers["User-Agent"] = UA
        self.csrf = ""
        self.student_no = ""

    def _ajax(self, referer):
        h = {"X-Requested-With": "XMLHttpRequest", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
             "Origin": BASE, "Referer": referer}
        if self.csrf:
            h["X-CSRF-TOKEN"] = self.csrf
        return h

    def _form(self, referer):
        return {"Content-Type": "application/x-www-form-urlencoded", "Origin": BASE, "Referer": referer}

    def login(self, user, pwd, lang="en"):
        login_url = f"{BASE}/login.jsp"
        r = self.s.get(login_url, timeout=20)
        self.csrf = _input_value(r.text, "_csrf") or ""
        aj = self._ajax(login_url)
        self.s.post(f"{BASE}/ajax/EnrCom/selectStudYn.do", data={"LOGIN_ID": user}, headers=aj, timeout=20)
        self.s.post(f"{BASE}/ajax/EnrCom/loginCount.do", data={
            "_csrf": self.csrf, "j_division": "UDGIST", "j_selection": "", "j_username": user, "j_password": pwd,
            "j_language": lang, "username": user, "passwordTest": pwd}, headers=aj, timeout=20)
        self.s.post(f"{BASE}/ajax/EnrCom/loginHisChk.do", data={"LOGIN_ID": user}, headers=aj, timeout=20)
        r = self.s.post(f"{BASE}/sso/loginApiProc.jsp", data={"_csrf": self.csrf, "LoginID": user, "Password": pwd, "Language": lang},
                        headers=self._form(login_url), timeout=20)
        if 'id="sendForm"' not in r.text and "id='sendForm'" not in r.text:
            raise SugangError("login failed (wrong ID/password, or account locked)")
        j_user = _input_value(r.text, "j_username") or user
        j_div = _input_value(r.text, "j_division") or "DGISTSSOAPI"
        j_pass = _input_value(r.text, "j_password") or ""
        j_lang = _input_value(r.text, "j_language") or lang
        selection = _input_value(r.text, "j_selection") or "CMN06.06CMN59.01CMN07.S01"
        ri = self.s.post(f"{BASE}/ajax/EnrCom/selectLoginUserInfo.do", data={"loginId": user, "selection": selection}, headers=aj, timeout=20)
        try:
            lid = str(ri.json().get("LOGIN_ID", ""))
            if lid.isdigit():
                self.student_no = lid
        except ValueError:
            pass
        self.s.post(f"{BASE}/j_spring_security_check", data={"j_username": j_user, "j_division": j_div, "j_password": j_pass,
                    "j_selection": selection, "j_language": j_lang}, headers=self._form(f"{BASE}/sso/loginApiProc.jsp"), timeout=20)
        # the student number is embedded in the registration page (studNo = '2025xxxxx')
        for url, menu in ((f"{BASE}/ucr/ucrePreTlsnAplyMngt/index.do", "STUD_PRE_TLSN_APLY"), (f"{BASE}/ucr/ucreTlsnAplymMngt/index.do", "STUD_TLSN_APLY")):
            if self.student_no:
                break
            ri = self.s.post(url, data={"commonMenuId": menu}, headers=self._form(f"{BASE}/logInOutResult.jsp"), timeout=20)
            m = re.search(r"studNo\s*=\s*['\"](\d+)['\"]", ri.text)
            if m:
                self.student_no = m.group(1)
        if not self.student_no:
            raise SugangError("logged in, but could not find the student number")

    def registered(self, year, term_code, lang="en"):
        """Courses registered in one semester (ucreTlsnAplymMngt/listDown.do)."""
        referer = f"{BASE}/ucr/ucreTlsnAplymMngt/index.do?language={lang}"
        data = {"pageNum": "1", "pageSize": "9999", "sortName": "", "sortOrder": "", "commonMenuId": "STUD_TLSN_APLY",
                "commonProgramId": "UcreTlsnAplyMngt", "sttsMenuYn": "N", "dummytext": "", "searchYear": str(year),
                "searchOrgnClsfDcd": ORGN, "searchTerm": term_code, "searchStdNo": self.student_no, "searchPosiCors": CORS,
                "searchLang": lang, "searchCuriShyy": CURI_SHYY, "checkSchgL": "", "_search": "false",
                "nd": str(int(time.time() * 1000)), "rows": "9999", "page": "1", "sidx": "", "sord": "asc"}
        r = self.s.post(f"{BASE}/ucr/ucreTlsnAplymMngt/listDown.do", data=data, headers=self._ajax(referer), timeout=30)
        return parse_registered(r.text)


def parse_registered(text):
    """listDown.do JSON -> [{code, sec, title, credits}]. Raises SugangError on a login page."""
    t = (text or "").strip()
    if not t:
        return []
    if t.startswith("<") or "비정상적인" in t or "<html" in t[:500].lower():
        raise SugangError("sugang session expired / logged in elsewhere")
    if '""' in t:  # the server sometimes doubles quotes
        t = t.replace('""', '"')
    data = json.loads(t)
    out = []
    for it in data.get("user", []) or []:
        code = (it.get("SBJT_NO") or "").strip()
        if not code:
            continue
        try:
            cr = float(it.get("PNT") or 0)
        except ValueError:
            cr = 0
        out.append({"code": code, "sec": (it.get("CLSS_NO") or "").strip(),
                    "title": (it.get("SBJT_NM") or it.get("SBJT_ENG_NM") or "").strip(), "credits": cr})
    return out


def current_term(today=None):
    d = today or datetime.date.today()
    if 3 <= d.month <= 6:
        return d.year, "spring"
    if 7 <= d.month <= 8:
        return d.year, "summer"
    if 9 <= d.month <= 12:
        return d.year, "fall"
    return d.year - 1, "winter"  # Jan-Feb belong to the previous academic year


def terms_between(first_year, cur):
    order = [t for t, _ in TERMS]
    out = []
    for y in range(first_year, cur[0] + 1):
        for season, code in TERMS:
            if (y, order.index(season)) > (cur[0], order.index(cur[1])):
                return out
            out.append((y, season, code))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--from", dest="first", type=int, help="first academic year (default: from the student number)")
    ap.add_argument("--include-current", action="store_true", help="count the current semester's courses as completed")
    ap.add_argument("--json", help="also write the full result to this file")
    ap.add_argument("--web", default="http://localhost:8000/web/", help="planner URL for the ?done= link")
    a = ap.parse_args()

    user = os.getenv("DGIST_USER") or input("DGIST ID: ").strip()
    pwd = os.getenv("DGIST_PASS") or getpass.getpass("Password: ")
    sg = Sugang()
    try:
        sg.login(user, pwd)
    except (SugangError, requests.RequestException) as e:
        sys.exit(f"sugang login: {e}")
    del pwd

    cur = current_term()
    first = a.first or int(sg.student_no[:4])
    result = {"studentYear": int(sg.student_no[:4]), "current": f"{cur[0]}-{cur[1]}", "terms": []}
    for y, season, code in terms_between(first, cur):
        try:
            rows = sg.registered(y, code)
        except (SugangError, requests.RequestException, ValueError) as e:
            print(f"  {y} {season}: error {e}", file=sys.stderr)
            continue
        if rows:
            result["terms"].append({"year": y, "season": season, "current": (y, season) == cur, "courses": rows})
        print(f"  {y} {season:<6}: {len(rows)} course(s)", file=sys.stderr)

    done, seen = [], set()
    for t in result["terms"]:
        if t["current"] and not a.include_current:
            continue
        for c in t["courses"]:
            if c["code"] not in seen:
                seen.add(c["code"]); done.append(c["code"])
    current = [c["code"] for t in result["terms"] if t["current"] for c in t["courses"]]
    regular = sum(1 for t in result["terms"] if not t["current"] and t["season"] in ("spring", "fall"))
    result.update(done=done, inProgress=[] if a.include_current else current, semestersDone=regular)

    if a.json:
        with open(a.json, "w") as f:
            json.dump(result, f, ensure_ascii=False, indent=1)
    print()
    for t in result["terms"]:
        tag = " (current)" if t["current"] else ""
        print(f"{t['year']} {t['season']}{tag}: " + ", ".join(f"{c['code']} {c['title']}" for c in t["courses"]))
    print(f"\ncompleted ({len(done)}): " + ", ".join(done))
    if result["inProgress"]:
        print(f"in progress, not counted ({len(current)}): " + ", ".join(current) + "   (use --include-current to count them)")
    q = urllib.parse.urlencode({"done": ",".join(done), "sem": regular, "cohort": result["studentYear"]}, safe=",")
    print(f"\nopen: {a.web}?{q}")


if __name__ == "__main__":
    main()
