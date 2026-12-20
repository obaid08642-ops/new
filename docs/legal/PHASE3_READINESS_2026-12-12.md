# Phase 3 readiness — Egypt/Saudi legal + data (items 33–43), 2026-12-12

Static, read-only companion: `python3 tools/ops/phase3_readiness.py`
(exit 0 = honest-gating checks pass; it proves nothing about the
lawyer/owner/data half). Phase 3 is **not** complete or live.

| Item | Repo state (re-verified vs main 57c42a9ed7 on 2026-12-13) | Owed by |
|---|---|---|
| 33 EG 10 legal gates | EG market `status: 'draft'` (unserved) in `eg-market.seed.ts`; no public EG page can launch from repo state | Lawyer written opinion (EG-L5 health-advertising 206/2017 hard gate first, PDPL, provider/facility licence, telemedicine, pharmacy/Rx, insurance, payment, tax/ETA, consumer, liability) |
| 34 EG locations | Clean derivation merged Phase 1 item 16 in #3080 (official core); legacy 3,395-node set unlicensed for clean launch | Legal attribution review + cutover |
| 35 EG insurance | Display-only in code: `coverage_guaranteed: false` + disclaimer key travel with data; 29 rows, 0/29 licence numbers | Owner/lawyer FRA pull + §H-1 decision (item 44) |
| 36 EG catalogue | Zero loaded of ~30,000 target; importer/taxonomy/OBF merged Phase 1 item 17 in #3080, synthetic-gated | Source licence (eg-drugs/EDA terms), then load/audit |
| 37 EG providers | `licence-review` machinery present; zero EG listings | Onboarding + admin approval per provider/facility |
| 38 EG entity/payment/tax | No gateway/entity/bank proof in repo | Owner: entity, tax card, cash-first then gateway (Paymob candidate), ETA |
| 39 EG activation | `TRUST_CF_IP_COUNTRY` honoured only when exactly `yes`; EG draft | Ops proof origin unreachable, `eg.nabd.plus` pilot, owner SA→EG default flip timing |
| 40 SA catalogue data | `sfda_price`/`sfda_price_source` optional fields — absent stays absent, never invented | Documented source fill per market |
| 41 SA trust-page operator values | Market-scoped legal embedding present (`patient-web/lib/legal/`) | Owner-supplied operator values; no invented EG text |
| 42 Human reviews | bn/hi/ur/fil are drafts; pregnancy images unreviewed clinically | Native reviewers + clinical review |
| 43 Future markets §H-6 | No build | Owner decision after EG/SA live proof |

Safe order when the lawyer/owner session happens: 33 opinion → 35/36
licences → 34 cutover + 36 load + 37 onboarding → 38 entity/payment →
39 pilot flip → 40/41 data fill → 42 reviews → 43 decision.
