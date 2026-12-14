"""Dashboard usage analytics — who logged in, when, and for how long.

Append-only CSV (logs/usage_events.csv), same rotating-log directory
core/config.py already sets up for logs/app.log. No SQL table, no Redis
dependency for the source of truth: one row per login/ping event, never
rewritten, so concurrent writers only ever need a short lock around the
append rather than any read-modify-write.

Session lifecycle:
  - A session_id is minted once, server-side, when a JWT is issued
    (auth.py's saml_acs()/dev_login()) and embedded in the token payload.
  - Every /api/usage/ping call (fired by the frontend every ~30s while the
    tab is visible) appends a "ping" row for that session_id.
  - "Stayback time" for a session = last ping timestamp - login timestamp.
    A session with no pings at all (tab closed within the first ~30s)
    has duration 0, which is the honest answer.
"""
from __future__ import annotations

import csv
import threading
from datetime import datetime, timezone

import polars as pl

from core.config import LOG_DIR, log

USAGE_LOG_PATH = LOG_DIR / "usage_events.csv"
_FIELDS = ["timestamp", "event", "email", "name", "session_id"]
_lock = threading.Lock()

# A session counts as "currently online" if its last ping/login landed within
# this many seconds — a bit over 2x the frontend's ping interval, so one
# missed beacon (a backgrounded tab, a slow network blip) doesn't flap it.
ONLINE_THRESHOLD_SECONDS = 90


def log_event(event: str, email: str, name: str, session_id: str) -> None:
    """Append one usage event. Never raises — a logging failure must not
    break login or the ping endpoint for the user making the request."""
    row = {
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "event": event,
        "email": email or "",
        "name": name or "",
        "session_id": session_id or "",
    }
    try:
        with _lock:
            is_new = not USAGE_LOG_PATH.exists()
            with open(USAGE_LOG_PATH, "a", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(f, fieldnames=_FIELDS)
                if is_new:
                    writer.writeheader()
                writer.writerow(row)
    except Exception as exc:
        log.error("[usage-log] failed to append %s event for %s: %s", event, email, exc)


def compute_usage_stats() -> dict:
    """Per-user login/session summary + overall counts, read straight off the
    CSV each call — the file is small (one row per login/30s-ping) and this
    runs only when the Usage Analytics tab is open, so no caching layer is
    needed on top of the plain file read."""
    empty = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "currently_online": 0,
        "total_users": 0,
        "logins_today": 0,
        "users": [],
    }
    if not USAGE_LOG_PATH.exists():
        return empty

    try:
        df = pl.read_csv(USAGE_LOG_PATH, try_parse_dates=False)
    except Exception as exc:
        log.error("[usage-log] failed to read %s: %s", USAGE_LOG_PATH, exc)
        return empty
    if df.is_empty():
        return empty

    df = df.with_columns(pl.col("timestamp").str.to_datetime(time_zone="UTC", strict=False))
    df = df.drop_nulls(subset=["timestamp", "session_id", "email"])
    if df.is_empty():
        return empty

    now = datetime.now(timezone.utc)
    today = now.date()

    # One row per session: email/name (first seen), login time (login event,
    # falling back to the session's earliest row for a session whose login
    # row rotated out of an older log file), last activity, and duration.
    sessions = (
        df.sort("timestamp")
        .group_by("session_id")
        .agg(
            pl.col("email").first().alias("email"),
            pl.col("name").first().alias("name"),
            pl.col("timestamp").min().alias("login_time"),
            pl.col("timestamp").max().alias("last_seen"),
        )
        .with_columns(
            (pl.col("last_seen") - pl.col("login_time")).dt.total_seconds().alias("duration_sec"),
        )
    )

    logins_today = df.filter(
        (pl.col("event") == "login") & (pl.col("timestamp").dt.date() == today)
    ).height

    users = (
        sessions.group_by("email")
        .agg(
            pl.col("name").last().alias("name"),
            pl.len().alias("total_sessions"),
            pl.col("duration_sec").sum().alias("total_duration_sec"),
            pl.col("login_time").max().alias("last_login"),
            pl.col("last_seen").max().alias("last_seen"),
        )
        .sort("last_seen", descending=True)
    )

    rows = []
    online_count = 0
    for r in users.iter_rows(named=True):
        last_seen = r["last_seen"]
        is_online = (now - last_seen).total_seconds() <= ONLINE_THRESHOLD_SECONDS if last_seen else False
        if is_online:
            online_count += 1
        rows.append({
            "email": r["email"],
            "name": r["name"] or r["email"],
            "total_sessions": r["total_sessions"],
            "total_duration_sec": round(r["total_duration_sec"] or 0),
            "last_login": r["last_login"].isoformat(timespec="seconds") if r["last_login"] else None,
            "last_seen": last_seen.isoformat(timespec="seconds") if last_seen else None,
            "online": is_online,
        })

    return {
        "generated_at": now.isoformat(timespec="seconds"),
        "currently_online": online_count,
        "total_users": len(rows),
        "logins_today": logins_today,
        "users": rows,
    }
