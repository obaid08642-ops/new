# Lead review of MASTER_WORK_LIST.md: APPROVED with amendments (2026-12-04)

Reviewed in full (all 556 lines). Row counts were re-checked against the text: Phase 1 = 34 STG lines, Phase 2 = 9 M + 36 A + 5 D = 50, Phase 3 = 21, parallel track = 32 OPS lines. Spot checks on `main` agree with the "DONE-ON-MAIN" claims for the leaderboard, skin-analysis and community removals (each has a removal spec). I did not re-audit the 128 findings themselves. The phase structure, the market-chain order (M-01 to M-05) and "no second market takes real traffic before M-05" are APPROVED.

## A. Amendments (binding, they change the list)
1. **Cap is 5 open PRs, not 6** (CI capacity: the 5 live-gate shards take 24-31 min each and the runners are saturated). One new PR per merged PR. No `merge origin/main` into a green PR; batch by theme (see LEAD_ORDERS.md). Money, security and health-data PRs stay one item per PR.
2. **Add to Phase 0:** PR #2858 (lead): the live gate skips its 5 shards for PRs that only touch docs/native apps/design-gate files/.gitleaksignore. PR #2856 (lead): gitleaks fingerprints. The lead will close #2828/#2829/#2832 (superseded).
3. **Add a CI line to the Parallel track (lead-owned, `.github/**` is not for agents):** CI-2 extend the scope-skip to Backend build and tests, runtime contrast, fuzz and CodeQL for client-only PRs; CI-3 optional: run the live gate on `main` after merge for non-money backend PRs (needs the owner's decision).
4. **OPS-D1 (deploy) is done by the lead, not by the owner pushing files:** the agent's GitHub App cannot push `review/server-inspect`, the lead can. The release pin (`60-deploy-main.sh` line 22) is set to the `main` SHA at run time and the `release=` line is checked in the log. More than 30 merged commits are undeployed: D-1 goes first, right after the P0 stack is green on `main`, then again after Phase 0. The owner only approves the run.
5. **Sequencing:** Phase 4 (features) does NOT start building before: Phase 0 merged, `main` green, D-1 deployed, Phase 1 pushed, and the market chain M-01..M-05 started. Until then only specs/ADRs for Phase 4 features. One feature build at a time. The launch rule (owner 2026-11-17: only the remaining technical work now) stands: features come after the launch-critical work.
6. **Phase 4 order change:** PROP-ACCESSLOG moves to #1 (PDPL: owner decision 22 / issue #341 asks for a health-record access log; it is compliance, not a nice-to-have).
7. **Priority inside Phase 1:** STG-NEXT (Next 16.4.6, 7 live advisory ranges) and the security/booking fixes first: STG-FP-A01 (impersonation write-block), A-03/A-04 (auth), A-24 (booking compensation), STG-17 (route roles), STG-2849-LOW. Each of those is its own PR and the lead reads the full diff. The non-security dependency majors (STG-16, 19, 20, 21, 22, 23, 26, 27) go LAST: they are not launch needs; `@simplewebauthn` (admin passkey login) needs an end-to-end browser test after deploy before it counts as done.

## B. Conditions on owner-approved features (do not build past these without the owner's explicit yes)
- **PROP-D15 AI scribe:** consultation audio is health data. The owner's rules forbid sending code or data to unknown providers (no free-API routers) and decisions 21-23 (hosting, PDPL, licensing) are open. The ASR spike uses synthetic or consented test audio only, a self-hosted or owner-approved provider only, nothing from real consultations until the owner approves the provider and #340/#341.
- **PROP-SINA symptom front door:** only through the existing single assistant (decision 7), inside the behaviour limits of decision 15 (the 120-prompt test set must still pass), no diagnosis claims, no skin-analysis revival (A4 stays removed).
- **PROP-MH mental-health lite:** the PHQ-9 self-harm item must show the existing urgent-help number only (no in-app crisis handling: owner decision 8 stands for everything outside the lite slice); a doctor reviews the questionnaire text before launch.
- **PROP-D11 e-claims:** relay only (decision 35): initiate and track, never adjudicate.
- **PROP-DISC discount subscription:** build entitlement scaffolding only; no selling, invoices or VAT treatment until the accountant/legal question is answered (the accountant note is postponed by the owner).
- **FP-B-16 Egypt payments** stays FROZEN until DEC-EG and the aggregator account.

## C. Lead decisions (Phase 5C); the owner may overrule any of them
- DEC-B6PICK: FP-D-03 (doctor alignment) first, then FP-D-01, D-02, D-04, D-05.
- DEC-NOLIT4: exempt the 4 in the baseline note, with the reasons (one string pinned by a contract test the agent may not edit, three API status keys).
- DEC-NOLR7 and DEC-NOLR12: exempt, with the reason written in the baseline note (safe-area paddings, the 50% overlay centre and hitSlop are physical by design).
- DEC-B5 (#2777): confirmed: a booking with no scheduled time is cancelled after the 24 h gate with a 100% refund.
- DEC-Q96: drop the client-supplied refund `amount`; the server derives it from the stored booking payment.
- DEC-Q47: remove the writer-less `GET /nursing/nurses/:id` if no client calls it (grep all clients first); no repoint.
- DEC-C05 (photo_licence): option (a), extend the existing ProviderProfileEditor and the radiology route (fewer screens, decision 27).
- DEC-B3 (NestJS 12 family) and S8-B3/B4/B5: stay on NestJS 11 and TypeScript 5.9/6 until after launch; not a launch need and a framework major is the wrong risk before launch.
- DEC-C04: the lead picks the survivor for the non-money duplicate pairs; money and insurance pairs go to the owner.
- Still the owner's: DEC-EG (ask first), DEC-ENGAGE, DEC-LIGHT, DEC-AICOLOR, DEC-SILVER, DEC-MANIFEST, DEC-C105, DEC-B8/C11, DEC-TAX, DEC-RESIDENCY, DEC-BLUEPRINT, DEC-63, DEC-S7PEND, DEC-Q97, DEC-MAPCENTRE, DEC-SWITCHER, DEC-FLAGS, DEC-NODEMAILER, DEC-C06, DEC-C02, DEC-C03, DEC-C09, DEC-C12, DEC-C15.

## D. How the agent proceeds
Work the list in phase order with the amendments above. Keep `docs/handoff/STATUS.md` current and put every owner question in `docs/handoff/OWNER_QUESTIONS.md`. The lead reviews and merges; a PR that is not merged is not done.

## E. Owner answers received 2026-12-04 (recorded by the lead)
- The conditions in section B are ACCEPTED by the owner as written (AI symptom front door, mental-health lite, discount subscription and the rest stay exactly as conditioned).
- **DEC-EG: the owner wants to LAUNCH EGYPT.** Open: whether Egypt goes first, or Egypt and Saudi Arabia together, and which domain/hostname Egypt uses. The lead's proposal is below; the owner confirms three points (order, v1 scope, domain) and then it becomes the plan.
- Engineering does not wait for those answers: the market chain M-01..M-05 and the step-8 stack are on the critical path for ANY second market, whichever launches first. After Phase 0 and the D-1 deploy, Phase 2 section 2A is the top engineering priority; the Egypt data/config pack (locations, catalogue registrations, onboarding field sets, licence types, MarketConfig values, legal text placeholders) is built as data only and is not switched on.

### Lead proposal for Egypt (to confirm with the owner)
1. **Order:** both markets stay on one platform. The market that goes live first is decided by which owner/legal path is clear first (Egyptian partner + lawyer + payment aggregator account vs Saudi licensing/hosting issues #340/#341/#342), not by engineering. Technical work is identical for both.
2. **Egypt v1 scope (proposal):** Arabic, EGP, Africa/Cairo, +20 phone rules, doctor booking and video consultation, pharmacy order broadcast with offers, lab and radiology booking. Payments: cash on service first; one local aggregator (card, wallets, Fawry-style reference) as the next slice (FP-B-16, frozen until the account exists). Not in v1: insurance, home nursing, mental-health lite, discount subscription (their commercial/legal parts are not ready).
3. **Domain:** one backend, one app binary, one admin; the market is resolved by the server (MarketContext), never by a client claim. Web: start with a subdomain of the main domain for Egypt (no registration needed, same certificates and Cloudflare), keep room for a country domain later mapped to the same market through MarketConfig `branding.domain`. Needs a small slice: host-to-market resolution (a hint, never trusted over the account's market), per-market hreflang/sitemaps, and per-domain deep-link files for the apps.
4. **Owner/legal items for Egypt (no agent can do them):** the partner (operator legal entity: who issues invoices and holds the gateway account), a lawyer (health-data and licensing rules, and whether Egyptian data can sit in the same cell), an accountant (tax/e-invoice), the aggregator account and keys, Egyptian licensing paths for providers, local legal texts.
