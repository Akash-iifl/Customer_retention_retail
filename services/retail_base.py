"""
Retail base: per-branch customer and disbursement counts for the Retail
dashboard, served live at GET /api/retail-base (routes/retail.py).

Real, from data:
  * Customer base, branches, states       <- RETAIL_PREAPPROVED_PATH (config.toml
                                             [files] retail_preapproved)
  * Pre-approved vs Non-preapproved       <- its `Final Remarks` column
  * Approval rule (category tree)         <- its `Remarks` column (Pre-approved rows)
  * Active vs Inactive                    <- CurrentPrincipalOutstanding > 0 vs = 0
  * Disbursed                             <- ClientID found in RETAIL_DISB_TABLE
                                             ([PerdixMIS_AutoReports].[Enc].[Daily_Disbursement])
  * New / Lost (disbursed, not in file)   <- same table; `Old Loan AccountID` present =
                                             existing client ("lost"), blank = new.
                                             (NewToSamasta is blank in the feed.)

The Loan Application Tracker statuses are still generated in the frontend
(retention-dashboard/src/mock/mockData.js), constrained to fit inside these
numbers.

Only per-branch counts leave this module: no client IDs, names or amounts.

Freshness: the result is cached in Redis under `retail_base`. get_retail_base()
serves it and, once it is older than RETAIL_BASE_MAX_AGE_SECONDS, rebuilds it in
a background thread (the stale copy is served meanwhile). Celery Beat refreshes
it too (tasks/scheduled_tasks.py). The pre-approved file is only re-read when its
modification time changes; the disbursement table is queried on every rebuild.

Every rebuild is reconciled (base totals and disbursed counts recomputed
independently from the source frames); a build that does not reconcile is
rejected and the previous result stays live.
"""
from __future__ import annotations

import threading
from datetime import datetime
from pathlib import Path

import pandas as pd
from sqlalchemy import text

from core.cache import rget, rset
from core.config import (
    BASE_DIR, log,
    RETAIL_PREAPPROVED_PATH, RETAIL_DISBURSEMENT_FALLBACK_PATH,
    RETAIL_DISB_TABLE, RETAIL_BASE_MAX_AGE_SECONDS,
)

REDIS_KEY = "retail_base"

# Remarks rule -> (category, sub-type) for the pre-approved decision tree.
# A rule not listed here is still counted, under "Other-Preapproved".
RULES = {
    ">2Yrs-0DPD-ext0dpd-<30DPDext-CB>650-bnc1":    (">2Yrs-Vintage",  "ext0dpd_bnc1"),
    ">2Yrs-0DPD-ext30dpd-<30DPDext-CB>650-allBnc": (">2Yrs-Vintage",  "ext30dpd_allBnc"),
    ">12MOB-0DPD-Extdpd0-6mDPD<30-cb>650-3Bnc":    (">12MOB-Vintage", "6mDPD<30_3Bnc"),
}

# Daily_Disbursement rows with a blank State Name / Region ID (all DDCL002,
# branches not in the pre-approved file). Inferred from the town and from the
# neighbouring BranchIDs, which the table does label (16xx Telangana, 20xx-21xx
# Karnataka, 70xx/73xx Bihar). Anything not listed here shows as "Unknown".
STATE_OVERRIDES = {
    "1603": "Telangana", "1632": "Telangana",                       # Sathupally, Palwancha
    "2027": "Karnataka", "2029": "Karnataka", "2117": "Karnataka",  # Doddaballapura, Kunigal, Athani
    "2118": "Karnataka", "2122": "Karnataka", "2123": "Karnataka",  # Bailahongal, Chikkodi, Mudhola
    "2146": "Karnataka", "2172": "Karnataka", "2174": "Karnataka",  # Mulbagal, Mudalagi, Challakere
    "7072": "Bihar", "7351": "Bihar",                               # Raniganj, Ranipur
}

_PRE_COLS = ["BranchID", "BranchName", "StateName", "ClientID", "CurrentPrincipalOutstanding",
             "Remarks", "Final Remarks"]
