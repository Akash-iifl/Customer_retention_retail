"""
GET /api/retail-base - live per-branch counts for the Retail dashboard
(services/retail_base.py). JWT-gated like every other /api/* route.

Plain `def` (not async): a cold build reads the pre-approved file and queries
the disbursement table, so FastAPI runs it in its threadpool instead of on the
event loop.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse

from core.cache import redis_client
from services.retail_base import get_retail_base, refresh_retail_base, _last

router = APIRouter()


@router.get("/health")
def health():
    """Docker HEALTHCHECK / deploy check. Healthy = the process is up and can
    serve the retail base: either it has one in memory, or Redis is reachable
    (a fresh container that has not built yet still needs Redis for the
    Celery-built copy). Reports which, without triggering a build."""
    base = _last["base"]
    try:
        redis_client.ping()
        redis_ok = True
    except Exception:
        redis_ok = False
    body = {
        "status": "ok" if (base or redis_ok) else "unavailable",
        "redis": redis_ok,
        "retail_base_built_at": base["meta"]["built_at"] if base else None,
    }
    return JSONResponse(body, status_code=200 if (base or redis_ok) else 503)


@router.get("/api/retail-base")
def retail_base():
    base = get_retail_base()
    if base is None:
        raise HTTPException(status_code=503, detail="Retail base not available - check retail_preapproved in config.toml and the DB connection")
    # Short browser cache: the dashboard polls, and must see a rebuild quickly.
    return JSONResponse(base, headers={"Cache-Control": "no-store"})


@router.post("/api/retail-base/refresh")
def retail_base_refresh():
    base = refresh_retail_base()
    if base is None:
        raise HTTPException(status_code=409, detail="Refresh already running or failed - see the server log")
    return {"status": "ok", "meta": base["meta"]}
