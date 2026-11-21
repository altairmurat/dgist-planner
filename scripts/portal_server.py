"""Local backend for "Import from DGIST portal": serves the repo (web/, engine/, data/) and a small API.

  uv run --with 'httpx[http2]' --with brotli --with cryptography python3 scripts/portal_server.py [--port 8001] [--host 127.0.0.1]
  then open http://localhost:8001/web/

Security model
- Binds to 127.0.0.1 by default. Exposing it on the LAN (--host 0.0.0.0) is opt-in; browsers then also need HTTPS
  for WebCrypto, so the page refuses to send credentials from a non-secure origin.
- A fresh RSA-2048 key pair is generated at every start and never written to disk. The page encrypts
  {login, password, ...} with a one-time AES-256-GCM key wrapped by RSA-OAEP/SHA-256; every payload carries a timestamp and a one-time nonce
  (rejected if older than 2 minutes or reused), so a captured request cannot be replayed.
- Credentials only live in memory for the duration of one login, are never logged or stored, and the session
  object is dropped after success, failure, 3 wrong codes or 5 minutes.
- POSTs must come from an allowed Origin (same host); responses are Cache-Control: no-store.
- At most 5 login starts per client IP per 10 minutes (protects the DGIST account from lockout).
  Behind a tunnel/reverse proxy run with --behind-proxy so the real client IP comes from CF-Connecting-IP /
  X-Forwarded-For (only trusted when the TCP peer is localhost).
- Only web/, engine/ and data/*.json are served; everything else (.git, scripts/, bus/ logs) is 404.
- --cors ORIGIN (repeatable) lets a static copy of the page on another origin call /api/portal.
"""
import argparse, base64, json, os, secrets, sys, threading, time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_taken as ft  # noqa: E402  (Portal, code_from_gmail, taken_courses)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SESSION_TTL, MAX_CODE_TRIES, PAYLOAD_MAX_AGE = 300, 3, 120
RATE_WINDOW, RATE_MAX = 600, 5

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PUB_PEM = KEY.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
KEY_ID = secrets.token_hex(8)

lock = threading.Lock()
sessions = {}   # sid -> {"portal", "exp", "tries", "ip"}
nonces = {}     # nonce -> expiry
starts = {}     # ip -> [timestamps]


class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


