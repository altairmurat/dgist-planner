"""Fetch the courses you have taken (per semester) from the DGIST portal.

Minimal extract of dgist-sdk (client.py login + 2FA, services/student.py SSO):
  auth.dgist.ac.kr ID/password -> 2FA code -> stuecm portal SSO -> stud.dgist.ac.kr SSO
  -> course records (ugdqMrksTotInq/list1.do), reduced to course codes per semester.

2FA:
  --send email|sms     where DGIST sends the code (default: email)
  --code gmail|prompt  read the code from Gmail over IMAP with an app password
                       (works for the DGIST e-mail and for SMS forwarded to Gmail),
                       or type it in (default: gmail if GMAIL_APP_PASS is set, else prompt)

Usage:
  uv run --with 'httpx[http2]' --with brotli python3 scripts/fetch_taken.py [--send sms] [--code prompt] [--json out.json]

Env (optional, otherwise asked): DGIST_USER (login ID, e.g. name.surname — not the student number),
DGIST_PASS, DGIST_STUDENT_NO (fallback if the portal page doesn't show it), GMAIL_USER, GMAIL_APP_PASS.
Secrets are only sent to *.dgist.ac.kr / imap.gmail.com and never written anywhere.
"""
import argparse, email, email.utils, getpass, imaplib, json, os, re, sys, time
import urllib.parse
import http.cookiejar

import httpx

AUTH = "https://auth.dgist.ac.kr"
ISIGN = "https://isign.dgist.ac.kr"
PORTAL = "https://stuecm.dgist.ac.kr"
STUD = "https://stud.dgist.ac.kr"
PORTAL_AGENT, AUTH_AGENT, STUD_AGENT = "31", "86", "19"
DEFAULT_KEY = "snmL8gsOgZ6ikkk9hVkjAziH+Aynfdx/tgvjnijbtmo="
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
BROWSER_HEADERS = {  # same browser fingerprint as dgist-sdk; the SSO rejects bare clients ("유효하지 않은 접근")
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
    "Accept-Encoding": "gzip, deflate, br",
    "Connection": "keep-alive",
    "DNT": "1", "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none", "Sec-Fetch-User": "?1",
    "Sec-CH-UA": '"Not/A)Brand";v="8", "Chromium";v="126", "Google Chrome";v="126"',
    "Sec-CH-UA-Mobile": "?0", "Sec-CH-UA-Platform": '"Linux"',
}
SEASON = {"CMN17.10": "spring", "CMN17.11": "summer", "CMN17.20": "fall", "CMN17.21": "winter"}
GRADE = {"UGD01.01": "A+", "UGD01.02": "A0", "UGD01.03": "A-", "UGD01.04": "B+", "UGD01.05": "B0", "UGD01.06": "B-",
         "UGD01.07": "C+", "UGD01.08": "C0", "UGD01.09": "C-", "UGD01.10": "D+", "UGD01.11": "D0", "UGD01.12": "D-",
         "UGD01.13": "F", "UGD01.14": "FA", "UGD01.15": "S", "UGD01.16": "U", "UGD01.17": "W", "UGD01.18": "I", "UGD01.19": "R"}
NOT_PASSED = {"F", "FA", "U", "W", "NP", "I"}


class AuthError(Exception):
    pass


def hidden_inputs(html):
    """All <input> name/id -> value in a page (forms the SSO hops post back)."""
    out = {}
    for tag in re.findall(r"<input\b[^>]*>", html or "", re.I):
        n = re.search(r'\bname=["\']([^"\']*)["\']', tag) or re.search(r'\bid=["\']([^"\']*)["\']', tag)
        if not n:
            continue
        v = re.search(r'\bvalue=["\']([^"\']*)["\']', tag)
        out[n.group(1)] = v.group(1) if v else ""
    return out


