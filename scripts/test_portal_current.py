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

        def fake(user, pwd, today=None):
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
        def boom(user, pwd, today=None):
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


if __name__ == "__main__":
    unittest.main()
