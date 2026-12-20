#!/usr/bin/env python3
"""Static store-readiness checker (Phase 7). Reads text/PNG headers only;
executes no repo code. Checks app.json identity + associatedDomains (4 hosts),
listing length limits (Apple title<=30, subtitle<=30, keywords<=100; Play
title<=30, short<=80, full<=4000), icon PNG dimensions, AASA/assetlinks route
presence. Android fingerprint is NEVER invented: absent = OWNER item.
Usage: python3 tools/ops/store_readiness.py [--root DIR] [--listings FILE]"""
import argparse, json, os, struct, sys
def png_size(p):
    try:
        with open(p, "rb") as f: head = f.read(24)
    except OSError:
        return None
    return struct.unpack(">II", head[16:24]) if head[:8] == b"\x89PNG\r\n\x1a\n" else None
def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".")
    ap.add_argument("--listings", default=None)
    a = ap.parse_args(argv)
    root = a.root
    listings_path = a.listings or os.path.join(root, "docs/aso/store-listings-2026-12-16.json")
    out, fail = [], 0
    listings = json.load(open(listings_path, encoding="utf-8"))
    for app, cfg in [("patient", "patient-app/app.json"), ("provider", "provider-app/app.json")]:
        e = json.load(open(os.path.join(root, cfg), encoding="utf-8")).get("expo", {})
        hosts = e.get("ios", {}).get("associatedDomains", [])
        out.append(f"{app}: name={e.get('name')} slug={e.get('slug')} version={e.get('version')} "
                   f"bundle={e.get('ios',{}).get('bundleIdentifier')} package={e.get('android',{}).get('package')} "
                   f"associatedDomains={hosts}")
        if len(hosts) != 4: fail += 1; out.append("  FAIL associatedDomains != 4 hosts")
        for lang, L in listings[app].items():
            lim = {"title": 30, "subtitle": 30, "short": 80, "full": 4000, "keywords": 100}
            bad = {k: len(v) for k, v in L.items() if len(v) > lim[k]}
            out.append(f"  {lang} lengths " + " ".join(f"{k}={len(v)}/{lim[k]}" for k, v in L.items()) + (f" FAIL {bad}" if bad else " OK"))
            fail += bool(bad)
        for icon in ["icon.png", "adaptive-icon.png", "notification-icon.png", "splash.png"]:
            p = os.path.join(root, cfg.split("/")[0], "assets", icon)
            out.append(f"  {icon}: {png_size(p) if os.path.exists(p) else 'MISSING'}")
            if not os.path.exists(p): fail += 1
    for rel in ["patient-web/app/.well-known/apple-app-site-association/route.ts",
                "patient-web/app/.well-known/assetlinks.json/route.ts", "docs/deeplinks/APP_LINKS.md"]:
        present = os.path.exists(os.path.join(root, rel))
        out.append(f"{rel}: {'present' if present else 'MISSING'}")
        if not present: fail += 1
    out.append("APPLE_TEAM_ID: value in repo docs (APP_LINKS.md); production env set = OWNER")
    out.append("ANDROID_SHA256_FINGERPRINT: absent from repo by design = OWNER (Play Console > App signing); never invented")
    out.append("Hosts app.nabd.plus + app.nabdahplus.com: no nginx server block in repo (APP_LINKS.md) = OWNER DNS/Cloudflare or remove from app.json")
    print("\n".join(out)); print("STORE-READINESS", "FAIL" if fail else "PASS (static layer only)")
    return 1 if fail else 0
if __name__ == "__main__": sys.exit(main())
