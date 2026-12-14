"""Dashboard usage analytics — who's logged in, session stayback time, etc.
See services/usage_log.py for the append-only CSV this reads from/writes to.
"""
from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import JSONResponse

from auth import get_current_user
from core.config import USAGE_ANALYTICS_PASSWORD
from services.usage_log import compute_usage_stats, log_event

router = APIRouter()


@router.post("/api/usage/ping")
async def usage_ping(user: dict = Depends(get_current_user)):
    """Heartbeat fired by the frontend every ~30s while the dashboard tab is
    visible — see retention-dashboard/src/App.js. Extends the caller's
    session's "last seen" time, which is how stayback duration is derived."""
    log_event(
        "ping",
        user.get("email", ""),
        user.get("name", ""),
        user.get("session_id", ""),
    )
    return {"status": "ok"}


@router.get("/api/usage/stats")
async def usage_stats(
    user: dict = Depends(get_current_user),
    x_usage_password: str = Header("", alias="X-Usage-Password"),
):
    """Per-user login/session summary for the Usage Analytics tab. Gated by a
    second, fixed shared password (USAGE_ANALYTICS_PASSWORD in .env) on top
    of the normal dashboard login - see that setting's docstring in
    core/config.py for why."""
    if not USAGE_ANALYTICS_PASSWORD:
        raise HTTPException(status_code=503,
                            detail="USAGE_ANALYTICS_PASSWORD is not set in .env - refusing to serve usage data")
    if not secrets.compare_digest(x_usage_password, USAGE_ANALYTICS_PASSWORD):
        raise HTTPException(status_code=401, detail="Wrong password")
    return JSONResponse(compute_usage_stats())
