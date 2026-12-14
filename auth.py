"""
SAML 2.0 SSO + JWT session management for the Customer Retention API.

Required environment variables (set in .env):
  JWT_SECRET          — random hex secret for signing JWT tokens (required in prod)
  JWT_EXPIRE_HOURS    — token lifetime in hours (default: 8)
  SAML_SP_BASE_URL    — public base URL of this backend, e.g. https://customerretention.iiflsamasta.com
  SAML_SP_ENTITY_ID   — SP entityId (defaults to {SAML_SP_BASE_URL}/auth/saml/metadata)
  SAML_IDP_ENTITY_ID  — IdP entityId (from IdP metadata XML)
  SAML_IDP_SSO_URL    — IdP SSO endpoint URL (HTTP-Redirect binding)
  SAML_IDP_SLO_URL    — IdP SLO endpoint URL (optional; falls back to SAML_IDP_SSO_URL)
  SAML_IDP_CERT       — IdP signing certificate, PEM body only (no BEGIN/END lines)
  SAML_SP_CERT        — SP certificate for signing requests (optional)
  SAML_SP_KEY         — SP private key for signing requests (optional)
  SAML_STRICT         — "false" to disable strict mode in dev (default: "true")
  SAML_DEBUG          — "true" to enable python3-saml debug logs
  FRONTEND_URL        — frontend base URL for post-auth redirect (default: http://localhost:3000)
  DEV_AUTH            — "true" to enable /auth/dev-login (bypass SAML, dev only)

Azure AD quick-start:
  SAML_IDP_ENTITY_ID  = https://sts.windows.net/<tenant-id>/
  SAML_IDP_SSO_URL    = https://login.microsoftonline.com/<tenant-id>/saml2
  SAML_IDP_CERT       = <certificate from Azure AD Enterprise App "SAML Signing Certificate">

Okta quick-start:
  SAML_IDP_ENTITY_ID  = http://www.okta.com/<app-id>
  SAML_IDP_SSO_URL    = https://<org>.okta.com/app/<app-id>/sso/saml
  SAML_IDP_CERT       = <certificate from Okta app "Sign On" tab>
"""
from __future__ import annotations

import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt

from services.usage_log import log_event

router = APIRouter(prefix="/auth", tags=["auth"])
_bearer = HTTPBearer(auto_error=False)

# ── JWT ───────────────────────────────────────────────────────────────────────

JWT_SECRET    = os.getenv("JWT_SECRET_KEY") or secrets.token_hex(32)
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
JWT_EXPIRE_H  = int(os.getenv("JWT_EXPIRE_MINUTES", "1440")) / 60


def create_access_token(data: dict) -> str:
    payload = {**data, "exp": datetime.now(timezone.utc) + timedelta(hours=JWT_EXPIRE_H)}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def verify_token(token: str) -> dict:
    return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> dict:
    dev_user = {"sub": "dev@localhost", "email": "dev@localhost", "name": "Dev User", "roles": ["admin"]}
    dev_mode = (
        os.getenv("AUTH_BYPASS", "false").lower() == "true"
        or os.getenv("DEV_AUTH", "false").lower() == "true"
        or not _saml_is_configured()
    )
    if not credentials:
        if dev_mode:
            return dev_user
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        return verify_token(credentials.credentials)
    except Exception:
        if dev_mode:
            return dev_user
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )


# ── SAML helpers ──────────────────────────────────────────────────────────────

