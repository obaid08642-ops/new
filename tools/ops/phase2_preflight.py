#!/usr/bin/env python3
"""Phase 2 (deploy/server) static preflight — LAUNCH-INVENTORY items 21-32.

Read-only and secret-free: it inspects the repository only, never the
server, never an env file, and prints check names + counts only. It proves
the *buildable* half of Phase 2 is in place (dry-run-by-default backfill
tasks, production passkey requirement, bounded trust-proxy hops, cluster
off by default, staging env isolation, derived.json tripwire headroom) so
the owner-run half (backfill applies, passkey registration, D-1 deploy,
secret rotation, index evidence, staging host, hop confirmation, 2FA,
cluster decision) is mechanical. It does NOT claim any of that owner half
has happened: merged != live, and a green preflight != deployed.

Usage: python3 tools/ops/phase2_preflight.py [--root REPO]
Exit 0 = every static check passed; exit 1 = at least one named failure.
"""
import argparse
import json
import os
import re
import sys

DERIVED_TRIPWIRE_BYTES = 2 * 1024 * 1024  # patient-web/tests/derived-registry-size.test.ts


def read(root, rel):
    try:
        with open(os.path.join(root, rel), encoding="utf-8", errors="replace") as fh:
            return fh.read()
    except OSError:
        return None


def checks(root):
    """Yield (item, name, ok, detail). Detail is counts/names only."""
    # 21/22: backfill ops tasks exist and are dry-run by default (every
    # write variable empty in the repo; the reviewer sets them per run).
    for item, rel in ((21, "tools/ops/tasks/98u-market-id-backfill.sh"),
                      (22, "tools/ops/tasks/98v-catalogue-registration-backfill.sh")):
        src = read(root, rel)
        if src is None:
            yield item, rel, False, "missing"
            continue
        armed = [v for v in ("APPLY", "CONFIRM", "ROLLBACK_RUN")
                  if not re.search(r'^%s=""$' % v, src, re.M)]
        yield item, rel + " dry-by-default", not armed, \
            "armed in repo: " + ",".join(armed) if armed else "write vars empty"
        yield item, rel + " backup-window gate", "03:00-05:00" in src, "gate text present"
    # 22: medicine kind is a named, one-kind-per-run scope.
    src = read(root, "tools/ops/tasks/98v-catalogue-registration-backfill.sh") or ""
    yield 22, "catalogue backfill names medicine kind", "medicine" in src, "kind listed"

    # 23: production refuses to boot without ADMIN_PASSKEY_EMAIL.
    src = read(root, "backend/src/config/env.validation.ts") or ""
    yield 23, "ADMIN_PASSKEY_EMAIL required in production", \
        "'ADMIN_PASSKEY_EMAIL'" in src and "missing required production" in src, "env validation"

    # 24: deploy path exists; the deploy itself is owner-run (not checked here).
    for rel in ("deploy/scripts/deploy.sh", "deploy/docker-compose.production.yml"):
        yield 24, rel + " present", read(root, rel) is not None, "owner runs D-1"

    # 28: trust-proxy hops are parsed through the bounded parser, not raw
    # parseInt (999/-5/"2abc" would make X-Forwarded-For client-spoofable
    # or collapse every client to the nginx address).
    main = read(root, "backend/src/main.ts") or ""
    yield 28, "main.ts uses bounded trust-proxy parser", \
        "parseTrustProxyHops" in main and "parseInt(process.env.TRUST_PROXY_HOPS" not in main, \
        "bounded 0..4, default 2"
    client_ip = read(root, "backend/src/common/client-ip.ts") or ""
    yield 28, "trust-proxy bound is explicit", "MAX_TRUST_PROXY_HOPS = 4" in client_ip, "max 4 hops"

    # 30: cluster off by default in production compose; switch defaults to 1.
    compose = read(root, "deploy/docker-compose.production.yml") or ""
    yield 30, "production compose keeps CLUSTER_MODE=false", \
        compose.count('CLUSTER_MODE: "false"') >= 2, \
        "%d services pinned off" % compose.count('CLUSTER_MODE: "false"')
    cluster = read(root, "backend/src/common/cluster-config.ts") or ""
    yield 30, "CLUSTER_WORKERS defaults to one process", \
        "defaults to 1" in cluster and "MAX_CLUSTER_WORKERS = 8" in cluster, "owner decision"

    # 30: SCHEDULER=off exists before a second worker can double-run cron
    # (deploy/SCALING.md step 3); boot validation refuses mistyped values.
    role_src = read(root, "backend/src/common/process-role.ts") or ""
    scaling = read(root, "deploy/SCALING.md") or ""
    yield 30, "SCHEDULER=off implemented for extra workers", \
        "schedulerEnabled" in role_src and "not yet implemented" not in scaling, \
        "one scheduler-on worker per fleet"

    # 27: staging override forces its own env file + APP_ENV, never prod env.
    staging = read(root, "deploy/docker-compose.staging.yml") or ""
    yield 27, "staging forces .env.staging only", \
        staging.count("!override [.env.staging]") >= 2 and ".env.production" not in staging.replace(
            "never copy .env.production", ""), \
        "%d services pinned" % staging.count("!override [.env.staging]")
    yield 27, "staging marks APP_ENV=staging", staging.count("APP_ENV: staging") >= 2, "backend+worker"

    # 31: derived.json stays far below the catalogue-scale tripwire; report
    # headroom + the linear projection the inventory cites, as counts only.
    path = os.path.join(root, "patient-web/lib/seo/keywords/derived.json")
    try:
        size = os.path.getsize(path)
        with open(path, encoding="utf-8") as fh:
            classes = len(json.load(fh).get("classes", []))
    except (OSError, ValueError):
        size, classes = -1, 0
    yield 31, "derived.json below tripwire", 0 < size <= DERIVED_TRIPWIRE_BYTES, \
        "%d bytes, %d classes, tripwire %d" % (size, classes, DERIVED_TRIPWIRE_BYTES)

    # 26: read-only index-usage evidence task exists (prod run is owner ops).
    src = read(root, "tools/ops/tasks/96v-index-usage.sh") or ""
    yield 26, "index-usage task is read-only", "$indexStats" in src and "nothing was dropped" in src, \
        "evidence only, no drop"

    # 25/29/32: no static proof exists or is claimed — named, not hidden.
    yield 25, "secret rotation", True, "OWNER/OPS: no repo check can prove rotation"
    yield 29, "GitHub 2FA", True, "OWNER: account setting, not in repo"
    yield 32, "ops-list reconciliation", True, "see docs/deploy/PHASE2_PREFLIGHT_2026-12-12.md"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.join(os.path.dirname(__file__), "..", ".."))
    args = ap.parse_args(argv)
    root = os.path.abspath(args.root)
    failed = 0
    for item, name, ok, detail in checks(root):
        print("%s item-%d %s (%s)" % ("PASS" if ok else "FAIL", item, name, detail))
        failed += 0 if ok else 1
    print("phase2-preflight: %s" % ("all static checks passed; owner-run half still owed (merged != live)"
                                    if not failed else "%d check(s) failed" % failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
