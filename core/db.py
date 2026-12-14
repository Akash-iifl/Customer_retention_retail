"""
Database access: the shared SQL Server engine.

SQL_connect_customer_retention (1).py owns the connection (3-second timeouts on
every layer, retry cooldown); its filename has spaces, so it is loaded with
importlib here once and re-exported. The retail backend only needs the engine:
services/retail_base.py runs its own Daily_Disbursement query on it.

The module's fetch_data_* functions are left alone for the one-off report
scripts at the repo root, which import the same file directly.
"""
from __future__ import annotations

import importlib.util
from pathlib import Path

_BASE = Path(__file__).parent.parent
_spec = importlib.util.spec_from_file_location("sql_connect", _BASE / "SQL_connect_customer_retention (1).py")
_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mod)

DatabaseBackend = _mod.DatabaseBackend


def get_engine():
    """The shared SQLAlchemy engine (raises if it can't be created)."""
    return DatabaseBackend.get_engine()
