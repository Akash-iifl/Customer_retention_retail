"""
Customer Retention API (Retail)
-------------------------------
Entry point. Only app wiring here: create app, add middleware, include routers.
The React dashboard is built and served separately (retention-dashboard/Dockerfile,
nginx), which reverse-proxies /api, /auth and /health to this backend.
All business logic lives in core/, services/, and routes/.

What this backend serves: the Retail base (services/retail_base.py - the
pre-approved file joined with Daily_Disbursement), login (auth.py), the admin
Data Upload flow for the retail files (routes/admin.py) and usage analytics
(routes/usage.py).
"""
from __future__ import annotations

import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from auth import router as auth_router
from middleware import JWTAuthMiddleware, request_logger
from routes.retail import router as retail_router
from routes.usage import router as usage_router
from routes.admin import router as admin_router
from services.retail_base import refresh_retail_base


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Warm the retail base in the background so the first dashboard request
    # finds it built. Periodic refreshes run in Celery Beat (core/celery_app.py,
    # tasks/scheduled_tasks.py); requests also rebuild it once it goes stale.
    threading.Thread(target=refresh_retail_base, name="retail-base-warmup", daemon=True).start()
    yield


app = FastAPI(title="Customer Retention API", lifespan=lifespan, redoc_url=None, docs_url=None, openapi_url=None)

# --- Middleware ---------------------------------------------------------------
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "https://customerretention.iiflsamasta.com"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(JWTAuthMiddleware)
app.middleware("http")(request_logger)

# --- Routers -----------------------------------------------------------------
# All must stay above the serve_react catch-all below.
app.include_router(auth_router)
app.include_router(retail_router)
app.include_router(usage_router)
app.include_router(admin_router)

# --- Frontend ----------------------------------------------------------------
_BUILD_DIR = os.path.join(os.path.dirname(__file__), "retention-dashboard", "build")
if os.path.isdir(os.path.join(_BUILD_DIR, "static")):
    app.mount("/static", StaticFiles(directory=os.path.join(_BUILD_DIR, "static")), name="static")


@app.get("/{full_path:path}")
async def serve_react(full_path: str):
    # An unknown API path is a 404, not the dashboard's HTML shell (a client
    # calling a route that no longer exists should get an error it can read).
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail=f"No API route /{full_path}")
    file_path = os.path.join(_BUILD_DIR, full_path)
    if full_path and os.path.isfile(file_path):
        return FileResponse(file_path)
    # The HTML shell must always point at the newest hashed JS bundle. Keeping
    # it cacheable can leave a browser running an old dashboard after a deploy.
    return FileResponse(
        os.path.join(_BUILD_DIR, "index.html"),
        headers={"Cache-Control": "no-store, max-age=0"},
    )

if __name__ == "__main__":
    import uvicorn
    _base = os.path.dirname(os.path.abspath(__file__))
    _port = int(os.getenv("PORT") or os.getenv("SERVER_PORT") or "3035")
    # Cert/key paths: prefer explicit env vars (set these in .env on prod), else
    # fall back to the certs/ folder next to main.py.
    _cert = os.getenv("SSL_CERT_FILE") or os.path.join(_base, "certs", "cert.pem")
    _key = os.getenv("SSL_KEY_FILE") or os.path.join(_base, "certs", "key.pem")
    # Serve HTTPS directly only when SERVE_HTTPS=true (prod, no dev server in front).
    # In local dev the CRA dev server terminates TLS and proxies to plain HTTP here.
    _ssl = {}
    if os.getenv("SERVE_HTTPS", "true").lower() == "true":
        if os.path.isfile(_cert) and os.path.isfile(_key):
            _ssl = {"ssl_certfile": _cert, "ssl_keyfile": _key}
        else:
            raise SystemExit(
                f"SERVE_HTTPS=true but cert/key not found:\n  cert: {_cert}\n  key:  {_key}\n"
                "Set SSL_CERT_FILE and SSL_KEY_FILE in .env to the correct paths."
            )
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=_port,
        reload=False,
        # Uvicorn's own access log prints the raw request line including the
        # query string, which leaks the JWT on every SAML redirect and every
        # ?token= download (QUERY_TOKEN_PATHS). request_logger (middleware.py)
        # already logs method/path/status without the token, so disable this.
        access_log=False,
        **_ssl,
    )
