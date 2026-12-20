#!/usr/bin/env python3
"""Ordered, guarded backfill sequence for D-1 (Phase 2, items 21-22).

Prints the exact operator sequence — it executes NOTHING. The market
backfill stamps market_id/operator_id=SA on 110 unique collections (main
41450fbffb lists 111 entries incl. a duplicate 'radiologybookings'; this
tool dedupes preserving order), ONE collection
per approved ops run (tools/ops/tasks/98u-market-id-backfill.sh); the
catalogue-registration backfill runs one kind per run (98v), medicine
first (item 22 gates Saudi SEO surfaces). Every APPLY is preceded by its
dry run and followed by a PLAN re-check; rollback is by RUN_ID.

Usage:
  python3 tools/ops/backfill_sequence.py [--root DIR] [--kinds a,b,c]

Exit 0 always on success; 2 if the collection list cannot be read.
"""
import argparse
import os
import re
import sys

DEFAULT_KINDS = ["medicine", "lab_test", "radiology_service",
                 "nursing_service", "specialty"]


def collections(root):
    path = os.path.join(
        root, "backend/src/modules/markets/market-backfill.ts")
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            src = fh.read()
    except OSError:
        return []
    m = re.search(r"MARKET_BACKFILL_COLLECTIONS[^=]*=\s*\[(.*?)\]", src, re.S)
    cols = re.findall(r"'([^']+)'", m.group(1)) if m else []
    return list(dict.fromkeys(cols))  # dedupe, preserve order


def sequence(cols, kinds):
    lines = [
        "# D-1 backfill sequence — PRINT ONLY, nothing executed.",
        "# Preconditions (hard gates in 98u/98v): backend healthy and below",
        "# 80% memory, newest nightly dump from today (UTC) and >=50MB,",
        "# outside 03:00-05:00 UTC. One collection / one kind per run.",
        "",
        "## Step 0 — dry-run PLAN for everything (read-only)",
        "ops run 98u-market-id-backfill            # all vars empty = PLAN",
        "ops run 98v-catalogue-registration-backfill  # all vars empty = PLAN",
        "",
        f"## Step 1 — market backfill, {len(cols)} collections, one per run",
    ]
    for i, col in enumerate(cols, 1):
        lines.append(
            f"# {i}/{len(cols)} {col}: set in 98u APPLY=yes "
            f"COLLECTION={col} CONFIRM={col}; record RUN_ID; "
            "re-run empty for PLAN")
    lines += ["", "## Step 2 — catalogue registrations, medicine first"]
    for kind in kinds:
        lines.append(
            f"# kind={kind}: set in 98v APPLY=yes KIND={kind} "
            f"CONFIRM={kind}; record RUN_ID; verify count before S4 publish")
    lines += [
        "",
        "## Step 3 — verify",
        "# 98u empty run: PLAN shows no collection left with missing>0.",
        "# 98v empty run: PLAN empty for every kind.",
        "# Rollback any single run: ROLLBACK_RUN=<RUN_ID> (dry first, then",
        "# APPLY=yes CONFIRM=<RUN_ID>). Idempotent: re-runs change nothing.",
    ]
    return lines


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--kinds", default=",".join(DEFAULT_KINDS))
    args = ap.parse_args(argv)
    cols = collections(args.root)
    if not cols:
        print("backfill-sequence: cannot read MARKET_BACKFILL_COLLECTIONS "
              "under --root")
        return 2
    print("\n".join(sequence(cols, args.kinds.split(","))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
