#!/usr/bin/env python3
"""Nabd Plus Phase-6 live SEO/GEO/AEO proof — ONE owner session, 13 items.
Read-only GETs only. Never invents a pass: automated items PASS/FAIL from live
responses; account-bound items report MANUAL with exact owner steps.
Usage: python3 live_proof.py --base https://nabd.plus --api https://<api-host> --out report
       python3 live_proof.py --self-test   (local fixture, proves the harness itself)
"""
import argparse, json, re, sys, urllib.request, urllib.error
BOTS = ["GPTBot","OAI-SearchBot","ChatGPT-User","ClaudeBot","Claude-SearchBot","Claude-User",
        "PerplexityBot","Perplexity-User","Google-Extended","Googlebot","Bingbot"]
def fetch(url, ua="NabdLiveProof/1.0"):
    req = urllib.request.Request(url, headers={"User-Agent": ua})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, dict(r.headers), r.read(2_000_000).decode("utf-8", "ignore")
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), e.read(200_000).decode("utf-8", "ignore")
    except Exception as e:
        return 0, {}, f"ERROR {e}"
def item(n, name, status, evidence, owner_step=""):
    return {"n": n, "name": name, "status": status, "evidence": evidence, "owner_step": owner_step}
def run(base, api):
    base = base.rstrip("/"); R = []
    # 1 GSC (manual) + sitemap reachability (auto half)
    s, h, b = fetch(base + "/sitemap.xml")
    kids = re.findall(r"<loc>([^<]+)</loc>", b)
    R.append(item(1, "Google Search Console + sitemap + index coverage",
        "MANUAL" if s == 200 else "FAIL",
        f"sitemap.xml HTTP {s}, {len(kids)} child locs (auto half)",
        "GSC > Sitemaps: submit sitemap.xml; Pages: record indexed/not-indexed counts + reasons; screenshot."))
    R.append(item(2, "Bing Webmaster Tools", "MANUAL", "account-bound; no API key in repo",
        "Bing Webmaster > add site (import from GSC) > submit sitemap > record IndexNow + crawl stats."))
    s, h, b = fetch(base + "/robots.txt")
    blocked = []
    for group in re.split(r"\n\s*\n", b):
        agents = [a.strip() for a in re.findall(r"(?im)^User-agent:\s*(\S+)", group)]
        if re.search(r"(?im)^Disallow:\s*/\s*$", group):
            blocked += [bot for bot in BOTS if bot in agents]
    R.append(item(3, "robots.txt + AI-bot policy", "PASS" if s == 200 and not blocked else "FAIL",
        f"robots.txt HTTP {s}; fully-blocked named bots: {blocked or 'none'}"))
    # 4 bot-fetch sample from sitemap children
    pages = []
    for child in kids[:5]:
        st, hh, bb = fetch(child)
        pages += [u for u in re.findall(r"<loc>([^<]+)</loc>", bb) if not u.endswith(".xml")]
    sample = pages[:3] or [base + "/"]
    fails = []
    for url in sample:
        for bot in BOTS:
            st, hh, bb = fetch(url, ua=bot)
            if st != 200 or "noindex" in hh.get("X-Robots-Tag", ""):
                fails.append(f"{bot} {url} -> {st}")
    R.append(item(4, "Live bot-fetch (11 crawlers x sitemap sample)",
        "PASS" if not fails else "FAIL", f"{len(sample)} URLs x {len(BOTS)} bots; failures: {fails[:10] or 'none'}"))
    # 5 structured data on homepage + one sitemap URL
    sd = []
    for url in dict.fromkeys([base + "/"] + sample[:1]):
        st, hh, bb = fetch(url)
        types = re.findall(r'"@type"\s*:\s*"([^"]+)"', bb)
        sd.append(f"{url} HTTP {st} JSON-LD types={sorted(set(types))}")
    R.append(item(5, "Structured data on live pages", "PASS" if sd and all("types=[]" not in x and "HTTP 200" in x for x in sd) else "FAIL", "; ".join(sd),
        "Also paste 3 entity URLs into Google Rich Results Test; record warnings verbatim."))
    # 6 llms / discovery surfaces
    surf = {}
    for p in ["/llms.txt", "/llms-full.txt", "/ai.txt", "/.well-known/ai-catalog.json", "/.well-known/api-catalog",
              "/.well-known/apple-app-site-association", "/.well-known/assetlinks.json"]:
        st, hh, bb = fetch(base + p); surf[p] = st
    R.append(item(6, "verify-discovery surfaces (llms/well-known/AASA/assetlinks)",
        "PASS" if all(surf[p] == 200 for p in ("/llms.txt", "/llms-full.txt", "/.well-known/ai-catalog.json")) else "FAIL",
        json.dumps(surf) + " (AASA/assetlinks 503 = env values unset, fail-closed by design)"))
    # 7 IndexNow key file
    st, hh, bb = fetch(base + "/.well-known/indexnow-key.txt")
    R.append(item(7, "IndexNow live", "PASS" if st == 200 and len(bb.strip()) >= 8 else "FAIL",
        f"indexnow-key.txt HTTP {st}, key length {len(bb.strip())} (key itself not printed)",
        "Then trigger one governed catalogue decision and confirm Bing IndexNow log shows the submission."))
    # 8 count-pull (production counts) via API sitemap endpoints
    if api:
        fams = ["products-count", "doctors/ar", "facilities/ar", "articles/ar", "locations/ar"]
        got = {}
        for f in fams:
            st, hh, bb = fetch(api.rstrip("/") + "/public/sitemaps/" + f)
            got[f] = st
        R.append(item(8, "Production count-pull", "PASS" if all(v == 200 for v in got.values()) else "FAIL", json.dumps(got)))
    else:
        R.append(item(8, "Production count-pull", "MANUAL", "--api not given",
            "Re-run with --api https://<api-host> or: NABD_API_BASE_URL=... node tools/seo/count-pull.mjs"))
    # 9 CWV field (manual CrUX/GSC) + lab hint
    R.append(item(9, "Core Web Vitals (field)", "MANUAL", "field data lives in GSC/CrUX only",
        "GSC > Core Web Vitals: record mobile+desktop good/NI/poor URL counts; PageSpeed Insights on /, one doctor, one medicine URL; save JSON."))
    R.append(item(10, "Cloudflare AI Crawl Control", "MANUAL", "dashboard-only; can silently block despite robots.txt",
        "Cloudflare > AI Crawl Control: screenshot per-bot allow/block; must match item 3/4 results; fix mismatches there, not in robots.txt."))
    R.append(item(11, "AI citation first measurement (120-question set)", "MANUAL",
        "dataset: tools/seo/ai-prompt-set.json (committed)",
        "Run the fixed set on the 6 named engines; score the 8 protocol metrics; file raw answers + scores; baseline = this run, no trend claim."))
    R.append(item(12, "Crawler logs + analytics/attribution", "MANUAL", "server/analytics access",
        "7 days nginx/Cloudflare logs: hits per named bot + status mix; decide analytics tool + attribution model in writing before installing anything."))
    # 13 merchant feeds
    st, hh, bb = fetch(base + "/.well-known/ai-catalog.json")
    try: entries = len(json.loads(bb)) if st == 200 else 0
    except Exception: entries = 0
    R.append(item(13, "Merchant/product feeds delivery", "MANUAL",
        f"ai-catalog HTTP {st}, top-level entries {entries}; feed submission itself is account-bound, never auto-PASS",
        "Submit feed URLs in Google Merchant Center + Bing; record disapprovals verbatim; medicines policy check before any product listing."))
    return R
