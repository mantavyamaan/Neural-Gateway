#!/usr/bin/env python3
"""
Standalone CLI to run the signal sync for all Neural Gateway models that came from OpenRouter.

Usage:
    python scripts/run_benchmark_sync.py

This script:
  1. Reads the public model pages on OpenRouter and HuggingFace.
  2. Adds what they say about each model's skills to its scores.
  3. Unlocks the models that something is known about (eligible_for_auto_route = True).
  4. Prints a final summary report.

The models and their benchmarks are loaded when the server starts (app/core/openrouter_sync.py).
"""

import sys
import os
import logging

# Allow running from project root
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

from app.core.database import init_db, get_all_models
from app.core.benchmark_sync import run_benchmark_sync


def main() -> None:
    print("\n" + "=" * 60)
    print("  Neural Gateway Signal Sync")
    print("=" * 60 + "\n")

    init_db()

    before = get_all_models()
    locked_before = sum(
        1 for m in before
        if not m.get("evidence", {}).get("eligible_for_auto_route", False)
    )
    unlocked_before = len(before) - locked_before

    print(f"Registry state BEFORE sync:")
    print(f"  Total models : {len(before)}")
    print(f"  Unlocked     : {unlocked_before}")
    print(f"  Locked       : {locked_before}\n")

    summary = run_benchmark_sync()

    after = get_all_models()
    locked_after = sum(
        1 for m in after
        if not m.get("evidence", {}).get("eligible_for_auto_route", False)
    )
    unlocked_after = len(after) - locked_after

    print("\n" + "=" * 60)
    print("  SYNC COMPLETE")
    print("=" * 60)
    print(f"  Status         : {summary.get('status', 'unknown')}")
    print(f"  Sources active : {summary.get('sources_active', 0)}/2")
    print(f"  Total models   : {summary.get('total_models', 0)}")
    print(f"  Unlocked now   : {summary.get('unlocked', 0)}")
    print(f"  No data found  : {summary.get('skipped_no_data', 0)}")
    print(f"\n  Registry state AFTER sync:")
    print(f"  Unlocked : {unlocked_after}")
    print(f"  Locked   : {locked_after}")
    net_gain = unlocked_after - unlocked_before
    print(f"  Net gain : +{net_gain} models now routing-eligible")
    print("=" * 60 + "\n")

    if summary.get("status") == "no_sources":
        print("WARNING: OpenRouter could not be reached.")
        print("Check your internet connection and try again.\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
