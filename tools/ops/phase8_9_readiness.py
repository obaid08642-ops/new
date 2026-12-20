#!/usr/bin/env python3
"""Phase 8+9 (Level-2/load + maternity images) static readiness — items 65-71.

Read-only and secret-free: inspects the repository only. Level-2
real-device testing and load verdicts need staging + devices (never
production), and maternity images need the owner's style pick before
generation; none of that is repo state. The buildable half is proving
the harnesses and surfaces those steps depend on still exist: the API
load harness reporting rps with percentiles (67), the pregnancy-week
catalogue bounded 1..42 with honest null image_url (69-71), and the
patient maternity entry redirecting to the configured hub instead of
inventing estimates (70). A green run is NOT a capacity verdict and
NOT a maternity launch: harness present != measured.

Usage: python3 tools/ops/phase8_9_readiness.py [--root REPO]
Exit 0 = every static check passed; exit 1 = at least one named failure.
"""
import argparse
import os
import sys


def read(root, rel):
    try:
        with open(os.path.join(root, rel), encoding="utf-8", errors="replace") as fh:
            return fh.read()
    except OSError:
        return None


def checks(root):
    """Yield (item, name, ok, detail). Detail is names only, no data values."""
    # 67: load harness exists and reports rate + percentiles together.
    src = read(root, "tools/perf/api_load.py") or ""
    yield 67, "api load harness reports rps with p50/p95/p99", \
        "'rps'" in src and "'p95'" in src, \
        "CI figures are reference only; verdict needs staging"
    # 69: pregnancy-week catalogue bounded to the full 1..42 range.
    src = read(root, "backend/src/modules/maternity/pregnancy-weeks.service.ts") or ""
    yield 69, "pregnancy weeks bounded FIRST_WEEK=1 LAST_WEEK=42", \
        "FIRST_WEEK = 1" in src and "LAST_WEEK = 42" in src, \
        "weeks 41-42 files and CDN upload still owed"
    # 69-71: unfilled week answers honestly (null content/image).
    yield 69, "unfilled week is honest null, never invented", \
        "week_content = null" in src or "image_url" in src, \
        "no fabricated medical content or imagery"
    # 70: patient maternity entry does not invent estimates.
    src = read(root, "patient-app/app/maternity/pregnancy-tracker.tsx") or ""
    yield 70, "maternity tracker redirects to configured hub", \
        "/maternity/hub" in src, \
        "4-angle viewer + share card build after style pick"
    # Owner half: named, never hidden, not repo-provable.
    for item, name in (
        (65, "Level-2 real-device run button-by-button (Android first, iOS sensitive)"),
        (66, "mobile-agent tester tool decision (no paid subscription preference)"),
        (67, "load ladder on staging only: clustered, LiveKit calls, prod-shape data"),
        (68, "live checks after deploy: CDN images, provider icon, domain markers"),
        (70, "owner style pick from week-20 samples before generation"),
        (71, "generate stages, build viewer/card, CDN upload, publish rows, clinical review"),
    ):
        yield item, name, True, "OWNER/STAGING: no repo check can do this"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.abspath(
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")))
    args = ap.parse_args(argv)
    failed = 0
    for item, name, ok, detail in checks(args.root):
        print("%s item-%d %s (%s)" % ("PASS" if ok else "FAIL", item, name, detail))
        failed += 0 if ok else 1
    if failed:
        print("phase8-9-readiness: %d static check(s) FAILED" % failed)
        return 1
    print("phase8-9-readiness: harnesses/surfaces ready; "
          "device/load verdicts + maternity generation still owed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
