from __future__ import annotations

import json
import os

import redis as redis_lib

from core.config import CFG, log

# --- Redis client ------------------------------------------------------------
# REDIS_HOST/REDIS_PORT (set by docker-compose.yml) win over config.toml's
# [redis] section: inside the container "localhost" is the container itself.
#
# Redis carries results between processes: the Celery worker rebuilds the
# retail base on its schedule and the web process serves it. Each consumer also
# keeps its own in-process copy (see services/retail_base.py), so an
# unreachable Redis slows nothing down - every helper below fails soft.
_rc = CFG.get("redis", {})
redis_client = redis_lib.Redis(
    host=os.getenv("REDIS_HOST") or _rc.get("host", "localhost"),
    port=int(os.getenv("REDIS_PORT") or _rc.get("port", 6379)),
    db=_rc.get("db", 0),
    decode_responses=True,
    protocol=2,
    # Without these a missing/unreachable Redis (e.g. a firewall silently
    # dropping packets) makes every request that touches the cache hang
    # forever. Connect fails fast; reads/writes get room for large results.
    socket_connect_timeout=3,
    socket_timeout=30,
)

# Keys this backend writes.
REDIS_KEYS = {"retail_base_v4"}


# --- Redis helpers -----------------------------------------------------------

def rset(key: str, value, ex: int | None = None) -> None:
    try:
        redis_client.set(key, json.dumps(value), ex=ex)
    except Exception as exc:
        log.error("Redis SET failed for key '%s': %s", key, exc)


def rget(key: str):
    try:
        raw = redis_client.get(key)
        return json.loads(raw) if raw is not None else None
    except Exception as exc:
        log.error("Redis GET failed for key '%s': %s", key, exc)
        return None


def rdel(*keys: str) -> None:
    if keys:
        try:
            redis_client.delete(*keys)
        except Exception as exc:
            log.error("Redis DEL failed for keys %s: %s", keys, exc)
