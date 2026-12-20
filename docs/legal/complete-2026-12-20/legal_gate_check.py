#!/usr/bin/env python3
"""Legal launch gate: fail-closed check. No licence/entity/tax value may be
present without a recorded official source; Egypt must stay draft until
every Egypt gate has verified evidence. Pure stdlib, read-only."""
import json, sys
from pathlib import Path

PLACEHOLDERS = {"", "null", "none", "tbd", "placeholder", "xxx", "0000000000"}

def is_empty(v):
    return v is None or (isinstance(v, str) and v.strip().lower() in PLACEHOLDERS)

def check(state: dict) -> list[str]:
    errors = []
    for slot in state.get("slots", []):
        name, value, source = slot.get("name","?"), slot.get("value"), slot.get("source_url")
        if not is_empty(value) and not (source and str(source).startswith("https://")):
            errors.append(f"{name}: value present without official https source")
        if slot.get("required_for_launch") and is_empty(value):
            errors.append(f"{name}: required for launch but empty (fail-closed, launch blocked)")
    eg = state.get("egypt", {})
    if eg.get("status") != "draft":
        unverified = [g for g in eg.get("gates", []) if not g.get("verified_source_url")]
        if unverified:
            errors.append(f"egypt: status={eg.get('status')} but {len(unverified)} gates lack verified source")
    fra = state.get("fra_insurers", {})
    rows, verified = fra.get("rows", 0), fra.get("verified", 0)
    if verified > rows:
        errors.append("fra_insurers: verified exceeds rows")
    if fra.get("public_pages_open") and verified < rows:
        errors.append(f"fra_insurers: public pages open with only {verified}/{rows} verified")
    return errors

def main(argv):
    state = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
    errors = check(state)
    for e in errors:
        print("BLOCKED:", e)
    print(f"legal gate: {'BLOCKED ('+str(len(errors))+')' if errors else 'CLEAR'}")
    return 1 if errors else 0

if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
