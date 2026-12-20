#!/usr/bin/env python3
"""Phase 6+7 (live SEO proof + stores/admin) static readiness — items 54-64.

Read-only and secret-free: inspects the repository only. Phase 6 is an
owner console session (13 live-proof items, all zero until measured)
and Phase 7 is store/admin operations; neither is buildable code. The
buildable half is proving the repo surfaces those sessions depend on
still exist and still fail closed honestly: robots + sitemap routes
and the discovery verifier (54-56), AASA/assetlinks answering 503
until APPLE_TEAM_ID / ANDROID_SHA256_FINGERPRINT are set in
production (57-58), the patient bundle budget unraised (62), and the
provider app carrying the decided Nabd Doctor name (59). A green run
does NOT prove indexing, citation, or store presence: built !=
measured, merged != live.

Usage: python3 tools/ops/phase6_7_readiness.py [--root REPO]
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
    # 54-56: discovery surfaces the owner session will verify live.
    src = read(root, "patient-web/app/robots.txt/route.ts") or ""
    yield 54, "robots route serves Sitemap line", \
        "Sitemap:" in src, "Search Console/Bing verification is owner session"
    src = read(root, "patient-web/app/sitemap.xml/route.ts") or ""
    yield 54, "sitemap route present", bool(src), \
        "index coverage is measured live, never claimed from code"
    src = read(root, "tools/seo/verify-discovery.mjs") or ""
    yield 54, "verify-discovery tool present", bool(src), \
        "live run against production is part of the owner session"
    # 57: AASA fails closed (503) until APPLE_TEAM_ID is set in prod.
    src = read(root, "patient-web/app/.well-known/apple-app-site-association/route.ts") or ""
    yield 57, "AASA 503 until APPLE_TEAM_ID set", \
        "APPLE_TEAM_ID" in src and "503" in src, \
        "production env value + live check are owner/ops"
    # 58: assetlinks fails closed until the Play fingerprint is set.
    src = read(root, "patient-web/app/.well-known/assetlinks.json/route.ts") or ""
    yield 58, "assetlinks 503 until ANDROID_SHA256_FINGERPRINT set", \
        "ANDROID_SHA256_FINGERPRINT" in src and "503" in src, \
        "fingerprint comes from Play Console, never fabricated"
    # 59: provider app carries the decided store name.
    src = read(root, "provider-app/app.json") or ""
    yield 59, "provider app name is Nabd Doctor", \
        '"name": "Nabd Doctor"' in src, "store upload itself is owner"
    # 62: patient bundle budget exactly the recorded ceiling.
    src = read(root, "patient-app/perf/bundle-budget.json") or ""
    yield 62, "bundle budget unraised at 15393070", \
        '"android_bundle_bytes": 15393070' in src, \
        "trim code/assets to fit; never raise to fit a slice"
    # Owner half: named, never hidden, not repo-provable.
    for item, name in (
        (54, "owner live-proof session: GSC/Bing/CWV/bot-fetch/AI citation/IndexNow"),
        (55, "medicine backfill before S4 deploy + workflow patches applied"),
        (59, "Play/App Store upload: listings, screenshots, health-data policies"),
        (60, "native review of bn/hi/ur/fil store listings"),
        (61, "safe-area check on real notch devices, both apps"),
        (63, "admin live ops: passkey enrolment, sub-admin grants, licence decisions"),
        (64, "admin Arabic-only this period (owner decision stands)"),
    ):
        yield item, name, True, "OWNER: no repo check can do this"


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
        print("phase6-7-readiness: %d static check(s) FAILED" % failed)
        return 1
    print("phase6-7-readiness: surfaces ready and fail-closed; "
          "live proof + store ops still owed (built != measured)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
