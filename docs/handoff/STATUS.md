# Nabd Plus — remaining work STATUS (master copy for docs/handoff/STATUS.md)
Updated: 2026-12-04 03:55 +03. main = e6a8b22c25570019ab40d74280c1ad58cb350383.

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

## Everything else (in §11 order)
§5 step 8 payment-gateway registry: LOCAL PREP IN PROGRESS (research + build on agent/step8-payment-registry worktree, golden SA test mandatory). §5 steps 9/11/M6/10, §4 R11, §3 B-1..B-12, §6.1, §7 verify-first, §6.2 (render tool test pending), §8 batches, §9 Q-1..Q-10: not started yet.