def decrypt(blob):
    """{k: b64 RSA-OAEP(aes key), iv: b64, ct: b64 AES-GCM(json)} -> dict, with freshness + replay checks."""
    try:
        aes = KEY.decrypt(base64.b64decode(blob["k"]), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
        raw = AESGCM(aes).decrypt(base64.b64decode(blob["iv"]), base64.b64decode(blob["ct"]), KEY_ID.encode())
        d = json.loads(raw)
    except Exception:
        raise ApiError(400, "could not decrypt (the server restarted? reload the page)")
    now = time.time()
    ts, nonce = d.get("ts", 0) / 1000, str(d.get("nonce", ""))
    if abs(now - ts) > PAYLOAD_MAX_AGE or len(nonce) < 16:
        raise ApiError(400, "stale request, try again")
    with lock:
        for n, exp in list(nonces.items()):
            if exp < now:
                del nonces[n]
        if nonce in nonces:
            raise ApiError(400, "replayed request")
        nonces[nonce] = now + PAYLOAD_MAX_AGE * 2
    return d


def gc():
    now = time.time()
    with lock:
        for sid, s in list(sessions.items()):
            if s["exp"] < now:
                del sessions[sid]


def rate_ok(ip):
    now = time.time()
    with lock:
        lst = [t for t in starts.get(ip, []) if now - t < RATE_WINDOW]
        if len(lst) >= RATE_MAX:
            starts[ip] = lst
            return False
        lst.append(now)
        starts[ip] = lst
        return True


def finish(portal):
    portal.stud_session()
    res = ft.taken_courses(portal.course_records())
    no = portal.student_no or ""
    res["cohort"] = int(no[:4]) if no[:4].isdigit() else None
    first = next((t for t in res["terms"] if t["season"] in ("spring", "fall")), None)
    res["intake"] = first["season"] if first else "spring"
    return res


def api_start(body, ip):
    if not rate_ok(ip):
        raise ApiError(429, "too many login attempts, wait 10 minutes (protects your DGIST account from lockout)")
    d = decrypt(body.get("enc") or {})
    user, pwd = str(d.get("user", "")).strip(), str(d.get("pass", ""))
    via = "sms" if d.get("via") == "sms" else "email"
    if not user or not pwd:
        raise ApiError(400, "login and password are required")
    if user.isdigit():
        raise ApiError(400, "use your portal login ID (e.g. name.surname), not the student number")
    portal = ft.Portal()
    try:
        portal.login(user, pwd)
        since = portal.request_code(via)
        if d.get("gmailUser") and d.get("gmailPass"):  # automatic: read the code from Gmail
            code = ft.code_from_gmail(str(d["gmailUser"]), str(d["gmailPass"]), since, wait=120)
            portal.submit_code(code)
            return {"done": True, "result": finish(portal)}
    except ft.AuthError as e:
        raise ApiError(401, str(e))
    except Exception as e:  # network / IMAP; never echo request data
        raise ApiError(502, f"{type(e).__name__}: {str(e)[:160]}")
    finally:
        del pwd
        d.clear()
    sid = secrets.token_urlsafe(24)
    with lock:
        sessions[sid] = {"portal": portal, "exp": time.time() + SESSION_TTL, "tries": 0, "ip": ip}
    return {"done": False, "sid": sid, "via": via, "expiresIn": SESSION_TTL}


def api_code(body, ip):
    gc()
    sid = str(body.get("sid", ""))
    with lock:
        s = sessions.get(sid)
    if not s or s["ip"] != ip:
        raise ApiError(410, "login session expired, start again")
    d = decrypt(body.get("enc") or {})
    code = "".join(ch for ch in str(d.get("code", "")) if ch.isdigit())
    d.clear()
    if len(code) != 6:
        raise ApiError(400, "the code has 6 digits")
    try:
        s["portal"].submit_code(code)
    except ft.AuthError as e:
        s["tries"] += 1
        if s["tries"] >= MAX_CODE_TRIES:
            with lock:
                sessions.pop(sid, None)
            raise ApiError(401, f"{e} — too many tries, start again")
        raise ApiError(401, str(e))
    except Exception as e:
        with lock:
            sessions.pop(sid, None)
        raise ApiError(502, f"{type(e).__name__}: {str(e)[:160]}")
    try:
        return {"done": True, "result": finish(s["portal"])}
    except Exception as e:
        raise ApiError(502, f"logged in, but could not read the course list: {str(e)[:160]}")
    finally:
        with lock:
            sessions.pop(sid, None)


PUBLIC_PREFIXES = ("/web/", "/engine/engine.js", "/data/data.json")
OPTS = {"behind_proxy": False, "cors": set()}


class Handler(SimpleHTTPRequestHandler):
    server_version = "planner"
    sys_version = ""

    def client_ip(self):
        peer = self.client_address[0]
        if OPTS["behind_proxy"] and peer in ("127.0.0.1", "::1"):
            fwd = self.headers.get("CF-Connecting-IP") or (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
            if fwd:
                return fwd
        return peer

    def _cors_origin(self):
        o = self.headers.get("Origin", "")
        return o if o in OPTS["cors"] else ""

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, fmt, *args):  # path + status only, never bodies
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def end_headers(self):
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
            o = self._cors_origin()
            if o:
                self.send_header("Access-Control-Allow-Origin", o)
                self.send_header("Vary", "Origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def _json(self, status, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _origin_ok(self):
        origin = self.headers.get("Origin", "")
        host = self.headers.get("Host", "")
        return bool(origin) and (urlparse(origin).netloc == host or origin in OPTS["cors"])

    def do_OPTIONS(self):
        if self.path.startswith("/api/") and self._cors_origin():
            self.send_response(204)
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            return self.end_headers()
        self.send_response(403)
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/portal/key":
            return self._json(200, {"kid": KEY_ID, "alg": "RSA-OAEP-256+A256GCM", "pem": PUB_PEM})
        if self.path.startswith("/api/"):
            return self._json(404, {"error": "not found"})
        if self.path in ("/", ""):
            self.send_response(302)
            self.send_header("Location", "/web/")
            return self.end_headers()
        path = urlparse(self.path).path
        if path == "/web":
            self.send_response(301)
            self.send_header("Location", "/web/")
            return self.end_headers()
        if ".." in path or not path.startswith(PUBLIC_PREFIXES) or "/." in path:
            return self._json(404, {"error": "not found"})
        return super().do_GET()

    def do_HEAD(self):
        path = urlparse(self.path).path
        if ".." in path or not path.startswith(PUBLIC_PREFIXES) or "/." in path:
            self.send_response(404)
            return self.end_headers()
        return super().do_HEAD()

    def list_directory(self, path):  # no directory listings
        self.send_error(404)
        return None

    def do_POST(self):
        routes = {"/api/portal/start": api_start, "/api/portal/code": api_code}
        fn = routes.get(self.path)
        if not fn:
            return self._json(404, {"error": "not found"})
        if not self._origin_ok():
            return self._json(403, {"error": "bad origin"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n <= 0 or n > 8192:
                raise ApiError(413, "bad request size")
            body = json.loads(self.rfile.read(n))
            if body.get("kid") != KEY_ID:
                raise ApiError(409, "server key changed, reload the page")
            return self._json(200, fn(body, self.client_ip()))
        except ApiError as e:
            return self._json(e.status, {"error": str(e)})
        except Exception as e:
            return self._json(500, {"error": f"server error: {type(e).__name__}"})


def main():
    ap = argparse.ArgumentParser(description="DGIST planner + portal import backend")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8001)
    ap.add_argument("--behind-proxy", action="store_true", help="trust CF-Connecting-IP / X-Forwarded-For from a local tunnel")
    ap.add_argument("--cors", action="append", default=[], help="extra origin allowed to call /api/portal (repeatable)")
    a = ap.parse_args()
    OPTS["behind_proxy"] = a.behind_proxy
    OPTS["cors"] = set(a.cors)
    if a.host not in ("127.0.0.1", "localhost", "::1"):
        print("WARNING: listening beyond localhost; browsers only allow the encrypted login over https or localhost.", file=sys.stderr)
    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    print(f"planner + portal import on http://{'localhost' if a.host == '127.0.0.1' else a.host}:{a.port}/web/  (key {KEY_ID})", file=sys.stderr)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
