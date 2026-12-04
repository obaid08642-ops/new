# MASTER WORK LIST — Nabd Plus: the complete plan (presentation version for the lead/reviewer, coordinator #25, 2026-12-04)

---

## Preamble — for the reviewer

**What this document is.** This is the complete, single plan for everything that
remains on Nabd Plus, merged from every source so nothing is counted twice and
nothing is lost: (1) the original handoff programme and everything built under it in
the last hours, (2) all **128 findings** of the full-project audit, converted into the
fix programme's scoped slices, (3) the competitor-derived feature proposals from two
research rounds (Saudi/Gulf, then Egypt + global), and (4) every open decision and
ops/owner action. Every item appears **exactly once** as a canonical line, in a
phase; §10 (Overlap Map) collapses every cross-source duplicate into that one line.
Statuses were verified against the source files, not memory.

**What we ask of you.** Your opinion, suggestions and edits — this is a proposal for
discussion, not a fait accompli. In particular we want your call on:

- **Ordering inside the phases** — above all the market chain (Phase 2, §2A):
  M-01 → M-05 must land in that order, and our position is that **no second market
  takes real traffic before M-05**, whatever else looks ready.
- **The Phase 4 feature order** — it follows the competitor memos' leverage ranking
  (user value ÷ build size); if your priorities differ, re-rank it.
- **The decision items marked lead or joint** (Phase 5) — several phases are gated
  on single answers from that list; the EG launch-scope decision (DEC-EG) gates the
  longest build tail and should be answered first among them.
