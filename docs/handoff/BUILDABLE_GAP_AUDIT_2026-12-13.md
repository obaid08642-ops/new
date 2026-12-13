# Buildable-gap closure audit — 2026-12-13 (71 items / 54 decisions)

Base: `main` f034ba46a8 (#3090/#3091 merged). Parallel lanes at audit time:
decisions execution register (54/54 answered in its tracker), native CI
SEC-2 slice (#3092), licence-slot and paper lanes — none duplicated here.

## Candidates verified: already built (no rebuild)
- WhatsApp OTP guest conversion: `POST /auth/convert-guest` already refuses
  without OTP proof (`otp_required`, guest-takeover spec) and stores the
  canonical phone only with a verified-OTP marker; WhatsApp notification
  delivery is deferred/fail-closed without a provider. Remaining: provider
  contract/keys (external).
- AI-agent payment link: `POST /public/ai-commerce/checkout-session`
  honestly answers 410 and stores nothing; ordering goes through MCP tools
  returning real patient pages. A redeem/payment-link surface is money
  work — frozen, design belongs to the decisions lane, no code staged here.
- Deploy preflight/runbook: `tools/ops/phase2_preflight.py` (merged #3082)
  + PHASE2_PREFLIGHT doc. Extended in this PR with the SCHEDULER check.
- Live-proof tooling: `tools/ops/live_proof_check.py` + decisions tracker
  (merged #3090). Remaining: owner live session (external).
- Store listing assets/metadata: `patient-app/store-listing/` (eg, sa),
  `provider-app/store-listing/`, `docs/aso/listings.md`, listing tests.
  Remaining: store accounts, team id / SHA-256 fingerprint, uploads.
- Per-route cache headers: `cache-control.interceptor.ts`,
  `public-cache.decorator.ts`, redis-cache interceptor, route-cache-policy
  and catalogue-cache-wiring specs already pin public/private behaviour.

## Gap found and built in this PR
- `SCHEDULER=off` for cluster safety was documented as "not yet
  implemented" (deploy/SCALING.md step 3): a second worker for queue
  throughput would double-run every `@Cron`/`@Interval` job. Implemented:
  `schedulerEnabled()` gates ScheduleModule import only — queue consumers
  and background sync still register; production boot refuses mistyped
  `SCHEDULER`/`PROCESS_ROLE` values; phase-2 preflight now checks it.

## Remaining: external only
Owner/lawyer/accountant/reviewer/data decisions execution, licence slots
(empty, fail-closed), deploy + live proof, store uploads, maternity
zip/CDN upload + obstetric review + seed publish, apt workflow patch for
#3059, money unfreeze. No further buildable code gap identified without
duplicating a parallel lane.
