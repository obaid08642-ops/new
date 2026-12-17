#!/usr/bin/env python3
"""Local load harness (stdlib). Measures a LOCAL fixture server only unless
--url points at an isolated staging host. REFUSES known production hosts.
Reports req/s + p50/p95/p99 with units/conditions. This is NOT an app or
production measurement; CI reference remains 40 VU / 134 req/s in SLO,
single-process saturation ~215-220 req/s (container, seeded data)."""
import argparse, asyncio, statistics, sys, time
import urllib.request
BLOCKED = ("nabd.plus", "nabdahplus.com")
async def worker(url, n, lat, errs):
    loop = asyncio.get_event_loop()
    for _ in range(n):
        t0 = time.perf_counter()
        try:
            await loop.run_in_executor(None, lambda: urllib.request.urlopen(url, timeout=10).read())
            lat.append((time.perf_counter() - t0) * 1000)
        except Exception:
            errs.append(1)
async def main_async(url, vu, per):
    lat, errs = [], []
    t0 = time.perf_counter()
    await asyncio.gather(*[worker(url, per, lat, errs) for _ in range(vu)])
    dt = time.perf_counter() - t0
    lat.sort()
    def pct(p): return lat[min(len(lat) - 1, int(len(lat) * p))] if lat else 0
    print(f"url={url} VU={vu} req/VU={per} ok={len(lat)} err={len(errs)} "
          f"throughput={len(lat)/dt:.1f} req/s p50={pct(.5):.1f}ms p95={pct(.95):.1f}ms p99={pct(.99):.1f}ms wall={dt:.2f}s")
if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--url", required=True)
    ap.add_argument("--vu", type=int, default=10); ap.add_argument("--per", type=int, default=20)
    a = ap.parse_args()
    if any(h in a.url for h in BLOCKED):
        print("REFUSED: production host — load tests run on isolated staging only, never production"); sys.exit(2)
    asyncio.run(main_async(a.url, a.vu, a.per))
