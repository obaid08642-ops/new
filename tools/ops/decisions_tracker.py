#!/usr/bin/env python3
"""Track answers in the owner/lawyer decisions file, row by row.

The 2026-12-13 decisions file (docs/decisions/
OWNER_LAWYER_DECISIONS_2026-12-13.md) carries 54 rows: A owner,
B lawyer, C accountant, D reviewer, E data; each row is marked
blocking (launch-stopping) or deferrable, and the last column is
where the answer ("موافق" / "بديل: ...") is written. Until now
nobody could say mechanically how many blocking rows were still
unanswered. This read-only tool parses the table and reports
answered/unanswered per section and per marker, naming every
unanswered blocking row. It never edits the file and never treats
an empty answer cell as approval.

Usage:
  python3 tools/ops/decisions_tracker.py [--file PATH] [--json]
                                         [--strict]
Exit 0 normally; with --strict, exit 1 while any blocking row is
unanswered (usable as a launch gate). Exit 2 if no rows parse.
"""
import argparse
import json
import os
import re
import sys
from collections import Counter

BLOCKING = "⛔"
DEFERRABLE = "⏳"
ROW_RE = re.compile(r"^\|\s*([A-E])(\d+)\s+(⛔|⏳)\s*\|(.*)\|\s*$")
SECTIONS = {
    "A": "owner",
    "B": "lawyer",
    "C": "accountant",
    "D": "reviewer",
    "E": "data",
}
DEFAULT_FILE = os.path.join(
    "docs", "decisions", "OWNER_LAWYER_DECISIONS_2026-12-13.md")


def parse(text):
    """Return list of dicts: id, section, blocking, answered, answer.

    The answer is the last table cell; cells before it may contain
    '|' characters, so only the final split is trusted.
    """
    rows = []
    for line in text.splitlines():
        m = ROW_RE.match(line)
        if not m:
            continue
        section, number, marker, rest = m.groups()
        answer = rest.rsplit("|", 1)[-1].strip()
        rows.append({
            "id": f"{section}{number}",
            "section": section,
            "blocking": marker == BLOCKING,
            "answered": bool(answer),
            "answer": answer,
        })
    return rows


def summarise(rows):
    by_section = {}
    for section in sorted(SECTIONS):
        mine = [r for r in rows if r["section"] == section]
        if mine:
            by_section[section] = {
                "role": SECTIONS[section],
                "total": len(mine),
                "answered": sum(r["answered"] for r in mine),
                "blocking": sum(r["blocking"] for r in mine),
                "blocking_unanswered": [
                    r["id"] for r in mine
                    if r["blocking"] and not r["answered"]],
            }
    return {
        "total": len(rows),
        "answered": sum(r["answered"] for r in rows),
        "unanswered": sum(not r["answered"] for r in rows),
        "blocking_total": sum(r["blocking"] for r in rows),
        "blocking_unanswered": [
            r["id"] for r in rows if r["blocking"] and not r["answered"]],
        "deferrable_unanswered": [
            r["id"] for r in rows
            if not r["blocking"] and not r["answered"]],
        "duplicate_ids": sorted(
            i for i, n in Counter(r["id"] for r in rows).items() if n > 1),
        "by_section": by_section,
    }


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", default=DEFAULT_FILE)
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--strict", action="store_true",
                    help="exit 1 while any blocking row is unanswered")
    args = ap.parse_args(argv)
    try:
        with open(args.file, encoding="utf-8") as fh:
            rows = parse(fh.read())
    except OSError as exc:
        print(f"FAIL cannot read {args.file}: {exc.strerror or exc}")
        return 2
    if not rows:
        print(f"FAIL no decision rows parsed from {args.file}")
        return 2
    summary = summarise(rows)
    if args.json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        print(f"decisions: {summary['answered']}/{summary['total']} "
              f"answered, {summary['unanswered']} unanswered")
        for section, s in summary["by_section"].items():
            print(f"  {section} ({s['role']}): {s['answered']}/"
                  f"{s['total']} answered, {s['blocking']} blocking")
        print(f"blocking unanswered ({len(summary['blocking_unanswered'])}"
              f"/{summary['blocking_total']}): "
              + (", ".join(summary["blocking_unanswered"]) or "none"))
        print(f"deferrable unanswered "
              f"({len(summary['deferrable_unanswered'])}): "
              + (", ".join(summary["deferrable_unanswered"]) or "none"))
        if summary["duplicate_ids"]:
            print("FAIL duplicate row ids: "
                  + ", ".join(summary["duplicate_ids"]))
    if summary["duplicate_ids"]:
        return 1
    if args.strict and summary["blocking_unanswered"]:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
