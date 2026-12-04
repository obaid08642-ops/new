# Nabd Plus — remaining work STATUS (master copy for docs/handoff/STATUS.md)
Updated: 2026-12-04 06:15 +03 (coordinator #6). main = e6a8b22c25570019ab40d74280c1ad58cb350383.

## FLUSH — owner direct order 2026-12-04 05:40 +03: the whole ready queue is PUSHED (all fresh-read verified at creation)
Pushed on the owner's direct order to open lead review, ahead of the usual 6-open cap (noted in every PR body):
- P0 backend = PR #2840 (backend/package-lock.json only, @ 7961b309; file list verified: cross-spawn 7.0.6->7.1.2 diff visible)
- P0 patient-app = PR #2841 (@ 72598b0b)
- P0 provider-app = PR #2842 (@ 8fdb009e)
- BLOCKER 2 mail-rotation fix = PR #2843 (@ 0033c903)
- B-2 step-up route list = PR #2844 (@ 928602ee)
- Step 9 patient-app = PR #2845 (@ 0b5bf09c)
- §6.1 ×3 = PRs #2846 (image-suggestions @ 25bd9dde), #2847 (shortage-reports @ dff156e6), #2848 (users-management @ dfaaa4e6)
- B-3 Q95 = PR #2849 (@ e7e1d96d)
- A4 orphan DTO = PR #2850 (@ 1b35e3a5)
- Step 8 PR 2 = PR #2851 (@ 07febe47) — STACKED on #2838 (base agent/step8-payment-registry); retarget to main when #2838 merges
- Step 8 PR 3 = PR #2852 (@ 8dbefc47) — STACKED on #2851 (base agent/step8-verify-refund-routing); retarget when PR 2 merges
- B-3 Q37 slot rule = PR #2853 (@ 7ad0e2dd) — built by coordinator #6 (see B-3 below)
- B-3 Q38 flat read = PR #2854 (@ e3dd403f) — built by coordinator #6 (see B-3 below)
Open agent PRs now exceed the old cap on the owner's explicit order; the lead reviews/merges. Old lane PRs #2828/#2829/#2832 can be closed (superseded by #2836/#2834/#2835).

## §3 B-3 — remainder SETTLED by coordinator #6 (verify-first, code read on main e6a8b22)
- Q37: PARTIAL on main (buffer applied to the list, but the list blocked on RESCHEDULED rows — rescheduling vacates the old slot — and approximated booking length with the candidate duration) -> FIXED in PR #2853: shared slot-overlap.ts (one rule: SLOT_BUFFER_MS + BOOKING_BLOCKING_STATUSES + slotConflictsWithBooking), list uses the booking's real slot_end; jest care availability set 4 suites / 23 tests PASS, tsc 0. Noted divergence left for the lead: care.service Q13 slotBlocked applies the buffer on BOTH sides (stricter than create()); not changed.
- Q41: DONE in substance — listDoctors main path is batched (Promise.all over the page slice, nextAvailable only for the first 10, 1-minute nextSlotCache); the serial path remains only in listByAvailability (bounded: first 10). A p50 re-measure needs the live server (deploy-gated, like B-10).
- Q38: PARTIAL on main (server-side flat mapping + app revert-on-failure existed, but GET returned the flat keys nested under `preferences` while the apps read them top-level — reload lost state; the app test mocked a flat GET and hid it) -> FIXED in PR #2854: normalizeNotificationSettings also spreads the flat keys at the top level (additive; nested shape kept); contract spec updated + round-trip case added (7/7 PASS, tsc 0).
- Q5: DONE — financial-ledger.tsx now reads GET /admin/finance/commissions/records (platformledgerentries provider_earning rows); the old invalid_date_range route collision is gone.
- Q16: DONE in substance — the governed web reorder puts chosen lines of the patient's own order into the local cart (ReorderPicker), which the pharmacy request flow submits; the legacy /orders/:id/reorder now refuses canonical pharmacy orders explicitly.
- Q29: code machinery DONE (pharmacy-expiry-indexes.ts plan/apply + scripts/pharmacy-expiry-indexes.ts, dup-safe); creating the indexes on the server is an OPS run (owner-approved; run 96u found them missing 2026-11-17) — not a code PR. Not in init-indexes.js and readiness does not report them (lead may still want the boot/health part).
- Q45: MOOT — the ambulance provider surface was removed with the ambulance system (D14); provider.patch.dto.ts accepts contact_phone/coverage_cities.
- Q47: DONE in substance — the website nurse page is served by GET /home-care/providers/:id from provider_profiles (nurseView). Leftover for the lead: GET /nursing/nurses/:id still reads the writer-less `nurses` collection and has NO caller in any client — remove or repoint (endpoint change, lead's call).
- Q48: DONE — GET /labs/:id is @Public, reads provider_profiles with a tight public projection, services = priced capabilities + own registered prices (labs.public-lab.spec).
- Q49: DONE — the parallel labcatalogs model has zero references in backend or any client; the one catalog is labs admin/catalog + lab_services.
- Q59: PARTIAL — DTO fixed (name_ar/name_en validated), suggestion stored as a pending change request, admin review exists, provider-app has the suggest UI. Residual: no `needs_info` state in the review flow and no patient-side (app/web) suggestion UI — a product-flow addition, queued after higher items.
- Q61: DONE in substance — admin guest-jobs page exists (list by status, publish/reject/close) with a nav link (AdminGuard) + page test. Residual minor: no hard delete (reject/close are the removal paths).
- B-3 is now fully settled: Q36/Q95/Q96/Q98/Q99 (#5), Q37/Q38 (PRs #2853/#2854), Q5/Q16/Q29/Q41/Q45/Q47/Q48/Q49/Q59/Q61 (above), Q97 = OWNER_QUESTIONS decision.

## §8 batch 1 — ESLint question SETTLED by coordinator #6 (evidence)
- CI runs NO eslint job for admin (patient-production-ci admin job = npm ci + tsc + admin_calls.py + next build; next build does not lint since Next 15). So the gate is "eslint no worse than the pristine baseline", measured locally:
  - Pristine main (eslint 9.39.1 + eslint-config-next 16.3.6): `npx eslint src` = 414 problems (390 errors, 24 warnings), exit 1 — the baseline is ALREADY red (pre-existing no-explicit-any etc.).
  - Batch-1 worktree (eslint 10.16.0 + eslint-config-next 16.5.0): SAME 414 problems (390/24). Rule-for-rule parity: only version-stamp lines differ (rule docs URLs + @typescript-eslint/eslint-plugin package rename).
- Decision: batch 1 admin proceeds WITH eslint ^10 + config-next ^16.5.0 (no lint regression; config-next 16.3.6 cannot run on eslint 10). Staged: stage-b8-admin (admin/package.json + package-lock.json), body PR-BODIES #15. Gates: npm ci OK, vitest 36 files / 137 tests PASS, tsc 0, eslint 414 = baseline.
- P0 backend full suite (p0-backend-test3.log): chunk 17/41 at last read, ZERO FAIL lines in completed chunks, still running detached (do not restart; final tally next cycle).

## P0 (lead order 2026-12-04): main is RED on the dependency audit — FIXED, PRs #2840-#2842 (see FLUSH above)
- Proven main-level, not PR-caused: the same Dependency audit / Trivy jobs fail on #2834, #2835, #2836, #2837, #2838, #2839 (fresh check-run reads), and none of those PRs touches dependency files. Verdict posted on #2834 (comment 7398042627). New advisories since ~2026-12-02: backend cross-spawn (critical), websocket-driver (critical), engine.io, ws, socket.io-adapter (via ws), mongoose; patient-app cross-spawn + ws; provider-app cross-spawn + websocket-driver + ws. Baseline entries (backend fastify + nodemailer; the Expo/Firebase lists in the two apps) untouched, exactly as ordered.
- Three P0 PRs built and verified locally, READY-TO-PUSH at the head of the queue (cap is 6/6 with #2834-#2839 open — push each the moment a slot frees): agent/p0-dep-audit-backend (lockfile only: cross-spawn 7.1.2, engine.io 6.6.13, socket.io-adapter 2.5.9, ws 8.23.1, websocket-driver 0.8.3, mongoose 8.24.12; tsc 0, nest build 0, full-suite failures PROVEN environmental by coordinator #4: every failing suite is a MongoMemoryServer suite and the log carries the explicit error 'available disk space … less than required minimum of 524288000' (/tmp 512 MB tmpfs filled); standalone re-runs of admin-audit-chain + concurrency-races + pdpl-compliance pass 33/33 in BOTH the P0 worktree and pristine main (work/p0-backend-standalone*.log); a clean full re-run with a disk-backed TMPDIR is in flight (work/p0-backend-test3.log)), agent/p0-dep-audit-patient-app and agent/p0-dep-audit-provider-app (same within-major bumps + one targeted overrides entry pinning engine.io-client's ws to ^8.23.1, because engine.io-client — even at its latest — pins the vulnerable ws ~8.21.0). No --force, no new baseline entries, no ignores, no package needed a major.
- Honest evidence note: the sandbox blocks the npm audit endpoint (403), so before/after evidence is an OSV/GHSA sweep of each runtime lockfile + the lockfile version diffs; each P0 PR's own CI audit jobs are the final proof. Trivy scans backend/ and clears with the backend PR.
- Also failing on #2834/#2835: "live" / "live gate (shard 4/5)" — unrelated to dependencies or the PR diffs; flagged for the lead.

## Step 8 PR 2 — READY-TO-PUSH (behind P0)
- agent/step8-payments-pr2 (staged, 3 files): verify/refund route by the gateway recorded on each transaction (adapterForTxn; recorded == boot gateway returns the boot instance itself, legacy rows keep the boot adapter), webhook receiver refuses a provider/gateway mismatch. Gates: tsc 0, nest build 0, jest payments+moyasar+markets 33 suites / 303 tests pass, dtolint 0, dtocheck 718 routes 0 mismatches. Push after #2838 (PR 1) merges.

## D-1 deploy prep — PREPARED, PUSH BLOCKED (owner action needed)
- Inspected tools/ops/RUN and tools/ops/tasks/60-deploy-main.sh on main and on review/server-inspect (via GitHub connector reads).
  - On main: tools/ops/RUN is comments-only; 60-deploy-main.sh does NOT exist on main (it lives only on review/server-inspect). Tasks 97-free-old-predeploy, 93-free-unused-images, 96m-clamav-state also exist only on review/server-inspect — all 7 D-1 tasks verified present there.
  - On review/server-inspect (head 4d99eb5e): RUN still holds run-146 list (98u, 96i, 96r, 96j). 60-deploy-main.sh line 22 pins old SHA e4eba4393b45cce253fb449507acbb4287ebf6ae.
- Prepared update (verified: exactly 1 line differs in 60-deploy-main.sh):
  - tools/ops/tasks/60-deploy-main.sh line 22 -> SHA=${OPS_RELEASE_SHA:-e6a8b22c25570019ab40d74280c1ad58cb350383}
  - tools/ops/RUN -> release:e6a8b22c25570019ab40d74280c1ad58cb350383 + tasks in order: 97-free-old-predeploy, 93-free-unused-images, 60-deploy-main, 96m-clamav-state, 96r-mongod-kill-window, 96j-mongo-cache-check, 96h-mongo-restarts
  - Local copies: ~/workspace/nabd-remaining/work/d1-ops/ (RUN content in d1-stage/tools/ops/RUN; edited script in d1-ops/60-deploy-main.sh)
- PUSH BLOCKED: connector push_files to review/server-inspect failed: "403 Resource not accessible by integration" on PATCH git/refs/heads/review/server-inspect. Remote RUN re-read after the attempt: unchanged. The Muse GitHub App cannot update this branch ref.
- OWNER ACTION (exact): either (a) push the two prepared files to branch review/server-inspect yourself (any GitHub web edit of tools/ops/RUN + line 22 of tools/ops/tasks/60-deploy-main.sh works), or (b) grant the Muse GitHub App permission to update review/server-inspect. The push triggers workflow "server-ops" (server-inspect.yml), which then waits in GitHub Actions -> run -> "Review pending deployments" -> Approve (production environment). Do NOT approve/run during 03:00-05:00 UTC. After the run, the deploy log must show "status: deploy ... release=e6a8b22c health=ok" and "DONE main@e6a8b22c live".
- The deploy itself was NOT run by the agent (by design; owner approves).

## §6.4 design gates — decidable slices DONE locally; remaining counts = documented blockers only
- Fresh state 2026-12-04: #2828, #2829, #2832 all open, mergeable_state=dirty. update_pull_request_branch failed on #2828 ("merge conflict between base and head") — connector cannot resolve true conflicts, and no live browser is available to this agent. Superseding agent PRs were prepared from the PR diffs re-applied onto current main (e6a8b22), baselines regenerated with each gate's --update (coupled raw-color + client-token-sync together), all gates re-run green locally:
  - agent/gate-no-left-right-slice2 (supersedes #2829): PR #2834 OPEN (fresh-read verified: 15 files, head bbaae24c). no-left-right 46 -> 27. #2829 can be closed by lead/owner.
  - agent/admin-alpha-color-mix (supersedes #2832): PR #2835 OPEN (fresh-read verified: 4 files, commit 63e83881). no-raw-color 256 -> 250, client-token-sync 201 -> 195.
  - agent/admin-globals-foundation (supersedes #2828): PR #2836 OPEN (fresh-read verified: 3 files, commit eb6aebeb). no-raw-color 256 -> 240. (#2835/#2836 both touch no-raw-color.baseline.json against main; after one merges the other needs a baseline regen.)
- Gate counts on main verified by running the gates: no-raw-color 256, no-left-right 46, client-token-sync 201, no-literal 4, no-emoji 0 — exactly the handoff numbers.
- Patient remainders researched to their blockers: patient-app 2 = 'silver' tier id (API-coupled); patient-web favicon = brand-logo SVG gradient; manifest theme_color = generated theme-color.ts exports only bg.canvas. All are [DECISION] items in OWNER_QUESTIONS.md. Provider raw-color 198 / CTS 166 / no-left-right last items / no-literal 4 / admin chart+brand colours / runtime-contrast 21 / locale-parity 3 stop at the documented blockers in OWNER_QUESTIONS.md.

## §5 step 8 (payment plugin per market) — PR 1 of 3 OPEN
- PR #2838 (agent/step8-payment-registry @ 7991b5fd): MarketConfig.payments + validator + SA seed data + payment-gateway-registry (per-market selection keyed by MarketContext) + PaymentsService create-intent/capabilities wiring. Golden: 42-case SA selection equivalence with selectGateway + byte-identical Moyasar create/refund bodies. Local gates: tsc 0, nest build 0, 35 jest suites / 321 tests pass, dtolint 0, dtocheck 0 mismatches.
- Remaining step 8: PR 2 = verify/refund routing by the gateway recorded on each transaction + payments/webhook/:provider routing; PR 3 = moyasar/* module routes by gateway. Both wait for a free PR slot (5 agent PRs open of max 6) / #2838 review.

## Verify-first results (coordinator #2 research, work/PREP-C.md)
- §3 B-1: DONE on main, no PR needed — GET /provider/kyc/replacements returns only type/reason/status (lead decision 2026-11-17), projection excludes file fields, guard restricts rejected/needs_changes providers to that route + upload; spec provider-replacement-docs.spec.ts pins it.
- §5 step 11: the Saudi-literal lint EXISTS (test-market-isolation.spec.ts). The BH journey suite does NOT exist yet; it is blocked on M6 + a BH payments section (BH payments fail closed by design until then).
- §5 step 9: remaining literals inventoried per app in PREP-C.md (patient-app ConfigManager SA/SAR/+966 + Riyadh map centres; patient-web 3 capabilities BFF routes pin z.literal("SAR"); provider-app location defaults; admin has no market switcher).
- §5 M6: gateway amount conversion still toHalalas (exponent 2) in MoyasarAdapter; toMinor(currency) exists and is SAR-equivalent — M6 routes conversion through it per market currency, after step 8 PR 1.
- §5 step 10: ADR drafted (work/stage-step10/docs/platform/STEP10-DATA-PLANE-ADR.md) — directory hash(phone) -> {home_market, cell}, cell template, residency inventory; no data move (R19 = owner).
- §4 R11: shadow plugins sit beside the doubles everywhere (M2-M6a); R11-3 (stop writing doubles, per collection) is still real work — ledger first (its readers are shadow-first). The 7-day clean-invariant gate is an owner-approved ops check.

## Everything else (in §11 order)
- §3 B-2: BUILT (coordinator #4) — 22 @StepUp() added route-by-route from the Q66/Q89 inventory (finance config/payouts, finance approvals decide, order refund, RBAC roles+assignment, impersonation start, authority provider suspend, legal policy PUT, system/permissions PUT, both returns decide surfaces, insurer writes + claims decide) + new pinning spec step-up-route-list.spec.ts. Stage: stage-b2 (11 files), PR body in PR-BODIES.md #11, gates in work/b2-ci2.log.
- §3 B-7: DONE — verified by coordinator #3 (no community module; home-community-c13.spec.ts pins the leftovers gone).
- §6.1: ALL THREE slices BUILT + VERIFIED (coordinator #4) — recount: only 4 bare prompt( calls existed (3 files), not 18/10. image-suggestions (vitest 3/3), shortage-reports (3/3), users-management reject/suspend with the 5-char rule (2/2). Stages stage-61-1/2/3, bodies PR-BODIES.md #7-9. Admin prompt( count is now zero across the three PRs.
- §5 step 9 patient-app slice: BUILT + VERIFIED (coordinator #4) — market defaults from /config/market with SA literals as offline fallback; jest 8/8, tsc 0. Stage stage-step9-patient, body PR-BODIES.md #10. Map centres filed in OWNER_QUESTIONS (no centre field in the client view).
- §7 quick verifies (coordinator #4): A2 leaderboard — no backend hits left, tentative DONE; A4 skin analysis — removal pinned by ai-skin-analysis-removed.spec.ts, tentative DONE; D14 ambulance — NOT settled, emergency module still present, deeper read owed at its slot.
- CI watch (coordinator #4, fresh reads): all six open PRs (#2834-#2839) show the SAME failure set — the 4 main-level audit/Trivy jobs (the P0 PRs' job) plus 'live' + 'live gate (shard 4/5)', which also fail on the docs-only PRs #2837/#2839 and run against the deployed server: server-level, not PR-caused. No PR-specific failure anywhere.
§3 B-3..B-12 remainder, §7 remainder, §6.2 (render tool test pending), §8 batches (inventory done, PREP-C), §9 Q-1..Q-10: in prep / not started.

## Coordinator #5 updates (2026-12-04)
- §3 B-3: Q36 DONE (slot_held_by_another + spec; fails closed), Q95 BUILT (stage-b3-q95, PR-BODIES #12; jest medical-reports 3 suites/14 tests PASS), Q96 DONE in substance (ownership+eligibility+dedupe; residual client amount -> OWNER_QUESTIONS note), Q97 STILL OPEN -> OWNER_QUESTIONS decision (family-group exception?), Q98 DONE (presigned upload closed 410), Q99 DONE (webhook fail-closed). Remaining un-reverified B-3 rows for next cycle: Q5/Q16/Q29/Q37/Q38/Q41/Q45/Q47-Q49/Q59/Q61.
- §3 B-4: no fastapi service in this repo; patient-web local-date helpers are deliberate browser-local calendar math; one cosmetic bare toLocaleString in admin nursing-portal. No slice built. B-5/B-8: DECISION, already in OWNER_QUESTIONS. B-6: LEAD PICK filed (groups m6/admin/parity/doctor). B-9: DONE end-to-end (pharmacy order chat both sides). B-10: BLOCKED on D-1 deploy. B-11: DEFERRED per handoff. B-12: OWNER keys.
- §7: A1 DONE, A2 DONE, A3 DONE, A4 DONE (+ orphan-DTO slice stage-a4, PR-BODIES #13, tsc 0), D14 ambulance DONE (deep read: dispatch removed + spec-pinned; only the 997/999 dial number, an icon, and the no-ambulance-fee test remain).
- §8 batch 1: admin slice IN FLIGHT (wt-b8-admin: jsdom ^31.0.1, vitest ^5.1.2, eslint ^10.16.0, @types/node ^22 per UPGRADE_PLAN_MAJORS; install done, vitest running; tsc+eslint chained). patient-web slice (vite ^8 + vitest ^5, pnpm) NOT started — next in batch 1. Batch 2 without nodemailer per plan.
- §9: Q-1 recommendations — #2015 CLOSE (stale, dirty, 85 files, untouched since 2026-10-31), #1924 CLOSE or re-scope (dirty, 96 files, since 2026-10-29), #1897 salvageable (blocked not dirty, 1 file) — lead decides. Q-2: needs-review regeneration via audit-table.mjs is its own design-docs PR; not run (never hand-edit; nr-key shift). Q-3: PROGRESS.md 8,045 bytes, gate counts stale (708/1418/365 claimed vs 201/256/4 verified) -> fix in the queued docs refresh.
- CI watch (coordinator #5, fresh read): #2837 completed 25 success / 4 failure = exactly the main-level P0 set (dep audit x3 + Trivy); no PR-specific failures. Cap still 6/6 — no pushes this session.
- P0 backend full suite (p0-backend-test3.log): still RUNNING at chunk 12/41, zero FAIL lines in completed chunks (formerly disk-failing suites pass with TMPDIR on disk). Do not restart; read the final line next cycle.
- BLOCKER 2 (lead order 2026-12-04): ROOT CAUSE FOUND + FIX BUILT — the Dec 2026 rotation made Resend the drilled failing provider; its SDK error message ('resend drill failure') was stored verbatim as last_error instead of the shared 'resend_http_500' format. Fix + SDK-path regression spec in stage-mailfix (PR-BODIES #14), gates green (mail spec 25/25, tsc 0, build 0); queued directly behind the P0 x3. The journey test/assertion were NOT touched.