class Portal:
    def __init__(self, debug=False):
        # same client as dgist-sdk: httpx, HTTP/2, follow redirects, Chrome headers
        hooks = {"response": [lambda r: print(f"  [{r.request.method} {r.status_code}] {str(r.url).split('?')[0]}", file=sys.stderr)]} if debug else {}
        self.s = httpx.Client(http2=True, follow_redirects=True, headers=BROWSER_HEADERS, timeout=30,
                              transport=httpx.HTTPTransport(http2=True, retries=1), event_hooks=hooks)
        self.user = ""
        self.student_no = ""
        self.debug = debug

    def _sync_cookies(self):
        """Promote host-only *.dgist.ac.kr cookies to .dgist.ac.kr (SSO hops between subdomains need them)."""
        jar = self.s.cookies.jar
        for c in list(jar):
            if "dgist.ac.kr" in (c.domain or "") and not c.domain.startswith(".") and c.name not in ("JSESSIONID", "WTSESSION", "WMONID"):
                jar.clear(c.domain, c.path, c.name)
                jar.set_cookie(http.cookiejar.Cookie(0, c.name, c.value, None, False, ".dgist.ac.kr", True, True, c.path, True,
                                                     c.secure, c.expires, False, None, None, {}))

    def _ajax(self, referer):
        return {"Content-Type": "application/json; charset=UTF-8", "Origin": AUTH, "Referer": referer, "X-Requested-With": "XMLHttpRequest"}

    # ---- step 1: ID/password ------------------------------------------------
    def login(self, user, pwd):
        self.user = user
        try:
            self.s.get(f"{PORTAL}/sso/business.jsp", headers={"Referer": PORTAL}, timeout=20)
        except httpx.HTTPError:
            pass
        r = self.s.post(f"{ISIGN}/login.html", data={"agentId": PORTAL_AGENT}, timeout=20,
                        headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": PORTAL, "Referer": f"{PORTAL}/", "Sec-Fetch-Site": "cross-site"})
        if r.status_code >= 400 or "auth.dgist.ac.kr" not in str(r.url):  # dgist-sdk: raise_for_status() -> fallback
            r = self.s.get(f"{AUTH}/login/?agentId={PORTAL_AGENT}", headers={"Referer": PORTAL, "Sec-Fetch-Site": "cross-site"}, timeout=20)
        hi = hidden_inputs(r.text)
        key = hi.get("apiKey") or hi.get("key") or DEFAULT_KEY
        ref = f"{AUTH}/login/?agentId={PORTAL_AGENT}"
        payload = {"loginID": user, "password": pwd, "agentId": PORTAL_AGENT, "mode": "EXTERNAL_TWOFACTOR", "key": key}
        r = self.s.post(f"{AUTH}/login/user/idpwd/validate", json=payload, headers=self._ajax(ref), timeout=20)
        try:
            d = r.json()
        except ValueError:
            d = {}
        msg = str(d.get("resultMessage", d.get("message", "")))
        if "유효하지 않은 접근" in msg:
            raise AuthError(f"SSO rejected the request (not a password problem): {msg}")
        if d.get("success") is False or str(d.get("responseStatus", "")).upper() == "FAIL" or str(d.get("code", "")).startswith("error") \
                or (d.get("resultCode") and str(d.get("resultCode")) != "000000") or any(w in msg for w in ("실패", "불일치", "잠금")):
            msg = re.sub(r"<[^>]+>", " ", msg).strip()
            raise AuthError(("account locked: " if "잠금" in msg or "lock" in msg.lower() else "wrong ID/password: ") + (msg or "rejected"))
        for path in ("authentication/two-factor/check/isUseTwoFactor", "change/agentId", "authentication/two-factor/check/currentMethod"):
            self.s.post(f"{AUTH}/login/{path}", json=payload, headers=self._ajax(ref), timeout=20)
        self.s.post(f"{AUTH}/login/user/password/check-expired", json={"loginID": user}, headers=self._ajax(ref), timeout=20)
        form = {"Content-Type": "application/x-www-form-urlencoded", "Origin": AUTH, "Referer": ref}
        self.s.post(f"{AUTH}/login/sso/login", headers=form, timeout=20, data={"agentId": AUTH_AGENT, "type": "NORMAL", "userAgent": "Chrome",
                    "apiKey": key, "token": key, "loginID": user, "password": pwd, "easyLoginID": ""})
        chk = self._ajax(f"{AUTH}/login/sso/login")
        self.s.post(f"{AUTH}/login/initial-authentication/access-environment/check", json={"loginID": user, "type": "NORMAL", "userAgent": "Chrome"}, headers=chk, timeout=20)
        self.s.post(f"{AUTH}/login/nac/ip/save", json={"loginID": user, "password": ""}, headers=chk, timeout=20)
        r = self.s.post(f"{ISIGN}/authentication/idpw/loginProcess", data={"agentId": AUTH_AGENT, "id": user, "pw": pwd}, timeout=20,
                        headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": AUTH, "Referer": f"{AUTH}/"})
        f = hidden_inputs(r.text)
        if f.get("resultCode") != "000000" or not f.get("secureSessionId"):
            raise AuthError(f"login failed: {f.get('resultMessage', 'no secure session')}")
        self.s.post(f"{AUTH}/login/authentication/two-factor/verification", timeout=20,
                    headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": ISIGN, "Referer": f"{ISIGN}/"},
                    data={"resultCode": f.get("resultCode", ""), "resultMessage": f.get("resultMessage", "Success"), "secureToken": f.get("secureToken", ""),
                          "secureSessionId": f["secureSessionId"], "userId": user, "agentId": AUTH_AGENT, "code": f.get("code", ""),
                          "requestId": f.get("requestId", ""), "isToken": f.get("isToken", "Y"), "reTry": f.get("reTry", "N"), "method": f.get("method", "checkToken")})

    # ---- step 2: 2FA ----------------------------------------------------------
    def request_code(self, via):
        """Ask DGIST to send the 2FA code by 'email' or 'sms'. Returns the request time."""
        t = time.time()
        r = self.s.post(f"{AUTH}/login/authentication/two-factor/{via}/requestAuthentication", json={"loginID": self.user, "type": "NORMAL"},
                        headers=self._ajax(f"{AUTH}/login/authentication/two-factor/verification"), timeout=20)
        if r.status_code >= 400 or (r.text and "error" in r.text.lower()):
            raise AuthError(f"could not request a 2FA code via {via}: HTTP {r.status_code} {r.text[:200]}")
        return t

    def submit_code(self, code):
        """Submit the 2FA code and finish the stuecm portal SSO."""
        r = self.s.post(f"{AUTH}/login/authentication/two-factor/code/authenticationResult",
                        json={"loginID": self.user, "code": code.strip(), "countLimit": "0", "type": "NORMAL"},
                        headers=self._ajax(f"{AUTH}/login/authentication/two-factor/verification"), timeout=20)
        self._sync_cookies()
        try:
            j = r.json()
        except ValueError:
            j = {}
        token = j.get("authorization") or j.get("token") or j.get("jwt") or ""
        if not token:
            m = re.search(r"\b(ey[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b", r.text)
            token = m.group(1) if m else ""
        msg = str(j.get("resultMessage") or j.get("message") or "")
        if self.debug:
            print(f"  2FA result: success={j.get('success')} code={j.get('resultCode') or j.get('code')} msg={re.sub(r'<[^>]+>', ' ', msg)[:120]} token={'yes' if token else 'no'}", file=sys.stderr)
        if j.get("success") is False or str(j.get("responseStatus", "")).upper() == "FAIL" or any(w in msg for w in ("불일치", "만료", "실패", "초과")):
            raise AuthError(f"2FA code rejected: {re.sub(r'<[^>]+>', ' ', msg).strip() or 'wrong or expired code'}")
        # like dgist-sdk: continue even without a token in the body (it may live in cookies)
        time.sleep(1.0)
        f = hidden_inputs(self.s.post(f"{ISIGN}/authentication/iat/loginProcess", data={"token": token, "agentId": AUTH_AGENT}, timeout=20,
                                      headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": AUTH, "Referer": f"{AUTH}/"}).text)
        sid = f.get("secureSessionId", "")
        f2 = hidden_inputs(self.s.post(f"{PORTAL}/sso/checkauth.jsp", timeout=20,
                                       headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": ISIGN, "Referer": f"{ISIGN}/"},
                                       data={"resultCode": f.get("resultCode", "000000"), "resultMessage": f.get("resultMessage", "Success"),
                                             "secureToken": urllib.parse.unquote(f.get("secureToken", "")), "secureSessionId": sid, "userId": self.user,
                                             "agentId": AUTH_AGENT, "code": f.get("code", ""), "requestId": f.get("requestId", ""),
                                             "isToken": f.get("isToken", "Y"), "reTry": f.get("reTry", "N"), "method": f.get("method", "checkToken")}).text)
        sid = f2.get("secureSessionId", sid)
        self.s.post(f"{ISIGN}/token/saveToken.html", data={"agentId": PORTAL_AGENT, "resultCode": f2.get("resultCode", "000000"), "secureSessionId": sid},
                    headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": PORTAL, "Referer": f"{PORTAL}/"}, timeout=20)
        f3 = hidden_inputs(self.s.post(f"{PORTAL}/sso/agentProc.jsp", timeout=20,
                                       headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": ISIGN, "Referer": f"{ISIGN}/"}).text)
        self._sync_cookies()
        r = self.s.post(f"{PORTAL}/j_spring_security_check", timeout=20, follow_redirects=False,
                        headers={"Content-Type": "application/x-www-form-urlencoded", "Origin": PORTAL, "Referer": f"{PORTAL}/sso/agentProc.jsp"},
                        data={"j_username": f3.get("j_username", self.user), "j_division": f3.get("j_division", "DGISTSSO"),
                              "j_password": urllib.parse.unquote(f3.get("j_password", "")), "j_selection": f3.get("j_selection", "CMN06.06CMN59.01"),
                              "j_language": f3.get("j_language", "ko")})
        # like dgist-sdk: follow the redirects by hand and ignore the last hop (it can point to an internal host)
        loc = r.headers.get("location", "")
        if r.is_redirect:
            if "error" in loc.lower() or ("login" in loc.lower() and "loginproc" not in loc.lower()):
                raise AuthError(f"portal rejected the session (redirect to {loc})")
            try:
                r2 = self.s.get(loc if loc.startswith("http") else PORTAL + loc, follow_redirects=False, timeout=20)
                if r2.is_redirect:
                    loc2 = r2.headers.get("location", "")
                    self.s.get(loc2 if loc2.startswith("http") else PORTAL + loc2, timeout=20)
            except httpx.HTTPError:
                pass
        self._sync_cookies()

    # ---- step 3: stud.dgist.ac.kr ----------------------------------------------
    def _stud_ok(self, html):
        ok = "isign.dgist.ac.kr" not in html and len(html) > 1000
        if ok:
            m = re.search(r'<input[^>]*(?:id|name)=["\']STUD_NO["\'][^>]*value=["\'](\d+)["\']', html) or \
                re.search(r'<input[^>]*value=["\'](\d+)["\'][^>]*(?:id|name)=["\']STUD_NO["\']', html)
            if m:
                self.student_no = m.group(1)
        return ok

    def stud_session(self):
        try:
            if self._stud_ok(self.s.get(f"{STUD}/sch/student/main.do?language=en", timeout=20).text):
                return
        except httpx.ConnectError:
            pass
        d = hidden_inputs(self.s.post(f"{ISIGN}/login.html", data={"agentId": STUD_AGENT}, timeout=20).text)
        d = hidden_inputs(self.s.post(f"{STUD}/sso/checkauth.jsp", data=d, timeout=20).text)
        d = hidden_inputs(self.s.post(f"{ISIGN}/token/saveToken.html", data=d, timeout=20).text)
        f = hidden_inputs(self.s.post(f"{STUD}/sso/agentProc.jsp", data=d, timeout=20).text)
        self.s.post(f"{STUD}/j_spring_security_check", timeout=20, data={
            "j_username": f.get("j_username", self.user), "j_division": f.get("j_division", "DGISTSSO"),
            "j_password": urllib.parse.unquote(f.get("j_password", "")), "j_selection": f.get("j_selection", "CMN06.06CMN59.01"),
            "j_language": f.get("j_language", "en")})
        try:
            self.s.get(f"{STUD}/sso/loginProc.jsp", timeout=20)
        except httpx.ConnectError:
            pass
        if not self._stud_ok(self.s.get(f"{STUD}/sch/student/main.do?language=en", timeout=20).text):
            raise AuthError("could not open a stud.dgist.ac.kr session")
        self._sync_cookies()

    def course_records(self):
        """Raw per-course records of the student (the same list the 'course history / marks' page shows)."""
        r = self.s.post(f"{STUD}/ugd/ugdqMrksTotInq/list1.do", timeout=30, headers={
            "Accept": "application/json, text/javascript, */*; q=0.01", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "Origin": STUD, "Referer": f"{STUD}/ugd/ugdqMrksTotInq/index.do", "X-Requested-With": "XMLHttpRequest"},
            data={"pageNum": "1", "pageSize": "9999", "sortName": "", "sortOrder": "", "commonMenuId": "STUD_USELF_302",
                  "commonProgramId": "UgdqMrksTotInq", "sttsMenuYn": "N", "dummytext": "", "searchShyyShtm": "", "currentTabIndex": "1",
                  "searchYear": "", "searchTerm": "", "searchOrgn": "CMN12.03", "searchStdNo": self.student_no or self.user, "searchStdNm": "",
                  "_search": "false", "nd": str(int(time.time() * 1000)), "rows": "9999", "page": "1", "sidx": "", "sord": "asc"})
        if "isign.dgist.ac.kr" in r.text or "<html" in r.text[:500].lower():
            raise AuthError("stud.dgist.ac.kr session expired")
        return r.json().get("user", []) or []


# ---- 2FA code from Gmail (IMAP + app password) --------------------------------
def _body(msg):
    plain = html = ""
    for part in (msg.walk() if msg.is_multipart() else [msg]):
        if "attachment" in str(part.get("Content-Disposition", "")):
            continue
        raw = part.get_payload(decode=True)
        if not raw:
            continue
        txt = raw.decode(part.get_content_charset() or "utf-8", errors="ignore")
        if part.get_content_type() == "text/html":
            html = html or txt
        else:
            plain = plain or txt
    return plain or re.sub(r"<[^>]+>", " ", html).replace("&nbsp;", " ")


def extract_code(text):
    m = re.search(r"(?:인증\s*(?:번호|코드)(?:는)?|verification\s*code|otp|auth\s*code|authentication\s*(?:number|code)(?:\s+is)?|code)\s*[:\s]+\[?(\d{6})",
                  text, re.I)
    if m:
        return m.group(1)
    for c in re.findall(r"(?<!\d)(\d{6})(?!\d)", text):
        if c != "000000":
            return c
    return ""


def code_from_gmail(gmail_user, app_pass, since, wait=120):
    """Newest 6-digit DGIST code (e-mail, or SMS forwarded to Gmail) that arrived after `since`."""
    box = imaplib.IMAP4_SSL("imap.gmail.com", timeout=60)
    box.login(gmail_user.strip(), re.sub(r"[^A-Za-z0-9]", "", app_pass))
    try:
        end = time.time() + wait
        while time.time() < end:
            box.select("inbox")
            st, data = box.search(None, "ALL")
            ids = data[0].split()[-25:] if st == "OK" and data and data[0] else []
            for mid in reversed(ids):
                st, d = box.fetch(mid, "(RFC822)")
                if st != "OK" or not d or not d[0]:
                    continue
                msg = email.message_from_bytes(d[0][1])
                try:
                    if email.utils.parsedate_to_datetime(msg.get("Date", "")).timestamp() < since - 20:
                        continue
                except (TypeError, ValueError):
                    pass
                head = f"{msg.get('From', '')} {msg.get('Subject', '')}".lower()
                body = _body(msg)
                if not any(k in head or k in body.lower() for k in ("dgist", "인증", "verification", "authentication", "디지스트")):
                    continue
                if "dorm" in head or "생활관" in head:
                    continue
                c = extract_code(body)
                if c:
                    return c
            time.sleep(3)
    finally:
        try:
            box.logout()
        except Exception:
            pass
    raise AuthError(f"no DGIST code arrived in Gmail within {wait}s")


# ---- records -> taken courses ----------------------------------------------------
def taken_courses(records):
    """-> terms [{year, season, courses:[{code,title,credits,grade}]}], plus done/failed/inProgress code lists."""
    terms, done, failed, progress, seen = {}, [], [], [], set()
    for r in records:
        code = str(r.get("SBJT_NO") or "").strip()
        if not code:
            continue
        year = str(r.get("SHYY") or "").strip()
        season = SEASON.get(str(r.get("SHTM_DCD") or "").strip(), str(r.get("SHTM_DCD_NM") or r.get("SHTM_NM") or "").strip().lower() or "?")
        grade = str(r.get("GRD") or r.get("MARK") or "").strip() or GRADE.get(str(r.get("GRD_DCD") or r.get("MRKS_GRD_CD") or "").strip(), "")
        try:
            cr = float(r.get("PNT") or r.get("CDT") or 0)
        except ValueError:
            cr = 0
        title = str(r.get("SBJT_ENG_NM") or r.get("SBJT_NM") or r.get("SBJT_KOR_NM") or "").strip()
        terms.setdefault((year, season), []).append({"code": code, "title": title, "credits": cr, "grade": grade})
        if not grade:
            progress.append(code)
        elif grade.upper() in NOT_PASSED:
            failed.append(code)
        elif code not in seen:
            seen.add(code); done.append(code)
    order = {"spring": 1, "summer": 2, "fall": 3, "winter": 4}
    out = [{"year": int(y) if y.isdigit() else y, "season": s, "courses": c} for (y, s), c in sorted(terms.items(), key=lambda kv: (kv[0][0], order.get(kv[0][1], 9)))]
    regular = sum(1 for t in out if t["season"] in ("spring", "fall") and any(c["grade"] for c in t["courses"]))
    failed = [c for c in failed if c not in seen]
    return {"terms": out, "done": done, "failed": failed, "inProgress": [c for c in progress if c not in seen], "semestersDone": regular}


# ---- sugang.dgist.ac.kr: courses registered in the running semester ------------------
# The portal (stud list1.do) only lists semesters that already have grades, so the current
# semester comes from the course-registration site. ID/password only, no 2FA.
# Login flow + listDown.do params verified earlier (b642a0e, from dgist-sdk services/sugang.py).
SUGANG = "https://sugang.dgist.ac.kr"
TERM_CODE = {"spring": "CMN17.10", "summer": "CMN17.11", "fall": "CMN17.20", "winter": "CMN17.21"}
SUGANG_ORGN, SUGANG_CORS, SUGANG_CURI_SHYY = "CMN12.03", "CMN59.01", "2020"  # undergrad defaults


class SugangError(Exception):
    pass


def _input_value(html, name):
    m = re.search(r'<input[^>]*name=["\']%s["\'][^>]*>' % re.escape(name), html or "")
    if not m:
        return None
    v = re.search(r'value=["\']([^"\']*)["\']', m.group(0))
    return v.group(1) if v else ""


def current_term(today=None):
    """(year, season) of the running semester: Mar-Jun spring, Jul-Aug summer, Sep-Dec fall, Jan-Feb winter of last year."""
    import datetime
    d = today or datetime.date.today()
    if 3 <= d.month <= 6:
        return d.year, "spring"
    if 7 <= d.month <= 8:
        return d.year, "summer"
    if d.month >= 9:
        return d.year, "fall"
    return d.year - 1, "winter"


def parse_registered(text):
    """listDown.do JSON -> [{code, sec, title, credits}]. Raises SugangError on a login page."""
    t = (text or "").strip()
    if not t:
        return []
    if t.startswith("<") or "비정상적인" in t or "<html" in t[:500].lower():
        raise SugangError("sugang session expired / logged in elsewhere")
    try:
        data = json.loads(t)
    except ValueError:  # the server sometimes doubles quotes; only repair when plain JSON fails ("" is also a valid empty value)
        data = json.loads(t.replace('""', '"'))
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
                    "title": (it.get("SBJT_ENG_NM") or it.get("SBJT_NM") or "").strip(), "credits": cr})
    return out


class Sugang:
    def __init__(self):
        self.s = httpx.Client(follow_redirects=True, timeout=20, headers={"User-Agent": UA})
        self.csrf = ""
        self.student_no = ""

    def close(self):
        try:
            self.s.close()
        except Exception:
            pass

    def _ajax(self, referer):
        h = {"X-Requested-With": "XMLHttpRequest", "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
             "Origin": SUGANG, "Referer": referer}
        if self.csrf:
            h["X-CSRF-TOKEN"] = self.csrf
        return h

    def _form(self, referer):
        return {"Content-Type": "application/x-www-form-urlencoded", "Origin": SUGANG, "Referer": referer}

    def login(self, user, pwd, lang="en"):
        login_url = f"{SUGANG}/login.jsp"
        r = self.s.get(login_url)
        self.csrf = _input_value(r.text, "_csrf") or ""
        aj = self._ajax(login_url)
        self.s.post(f"{SUGANG}/ajax/EnrCom/selectStudYn.do", data={"LOGIN_ID": user}, headers=aj)
        self.s.post(f"{SUGANG}/ajax/EnrCom/loginCount.do", data={
            "_csrf": self.csrf, "j_division": "UDGIST", "j_selection": "", "j_username": user, "j_password": pwd,
            "j_language": lang, "username": user, "passwordTest": pwd}, headers=aj)
        self.s.post(f"{SUGANG}/ajax/EnrCom/loginHisChk.do", data={"LOGIN_ID": user}, headers=aj)
        r = self.s.post(f"{SUGANG}/sso/loginApiProc.jsp", data={"_csrf": self.csrf, "LoginID": user, "Password": pwd, "Language": lang},
                        headers=self._form(login_url))
        if 'id="sendForm"' not in r.text and "id='sendForm'" not in r.text:
            raise SugangError("sugang login failed")
        j_user = _input_value(r.text, "j_username") or user
        j_div = _input_value(r.text, "j_division") or "DGISTSSOAPI"
        j_pass = _input_value(r.text, "j_password") or ""
        j_lang = _input_value(r.text, "j_language") or lang
        selection = _input_value(r.text, "j_selection") or "CMN06.06CMN59.01CMN07.S01"
        ri = self.s.post(f"{SUGANG}/ajax/EnrCom/selectLoginUserInfo.do", data={"loginId": user, "selection": selection}, headers=aj)
        try:
            lid = str(ri.json().get("LOGIN_ID", ""))
            if lid.isdigit():
                self.student_no = lid
        except ValueError:
            pass
        self.s.post(f"{SUGANG}/j_spring_security_check", data={"j_username": j_user, "j_division": j_div, "j_password": j_pass,
                    "j_selection": selection, "j_language": j_lang}, headers=self._form(f"{SUGANG}/sso/loginApiProc.jsp"))
        for url, menu in ((f"{SUGANG}/ucr/ucrePreTlsnAplyMngt/index.do", "STUD_PRE_TLSN_APLY"), (f"{SUGANG}/ucr/ucreTlsnAplymMngt/index.do", "STUD_TLSN_APLY")):
            if self.student_no:
                break
            ri = self.s.post(url, data={"commonMenuId": menu}, headers=self._form(f"{SUGANG}/logInOutResult.jsp"))
            m = re.search(r"studNo\s*=\s*['\"](\d+)['\"]", ri.text)
            if m:
                self.student_no = m.group(1)
        if not self.student_no:
            raise SugangError("sugang: no student number")

    def registered(self, year, season, lang="en"):
        """Courses registered in one semester (ucreTlsnAplymMngt/listDown.do)."""
        referer = f"{SUGANG}/ucr/ucreTlsnAplymMngt/index.do?language={lang}"
        data = {"pageNum": "1", "pageSize": "9999", "sortName": "", "sortOrder": "", "commonMenuId": "STUD_TLSN_APLY",
                "commonProgramId": "UcreTlsnAplyMngt", "sttsMenuYn": "N", "dummytext": "", "searchYear": str(year),
                "searchOrgnClsfDcd": SUGANG_ORGN, "searchTerm": TERM_CODE[season], "searchStdNo": self.student_no,
                "searchPosiCors": SUGANG_CORS, "searchLang": lang, "searchCuriShyy": SUGANG_CURI_SHYY, "checkSchgL": "",
                "_search": "false", "nd": str(int(time.time() * 1000)), "rows": "9999", "page": "1", "sidx": "", "sord": "asc"}
        r = self.s.post(f"{SUGANG}/ucr/ucreTlsnAplymMngt/listDown.do", data=data, headers=self._ajax(referer), timeout=30)
        return parse_registered(r.text)


def dump_cookies(client):
    """httpx client cookies -> plain list (for the encrypted in-memory resume store; never written to disk)."""
    return [{"n": c.name, "v": c.value, "d": c.domain or "", "p": c.path or "/", "s": bool(c.secure), "e": c.expires}
            for c in client.cookies.jar]


def load_cookies(client, items):
    jar = client.cookies.jar
    for c in items or []:
        d = c.get("d", "")
        jar.set_cookie(http.cookiejar.Cookie(0, c["n"], c["v"], None, False, d, bool(d), d.startswith("."), c.get("p", "/"), True,
                                             bool(c.get("s")), c.get("e"), False, None, None, {}))


def current_registered(user, pwd, today=None, keep=None):
    """-> {year, season, courses:[{code, sec, title, credits}]} for the running semester (raises on failure).
    keep (dict): receives the logged-in sugang state {cookies, student_no, csrf} for a later resume."""
    year, season = current_term(today)
    sg = Sugang()
    try:
        sg.login(user, pwd)
        out = {"year": year, "season": season, "courses": sg.registered(year, season)}
        if keep is not None:
            keep["sugang"] = {"cookies": dump_cookies(sg.s), "student_no": sg.student_no, "csrf": sg.csrf}
        return out
    finally:
        sg.close()


def current_registered_resume(state, today=None):
    """Same as current_registered, from a saved sugang session (no password)."""
    year, season = current_term(today)
    sg = Sugang()
    try:
        load_cookies(sg.s, state.get("cookies"))
        sg.student_no, sg.csrf = state.get("student_no", ""), state.get("csrf", "")
        return {"year": year, "season": season, "courses": sg.registered(year, season)}
    finally:
        sg.close()


def main():
    ap = argparse.ArgumentParser(description="Courses taken per semester, from the DGIST portal")
    ap.add_argument("--send", choices=["email", "sms"], default="email", help="where DGIST sends the 2FA code")
    ap.add_argument("--code", choices=["gmail", "prompt"], help="read the code from Gmail (IMAP app password) or type it")
    ap.add_argument("--json", help="also write the result to this file")
    ap.add_argument("--debug", action="store_true", help="print status/URL of every request (no secrets)")
    ap.add_argument("--web", default="http://localhost:8000/web/", help="planner URL for the ?done= link")
    a = ap.parse_args()
    how = a.code or ("gmail" if os.getenv("GMAIL_APP_PASS") else "prompt")

    user = os.getenv("DGIST_USER") or input("DGIST ID: ").strip()
    pwd = os.getenv("DGIST_PASS") or getpass.getpass("DGIST password: ")
    gmail_user = gmail_pass = ""
    if how == "gmail":
        gmail_user = os.getenv("GMAIL_USER") or input("Gmail address: ").strip()
        gmail_pass = os.getenv("GMAIL_APP_PASS") or getpass.getpass("Gmail app password: ")

    p = Portal(debug=a.debug)
    p.student_no = os.getenv("DGIST_STUDENT_NO", "")
    try:
        p.login(user, pwd)
        del pwd
        since = p.request_code(a.send)
        print(f"2FA code sent via {a.send}.", file=sys.stderr)
        if how == "gmail":
            print("waiting for it in Gmail…", file=sys.stderr)
            code = code_from_gmail(gmail_user, gmail_pass, since)
        else:
            code = input(f"enter the 6-digit code from your {'SMS' if a.send == 'sms' else 'e-mail'}: ").strip()
        p.submit_code(code)
        p.stud_session()
        res = taken_courses(p.course_records())
    except (AuthError, httpx.HTTPError, imaplib.IMAP4.error, ValueError) as e:
        sys.exit(f"error: {e}")

    cohort = int(p.student_no[:4]) if p.student_no[:4].isdigit() else None
    res["cohort"] = cohort
    first = next((t for t in res["terms"] if t["season"] in ("spring", "fall")), None)
    res["intake"] = first["season"] if first else "spring"  # international students start in fall
    if a.json:
        with open(a.json, "w") as f:
            json.dump(res, f, ensure_ascii=False, indent=1)
    for t in res["terms"]:
        print(f"{t['year']} {t['season']}: " + ", ".join(f"{c['code']}{'(' + c['grade'] + ')' if c['grade'] else ''}" for c in t["courses"]))
    print(f"\ncompleted ({len(res['done'])}): " + ", ".join(res["done"]))
    if res["inProgress"]:
        print(f"this semester, not counted yet ({len(res['inProgress'])}): " + ", ".join(res["inProgress"]))
    if res["failed"]:
        print(f"not passed ({len(res['failed'])}): " + ", ".join(res["failed"]))
    q = {"done": ",".join(res["done"]), "sem": res["semestersDone"]}
    if cohort:
        q["cohort"] = cohort
    q["intake"] = res["intake"]
    print(f"\nopen: {a.web}?{urllib.parse.urlencode(q, safe=',')}")


if __name__ == "__main__":
    main()
