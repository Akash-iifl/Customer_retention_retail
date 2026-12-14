from __future__ import annotations

import os
import time

from fastapi import Request
from fastapi.responses import Response
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request as StarletteRequest
from jose import JWTError

from auth import verify_token
from core.config import log

AUTH_BYPASS = (
    os.getenv("AUTH_BYPASS", "false").lower() == "true"
    or os.getenv("DEV_AUTH", "false").lower() == "true"
)

# Endpoints that do not require a token (health checks)
PUBLIC_API_PATHS = {"/health"}

# Routes that may take the JWT as a ?token= query param - for downloads started
# by a plain link, which cannot set an Authorization header. None in the retail
# backend; kept so a future download route only has to be listed here.
QUERY_TOKEN_PATHS: set[str] = set()


def is_query_token_allowed(path: str) -> bool:
    return path in QUERY_TOKEN_PATHS


class JWTAuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: StarletteRequest, call_next):
        if AUTH_BYPASS:
            return await call_next(request)
        path = request.url.path
        if not path.startswith("/api/") or path in PUBLIC_API_PATHS:
            return await call_next(request)
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            token = auth_header[7:]
        elif is_query_token_allowed(path):
            token = request.query_params.get("token", "")
        else:
            token = ""
        if not token:
            return Response(
                content='{"detail":"Not authenticated - include Authorization: Bearer <token>"}',
                status_code=401,
                media_type="application/json",
            )
        try:
            verify_token(token)
        except JWTError:
            return Response(
                content='{"detail":"Invalid or expired token"}',
                status_code=401,
                media_type="application/json",
            )
        return await call_next(request)


async def request_logger(request: Request, call_next):
    t_start = time.perf_counter()
    try:
        response = await call_next(request)
        # Dashboard JSON is regenerated during reloads. Caching these responses
        # can leave a browser showing an old zero-valued Decision Tree after the
        # server has already published the corrected cache.
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store, max-age=0"
        elapsed  = round((time.perf_counter() - t_start) * 1000, 1)
        import logging
        level = logging.WARNING if response.status_code >= 400 else logging.INFO
        log.log(level, "%s %s -> %s  (%.1fms)", request.method, request.url.path, response.status_code, elapsed)
        return response
    except Exception as exc:
        elapsed = round((time.perf_counter() - t_start) * 1000, 1)
        log.exception("Unhandled error on %s %s  (%.1fms): %s", request.method, request.url.path, elapsed, exc)
        raise