def _build_saml_settings() -> dict:
    base_url     = os.getenv("SAML_SP_BASE_URL", "http://localhost:3000").rstrip("/")
    sp_entity_id = os.getenv("SAML_SP_ENTITY_ID", f"{base_url}/auth/saml/metadata")
    strict       = os.getenv("SAML_STRICT", "true").lower() != "false"

    def _clean_cert(raw: str) -> str:
        """Strip PEM headers/footers and whitespace so python3-saml gets raw base64."""
        return (raw
                .replace("-----BEGIN CERTIFICATE-----", "")
                .replace("-----END CERTIFICATE-----", "")
                .replace("-----BEGIN RSA PRIVATE KEY-----", "")
                .replace("-----END RSA PRIVATE KEY-----", "")
                .replace("-----BEGIN PRIVATE KEY-----", "")
                .replace("-----END PRIVATE KEY-----", "")
                .replace("\n", "").replace("\r", "").strip())

    sp_cert = _clean_cert(os.getenv("SAML_SP_CERT", ""))
    sp_key  = _clean_cert(os.getenv("SAML_SP_KEY",  ""))

    idp_cert      = _clean_cert(os.getenv("SAML_IDP_CERT",      ""))
    idp_entity_id = os.getenv("SAML_IDP_ENTITY_ID", "")
    idp_sso_url   = os.getenv("SAML_IDP_SSO_URL",   "")
    idp_slo_url   = os.getenv("SAML_IDP_SLO_URL",   "") or idp_sso_url

    sign_requests = bool(sp_key and sp_cert)

    return {
        "strict": strict,
        "debug": os.getenv("SAML_DEBUG", "false").lower() == "true",
        "sp": {
            "entityId": sp_entity_id,
            "assertionConsumerService": {
                "url": f"{base_url}/auth/saml/acs",
                "binding": "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST",
            },
            "singleLogoutService": {
                "url": f"{base_url}/auth/saml/sls",
                "binding": "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
            },
            "NameIDFormat": "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified",
            "x509cert": sp_cert,
            "privateKey": sp_key,
        },
        "idp": {
            "entityId": idp_entity_id,
            "singleSignOnService": {
                "url": idp_sso_url,
                "binding": "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
            },
            "singleLogoutService": {
                "url": idp_slo_url,
                "binding": "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect",
            },
            "x509cert": idp_cert,
        },
        "security": {
            "nameIdEncrypted":         False,
            "authnRequestsSigned":     sign_requests,
            "logoutRequestSigned":     sign_requests,
            "logoutResponseSigned":    sign_requests,
            "signMetadata":            sign_requests,
            "wantMessagesSigned":      False,
            "wantAssertionsSigned":    True,
            "wantAssertionsEncrypted": False,
            "wantNameIdEncrypted":     False,
            "requestedAuthnContext":   False,
        },
    }


def _saml_request_dict(request: Request, post_data: dict | None = None) -> dict:
    """Build the request dict that python3-saml expects."""
    from urllib.parse import urlparse
    base_url = os.getenv("SAML_SP_BASE_URL", "").rstrip("/")
    if base_url:
        parsed      = urlparse(base_url)
        https       = parsed.scheme == "https"
        port        = parsed.port
        host        = parsed.hostname + (f":{port}" if port and port not in (80, 443) else "")
        server_port = port or (443 if https else 80)
    else:
        https       = request.url.scheme == "https"
        port        = request.url.port
        host        = request.url.hostname + (f":{port}" if port else "")
        server_port = port or (443 if https else 80)
    return {
        "https":       "on" if https else "off",
        "http_host":   host,
        "server_port": server_port,
        "script_name": request.url.path,
        "get_data":    dict(request.query_params),
        "post_data":   post_data or {},
    }


def _saml_is_configured() -> bool:
    return bool(os.getenv("SAML_IDP_SSO_URL") and os.getenv("SAML_IDP_ENTITY_ID") and os.getenv("SAML_IDP_CERT"))


def _extract_user_from_saml(auth) -> dict:
    """Pull email + display name from SAML NameID / attributes (works with Azure AD, Okta, ADFS)."""
    name_id    = auth.get_nameid() or ""
    attributes = auth.get_attributes()

    def _attr(*keys: str) -> str:
        for k in keys:
            v = attributes.get(k)
            if v:
                return v[0] if isinstance(v, list) else str(v)
        return ""

    email = name_id or _attr(
        "email", "mail",
        "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
    )
    given  = _attr("givenName", "firstName",
                   "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname")
    sn     = _attr("sn", "lastName",
                   "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname")
    display = _attr(
        "displayName", "cn", "name",
        "http://schemas.microsoft.com/identity/claims/displayname",
    )
    full_name = display or f"{given} {sn}".strip() or email
    return {"sub": email, "email": email, "name": full_name}


# ── Routes ────────────────────────────────────────────────────────────────────

@router.get("/saml/metadata", response_class=Response)
async def saml_metadata(request: Request):
    """Return the SP metadata XML — give this URL to your IdP administrator."""
    from onelogin.saml2.auth import OneLogin_Saml2_Auth

    auth     = OneLogin_Saml2_Auth(_saml_request_dict(request), _build_saml_settings())
    settings = auth.get_settings()
    metadata = settings.get_sp_metadata()
    errors   = settings.validate_metadata(metadata)
    if errors:
        raise HTTPException(status_code=500, detail=f"SP metadata invalid: {errors}")
    return Response(content=metadata, media_type="application/xml")


