"""Admin data upload: receive, validate, stage and publish the config.toml files.

Flow
  1. An upload is streamed into <target folder>/_uploads/ - never onto the live file.
  2. It is validated there. A rejected file is deleted and nothing else changes.
  3. An accepted file waits as "pending" until publish() is called.
  4. publish() backs the live files up to <target folder>/_backup/, swaps the
     pending ones into the paths config.toml already names, and starts one
     retail base refresh (services/retail_base.py).

The paths in config.toml therefore never need editing: every upload is saved
under the configured name, whatever the uploaded file was called.
"""
from __future__ import annotations

import csv
import json
import os
import re
import shutil
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

import pandas as pd
import polars as pl

from core.config import BASE_DIR, CFG, log

MAX_UPLOAD_BYTES = 1536 * 1024 * 1024   # keep in step with nginx.conf's client_max_body_size
MAX_BLANK_KEY_SHARE = 0.01              # more blank IDs than this rejects the file
ROW_CHANGE_WARNING = 0.30
MIN_ID_OVERLAP = 0.30

# The columns services/retail_base.py reads - a file missing any of them would
# fail the refresh, so it is rejected at upload instead.
from services.retail_base import _PRE_COLS as _RETAIL_PRE_COLUMNS, _DISB_COLS as _RETAIL_DISB_COLUMNS


@dataclass(frozen=True)
class Slot:
    id: str
    label: str
    config_keys: tuple[str, ...]
    required: tuple[str, ...]
    key_column: str
    sheet: str = ""          # Excel: required sheet name; empty = the first sheet


SLOTS = (
    Slot("retail_preapproved", "Retail pre-approved list", ("retail_preapproved",),
         tuple(_RETAIL_PRE_COLUMNS), "ClientID"),
    Slot("retail_disbursement_fallback", "Daily disbursement export (fallback when the DB is down)",
         ("retail_disbursement_fallback",), tuple(_RETAIL_DISB_COLUMNS), "ClientID"),
)