_DISB_COLS = ["ClientID", "BranchID", "Branch Name", "State Name", "Old Loan AccountID", "DisbursementDate"]


class RetailBaseError(RuntimeError):
    """The base could not be built (missing config/file, no disbursement data,
    or a reconciliation mismatch)."""


def _resolve(path: str) -> Path:
    p = Path(path)
    return p if p.is_absolute() else BASE_DIR / p


def _norm_id(s: pd.Series) -> pd.Series:
    return s.astype(str).str.strip().str.upper().str.replace(r"\.0$", "", regex=True)


def _read_table(path: Path, usecols: list[str]) -> pd.DataFrame:
    if path.suffix.lower() in (".xlsx", ".xls"):
        return pd.read_excel(path, dtype=str, usecols=usecols)
    return pd.read_csv(path, dtype=str, usecols=usecols, encoding="utf-8-sig")


# ── Pre-approved file (re-read only when it changes) ─────────────────────────
_pre_cache: dict = {"key": None, "df": None}


def load_preapproved(path: Path | None = None) -> pd.DataFrame:
    """One row per client, indexed by normalised ClientID, with is_pre / active /
    Remarks / BranchID / BranchName / StateName."""
    if path is None:
        if not RETAIL_PREAPPROVED_PATH:
            raise RetailBaseError("config.toml [files] retail_preapproved is not set")
        path = _resolve(RETAIL_PREAPPROVED_PATH)
    if not path.is_file():
        raise RetailBaseError(f"Retail pre-approved file not found: {path}")
    key = (str(path), path.stat().st_mtime_ns)
    if _pre_cache["key"] == key:
        return _pre_cache["df"]

    df = _read_table(path, _PRE_COLS)
    df["cid"] = _norm_id(df["ClientID"])
    df["BranchID"] = _norm_id(df["BranchID"])
    df["StateName"] = df["StateName"].str.strip().str.title()          # KARNATAKA / BIHAR -> title case
    df["pos"] = pd.to_numeric(df["CurrentPrincipalOutstanding"], errors="coerce").fillna(0)
    df["is_pre"] = df["Final Remarks"].fillna("").str.strip().str.lower().eq("pre-approved")
    # One row per client (a client can hold two loans): POS summed across loans.
    pos = df.groupby("cid")["pos"].sum()
    df = df.drop_duplicates("cid").set_index("cid")
    df["pos"] = pos
    df["active"] = df["pos"] > 0
    _pre_cache.update(key=key, df=df)
    log.info("[retail-base] read %s: %d clients (%d pre-approved)", path.name, len(df), int(df["is_pre"].sum()))
    return df


# ── Disbursements (live table, file fallback) ────────────────────────────────
def load_disbursements() -> tuple[pd.DataFrame, str]:
    """One row per disbursed client (earliest disbursement), indexed by
    normalised ClientID: BranchID, branch_name, state, existing, date."""
    try:
        from core.db import get_engine   # shared engine (3s connect timeout)
        q = text(f"SELECT {', '.join(f'[{c}]' for c in _DISB_COLS)} FROM {RETAIL_DISB_TABLE}")
        with get_engine().connect() as conn:
            dd = pd.read_sql(q, conn)
        source = RETAIL_DISB_TABLE
    except Exception as exc:
        if not RETAIL_DISBURSEMENT_FALLBACK_PATH:
            raise RetailBaseError(f"disbursement table read failed and no fallback file is set: {exc}") from exc
        log.warning("[retail-base] DB read failed (%s); using %s", exc, RETAIL_DISBURSEMENT_FALLBACK_PATH)
        path = _resolve(RETAIL_DISBURSEMENT_FALLBACK_PATH)
        dd = _read_table(path, _DISB_COLS)
        source = path.name
    if dd.empty:
        raise RetailBaseError("disbursement table returned no rows")
    dd["cid"] = _norm_id(dd["ClientID"])
    dd["BranchID"] = _norm_id(dd["BranchID"])
    dd["DisbursementDate"] = pd.to_datetime(dd["DisbursementDate"])
    dd["existing"] = dd["Old Loan AccountID"].fillna("").astype(str).str.strip().ne("")
    dd = dd.sort_values("DisbursementDate").groupby("cid").agg(
        BranchID=("BranchID", "first"), branch_name=("Branch Name", "first"),
        state=("State Name", "first"), existing=("existing", "max"), date=("DisbursementDate", "first"))
    return dd, source


