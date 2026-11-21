"""Offline tests for 'Use saved login (this computer)': the local-only gate and the start-saved flow.

Run: uv run --with 'httpx[http2]' --with brotli --with cryptography python3 -m unittest scripts/test_portal_saved.py
"""
import os, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_taken as ft  # noqa: E402
import portal_server as ps  # noqa: E402

PORT = 8001


class Headers(dict):
    """Case-insensitive .get like http.client.HTTPMessage."""
    def get(self, k, default=None):
        for key, v in self.items():
            if key.lower() == k.lower():
                return v
        return default


class FakeServer:
    server_address = ("127.0.0.1", PORT)


def handler(peer="127.0.0.1", **hdrs):
    h = type("H", (), {})()
    h.client_address = (peer, 54321)
    h.server = FakeServer()
    h.headers = Headers({k.replace("_", "-"): v for k, v in hdrs.items()})
    return h


LOCAL_POST = dict(Host=f"localhost:{PORT}", Origin=f"http://localhost:{PORT}", Sec_Fetch_Site="same-origin")


class Gate(unittest.TestCase):
    def test_localhost_ok(self):
        self.assertTrue(ps.local_owner_ok(handler(**LOCAL_POST), post=True))
        self.assertTrue(ps.local_owner_ok(handler(Host=f"127.0.0.1:{PORT}", Origin=f"http://127.0.0.1:{PORT}"), post=True))
        self.assertTrue(ps.local_owner_ok(handler(Host=f"localhost:{PORT}"), post=False))   # same-origin GET has no Origin

    def test_tunnel_headers_rejected(self):
        for hdr in ("CF-Connecting-IP", "CF-Ray", "X-Forwarded-For", "Forwarded", "X-Real-IP"):
            self.assertFalse(ps.local_owner_ok(handler(**LOCAL_POST, **{hdr.replace("-", "_"): "1.2.3.4"}), post=True), hdr)

    def test_public_host_rejected(self):
        h = handler(Host="naturals-washington-county-illustration.trycloudflare.com",
                    Origin="https://naturals-washington-county-illustration.trycloudflare.com")
        self.assertFalse(ps.local_owner_ok(h, post=True))
        self.assertFalse(ps.local_owner_ok(handler(Host=f"localhost:{PORT + 1}", Origin=f"http://localhost:{PORT + 1}"), post=True))
        self.assertFalse(ps.local_owner_ok(handler(Host="evil.example:8001", Origin="http://evil.example:8001"), post=True))

    def test_non_loopback_peer_rejected(self):
        self.assertFalse(ps.local_owner_ok(handler(peer="192.168.0.7", **LOCAL_POST), post=True))
        self.assertFalse(ps.local_owner_ok(handler(peer="10.8.143.43", **LOCAL_POST), post=False))

    def test_origin_rules(self):
        self.assertFalse(ps.local_owner_ok(handler(Host=f"localhost:{PORT}"), post=True))                          # POST needs Origin
        self.assertFalse(ps.local_owner_ok(handler(Host=f"localhost:{PORT}", Origin="http://evil.example"), post=True))
        self.assertFalse(ps.local_owner_ok(handler(Host=f"localhost:{PORT}", Origin=f"http://localhost:{PORT}", Sec_Fetch_Site="cross-site"), post=True))
        self.assertFalse(ps.local_owner_ok(handler(Host=f"localhost:{PORT}", Origin="http://evil.example"), post=False))


class SavedFile(unittest.TestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix=".env")
        os.close(fd)
        self.orig = ps.SAVED_ENV
        ps.SAVED_ENV = self.path

    def tearDown(self):
        ps.SAVED_ENV = self.orig
        os.remove(self.path)

    def write(self, text):
        with open(self.path, "w", encoding="utf-8") as f:
            f.write(text)

    def test_parsed_literally(self):
        self.write('# comment\nexport DGIST_USER="name.surname"\nDGIST_PASS=p@ss=word $(rm -rf /)\nOTHER=x\n')
        s = ps.read_saved()
        self.assertEqual(s, {"DGIST_USER": "name.surname", "DGIST_PASS": "p@ss=word $(rm -rf /)"})
        self.assertTrue(ps.saved_available())

    def test_missing_key_or_file(self):
        self.write("DGIST_USER=name.surname\n")
        self.assertFalse(ps.saved_available())
        ps.SAVED_ENV = os.path.join(tempfile.gettempdir(), "no-such-dgist.env")
        self.assertEqual(ps.read_saved(), {})
        self.assertFalse(ps.saved_available())
        ps.SAVED_ENV = self.path


class FakePortal:
    fail = False
    seen = None

    def __init__(self):
        self.user = self.student_no = ""

    def login(self, user, pwd):
        FakePortal.seen = (user, pwd)
        if FakePortal.fail:
            raise ft.AuthError("wrong ID or password")

    def request_code(self, via):
        return 0


class StartSaved(SavedFile):
    def setUp(self):
        super().setUp()
        self.write("DGIST_USER=name.surname\nDGIST_PASS=secret\n")
        self.orig_portal, self.orig_current = ft.Portal, ft.current_registered
        ft.Portal = FakePortal
        FakePortal.fail = False
        ft.current_registered = lambda u, p, today=None, keep=None: {"year": 2026, "season": "fall", "courses": []}
        ps.starts.clear()
        ps.sessions.clear()

    def tearDown(self):
        ft.Portal, ft.current_registered = self.orig_portal, self.orig_current
        ps.sessions.clear()
        ps.starts.clear()
        super().tearDown()

    def test_goes_to_code_step_without_leaking_the_password(self):
        out = ps.api_start_saved({"via": "email"}, "127.0.0.1")
        self.assertEqual(FakePortal.seen, ("name.surname", "secret"))
        self.assertFalse(out["done"])
        self.assertIn(out["sid"], ps.sessions)
        self.assertNotIn("secret", repr(out))
        self.assertNotIn("name.surname", repr(out))

    def test_failed_login_counts_for_the_rate_limit(self):
        FakePortal.fail = True
        with self.assertRaises(ps.ApiError) as e:
            ps.api_start_saved({"via": "email"}, "127.0.0.1")
        self.assertEqual(e.exception.status, 401)
        self.assertEqual(len(ps.starts.get("127.0.0.1", [])), 1)

    def test_no_saved_file_is_404(self):
        self.write("")
        with self.assertRaises(ps.ApiError) as e:
            ps.api_start_saved({"via": "email"}, "127.0.0.1")
        self.assertEqual(e.exception.status, 404)


if __name__ == "__main__":
    unittest.main()