class UploadError(Exception):
    """A request that cannot be carried out; the message is shown to the admin."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ── Paths ────────────────────────────────────────────────────────────────────

def targets(slot: Slot) -> list[Path]:
    """The live file path(s) config.toml names for this slot (empty if not configured)."""
    files = CFG.get("files", {})
    out: list[Path] = []
    for key in slot.config_keys:
        value = str(files.get(key, "")).strip()
        if not value:
            continue
        p = Path(value)
        p = p if p.is_absolute() else BASE_DIR / p
        if p not in out:
            out.append(p)
    return out


def get_slot(slot_id: str) -> Slot:
    for slot in SLOTS:
        if slot.id == slot_id and targets(slot):
            return slot
    raise UploadError(f"'{slot_id}' is not a file configured in config.toml", 404)


def _staging_dir(slot: Slot) -> Path:
    return targets(slot)[0].parent / "_uploads"


def _pending_file(slot: Slot) -> Path:
    return _staging_dir(slot) / f"{slot.id}.pending{targets(slot)[0].suffix.lower()}"


def _pending_meta(slot: Slot) -> Path:
    return _staging_dir(slot) / f"{slot.id}.pending.json"


def _published_meta(slot: Slot) -> Path:
    return _staging_dir(slot) / f"{slot.id}.published.json"


def _read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _write_json(path: Path, value: dict) -> None:
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(value), encoding="utf-8")
    os.replace(tmp, path)


# ── Validation ───────────────────────────────────────────────────────────────

def _squash(name: str) -> str:
    return re.sub(r"[\s_]+", "", str(name)).lower()


def _check_columns(header: list[str], required: tuple[str, ...]) -> list[str]:
    errors = []
    duplicates = sorted({c for c in header if c and header.count(c) > 1})
    if duplicates:
        errors.append(f"Duplicate column name(s): {', '.join(duplicates)}")
    by_squash = {_squash(c): c for c in header}
    for col in required:
        if col in header:
            continue
        close = by_squash.get(_squash(col))
        if close:
            errors.append(f"Column '{close}' must be named exactly '{col}'")
        else:
            errors.append(f"Missing column '{col}'")
    return errors


def _scan(path: Path) -> pl.LazyFrame:
    """Same parser settings auto_convert_csv_to_parquet() uses, with stripped headers."""
    lf = pl.scan_csv(path, infer_schema_length=0, encoding="utf8-lossy")
    return lf.rename({c: c.strip() for c in lf.collect_schema().names()})


def _validate_csv(slot: Slot, path: Path) -> tuple[list[str], int]:
    with open(path, "rb") as f:
        head = f.read(4096)
    if head.startswith(b"PK\x03\x04"):
        return ["This is an Excel or zip file, not a CSV. Save it as CSV and upload again."], 0
    if b"\x00" in head:
        return ["This is not a plain-text CSV (it may be UTF-16). Save it as 'CSV UTF-8'."], 0

    with open(path, "r", encoding="utf-8-sig", errors="replace", newline="") as f:
        header = [c.strip() for c in next(csv.reader(f), [])]
    errors = _check_columns(header, slot.required)
    if errors:
        return errors, 0

    key = pl.col(slot.key_column).str.strip_chars()
    try:
        # Every column is counted so that the whole file is parsed: a malformed
        # row anywhere would break the reload later.
        result = _scan(path).select(
            pl.len().alias("__rows"),
            pl.all().null_count().name.suffix("__nulls"),
            (key.is_null() | (key == "")).sum().alias("__blank"),
            key.str.contains(r"^\d(\.\d+)?[Ee]\+\d+$").sum().alias("__scientific"),
        ).collect(engine="streaming")
    except Exception as exc:
        reason = str(exc).strip().splitlines()[0][:300]
        return [f"The file could not be read to the end (damaged or malformed row): {reason}"], 0

    rows = int(result["__rows"][0])
    if rows == 0:
        return ["The file has a header but no data rows"], 0
    blank = int(result["__blank"][0] or 0)
    scientific = int(result["__scientific"][0] or 0)
    if blank / rows > MAX_BLANK_KEY_SHARE:
        errors.append(f"'{slot.key_column}' is blank in {blank:,} of {rows:,} rows")
    if scientific:
        errors.append(
            f"'{slot.key_column}' has {scientific:,} values in scientific notation "
            "(for example 9.02E+10). Excel damaged the IDs - export the file again.")
    return errors, rows


def _is_excel(path: Path) -> bool:
    return path.suffix.lower() in (".xlsx", ".xlsm")


def _validate_excel(slot: Slot, path: Path) -> tuple[list[str], int]:
    import openpyxl

    try:
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    except Exception as exc:
        return [f"This is not a readable .xlsx workbook: {exc}"], 0
    # services/retail_base.py reads the workbook's first sheet, so that is the
    # one that has to be right.
    sheet = slot.sheet
    try:
        if not sheet:
            sheet = wb.sheetnames[0]
        elif sheet not in wb.sheetnames:
            return [f"Sheet '{sheet}' not found. Sheets in this file: "
                    f"{', '.join(wb.sheetnames)}"], 0
        elif wb.sheetnames[0] != sheet:
            return [f"Sheet '{sheet}' must be the first sheet in the workbook"], 0
        first = next(wb[sheet].iter_rows(max_row=1, values_only=True), ())
        header = [str(c).strip() for c in first if c is not None]
    finally:
        wb.close()

    errors = _check_columns(header, slot.required)
    if errors:
        return errors, 0
    df = pd.read_excel(path, sheet_name=sheet, dtype=str,
                       usecols=lambda c: str(c).strip() == slot.key_column)
    rows = len(df)
    if rows == 0:
        return [f"Sheet '{sheet}' has no data rows"], 0
    blank = int((df.iloc[:, 0].fillna("").str.strip() == "").sum())
    if blank / rows > MAX_BLANK_KEY_SHARE:
        errors.append(f"'{slot.key_column}' is blank in {blank:,} of {rows:,} rows")
    return errors, rows


def _compare_with_current(slot: Slot, path: Path, rows: int) -> list[str]:
    """Non-blocking sanity checks against what is live now: a big jump in row
    count, or a file whose IDs barely overlap the current one (probably the
    wrong file, e.g. last cycle's or another report)."""
    current = targets(slot)[0]
    if not current.is_file():
        return []
    warnings: list[str] = []
    try:
        def ids_of(file: Path) -> set[str]:
            if _is_excel(file):
                col = pd.read_excel(file, dtype=str, usecols=lambda c: str(c).strip() == slot.key_column)
            else:
                col = pd.read_csv(file, dtype=str, encoding="utf-8-sig",
                                  usecols=lambda c: str(c).strip() == slot.key_column)
            s = col.iloc[:, 0].dropna().astype(str).str.strip().str.upper().str.replace(r"\.0$", "", regex=True)
            return set(s[s != ""])

        old_rows = (_scan(current).select(pl.len()).collect(engine="streaming").item()
                    if not _is_excel(current) else len(pd.read_excel(current, dtype=str, usecols=[0])))
        if old_rows and abs(rows - old_rows) / old_rows > ROW_CHANGE_WARNING:
            warnings.append(f"Row count changed a lot: {old_rows:,} now, {rows:,} in this file")

        new_ids, old_ids = ids_of(path), ids_of(current)
        own = len(new_ids & old_ids) / len(new_ids) if new_ids else 0.0
        if own < MIN_ID_OVERLAP:
            warnings.append(f"Only {own:.0%} of the IDs are in the current file - "
                            "check this is the right file")
    except Exception as exc:
        log.warning("[data-upload] comparison with current %s failed: %s", slot.id, exc)
        warnings.append("Could not compare this file with the current one")
    return warnings


def validate(slot: Slot, path: Path) -> dict:
    """{"errors": [...], "warnings": [...], "rows": n}. Any error means rejected."""
    try:
        errors, rows = (_validate_excel if _is_excel(path) else _validate_csv)(slot, path)
    except Exception as exc:
        log.error("[data-upload] validation of %s crashed: %s", slot.id, exc, exc_info=True)
        errors, rows = [f"Could not validate this file: {exc}"], 0
    warnings = [] if errors else _compare_with_current(slot, path, rows)
    return {"errors": errors, "warnings": warnings, "rows": rows}


# ── Receiving and staging ────────────────────────────────────────────────────

# One validation at a time: the files are large and the server is memory-bound.
_validation_lock = threading.Lock()
# Guards moving files around (accept, discard, publish).
_files_lock = threading.Lock()


def new_part_file(slot: Slot, filename: str) -> Path:
    """Check the name and return the temporary path to stream the upload into."""
    expected = targets(slot)[0].suffix.lower()
    if Path(filename).suffix.lower() != expected:
        raise UploadError(f"{slot.label} must be a {expected} file")
    folder = _staging_dir(slot)
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise UploadError(
            f"Cannot write to {folder.parent.name}/ ({exc.strerror}). Point config.toml's "
            "[files] paths at a writable folder such as manual_data/.", 500) from exc
    return folder / f"{slot.id}.{uuid.uuid4().hex}.part{expected}"


def accept(slot: Slot, part: Path, filename: str) -> dict:
    """Validate a fully received upload; keep it as pending only if it passes."""
    try:
        with _validation_lock:
            report = validate(slot, part)
        if report["errors"]:
            log.info("[data-upload] rejected %s for %s: %s", filename, slot.id, report["errors"])
            return {"accepted": False, **report}
        meta = {
            "original_name": filename,
            "size": part.stat().st_size,
            "rows": report["rows"],
            "warnings": report["warnings"],
            "uploaded_at": time.time(),
        }
        with _files_lock:
            os.replace(part, _pending_file(slot))
            _write_json(_pending_meta(slot), meta)
        log.info("[data-upload] accepted %s for %s (%d rows)", filename, slot.id, report["rows"])
        return {"accepted": True, **report}
    finally:
        part.unlink(missing_ok=True)


def discard(slot: Slot) -> None:
    with _files_lock:
        _pending_file(slot).unlink(missing_ok=True)
        _pending_meta(slot).unlink(missing_ok=True)


def _pending(slot: Slot) -> dict | None:
    return _read_json(_pending_meta(slot)) if _pending_file(slot).is_file() else None


def list_slots() -> list[dict]:
    out = []
    for slot in SLOTS:
        paths = targets(slot)
        if not paths:
            continue
        live = paths[0]
        stat = live.stat() if live.is_file() else None
        out.append({
            "id": slot.id,
            "label": slot.label,
            "config_keys": list(slot.config_keys),
            "file_name": live.name,
            "extension": live.suffix.lower(),
            "sheet": slot.sheet,
            "required_columns": list(slot.required),
            "current": {"size": stat.st_size, "modified": stat.st_mtime} if stat else None,
            "last_upload": _read_json(_published_meta(slot)),
            "pending": _pending(slot),
        })
    return out


# ── Publishing ───────────────────────────────────────────────────────────────

_refresh_state: dict = {"state": "idle", "started_at": None, "finished_at": None,
                        "message": "", "files": []}


def refresh_status() -> dict:
    from services.retail_base import _refresh_lock

    return {**_refresh_state, "reload_in_progress": _refresh_lock.locked()}


def _swap(operations: list[tuple[Path, Path]]) -> None:
    """Move each (source, target) into place, undoing all of them if one fails."""
    done: list[tuple[Path, Path, Path | None]] = []
    try:
        for source, target in operations:
            backup = None
            if target.is_file():
                backup = target.parent / "_backup" / target.name
                backup.parent.mkdir(exist_ok=True)
                os.replace(target, backup)
            done.append((source, target, backup))
            os.replace(source, target)
    except OSError:
        for source, target, backup in reversed(done):
            if not source.is_file() and target.is_file():
                os.replace(target, source)
            if backup and backup.is_file():
                os.replace(backup, target)
        raise


def publish(keep_previous: bool = False) -> dict:
    """Make every pending file live, then refresh the retail base in the background.

    `keep_previous` is accepted for the admin API's request shape and ignored:
    the retail backend keeps no "last month" list (only the MFI one did)."""
    from services.retail_base import _refresh_lock

    with _files_lock:
        ready = [(s, _pending(s)) for s in SLOTS if targets(s)]
        ready = [(s, meta) for s, meta in ready if meta]
        if not ready:
            raise UploadError("There are no validated files waiting to be published")
        # Never swap files while a refresh is reading them.
        if not _refresh_lock.acquire(blocking=False):
            raise UploadError("A data refresh is running. Publish again when it finishes.", 409)
        temporary: list[Path] = []
        try:
            operations: list[tuple[Path, Path]] = []
            for slot, _ in ready:
                first, *others = targets(slot)
                for target in others:      # a slot whose file is named by two config keys
                    copy = target.parent / f".copy.{uuid.uuid4().hex}.tmp"
                    temporary.append(copy)
                    shutil.copyfile(_pending_file(slot), copy)
                    operations.append((copy, target))
                operations.append((_pending_file(slot), first))

            _swap(operations)

            for slot, meta in ready:
                _write_json(_published_meta(slot), {**meta, "published_at": time.time()})
                _pending_meta(slot).unlink(missing_ok=True)
        except OSError as exc:
            log.error("[data-upload] publish failed, files restored: %s", exc, exc_info=True)
            raise UploadError(
                f"Could not replace the live files ({exc}). Nothing was changed. "
                "Close any program or download using them and try again.", 500) from exc
        finally:
            for path in temporary:
                path.unlink(missing_ok=True)
            _refresh_lock.release()

        names = [s.label for s, _ in ready]
        _refresh_state.update(state="running", started_at=time.time(), finished_at=None,
                              message="Refreshing dashboard data", files=names)

    log.info("[data-upload] published %s - starting retail base refresh", names)
    threading.Thread(target=_run_refresh, daemon=True).start()
    return refresh_status()


def _run_refresh() -> None:
    from services.retail_base import refresh_retail_base

    try:
        # wait=True: if a scheduled refresh slipped in first, queue behind it -
        # it may have read the old file, so this one must still run.
        published = refresh_retail_base(wait=True) is not None
    except Exception as exc:
        log.error("[data-upload] refresh crashed: %s", exc, exc_info=True)
        published = False
    _refresh_state.update(
        state="success" if published else "failed",
        finished_at=time.time(),
        message=("The dashboard now shows the new data" if published else
                 "The refresh failed, so the dashboard still shows the previous data. "
                 "Check the backend log. The replaced files are in the _backup folder."),
    )
