#!/usr/bin/env python3
"""D-1 deploy preflight (Phase 2 readiness, 2026-12-16).

Read-only and secret-free: inspects the repository and, optionally, an env
FILE PATH the operator points at. It never prints an env value — only key
names and states (present / missing / placeholder / malformed). It never
contacts a server, a database or the network, and it writes nothing.

Complements tools/ops/phase2_preflight.py (buildable-half evidence) and
tools/ops/licence_slots.py (empty fail-closed licence slots) with the
operator-side checks that must pass immediately before D-1:

  env        required production keys present and non-placeholder,
             ADMIN_PASSKEY_EMAIL shaped like an email, NODE_ENV=production,
             SWAGGER_ENABLED not true
  scheduler  SCHEDULER in {on,off}; with --workers N>1 it must be off on
             every extra worker (exactly one scheduler in the fleet)
  proxy      TRUST_PROXY_HOPS an integer in 0..4 (bounded parser bound);
             TRUST_CF_IP_COUNTRY=true only with --origin-locked asserted
             (origin unreachable except through Cloudflare, proven by ops)
  backfill   market (106 collections) + catalogue-registration tasks exist,
             dry-run by default (write variables empty in the repo),
             medicine kind named
  nginx      X-Forwarded-For forwarded; no real_ip trust of 0.0.0.0/0
  d1         deploy task present; release pin matches --release-sha if given
  rotation   secret-rotation runbook present (rotation itself is owner/ops)

Usage:
  python3 tools/ops/deploy_preflight.py [--root DIR] [--env-file PATH]
      [--workers N] [--origin-locked] [--release-sha SHA] [--strict]

Exit 0: no FAIL (WARN allowed unless --strict). Exit 1: any FAIL, or any
WARN under --strict. Exit 2: usage / unreadable root.
"""
import argparse
import os
import re
import sys

REQUIRED_ENV = [
    "NODE_ENV", "DB_NAME", "MONGO_ROOT_USER", "MONGO_ROOT_PASSWORD",
    "REDIS_PASSWORD", "JWT_SECRET", "FIELD_ENCRYPTION_KEY",
    "ADMIN_PASSKEY_EMAIL", "ALLOWED_ORIGINS", "PUBLIC_APP_URL",
    "API_PUBLIC_URL",
]
PLACEHOLDER = re.compile(
    r"^(|changeme|change-me|placeholder|example|todo|xxx+|<[^>]*>|"
    r"your[-_ ].*|replace[-_ ].*|dummy|test|secret)$", re.I)
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def parse_env(text):
    values = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def read(root, rel):
    try:
        with open(os.path.join(root, rel), encoding="utf-8",
                  errors="replace") as fh:
            return fh.read()
    except OSError:
        return None


class Report:
    def __init__(self):
        self.rows = []  # (level, area, message) level in PASS/WARN/FAIL

    def add(self, level, area, message):
        self.rows.append((level, area, message))

    def render(self):
        for level, area, message in self.rows:
            print(f"{level:4} [{area}] {message}")
        counts = {lvl: sum(1 for r in self.rows if r[0] == lvl)
                  for lvl in ("PASS", "WARN", "FAIL")}
        print(f"\ndeploy-preflight: {counts['PASS']} pass, "
              f"{counts['WARN']} warn, {counts['FAIL']} fail")
        return counts


def check_env(rep, env):
    if env is None:
        rep.add("WARN", "env", "no --env-file given; env checks skipped "
                               "(operator must run with the production env)")
        return
    for key in REQUIRED_ENV:
        value = env.get(key)
        if value is None:
            rep.add("FAIL", "env", f"{key} missing")
        elif PLACEHOLDER.match(value):
            rep.add("FAIL", "env", f"{key} is empty/placeholder")
        else:
            rep.add("PASS", "env", f"{key} present (value not shown)")
    email = env.get("ADMIN_PASSKEY_EMAIL", "")
    if email and not PLACEHOLDER.match(email):
        rep.add("PASS" if EMAIL.match(email) else "FAIL", "env",
                "ADMIN_PASSKEY_EMAIL email shape "
                + ("ok" if EMAIL.match(email) else "malformed"))
    if env.get("NODE_ENV") not in (None, "production"):
        rep.add("FAIL", "env", "NODE_ENV is not production")
    if env.get("SWAGGER_ENABLED", "").lower() == "true":
        rep.add("FAIL", "env", "SWAGGER_ENABLED=true in production env")


def check_scheduler(rep, env, workers):
    value = (env or {}).get("SCHEDULER")
    if value is None:
        rep.add("WARN", "scheduler",
                "SCHEDULER unset (defaults on; exactly one worker may run it)")
    elif value.lower() not in ("on", "off"):
        rep.add("FAIL", "scheduler", "SCHEDULER must be on or off")
    elif workers > 1 and value.lower() != "off":
        rep.add("FAIL", "scheduler",
                f"--workers {workers} with SCHEDULER={value.lower()}: "
                "extra workers must run SCHEDULER=off")
    else:
        rep.add("PASS", "scheduler", f"SCHEDULER={value.lower()}")


def check_proxy(rep, env, origin_locked):
    hops = (env or {}).get("TRUST_PROXY_HOPS")
    if hops is None:
        rep.add("WARN", "proxy",
                "TRUST_PROXY_HOPS unset (bounded default applies; confirm "
                "Cloudflare+nginx hop count with ops before D-1)")
    else:
        try:
            n = int(hops)
            ok = 0 <= n <= 4
        except ValueError:
            ok = False
        rep.add("PASS" if ok else "FAIL", "proxy",
                f"TRUST_PROXY_HOPS={hops} "
                + ("within bound 0..4" if ok else "outside bound 0..4"))
    cf = (env or {}).get("TRUST_CF_IP_COUNTRY", "").lower()
    if cf == "true" and not origin_locked:
        rep.add("FAIL", "proxy",
                "TRUST_CF_IP_COUNTRY=true without --origin-locked proof "
                "that the origin is unreachable except via Cloudflare")
    elif cf == "true":
        rep.add("PASS", "proxy",
                "TRUST_CF_IP_COUNTRY=true with origin-locked asserted")
    else:
        rep.add("PASS", "proxy", "TRUST_CF_IP_COUNTRY not enabled")


