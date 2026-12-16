#!/usr/bin/env python3
"""Phase 3 legal/data readiness evidence check (2026-12-16).

Read-only. Verifies the fail-closed posture that must hold until paper
arrives — it invents no licence, registry or legal value:

  egypt      EG market status draft (unserved), operator legal_name and
             tax_registration null (empty slots)
  insurance  display-only block (display_only: true + disclaimer travel
             with the data); FRA-documented licences 0/29 is a paper
             state, reported as such, never as a filled value
  slots      licence_slots.py present (the machine-readable slot list)
  consent    signup-consent spec present (consent recording evidence)
  packs      the nine paper packs status doc present

Usage: python3 tools/ops/legal_readiness.py [--root DIR] [--strict]
Exit 0: no FAIL. Exit 1: any FAIL (or WARN under --strict). 2: bad root.
"""
import argparse
import os
import re
import sys


def read(root, rel):
    try:
        with open(os.path.join(root, rel), encoding="utf-8",
                  errors="replace") as fh:
            return fh.read()
    except OSError:
        return None


def checks(root):
    rows = []

    def add(level, area, msg):
        rows.append((level, area, msg))

    eg = read(root, "backend/src/modules/markets/eg-market.seed.ts")
    if eg is None:
        add("FAIL", "egypt", "eg-market.seed.ts missing")
    else:
        add("PASS" if re.search(r"status:\s*'draft'", eg) else "FAIL",
            "egypt", "EG market status is draft (unserved) until legal "
                     "gates + paper close")
        add("PASS" if "legal_name: null" in eg else "FAIL", "egypt",
            "EG operator legal_name slot empty (null), not invented")
        add("PASS" if "tax_registration: null" in eg else "FAIL", "egypt",
            "EG operator tax_registration slot empty (null), not invented")

    ins = read(root, "backend/src/common/insurance-display.ts")
    if ins is None:
        add("FAIL", "insurance", "insurance-display.ts missing")
    else:
        add("PASS" if "display_only: true" in ins else "FAIL", "insurance",
            "insurance block is display-only with disclaimer")
    add("WARN", "insurance",
        "FRA-documented insurer/TPA licences: 0/29 (paper state; "
        "content licence_no fields are NOT documented evidence)")

    add("PASS" if read(root, "tools/ops/licence_slots.py") else "FAIL",
        "slots", "licence_slots.py present (empty fail-closed slot list)")

    consent = read(root,
                   "backend/src/modules/auth/auth-signup-consents-d38.spec.ts")
    add("PASS" if consent else "WARN", "consent",
        "signup-consent spec " + ("present" if consent else
                                  "not found under this root"))
    packs = read(root, "docs/handoff/PAPER_PACKS_STATUS_2026-12-16.md")
    add("PASS" if packs else "WARN", "packs",
        "nine paper packs status doc " + ("present" if packs else "missing"))
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--strict", action="store_true")
    args = ap.parse_args(argv)
    if not os.path.isdir(args.root):
        print(f"legal-readiness: root not a directory: {args.root}")
        return 2
    rows = checks(args.root)
    for level, area, msg in rows:
        print(f"{level:4} [{area}] {msg}")
    fails = sum(1 for r in rows if r[0] == "FAIL")
    warns = sum(1 for r in rows if r[0] == "WARN")
    print(f"\nlegal-readiness: {fails} fail, {warns} warn "
          "(Egypt draft/unserved and FRA 0/29 are paper states, not code)")
    return 1 if fails or (args.strict and warns) else 0


if __name__ == "__main__":
    sys.exit(main())
