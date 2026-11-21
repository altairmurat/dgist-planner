"""Offline tests for the "current semester from sugang" part of the portal import (no real credentials, no network).

Run: uv run --with 'httpx[http2]' --with brotli --with cryptography python3 -m unittest scripts/test_portal_current.py
"""
import datetime, os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_taken as ft  # noqa: E402
import portal_server as ps  # noqa: E402


class FakePortal:
    student_no = "202512345"

    def stud_session(self):
        pass

    def course_records(self):
        return [
            {"SBJT_NO": "BS101", "SHYY": "2025", "SHTM_DCD": "CMN17.20", "GRD": "A0", "PNT": "3", "SBJT_ENG_NM": "Multivariable Calculus"},
            {"SBJT_NO": "BE101a", "SHYY": "2025", "SHTM_DCD": "CMN17.20", "GRD": "B+", "PNT": "3", "SBJT_ENG_NM": "Intro Programming"},
        ]


class CurrentTerm(unittest.TestCase):
    def test_months(self):
        d = datetime.date
        self.assertEqual(ft.current_term(d(2026, 3, 2)), (2026, "spring"))
        self.assertEqual(ft.current_term(d(2026, 7, 15)), (2026, "summer"))
        self.assertEqual(ft.current_term(d(2026, 11, 21)), (2026, "fall"))
        self.assertEqual(ft.current_term(d(2027, 1, 10)), (2026, "winter"))

    def test_parse_registered(self):
        txt = '{"user":[{"SBJT_NO":"CSE201","CLSS_NO":"01","SBJT_ENG_NM":"Data Structures","PNT":"3"},{"SBJT_NO":""}]}'
        self.assertEqual(ft.parse_registered(txt), [{"code": "CSE201", "sec": "01", "title": "Data Structures", "credits": 3.0}])
        with self.assertRaises(ft.SugangError):
            ft.parse_registered("<html>login</html>")


class FinishWithCurrent(unittest.TestCase):
    def setUp(self):
        self.orig = ft.current_registered

    def tearDown(self):
        ft.current_registered = self.orig

    def test_current_semester_is_in_progress_not_done(self):
        seen = {}

        def fake(user, pwd, today=None, keep=None):
            seen["args"] = (user, pwd)
            return {"year": 2026, "season": "fall", "courses": [
                {"code": "CSE201", "title": "Data Structures", "credits": 3.0},
                {"code": "BS101", "title": "dup of a passed course", "credits": 3.0}]}
        ft.current_registered = fake
        box = ps.start_current("name.surname", "secret")
        res = ps.finish(FakePortal(), box)
        self.assertEqual(seen["args"], ("name.surname", "secret"))
        self.assertEqual(res["done"], ["BS101", "BE101a"])
        self.assertEqual(res["inProgress"], ["CSE201"])            # passed BS101 is not repeated
        self.assertEqual(res["current"]["season"], "fall")
        self.assertEqual([c["code"] for c in res["current"]["courses"]], ["CSE201", "BS101"])
        self.assertEqual(res["warnings"], [])
        self.assertNotIn("secret", repr(res))

    def test_sugang_failure_does_not_fail_the_import(self):
        def boom(user, pwd, today=None, keep=None):
            raise ft.SugangError("sugang login failed for secret")
        ft.current_registered = boom
        res = ps.finish(FakePortal(), ps.start_current("name.surname", "secret"))
        self.assertEqual(res["done"], ["BS101", "BE101a"])
        self.assertNotIn("current", res)
        self.assertEqual(len(res["warnings"]), 1)
        self.assertIn("SugangError", res["warnings"][0])
        self.assertNotIn("secret", repr(res))                     # the error text is never echoed

    def test_no_box(self):
        res = ps.finish(FakePortal(), None)
        self.assertEqual(res["warnings"], [])
        self.assertNotIn("current", res)


class ResumePortal(FakePortal):
    """Portal rebuilt from saved cookies; records which cookies it got. expired=True simulates a dead DGIST session."""
    expired = False
    last = None

    def __init__(self):
        import httpx
        self.s = httpx.Client()
        self.user = ""
        self.student_no = ""
        ResumePortal.last = self

    def course_records(self):
        if ResumePortal.expired:
            raise ft.AuthError("stud.dgist.ac.kr session expired")
        return super().course_records()


