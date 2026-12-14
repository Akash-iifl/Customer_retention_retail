"""Admin mode: password login, then upload / validate / publish the data files.

The dashboard login (JWTAuthMiddleware) still applies to these /api/ routes; the
admin token below is a second gate on top of it, obtained with ADMIN_PASSWORD
from .env and sent back as the X-Admin-Token header.
"""
from __future__ import annotations

import hashlib
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from jose import JWTError, jwt
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from auth import JWT_SECRET
from core.config import ADMIN_PASSWORD, log
from services import data_upload
from services.data_upload import UploadError

router = APIRouter(prefix="/api/admin", tags=["admin"])

ADMIN_SESSION_MINUTES = 60
_MAX_FAILURES = 5
_FAILURE_WINDOW_SEC = 300

_failures: dict[str, list[float]] = {}
_failures_lock = threading.Lock()


def _signing_key() -> str:
    # Tied to the password, so changing it ends every admin session.
    return hashlib.sha256(f"{JWT_SECRET}|admin|{ADMIN_PASSWORD}".encode()).hexdigest()


def require_admin(x_admin_token: str = Header("", alias="X-Admin-Token")) -> None:
    if not ADMIN_PASSWORD:
        raise HTTPException(status_code=503, detail="ADMIN_PASSWORD is not set in .env")
    try:
        claims = jwt.decode(x_admin_token, _signing_key(), algorithms=["HS256"])
    except JWTError:
        claims = {}
    if claims.get("scope") != "admin":
        raise HTTPException(status_code=401, detail="Admin session expired - sign in again")


class LoginBody(BaseModel):
    password: str


@router.post("/login")
def admin_login(body: LoginBody, request: Request):
    if not ADMIN_PASSWORD:
        raise HTTPException(status_code=503, detail="ADMIN_PASSWORD is not set in .env")
    client = request.headers.get("x-real-ip") or (request.client.host if request.client else "?")
    now = time.time()
    with _failures_lock:
        recent = [t for t in _failures.get(client, []) if now - t < _FAILURE_WINDOW_SEC]
        _failures[client] = recent
        if len(recent) >= _MAX_FAILURES:
            raise HTTPException(status_code=429,
                                detail="Too many wrong passwords. Try again in a few minutes.")
        if not secrets.compare_digest(body.password.encode(), ADMIN_PASSWORD.encode()):
            recent.append(now)
            log.warning("[admin] wrong password from %s", client)
            raise HTTPException(status_code=401, detail="Wrong password")
        _failures.pop(client, None)
    expires = datetime.now(timezone.utc) + timedelta(minutes=ADMIN_SESSION_MINUTES)
    token = jwt.encode({"scope": "admin", "exp": expires}, _signing_key(), algorithm="HS256")
    log.info("[admin] signed in from %s", client)
    return {"token": token, "expires_in": ADMIN_SESSION_MINUTES * 60}


def _fail(exc: UploadError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail=str(exc))


@router.get("/files", dependencies=[Depends(require_admin)])
def list_files():
    return {"files": data_upload.list_slots(), "refresh": data_upload.refresh_status()}


@router.put("/files/{slot_id}", dependencies=[Depends(require_admin)])
async def upload_file(slot_id: str, filename: str, request: Request):
    """The request body is the file itself, streamed to disk so that large files
    never have to fit in memory. 422 means it failed validation."""
    try:
        slot = data_upload.get_slot(slot_id)
        part = data_upload.new_part_file(slot, filename)
    except UploadError as exc:
        raise _fail(exc) from exc

    received = 0
    try:
        with open(part, "wb") as out:
            async for chunk in request.stream():
                received += len(chunk)
                if received > data_upload.MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="File is too large")
                await run_in_threadpool(out.write, chunk)
        declared = request.headers.get("content-length")
        if received == 0 or (declared and int(declared) != received):
            raise HTTPException(status_code=400, detail="The upload was empty or incomplete")
        result = await run_in_threadpool(data_upload.accept, slot, part, filename)
    except OSError as exc:
        log.error("[admin] saving upload for %s failed: %s", slot_id, exc)
        raise HTTPException(status_code=500, detail=f"Could not save the file: {exc}") from exc
    finally:
        part.unlink(missing_ok=True)
    return JSONResponse(result, status_code=200 if result["accepted"] else 422)


@router.delete("/files/{slot_id}/pending", dependencies=[Depends(require_admin)])
def discard_file(slot_id: str):
    try:
        data_upload.discard(data_upload.get_slot(slot_id))
    except UploadError as exc:
        raise _fail(exc) from exc
    return {"status": "discarded"}


class PublishBody(BaseModel):
    keep_previous_preapproved: bool = False


@router.post("/publish", dependencies=[Depends(require_admin)])
def publish(body: PublishBody):
    try:
        return data_upload.publish(body.keep_previous_preapproved)
    except UploadError as exc:
        raise _fail(exc) from exc