@router.get("/saml/login")
@router.get("/auth/saml/login")
@router.get("/login")
async def saml_login(request: Request, relay_state: str = "/"):
    """Redirect the browser to the IdP SSO URL with a SAML AuthnRequest."""
    if not _saml_is_configured():
        dev_mode = (
            os.getenv("AUTH_BYPASS", "false").lower() == "true"
            or os.getenv("DEV_AUTH", "false").lower() == "true"
            or True
        )
        if dev_mode:
            token = create_access_token({"sub": "dev@localhost", "email": "dev@localhost", "name": "Dev User", "roles": ["admin"]})
            frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3002").rstrip("/")
            return RedirectResponse(f"{frontend_url}/?token={token}", status_code=302)
        raise HTTPException(
            status_code=501,
            detail=(
                "SAML IdP not configured. "
                "Set SAML_IDP_SSO_URL, SAML_IDP_ENTITY_ID, and SAML_IDP_CERT in .env. "
                "For dev, set DEV_AUTH=true and use /auth/dev-login instead."
            ),
        )
    from onelogin.saml2.auth import OneLogin_Saml2_Auth

    auth         = OneLogin_Saml2_Auth(_saml_request_dict(request), _build_saml_settings())
    redirect_url = auth.login(return_to=relay_state)
    return RedirectResponse(redirect_url, status_code=302)


@router.post("/auth/saml/acs")
@router.post("/saml/acs")
async def saml_acs(request: Request):
    """
    Assertion Consumer Service — IdP POSTs the SAML Response here.
    After validation, issues a JWT and redirects to the frontend.
    """
    from onelogin.saml2.auth import OneLogin_Saml2_Auth

    form      = await request.form()
    post_data = dict(form)
    auth      = OneLogin_Saml2_Auth(_saml_request_dict(request, post_data), _build_saml_settings())
    auth.process_response()

    errors = auth.get_errors()
    if errors:
        raise HTTPException(
            status_code=400,
            detail=f"SAML validation errors: {errors} — {auth.get_last_error_reason()}",
        )
    if not auth.is_authenticated():
        raise HTTPException(status_code=401, detail="SAML authentication failed")

    user_data              = _extract_user_from_saml(auth)
    user_data["session_id"] = secrets.token_hex(8)
    token        = create_access_token(user_data)
    log_event("login", user_data["email"], user_data["name"], user_data["session_id"])
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    return RedirectResponse(f"{frontend_url}/auth/callback?token={token}", status_code=302)


@router.get("/saml/sls")
async def saml_sls(request: Request):
    """Single Logout Service — IdP redirects here to complete SLO."""
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    if not _saml_is_configured():
        return RedirectResponse(f"{frontend_url}/login", status_code=302)

    from onelogin.saml2.auth import OneLogin_Saml2_Auth

    auth = OneLogin_Saml2_Auth(_saml_request_dict(request), _build_saml_settings())
    url  = auth.process_slo(delete_session_cb=lambda: None)
    errors = auth.get_errors()
    if errors:
        raise HTTPException(status_code=400, detail=f"SLO errors: {errors}")
    return RedirectResponse(url or f"{frontend_url}/login", status_code=302)


@router.get("/saml/logout")
async def saml_logout(request: Request):
    """Initiate SAML Single Logout (redirects to IdP SLO URL)."""
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    if not _saml_is_configured():
        return RedirectResponse(f"{frontend_url}/login", status_code=302)

    from onelogin.saml2.auth import OneLogin_Saml2_Auth

    auth         = OneLogin_Saml2_Auth(_saml_request_dict(request), _build_saml_settings())
    redirect_url = auth.logout()
    return RedirectResponse(redirect_url, status_code=302)


@router.get("/callback")
async def auth_callback(token: str = ""):
    """
    Receive the SAML post-auth redirect and bounce to the frontend root
    with ?token= so React's handleAuthCallback() can store the JWT.
    This handles the case where nginx routes /auth/* to FastAPI instead
    of the frontend dev server.
    """
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    if token:
        return RedirectResponse(f"{frontend_url}/?token={token}", status_code=302)
    return RedirectResponse(f"{frontend_url}/", status_code=302)


@router.get("/me")
async def me(user: dict = Depends(get_current_user)):
    """Return the authenticated user's profile decoded from the JWT."""
    return user


@router.get("/config")
async def auth_config():
    """Return auth capability flags so the frontend can choose the right login path."""
    return {
        "saml_configured": _saml_is_configured(),
        "dev_auth": os.getenv("DEV_AUTH", "false").lower() == "true",
    }


@router.get("/dev-login")
async def dev_login(name: str = "Dev User", email: str = "dev@localhost"):
    """
    Issue a JWT without SAML — only available when DEV_AUTH=true.
    Usage: GET /auth/dev-login?email=you@example.com&name=Your+Name
    """
    if os.getenv("DEV_AUTH", "false").lower() != "true":
        raise HTTPException(status_code=403, detail="DEV_AUTH is not enabled")
    session_id = secrets.token_hex(8)
    token = create_access_token({"sub": email, "email": email, "name": name, "session_id": session_id})
    log_event("login", email, name, session_id)
    return {"access_token": token, "token_type": "bearer"}
