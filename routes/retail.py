"""
GET /api/retail-base - live per-branch counts for the Retail dashboard
(services/retail_base.py). JWT-gated like every other /api/* route.

GET /api/export/clients and /api/export/outside-disbursed - the customer lists
behind those counts as CSV (the only place client IDs leave the backend).

Plain `def` (not async): a cold build reads the pre-approved file and queries
the disbursement table, so FastAPI runs it in its threadpool instead of on the
event loop.
"""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse, Response

from core.cache import redis_client
from services.retail_base import (
    POOLS, STATUSES, RetailBaseError, _last, client_list, get_retail_base,
    outside_disbursed, refresh_retail_base,
)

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


def _csv_list(v: str | None) -> list[str]:
    return [x.strip() for x in (v or "").split(",") if x.strip() and x.strip().lower() != "all states"]


def _csv_response(df, name: str) -> Response:
    body = df.to_csv(index=False).encode("utf-8-sig")       # BOM: Excel opens it as UTF-8
    return Response(body, media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="{name}_{date.today():%Y-%m-%d}.csv"',
        "Cache-Control": "no-store",
    })


@router.get("/api/export/clients")
def export_clients(
    preapproved: bool | None = Query(None, description="true = Pre-approved, false = Non-preapproved, omit = both"),
    pool: str | None = Query(None, description="comma list of pa, pi, npa, npi"),
    status: str | None = Query(None, description="comma list of disbursed, logged_in, not_logged_in"),
    state: str | None = None,
    branch_id: str | None = None,
    product: str | None = Query(None, description="UBL or SBL; omit for both"),
):
    if product and product.upper() not in ("UBL", "SBL"):
        raise HTTPException(status_code=400, detail="product must be UBL or SBL")
    pools, statuses = _csv_list(pool), _csv_list(status)
    bad = [p for p in pools if p not in POOLS] + [s for s in statuses if s not in STATUSES]
    if bad:
        raise HTTPException(status_code=400, detail=f"unknown pool/status: {', '.join(bad)}")
    try:
        df = client_list(preapproved, pools, statuses, _csv_list(state), branch_id or "", product)
    except RetailBaseError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    name = {True: "Preapproved", False: "Not_Preapproved", None: "Customers"}[preapproved]
    if product:
        name = f"{product.upper()}_{name}"
    if statuses:
        name += "_" + "_".join(s.title().replace("_", "") for s in statuses)
    return _csv_response(df, name)


@router.get("/api/export/outside-disbursed")
def export_outside_disbursed(
    customer: str | None = Query(None, description="new or lost; omit for both"),
    state: str | None = None,
    branch_id: str | None = None,
):
    if customer not in (None, "new", "lost"):
        raise HTTPException(status_code=400, detail="customer must be new or lost")
    try:
        df = outside_disbursed(_csv_list(state), branch_id or "")
    except RetailBaseError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    if customer:
        df = df[df["Customer"].str.startswith("New" if customer == "new" else "Lost")]
    return _csv_response(df, {"new": "New_Customers", "lost": "Lost_Customers", None: "Disbursed_Outside_Preapproved_File"}[customer])
