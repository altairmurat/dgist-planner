"""FastAPI server for Render deployment (with /ping and /health for cron-job keep-alive).

Run locally:
  uvicorn server:app --host 0.0.0.0 --port 8001
On Render:
  Start command: uvicorn server:app --host 0.0.0.0 --port $PORT
  Cron keep-alive: GET or HEAD https://<your-app>.onrender.com/ping
"""
import json
import os
import sys
import time
from urllib.parse import urlparse

from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import portal_server as ps  # noqa: E402

app = FastAPI(title="DGIST Course Planner", docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def security_and_cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/api/") or path in ("/ping", "/health"):
        response.headers.setdefault("Cache-Control", "no-store")
    else:
        response.headers.setdefault("Cache-Control", "no-cache")
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    return response


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("cf-connecting-ip") or (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if fwd:
        return fwd
    return request.client.host if request.client else "unknown"


def _origin_ok(request: Request) -> bool:
    origin = request.headers.get("origin", "")
    host = request.headers.get("host", "")
    return bool(origin) and urlparse(origin).netloc == host


# ---- Render health check & cron-job keep-alive ping ----
@app.api_route("/ping", methods=["GET", "HEAD"])
async def ping(request: Request):
    if request.method == "HEAD":
        return Response(status_code=200)
    return {"status": "ok", "ts": int(time.time())}


@app.api_route("/health", methods=["GET", "HEAD"])
async def health(request: Request):
    if request.method == "HEAD":
        return Response(status_code=200)
    return {"status": "ok"}


@app.api_route("/", methods=["GET", "HEAD"])
async def root(request: Request):
    if request.method == "HEAD":
        return Response(status_code=200)
    return RedirectResponse(url="/web/", status_code=302)


@app.get("/web")
async def web_redirect():
    return RedirectResponse(url="/web/", status_code=301)


# ---- Portal & AI assistant APIs (reusing scripts/portal_server.py) ----
@app.get("/api/portal/key")
async def portal_key():
    return {"kid": ps.KEY_ID, "alg": "RSA-OAEP-256+A256GCM", "pem": ps.PUB_PEM}


@app.get("/api/portal/saved")
async def portal_saved():
    return JSONResponse(status_code=404, content={"error": "not found"})


async def _handle_api_post(request: Request, fn, max_bytes: int, check_kid: bool = True):
    if not _origin_ok(request):
        return JSONResponse(status_code=403, content={"error": "bad origin"})
    raw = await request.body()
    if len(raw) == 0 or len(raw) > max_bytes:
        return JSONResponse(status_code=413, content={"error": "bad request size"})
    try:
        body = json.loads(raw)
        if check_kid and body.get("kid") != ps.KEY_ID:
            return JSONResponse(status_code=409, content={"error": "server key changed, reload the page"})
        return JSONResponse(status_code=200, content=fn(body, _client_ip(request)))
    except ps.ApiError as e:
        return JSONResponse(status_code=e.status, content={"error": str(e)})
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": f"server error: {type(e).__name__}"})


@app.post("/api/portal/start")
async def portal_start(request: Request):
    return await _handle_api_post(request, ps.api_start, 8192, check_kid=True)


@app.post("/api/portal/code")
async def portal_code(request: Request):
    return await _handle_api_post(request, ps.api_code, 8192, check_kid=True)


@app.post("/api/portal/resume")
async def portal_resume(request: Request):
    return await _handle_api_post(request, ps.api_resume, 8192, check_kid=True)


@app.post("/api/assistant")
async def assistant(request: Request):
    return await _handle_api_post(request, ps.api_assistant, 65536, check_kid=False)


# ---- Static assets (same allowlist as scripts/portal_server.py) ----
@app.get("/engine/engine.js")
async def engine_js():
    return FileResponse(os.path.join(ROOT, "engine", "engine.js"), media_type="application/javascript")


@app.get("/data/data.json")
async def data_json():
    return FileResponse(os.path.join(ROOT, "data", "data.json"), media_type="application/json")


app.mount("/web", StaticFiles(directory=os.path.join(ROOT, "web"), html=True), name="web")