def self_test():
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            body = {"/sitemap.xml": "<sitemapindex><sitemap><loc>http://127.0.0.1:PORT/child.xml</loc></sitemap></sitemapindex>",
                    "/child.xml": "<urlset><url><loc>http://127.0.0.1:PORT/</loc></url></urlset>",
                    "/llms-full.txt": "# Nabd full\n", "/ai.txt": "# ai\n",
                    "/robots.txt": "User-agent: *\nAllow: /\n",
                    "/llms.txt": "# Nabd\n", "/.well-known/indexnow-key.txt": "fixture-value-not-a-key",
                    "/.well-known/ai-catalog.json": "{\"entries\":[1]}"}.get(self.path,
                    '<script type="application/ld+json">{"@type":"Organization"}</script>')
            self.send_response(200); self.send_header("Content-Type", "text/html"); self.end_headers()
            self.wfile.write(body.replace("PORT", str(self.server.server_port)).encode())
    srv = HTTPServer(("127.0.0.1", 0), H); port = srv.server_port
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    R = run(f"http://127.0.0.1:{port}", "")
    srv.shutdown()
    auto = [r for r in R if r["n"] in (3, 4, 5, 6, 7)]
    ok = all(r["status"] == "PASS" for r in auto) and len(R) == 13
    print(json.dumps(R, ensure_ascii=False, indent=1))
    print("SELF-TEST", "PASS" if ok else "FAIL", f"13 items, auto PASS {sum(r['status']=='PASS' for r in auto)}/{len(auto)}")
    return 0 if ok else 2
if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--base"); ap.add_argument("--api", default="")
    ap.add_argument("--out", default="live-proof-report"); ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test: sys.exit(self_test())
    if not a.base or not a.base.startswith("https://"):
        print("REFUSED: --base must be the live https origin (no localhost/production guessing)"); sys.exit(2)
    R = run(a.base, a.api)
    json.dump(R, open(a.out + ".json", "w"), ensure_ascii=False, indent=1)
    md = "# Phase-6 live proof\n\n" + "\n".join(
        f"{r['n']}. **{r['name']}** — {r['status']}: {r['evidence']}" + (f"\n   Owner: {r['owner_step']}" if r["owner_step"] else "") for r in R)
    open(a.out + ".md", "w").write(md + "\n")
    print(md)
