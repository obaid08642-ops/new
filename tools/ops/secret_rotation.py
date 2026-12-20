#!/usr/bin/env python3
"""Secret-rotation inventory for D-1 (Phase 2, item 25).

Names only, never values. Reads deploy/.env.production.example (key names)
and classifies every secret-looking key by rotation urgency:

  rotate-before-d1   credentials that ever lived in git history, CI logs or
                     shared tooling accounts (SEC-2 class): rotate, then
                     deploy; old value must stop working
  rotate-at-d1       production-only secrets set for the first time at D-1
  owner-account      account-side rotation (R2, staging, live-tool
                     fallback accounts) — no repo action can prove it

The tool prints a checklist the operator ticks off; it cannot and does not
rotate anything, and it never reads a real env file.

Usage: python3 tools/ops/secret_rotation.py [--root DIR]
Exit 0 on success, 2 if the example env cannot be read.
"""
import argparse
import os
import re
import sys

SECRET_HINT = re.compile(
    r"(SECRET|PASSWORD|TOKEN|_KEY|PASSPHRASE|PRIVATE|CREDENTIAL|_PASS$)")
# Keys whose values have a history outside the production host (committed
# fallbacks / tooling accounts, SEC-2): rotation is a D-1 hard gate.
ROTATE_BEFORE_D1 = {
    "MONGO_ROOT_PASSWORD", "REDIS_PASSWORD", "JWT_SECRET",
    "FIELD_ENCRYPTION_KEY", "MEILI_MASTER_KEY", "BACKUP_REPORT_TOKEN",
    "METRICS_SCRAPE_TOKEN", "NABD_EDGE_STAMP_TOKEN",
    "NEXT_REVALIDATE_SECRET", "MOYASAR_WEBHOOK_SECRET",
}
OWNER_ACCOUNT = [
    "Cloudflare R2 access keys (rotate + revoke old)",
    "staging host passwords / SSH keys",
    "live-tool fallback account passwords (SEC-2 accounts, not just code)",
    "GitHub 2FA enrolment for the owner account (item 29)",
    "Telegram bot token if it was ever shared outside the vault",
]


def secret_keys(example_text):
    keys = []
    for line in example_text.splitlines():
        m = re.match(r"^([A-Z][A-Z0-9_]*)=", line.strip())
        if m and SECRET_HINT.search(m.group(1)):
            keys.append(m.group(1))
    return keys


def classify(key):
    if key in ROTATE_BEFORE_D1:
        return "rotate-before-d1"
    return "rotate-at-d1"


def checklist(keys):
    lines = ["# Secret rotation checklist — names only, tick on the server.",
             "# Rule: new value in the vault/env first, deploy, verify,",
             "# then revoke the old value. Never paste a value into git,",
             "# chat, or this checklist.", ""]
    for urgency in ("rotate-before-d1", "rotate-at-d1"):
        group = [k for k in keys if classify(k) == urgency]
        lines.append(f"## {urgency} ({len(group)} keys)")
        lines += [f"- [ ] {k}" for k in group] or ["- (none)"]
        lines.append("")
    lines.append(f"## owner-account ({len(OWNER_ACCOUNT)} items)")
    lines += [f"- [ ] {item}" for item in OWNER_ACCOUNT]
    lines += ["",
              "FIELD_ENCRYPTION_KEY rotation keeps the previous key in",
              "FIELD_ENCRYPTION_KEY_PREVIOUS until re-encryption completes;",
              "never rotate it without that slot populated."]
    return lines


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    args = ap.parse_args(argv)
    path = os.path.join(args.root, "deploy/.env.production.example")
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            text = fh.read()
    except OSError:
        print(f"secret-rotation: cannot read {path}")
        return 2
    print("\n".join(checklist(secret_keys(text))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
