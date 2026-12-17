from __future__ import annotations

import logging
import os
import warnings
from datetime import datetime
from pathlib import Path

try:
    import tomllib
except ImportError:
    import tomli as tomllib

from dotenv import load_dotenv

# Cosmetic only - fires on .xlsx files (e.g. the Active mobile numbers export,
# SOP) that weren't saved by Excel itself and so omit the optional default-style
# entry; openpyxl falls back to its own default and reads the data unaffected.
warnings.filterwarnings("ignore", message="Workbook contains no default style")

BASE_DIR = Path(__file__).parent.parent

load_dotenv(BASE_DIR / ".env")

# --- Config ------------------------------------------------------------------
CFG_PATH = BASE_DIR / "config.toml"
if CFG_PATH.is_file():
    with open(CFG_PATH, "rb") as _f:
        CFG = tomllib.load(_f)
else:
    CFG = {}

# --- Logging -----------------------------------------------------------------
LOG_DIR = BASE_DIR / "logs"
LOG_DIR.mkdir(exist_ok=True)


class DailyFolderFileHandler(logging.Handler):
    """Writes to <base_dir>/<category>/<YYYY-MM-DD>.log, switching to a new
    dated file the first time a log call happens after midnight —
    logs/mainlogs/2026-07-21.log, logs/mainlogs/2026-07-22.log, etc."""

    def __init__(self, base_dir: Path, category: str):
        super().__init__()
        self._category_dir = base_dir / category
        self._category_dir.mkdir(parents=True, exist_ok=True)
        self._current_date: str | None = None
        self._file_handler: logging.FileHandler | None = None

    def _handler_for_today(self) -> logging.FileHandler:
        today = datetime.now().strftime("%Y-%m-%d")
        if today != self._current_date:
            if self._file_handler:
                self._file_handler.close()
            self._file_handler = logging.FileHandler(self._category_dir / f"{today}.log", encoding="utf-8")
            self._file_handler.setFormatter(self.formatter)
            self._current_date = today
        return self._file_handler

    def emit(self, record):
        self._handler_for_today().emit(record)

    def setFormatter(self, fmt):
        super().setFormatter(fmt)
        if self._file_handler:
            self._file_handler.setFormatter(fmt)

    def close(self):
        if self._file_handler:
            self._file_handler.close()
        super().close()


_log_fmt = logging.Formatter(
    fmt="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
_file_handler = DailyFolderFileHandler(LOG_DIR, "mainlogs")
_file_handler.setFormatter(_log_fmt)
_console_handler = logging.StreamHandler()
_console_handler.setFormatter(_log_fmt)

logging.basicConfig(level=logging.INFO, handlers=[_file_handler, _console_handler])
log = logging.getLogger("retention_api")

# httpx logs every outgoing request line (method + full URL, including query
# string) at INFO - inherited from the root config above like every other
# logger. That previously wrote Zoho's refresh_token/client_id/client_secret
# to this app's own log file in plaintext (they were being sent as URL query
# params rather than a form body - now fixed at the call sites too, but this
# is the backstop: no future query-string secret can leak this way either).
logging.getLogger("httpx").setLevel(logging.WARNING)

# --- Admin / usage gates -----------------------------------------------------
# Password for the dashboard's admin mode (routes/admin.py), which can replace
# the retail data files. Empty means admin sign-in is refused.
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")
# Extra fixed-password gate in front of the Usage Analytics tab (routes/usage.py) -
# on top of the normal dashboard JWT login, since that tab shows every user's
# login activity and not everyone who can see the dashboard should see that.
# Empty means the stats endpoint refuses every request.
USAGE_ANALYTICS_PASSWORD = os.getenv("USAGE_ANALYTICS_PASSWORD", "")

# --- Retail base (services/retail_base.py, GET /api/retail-base) --------------
_files = CFG.get("files", {})
# SBL pre-approved list (.xlsx/.csv with AccountID, BranchID, BranchName,
# StateName, ClientID, CurrentPrincipalOutstanding, Remarks, Final Remarks).
# Empty disables the feed (the endpoint answers 503 and the dashboard keeps its
# bundled copy).
RETAIL_PREAPPROVED_PATH = _files.get("retail_preapproved", "")
# UBL business file (.xlsx): every loan on its "Overall" sheet is pre-approved.
# Empty means the base is SBL only.
RETAIL_UBL_PATH = _files.get("retail_ubl_preapproved", "")
# Optional Excel/CSV export of the disbursement table, used only when the DB is
# unreachable. Empty means a DB failure keeps serving the last good result.
RETAIL_DISBURSEMENT_FALLBACK_PATH = _files.get("retail_disbursement_fallback", "")
# Tables owned by Perdix MIS, not this repo, so their names are settings.
RETAIL_DISB_TABLE = os.getenv("RETAIL_DISB_TABLE", "[PerdixMIS_AutoReports].[Enc].[Daily_Disbursement]")
# Retail loan applications: a loan whose account (SBL AccountID / UBL Loan id)
# appears in its account_number column has logged in (applied).
RETAIL_PIPELINE_TABLE = os.getenv("RETAIL_PIPELINE_TABLE", "[PerdixMIS_AutoReports].[dbo].[loan_pipeline_1]")
# A request finding the cached base older than this triggers a background
# rebuild (the stale copy is served meanwhile). Celery Beat also refreshes it.
RETAIL_BASE_MAX_AGE_SECONDS = int(os.getenv("RETAIL_BASE_MAX_AGE_SECONDS", "900"))