# ── Build + reconcile ────────────────────────────────────────────────────────
def build_from_frames(pre: pd.DataFrame, dd: pd.DataFrame, source: str) -> dict:
    pre = pre.copy()
    pre["disbursed"] = pre.index.isin(dd.index)
    pre["pool"] = pre["is_pre"].map({True: "p", False: "np"}) + pre["active"].map({True: "a", False: "i"})

    rules = {k: list(v) for k, v in RULES.items()}
    for r in pre.loc[pre["is_pre"], "Remarks"].dropna().unique():
        if r not in rules:
            log.warning("[retail-base] unmapped Remarks rule %r - shown under Other-Preapproved", r)
            rules[r] = ["Other-Preapproved", r]
    pre.loc[pre["is_pre"], "Remarks"] = pre.loc[pre["is_pre"], "Remarks"].fillna("(blank)")
    if "(blank)" in set(pre.loc[pre["is_pre"], "Remarks"]):
        rules["(blank)"] = ["Other-Preapproved", "No_rule"]

    branch_state = pre.groupby("BranchID")["StateName"].first()
    outside = dd[~dd.index.isin(pre.index)].copy()
    db_state = outside["state"].where(outside["state"].notna()).astype("string").str.strip().str.title()
    outside["state"] = (outside["BranchID"].map(branch_state)
                        .fillna(db_state.replace("", pd.NA))
                        .fillna(outside["BranchID"].map(STATE_OVERRIDES))
                        .fillna("Unknown"))

    branches: dict[str, dict] = {}
    for bid, g in pre.groupby("BranchID"):
        cells = {}
        for pool in ("pa", "pi"):
            sub = g[g["pool"] == pool]
            cells[pool] = {rule: [int(len(r)), int(r["disbursed"].sum())] for rule, r in sub.groupby("Remarks")}
        for pool in ("npa", "npi"):
            sub = g[g["pool"] == pool]
            cells[pool] = [int(len(sub)), int(sub["disbursed"].sum())]
        branches[bid] = {"id": bid, "name": g["BranchName"].iloc[0], "state": g["StateName"].iloc[0],
                         "base": True, "cells": cells, "new": 0, "lost": 0}
    for bid, g in outside.groupby("BranchID"):
        b = branches.setdefault(bid, {"id": bid, "name": str(g["branch_name"].iloc[0]).strip(),
                                      "state": g["state"].iloc[0], "base": False, "cells": None,
                                      "new": 0, "lost": 0})
        b["new"] += int((~g["existing"]).sum())
        b["lost"] += int(g["existing"].sum())

    totals = {
        "clients": len(pre),
        "preapproved": int(pre["is_pre"].sum()),
        "not_preapproved": int((~pre["is_pre"]).sum()),
        "active": int(pre["active"].sum()),
        "preapproved_disbursed": int((pre["is_pre"] & pre["disbursed"]).sum()),
        "not_preapproved_disbursed": int((~pre["is_pre"] & pre["disbursed"]).sum()),
        "new_customers": int((~outside["existing"]).sum()),
        "lost_customers": int(outside["existing"].sum()),
        "total_disbursed": len(dd),
        "unknown_state_disbursed": int((outside["state"] == "Unknown").sum()),
    }
    base = {
        "meta": {
            "built_at": datetime.now().isoformat(timespec="seconds"),
            "preapproved_file": _resolve(RETAIL_PREAPPROVED_PATH).name if RETAIL_PREAPPROVED_PATH else "",
            "disbursement_source": source,
            "disbursement_from": dd["date"].min().strftime("%Y-%m-%d"),
            "disbursement_to": dd["date"].max().strftime("%Y-%m-%d"),
            "totals": totals,
        },
        "rules": rules,
        "branches": sorted(branches.values(), key=lambda b: (b["state"], b["name"])),
    }
    _reconcile(base, totals)
    return base


