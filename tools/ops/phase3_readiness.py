#!/usr/bin/env python3
"""Phase 3 (Egypt/Saudi legal+data) static readiness — LAUNCH-INVENTORY items 33-43.

Read-only and secret-free: inspects the repository only. It proves the
*honest-gating* half of Phase 3 is in place — Egypt stays draft/unserved,
insurance is display-only with no coverage claim, provider licence review
exists before any patient visibility, the Cloudflare country header is
honoured only under an explicit ops flag, SFDA fields exist without being
fabricated — so the owner/lawyer/data half (10 EG legal gates, FRA licence
pull, catalogue licence + load, provider onboarding, entity/payment/tax,
activation flip, trust-page operator values, native/clinical reviews,
future-market decision) stays named and mechanical. A green run does NOT
claim any of that half has happened: merged != live, gated != launched.

Usage: python3 tools/ops/phase3_readiness.py [--root REPO]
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
    # 33/39: Egypt is registered draft/unserved; no public EG launch is
    # possible from the repo state alone (lawyer gates + owner flip owed).
    src = read(root, "backend/src/modules/markets/eg-market.seed.ts") or ""
    yield 33, "EG market status draft (unserved)", "status: 'draft'" in src, \
        "pilot/live flip is an owner decision after legal gates"
    # 35: insurance display-only, coverage never guaranteed in code.
    src = read(root, "backend/src/common/insurance-display.ts") or ""
    yield 35, "insurance display-only disclaimer travels with data", \
        "coverage_guaranteed: false;" in src and "coverage_guaranteed: false," in src and "insuranceDisplayOnly" in src, \
        "29 rows / 0 licence numbers: FRA pull is owner/lawyer"
    # 37: licence review machinery exists before providers are shown.
    yield 37, "licence-review module present", \
        read(root, "backend/src/common/licence-review.ts") is not None, \
        "operational approval of each provider is admin/owner"
    # 39: trusted-edge country honoured only under explicit ops flag.
    src = read(root, "backend/src/modules/markets/market-resolution.ts") or ""
    yield 39, "TRUST_CF_IP_COUNTRY opt-in gate", \
        "TRUST_CF_IP_COUNTRY !== 'yes'" in src, \
        "enable only after origin-unreachability is proven (ops)"
    # 40: SFDA price/source fields exist as optional, sourced-or-absent.
    src = read(root, "backend/src/modules/medicines/medicines.dto.ts") or ""
    yield 40, "SFDA price+source fields optional (absent stays absent)", \
        "sfda_price?" in src and "sfda_price_source?" in src, \
        "gap fill needs a documented source, never invented"
    # 41: market-scoped legal content machinery present on web.
    yield 41, "legal policy embedding present (patient-web)", \
        read(root, "patient-web/lib/legal/embedded-policies.ts") is not None, \
        "operator values + SA trust-page data are owner-supplied"
    # Owner/lawyer/human half: named, never hidden, not repo-provable.
    for item, name in (
        (33, "10 EG legal gates (lawyer written opinion before public EG page)"),
        (34, "EG location clean derivation (Phase 1 item 16 merged #3080; cutover owed)"),
        (36, "EG catalogue licence + ~30k load (importer Phase 1 item 17 merged #3080)"),
        (38, "EG entity/payment/tax (no gateway account; cash-first, Paymob candidate)"),
        (42, "native bn/hi/ur/fil review + clinical pregnancy-image review"),
        (43, "future markets section H-6 (owner decision, no build before EG/SA live proof)"),
    ):
        yield item, name, True, "OWNER/LEGAL/HUMAN: no repo check can prove this"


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
        print("phase3-readiness: %d static check(s) FAILED" % failed)
        return 1
    print("phase3-readiness: honest-gating checks passed; "
          "lawyer/owner/data half still owed (gated != launched)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
