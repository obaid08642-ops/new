#!/usr/bin/env python3
"""Static text-only evidence scanner for appendix conflicts 97-102.
Reads files, executes nothing from the repo. Usage: --root DIR (default .)."""
import argparse, json, os, re, sys
SKIP = {"node_modules", ".git", "dist", ".next", "coverage"}
PATTERNS = {
 "team_id_present": r"APPLE_TEAM_ID",
 "backfill_counts": r"\b10[56]\b[^\n]{0,40}(collection|backfill)",
 "insurance_licence_no": r"licence_no|license_no",
 "associatedDomains": r"associatedDomains",
 "android_fingerprint_env": r"ANDROID_SHA256_FINGERPRINT",
 "indexnow": r"IndexNow|indexnow",
 "verify_discovery": r"verify-discovery",
}
def scan(root):
    hits = {k: [] for k in PATTERNS}
    for dirpath, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP]
        for f in files:
            if not f.endswith((".md", ".ts", ".tsx", ".js", ".mjs", ".json", ".yaml", ".yml", ".py", ".txt")):
                continue
            p = os.path.join(dirpath, f)
            try:
                txt = open(p, encoding="utf-8", errors="ignore").read()
            except OSError:
                continue
            if len(txt) > 2_000_000:
                continue
            for k, pat in PATTERNS.items():
                for m in re.finditer(pat, txt):
                    hits[k].append(f"{os.path.relpath(p, root)}:{txt[:m.start()].count(chr(10)) + 1}")
                    if len(hits[k]) > 400:
                        break
    return {k: {"count": len(v), "sample": v[:25]} for k, v in hits.items()}
def main(argv=None):
    ap = argparse.ArgumentParser(); ap.add_argument("--root", default=".")
    a = ap.parse_args(argv)
    if not os.path.isdir(a.root):
        print(f"appendix-scan: root not a directory: {a.root}"); return 2
    print(json.dumps(scan(a.root), ensure_ascii=False, indent=1))
    return 0
if __name__ == "__main__":
    sys.exit(main())
