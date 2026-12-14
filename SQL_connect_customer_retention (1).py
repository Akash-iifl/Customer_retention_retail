import logging
import os
import time
import urllib
import pandas as pd
from datetime import datetime
from dotenv import load_dotenv
from pathlib import Path
from sqlalchemy import create_engine, Engine, text
from typing import Optional
import pyodbc
from concurrent.futures import ThreadPoolExecutor, TimeoutError as _FutureTimeoutError

load_dotenv(Path(__file__).parent / ".env")

# --- 1. LOGGING ---
# Console fallback for standalone runs (python "SQL_connect_customer_retention (1).py").
# Inside the FastAPI app this is a no-op — core/config.py's basicConfig() already ran
# first, so these loggers just propagate up to that root logger too (logs/app.log).
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("DatabaseService")  # connection/engine-level messages only

_LOG_DIR = Path(__file__).parent / "logs"
_LOG_DIR.mkdir(exist_ok=True)
_TABLE_LOG_FMT = logging.Formatter(
    fmt="%(asctime)s | %(levelname)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)


class _DailyFolderFileHandler(logging.Handler):
    """Writes to <base_dir>/<category>/<YYYY-MM-DD>.log, switching to a new
    dated file the first time a log call happens after midnight —
    logs/gdr/2026-07-21.log, logs/gdr/2026-07-22.log, etc. Duplicated (not
    imported) from core/config.py's identical class so this file keeps working
    standalone (python "SQL_connect_customer_retention (1).py") without needing
    the core package on the path."""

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


def _table_logger(name: str, category: str) -> logging.Logger:
    """One dedicated, date-foldered log file per DB table (was previously one
    shared 'backend_engine.log' for GDR/LoanTracker/Dropout combined)."""
    lg = logging.getLogger(name)
    lg.setLevel(logging.INFO)
    handler = _DailyFolderFileHandler(_LOG_DIR, category)
    handler.setFormatter(_TABLE_LOG_FMT)
    lg.addHandler(handler)
    return lg


gdr_logger          = _table_logger("DatabaseService.GDR",         "gdr")
loan_tracker_logger = _table_logger("DatabaseService.LoanTracker", "loanapplicationtracker")
dropout_logger      = _table_logger("DatabaseService.Dropout",     "dropout")
dista_logger        = _table_logger("DatabaseService.Dista",       "dista")
glowtat_logger      = _table_logger("DatabaseService.Glowtat",     "glowtat")

# --- Dista field-visit feed ---------------------------------------------------
# The table is populated by the Dista integration and is not owned by this repo,
# so both its name and the reporting-cycle start are .env settings rather than
# literals — a table rename or a new month must not need a code change.
DISTA_TABLE     = os.getenv("DISTA_TABLE", "[MisAutoReport].[dbo].[Dista_IGL_VisitDetails]")
DISTA_FROM_DATE = os.getenv("DISTA_FROM_DATE", "2026-07-01")

# Both Dista pulls aggregate in SQL rather than returning rows. The table holds
# ~17M rows, ~2.8M of them in one reporting cycle, and nothing downstream needs a
# single visit row: the summary needs visits-per-client, the card needs the
# sub-purpose mix. Grouping server-side turns a multi-million-row transfer that
# would then sit in the process's memory cache for its whole lifetime into two
# results of a few hundred thousand and a few dozen rows.
#
# ReportDate is a real `date` column, so it is compared directly — wrapping it in
# CONVERT/TRY_CONVERT (as the GDR query has to, its date being nvarchar) would
# make the predicate non-sargable and force a scan of all 17M rows.

# --- 2. THE SERVICE ---
# OPTIMIZATION — SQL Timeout Fix:
#   BEFORE: No timeout set anywhere. If the SQL Server is unreachable (VPN down,
#           server offline, wrong network), the ODBC driver blocks for the OS default
#           timeout — typically 15–30 seconds — before raising an exception. The
#           callers in data_loader.py (get_gdr_daily_data, get_bre_data) only fall
#           back to file parsing AFTER this full timeout, adding up to 20s to startup.
#
#   AFTER:  Three-layer timeout defence — each catches a different failure mode:
#     1. "Connection Timeout=3"  in the ODBC conn_str  → TCP connect fails fast (3s)
#     2. connect_args={"timeout": 3}                   → pyodbc login packet timeout (3s)
#     3. pool_timeout=3 on create_engine                → SQLAlchemy pool checkout timeout (3s)
#
#   Worst-case delay on unreachable DB: 3s → file fallback kicks in.
#   No impact when DB is reachable — healthy connections complete in <100ms.
#
#   _engine_failed flag: prevents repeated expensive re-attempts within the same
#   process lifetime. Once engine setup fails, all subsequent calls skip straight
#   to the exception path and let the caller fall back to file parsing instantly.

_ENGINE_RETRY_COOLDOWN = 30  # seconds before retrying a failed engine setup

# Preferred ODBC drivers, newest first. The Docker image (Linux) ships only
# "ODBC Driver 18 for SQL Server"; Windows machines running the root scripts
# usually have the legacy "SQL Server" driver.
_DRIVER_PREFERENCE = ("ODBC Driver 18 for SQL Server", "ODBC Driver 17 for SQL Server", "SQL Server")


def _odbc_driver() -> str:
    """MSSQL_DRIVER if that driver is actually installed here, else the best
    installed SQL Server driver. A Windows-only name like {SQL Server} in a
    shared .env would otherwise make every connection from the Linux container
    fail with "Can't open lib"."""
    configured = (os.getenv("MSSQL_DRIVER") or "").strip().strip("{}")
    installed = pyodbc.drivers()
    if configured and configured in installed:
        return configured
    for name in _DRIVER_PREFERENCE:
        if name in installed:
            if configured:
                logger.warning("MSSQL_DRIVER %r is not installed here (installed: %s) - using %r instead.",
                               configured, installed, name)
            return name
    return configured or "SQL Server"


def _connection_security(driver: str) -> str:
    """Encrypt/TrustServerCertificate keywords. ODBC Driver 18 makes encryption
    mandatory AND requires a CA-trusted server certificate by default, which an
    internal SQL Server with a self-signed certificate fails - so for driver 18
    the default is: encrypt, but trust the server's certificate. Older drivers
    keep their own defaults unless MSSQL_ENCRYPT / MSSQL_TRUST_SERVER_CERTIFICATE
    are set explicitly."""
    is_18 = driver.startswith("ODBC Driver 18")

    def _yes_no(value: str) -> str:
        # ODBC expects yes/no; also accept true/false and 1/0, which people
        # write from habit (they're the .NET/JDBC spelling). Anything else
        # (e.g. "strict" for Encrypt) is passed through unchanged.
        v = value.strip().lower()
        return {"true": "yes", "1": "yes", "false": "no", "0": "no"}.get(v, v)

    encrypt = _yes_no(os.getenv("MSSQL_ENCRYPT") or ("yes" if is_18 else ""))
    trust = _yes_no(os.getenv("MSSQL_TRUST_SERVER_CERTIFICATE") or ("yes" if is_18 else ""))
    parts = []
    if encrypt:
        parts.append(f"Encrypt={encrypt};")
    if trust:
        parts.append(f"TrustServerCertificate={trust};")
    return "".join(parts)

class DatabaseBackend:
    _engine: Optional[Engine] = None
    _engine_failed_at: Optional[float] = None  # timestamp of last failure; None = never failed

    @classmethod
    def get_engine(cls) -> Engine:
        # If we have a live engine, return it immediately.
        if cls._engine is not None:
            return cls._engine

        # If the last attempt failed, block retries for the cooldown window.
        if cls._engine_failed_at is not None:
            elapsed = time.monotonic() - cls._engine_failed_at
            if elapsed < _ENGINE_RETRY_COOLDOWN:
                raise ConnectionError(
                    f"DB engine setup failed {elapsed:.0f}s ago — "
                    f"retrying in {_ENGINE_RETRY_COOLDOWN - elapsed:.0f}s."
                )
            # Cooldown expired — clear the flag and try again.
            logger.info("DB cooldown expired — retrying engine setup.")
            cls._engine_failed_at = None

        try:
            driver = _odbc_driver()
            connect_timeout = int(os.getenv("MSSQL_CONNECT_TIMEOUT") or 3)
            server = (os.getenv("MSSQL_SERVER") or "").strip()
            port = (os.getenv("MSSQL_PORT") or "").strip()
            server_spec = f"{server},{port}" if port and "," not in server else server

            conn_str = (
                f"DRIVER={{{driver}}};"
                f"SERVER={server_spec};"
                f"DATABASE={os.getenv('MSSQL_DATABASE')};"
                f"UID={os.getenv('MSSQL_USERNAME')};"
                f"PWD={os.getenv('MSSQL_PASSWORD')};"
                f"{_connection_security(driver)}"
                f"Connection Timeout={connect_timeout};"
            )
            quoted_params = urllib.parse.quote_plus(conn_str)
            cls._engine = create_engine(
                f"mssql+pyodbc:///?odbc_connect={quoted_params}",
                pool_pre_ping=True,
                pool_timeout=connect_timeout,
                connect_args={"timeout": connect_timeout},
            )
            # Never log the full string - it contains the password.
            logger.info("Database engine initialized (driver=%r, server=%r, %s).",
                        driver, os.getenv("MSSQL_SERVER"), _connection_security(driver) or "driver-default encryption")
        except Exception as e:
            cls._engine_failed_at = time.monotonic()
            cls._engine = None
            logger.error(f"Engine setup failed: {e}")
            raise
        return cls._engine


# Generous but bounded: a query stuck on a server-side lock/block used to hang
# this call — and therefore every fetch and reload step sequenced after it —
# indefinitely, since none of DatabaseBackend's connect_args/pool_timeout apply
# once a query is actually executing (those only guard connecting). 180s is well
# above every fetch's normal runtime (GDR ~10s, Loan Tracker ~2min observed) but
# short enough that one stuck query can no longer stall the whole reload forever.
_QUERY_TIMEOUT = 180  # seconds


# A connection that resets mid-transfer (pyodbc/DBNETLIB error 10054, "General
# network error") fails in well under a second — nothing like the 180s hang
# _QUERY_TIMEOUT guards against — and is usually a one-off network blip rather
# than a persistent break. Worth a couple of quick retries before giving up and
# falling back to the manual file for the whole cycle.
_QUERY_RETRIES    = 2  # extra attempts after the first, so 3 tries total
_QUERY_RETRY_WAIT = 3  # seconds between retries


def _run_with_timeout(fn, timeout: int = _QUERY_TIMEOUT, label: str = "query",
                      retries: int = _QUERY_RETRIES, retry_wait: int = _QUERY_RETRY_WAIT):
    """Run fn() in its own thread; abandon it after `timeout` seconds instead of
    blocking forever.

    Cannot cancel the query itself once it is running server-side, but it stops
    the app from waiting on it: raises TimeoutError so the caller's existing
    except-and-return-empty-DataFrame handling kicks in, and the reload moves on
    to the next fetch. The abandoned thread keeps running and closes its own
    connection whenever the query eventually finishes or errors — this thread
    never touches that connection again, so there is no cross-thread use of the
    same DBAPI connection.

    A genuine timeout is never retried here — if the query was actually stuck,
    trying again wastes another `timeout` seconds for no better odds. Only a
    fast failure (connection reset, login error, etc.) gets `retries` more
    attempts, since those are the ones a transient network blip causes.
    """
    last_exc: Exception | None = None
    for attempt in range(retries + 1):
        ex = ThreadPoolExecutor(max_workers=1)
        try:
            fut = ex.submit(fn)
            return fut.result(timeout=timeout)
        except _FutureTimeoutError:
            raise TimeoutError(f"{label} timed out after {timeout}s - abandoning this cycle's fetch")
        except Exception as exc:
            last_exc = exc
            if attempt < retries:
                logger.warning(
                    "%s failed (attempt %d/%d): %s - retrying in %ds",
                    label, attempt + 1, retries + 1, exc, retry_wait,
                )
                time.sleep(retry_wait)
                continue
            raise
        finally:
            ex.shutdown(wait=False)
    raise last_exc  # unreachable - loop above always returns or raises


def fetch_data_gdr() -> pd.DataFrame:
    try:
        engine = DatabaseBackend.get_engine()
        
        # gdr_query = text("""SELECT *
        #                     FROM [MisAutoReport].[Stg].[GDR_DAILY]
        #                     WHERE [State Name] IN ('Andhra Pradesh', 'Telangana')
        #                       AND [DisbursementDate] >= '01/05/2026' 
        #                       ORDER BY [DisbursementDate] desc""")
        # select * pulls all 62 columns of this table (wide financial/bank-detail
        # fields included) but only these 5 are read anywhere downstream (see
        # compute.py's ClientID/State Name/IsExistingClient/BranchID lookups,
        # plus DisbursementAmount for the state MIS report's Master sheet) -
        # same fix as fetch_data_loan_tracking(), same symptom (this query
        # started timing out past 180s once GDR_DAILY grew large enough).
        gdr_query = text("""SELECT [ClientID], [State Name], [IsExistingClient], [BranchID], [DisbursementAmount]
                            FROM [MisAutoReport].[Stg].[GDR_DAILY]
                            WHERE CONVERT(date, [DisbursementDate], 103) >= '2026-07-01'
                            ORDER BY CONVERT(date, [DisbursementDate], 103) DESC""")
        gdr_logger.info("Executing query...")
        # On failure or timeout, return an empty frame rather than raising -
        # callers treat "no rows" as "nobody was disbursed" and fall back
        # accordingly. Wrapped with a hard timeout - see _run_with_timeout.
        def _query():
            with engine.connect() as conn:
                return pd.read_sql(gdr_query, conn)
        try:
            df_gdr = _run_with_timeout(_query, label="GDR query")
        except Exception as e:
            gdr_logger.error(f"GDR - DB query failed: {e}")
            df_gdr = pd.DataFrame()

        gdr_logger.info(f"GDR - DB rows: {len(df_gdr)}")
        if df_gdr.empty:
            gdr_logger.warning("GDR - Query executed successfully but returned no data.")
        else:
            gdr_logger.info(f"GDR - Query executed successfully and returned {len(df_gdr)} rows.")
        return df_gdr
        return df_gdr

    except Exception as e:
        gdr_logger.error(f"GDR - Data fetch failed: {e}")
        return pd.DataFrame()
    
def fetch_data_loan_tracking() -> pd.DataFrame:
    try:
        engine = DatabaseBackend.get_engine()

        # loan_application_tracker_query = text("""select * from [MisAutoreport].[dbo].[LoanApplicatoinTracker]
                                                #  where fromDate >= '2026-05-01 00:00:00.000' and State in ('Andhra Pradesh','Telangana')""")
        # select * pulls all 25 columns (incl. wide varchar rejection-reason/date
        # fields) but only these 4 are ever read downstream (see compute.py's
        # find_col lookups for Client ID / CRO BRE status / BCM BRE status /
        # Present status). Trimming the column list cut this query from timing
        # out past 180s every cycle down to ~37s against the live table.
        loan_application_tracker_query = text("""select [Client ID], [CRO BRE status], [BCM BRE status], [Present status]
                                                 from [MisAutoreport].[dbo].[LoanApplicatoinTracker]
                                                 WHERE fromDate >= '2026-06-01 00:00:00.000'""")

        loan_tracker_logger.info("Executing query...")
        # On failure or timeout, return an empty frame rather than raising -
        # callers treat "no rows" as "no client has any status" and fall back
        # accordingly. Wrapped with a hard timeout - see _run_with_timeout. This
        # is the query that has been observed hanging for 8+ minutes with no
        # completion; without the timeout that stalls this fetch and everything
        # sequenced after it in the reload (dropout, dista, data_version, the
        # pre-generated report).
        def _query():
            with engine.connect() as conn:
                return pd.read_sql(loan_application_tracker_query, conn)
        try:
            df_loan_tracker = _run_with_timeout(_query, label="Loan Tracker query")
        except Exception as e:
            loan_tracker_logger.error(f"Loan Tracker - DB query failed: {e}")
            df_loan_tracker = pd.DataFrame()

        loan_tracker_logger.info(f"Loan Tracker - DB rows: {len(df_loan_tracker)}")
        if df_loan_tracker.empty:
            loan_tracker_logger.warning("Loan Tracker - Query executed successfully but returned no data.")
        else:
            loan_tracker_logger.info(f"Loan Tracker - Query executed successfully and returned {len(df_loan_tracker)} rows.")
        return df_loan_tracker
        return df_loan_tracker

    except Exception as e:
        loan_tracker_logger.error(f"Loan Tracker - Data fetch failed: {e}")
        return pd.DataFrame()

def fetch_data_dropout() -> pd.DataFrame:
    try:
        engine = DatabaseBackend.get_engine()

        # loan_application_tracker_query = text("""select * from [MisAutoreport].[dbo].[LoanApplicatoinTracker]
                                                #  where fromDate >= '2026-05-01 00:00:00.000' and State in ('Andhra Pradesh','Telangana')""")
        loan_application_tracker_query = text("""select  ExistingClientID from t_glosclient where StatusDate >= '2026-06-01 00:00:00.000' """)

        dropout_logger.info("Executing query...")
        def _query():
            with engine.connect() as conn:
                return pd.read_sql(loan_application_tracker_query, conn)
        df_loan_tracker = _run_with_timeout(_query, label="Dropout query")
        if df_loan_tracker.empty:
            dropout_logger.warning("Dropout Table - Query executed successfully but returned no data.")
        else:
            dropout_logger.info(f"Dropout table - Query executed successfully and returned {len(df_loan_tracker)} rows.")
        return df_loan_tracker

    except Exception as e:
        dropout_logger.error(f"Dropout Table - Data fetch failed: {e}")
        return pd.DataFrame()


def fetch_data_dista() -> pd.DataFrame:
    """Field-visit rollup for the current reporting cycle, per client and purpose.

    Columns: Client_Id, SubPurpose, Visits (rows in that pair), Last_Visit (newest
    ReportDate in it). One row per client-and-sub-purpose, so a client visited for
    three different purposes contributes three rows.

    Grouped this finely on purpose: every consumer needs the client, and the
    sub-purpose breakdown has to be restricted to clients matched into the
    pre-approved pool — which is a Python-side join, so the purpose has to still
    be attached to a client when it gets there. Callers roll it up further
    (services.compute.compute_dista_funnel, mis_report_latest.dista_visit_stats).

    Rows with no Client_Id are excluded: ~79% of the table, visits logged against
    a centre or a route rather than a named customer. They can never match the
    pre-approved pool, so counting them would only inflate the totals.

    Returns an empty DataFrame on any failure, same contract as the other
    fetchers: every consumer treats "no rows" as "no visits" and renders zeros
    rather than breaking.
    """
    try:
        engine = DatabaseBackend.get_engine()

        dista_query = text(f"""SELECT 
    LTRIM(RTRIM([Client_Id])) AS Client_Id,
    [SubPurpose],
    COUNT(*) AS Visits,
    MAX([ReportDate]) AS Last_Visit
FROM {DISTA_TABLE}
WHERE [ReportDate] >= :from_date
  AND [Client_Id] IS NOT NULL
  AND LTRIM(RTRIM([Client_Id])) <> ''
GROUP BY
    LTRIM(RTRIM([Client_Id])),
    [SubPurpose]""")

        dista_logger.info("Executing rollup against %s (from %s)...", DISTA_TABLE, DISTA_FROM_DATE)
        def _query():
            with engine.connect() as conn:
                return pd.read_sql(dista_query, conn, params={"from_date": DISTA_FROM_DATE})
        df_dista = _run_with_timeout(_query, label="Dista query")
        if df_dista.empty:
            dista_logger.warning("Dista - Query executed successfully but returned no data.")
        else:
            dista_logger.info(
                f"Dista - Rollup returned {len(df_dista)} client/purpose pairs, "
                f"{df_dista['Client_Id'].nunique()} clients, "
                f"{int(df_dista['Visits'].sum())} visit rows.")
        return df_dista

    except Exception as e:
        dista_logger.error(f"Dista - Data fetch failed: {e}")
        return pd.DataFrame()


def fetch_data_glowtat() -> pd.DataFrame:
    """Full GLOWTAT credit-bureau/BRE pipeline export, used by the TAT Report
    tab (routes/tat_report.py) - replaces the old manual CSV download under
    Downloads/, which went stale between re-exports."""
    try:
        engine = DatabaseBackend.get_engine()

        glowtat_query = text("""SELECT * FROM [MisAutoReport].[Stg].[GLOWTAT]""")

        glowtat_logger.info("Executing query...")
        def _query():
            with engine.connect() as conn:
                return pd.read_sql(glowtat_query, conn)
        try:
            df_glowtat = _run_with_timeout(_query, label="GLOWTAT query")
        except Exception as e:
            glowtat_logger.error(f"GLOWTAT - DB query failed: {e}")
            df_glowtat = pd.DataFrame()

        glowtat_logger.info(f"GLOWTAT - DB rows: {len(df_glowtat)}")
        if df_glowtat.empty:
            glowtat_logger.warning("GLOWTAT - Query executed successfully but returned no data.")
        else:
            glowtat_logger.info(f"GLOWTAT - Query executed successfully and returned {len(df_glowtat)} rows.")
        return df_glowtat

    except Exception as e:
        glowtat_logger.error(f"GLOWTAT - Data fetch failed: {e}")
        return pd.DataFrame()


if __name__ == "__main__":
    print("Available Drivers:", pyodbc.drivers())
    print("Testing connection...")
    df_gdr = fetch_data_gdr()
    df_loan_tracker = fetch_data_loan_tracking()
    if not df_gdr.empty:
        print(f"Success! Retrieved {len(df_gdr)} rows.")
        print(df_gdr.head())
    else:
        print("Failed. Check backend_engine.log for the specific error.")
    
    if not df_loan_tracker.empty:
        print(f"Success! Retrieved {len(df_loan_tracker)} rows.")
        print(df_loan_tracker.head())
    else:
        print("Failed. Check backend_engine.log for the specific error.loan tracker")