def sealed(d):
    """Bypass the RSA envelope in tests: decrypt() is checked elsewhere; here we feed the dict straight in."""
    return {"enc": d}


class Resume(unittest.TestCase):
    def setUp(self):
        self.orig_portal, self.orig_decrypt = ft.Portal, ps.decrypt
        ft.Portal = ResumePortal
        ResumePortal.expired = False
        ps.decrypt = lambda blob: dict(blob)
        ps.resumes.clear()
        src = ResumePortal()
        src.user, src.student_no = "name.surname", "202512345"
        src.s.cookies.set("JSESSIONID", "abc123", domain="stud.dgist.ac.kr")
        self.token = ps.resume_put(ps.resume_state(src, None), "1.2.3.4")

    def tearDown(self):
        ft.Portal, ps.decrypt = self.orig_portal, self.orig_decrypt
        ps.resumes.clear()

    def test_only_ciphertext_is_stored(self):
        entry = ps.resumes[self.token["sid"]]
        self.assertNotIn(b"abc123", entry["ct"])
        self.assertNotIn("key", entry)
        self.assertEqual(set(entry), {"iv", "ct", "exp", "uses", "ip"})

    def test_resume_returns_courses_and_rotates_key(self):
        out = ps.api_resume(sealed({"sid": self.token["sid"], "key": self.token["key"]}), "1.2.3.4")
        self.assertEqual(out["result"]["done"], ["BS101", "BE101a"])
        self.assertEqual(ResumePortal.last.s.cookies.get("JSESSIONID"), "abc123")   # session rebuilt from cookies
        new = out["result"]["resume"]
        self.assertNotEqual(new["sid"], self.token["sid"])
        self.assertNotIn(self.token["sid"], ps.resumes)                           # old token consumed
        with self.assertRaises(ps.ApiError) as e:                                  # old key can't be reused
            ps.api_resume(sealed({"sid": self.token["sid"], "key": self.token["key"]}), "1.2.3.4")
        self.assertEqual(e.exception.status, 410)

    def test_wrong_key_or_ip_is_rejected_and_entry_dropped(self):
        with self.assertRaises(ps.ApiError) as e:
            ps.api_resume(sealed({"sid": self.token["sid"], "key": "AAAA"}), "1.2.3.4")
        self.assertEqual(e.exception.status, 410)
        self.assertNotIn(self.token["sid"], ps.resumes)
        t2 = ps.resume_put({"portal": {"cookies": []}}, "1.2.3.4")
        with self.assertRaises(ps.ApiError):
            ps.api_resume(sealed({"sid": t2["sid"], "key": t2["key"]}), "9.9.9.9")

    def test_cap_of_three_resumes(self):
        tok = self.token
        for _ in range(2):
            tok = ps.api_resume(sealed({"sid": tok["sid"], "key": tok["key"]}), "1.2.3.4")["result"]["resume"]
        last = ps.api_resume(sealed({"sid": tok["sid"], "key": tok["key"]}), "1.2.3.4")["result"]
        self.assertIsNone(last["resume"])                                          # 3rd resume issues no new token
        self.assertEqual(len(ps.resumes), 0)

    def test_expired_dgist_session_falls_back_to_login(self):
        ResumePortal.expired = True
        with self.assertRaises(ps.ApiError) as e:
            ps.api_resume(sealed({"sid": self.token["sid"], "key": self.token["key"]}), "1.2.3.4")
        self.assertEqual(e.exception.status, 410)
        self.assertEqual(len(ps.resumes), 0)

    def test_expired_entry(self):
        ps.resumes[self.token["sid"]]["exp"] = 0
        with self.assertRaises(ps.ApiError) as e:
            ps.api_resume(sealed({"sid": self.token["sid"], "key": self.token["key"]}), "1.2.3.4")
        self.assertEqual(e.exception.status, 410)


if __name__ == "__main__":
    unittest.main()
