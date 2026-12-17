"""
Celery Scheduled Tasks
----------------------
Periodic tasks triggered by Celery Beat (schedule in core/celery_app.py).
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(_PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(_PROJECT_ROOT))

from core.celery_app import celery_app, HAS_CELERY
from core.config import log


if HAS_CELERY and celery_app:

    @celery_app.task(bind=True, name="tasks.scheduled_tasks.scheduled_retail_base_task")
    def scheduled_retail_base_task(self) -> dict:
        """
        Scheduled Task: every 15 minutes.
        Retail pre-approved file x Daily_Disbursement -> per-branch counts in
        Redis (`retail_base_v4`), served by GET /api/retail-base.
        """
        from services.retail_base import refresh_retail_base

        t0 = time.perf_counter()
        log.info("[Celery Beat] scheduled_retail_base_task triggered (id=%s)", self.request.id)
        base = refresh_retail_base()
        duration = round(time.perf_counter() - t0, 2)
        if base is None:
            return {"status": "SKIPPED_OR_FAILED", "task": "retail_base", "duration_seconds": duration}
        return {"status": "SUCCESS", "task": "retail_base", "duration_seconds": duration,
                "totals": base["meta"]["totals"]}