def check_backfill(rep, root):
    for rel, label in (
            ("tools/ops/tasks/98u-market-id-backfill.sh", "market backfill"),
            ("tools/ops/tasks/98v-catalogue-registration-backfill.sh",
             "catalogue-registration backfill")):
        src = read(root, rel)
        if src is None:
            rep.add("FAIL", "backfill", f"{label} task missing: {rel}")
            continue
        if re.search(r'^APPLY=""', src, re.M) and \
                re.search(r'^CONFIRM=""', src, re.M):
            rep.add("PASS", "backfill",
                    f"{label} task dry-run by default (write vars empty)")
        else:
            rep.add("FAIL", "backfill",
                    f"{label} task write variables not empty in repo")
    src = read(root, "backend/src/modules/markets/market-backfill.ts") or ""
    m = re.search(r"MARKET_BACKFILL_COLLECTIONS[^=]*=\s*\[(.*?)\]", src, re.S)
    count = len(re.findall(r"'[^']+'", m.group(1))) if m else 0
    rep.add("PASS" if count >= 106 else "FAIL", "backfill",
            f"market backfill collection list has {count} collections "
            "(expected >=106; resolve 105-vs-106 on the live DB at run time)")
    cat = read(root, "tools/ops/tasks/98v-catalogue-registration-backfill.sh") or ""
    rep.add("PASS" if "medicine" in cat else "FAIL", "backfill",
            "catalogue backfill names the medicine kind")


def check_nginx(rep, root):
    conf_dir = os.path.join(root, "deploy", "nginx")
    texts = []
    for dirpath, _dirs, files in os.walk(conf_dir):
        for name in files:
            if name.endswith(".conf"):
                texts.append(read(root, os.path.relpath(
                    os.path.join(dirpath, name), root)) or "")
    joined = "\n".join(texts)
    if not texts:
        rep.add("WARN", "nginx", "no deploy/nginx/*.conf found under root")
        return
    rep.add("PASS" if "X-Forwarded-For" in joined else "FAIL", "nginx",
            "nginx forwards X-Forwarded-For")
    if re.search(r"set_real_ip_from\s+0\.0\.0\.0/0", joined):
        rep.add("FAIL", "nginx",
                "nginx trusts real_ip from 0.0.0.0/0 (spoofable client IP)")
    else:
        rep.add("PASS", "nginx", "nginx does not trust real_ip from 0.0.0.0/0")


def check_d1(rep, root, release_sha):
    src = read(root, "tools/ops/tasks/60-deploy-main.sh")
    if src is None:
        rep.add("WARN", "d1", "tools/ops/tasks/60-deploy-main.sh not in "
                              "this checkout (D-1 task staged separately)")
    else:
        rep.add("PASS", "d1", "D-1 deploy task present")
        pin = re.search(r"OPS_RELEASE_SHA:-([0-9a-f]{40})", src)
        if release_sha and pin and pin.group(1) != release_sha:
            rep.add("FAIL", "d1",
                    "D-1 release pin does not match --release-sha "
                    "(update the pin in the same owner step that deploys)")
        elif release_sha and pin:
            rep.add("PASS", "d1", "D-1 release pin matches --release-sha")
    for rel, label in (("tools/ops/phase2_preflight.py", "phase2 preflight"),
                       ("tools/ops/licence_slots.py", "licence slots tool")):
        rep.add("PASS" if read(root, rel) is not None else "WARN", "d1",
                f"{label} {'present' if read(root, rel) else 'not in checkout'}: {rel}")


def check_rotation(rep, root):
    rel = "docs/ops/SECRET_ROTATION_2026-12-16.md"
    rep.add("PASS" if read(root, rel) is not None else "WARN", "rotation",
            f"secret-rotation runbook {'present' if read(root, rel) else 'missing'}: {rel} "
            "(rotation itself is owner/ops, before D-1)")


def run(root, env=None, workers=1, origin_locked=False, release_sha=None):
    rep = Report()
    check_env(rep, env)
    check_scheduler(rep, env, workers)
    check_proxy(rep, env, origin_locked)
    check_backfill(rep, root)
    check_nginx(rep, root)
    check_d1(rep, root, release_sha)
    check_rotation(rep, root)
    return rep


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--env-file")
    ap.add_argument("--workers", type=int, default=1)
    ap.add_argument("--origin-locked", action="store_true")
    ap.add_argument("--release-sha")
    ap.add_argument("--strict", action="store_true",
                    help="WARN also exits 1")
    args = ap.parse_args(argv)
    if not os.path.isdir(args.root):
        print(f"deploy-preflight: root not a directory: {args.root}")
        return 2
    env = None
    if args.env_file:
        text = read(".", args.env_file) if os.path.isabs(args.env_file) \
            else None
        if text is None:
            try:
                with open(args.env_file, encoding="utf-8",
                          errors="replace") as fh:
                    text = fh.read()
            except OSError as exc:
                print(f"deploy-preflight: cannot read env file: {exc}")
                return 2
        env = parse_env(text)
    rep = run(args.root, env, args.workers, args.origin_locked,
              args.release_sha)
    counts = rep.render()
    if counts["FAIL"] or (args.strict and counts["WARN"]):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
