#!/usr/bin/env python3
"""Phase 5 (frozen money) reconciliation refresh proof — items 50-53.

Read-only and secret-free: inspects the repository only. No money code is
built here; the freeze stands until the reviewer unfreezes it. This tool
mechanically re-verifies, against the current tree, the anchors the
2026-12-13 reconciliation refresh rests on: the two closed items stay
closed (gateway exponent FP-B-01, cumulative refund cap F-LM-17), the
named open items are still open in code (reconciler limit F-EH-16,
Moyasar status enum F-LM-16, fixed platform fees FP-B-09, instant
consult not_charged A4-PAT-2, trusted transaction_id B5-H5, doubles
rounding rider), and Moyasar still fails closed in production without
a key (item 53). A green run does NOT unfreeze anything: reconciled
!= built, merged != live.

Usage: python3 tools/ops/phase5_frozen_money.py [--root REPO]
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
    payments = read(root, "backend/src/modules/payments/payments.module.ts") or ""
    moyasar = read(root, "backend/src/modules/moyasar/moyasar.module.ts") or ""
    # 51 closed: FP-B-01 gateway exponent conversion is in payments.
    yield 51, "FP-B-01 closed: gateway amounts use toMinor exponent", \
        "toMinor(" in payments, "closed by #3021; must not regress"
    # 51 closed: F-LM-17 cumulative refund cap states exist both paths.
    yield 51, "F-LM-17 closed: partially_refunded cap state both paths", \
        "partially_refunded" in payments and "partially_refunded" in moyasar, \
        "closed by SEC-4 #3009; must not regress"
    # 51 open: F-EH-16 reconciler still caps at 200 with no cursor.
    src = read(root, "backend/src/modules/durable-events/payment-events.reconciler.ts") or ""
    yield 51, "F-EH-16 still open: reconciler .limit(200)", \
        ".limit(200)" in src, "cursor paging owed after reviewer unfreeze"
    # 51 open: F-LM-16 Moyasar enum lacks canceled/expired/partially_refunded.
    yield 51, "F-LM-16 still open: Moyasar status enum narrow", \
        "enum: ['initiated', 'paid', 'failed', 'refunded', 'authorized']" in moyasar, \
        "cheapest reviewer-exception candidate (2-4h estimate)"
    # 51 open: FP-B-09 platform fees still hardcoded constants.
    src = read(root, "backend/src/modules/care/consultation-pricing.ts") or ""
    yield 51, "FP-B-09 still open: PLATFORM_FEES hardcoded", \
        "export const PLATFORM_FEES" in src, "admin config decision + build owed"
    # 51 open: A4-PAT-2 instant consult still never charged.
    src = read(root, "backend/src/modules/instant-consultation/instant-consultation.service.ts") or ""
    yield 51, "A4-PAT-2 still open: instant consult not_charged", \
        "payment_status: 'not_charged'" in src, "pricing/hold decision + build owed"
    # 51 open: B5-H5 mark-payment still trusts a supplied transaction_id.
    src = read(root, "backend/src/modules/unified-bookings/booking-ops.module.ts") or ""
    yield 51, "B5-H5 still open: transaction_id taken from body", \
        "set.transaction_id = body.transaction_id" in src, \
        "gateway verification owed after unfreeze"
    # 51 open: doubles rounding rider still present in refund paths.
    yield 51, "doubles rider still open: Math.round(x*100)/100 refunds", \
        ("Math.round(refundable * 100) / 100" in payments
         and "Math.round(refundable * 100) / 100" in moyasar), \
        "moves inside doubles slices, never alone"
    # 53: Moyasar fails closed in production without a key.
    yield 53, "Moyasar production fail-closed without key", \
        "payment_gateway_not_configured" in moyasar, \
        "live key verification is a deploy-session act, not repo state"
    # Owner/reviewer half: named, never hidden, not repo-provable.
    for item, name in (
        (50, "reviewer unfreeze/exception for any money build"),
        (52, "model constraints stand: no BNPL, no money wallet, insurance display-only"),
        (53, "Egypt gateway contract + Moyasar live keys + settlement contracts"),
    ):
        yield item, name, True, "OWNER/REVIEWER: no repo check can grant this"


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
        print("phase5-frozen-money: %d static check(s) FAILED" % failed)
        return 1
    print("phase5-frozen-money: reconciliation anchors hold; "
          "money build still frozen (reconciled != built)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
