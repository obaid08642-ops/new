#!/usr/bin/env python3
"""Validate Maestro flows: YAML parses + every id: exists in app source (text scan).
Usage: python3 tools/native/validate_flows.py [--root DIR] [--flows DIR]
       python3 tools/native/validate_flows.py --matrix OUT.csv [--root DIR]
Exit 1 on any missing id. Does NOT prove a device run."""
import argparse, csv, glob, os, re, sys
import yaml
def source_text(root):
    src = ""
    for rel in ["patient-app/app", "patient-app/src", "provider-app/src", "packages/ui-native/src"]:
        for dp, ds, fs in os.walk(os.path.join(root, rel)):
            ds[:] = [d for d in ds if d not in ("node_modules", "__tests__", ".expo")]
            for f in fs:
                if f.endswith((".tsx", ".ts")):
                    src += open(os.path.join(dp, f), errors="ignore").read()
    return src
def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".")
    ap.add_argument("--flows", default=None)
    ap.add_argument("--matrix", default=None)
    a = ap.parse_args(argv)
    flows = a.flows or os.path.join(a.root, "tools/native/flows")
    src = source_text(a.root)
    bad = 0
    asserted = set()
    for p in sorted(glob.glob(os.path.join(flows, "*.yaml"))):
        docs = list(yaml.safe_load_all(open(p, encoding="utf-8")))
        ids = re.findall(r'id:\s*"([^"]+)"', open(p, encoding="utf-8").read())
        asserted.update(ids)
        missing = [i for i in ids if i not in src]
        print(os.path.basename(p), "ids", len(ids), "missing", missing)
        bad += bool(missing) or not docs
    if a.matrix:
        rows = []
        base = os.path.join(a.root, "patient-app/app")
        for dp, ds, fs in os.walk(base):
            ds[:] = [d for d in ds if d != "node_modules"]
            for f in sorted(fs):
                if f.endswith(".tsx"):
                    rel = os.path.relpath(os.path.join(dp, f), base)
                    txt = open(os.path.join(dp, f), errors="ignore").read()
                    ids = re.findall(r'testID\s*=\s*"([^"]+)"', txt)
                    cov = "flow-asserted" if any(i in asserted for i in ids) else ("has-ids-no-flow" if ids else "NO-TESTID")
                    rows.append((rel, len(ids), cov))
        with open(a.matrix, "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh); w.writerow(["route", "testid_count", "coverage"]); w.writerows(sorted(rows))
        print(f"matrix {a.matrix}: {len(rows)} routes, {sum(1 for r in rows if r[2]=='NO-TESTID')} NO-TESTID")
    print("FLOW-VALIDATE", "FAIL" if bad else "PASS")
    return 1 if bad else 0
if __name__ == "__main__":
    sys.exit(main())
