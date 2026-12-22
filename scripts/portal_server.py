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
- At most 5 *failed* DGIST logins per client IP per 10 minutes (protects the DGIST account from lockout);
  malformed requests and successful logins are not counted.
  Behind a tunnel/reverse proxy run with --behind-proxy so the real client IP comes from CF-Connecting-IP /
  X-Forwarded-For (only trusted when the TCP peer is localhost).
- Only web/, engine/ and data/*.json are served; everything else (.git, scripts/, bus/ logs) is 404.
- --cors ORIGIN (repeatable) lets a static copy of the page on another origin call /api/portal.

AI assistant: POST /api/assistant {messages:[{role,content}], context:{profile, done, target, plan, tracks}}
-> {reply, actions:[{type:"add"|"remove", code} | {type:"set", field, value}]}. Provider: Gemini when GEMINI_API_KEY
is set (env or ~/.gemini.env; GEMINI_MODEL, or the GEMINI_MODELS fallback chain on overload/404), otherwise Claude (claude-opus-5-5,
ANTHROPIC_API_KEY in env or ~/.anthropic.env). The course catalog is the system prompt, output is constrained to a
JSON schema, and actions are validated against the catalog before they are returned. No key -> 503 and the UI uses
its offline fallback. Limits: 20 requests / 10 min per IP, 20 messages x 2000 chars.
"""
import argparse, base64, hashlib, json, os, re, secrets, sys, threading, time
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
    """True while this IP has fewer than RATE_MAX *failed* DGIST logins in the window."""
    now = time.time()
    with lock:
        lst = [t for t in starts.get(ip, []) if now - t < RATE_WINDOW]
        starts[ip] = lst
        return len(lst) < RATE_MAX


def note_failure(ip):
    with lock:
        starts.setdefault(ip, []).append(time.time())


def start_current(user, pwd):
    """Fetch the running semester's registered courses (sugang) in the background, while the 2FA step runs.
    The password lives only in this thread's arguments and is dropped when the login is done."""
    box = {"current": None, "warning": None}

    def run(u, p):
        try:
            box["current"] = ft.current_registered(u, p, keep=box)
        except Exception as e:  # never fail the import because of sugang; never echo request data
            box["warning"] = f"this semester's registered courses could not be read ({type(e).__name__})"
        finally:
            del p

    t = threading.Thread(target=run, args=(user, pwd), daemon=True)
    box["thread"] = t
    t.start()
    return box


def add_current(res, box, wait=25):
    """Merge the sugang result into the import result: current = running semester, inProgress = its codes."""
    res.setdefault("warnings", [])
    if not box:
        return res
    t = box.get("thread")
    if t:
        t.join(timeout=wait)
    cur = box.get("current")
    if t and t.is_alive():
        res["warnings"].append("this semester's registered courses took too long, skipped")
    elif box.get("warning"):
        res["warnings"].append(box["warning"])
    if cur and cur.get("courses"):
        done = set(res.get("done", []))
        prog = list(res.get("inProgress", []))
        for c in cur["courses"]:
            if c["code"] not in done and c["code"] not in prog:
                prog.append(c["code"])
        res["inProgress"] = prog
        res["current"] = {"year": cur["year"], "season": cur["season"],
                          "courses": [{"code": c["code"], "title": c.get("title", ""), "credits": c.get("credits", 0)} for c in cur["courses"]]}
    return res


# ---- re-import without logging in again ------------------------------------------
# After a successful import the DGIST session cookies (never the password) are encrypted with a fresh
# AES-256-GCM key. Only the ciphertext stays here, in memory, under a random sid for RESUME_TTL; the key
# goes to the browser (sessionStorage) and is never kept server-side. Each resume consumes the entry and
# issues a new key (rotation), at most RESUME_MAX_USES times. No disk writes, no logging.
RESUME_TTL, RESUME_MAX_USES = 25 * 60, 3
resumes = {}    # sid -> {"iv", "ct", "exp", "uses", "ip"}


def _b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64u(s):
    s = str(s or "")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def resume_gc():
    now = time.time()
    with lock:
        for sid, r in list(resumes.items()):
            if r["exp"] < now:
                del resumes[sid]


def resume_put(state, ip, uses=0, exp=None):
    """Encrypt the session state with a new key; store ciphertext only. -> {sid, key, expiresIn} for the browser."""
    key, iv, sid = AESGCM.generate_key(bit_length=256), secrets.token_bytes(12), secrets.token_urlsafe(24)
    raw = json.dumps(state).encode()
    ct = AESGCM(key).encrypt(iv, raw, sid.encode())
    del raw
    exp = exp or time.time() + RESUME_TTL
    with lock:
        resumes[sid] = {"iv": iv, "ct": ct, "exp": exp, "uses": uses, "ip": ip}
    return {"sid": sid, "key": _b64u(key), "expiresIn": int(exp - time.time()), "left": RESUME_MAX_USES - uses}


def resume_state(portal, box):
    st = {"portal": {"cookies": ft.dump_cookies(portal.s), "user": portal.user, "student_no": portal.student_no}}
    if box and box.get("sugang"):
        st["sugang"] = box["sugang"]
    return st


def with_resume(res, portal, box, ip):
    try:
        res["resume"] = resume_put(resume_state(portal, box), ip)
    except Exception:  # resume is a convenience; never fail the import because of it
        res["resume"] = None
    return res


def api_resume(body, ip):
    """POST /api/portal/resume {enc: seal({sid, key})} -> same result as a login, plus a rotated resume token."""
    resume_gc()
    d = decrypt(body.get("enc") or {})
    sid, key = str(d.get("sid", "")), d.get("key", "")
    d.clear()
    with lock:
        r = resumes.pop(sid, None)  # one-time: a resume always consumes the entry
    if not r or r["ip"] != ip or r["exp"] < time.time() or r["uses"] >= RESUME_MAX_USES:
        raise ApiError(410, "the saved portal session expired, log in again")
    try:
        state = json.loads(AESGCM(_unb64u(key)).decrypt(r["iv"], r["ct"], sid.encode()))
    except Exception:
        raise ApiError(410, "the saved portal session expired, log in again")
    portal = ft.Portal()
    ps_ = state.get("portal") or {}
    ft.load_cookies(portal.s, ps_.get("cookies"))
    portal.user, portal.student_no = ps_.get("user", ""), ps_.get("student_no", "")
    sug = state.get("sugang")
    state.clear()
    try:
        portal.stud_session()
        res = ft.taken_courses(portal.course_records())
    except ft.AuthError:
        raise ApiError(410, "the DGIST session ended, log in again")
    except Exception as e:
        raise ApiError(503, f"{type(e).__name__}: could not reach the portal")
    no = portal.student_no or ""
    res["cohort"] = int(no[:4]) if no[:4].isdigit() else None
    first = next((t for t in res["terms"] if t["season"] in ("spring", "fall")), None)
    res["intake"] = first["season"] if first else None  # no regular term yet: unknown, the client keeps the picked intake
    box = {"current": None, "warning": None, "sugang": sug}
    if sug:
        try:
            box["current"] = ft.current_registered_resume(sug)
        except Exception as e:
            box["warning"] = f"this semester's registered courses could not be read ({type(e).__name__})"
    res = add_current(res, box)
    uses = r["uses"] + 1
    res["resume"] = resume_put(resume_state(portal, box), ip, uses=uses, exp=r["exp"]) if uses < RESUME_MAX_USES else None
    return {"done": True, "result": res}


def finish(portal, box=None):
    portal.stud_session()
    res = ft.taken_courses(portal.course_records())
    no = portal.student_no or ""
    res["cohort"] = int(no[:4]) if no[:4].isdigit() else None
    first = next((t for t in res["terms"] if t["season"] in ("spring", "fall")), None)
    res["intake"] = first["season"] if first else None  # no regular term yet: unknown, the client keeps the picked intake
    return add_current(res, box)


def api_start(body, ip):
    if not rate_ok(ip):  # only failed DGIST logins count (that is what locks the account), not typos or successes
        raise ApiError(429, "too many failed logins, wait 10 minutes (protects your DGIST account from lockout)")
    d = decrypt(body.get("enc") or {})
    user, pwd = str(d.get("user", "")).strip(), str(d.get("pass", ""))
    via = "sms" if d.get("via") == "sms" else "email"
    gmail = (str(d["gmailUser"]), str(d["gmailPass"])) if d.get("gmailUser") and d.get("gmailPass") else None
    d.clear()
    if not user or not pwd:
        raise ApiError(400, "login and password are required")
    if user.isdigit():
        raise ApiError(400, "use your portal login ID (e.g. name.surname), not the student number")
    return login_flow(user, pwd, via, ip, gmail)


def login_flow(user, pwd, via, ip, gmail=None):
    """DGIST login -> 2FA code request -> sid (or the full result when the code is read from Gmail)."""
    portal = ft.Portal()
    box = None
    try:
        try:
            portal.login(user, pwd)
        except ft.AuthError:
            note_failure(ip)
            raise
        box = start_current(user, pwd)  # sugang needs the same password; start it before it is dropped
        since = portal.request_code(via)
        if gmail:  # automatic: read the code from Gmail
            code = ft.code_from_gmail(gmail[0], gmail[1], since, wait=120)
            portal.submit_code(code)
            return {"done": True, "result": with_resume(finish(portal, box), portal, box, ip)}
    except ft.AuthError as e:
        raise ApiError(401, str(e))
    except Exception as e:  # network / IMAP; never echo request data
        raise ApiError(503, f"{type(e).__name__}: {str(e)[:160]}")
    finally:
        del pwd
        gmail = None
    sid = secrets.token_urlsafe(24)
    with lock:
        sessions[sid] = {"portal": portal, "exp": time.time() + SESSION_TTL, "tries": 0, "ip": ip, "current": box}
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
        raise ApiError(503, f"{type(e).__name__}: {str(e)[:160]}")
    try:
        return {"done": True, "result": with_resume(finish(s["portal"], s.get("current")), s["portal"], s.get("current"), ip)}
    except Exception as e:
        raise ApiError(503, f"logged in, but could not read the course list: {str(e)[:160]}")
    finally:
        with lock:
            sessions.pop(sid, None)


# ---- "Use saved login (this computer)": host owner only ---------------------------
# Reads DGIST_USER / DGIST_PASS (optional GMAIL_USER / GMAIL_APP_PASS) literally from ~/.dgist.env.
# Reachable only from a browser on this machine, never through the tunnel: see local_owner_ok().
SAVED_ENV = os.path.join(os.path.expanduser("~"), ".dgist.env")
TUNNEL_HEADERS = ("CF-Connecting-IP", "CF-Ray", "CF-Visitor", "CF-IPCountry", "X-Forwarded-For", "X-Forwarded-Host",
                  "X-Forwarded-Proto", "X-Real-IP", "Forwarded", "True-Client-IP")


def read_saved(path=None):
    """KEY=VALUE lines, parsed as plain text (never sourced/evaluated). -> dict with the four known keys only."""
    out = {}
    try:
        with open(path or SAVED_ENV, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                if k.startswith("export "):
                    k = k[7:].strip()
                v = v.strip()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
                    v = v[1:-1]
                if k in ("DGIST_USER", "DGIST_PASS", "GMAIL_USER", "GMAIL_APP_PASS"):
                    out[k] = v
    except OSError:
        return {}
    return out


def saved_available():
    s = read_saved()
    ok = bool(s.get("DGIST_USER") and s.get("DGIST_PASS"))
    s.clear()
    return ok


def local_owner_ok(h, post):
    """All must hold: loopback TCP peer, no proxy/tunnel headers, Host = localhost:<port> / 127.0.0.1:<port>,
    and (POST) Origin = http://<that host>; (GET) any Origin / Sec-Fetch-Site must be same-origin."""
    peer = (h.client_address or ("",))[0]
    if peer not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
        return False
    if any(h.headers.get(x) for x in TUNNEL_HEADERS):
        return False
    port = h.server.server_address[1]
    host = (h.headers.get("Host") or "").strip().lower()
    if host not in (f"localhost:{port}", f"127.0.0.1:{port}"):
        return False
    origin = (h.headers.get("Origin") or "").strip().lower()
    site = (h.headers.get("Sec-Fetch-Site") or "").strip().lower()
    if site and site != "same-origin":
        return False
    if post:
        return origin == f"http://{host}"
    return not origin or origin == f"http://{host}"


def api_start_saved(body, ip):
    if not rate_ok(ip):
        raise ApiError(429, "too many failed logins, wait 10 minutes (protects your DGIST account from lockout)")
    via = "sms" if body.get("via") == "sms" else "email"
    s = read_saved()
    user, pwd = s.get("DGIST_USER", "").strip(), s.get("DGIST_PASS", "")
    gmail = (s["GMAIL_USER"], s["GMAIL_APP_PASS"]) if s.get("GMAIL_USER") and s.get("GMAIL_APP_PASS") and body.get("gmail") is not False else None
    s.clear()
    if not user or not pwd:
        raise ApiError(404, "not found")
    try:
        return login_flow(user, pwd, via, ip, gmail)
    finally:
        del pwd
        gmail = None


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
        if not self.path.startswith("/api/"):
            # app files change with every merge: always revalidate (cheap 304 via Last-Modified), never serve stale JS
            self.send_header("Cache-Control", "no-cache")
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
        if self.path in ("/ping", "/health"):
            return self._json(200, {"status": "ok", "ts": int(time.time())})
        if self.path == "/api/portal/key":
            return self._json(200, {"kid": KEY_ID, "alg": "RSA-OAEP-256+A256GCM", "pem": PUB_PEM})
        if self.path == "/api/portal/saved":
            if local_owner_ok(self, post=False) and saved_available():
                return self._json(200, {"available": True})
            return self._json(404, {"error": "not found"})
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
        if path in ("/ping", "/health", "/"):
            self.send_response(200)
            return self.end_headers()
        if ".." in path or not path.startswith(PUBLIC_PREFIXES) or "/." in path:
            self.send_response(404)
            return self.end_headers()
        return super().do_HEAD()

    def list_directory(self, path):  # no directory listings
        self.send_error(404)
        return None

    def do_POST(self):
        if self.path == "/api/portal/start-saved" and not local_owner_ok(self, post=True):
            return self._json(404, {"error": "not found"})
        routes = {"/api/portal/start": api_start, "/api/portal/code": api_code, "/api/portal/resume": api_resume,
                  "/api/portal/start-saved": api_start_saved, "/api/assistant": api_assistant}
        fn = routes.get(self.path)
        if not fn:
            return self._json(404, {"error": "not found"})
        if not self._origin_ok():
            return self._json(403, {"error": "bad origin"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n <= 0 or n > (65536 if self.path == "/api/assistant" else 8192):
                raise ApiError(413, "bad request size")
            body = json.loads(self.rfile.read(n))
            if self.path != "/api/assistant" and body.get("kid") != KEY_ID:
                raise ApiError(409, "server key changed, reload the page")
            return self._json(200, fn(body, self.client_ip()))
        except ApiError as e:
            return self._json(e.status, {"error": str(e)})
        except Exception as e:
            return self._json(500, {"error": f"server error: {type(e).__name__}"})


# ---------------------------------------------------------------- AI assistant
ASSIST_MODEL = "claude-opus-5-5"
ASSIST_RATE = (20, 600)
assist_hits = {}
_assist = {"client": None, "system": None, "codes": None, "tracks": None}
_assist_tls = threading.local()  # .model = the model being asked, for the error log line
# identical questions (same catalog + student context + conversation) within 5 min reuse the answer: saves quota.
# In memory only, keyed by a SHA-256 of the request; never written to disk or logged.
ASSIST_CACHE_TTL = 300
ASSIST_CACHE_MAX = 200
_assist_cache = {}


def _env_key(name, file):
    key = os.environ.get(name, "")
    f = os.path.expanduser(file)
    if not key and os.path.exists(f):
        for line in open(f, encoding="utf-8"):
            k, _, v = line.strip().partition("=")
            if k == name:
                key = v.strip()
    return key


GEMINI_SCHEMA = {  # Gemini responseSchema (OpenAPI subset) mirroring ASSIST_SCHEMA
    "type": "OBJECT",
    "properties": {
        "reply": {"type": "STRING"},
        "actions": {"type": "ARRAY", "items": {
            "type": "OBJECT",
            "properties": {
                "type": {"type": "STRING", "enum": ["add", "remove", "set"]},
                "code": {"type": "STRING"},
                "field": {"type": "STRING", "enum": ["none", "track2", "track2Mode", "maxCredits", "seasonal"]},  # Gemini: no empty enum values
                "value": {"type": "STRING"},
            },
            "required": ["type", "code", "field", "value"],
        }},
    },
    "required": ["reply", "actions"],
}


# newest first. Quotas are per model, so a 429 on one model falls through to the next like 404/500/503 do;
# the lite models at the end have the largest free-tier quotas.
GEMINI_MODELS = ["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3.6-flash", "gemini-3-flash-preview",
                 "gemini-3.5-flash", "gemini-3.8-flash", "gemini-3.7-flash"]  # lite first: 2-3 s and rarely overloaded (measured)
GEMINI_FALLTHROUGH = (404, 429, 500, 503)
GEMINI_TIMEOUT = 12      # seconds per model (healthy models answer in 2-8 s)
GEMINI_DEADLINE = 40     # seconds for the whole chain (the browser waits for us)


def _alog(event, **fields):
    """One-line assistant log: event + model / status / exception type only. Never message bodies or keys."""
    sys.stderr.write("assistant %s %s\n" % (event, " ".join(f"{k}={v}" for k, v in fields.items())))


def _ask_gemini(key, system, msgs):
    import httpx
    models = [os.environ["GEMINI_MODEL"]] if os.environ.get("GEMINI_MODEL") else GEMINI_MODELS
    good = _assist.get("last_good_model")
    if good in models:  # try the model that answered last time first (skips overloaded / quota-exhausted ones)
        models = [good] + [m for m in models if m != good]
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]} for m in msgs],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": GEMINI_SCHEMA, "maxOutputTokens": 2000},
    }
    start, seen, r, model = time.time(), [], None, None
    for model in models:
        if time.time() - start > GEMINI_DEADLINE:
            break
        _assist_tls.model = model
        try:
            r = httpx.post(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                           headers={"x-goog-api-key": key, "Content-Type": "application/json"}, json=body, timeout=GEMINI_TIMEOUT)
        except httpx.HTTPError as e:
            _alog("fallthrough", model=model, error=type(e).__name__)
            seen.append("net")
            r = None
            continue
        if r.status_code in GEMINI_FALLTHROUGH:
            _alog("fallthrough", model=model, status=r.status_code)
            seen.append(r.status_code)
            r = None
            continue
        break
    if r is None:  # every model was out (or the deadline hit)
        if 429 in seen:
            raise ApiError(429, "the AI service is busy, try again in a minute")
        raise ApiError(503, "could not reach the AI service")
    if r.status_code in (401, 403):
        _alog("error", model=model, status=r.status_code)
        raise ApiError(503, "assistant is not configured (bad API key)")
    if r.status_code >= 400:
        _alog("error", model=model, status=r.status_code)
        raise ApiError(503, f"AI service error {r.status_code}")
    _assist["last_good_model"] = model
    try:
        d = r.json()
        cand = ((d.get("candidates") if isinstance(d, dict) else None) or [{}])[0]
    except (ValueError, TypeError, IndexError, AttributeError) as e:
        _alog("bad-response", model=model, error=type(e).__name__)
        raise ApiError(503, "AI service sent a malformed answer")
    content = cand.get("content") if isinstance(cand, dict) else None
    if not isinstance(content, dict) or cand.get("finishReason") in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"):
        return None
    parts = content.get("parts") if isinstance(content.get("parts"), list) else []
    return "".join(str(p.get("text", "")) for p in parts if isinstance(p, dict))


def _anthropic_client():
    if _assist["client"] is None:
        import anthropic  # lazy: the portal import works without the SDK
        key = _env_key("ANTHROPIC_API_KEY", "~/.anthropic.env")
        if not key:
            raise ApiError(503, "assistant is not configured")
        _assist["client"] = anthropic.Anthropic(api_key=key)
    return _assist["client"]


def _assist_catalog():
    """Frozen, deterministic catalog text (cached by the API as the system prompt prefix)."""
    if _assist["system"] is None:
        data = json.load(open(os.path.join(ROOT, "data", "data.json"), encoding="utf-8"))
        latest, seasons = {}, {}
        for sem in data["semesters"]:
            for r in sem["rows"]:
                if r.get("dept") == "Department of Semiconductor Engineering":
                    continue
                latest[r["code"]] = r
                seasons.setdefault(r["code"], set()).add(sem["season"])
        for c in data["curriculumOnly"]:
            latest.setdefault(c["code"], c)
        eqv = {}
        for g in data["equiv"]:
            for c in g:
                eqv.setdefault(c, set()).update(x for x in g if x != c)
        _assist["equiv"] = eqv
        lines = []
        for code in sorted(latest):
            r = latest[code]
            tr = ", ".join(t["name"] + ("*" if t.get("primary") else "") for t in r.get("tracks") or [])
            pre = " AND ".join("(" + " or ".join(g) + ")" for g in (r.get("prereq") or data["pdfPrereq"].get(code) or []))
            lines.append(f"{code} | {r.get('title','')} | {r.get('credits',0):g} cr | {r.get('category','')}/{r.get('area','')}"
                         f" | tracks: {tr or '-'} | prereq: {pre or '-'} | seasons: {','.join(sorted(seasons.get(code, []))) or 'curriculum only'}"
                         f" | guide: {data['guideSem'].get(code, '-')}"
                         + (f" | same course as: {', '.join(sorted(eqv[code]))}" if eqv.get(code) else ""))
        tracks = {name: t["short"] for name, t in data["tracks"].items()}
        track_rules = "\n".join(f"- {name} ({t['short']}): required {', '.join(t['major'].get('all', []))}"
                                 + (f"; one of {', '.join(t['major']['oneOf'])}" if t['major'].get('oneOf') else "")
                                 + (f"; basic: {', '.join(b['label'] for b in t.get('basic', []))}" if t.get('basic') else "")
                                 for name, t in sorted(data["tracks"].items()))
        _assist["codes"] = set(latest)
        _assist["tracks"] = set(tracks)
        _assist["system"] = (
            "You are the course-planning assistant of the DGIST Course Planner, talking to a DGIST undergraduate.\n"
            "Graduation: 130 credits = 58 basic + 72 advanced; a track (major) needs 27 track credits and its required courses; "
            "a 2nd major 27, a minor 18 (at most 6 shared credits); UGRP 6 cr, internship 1 cr, non-track/convergence 6 cr. "
            "For 2025+ entrants AI Basics (BE201 = CSE204) counts as CSE track credit. Korean students start in spring, "
            "international students in fall; guide 'Y-S' = S-th semester of year Y of study.\n"
            "Answer briefly and concretely, in the language given in <reply_language>. Use only course codes from the catalog. "
            "Respect 'seasons offered': do not recommend a course for a term whose season it is not offered in. "
            "Courses in completed or completed_equivalents are done: never recommend them or a course marked 'same course as' one of them. "
            "Never suggest a course whose prerequisites the student has not completed or planned earlier. "
            "When the student asks you to change their plan or profile, return actions: add/remove a course code for the "
            "next-term plan, or set a profile field (track2 = full track name or empty, track2Mode = none|major|minor, "
            "maxCredits = 12..21, seasonal = true|false). Return no actions when you are only answering a question. "
            "For a set action, put the value as a string. For add/remove set field to \"none\" and leave value empty; for set leave code empty.\n\n"
            f"TRACKS:\n{track_rules}\n\nCATALOG (code | title | credits | category/area | tracks (* = primary) | prereq | seasons offered | guide):\n"
            + "\n".join(lines)
        )
    return _assist["system"]


ASSIST_SCHEMA = {
    "type": "object",
    "properties": {
        "reply": {"type": "string"},
        "actions": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "type": {"type": "string", "enum": ["add", "remove", "set"]},
                "code": {"type": "string"},
                "field": {"type": "string", "enum": ["", "none", "track2", "track2Mode", "maxCredits", "seasonal"]},
                "value": {"type": "string"},
            },
            "required": ["type", "code", "field", "value"],
            "additionalProperties": False,
        }},
    },
    "required": ["reply", "actions"],
    "additionalProperties": False,
}


def _clean_actions(raw):
    out = []
    for a in raw if isinstance(raw, list) else []:
        if not isinstance(a, dict):  # the model sometimes returns plain strings here
            continue
        t = a.get("type")
        if t in ("add", "remove"):
            code = str(a.get("code", "")).strip()
            if code in _assist["codes"]:
                out.append({"type": t, "code": code})
        elif t == "set":
            f, v = a.get("field"), str(a.get("value", "")).strip()
            if f == "track2" and (v == "" or v in _assist["tracks"]):
                out.append({"type": "set", "field": f, "value": v})
            elif f == "track2Mode" and v in ("none", "major", "minor"):
                out.append({"type": "set", "field": f, "value": v})
            elif f == "maxCredits" and v.isdigit() and 12 <= int(v) <= 21:
                out.append({"type": "set", "field": f, "value": int(v)})
            elif f == "seasonal" and v.lower() in ("true", "false"):
                out.append({"type": "set", "field": f, "value": v.lower() == "true"})
    return out[:20]


def _parse_answer(text):
    """Model text -> {reply, actions}. Tolerates non-JSON, JSON that is not an object, and bad action items."""
    try:
        out = json.loads(text)
    except ValueError:
        return {"reply": text[:2000] or "Sorry, something went wrong.", "actions": []}
    if not isinstance(out, dict):
        return {"reply": (text if isinstance(out, list) else str(out))[:2000] or "Sorry, something went wrong.", "actions": []}
    return {"reply": str(out.get("reply", ""))[:4000], "actions": _clean_actions(out.get("actions"))}


def _strs(x, n, size=40):
    return [str(c)[:size] for c in x][:n] if isinstance(x, list) else []


def api_assistant(body, ip):
    _assist_tls.model = None
    try:
        return _assistant(body, ip)
    except ApiError as e:
        if e.status >= 500 or e.status == 429:
            _alog("reply", status=e.status, model=_assist_tls.model or "-")
        raise
    except Exception as e:  # log what broke (type + model only), answer like any other AI failure
        _alog("crash", error=type(e).__name__, model=_assist_tls.model or "-")
        raise ApiError(503, f"AI service error ({type(e).__name__})")


def _assistant(body, ip):
    if not isinstance(body, dict):
        raise ApiError(400, "bad request")
    now = time.time()
    with lock:
        hits = [t for t in assist_hits.get(ip, []) if now - t < ASSIST_RATE[1]]
        if len(hits) >= ASSIST_RATE[0]:
            assist_hits[ip] = hits
            raise ApiError(429, "too many assistant requests, try again in a few minutes")
        hits.append(now)
        assist_hits[ip] = hits
    raw = body.get("messages") if isinstance(body.get("messages"), list) else []
    msgs = [m for m in raw if isinstance(m, dict) and m.get("role") in ("user", "assistant")][-20:]
    msgs = [{"role": m["role"], "content": str(m.get("content", ""))[:2000]} for m in msgs if str(m.get("content", "")).strip()]
    while msgs and msgs[0]["role"] != "user":
        msgs.pop(0)
    if not msgs or msgs[-1]["role"] != "user":
        raise ApiError(400, "the last message must be from the user")
    _assist_catalog()
    ctx = body.get("context") if isinstance(body.get("context"), dict) else {}
    prof = ctx.get("profile") if isinstance(ctx.get("profile"), dict) else {}
    context_text = json.dumps({
        "profile": {k: prof.get(k) if isinstance(prof.get(k), (str, int, float, bool, type(None))) else None
                    for k in ("cohort", "semestersDone", "track", "track2", "track2Mode", "maxCredits", "intake", "seasonal")},
        "completed": _strs(ctx.get("done"), 200),
        # equivalent / renamed codes of completed courses (e.g. BE201 = CSE204): never recommend these again
        "completed_equivalents": sorted({e for c in _strs(ctx.get("done"), 200) for e in (_assist.get("equiv") or {}).get(c, ())}
                                        - set(_strs(ctx.get("done"), 200)))[:100],
        "target_term": str(ctx.get("target", ""))[:40],
        "current_plan": _strs(ctx.get("plan"), 30),
    }, ensure_ascii=False, sort_keys=True)
    # reply language = the script of the question (lite models drift otherwise)
    q = msgs[-1]["content"]
    lang = "Korean" if re.search(r"[가-힣]", q) else "Russian" if re.search(r"[а-яА-ЯёЁ]", q) else "English"
    # volatile student context goes into the last user turn, after the cached catalog prefix
    msgs[-1] = {"role": "user", "content": f"<student_context>{context_text}</student_context>\n<reply_language>{lang}</reply_language>\n\n{q}"}
    system = _assist_catalog()  # also fills _assist["equiv"] used below on the next request
    ckey = hashlib.sha256(json.dumps([system, msgs], ensure_ascii=False).encode()).hexdigest()
    with lock:
        for k in [k for k, (t, _) in _assist_cache.items() if now - t > ASSIST_CACHE_TTL]:
            del _assist_cache[k]
        hit = _assist_cache.get(ckey)
    if hit:
        return hit[1]
    out = _ask_model(system, msgs)
    with lock:
        if len(_assist_cache) >= ASSIST_CACHE_MAX:
            del _assist_cache[min(_assist_cache, key=lambda k: _assist_cache[k][0])]
        _assist_cache[ckey] = (time.time(), out)
    return out


def _ask_model(system, msgs):
    gkey = _env_key("GEMINI_API_KEY", "~/.gemini.env")
    if gkey:
        text = _ask_gemini(gkey, system, msgs)
        if text is None:
            return {"reply": "Sorry, I can't help with that. Ask me about courses, requirements or your plan.", "actions": []}
        return _parse_answer(text)
    import anthropic
    client = _anthropic_client()
    try:
        resp = client.beta.messages.create(
            model=ASSIST_MODEL,
            max_tokens=4000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            system=[{"type": "text", "text": _assist_catalog(), "cache_control": {"type": "ephemeral", "ttl": "1h"}}],
            messages=msgs,
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": ASSIST_SCHEMA}},
        )
    except anthropic.RateLimitError:
        raise ApiError(429, "the AI service is busy, try again in a minute")
    except anthropic.AuthenticationError:
        raise ApiError(503, "assistant is not configured (bad API key)")
    except anthropic.APIStatusError as e:
        raise ApiError(503, f"AI service error {e.status_code}")
    except anthropic.APIConnectionError:
        raise ApiError(503, "could not reach the AI service")
    if resp.stop_reason == "refusal":
        return {"reply": "Sorry, I can't help with that. Ask me about courses, requirements or your plan.", "actions": []}
    text = next((b.text for b in resp.content if b.type == "text"), "")
    try:
        out = json.loads(text)
    except ValueError:
        return {"reply": text[:2000] or "Sorry, something went wrong.", "actions": []}
    return {"reply": str(out.get("reply", ""))[:4000], "actions": _clean_actions(out.get("actions"))}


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
