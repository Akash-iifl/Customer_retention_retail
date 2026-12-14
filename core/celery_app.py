from __future__ import annotations

import os
import sys
from pathlib import Path

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(_PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(_PROJECT_ROOT))

from core.config import BASE_DIR, CFG, log

REDIS_HOST = os.getenv("REDIS_HOST") or CFG.get("redis", {}).get("host", "localhost")
REDIS_PORT = int(os.getenv("REDIS_PORT") or CFG.get("redis", {}).get("port", 6379))
REDIS_DB = int(os.getenv("REDIS_DB") or CFG.get("redis", {}).get("db", 0))

# When REDIS_HOST is explicitly specified in container/environment (e.g. 'redis' or 'host.docker.internal'),
# build the REDIS_URL directly from REDIS_HOST so any stale localhost/127.0.0.1 in .env is disregarded.
_env_redis_url = os.getenv("REDIS_URL")
if os.getenv("REDIS_HOST") and os.getenv("REDIS_HOST") not in ("127.0.0.1", "localhost"):
    REDIS_URL = f"redis://{REDIS_HOST}:{REDIS_PORT}/{REDIS_DB}"
elif _env_redis_url:
    REDIS_URL = _env_redis_url
else:
    REDIS_URL = f"redis://{REDIS_HOST}:{REDIS_PORT}/{REDIS_DB}"

try:
    from celery import Celery
    from celery.schedules import crontab

    celery_app = Celery(
        "retention_tasks",
        broker=REDIS_URL,
        backend=REDIS_URL,
        include=["tasks.scheduled_tasks"],
    )

    celery_app.conf.update(
        timezone="Asia/Kolkata",
        enable_utc=False,
        task_serializer="json",
        result_serializer="json",
        accept_content=["json"],
        result_expires=3600 * 24,  # Keep completed task info for 24 hours
        worker_prefetch_multiplier=1,  # 1 heavy task per worker process
        task_acks_late=True,  # Re-queue task if worker crashes during execution
        task_reject_on_worker_lost=True,
    )

    # Celery Beat: the retail base (pre-approved file x Daily_Disbursement) is
    # the only scheduled job. The web process also rebuilds it on demand once it
    # is older than RETAIL_BASE_MAX_AGE_SECONDS, so it stays fresh without Beat.
    celery_app.conf.beat_schedule = {
        "retail-base-refresh": {
            "task": "tasks.scheduled_tasks.scheduled_retail_base_task",
            "schedule": crontab(minute="*/15"),
        },
    }

    HAS_CELERY = True
except ImportError:
    celery_app = None
    HAS_CELERY = False
    log.info("[celery] celery module not installed - the retail base refreshes on demand only")