- The sensitive five PRs (#2844, #2849, #2851, #2852, #2853) sit in Phase 0; we
  know you read their full diffs before merging even when green — nothing in this
  plan assumes otherwise.

**Owner decisions already taken (not up for re-litigation here, recorded so the plan
is honest):**

- **Admin stays Arabic-only for this period** (owner, 2026-12-04 ~13:35) — audit
  finding B-1 is deliberate, not a defect; the admin-translation programme is moot
  (see Rejected, §11).
- **All development proposals are owner-approved** (owner, 2026-12-04 ~13:53) —
  every feature in Phase 4 is approved in principle and awaits only this discussion.
- **BNPL / instalments are owner-rejected** (owner, 2026-12-04 ~13:53) — removed
  from every plan stream; a single tombstone line remains in §11 so it is never
  re-proposed. (The **discount subscription** is a different product — a prepaid
  discount card, not credit — and stays, owner-approved, in Phase 4.)
- **Working discipline we are under:** at most 6 agent PRs open (pushes resume
  one-for-one as merges free slots, blockers first); no new money/payment PRs until
  main is green. That is why so much verified work sits staged locally in Phase 1
  instead of in PRs.

**Sources:** FINAL-REPORT-DRAFT.md · PR-BODIES.md (#1–#32) ·
audit/full/STAGED-BODIES-2.md (#33+) · PREP-C.md · OWNER_QUESTIONS.md · OPS-PREP.md ·
audit/FINDINGS-REGISTER.md (128 findings) · audit/full/FIX-PROGRAMME.md ·
audit/full/GAP-CLOSURE.md · audit/FIXES-ADDENDUM.md · audit/LOWFIX-RECORD.md ·
audit/full/PR-RECHECK.md · audit/PR-SNAPSHOT.md · audit/COMPETITOR-MEMO.md (round 1) ·
audit/full/G-COMPETITORS2.md (round 2) · DECISIONS-ADDENDUM.md.

**Status key:** MERGED · OPEN-PR · STAGED (built + gated locally, awaiting a push
slot) · IN-FLIGHT (a coordinator is building it now) · DONE-ON-MAIN (verified, no
action) · READY (scoped slice, free to stage) · LEAD-PICK (scoped; builds when the
lead picks the group) · FROZEN (money freeze / green-main gate) · DECISION (named
owner) · OPS (owner-approved run) · OWNER (owner-only) · APPROVED (owner-approved
feature, pending lead discussion) · BLOCKED (reason on the line) · RESOLVED
(decision taken) · REJECTED (owner decision — do not re-propose).

**Current repo state:** origin/main = `4c772648` (e6a8b22c + #2840/#2841/#2842/#2843
merged). 18 agent PRs open.

---

## Phase 0 — In review now

### 0A. Done: the four P0 merges (plus pre-handoff §5 work already on main)

| ID | Item | Status | Source |
|---|---|---|---|
| P0-BE | Dependency-audit fix, backend (within-major bumps) | MERGED #2840 | FINAL-REPORT lead orders |
| P0-PA | Dependency-audit fix, patient-app | MERGED #2841 | FINAL-REPORT lead orders |
| P0-PR | Dependency-audit fix, provider-app | MERGED #2842 | FINAL-REPORT lead orders |
| BLK2 | Live-gate mail rotation: Resend errors stored as `resend_http_<status>` | MERGED #2843 | FINAL-REPORT lead orders |
| S5-1..6 | §5 multi-country steps 1–6 (foundation, markets, backfills in code) | MERGED pre-handoff (#2761/#2765/#2766/#2769/#2778/#2784) | FINAL-REPORT §5 |
| S5-7 | §5 step 7 money M1–M6a | MERGED pre-handoff (#2782/#2789/#2792/#2794/#2795/#2797/#2798) | FINAL-REPORT §5 |

### 0B. The 18 open agent PRs (with the lead now)

| ID | Item | Status | Source |
|---|---|---|---|
| PR-2834 | §6.4 no-left-right slice 2 (supersedes #2829) | OPEN-PR | FINAL-REPORT §6.4 |
| PR-2835 | §6.4 admin alpha color-mix (supersedes #2832) | OPEN-PR | FINAL-REPORT §6.4 |
| PR-2836 | §6.4 admin globals foundation (supersedes #2828) | OPEN-PR | FINAL-REPORT §6.4 |
| PR-2837 | Handoff status docs (docs refresh folds in here) | OPEN-PR | FINAL-REPORT §9/PR-BODIES #6 |
| PR-2838 | §5 step 8 PR1: payment registry + SA golden tests | OPEN-PR (stack base) | FINAL-REPORT §5 |
| PR-2839 | §5 step 10: data-plane ADR | OPEN-PR | FINAL-REPORT §5 |
| PR-2844 | §3 B-2: step-up route list (22 @StepUp + pinning spec) ⚑ sensitive | OPEN-PR | FINAL-REPORT §3 |
| PR-2845 | §5 step 9: patient-app market config | OPEN-PR | FINAL-REPORT §5 |
| PR-2846 | §6.1 PR1: image-suggestions ConfirmDialog | OPEN-PR | FINAL-REPORT §6.1 |
| PR-2847 | §6.1 PR2: shortage-reports ConfirmDialog | OPEN-PR | FINAL-REPORT §6.1 |
| PR-2848 | §6.1 PR3: users-management ConfirmDialog | OPEN-PR | FINAL-REPORT §6.1 |
| PR-2849 | §3 B-3 Q95: medical-reports care-relationship ⚑ sensitive — registry fix IS on the branch (1a2d22ba, body disclosed); LOW fix is STAGED separately (STG-2849-LOW, Phase 1) | OPEN-PR | PR-RECHECK; LOWFIX-RECORD |
| PR-2850 | §7 A4 leftover: orphan SkinAnalysisDto removal | OPEN-PR | FINAL-REPORT §7 |
| PR-2851 | §5 step 8 PR2: verify/refund/webhook routing ⚑ (stacked on #2838) | OPEN-PR | FINAL-REPORT §5 |
| PR-2852 | §5 step 8 PR3: Moyasar market gate ⚑ (stacked on #2851) | OPEN-PR | FINAL-REPORT §5 |
| PR-2853 | §3 B-3 Q37: shared slot-overlap rule ⚑ sensitive | OPEN-PR | FINAL-REPORT §3 |
| PR-2854 | §3 B-3 Q38: notification flat read | OPEN-PR | FINAL-REPORT §3 |
| PR-2855 | §8 batch 1: admin tooling deps (jsdom/vitest/eslint) | OPEN-PR | FINAL-REPORT §8 |
| PR-OLD | Old lane PRs #2828/#2829/#2832 — superseded by #2836/#2834/#2835 | OPEN-PR (lead/owner to close) | FINAL-REPORT §6.4 |
| PR-2856 | Lead's own gitleaks-fixture PR (not ours — context for the Gitleaks main-red) | OPEN-PR (lead) | PR-RECHECK |

## Phase 1 — Ready to push (staged queue, in push order — blockers first)

Everything here is built and gated locally; each item pushes as one PR the moment a
slot frees (≤6 rule), in this order. FP = fix-programme slice; bodies #33+ are in
audit/full/STAGED-BODIES-2.md.

| ID | Item | Status | Source |
|---|---|---|---|
| STG-2849-LOW | #2849 LOW fix: Q95 fallback excludes CANCELLED lab/radiology bookings (commit c8e11c1b on branch head 64f2f1d505; 20/20 tests, tsc 0) — push waits for owner/lead go-ahead (reviewer mid-review) | STAGED | LOWFIX-RECORD |
| STG-16 | §8 batch-1 patient-web: vite 8 + vitest 5 (body corrected: pristine tsc = 0) | STAGED (body #16) | PR-BODIES #16 |
| STG-17 | §3 Q59 core: needs_info for medicine change requests (backend + admin) — **includes the route-role fix** (method-level @Roles + pinning spec; stage now 6 files) | STAGED (body #17, amended per FIXES-ADDENDUM §1) | PR-BODIES #17; FIXES-ADDENDUM |
| STG-18 | §9 Q-2 needs-review regeneration (42 slices) + Q-3 PROGRESS.md counts | STAGED (body #18) | PR-BODIES #18 |
| STG-28 | Pre-existing main defect: p3-provider-credential spec async fix (test-only) | STAGED (body #28) | PR-BODIES #28 |
| STG-25 | §3 Q59 patient-web: my-suggestions page (needs STG-17 first — its routes 403 without the route-role fix) | STAGED (body #25) | PR-BODIES #25 |
| STG-29 | §3 Q59 patient-app: my-suggestions UI (needs STG-17 first) | STAGED (body #29) | PR-BODIES #29 |
| STG-30 | §6.1 C-22: ordering context kept between screens (shared store) — standalone gate log now in the stage | STAGED (body #30) | PR-BODIES #30; FIXES-ADDENDUM §4 |
| STG-31 | §6.1 C-27: item-page address note links into the flow | STAGED (body #31) | PR-BODIES #31 |
| STG-32 | §6.1 C-17: instant-consult acceptance notifies the patient; waiting screen drops the 3 s poll | STAGED (body #32) | PR-BODIES #32 |
| STG-19 | §8 batch-2: uuid ^10 → ^11.1.1 (backend; NOT 14 — Jest/ESM proof; quote fresh boot summary at push) | STAGED (body #19) | PR-BODIES #19 |
| STG-20 | §8 batch-2: web-push → ^4.0.0 | STAGED (body #20) | PR-BODIES #20 |
| STG-21 | §8 batch-2: opossum → ^10.0.0 | STAGED (body #21) | PR-BODIES #21 |
| STG-22 | §8 batch-2: nest-winston → ^2.0.0 | STAGED (body #22) | PR-BODIES #22 |
| STG-23 | §8 batch-2: @simplewebauthn server ^14.1.0 + browser ^14.0.0 (pair, one PR) | STAGED (body #23) | PR-BODIES #23 |
| STG-26 | §8 batch-2: patient-web cookie → ^2.0.2 | STAGED (body #26) | PR-BODIES #26 |
| STG-27 | §8 batch-2: patient-web lucide-react → ^1.87.0 | STAGED (body #27) | PR-BODIES #27 |
| STG-NEXT | §8 security: patient-web next 16.4.2 → **16.4.6 exact pin** (advisory verdict: 16.4.2 IS in 7 live moderate GHSA ranges ≤16.4.4; gates green in full layout) — shares package.json with STG-16, lead sequences the two merges | STAGED (stage-b8-next) | FIXES-ADDENDUM §2; ADVISORY-VERDICT |
| STG-FP-A01 | FP A-01: impersonation write-block (H-1) — built + gated (52/52 + 18/18, tsc 0) | STAGED (body #33) | STAGED-BODIES-2 #33 |
| STG-FP-A02 | FP A-02: log hygiene pack (H-2, H-10) — built + gated (24/24, tsc 0) | STAGED (body #34) | STAGED-BODIES-2 #34 |
| STG-FP-A14 | FP A-14: dead backend pack (C-2, C-3, C-4) — built + gated (tsc/build 0, dtocheck 717/0); engagement module EXCLUDED → DEC-ENGAGE (Phase 5) | STAGED (body #35) | STAGED-BODIES-2 #35 |
| STG-FP-A24 | FP A-24: OrderingService.book() full compensation (D-5 high) — orphan reproduced failing before, 58/58 after | STAGED (body #36) | STAGED-BODIES-2 #36 |
| STG-FP-A25 | FP A-25: WebMCP tools call the backend origin (D-2 high) — vitest 6/6, tsc 0 | STAGED (body #37) | STAGED-BODIES-2 #37 |
| STG-FP-A09 | FP A-09: string fixes + ICU plural restore (B-8, B-5) — parity 0/0/0, coverage 100% | STAGED (body #38) | STAGED-BODIES-2 #38 |
| STG-FP-A10 | FP A-10: provider literal zeroing, baseline 4→0 (B-9) — built + gated (gate at 0, parity 0/0/0, jest 19/19) | STAGED (body #39) | STAGED-BODIES-2 #39 |
| STG-FP-A03 | FP A-03: auth edge pack (H-3, H-4, H-14) — stage built by coordinator #24; body #40 being finalised | IN-FLIGHT (body #40) | STAGED-BODIES-2 (batch 2) |
| STG-FP-A04 | FP A-04: impersonation revoke ownership + passkey-email fallback removal (H-16, H-15) | IN-FLIGHT (coordinator #24) | FIX-PROGRAMME §3 #9 |
| STG-FP-A22 | FP A-22: delete duplicate AvailabilityPulseScreen (A-3) | IN-FLIGHT (coordinator #24) | FIX-PROGRAMME §3 #10 |
| STG-FP-A15 | FP A-15: delete patient-app dead second data architecture, 14 files (C-5) | IN-FLIGHT (coordinator #24) | FIX-PROGRAMME §3 #11 |
| STG-FP-A06 | FP A-06: audit-log redaction extension (H-9) — before FP-A-38 | IN-FLIGHT (coordinator #24) | FIX-PROGRAMME §3 #12 |
| STG-FP-A32 | FP A-32: reviews moderation admin page (E-1 high) | IN-FLIGHT (coordinator #24) | FIX-PROGRAMME §3 #13 |
| STG-FP-A26 | FP A-26: index pack — family_members + patient_profiles.user_id unique (D-6) | IN-FLIGHT (coordinator #24) | FIX-PROGRAMME §3 #14 |
| STG-FP-A11 | FP A-11: inline Filipino dictionary translation + gate (B-2) | IN-FLIGHT (coordinator #24) | FIX-PROGRAMME §3 #15 |
| STG-24-REDIS | §8 batch-2: patient-web redis 4.7.1 → 6 — researched, NOT staged (v5/v6 API breaks cache-handler; needs redesign + live-Redis verification) | BLOCKED (evidence in body #24) | PR-BODIES #24 |

## Phase 2 — Fix programme, free slices (class a: non-money, scoped — stage as slots allow)

Source for every line: audit/full/FIX-PROGRAMME.md §1/§3. "Covers" = audit finding IDs.

### 2A. The market-stamping chain (D-3) — explicit order; no second market takes real traffic before M-05 lands

Prerequisite: the step-8 stack (PR-2838 → PR-2851 → PR-2852, Phase 0) merges first.
Each slice is buildable now (class a); they merge in this order, each family's
cross-market fixture spec proving the previous step holds.

| ID | Item (covers) | Status | Source |
|---|---|---|---|
| FP-M-01 | Market chain 1: market_id stamping infrastructure + unstamped-write spec (D-3 part 1; wires market-scope.ts) | READY (build-ahead; merge order fixed) | FIX-PROGRAMME §2.2 |
| FP-M-02 | Market chain 2: filters, catalogue + markets family (D-3 part 2) — after M-01 | READY | FIX-PROGRAMME |
| FP-M-03 | Market chain 3: filters, orders/bookings family (D-3 part 3) — after M-01 | READY | FIX-PROGRAMME |
| FP-M-04 | Market chain 4: filters, pharmacy family (D-3 part 4) — after M-01 | READY | FIX-PROGRAMME |
| FP-M-05 | Market chain 5: filters, admin/report aggregations (D-3 part 5; E-2/F-9 backend half) — after M-01. **No second market takes real traffic before this lands** | READY | FIX-PROGRAMME |
| FP-M-06 | Admin market console + switcher (E-2, F-9 FE half) — splits M-06a endpoints / M-06b page; after M-05 | READY | FIX-PROGRAMME |
| FP-M-07 | Provider-app market client + x-market headers both apps (F-11 residual) — after PR-2845 merges | READY | FIX-PROGRAMME |
| FP-M-08 | Trim supportedCountries to served markets (F-2) — after M-07 | READY | FIX-PROGRAMME |
| FP-M-09 | BH seed pack: locations + catalogue registrations (F-15 BH half) — after M-01 | READY | FIX-PROGRAMME |

### 2B. Remaining free slices (A-05…A-51 not already in Phase 1)

| ID | Item (covers) | Status | Source |
|---|---|---|---|
| FP-A-05 | Upload inspection pack: AI multipart + provider image + /storage purpose (H-5, H-7, H-8) | READY | FIX-PROGRAMME |
| FP-A-07 | LiveKit webhook honest codes 503/401 (+H-13 startup-warning rider) (H-11) | READY | FIX-PROGRAMME |
| FP-A-08 | Backup env example BACKUP_REQUIRE_ENCRYPTION=1 (H-12) | READY | FIX-PROGRAMME |
| FP-A-12 | Currency rendering consistency + placeholder normalisation (B-6, B-7) | READY | FIX-PROGRAMME |
| FP-A-13 | Phase-5 auto-dictionary review: تطبيق error class, 6 languages (B-3) | READY | FIX-PROGRAMME |
| FP-A-16 | Dead generated/component files deletion (C-8, C-9) | READY | FIX-PROGRAMME |
| FP-A-17 | Test-only files wire-or-delete, backend + patient-web (C-6 part; market-scope.ts EXCLUDED → FP-M-01) | READY | FIX-PROGRAMME |
| FP-A-18 | Test-only files wire-or-delete, native apps (C-6 part) | READY | FIX-PROGRAMME |
| FP-A-19 | Archive AI-era residue: codemod scripts + root working papers (C-10, C-12) | READY | FIX-PROGRAMME |
| FP-A-20 | Test fakes out of production source (C-14) | READY | FIX-PROGRAMME |
| FP-A-21 | packages/ui conformance module: wire in or delete (C-13) | READY | FIX-PROGRAMME |
| FP-A-23 | knip in CI, report-only, per-app configs (C-15) — after A-14/A-15/A-16 | READY | FIX-PROGRAMME |
| FP-A-27 | One index manifest in CI + autoIndex pinned (D-7) — after FP-A-26 | READY | FIX-PROGRAMME |
| FP-A-28 | N+1 batching, admin side (D-8 part) | READY | FIX-PROGRAMME |
| FP-A-29 | N+1 batching, commerce/care side (D-8 part) | READY | FIX-PROGRAMME |
| FP-A-30 | Error-envelope phase 1: codedError() + convert ok:false/{error} handlers (D-9) | READY | FIX-PROGRAMME |
| FP-A-31 | Route/client contract check as CI job (D-1 proposal) | READY (optional) | FIX-PROGRAMME |
| FP-A-33 | Support CRM core: internal notes + SLA fields + assignee/SLA UI (E-5) | READY | FIX-PROGRAMME |
| FP-A-34 | CRM 360 degraded flags instead of silent empties (E-7) | READY | FIX-PROGRAMME |
| FP-A-35 | Provider-360 endpoint + page (E-9 part 1) | READY | FIX-PROGRAMME |
| FP-A-36 | Patient-tag management on CRM detail (E-9 part 2) — after FP-A-34 | READY | FIX-PROGRAMME |
| FP-A-37 | Audit coverage spec for admin write routes (E-6 part 1) | READY | FIX-PROGRAMME |
| FP-A-38 | Default-on auditing for admin writes (E-6 part 2) — after FP-A-37 + FP-A-06 | READY | FIX-PROGRAMME |
| FP-A-39 | Admin exports pack: users/providers/tickets CSV (E-14) | READY | FIX-PROGRAMME |
| FP-A-40 | Security tunables read-only display in security.tsx (E-13 phase 1) | READY | FIX-PROGRAMME |
| FP-A-41 | Scheduled reports format choice in the form (E-16) | READY | FIX-PROGRAMME |
| FP-A-42 | B2B approvals linkage confirm/card (E-15) | READY | FIX-PROGRAMME |
| FP-A-43 | Merge the two pharmacy price-review queues (A-4) | READY | FIX-PROGRAMME |
| FP-A-44 | Duplicate entity surfaces: coupons/articles/commissions one-writer (E-10) — after FP-A-43 | READY | FIX-PROGRAMME |
| FP-A-45 | Timezone threading, backend market-time (F-8, F-7 backend half) | READY | FIX-PROGRAMME |
| FP-A-46 | Timezone, clients read fetched market timezone (F-7 client half) — after FP-A-45 | READY | FIX-PROGRAMME |
| FP-A-47 | Emergency numbers per market + client reads config (F-13) | READY | FIX-PROGRAMME |
| FP-A-48 | Legal policies gain market dimension, backend (F-5 backend half; texts = OPS-E-10) | READY | FIX-PROGRAMME |
| FP-A-49 | Per-market holiday calendar in MarketConfig (F-17) | READY | FIX-PROGRAMME |
| FP-A-50 | F-19 four verification reads, verdicts only (F-19) | READY | FIX-PROGRAMME |
| FP-A-51 | Verification pack residual: 4-screen states pass + web-lib extraction (A-11, A-12) — the A-10/dtocheck half was CLOSED by GAP-CLOSURE (b): 718 DTO routes, 0 mismatches | READY (reduced) | FIX-PROGRAMME; GAP-CLOSURE |

### 2C. B-6 group slices (scoped + inventoried; DEC-B6PICK in Phase 5 gates the start)

| ID | Item | Status | Source |
|---|---|---|---|
| FP-D-01 | B-6 m6 read-model joins pack (names on order/booking views, accepted_by, alternative-provider name) | LEAD-PICK | FIX-PROGRAMME D-01 |
| FP-D-02 | B-6 m6 small reads pack (group-siblings, earliest_slot, slug match, patient filter, nursing DTO, ASAP stages, nearby count) | LEAD-PICK | FIX-PROGRAMME D-02 |
| FP-D-03 | B-6 doctor alignment slice: client mappers read the backend's actual shapes (8 PARTIALs, one slice) | LEAD-PICK | FIX-PROGRAMME D-03 |
| FP-D-04 | B-6 doctor list-wait fill (batched) — after FP-D-03 or standalone after it | LEAD-PICK | FIX-PROGRAMME D-04 |
| FP-D-05 | B-6 parity small gaps: med-i18n DTO fields + radiology centres count | LEAD-PICK | FIX-PROGRAMME D-05 |

## Phase 3 — Money-frozen (starts when main is green + the lead lifts the freeze; R11 order preserved)

| ID | Item (covers) | Status | Source |
|---|---|---|---|
| FP-B-01 | **M6 gateway conversions**: all gateways via toMinor(amount, currency); intent currency from txn (F-3 critical, D-4 a/b/c/e) — the M6 build itself; needs PR-2838 merged | FROZEN | FIX-PROGRAMME; PREP-C M6 pack |
| FP-B-02 | **R11-3 ledger slice**: record() stops writing doubles; admin-reports/disputes → shadow-first (**absorbs E-3**) — needs OPS R11-2 + R11-1 first | FROZEN | FIX-PROGRAMME; PREP-C R11-3 |
| FP-B-03 | R11-3 transactions slice: refund double math → shadow-first (D-4 d) | FROZEN | FIX-PROGRAMME |
| FP-B-04 | R11-3 billing slice: invoice/VAT/credit-note doubles → integer (D-4 g) | FROZEN | FIX-PROGRAMME |
| FP-B-05 | R11-3 orders-console slice: refund/compensation double writer (D-4 f) | FROZEN | FIX-PROGRAMME |
| FP-B-06 | R11-3 moyasar-payments + order-refunds slices, one PR per collection | FROZEN | FIX-PROGRAMME |
| FP-B-07 | R11-3 booking-prices + provider-revenue slices, one PR per collection | FROZEN | FIX-PROGRAMME |
| FP-RIDER-D13 | SAR-only rounding sweep → roundToCurrency inside whichever B-02..B-07 PR owns the file (D-13) | FROZEN (rider, not a slice) | FIX-PROGRAMME |
| FP-B-08 | Settlement/refund reconciliation job/spec (D-12) — after B-02/B-03 | FROZEN | FIX-PROGRAMME |
| FP-B-09 | Consultation platform fees become admin config (E-4) | FROZEN | FIX-PROGRAMME |
| FP-B-10 | **ASAP pick-switch** (A-1 high = handoff C-29; research complete in PREP-C, 4 tests owed) | FROZEN (paying screen) | FIX-PROGRAMME; PREP-C |
| FP-B-11 | Patient-web payment-capabilities relax from SAR literal (F-10) — after step-8 stack merges | FROZEN | FIX-PROGRAMME |
| FP-B-12 | Provider money display currency-correct (F-12 = step-9 provider research) — after FP-B-01 | FROZEN | FIX-PROGRAMME |
| FP-B-13 | Tax-scheme plugin registry; quote.ts reads market VAT (F-14) | FROZEN | FIX-PROGRAMME |
| FP-B-14 | BH payments section data in BH_CONFIG_V1 (step-11 gap 1; F-4 residual) — after FP-B-01 | FROZEN | FIX-PROGRAMME |
| FP-B-15 | BH journey suite j_bh_journey.py (step 11) — after FP-B-14; the RUN needs the internal-test stack (OPS) | FROZEN | FIX-PROGRAMME; PREP-C step-11 |
| FP-B-16 | EG payment pack: COD/Fawry/wallets/InstaPay/Meeza via registry (G-2) — after DEC-EG + OPS-EG-ACCT (aggregator account) | FROZEN + DECISION | FIX-PROGRAMME |
| S9-WEB-MONEY | §5 step 9 patient-web money-formatting remainder — after step-8 merges | FROZEN | FINAL-REPORT §5 |
| S8-B3 | §8 batch 3: NestJS 12 family — inventory complete, NOT CONTAINED (Jest×ESM on Node 22 + TS6 peer decisions first) | BLOCKED (DEC-B3) | FINAL-REPORT §8 |
| S8-B4 | §8 batch 4: mongoose 9 / bullmq 6 / Sentry 11 — after batch 3 | BLOCKED (after S8-B3) | FINAL-REPORT §8 |
| S8-B5 | §8 batch 5: TypeScript 7 — deferred by upstream (nest build unsupported) | BLOCKED (upstream) | FINAL-REPORT §8 |

## Phase 4 — Approved features build (owner-approved 2026-12-04, pending lead discussion)

Every proposal from both competitor rounds is **owner-approved** (2026-12-04 ~13:53)
and moves here from "proposal-not-approved". Order follows the memos' leverage
ranking (user value ÷ build size): round-2 top-10 first, merged with round-1 top-5
where they name the same feature (counted once — see §10 #38). Sizes are the memos'
rough build sizes for Nabd's verified stack. The one exception to the approval is
BNPL/instalments — owner-**rejected**, see §11.

| # | ID | Feature (proven at) | Size | Depends on | Status | Source |
|---|---|---|---|---|---|---|
| 1 | PROP-D06 | Medication reminders + refill-from-reminder, deep-linking into the existing broadcast order flow (Chefaa, Altibbi; round-1 memo #1 — also the repo's own recorded P1) | M | — (reminders module on the existing notifications service) | APPROVED | FIX-PROGRAMME D-06 (G-1) |
| 2 | ↗ FP-B-16 | **Egypt payment pack** — COD-first, Fawry reference codes, Vodafone Cash/wallets, InstaPay, Meeza, as market-config methods (Vezeeta-EG; round-2 rank 2). *Cross-reference only: the build slice is FP-B-16 in Phase 3; it is counted there, not here* | L → split M×3 | Market chain (Phase 2 §2A) + step-8 stack + DEC-EG (Phase 5) + OPS-EG-ACCT aggregator account (parallel track) | APPROVED (build FROZEN in Phase 3) | FIX-PROGRAMME B-16 (G-2) |
| 3 | PROP-D07 | Pharmacy delivery promise + live tracking surface — order-state events + courier fields already exist (Chefaa 90-min, Halodoc 60-min; round-1 memo #2; closes the repo's recorded pharmacy P0 gap) | M | — | APPROVED | FIX-PROGRAMME D-07 (G-4) |
| 4 | PROP-ACCESSLOG | Patient-visible access log for own medical records ("who viewed my reports, when") — Sehhaty's documented weakness; Nabd's audit plumbing already exists admin-side. **No fix-programme slice exists; placed here so it is not lost** | S–M | — (read model over existing audit data + one patient screen per client) | APPROVED | COMPETITOR-MEMO round 1, top-5 #3 |
| 5 | PROP-DISC | Self-pay discount subscription ("Nabd Plus plan", Shamel/Wikaya class) with a digital card — a prepaid discount product, **not** credit/instalments. EG uninsured segment first (round-2 rank 4; round-1 memo #5) | L (code M; the size is commercial) | Provider discount agreements — owner business action (parallel track); entitlement + pricing-check slices follow the agreements | APPROVED | FIX-PROGRAMME C-14 (G-5) |
| 6 | PROP-D08 | Async (store-and-forward) consultations: text-first + photo cases on the existing instant-consult/chat + media upload, dermatology first (Teladoc; round-2 rank 5). Explicitly doctor-led — not the removed AI skin analysis (§7 A4) | M | — | APPROVED | FIX-PROGRAMME D-08 (G-6) |
| 7 | PROP-D09 | Packaged expert second-opinion product: priced SKU over existing medical-reports/files + a routed specialist review task, no slot machinery (Amwell MyConsult, MedMisr Direct; round-2 rank 6) | S–M | — | APPROVED | FIX-PROGRAMME D-09 (G-7) |
| 8 | PROP-MH | Mental-health lite vertical: anonymity-first booking + symptom-matching questionnaire + PHQ-9/GAD-7 self-assessment over existing booking/video (Shezlong; Labayh; round-2 rank 7, round-1 memo #4). Content library/groups out of slice 1. **Owner approval revisits decision 8 for this lite slice — see DEC-C13, Phase 5** | M | DEC-C13 (resolved by the approval — recorded in Phase 5) | APPROVED | FIX-PROGRAMME C-13 (G-11) |
| 9 | PROP-D15 | Provider-side AI scribe: consultation audio → structured note draft; doctor edits/signs, no auto-filing (Altibbi Tebi, Doctolib; round-2 rank 8) | M | **Arabic medical ASR quality spike first** — the spike verdict gates the build | APPROVED | FIX-PROGRAMME D-15 (G-9) |
| 10 | PROP-D12 | Drug scan-to-identify: patient barcode scan → public product answer → order deep-link; the lookup already exists server-side (Dawini.AI as feature reference; round-2 rank 9) | S–M | — (patient-app scan UI only) | APPROVED | FIX-PROGRAMME D-12 (G-13) |
| 11 | PROP-D10 | Chronic-disease clinical data model (severity/diagnosed/medications/check-up schedule) + scheduled follow-ups — the program skeleton (Ping An, Teladoc; round-2 rank 10). Unblocks parity #29 and any chronic programme | M–L | — (schema + health service surface first; programs/coaching/devices are later layers) | APPROVED | FIX-PROGRAMME D-10 (G-10) |
| 12 | PROP-D11 | Point-of-service e-claim initiation with QR/OTP/PIN anti-fraud controls, on the existing insurance engine (MedMisr) | M–L | Insurance engine is relay-only by decision 35 — scope respects that boundary | APPROVED | FIX-PROGRAMME D-11 (G-12) |
| 13 | PROP-D14 | Named family-doctor relationship: assignment + continuity rules on existing family + booking data (Ping An family doctor) | M | Outreach cadence is a product decision inside the build | APPROVED | FIX-PROGRAMME D-14 (G-15) |
| 14 | PROP-D13 | Home vaccination / home injection catalogue items (Halodoc) | S | Per-market ops decision on who administers (rider) | APPROVED | FIX-PROGRAMME D-13 (G-14) |
| 15 | PROP-SINA | AI symptom front door + report analysis (Altibbi Sina; round-1 memo gap 2) — note §7 A4 removed AI skin analysis by owner decision; this is a different, doctor-routed surface, flagged so the lead sees the tension | — | Lead discussion (A4 boundary) | APPROVED | COMPETITOR-MEMO round 1 |
| 16 | PROP-RECORDS | Self-reported national-record subset: vaccination records, vitals/medication list (Sehhaty; round-1 memo gap 1) | — | — | APPROVED | COMPETITOR-MEMO round 1 |
| 17 | PROP-SEO | Content/SEO surface at scale: medical encyclopedia + calculators (Altibbi; round-1 memo gap 8) | — | — | APPROVED | COMPETITOR-MEMO round 1 |
| 18 | PROP-B2B | B2B white-label telehealth offering (Altibbi; round-1 memo gap 9) | — | Commercial/partnership scoping first | APPROVED | COMPETITOR-MEMO round 1 |
| 19 | PROP-E13 | Availability syndication / external booking surface (Zocdoc Care Access class) | — | Partnership watch — no build until a MENA assistant/search partner exists | APPROVED (watch) | FIX-PROGRAMME E-13 (G-16) |
| 20 | PROP-WATCH | Watch-only, no build: camera vitals (G-17), Dawini benchmarking caveat (G-18), EG offers-model positioning (G-19), Vezeeta-EG vertical integration (G-20) | — | — | APPROVED (watch) | FINDINGS-REGISTER G |
| 21 | PROP-RATCHETS | §6.4 lane-L proposed NEW ratchets (no-literal→admin, console-call, admin `any` count, patient-web img→next/image) — note DEC-ADMIN-AR bars treating the admin one as translation work | — | Lead pick | APPROVED | FINAL-REPORT §6.4 |
| 22 | PROP-DEP | Dependabot singles not actioned: #2814 (100-update group — split when picked up), #2674/#2675 Node 26 Dockerfiles + #2676 python 3.15 (runtime decision), #1692 Actions majors (after green main, one at a time) | — | Runtime decision for the Dockerfiles | APPROVED | FINAL-REPORT §8 |

## Phase 5 — Decision-gated (all open decisions, with their owners; EG launch scope first)

Nothing in this phase builds until its answer lands. **DEC-EG is asked first** — its
build tail (EG seed pack → FP-B-16 → Phase 4's Egypt launch) is the longest in the
plan.

### 5A. Owner decisions taken (record)

| ID | Decision | Status | Source |
|---|---|---|---|
| DEC-PROP-OK | **All development proposals approved** (2026-12-04 ~13:53): every competitor-derived feature in Phase 4 is approved in principle, pending lead discussion — including the discount subscription (DEC-C14 below) and mental-health lite (DEC-C13 below). Sole exception: BNPL/instalments (DEC-BNPL-REJ) | RECORDED (owner, 2026-12-04) | Owner order 13:53 |
| DEC-BNPL-REJ | **BNPL / instalments rejected** (2026-12-04 ~13:53): no instalment product is to be built or re-proposed — see the tombstone in §11 | RECORDED (owner, 2026-12-04) | Owner order 13:53 |
| DEC-ADMIN-AR | **Admin stays Arabic-only this period** → finding B-1 reclassified DELIBERATE; programme C-01 + its 12–18-PR phasing MOOT (kept on file as costing only) | RESOLVED (owner, 2026-12-04) | DECISIONS-ADDENDUM |
| DEC-NEXT-ADV | §8 Next.js advisory query — owner approved, query ran: 16.4.2 IS in range → STG-NEXT staged (Phase 1) | RESOLVED | OWNER_QUESTIONS; ADVISORY-VERDICT |
| DEC-C13 | Mental-health vertical (G-11): the surfaces are redirect stubs by owner decision 8. The owner's Phase 4 approval of mental-health lite (PROP-MH) **revisits decision 8 for the lite slice only** (anonymity defaults + matching questionnaire + PHQ-9/GAD-7 over existing booking/video); the full vertical stays out | RESOLVED (owner, 2026-12-04, via DEC-PROP-OK) | FIX-PROGRAMME C-13 |
| DEC-C14 | Self-pay discount subscription (G-5): was an open business decision; the feature is now **owner-approved** and lives in Phase 4 (PROP-DISC). What remains is the commercial half — provider discount agreements — an owner business action, not a decision blocking the plan | RESOLVED as a feature (owner, 2026-12-04); agreements pending | FIX-PROGRAMME C-14 |

### 5B. Open — owner

| ID | Item (blocks) | Owner | Source |
|---|---|---|---|
| DEC-EG | **EG launch scope** (F-1 critical): EG is not a market at all — launch scope + sequencing is a programme decision; longest build tail, ask first (unlocks the EG seed pack + FP-B-16) | Owner | FIX-PROGRAMME C-08 |
| DEC-ENGAGE | **Engagement module** (`backend/src/modules/engagement/`): deliberately unwired today — a spec records that wiring it **sends notifications**, so it needs an owner decision. Wire it, keep it unwired, or delete it? Surfaced when FP batch 1 excluded it from the dead-code pack on contradictory evidence (it is exercised by a live killswitch spec) | Owner | STAGED-BODIES-2 #35 exclusion record |
| DEC-LIGHT | Provider LIGHT palette: generate from tokens.json (= change live light theme)? Blocks §6.4 provider raw-color remainder + UI-kit unification (DEC-C06) | Owner | OWNER_QUESTIONS §6.4 |
| DEC-AICOLOR | Admin ai-control brand colours: collapse to one token or exempt? | Owner | OWNER_QUESTIONS §6.4 |
| DEC-SILVER | Patient 'silver' tier colour is API-coupled — token swap needs backend decision | Owner/lead | OWNER_QUESTIONS §6.4 |
| DEC-MANIFEST | Patient-web manifest theme_color: add action-colour export or exempt? | Owner/lead | OWNER_QUESTIONS §6.4 |
| DEC-C105 | C-105 dark web header treatment — boards define none; no colour may be invented | Owner/designer | OWNER_QUESTIONS §6.2 |
| DEC-B8 | B-8/D-29: restricted custom admin roles? (also gates DEC-C11 granular permissions on 127 routes) | Owner | OWNER_QUESTIONS §3 |
| DEC-TAX | Step-7 tax/e-invoice plugin-per-country approach (ZATCA = SA plugin)? | Owner | OWNER_QUESTIONS §5 |
| DEC-RESIDENCY | §5 step 10 data residency (R19) — no data move without owner | Owner/lead | OWNER_QUESTIONS §5 |
| DEC-BLUEPRINT | §5 open questions: health-data law, operator legal entity, brand per market, one-currency-per-market | Owner/lead | OWNER_QUESTIONS §5 |
| DEC-63 | §6.3 deferred client rows (~50 rows) + owner device checks (hologram, voice notes, Urdu font, first launch…) | Owner/reviewer | OWNER_QUESTIONS §6.3 |
| DEC-S7PEND | §7 pending decisions §B: terms before sign-in, privacy actions, no saved cards, camera/mic + LiveKit test, diagnostics filter, doctor review of medical texts, family booking | Owner | OWNER_QUESTIONS §7 |
| DEC-Q97 | Q97 group chat: require (a) booking relationship with every participant, (b) family group OR booking relationship, or (c) stay open? | Owner/lead | OWNER_QUESTIONS §3 |
| DEC-MAPCENTRE | Map centre as MarketConfig data (= programme C-07; blocks the 8 Riyadh-literal sites, F-6) | Owner/lead | OWNER_QUESTIONS step 9 |
| DEC-SWITCHER | Admin market switcher scope: backend market-scoping first or defer to Egypt pilot? (build path = FP-M-05/M-06 either way) | Owner/lead | OWNER_QUESTIONS step 9 |
| DEC-FLAGS | FeatureFlags discovery flags: (a) publish keys, (b) extend schema with targeting, or (c) leave bundle-static (= programme C-10; §7 item-16 residual) | Owner | OWNER_QUESTIONS §7 |
| DEC-NODEMAILER | nodemailer 9 → 10 major (audit-baseline major; its own owner-decision PR) | Owner | FINAL-REPORT §8 |
| DEC-Q1 | Q-1 old PRs: close #2015, close/re-scope #1924, #1897 lead decides | Lead/owner | FINAL-REPORT §9 |
| DEC-C06 | UI-kit unification: provider-app migrates onto packages/ui-native (retires its local kit + §6.4 gate debt); patient-app design-system vs ui-native decided in the same pass (C-7) — rides DEC-LIGHT's token decision | Owner | FIX-PROGRAMME C-06 |
| DEC-C02 | Backend notification languages: add hi/bn/fil (772 entries ×3) or sign English fallback as accepted limitation (B-4) | Owner | FIX-PROGRAMME C-02 |
| DEC-C03 | /custom-services: launch it (build client surface) or remove it (C-1 high) — interim: confirm admin/list auth guard at decision time | Owner | FIX-PROGRAMME C-03 |
| DEC-C09 | ad_placements: is the collection live? Live → CRUD slice; dead → delete-schema (E-8) | Owner | FIX-PROGRAMME C-09 |
| DEC-C15 | Insurer plan-limit data acquisition before any copay/cap UI (G-8 = parity #30 = m6 #87) | Owner/insurer data | FIX-PROGRAMME C-15 |

### 5C. Open — lead (or lead/owner)

| ID | Item (blocks) | Owner | Source |
|---|---|---|---|
| DEC-B6PICK | B-6 group pick: which inventoried group's scoped slices build first (builds = FP-D-01..D-05, Phase 2 §2C) | Lead | OWNER_QUESTIONS §3 |
| DEC-NOLIT4 | Provider no-literal 4: contract-test change or exemption | Lead | OWNER_QUESTIONS §6.4 |
| DEC-CHARTHEX | Admin chart/SVG hex mirror: generate or exempt | Owner/lead | OWNER_QUESTIONS §6.4 |
| DEC-NOLR7 | Provider no-left-right last 7: exempt as physical-by-design or rework | Lead | OWNER_QUESTIONS §6.4 |
| DEC-NOLR12 | Patient-app no-left-right 12 (hitSlop etc.): exempt in baseline note or sanction wrapper | Lead | OWNER_QUESTIONS (coord #8) |
| DEC-B5 | B-5/#2777: no-scheduled-time bookings cancelled after 24 h licence-lapse gate — confirm behaviour | Lead/owner | OWNER_QUESTIONS §3 |
| DEC-Q96 | Q96 residual: drop the stored client-supplied refund `amount` or store the booking's paid total? (note for when refund area is next touched) | Lead | OWNER_QUESTIONS §3 |
| DEC-Q47 | Q47 leftover: writer-less GET /nursing/nurses/:id — remove or repoint | Lead | FINAL-REPORT §3 |
| DEC-C05 | photo_licence fix surface: (a) extend ProviderProfileEditor + radiology route, or (b) dedicated edit screen (A-2 high = handoff C-43) | Lead | FIX-PROGRAMME C-05 |
| DEC-C11 | Granular permissions on 127 class-role-only admin routes — rides DEC-B8 | Lead/owner | FIX-PROGRAMME C-11 |
| DEC-C12 | Parity flow bundle, one answer each: OTP throttle, register flow, reset flow, identifier contract, session place, Ord06 nursing scope (B-6 parity #2/#3/#4/#8/#9/#11) | Owner/lead | FIX-PROGRAMME C-12 |
| DEC-C04 | Duplicate routes: pick the survivor per pair (17 pairs pinned in `duplicate-routes.spec.ts` KNOWN table; money/insurance pairs first), delete the loser (D-10) — per-pair deletion slices (XS each) follow the answers | Owner per pair | FIX-PROGRAMME C-04 |
| DEC-B3 | §8 batch 3 blockers: Node 24 test runtime or Jest VM modules; TypeScript 6 via schematics 12 | Lead/owner | FINAL-REPORT §8 |

## Parallel track — Ops / owner actions (server runs and owner-only work; no agent code)

| ID | Item | Status | Source |
|---|---|---|---|
| OPS-D1 | **D-1 deploy**: owner pushes the 2 prepared files to review/server-inspect (App 403) + approves the ops run (release e6a8b22 pin — note: main has since advanced to 4c772648, pin must be re-based at run time), outside 03:00–05:00 UTC (= programme E-01) | OWNER | FINAL-REPORT §2; FIX-PROGRAMME E-01 |
| OPS-D2 | D-2 market_id backfill: batches A (tiny non-money) / B (small-medium) / C (money-adjacent, own approval) / D (big, alone) over 104 collections, one per run, fresh dry run first | OPS (owner-approved) | OPS-PREP |
| OPS-D3 | D-3 catalogue backfill: lab_test 168 → radiology_service 139 → nursing_service → specialty → medicine 20,990 (alone) | OPS (owner-approved) | OPS-PREP |
| OPS-D5 | D-5 post-deploy checks (96t/96r/96u, index drops) — after OPS-D1 lands | BLOCKED (on D-1) | FINAL-REPORT §2 |
| OPS-R11-1 | R11-1: 96i counts + 7-day clean invariant (server reads) — gates FP-B-02..B-07 (= programme E-02, second half) | OPS (owner-approved) | FINAL-REPORT §4 |
| OPS-R11-2 | R11-2: 98s shadow backfill, one collection per run — gates FP-B-02..B-07 (= programme E-02, first half) | OPS (owner-approved) | FINAL-REPORT §4 |
| OPS-R11-4 | R11-4: remove double fields after one clean release cycle (backup first, per collection) | OWNER-approval | FINAL-REPORT §4 |
| OPS-R11-5 | R11-5: _minor + currency backfill (approval per collection run) | OPS/DECISION | FINAL-REPORT §4 |
| OPS-Q29 | Q29 index creation on the server | OPS (owner-approved) | FINAL-REPORT §3 |
| OPS-B10 | B-10 live-journey proof — needs the D-1 deploy | BLOCKED (on D-1) | FINAL-REPORT §3 |
| OPS-D6 | D-6: 8 GB RAM resize before launch (then HOST_RAM_MB render + docs) | OWNER | FINAL-REPORT §2 |
| OPS-D7 | D-7: capacity/cost review (#2363, #2833) — needs server samples + invoices | OWNER/ops | FINAL-REPORT §2 |
| OPS-D8 | D-8: ClamAV window + earlyoom apply — after OPS-D6; earlyoom needs owner approval | BLOCKED (on D-6) | FINAL-REPORT §2 |
| OPS-D9 | D-9: auto-reboot R15 stays dry-run until owner enables; standby VPS / KSA hosting = issue #340 | OWNER | FINAL-REPORT §2 |
| OPS-D10 | D-10: Cloudflare cache rule for /api/v1/(catalogs\|mcp\|seo)* — apply only with owner OK | OWNER | FINAL-REPORT §2 |
| OPS-D11 | D-11: staging isolation — staging web may still target prod API (UNVERIFIED); no write tests on staging until isolated; also gates the step-11 journey run | BLOCKED (owner/ops) | FINAL-REPORT §2 |
| OPS-D12 | D-12: Gitleaks ignores — only after owner confirms the Cloudflare R2 token roll (lead's PR #2856 is the vehicle) | OWNER first | FINAL-REPORT §2 |
| OPS-E04 | Access-log sweep: 30 days of runtime logs classify the orphan residual (**603 routes** after GAP-CLOSURE (c)) → keep / allowlist / delete verdicts | OPS | FIX-PROGRAMME E-04; GAP-CLOSURE |
| OPS-E05 | Runtime/deep-link trace for the 11 statically-unreachable patient-app routes (A-6) | OPS (runtime) | FIX-PROGRAMME E-05 |
| OPS-E06 | Maps API key: verify bundle/API restrictions in Google Cloud Console; rotate if unrestricted (H-6) | OWNER (console) | FIX-PROGRAMME E-06 |
| OPS-E07 | Redis-outage session behaviour into the ops runbook (H-17) | OPS (docs) | FIX-PROGRAMME E-07 |
| OPS-E08 | SA operator legal identity: supply legal_name + tax registration (null even for SA) (F-18) | OWNER (data) | FIX-PROGRAMME E-08 |
| OPS-E09 | BH real regulator data (NHRA/CBB) replaces fake test data before any BH pilot (F-16) | OWNER/legal | FIX-PROGRAMME E-09 |
| OPS-E10 | Per-market legal texts commissioned (the texts half of F-5; backend half = FP-A-48) | OWNER/legal | FIX-PROGRAMME E-10 |
| OPS-E11 | Scripts census: owner/ops confirm which backend/scripts + verify-sandbox-* are hand-run → scripts README (C-11) | OWNER/ops | FIX-PROGRAMME E-11 |
| OPS-EG-ACCT | EG commercial account: aggregator (Paymob/Fawry-class) account — gates FP-B-16. *(The BNPL provider deal that used to share this line was removed: BNPL is owner-rejected, see §11)* | OWNER | FIX-PROGRAMME E-12 (aggregator half only) |
| OPS-Q4Q6 | §9 Q-4 real-device checks + Q-6 catalogue vs production data | OWNER | FINAL-REPORT §9 |
| OPS-Q5Q7 | §9 Q-5 fetal-week CDN upload + Q-7 audit-table re-run — after the D-1 deploy | BLOCKED (on D-1) | FINAL-REPORT §9 |
| OPS-Q9 | §9 Q-9 old launch docs tick-off as items land | OWNER (ongoing) | FINAL-REPORT §9 |
| OPS-B12 | B-12 PT-24 payment-return scenario — owner's sandbox keys / real-device run | OWNER | FINAL-REPORT §3 |
| OPS-S10 | §10 owner-only: legal #340/#341/#342, keys/accounts, store accounts/builds, Egypt partner/lawyer/accountant/gateway, doctor review of medical texts, product/lab/radiology images, mental-health urgent-help number, real sandbox payment/push/LiveKit runs, release tag | OWNER (never agent) | FINAL-REPORT §10 |
| OPS-S8B6 | §8 batch 6: mobile / Expo SDK — mobile team, target SDK + real-device call tests | OWNER (mobile team) | FINAL-REPORT §8 |

## Appendix — Done on main (verified, no action; recorded so the old work is never re-done)

| ID | Item | Status | Source |
|---|---|---|---|
| B-1 | G6 rejected-provider replacement list endpoint | DONE-ON-MAIN | FINAL-REPORT §3 |
| B-4 | Local-time reads audit (no fastapi service; web helpers deliberate) | DONE-ON-MAIN | FINAL-REPORT §3 |
| B-7 | Community leftovers removed; two-app overlap classified | DONE-ON-MAIN | FINAL-REPORT §3 |
| B-9 | Pharmacy order chat (substitute negotiation, end to end) | DONE-ON-MAIN | FINAL-REPORT §3 |
| B-10 | Slot-time family fix (#2725/#2731) — live-journey proof is OPS (see OPS-B10) | DONE-ON-MAIN | FINAL-REPORT §3 |
| Q36 | Slot hold fails closed | DONE-ON-MAIN | FINAL-REPORT §3 B-3 |
| Q96 | Refund request enforcement (residual client-amount NOTE = DEC-Q96) | DONE-ON-MAIN | FINAL-REPORT §3 B-3 |
| Q98 | Presigned upload closed (410) | DONE-ON-MAIN | FINAL-REPORT §3 B-3 |
| Q99 | Webhook fail-closed | DONE-ON-MAIN | FINAL-REPORT §3 B-3 |
| Q5/Q16/Q41/Q47/Q48/Q49/Q61 | QA rows verified done in substance (Q41/Q47 live re-measure is deploy-gated; Q47's writer-less GET /nursing/nurses/:id disposition = lead's call, see DEC-Q47) | DONE-ON-MAIN | FINAL-REPORT §3 B-3 |
| Q29-CODE | Q29 code done; index creation on the server is OPS (see OPS-Q29) | DONE-ON-MAIN | FINAL-REPORT §3 B-3 |
| Q45 | Ambulance surface removed — row moot | DONE-ON-MAIN | FINAL-REPORT §3 B-3 |
| C7/C24/C31/C32/C33/C38/C40/C65/AI | §6.1 C-rows verified done (one-tap follow-ups, choose-provider, home fee line, price stack, ASAP clock, catalogue search, raw insurer id, Book→discuss, connected AI assistants) | DONE-ON-MAIN | FINAL-REPORT §6.1 |
| LP | §6.4 locale-parity gate at 0 problems (handoff's "3" was stale) | DONE-ON-MAIN | FINAL-REPORT §6.4 |
| A1/A2/A3 | §7 community / loyalty leaderboard / family-calls-UI removals | DONE-ON-MAIN | FINAL-REPORT §7 |
| A4-MAIN | §7 AI skin analysis removal (route + spec); orphan DTO = PR-2850 | DONE-ON-MAIN | FINAL-REPORT §7 |
| D14 | §7 ambulance dispatch removal | DONE-ON-MAIN | FINAL-REPORT §7 |
| D15 | §7 AI assistant behaviour limits (120-prompt set, 6 locales) | DONE-ON-MAIN | FINAL-REPORT §7 |
| S7-ROWS | §7 remainder rows (merges 5/6, one-assistant 7, mental-health 8 per decision 8 — the lite revisit is DEC-C13/PROP-MH, challenges 9, C10–C13, E17–E20, G24/G25/G27, H/I 28/29/31–36, 2026-11-09 addenda, merge-map row 4, invoice UI, item 16 in substance) | DONE-ON-MAIN | FINAL-REPORT §7 |
| Q-8 | §9 Q-8 closed as history (§6 supersedes) | DONE-ON-MAIN | FINAL-REPORT §9 |
| ISO | Step-11 Saudi-literal isolation lint | DONE-ON-MAIN | FINAL-REPORT §5 |
| AUD-CLEAN | Audit assurances (no action): zero missing endpoints (D-1), healthy money patterns (D-14), admin write-path persistence (E-17), registry-pattern foundation (F-20), legit i18n exclusions (B-10..B-13), journey assurances (A-5/A-7/A-8/A-9) | DONE-ON-MAIN | FINDINGS-REGISTER §4.4 |

## 10. OVERLAP MAP — every place two sources describe the same work, shown ONCE

Rule: the **canonical item** is the one that gets built/reported; the other IDs are
aliases. If the lead sees an alias anywhere else, it points here.

| # | Canonical item (this list) | Aliases (same work, other sources) |
|---|---|---|
| 1 | FP-B-01 (M6 conversions) | Handoff **M6** · audit **F-3** (critical) · D-4 parts (a)(b)(c)(e) |
| 2 | PR-2838/#2851/#2852 (step-8 stack, OPEN) | Audit **F-4** foundation — residuals only are FP-B-11, FP-B-14, FP-B-15 |
| 3 | FP-M-01..M-05 (market chain) | Audit **D-3** (critical) · handoff step-9/step-11 market work · C-6's market-scope.ts (wired by M-01, NOT deleted — excluded from FP-A-17) |
| 4 | FP-B-10 (ASAP pick-switch) | Handoff **C-29** (research complete) · audit **A-1** (high) |
| 5 | DEC-C05 (photo_licence surface) | Handoff **C-43** · audit **A-2** (high) |
| 6 | FP-B-02 (R11-3 ledger) | Handoff **R11-3** (ledger part) · audit **E-3** (high, absorbed as B-02 step 1) |
| 7 | FP-B-01/B-03/B-04/B-05/B-06 (per-collection) | Handoff **R11-3** (remaining collections) · audit **D-4** parts (d)(f)(g) + moyasar/stored amounts |
| 8 | FP-RIDER-D13 | Audit **D-13** — rides inside FP-B-02..B-07, never a standalone sweep |
| 9 | DEC-EG → FP-B-16 (+ the EG seed pack) | Audit **F-1** (critical) · handoff **step 12** (Egypt pilot) · G-2 build. ~~G-3 / FP-B-17~~ → **REJ-BNPL (§11)** — removed from this chain by the owner's rejection |
| 10 | FP-M-05 → FP-M-06 | Audit **E-2** = audit **F-9** (one programme) · handoff step-9 admin switcher (DEC-SWITCHER) |
| 11 | PR-2845 (OPEN) → FP-M-07 residual | Audit **F-11** (patient-app fetch half is in #2845; provider-app + headers are the residual) |
| 12 | DEC-MAPCENTRE → programme C-07 build | Audit **F-6** (high) · handoff step-9 map centres |
| 13 | FP-A-48 + OPS-E-10 | Audit **F-5** (backend half / texts half of one item) |
| 14 | FP-B-12 | Audit **F-12** · handoff step-9 provider money-display research |
| 15 | FP-B-11 | Audit **F-10** |
| 16 | FP-B-13 | Audit **F-14** · handoff step-7 tax plugin (DEC-TAX) |
| 17 | FP-M-09 (BH half) / DEC-EG seed pack (EG half) | Audit **F-15** |
| 18 | OPS-E-09 / OPS-E-08 / FP-A-47 / FP-A-45+A-46 / FP-A-49 / FP-A-50 | Audit **F-16 / F-18 / F-13 / F-7+F-8 / F-17 / F-19** respectively |
| 19 | FP-M-08 | Audit **F-2** |
| 20 | PR-2844 (OPEN — merge it, no new work) | Audit **E-11** · handoff **B-2** |
| 21 | DEC-FLAGS → programme C-10 build | Audit **E-12** (client half) · handoff **§7 item-16 residual** (item 16 itself is DONE-ON-MAIN) |
| 22 | STG-FP-A01 / A-02, FP-A-03..A-08 (programme A-slices) | Audit **H-1 / H-2+H-10 / H-3+H-4+H-14 / H-16+H-15 / H-5+H-7+H-8 / H-9 / H-11+H-13 / H-12** respectively |
| 23 | OPS-E-06 / OPS-E-07 | Audit **H-6 / H-17** |
| 24 | STG-FP-A09 / STG-FP-A10 / FP-A-11 / FP-A-12 / FP-A-13 | Audit **B-8+B-5 / B-9 / B-2 / B-6+B-7 / B-3** respectively |
| 25 | DEC-C02 | Audit **B-4** |
| 26 | ~~DEC admin translation~~ → DEC-ADMIN-AR (RESOLVED) + REJ-ADMIN-I18N (§11) | Audit **B-1** · programme **C-01** — closed by the owner's Arabic-only decision |
| 27 | STG-FP-A14 / FP-A-15 / FP-A-16 / FP-A-17+A-18 / FP-A-19 / FP-A-20 / FP-A-21 / FP-A-23 | Audit **C-2+C-3+C-4 / C-5 / C-8+C-9 / C-6 (rest) / C-10+C-12 / C-14 / C-13 / C-15** respectively |
| 28 | DEC-C03 / DEC-C09 / DEC-C11 | Audit **C-1 / E-8 / D-11 (permissions part)** respectively |
| 29 | DEC-C06 | Audit **C-7** · handoff §6.4 token decision + B-7 provider-kit candidate |
| 30 | STG-FP-A24 / STG-FP-A25 / FP-A-26 / FP-A-27 / FP-A-28+A-29 / FP-A-30 / FP-A-31 | Audit **D-5 / D-2 / D-6 / D-7 / D-8 / D-9 / D-1-proposal** respectively |
| 31 | FP-B-08 | Audit **D-12** |
| 32 | DEC-C04 (Phase 5 §5C) | Audit **D-10** (17 duplicate route pairs) · programme **C-04** |
| 33 | OPS-E-04 | Audit **D-11** (orphan part; residual now 603 per GAP-CLOSURE (c)) |
| 34 | STG-FP-A32 / FP-A-33 / FP-A-34 / FP-A-35+A-36 / FP-A-37+A-38 / FP-A-39 / FP-A-40 / FP-A-41 / FP-A-42 / FP-A-43 / FP-A-44 / FP-B-09 | Audit **E-1 / E-5 / E-7 / E-9 / E-6 / E-14 / E-13 / E-16 / E-15 / A-4 / E-10 / E-4** respectively |
| 35 | FP-A-22 | Audit **A-3** |
| 36 | OPS-E-05 | Audit **A-6** |
| 37 | FP-A-51 (reduced) | Audit **A-10** (closed by GAP-CLOSURE (b) for journey-critical forms) / **A-11 / A-12** (residual) |
| 38 | PROP-D06 / PROP-D07 / PROP-DISC / PROP-MH / PROP-D10 / DEC-C15 | Round-1 memo items: med reminders / live tracking / discount subscription (G-5 = programme C-14) / mental-health lite (G-11 = programme C-13) / chronic programs (G-10) / coverage answers (G-8) — round-1 and round-2 describe the same features; counted once, all owner-approved in Phase 4 (DEC-C15's data question stays in Phase 5) |
| 39 | FP-B-16 / PROP-D08..D15 / OPS-EG-ACCT / PROP-E13 | Audit **G-2 / G-6,G-7,G-9,G-12,G-13,G-14,G-15 / G-2 commercial half (aggregator only — the G-3 half is REJ-BNPL) / G-16** respectively |
| 40 | STG-17 (amended stage) | Round-1 security audit's **Q59 route-role fix** (absorbed into the stage; bodies #25/#29 carry the dependency note) |
| 41 | STG-NEXT | Handoff **§8 Next.js advisory** item · OWNER_QUESTIONS §8 item (both closed by the verdict + this stage) |
| 42 | STG-2849-LOW | Round-1 **DIFF-AUDIT LOW** on #2849 · FIXES-ADDENDUM §3 resume steps (completed by coordinator #19) |
| 43 | FP-D-01..D-05 | Handoff **B-6** scoped gaps (m6 / doctor / parity groups) · DEC-B6PICK |
| 44 | OPS-D1 / OPS-D2+D3 / OPS-R11-1+R11-2 | Programme **E-01 / E-03 / E-02** (same ops work, two listings) |
| 45 | FP-B-14 + FP-B-15 | Handoff **step 11** (BH journey) build half · step-11 gap list in PREP-C (the run itself also needs OPS-D11 isolation + the internal-test stack) |
| 46 | S9-WEB-MONEY / FP-B-12 | Handoff **step 9** remainders (patient-web formatting / provider display) |
| 47 | GAP-CLOSURE A-110 (info note) | New in the gap-closure cycle: DTO name collision (generated stubs vs provider-onboarding.dto.ts) — recorded in GAP-CLOSURE (b), no slice needed |
| 48 | DEC-ENGAGE (Phase 5) | STAGED-BODIES-2 **body #35 exclusion record** · hygiene report's "engagement is dead code" claim (contradicted on verification: `controllers-registered.spec.ts` records it deliberately unwired pending an owner decision — wiring sends notifications — and a live killswitch spec exercises it). Canonical placement is the decision, not a deletion |
## 11. Rejected by owner (tombstones — never re-propose)

| ID | Item | Status | Source |
|---|---|---|---|
| REJ-BNPL | **BNPL / instalment payment method (Valu-class), EG SKUs first** — was audit finding G-3 (high) and fix-programme slice FP-B-17 | **REJECTED (owner, 2026-12-04)** | FINDINGS-REGISTER G-3; FIX-PROGRAMME B-17 |
| REJ-ADMIN-I18N | Admin second-language estate / admin translation programme (finding B-1, programme C-01 + its 12–18-PR phasing) — pointer: the decision record is DEC-ADMIN-AR in Phase 5 §5A; this line exists so the rejection is visible in one place | **REJECTED for this period (owner, 2026-12-04)** | DECISIONS-ADDENDUM |

## 12. COMPLETENESS STATEMENT (rewritten for this presentation version, coordinator #25)

**What changed vs the previous version (coordinator #23):** the same inventory,
restructured into phases for presentation, plus the owner's 2026-12-04 ~13:53
decisions applied (proposals approved → Phase 4; BNPL rejected → §11; engagement
module → DEC-ENGAGE in Phase 5). Statuses were also refreshed where newer evidence
superseded the #23 draft: FP batch 1 (bodies #33–#38) and batch 2's first slices
(#39, #40) are built and now sit in Phase 1 instead of "ready"; FP-A-51 is reduced
by the GAP-CLOSURE dtocheck pass.

**Counts — previous version → this version (canonical work lines):**

| Previous section | Lines | Lands in |
|---|---|---|
| §1 Merged | 6 | Phase 0 §0A (6) |
| §2 Open PRs | 20 | Phase 0 §0B (20) |
| §3 Now-staged | 22 | Phase 1 (22) |
| §4 Done-on-main | 22 | Appendix (22) |
| §5 Fix-programme free | 57 | Phase 1 (12 FP slices built since) + Phase 2 §2A/§2B (45) |
| §6 Money-frozen | 22 | Phase 3 (21) + §11 (FP-B-17 → REJ-BNPL, 1) |
| §7 Decisions | 38 | Phase 5 (37) + Phase 4 (DEC-C14 → PROP-DISC, 1) |
| §8 Ops/owner | 32 | Parallel track (32; OPS-EG-ACCT edited — aggregator only) |
| §9 Proposals | 19 | Phase 4 (19) |
| §9B B-6 lead-pick | 5 | Phase 2 §2C (5) |
| **Previous total** | **243** | |
| New canonical lines (previously present only as an overlap alias or an exclusion record, now given their own line so they cannot be lost) | +4 | PROP-MH (Phase 4), DEC-ENGAGE + DEC-C13 + DEC-C04 (Phase 5) |
| **This version — canonical work lines** | **247** | Phase 0: 26 · Phase 1: 34 · Phase 2: 50 · Phase 3: 21 · Phase 4: 21 · Phase 5: 40 · Parallel: 32 · Appendix: 22 · §11: 1 |

Non-canonical rows, listed so the arithmetic is auditable: 2 decision records in
Phase 5 §5A (DEC-PROP-OK, DEC-BNPL-REJ), 1 resolution pointer in §5A (DEC-C14 →
PROP-DISC), 1 cross-reference row in Phase 4 (the Egypt payment pack → FP-B-16),
1 pointer row in §11 (REJ-ADMIN-I18N → DEC-ADMIN-AR), and the 48-row Overlap Map
(§10 — grew by one row, #48, for the engagement module).

**Per-source placement (unchanged from #23, re-verified this cycle):**

- **Handoff programme (FINAL-REPORT-DRAFT):** lead orders 2 (both MERGED, Phase 0) ·
  §2 D-1..D-12 = 12 (Parallel + Phase 5) · §3 B-1..B-12 = 12 (Phase 0/Appendix/
  Phase 5) + B-3's 17 Q-rows · §4 R11-1..5 = 5 (Phase 3/Parallel) · §5 steps 1–12 +
  M6 = 14 (Phase 0/3/5) · §6.1 (prompt PRs + 15 C-rows) · §6.2 (DEC-C105) · §6.3
  (DEC-63) · §6.4 (3 PRs + blocker decisions + LP done + PROP-RATCHETS) · §7 (A1–A4,
  D14, D15, ~25 rows, item 16 + residual) · §8 batches 1–6 + dependabot + advisory ·
  §9 Q-1..Q-9 · §10 (OPS-S10) · extra p3 defect (STG-28). **All placed.**
- **Staged queue:** bodies #16–#32 = 17 bodies (Phase 1; #24 is the blocked redis
  note, STG-24-REDIS) + stage-b8-next (STG-NEXT) + #2849 LOW commit (STG-2849-LOW) +
  FP bodies #33–#39 built (STG-FP-A01/A02/A14/A24/A25/A09/A10) + body #40 and the
  remaining batch-2 slices IN-FLIGHT under coordinator #24 (STG-FP-A03/A04/A22/A15/
  A06/A32/A26/A11). **All placed.**
- **Audit findings:** 128 = A12 + B13 + C15 + D14 + E17 + F20 + G20 + H17. Placed as
  fix-programme slices: class (a) 60 (51 A-slices + 9 M-slices — Phases 1/2) ·
  class (b) 16 build slices + 1 rider (Phase 3) + **B-17 removed → REJ-BNPL** ·
  class (c) 15 (Phase 5; C-01 resolved by DEC-ADMIN-AR, C-13 resolved by DEC-C13,
  C-14 approved → PROP-DISC) · class (d) 15 (Phase 2 §2C + Phase 4) · class (e) 13
  (Parallel) · no-action 16 (Appendix AUD-CLEAN + watch items). Every finding ID
  appears in a phase or the no-action line, and §10 maps each to its canonical item.
  **All 128 placed.**
- **Decisions:** OWNER_QUESTIONS = 31 bullets (Phase 5 + Parallel cross-refs) ·
  programme C-01..C-15 = 15 (C-01/C-13/C-14 resolved as recorded in §5A; the rest in
  Phase 5, several as aliases in §10) · DECISIONS-ADDENDUM = the Arabic-only decision
  (DEC-ADMIN-AR) + this cycle's two owner records (DEC-PROP-OK, DEC-BNPL-REJ).
  **All placed.**
- **Ops/owner:** OPS-PREP batches (OPS-D2 A–D, OPS-D3 5 kinds) + programme
  E-01..E-13 (Parallel, with E-01/E-02/E-03 mapped to their handoff twins in §10
  #44; E-12 reduced to its aggregator half). **All placed.**
- **Competitor proposals:** round 1 = 9 gaps + top-5 · round 2 = G-1..G-20 — all in
  Phase 4 as owner-approved (G-3 excepted: rejected, §11), merged with their
  fix-programme slices per §10 #38/#39. **All placed.**

**BNPL sweep:** `BNPL / instalment / Valu` was swept across the whole document.
Result: the terms survive **only** in (1) §11 REJ-BNPL (the tombstone), (2) the
preamble and DEC-BNPL-REJ / DEC-PROP-OK, which record the rejection itself,
(3) alias text in §10 #9/#39 marking the removal, and (4) two clarifying notes —
PROP-DISC's "not credit/instalments" distinction and OPS-EG-ACCT's removal note.
No plan stream proposes an instalment product anywhere. FP-B-17 is deleted from Phase 3; the EG programme
chain now ends at FP-B-16; OPS-EG-ACCT keeps only the aggregator account; the
round-2 rank-2 "payment pack" line in Phase 4 lists COD/Fawry/wallets/InstaPay/
Meeza only. The discount subscription (PROP-DISC) is a prepaid discount card, not
an instalment product, and stays — as the owner instructed.

**Unplaced items: ZERO.** Every item from the previous version is still placed
(243 → 247 canonical lines, the +4 being alias/exclusion records promoted to lines,
itemised above); nothing was dropped in the restructure, and BNPL appears only
where the rejection itself is recorded.
