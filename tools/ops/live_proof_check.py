#!/usr/bin/env python3
"""Live-proof HTTP checker for the Phase 6/7 discovery surfaces.

Static readiness (phase6_7_readiness.py) proves the routes exist in
the repo; it cannot prove a deployed origin answers correctly.
This read-only checker fetches the four public surfaces the owner
live-proof session depends on and validates status AND body shape:

  /robots.txt                              200 + a Sitemap: line
  /sitemap.xml                             200 + urlset/sitemapindex
  /.well-known/apple-app-site-association  200 + JSON applinks.details
  /.well-known/assetlinks.json             200 + JSON list, relation+target

Before production values exist, the two well-known routes fail
closed with 503 by design. Pass --allow-503-wellknown to report
that state as EXPECTED-503 instead of FAIL; it is never reported
as a pass, so a pre-launch run cannot be quoted as live proof.

No credentials, no writes, one GET per surface. Each line reports
status and elapsed milliseconds. Exit 0 = every surface passed
(or expected-503 where allowed); exit 1 = at least one FAIL.

Usage:
  python3 tools/ops/live_proof_check.py --base-url https://HOST
      [--allow-503-wellknown] [--timeout SECONDS] [--json]
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.request

SURFACES = (
    ("robots", "/robots.txt", False),
    ("sitemap", "/sitemap.xml", False),
    ("aasa", "/.well-known/apple-app-site-association", True),
    ("assetlinks", "/.well-known/assetlinks.json", True),
)


def validate(name, status, body):
    """Return (ok, detail) for one fetched surface."""
    if status != 200:
        return False, f"HTTP {status}, expected 200"
    text = body.decode("utf-8", "replace")
    if name == "robots":
        ok = any(line.strip().lower().startswith("sitemap:")
                 for line in text.splitlines())
        return ok, "Sitemap: line present" if ok else "no Sitemap: line"
    if name == "sitemap":
        ok = "<urlset" in text or "<sitemapindex" in text
        return ok, "urlset/sitemapindex present" if ok else "no urlset"
    try:
        data = json.loads(text)
    except ValueError:
        return False, "body is not JSON"
    if name == "aasa":
        details = (data.get("applinks") or {}).get("details") \
            if isinstance(data, dict) else None
        ok = isinstance(details, list) and bool(details)
        return ok, "applinks.details non-empty" if ok \
            else "applinks.details missing/empty"
    if name == "assetlinks":
        ok = isinstance(data, list) and bool(data) and all(
            isinstance(e, dict) and e.get("relation") and e.get("target")
            for e in data)
        return ok, "relation+target entries present" if ok \
            else "entries missing relation/target"
    return False, f"unknown surface {name}"


def fetch(url, timeout):
    """GET url; return (status, body_bytes). HTTP errors keep status."""
    req = urllib.request.Request(
        url, headers={"User-Agent": "nabd-live-proof-check/1"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read(1_000_000)
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(1_000_000)


def check(base_url, timeout=15.0, allow_503_wellknown=False,
          fetcher=fetch):
    """Return list of result dicts, one per surface, in order."""
    base = base_url.rstrip("/")
    results = []
    for name, path, wellknown in SURFACES:
        started = time.monotonic()
        try:
            status, body = fetcher(base + path, timeout)
        except Exception as exc:  # DNS/TLS/timeout: a FAIL, never a pass
            results.append({
                "surface": name, "path": path, "status": None,
                "verdict": "FAIL",
                "detail": f"fetch error: {type(exc).__name__}",
                "elapsed_ms": round((time.monotonic() - started) * 1000),
            })
            continue
        elapsed = round((time.monotonic() - started) * 1000)
        if wellknown and status == 503 and allow_503_wellknown:
            verdict, detail = "EXPECTED-503", \
                "fails closed until production value is set; not proof"
        else:
            ok, detail = validate(name, status, body)
            verdict = "PASS" if ok else "FAIL"
        results.append({
            "surface": name, "path": path, "status": status,
            "verdict": verdict, "detail": detail, "elapsed_ms": elapsed,
        })
    return results


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", required=True,
                    help="deployed origin, e.g. https://example.com")
    ap.add_argument("--allow-503-wellknown", action="store_true")
    ap.add_argument("--timeout", type=float, default=15.0)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)
    if not args.base_url.startswith(("https://", "http://")):
        print("FAIL --base-url must start with https:// or http://")
        return 2
    results = check(args.base_url, timeout=args.timeout,
                    allow_503_wellknown=args.allow_503_wellknown)
    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=2))
    else:
        for r in results:
            print(f"{r['verdict']:12s} {r['surface']:10s} "
                  f"status={r['status']} {r['elapsed_ms']}ms "
                  f"{r['path']} — {r['detail']}")
        passed = sum(r["verdict"] == "PASS" for r in results)
        print(f"live proof: {passed}/{len(results)} surfaces PASS"
              + (" (EXPECTED-503 is not a pass)"
                 if any(r["verdict"] == "EXPECTED-503" for r in results)
                 else ""))
    return 1 if any(r["verdict"] == "FAIL" for r in results) else 0


if __name__ == "__main__":
    sys.exit(main())
