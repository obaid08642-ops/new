#!/usr/bin/env python3
"""Phase 4 (open owner decisions) static state proof — items 44-49.

Read-only and secret-free: inspects the repository only. Phase 4 is not
buildable code — every item is an owner decision whose recommendation is
already written. The buildable half is proving, mechanically, that the
repo still matches the state each decision assumes, so the owner decides
on facts and nothing has silently shipped ahead of the decision:
insurer pages are not public/indexable (44, section H-1), Egypt is still
draft and doctor ratings sit behind a kill switch (45), guest conversion
exists and the approved WhatsApp channel is fail-closed without a provider (46), the AI checkout-session route
answers an honest 410 instead of a dead payment link (47), the provider
app carries the decided Nabd Doctor name (48). A green run does NOT make
any decision: gated != decided, merged != live.

Usage: python3 tools/ops/phase4_decisions.py [--root REPO]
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
    # 44: section H-1 insurer pages must not be public before the owner
    # decision + FRA licence numbers (item 35); the indexable allow-list
    # has no insurers segment.
    src = read(root, "patient-web/lib/seo/public-indexable.ts") or ""
    yield 44, "insurer pages not in public indexable allow-list", \
        bool(src) and "insurers" not in src, \
        "H-1 decision + FRA licences owed; display-only stands"
    # 45a: Egypt origin question is moot while EG stays draft/unserved.
    src = read(root, "backend/src/modules/markets/eg-market.seed.ts") or ""
    yield 45, "EG market still draft (H-2 origin decision not pre-empted)", \
        "status: 'draft'" in src, \
        "eg.nabd.plus vs .eg bridge is the owner call at activation"
    # 45b: doctor ratings/reviews are kill-switch gated, not hard-on.
    src = read(root, "backend/src/modules/ratings/ratings.module.ts") or ""
    yield 45, "ratings gated by reviews_enabled kill switch", \
        "assertOn('reviews_enabled')" in src, \
        "H-4 activation is the owner call; switch state is ops data"
    # 46: guest conversion endpoint exists; the missing piece is only the
    # verification channel for a brand-new phone number.
    src = read(root, "backend/src/modules/auth/auth.controller.ts") or ""
    yield 46, "convert-guest endpoint present", \
        "@Post('convert-guest')" in src, \
        "channel choice (SMS/WhatsApp/email proof/drop) is owner"
    src = read(root, "backend/src/modules/auth/otp-channel.ts") or ""
    yield 46, "approved WhatsApp OTP channel fail-closed without provider", \
        "otp_no_channel" in src and "empty until a provider is contracted" in src, \
        "provider account/adapter is the external remainder"
    # 47: AI-agent payment link must not dead-end or fake a checkout:
    # the route answers 410 and stores nothing until the owner approves
    # a redeem surface (bookings first, token link).
    src = read(root, "backend/src/modules/ai-commerce/ai-commerce.controller.ts") or ""
    yield 47, "ai checkout-session honest 410, no fake payment link", \
        "GoneException('ai_checkout_session_not_available_use_mcp_ordering_tools')" in src, \
        "token payment link launch needs explicit owner approval"
    # 48: decided provider name is in the app config; wider renaming is
    # not pre-empted by this check.
    src = read(root, "provider-app/app.json") or ""
    yield 48, "provider app name is Nabd Doctor", \
        '"name": "Nabd Doctor"' in src, \
        "icons are item 18 owner upload; wider rename is owner"
    # Owner half: named, never hidden, not repo-provable.
    for item, name in (
        (44, "H-1 public insurer pages decision (with item 35 licences)"),
        (45, "H-2 EG origin + H-4 ratings activation + description-word source"),
        (46, "WhatsApp OTP provider account/adapter (channel approved 2026-12-13)"),
        (47, "AI token payment-link approval (layers 2-3 break current rules)"),
        (49, "pregnancy style pick + SA->EG default flip timing + mobile tester tool"),
    ):
        yield item, name, True, "OWNER: no repo check can make this decision"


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
        print("phase4-decisions: %d static check(s) FAILED" % failed)
        return 1
    print("phase4-decisions: repo state matches every open decision's "
          "assumption; decisions themselves still owed (gated != decided)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