def _reconcile(base: dict, totals: dict) -> None:
    """Recompute the headline numbers from the per-branch cells and compare."""
    def jsum(pool: str, idx: int) -> int:
        tot = 0
        for b in base["branches"]:
            if not b["cells"]:
                continue
            c = b["cells"][pool]
            tot += sum(v[idx] for v in c.values()) if isinstance(c, dict) else c[idx]
        return tot

    outside = sum(b["new"] + b["lost"] for b in base["branches"])
    checks = {
        "clients": sum(jsum(p, 0) for p in ("pa", "pi", "npa", "npi")),
        "preapproved": jsum("pa", 0) + jsum("pi", 0),
        "not_preapproved": jsum("npa", 0) + jsum("npi", 0),
        "active": jsum("pa", 0) + jsum("npa", 0),
        "preapproved_disbursed": jsum("pa", 1) + jsum("pi", 1),
        "not_preapproved_disbursed": jsum("npa", 1) + jsum("npi", 1),
        "total_disbursed": sum(jsum(p, 1) for p in ("pa", "pi", "npa", "npi")) + outside,
    }
    bad = {k: (totals[k], v) for k, v in checks.items() if totals[k] != v}
    if bad:
        raise RetailBaseError(f"reconciliation failed (source, per-branch): {bad}")


def build_retail_base() -> dict:
    pre = load_preapproved()
    dd, source = load_disbursements()
    return build_from_frames(pre, dd, source)


# ── Cache + refresh ──────────────────────────────────────────────────────────
# Two layers: this process's own copy (`_last`) answers requests without any
# network hop - an unreachable Redis costs ~70s per call here, which must not
# stall the dashboard - and Redis shares a rebuild done in another process (the
# Celery worker) with the web process. Redis is only consulted when the local
# copy is stale.
_refresh_lock = threading.Lock()
_last: dict = {"base": None}


def refresh_retail_base(wait: bool = False) -> dict | None:
    """Rebuild and publish (process memory + Redis). Returns the new base, or
    None if the build failed (previous result stays) - or, with wait=False, if
    another refresh is already running. wait=True queues behind it instead
    (admin publish: the new file must be picked up, not skipped)."""
    if not _refresh_lock.acquire(blocking=wait):
        return None
    try:
        base = build_retail_base()
        _last["base"] = base
        rset(REDIS_KEY, base)
        t = base["meta"]["totals"]
        log.info("[retail-base] published: %d clients, %d pre-approved, %d disbursed (%d from pre-approved) - %s",
                 t["clients"], t["preapproved"], t["total_disbursed"], t["preapproved_disbursed"],
                 base["meta"]["disbursement_source"])
        return base
    except Exception as exc:
        log.error("[retail-base] refresh failed - previous result stays live: %s", exc)
        return None
    finally:
        _refresh_lock.release()


def _age_seconds(base: dict) -> float:
    try:
        return (datetime.now() - datetime.fromisoformat(base["meta"]["built_at"])).total_seconds()
    except Exception:
        return float("inf")


def _newest(*bases: dict | None) -> dict | None:
    present = [b for b in bases if b]
    return min(present, key=_age_seconds) if present else None


def get_retail_base() -> dict | None:
    """Cached base; kicks off a background rebuild when it is stale. Builds
    synchronously only when nothing is cached anywhere yet."""
    local = _last["base"]
    if local and _age_seconds(local) <= RETAIL_BASE_MAX_AGE_SECONDS:
        return local
    cached = _newest(local, rget(REDIS_KEY))     # another process may have refreshed it
    if cached is None:
        return refresh_retail_base() or _last["base"]
    _last["base"] = cached
    if _age_seconds(cached) > RETAIL_BASE_MAX_AGE_SECONDS and not _refresh_lock.locked():
        threading.Thread(target=refresh_retail_base, name="retail-base-refresh", daemon=True).start()
    return cached
