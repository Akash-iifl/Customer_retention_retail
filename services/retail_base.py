"""
Retail base: per-branch loan and disbursement counts for the Retail dashboard,
served live at GET /api/retail-base (routes/retail.py). Two products:

  SBL  <- RETAIL_PREAPPROVED_PATH (config.toml [files] retail_preapproved)
          key AccountID; Pre-approved vs not from its `Final Remarks` column,
          approval rule (category) from `Remarks`
  UBL  <- RETAIL_UBL_PATH (config.toml [files] retail_ubl_preapproved)
          key `Loan id`; sheet "Overall", every loan in it is pre-approved

For every loan, matched on the loan account:
  * Disbursed  <- account found in RETAIL_DISB_TABLE `Old Loan AccountID`
                  ([PerdixMIS_AutoReports].[Enc].[Daily_Disbursement]; its own
                  `Account Number` is the NEW loan, so it never matches)
  * Logged In  <- account found in RETAIL_PIPELINE_TABLE `account_number`
                  ([PerdixMIS_AutoReports].[dbo].[loan_pipeline_1]), any status
  * Active     <- outstanding principal (SBL CurrentPrincipalOutstanding, UBL POS) > 0
Disbursements whose old loan is in neither file are New (no old loan) or Lost
(an old loan we do not hold) customers.

Disbursement rows whose `LoanScheme` contains "DCL" (DDCL002) are ignored
everywhere, as if they were not in the table. For the remaining rows the base
also carries two rupee amounts per branch: TotalDisbursement and Net Payable
amount.

Each pool splits into three buckets that do not overlap and add up to it:
Disbursed (wins), Logged In (applied, not disbursed), Not Logged In (the rest).

Only per-branch counts go into the base. Account / client IDs leave only through
client_list() (GET /api/export/clients, behind the login), never in the
cached base or Redis.

Freshness: the result is cached in Redis under `retail_base_v3`. get_retail_base()
serves it and, once it is older than RETAIL_BASE_MAX_AGE_SECONDS, rebuilds it in
a background thread (the stale copy is served meanwhile). Celery Beat refreshes
it too (tasks/scheduled_tasks.py). The pre-approved files are only re-read when
their modification time changes; both tables are queried on every rebuild.

Every rebuild is reconciled (base totals, disbursed and logged-in counts
recomputed independently from the source frames); a build that does not
reconcile, or whose pipeline read fails, is rejected and the previous result
stays live.
"""
from __future__ import annotations

import threading
import time
from datetime import datetime
from pathlib import Path

import pandas as pd
from sqlalchemy import text

from core.cache import rget, rset
from core.config import (
    BASE_DIR, log,
    RETAIL_PREAPPROVED_PATH, RETAIL_UBL_PATH, RETAIL_DISBURSEMENT_FALLBACK_PATH,
    RETAIL_DISB_TABLE, RETAIL_PIPELINE_TABLE, RETAIL_BASE_MAX_AGE_SECONDS,
)

# v4: DCL loan schemes excluded, TotalDisbursement / Net Payable amounts. A new name, so that a copy cached by an
# older version is never served.
REDIS_KEY = "retail_base_v4"
PRODUCTS = ("UBL", "SBL")

