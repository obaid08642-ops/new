# Phase 2 preflight — deploy/server (LAUNCH-INVENTORY items 21–32)

Audited against `main` d58e6bc2ce on 2026-12-12. **Merged ≠ live:** nothing
below has been deployed, applied to a server, or proven live by this slice.
Static proof: `python3 tools/ops/phase2_preflight.py` (read-only,
secret-free, counts/names only; negative controls in
`tools/ops/tests/test_phase2_preflight.py`).

## Item by item: what exists, what the owner runs, in order

| # | Item | Already on main (buildable half) | Owner/ops half still owed |
|---|------|----------------------------------|---------------------------|
| 21 | Market backfill, 106 groups | `tools/ops/tasks/98u-market-id-backfill.sh` + `backend/src/scripts/market-backfill.ts`: dry-run by default, one collection per run, backup-freshness + 03:00–05:00 UTC window + memory gates, idempotent, rollback by run id, counts only | Reviewer sets `APPLY/COLLECTION/CONFIRM` per run on the server; dry-run PLAN first, then applies until PLAN shows no collection left. Hard blocker before any second-market movement |
| 22 | Catalogue-registration backfill (medicine) | `98v-catalogue-registration-backfill.sh` + script: same gates, one kind per run (`medicine` first) | Same per-kind applies; verify the medicine count from the PLAN/APPLIED lines before S4 publish, or Saudi SEO surfaces empty by design |
| 23 | `ADMIN_PASSKEY_EMAIL` + passkey | Production refuses to boot without it (`backend/src/config/env.validation.ts`, spec-pinned) | Set it in the production env (value never in repo/chat), register + confirm the production admin passkey |
| 24 | D-1 deploy | `deploy/scripts/deploy.sh`, production compose, release tooling present | Owner pushes the two deploy files, outside 03:00–05:00 UTC, updates the release pin, then live-marker verification. Until then every merged slice is unpublished |
| 25 | Secret rotation | SEC-2 removed the code paths; placeholder secrets are stripped at boot | Rotate R2 + staging passwords and the live-tools fallback accounts in their consoles; check every environment. No repo check can prove rotation — named, not hidden |
| 26 | Production index check (FP-A-26) | `96v-index-usage.sh` (read-only `$indexStats`, names/counters only, drops nothing) + `98t-pharmacy-indexes.sh` | Run on production over a normal-traffic window (ops counters reset on mongod restart); a drop is a separate owner-approved task |
| 27 | Staging isolation | Staging compose forces `.env.staging` only (`!override`) + `APP_ENV=staging` on backend/worker; preflight fails if it ever points at `.env.production` | Staging host/VPS, own secrets + DB name, never a production restore without the anonymising step (`docs/platform/R6-staging-stack.md`). Required before Level-2/load; never load-test production |
| 28 | Trusted proxy hops + admin sub-role reads | **Fixed here:** `parseTrustProxyHops` bounds `TRUST_PROXY_HOPS` to a plain integer 0–4 (default 2 = Cloudflare+nginx). Raw `parseInt` accepted `999`/`-5`/`2abc` — 999 trusts every `X-Forwarded-For` entry, making per-IP limits client-spoofable | Confirm the real Cloudflare+nginx hop count on the server before SEC-5 relies on it; grant read permissions to admin sub-roles or they 403 |
| 29 | GitHub 2FA | Annotations already name failing journeys without it | Owner enables 2FA to read full Actions job logs |
| 30 | Cluster decision | Off by default everywhere: compose pins `CLUSTER_MODE=false` (backend+worker), `CLUSTER_WORKERS` defaults to 1, RAM guard + role guard + websocket-only transports in `cluster-config.ts`; plan + 5 process-local states (presence, doctor queues, SSE subjects, step-up tokens, write-behind locks) in `docs/perf/CLUSTER_MODE.md` | RAM upgrade (≥4 GB free) + staging rehearsal with 2 workers checking those 5 states, then owner sets `CLUSTER_WORKERS=2`. Rollback = unset + recreate |
| 31 | `derived.json` at catalogue scale | 609,000 B / 10 classes today, deterministic regeneration (`tools/seo/derive-keywords.mjs`), 2 MiB tripwire test fails CI before silent ballooning; preflight reports size/headroom | Contract decision (CI/build generation or sharding, `docs/seo/KEYWORD_DATA_MODEL.md`) BEFORE runtime-class records (est. 51–114 MB at 21–30k) land in the committed file. Raising the tripwire is that decision, not a routine fix |
| 32 | Ops-list reconciliation | This table reconciles items 21–32 against main; the older 33-item ops file and 2026-12-04→07 decision lists predate the 10–12 Dec merge waves and must not be summed | Reconcile those lists item-by-item against main + live state before treating any entry as open or closed; undecided rows stay with the owner |

## Safe order for the owner session

1. `python3 tools/ops/phase2_preflight.py` green on the exact commit to deploy.
2. Item 23 env + passkey, item 28 hop count, item 25 rotation (consoles).
3. Item 21 dry-run PLAN → applies; item 22 `medicine` dry-run → apply → count verify.
4. Item 26 index evidence (read-only, any time outside the backup window).
5. Item 24 D-1 outside 03:00–05:00 UTC → live markers → only then call anything live.
6. Item 27 staging host → Level-2/load (Phase 8) → item 30 cluster rehearsal there.
