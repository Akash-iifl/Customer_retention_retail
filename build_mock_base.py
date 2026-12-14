"""
Write retention-dashboard/src/mock/mockBase.json: the bundled copy of the Retail
base that the dashboard falls back to when GET /api/retail-base can't be reached.

The live dashboard gets this data from the backend (services/retail_base.py,
refreshed every 15 min). This script runs the same build once, so the bundled
fallback can be refreshed before a frontend build. Inputs come from config.toml
([files] retail_preapproved / retail_disbursement_fallback) and .env (DB).

Run:  venv\\Scripts\\python.exe build_mock_base.py
"""
import json
from pathlib import Path

from services.retail_base import build_retail_base

OUTPUT_PATH = Path(__file__).parent / "retention-dashboard" / "src" / "mock" / "mockBase.json"


def main():
    base = build_retail_base()           # raises if it doesn't reconcile
    OUTPUT_PATH.write_text(json.dumps(base, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    m = base["meta"]
    print(f"Disbursements: {m['disbursement_source']}  ({m['disbursement_from']} -> {m['disbursement_to']})")
    for k, v in m["totals"].items():
        print(f"  {k:28} {v:>8,}")
    print(f"Reconciled. Wrote {OUTPUT_PATH} ({OUTPUT_PATH.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