# Remarks rule -> (category, sub-type). A rule not listed here is still
# counted, under "Other-Preapproved".
RULES = {
    ">2Yrs-0DPD-ext0dpd-<30DPDext-CB>650-bnc1":    (">2Yrs-Vintage",  "ext0dpd_bnc1"),
    ">2Yrs-0DPD-ext30dpd-<30DPDext-CB>650-allBnc": (">2Yrs-Vintage",  "ext30dpd_allBnc"),
    ">12MOB-0DPD-Extdpd0-6mDPD<30-cb>650-3Bnc":    (">12MOB-Vintage", "6mDPD<30_3Bnc"),
    "UBL":                                         ("UBL-Preapproved", "UBL"),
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

_PRE_COLS = ["AccountID", "BranchID", "BranchName", "StateName", "ClientID",
             "CurrentPrincipalOutstanding", "Remarks", "Final Remarks"]
_UBL_COLS = ["Loan id", "Branch id", "Branch", "State", "POS"]
_UBL_SHEET = "Overall"
_DISB_COLS = ["Account Number", "Old Loan AccountID", "ClientID", "BranchID", "Branch Name",
              "State Name", "DisbursementDate", "LoanScheme"]
# Table column -> (our name, how a loan's rows combine). A loan paid in
# instalments has one row per payment: TotalDisbursement repeats the full loan
# value on each (count it once), Net Payable amount is that payment's (add up).
_AMOUNT_COLS = {"TotalDisbursement": ("total_amt", "max"), "Net Payable amount": ("net_amt", "sum")}
_AMOUNTS = [name for name, _ in _AMOUNT_COLS.values()]
EXCLUDED_SCHEME = "DCL"      # LoanScheme values containing this are left out of the disbursements
_LOAN_COLS = ["product", "ClientID", "BranchID", "BranchName", "StateName", "is_pre", "active", "Remarks"]


class RetailBaseError(RuntimeError):
    """The base could not be built (missing config/file, no disbursement data,
    or a reconciliation mismatch)."""


def _resolve(path: str) -> Path:
    p = Path(path)
    return p if p.is_absolute() else BASE_DIR / p


def _norm_id(s: pd.Series) -> pd.Series:
    # Account IDs sometimes arrive with Excel formula quoting (="0009SBM..."""),
    # so strip that, then normalise like every other ID.
    return (s.astype(str).str.replace(r'^\s*=?"+|"+\s*$', "", regex=True)
            .str.strip().str.upper().str.replace(r"\.0$", "", regex=True))


def _blank(s: pd.Series) -> pd.Series:
    return s.isin(["", "NAN", "NONE", "NULL"])


def _read_table(path: Path, usecols: list[str], sheet=0) -> pd.DataFrame:
    if path.suffix.lower() in (".xlsx", ".xls"):
        return pd.read_excel(path, dtype=str, usecols=usecols, sheet_name=sheet)
    return pd.read_csv(path, dtype=str, usecols=usecols, encoding="utf-8-sig")


# ── Pre-approved files (each re-read only when it changes) ───────────────────
_file_cache: dict = {}


def _cached(path: Path, reader):
    key = (str(path), path.stat().st_mtime_ns)
    hit = _file_cache.get(str(path))
    if hit and hit[0] == key:
        return hit[1]
    df = reader(path)
    _file_cache[str(path)] = (key, df)
    return df


def _require(setting: str, name: str) -> Path:
    if not setting:
        raise RetailBaseError(f"config.toml [files] {name} is not set")
    path = _resolve(setting)
    if not path.is_file():
        raise RetailBaseError(f"{name} file not found: {path}")
    return path


def _read_sbl(path: Path) -> pd.DataFrame:
    df = _read_table(path, _PRE_COLS)
    df["acc"] = _norm_id(df["AccountID"])
    df = df[~_blank(df["acc"])].drop_duplicates("acc").set_index("acc")
    pos = pd.to_numeric(df["CurrentPrincipalOutstanding"], errors="coerce").fillna(0)
    out = pd.DataFrame({
        "product": "SBL",
        "ClientID": _norm_id(df["ClientID"]),
        "BranchID": _norm_id(df["BranchID"]),
        "BranchName": df["BranchName"].str.strip(),
        "StateName": df["StateName"].str.strip().str.title(),      # KARNATAKA -> Karnataka
        "is_pre": df["Final Remarks"].fillna("").str.strip().str.lower().eq("pre-approved"),
        "active": pos > 0,
        "Remarks": df["Remarks"],
    }, index=df.index)
    log.info("[retail-base] read %s: %d SBL loans (%d pre-approved)", path.name, len(out), int(out["is_pre"].sum()))
    return out


def _read_ubl(path: Path) -> pd.DataFrame:
    # The whole UBL business file is the pre-approved list: every loan on its
    # Overall sheet is pre-approved (there is no Not Pre-approved UBL).
    df = _read_table(path, _UBL_COLS, sheet=_UBL_SHEET)
    df["acc"] = _norm_id(df["Loan id"])
    df = df[~_blank(df["acc"])].drop_duplicates("acc").set_index("acc")
    pos = pd.to_numeric(df["POS"], errors="coerce").fillna(0)
    out = pd.DataFrame({
        "product": "UBL",
        "ClientID": "",
        "BranchID": _norm_id(df["Branch id"]),
        "BranchName": df["Branch"].str.strip(),
        "StateName": df["State"].str.strip().str.title(),
        "is_pre": True,
        "active": pos > 0,
        "Remarks": "UBL",
    }, index=df.index)
    log.info("[retail-base] read %s: %d UBL loans (%d pre-approved)", path.name, len(out), int(out["is_pre"].sum()))
    return out


def load_preapproved() -> pd.DataFrame:
    """One row per loan (both products), indexed by normalised account ID."""
    frames = [_cached(_require(RETAIL_PREAPPROVED_PATH, "retail_preapproved"), _read_sbl)]
    if RETAIL_UBL_PATH:
        frames.insert(0, _cached(_require(RETAIL_UBL_PATH, "retail_ubl_preapproved"), _read_ubl))
    pre = pd.concat(frames)[_LOAN_COLS]
    dup = pre.index[pre.index.duplicated()]
    if len(dup):
        raise RetailBaseError(f"{len(dup)} account IDs are in both the UBL and SBL files, e.g. {list(dup[:3])}")
    return pre


# ── Database reads ───────────────────────────────────────────────────────────
DB_ATTEMPTS = 3


def _read_sql(sql: str) -> pd.DataFrame:
    """Run a query, retrying a dropped connection: over the VPN a login can
    time out or a transfer be reset (WinError 10054) and the next try works."""
    from core.db import get_engine   # shared engine
    for attempt in range(1, DB_ATTEMPTS + 1):
        try:
            with get_engine().connect() as conn:
                return pd.read_sql(text(sql), conn)
        except Exception as exc:
            if attempt == DB_ATTEMPTS:
                raise
            log.warning("[retail-base] DB read failed (try %d of %d), retrying: %s",
                        attempt, DB_ATTEMPTS, str(exc).splitlines()[0][:200])
            get_engine().dispose()          # drop the broken pooled connection
            time.sleep(2 * attempt)


# ── Disbursements (live table, file fallback) ────────────────────────────────
def drop_excluded_schemes(dd: pd.DataFrame) -> pd.DataFrame:
    scheme = dd["LoanScheme"].fillna("").astype(str).str.strip().str.upper()
    return dd[~scheme.str.contains(EXCLUDED_SCHEME, regex=False)].copy()


def load_disbursements() -> tuple[pd.DataFrame, str]:
    """One row per disbursed (new) loan, indexed by its Account Number: old
    (the renewed loan's account, '' if none), ClientID, BranchID, branch_name,
    state, date, and the rupee amounts. DCL loan schemes are left out."""
    cols = _DISB_COLS + list(_AMOUNT_COLS)
    try:
        dd = _read_sql(f"SELECT {', '.join(f'[{c}]' for c in cols)} FROM {RETAIL_DISB_TABLE}")
        source = RETAIL_DISB_TABLE
    except Exception as exc:
        if not RETAIL_DISBURSEMENT_FALLBACK_PATH:
            raise RetailBaseError(f"disbursement table read failed and no fallback file is set: {exc}") from exc
        log.warning("[retail-base] DB read failed (%s); using %s", exc, RETAIL_DISBURSEMENT_FALLBACK_PATH)
        path = _resolve(RETAIL_DISBURSEMENT_FALLBACK_PATH)
        dd = _read_table(path, cols)
        source = path.name
    if dd.empty:
        raise RetailBaseError("disbursement table returned no rows")
    n_all = len(dd)
    dd = drop_excluded_schemes(dd)
    log.info("[retail-base] disbursements: %d rows, %d left without %s loan schemes",
             n_all, len(dd), EXCLUDED_SCHEME)
    if dd.empty:
        raise RetailBaseError("no disbursement rows left after excluding DCL loan schemes")
    for src, (col, _) in _AMOUNT_COLS.items():
        dd[col] = pd.to_numeric(dd[src], errors="coerce")
        if dd[col].isna().any():
            log.warning("[retail-base] %d disbursement rows have no %s (counted as 0)", dd[col].isna().sum(), src)
        dd[col] = dd[col].fillna(0.0)
    dd["new_acc"] = _norm_id(dd["Account Number"].fillna(""))
    dd["cid"] = _norm_id(dd["ClientID"].fillna(""))
    dd["new_acc"] = dd["new_acc"].where(~_blank(dd["new_acc"]), "CLIENT:" + dd["cid"])
    old = _norm_id(dd["Old Loan AccountID"].fillna(""))
    dd["old"] = old.where(~_blank(old), "")
    dd["BranchID"] = _norm_id(dd["BranchID"])
    dd["DisbursementDate"] = pd.to_datetime(dd["DisbursementDate"])
    dd = dd.sort_values("DisbursementDate").groupby("new_acc").agg(
        old=("old", "first"), ClientID=("cid", "first"), BranchID=("BranchID", "first"),
        branch_name=("Branch Name", "first"), state=("State Name", "first"), date=("DisbursementDate", "first"),
        **{c: (c, how) for c, how in _AMOUNT_COLS.values()})
    return dd, source


# ── Loan pipeline (live table, no fallback) ──────────────────────────────────
def clean_pipeline_ids(s: pd.Series) -> pd.Series:
    return _norm_id(s.dropna().astype(str))


def load_pipeline() -> tuple[set, str]:
    """Distinct normalised loan account numbers with at least one application,
    and the table's report date. Raises RetailBaseError on failure: logged-in
    counts of zero would be wrong, so a failed read keeps the previous base live."""
    try:
        # Only applications that carry an account number can match, so fetch
        # just those (distinct): ~5K short strings instead of every row.
        pl = _read_sql(f"SELECT DISTINCT [account_number] FROM {RETAIL_PIPELINE_TABLE} "
                       f"WHERE [account_number] IS NOT NULL AND LTRIM(RTRIM([account_number])) <> ''")
        rd = _read_sql(f"SELECT MAX([REPORTDATE]) AS rd FROM {RETAIL_PIPELINE_TABLE}")
    except Exception as exc:
        raise RetailBaseError(f"loan pipeline read failed: {exc}") from exc
    if pl.empty:
        raise RetailBaseError("loan pipeline table returned no account numbers")
    ids = set(clean_pipeline_ids(pl["account_number"])) - {"", "NAN", "NONE", "NULL"}
    report_date = "" if rd.empty or pd.isna(rd["rd"].iloc[0]) else str(rd["rd"].iloc[0])
    return ids, report_date


# ── Build + reconcile ────────────────────────────────────────────────────────
def build_from_frames(pre: pd.DataFrame, dd: pd.DataFrame, source: str,
                      pipeline_ids: set | None = None, pipeline_date: str = "",
                      keep: dict | None = None) -> dict:
    pre = pre.copy()
    matched_old = set(dd.loc[dd["old"] != "", "old"])
    pre["disbursed"] = pre.index.isin(list(matched_old))
    # Logged in = applied but not disbursed: Disbursed wins, so the three
    # buckets never overlap.
    pre["logged"] = pre.index.isin(list(pipeline_ids or ())) & ~pre["disbursed"]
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
    dd = dd.copy()
    db_state = dd["state"].where(dd["state"].notna()).astype("string").str.strip().str.title()
    dd["state"] = (dd["BranchID"].map(branch_state)
                   .fillna(db_state.replace("", pd.NA))
                   .fillna(dd["BranchID"].map(STATE_OVERRIDES))
                   .fillna("Unknown"))
    outside = dd[~dd["old"].isin(pre.index) | (dd["old"] == "")].copy()
    outside["existing"] = outside["old"] != ""

    # Every cell is [loans, disbursed, logged in]; not logged in is the rest.
    def cell(frame: pd.DataFrame) -> list[int]:
        return [int(len(frame)), int(frame["disbursed"].sum()), int(frame["logged"].sum())]

    branches: list[dict] = []
    for (product, bid), g in pre.groupby(["product", "BranchID"]):
        cells = {}
        for pool in ("pa", "pi"):
            sub = g[g["pool"] == pool]
            cells[pool] = {rule: cell(r) for rule, r in sub.groupby("Remarks")}
        for pool in ("npa", "npi"):
            cells[pool] = cell(g[g["pool"] == pool])
        branches.append({"id": bid, "product": product, "name": g["BranchName"].iloc[0],
                         "state": g["StateName"].iloc[0], "base": True, "cells": cells, "new": 0, "lost": 0})
    by_id = {b["id"]: b for b in branches if b["product"] == "SBL"}
    by_id.update({b["id"]: b for b in branches if b["product"] == "UBL" and b["id"] not in by_id})
    extra: dict[str, dict] = {}
    for bid, g in outside.groupby("BranchID"):
        # New / Lost customers are not tied to a product: they sit on the
        # branch's existing entry (SBL first), or on a branch-only entry.
        b = by_id.get(bid) or extra.setdefault(bid, {
            "id": bid, "product": "", "name": str(g["branch_name"].iloc[0]).strip(),
            "state": g["state"].iloc[0], "base": False, "cells": None, "new": 0, "lost": 0})
        b["new"] += int((~g["existing"]).sum())
        b["lost"] += int(g["existing"].sum())
    branches += list(extra.values())

    # Rupees per disbursing branch, over every disbursed loan (matched or not).
    amounts = [{"id": bid, "state": g["state"].iloc[0], "loans": int(len(g)),
                **{c: round(float(g[c].sum()), 2) for c in _AMOUNTS}}
               for bid, g in dd.groupby("BranchID")]

    def count(mask) -> int:
        return int(mask.sum())

    totals = {
        "clients": len(pre),
        "preapproved": count(pre["is_pre"]),
        "not_preapproved": count(~pre["is_pre"]),
        "active": count(pre["active"]),
        "preapproved_disbursed": count(pre["is_pre"] & pre["disbursed"]),
        "not_preapproved_disbursed": count(~pre["is_pre"] & pre["disbursed"]),
        "preapproved_logged_in": count(pre["is_pre"] & pre["logged"]),
        "not_preapproved_logged_in": count(~pre["is_pre"] & pre["logged"]),
        "new_customers": count(~outside["existing"]),
        "lost_customers": count(outside["existing"]),
        "total_disbursed": count(pre["disbursed"]) + len(outside),
        "disbursement_rows": len(dd),
        "unknown_state_disbursed": count(outside["state"] == "Unknown"),
        **{c: round(float(dd[c].sum()), 2) for c in _AMOUNTS},
    }
    for p in PRODUCTS:
        m = pre["product"] == p
        totals[f"{p.lower()}_loans"] = count(m)
        totals[f"{p.lower()}_preapproved"] = count(m & pre["is_pre"])
        totals[f"{p.lower()}_disbursed"] = count(m & pre["disbursed"])
        totals[f"{p.lower()}_logged_in"] = count(m & pre["logged"])
    base = {
        "meta": {
            "built_at": datetime.now().isoformat(timespec="seconds"),
            "preapproved_file": _resolve(RETAIL_PREAPPROVED_PATH).name if RETAIL_PREAPPROVED_PATH else "",
            "ubl_file": _resolve(RETAIL_UBL_PATH).name if RETAIL_UBL_PATH else "",
            "products": [p for p in PRODUCTS if (pre["product"] == p).any()],
            "match_key": "loan account",
            "disbursement_source": source,
            "disbursement_from": dd["date"].min().strftime("%Y-%m-%d"),
            "disbursement_to": dd["date"].max().strftime("%Y-%m-%d"),
            "pipeline_source": RETAIL_PIPELINE_TABLE if pipeline_ids is not None else "",
            "pipeline_report_date": pipeline_date,
            "totals": totals,
        },
        "rules": rules,
        "branches": sorted(branches, key=lambda b: (b["state"], b["name"], b["product"])),
        "amounts": amounts,
    }
    _reconcile(base, totals)
    if keep is not None:
        # Loan-level frames for the login-protected downloads. Process memory
        # only: they never go to Redis or into the base payload.
        keep["clients"] = pre[["product", "ClientID", "BranchID", "BranchName", "StateName", "is_pre",
                               "active", "disbursed", "logged"]].copy()
        keep["outside"] = outside[["old", "ClientID", "BranchID", "branch_name", "state", "existing", "date"]].copy()
        keep["built_at"] = base["meta"]["built_at"]
    return base


def _reconcile(base: dict, totals: dict) -> None:
    """Recompute the headline numbers from the per-branch cells and compare."""
    def jsum(pool: str, idx: int, product: str | None = None) -> int:
        tot = 0
        for b in base["branches"]:
            if not b["cells"] or (product and b["product"] != product):
                continue
            c = b["cells"][pool]
            tot += sum(v[idx] for v in c.values()) if isinstance(c, dict) else c[idx]
        return tot

    pools = ("pa", "pi", "npa", "npi")
    outside = sum(b["new"] + b["lost"] for b in base["branches"])
    checks = {
        "clients": sum(jsum(p, 0) for p in pools),
        "preapproved": jsum("pa", 0) + jsum("pi", 0),
        "not_preapproved": jsum("npa", 0) + jsum("npi", 0),
        "active": jsum("pa", 0) + jsum("npa", 0),
        "preapproved_disbursed": jsum("pa", 1) + jsum("pi", 1),
        "not_preapproved_disbursed": jsum("npa", 1) + jsum("npi", 1),
        "preapproved_logged_in": jsum("pa", 2) + jsum("pi", 2),
        "not_preapproved_logged_in": jsum("npa", 2) + jsum("npi", 2),
        "total_disbursed": sum(jsum(p, 1) for p in pools) + outside,
    }
    for p in PRODUCTS:
        k = p.lower()
        checks[f"{k}_loans"] = sum(jsum(x, 0, p) for x in pools)
        checks[f"{k}_preapproved"] = jsum("pa", 0, p) + jsum("pi", 0, p)
        checks[f"{k}_disbursed"] = sum(jsum(x, 1, p) for x in pools)
        checks[f"{k}_logged_in"] = sum(jsum(x, 2, p) for x in pools)
    bad = {k: (totals[k], v) for k, v in checks.items() if totals[k] != v}
    if sum(a["loans"] for a in base["amounts"]) != totals["disbursement_rows"]:
        bad["amount_loans"] = (totals["disbursement_rows"], sum(a["loans"] for a in base["amounts"]))
    for c in _AMOUNTS:                 # per-branch rounding: allow 1 rupee
        got = sum(a[c] for a in base["amounts"])
        if abs(got - totals[c]) > 1:
            bad[c] = (totals[c], got)
    # No cell may have disbursed + logged in > loans (the buckets must fit).
    for b in base["branches"]:
        for pool, c in (b["cells"] or {}).items():
            for n, d, li in (c.values() if isinstance(c, dict) else [c]):
                if d + li > n:
                    bad[f"{b['product']}/{b['id']}/{pool}"] = (n, d + li)
    if bad:
        raise RetailBaseError(f"reconciliation failed (source, per-branch): {bad}")


def build_retail_base(keep: dict | None = None) -> dict:
    pre = load_preapproved()
    dd, source = load_disbursements()
    ids, report_date = load_pipeline()
    return build_from_frames(pre, dd, source, ids, report_date, keep)


# ── Cache + refresh ──────────────────────────────────────────────────────────
# Two layers: this process's own copy (`_last`) answers requests without any
# network hop - an unreachable Redis costs ~70s per call here, which must not
# stall the dashboard - and Redis shares a rebuild done in another process (the
# Celery worker) with the web process. Redis is only consulted when the local
# copy is stale.
_refresh_lock = threading.Lock()
_last: dict = {"base": None}
_lists: dict = {}      # client-level frames of the last build in THIS process


def refresh_retail_base(wait: bool = False) -> dict | None:
    """Rebuild and publish (process memory + Redis). Returns the new base, or
    None if the build failed (previous result stays) - or, with wait=False, if
    another refresh is already running. wait=True queues behind it instead
    (admin publish: the new file must be picked up, not skipped)."""
    if not _refresh_lock.acquire(blocking=wait):
        return None
    try:
        keep: dict = {}
        base = build_retail_base(keep)
        _last["base"] = base
        _lists.clear()
        _lists.update(keep)
        rset(REDIS_KEY, base)
        t = base["meta"]["totals"]
        log.info("[retail-base] published: %d clients, %d pre-approved, %d disbursed (%d from pre-approved), "
                 "%d logged in (%d pre-approved) - %s",
                 t["clients"], t["preapproved"], t["total_disbursed"], t["preapproved_disbursed"],
                 t["preapproved_logged_in"] + t["not_preapproved_logged_in"], t["preapproved_logged_in"],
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


# ── Client lists (downloads) ─────────────────────────────────────────────────
POOLS = {"pa": (True, True), "pi": (True, False), "npa": (False, True), "npi": (False, False)}
STATUSES = ("disbursed", "logged_in", "not_logged_in")


def _frames() -> dict:
    """Client frames of the last build. A base built by the Celery worker
    arrives via Redis without them, so build here when this process has none."""
    if _lists.get("clients") is None:
        refresh_retail_base(wait=True)
    if _lists.get("clients") is None:
        raise RetailBaseError("retail base not available")
    return _lists


def client_list(preapproved: bool | None = None, pools: list[str] | None = None,
                statuses: list[str] | None = None, states: list[str] | None = None,
                branch_id: str = "", product: str | None = None) -> pd.DataFrame:
    """Loans from the UBL / SBL files in the chosen buckets, with the same
    rules as the dashboard counts."""
    c = _frames()["clients"]
    m = pd.Series(True, index=c.index)
    if product:
        m &= c["product"] == product.upper()
    if preapproved is not None:
        m &= c["is_pre"] == preapproved
    if pools:
        pm = pd.Series(False, index=c.index)
        for p in pools:
            is_pre, active = POOLS[p]
            pm |= (c["is_pre"] == is_pre) & (c["active"] == active)
        m &= pm
    status = pd.Series("not_logged_in", index=c.index)
    status[c["logged"]] = "logged_in"
    status[c["disbursed"]] = "disbursed"
    if statuses:
        m &= status.isin(statuses)
    if states:
        m &= c["StateName"].str.lower().isin([s.strip().lower() for s in states])
    if branch_id:
        m &= c["BranchID"].str.upper() == branch_id.strip().upper()
    out = c[m]
    return pd.DataFrame({
        "Product": out["product"].values,
        "AccountID": out.index,
        "ClientID": out["ClientID"].values,
        "State": out["StateName"].values,
        "BranchID": out["BranchID"].values,
        "BranchName": out["BranchName"].values,
        "Pre-approved": out["is_pre"].map({True: "Pre-approved", False: "Non-preapproved"}).values,
        "Active": out["active"].map({True: "Active", False: "Inactive"}).values,
        "Status": status[m].map({"disbursed": "Disbursed", "logged_in": "Logged In",
                                 "not_logged_in": "Not Logged In"}).values,
    }).sort_values(["Product", "State", "BranchID", "AccountID"])


def outside_disbursed(states: list[str] | None = None, branch_id: str = "") -> pd.DataFrame:
    """Disbursed loans whose old loan is in neither file (New / Lost)."""
    o = _frames()["outside"]
    m = pd.Series(True, index=o.index)
    if states:
        m &= o["state"].str.lower().isin([s.strip().lower() for s in states])
    if branch_id:
        m &= o["BranchID"].str.upper() == branch_id.strip().upper()
    o = o[m]
    return pd.DataFrame({
        "AccountNumber": o.index,
        "OldLoanAccountID": o["old"].values,
        "ClientID": o["ClientID"].values,
        "State": o["state"].values,
        "BranchID": o["BranchID"].values,
        "BranchName": o["branch_name"].values,
        "Customer": o["existing"].map({True: "Lost (existing client)", False: "New"}).values,
        "DisbursementDate": o["date"].dt.strftime("%Y-%m-%d").values,
    }).sort_values(["State", "BranchID", "AccountNumber"])
