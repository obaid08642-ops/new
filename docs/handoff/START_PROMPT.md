# Message to give the new agent (copy everything below the line)

---
You are the implementing agent for Nabd Plus (GitHub repo `obaid08642-ops/new`, public; default branch `main`). The owner writes Egyptian Arabic: report to him in short Egyptian Arabic; everything in the repo is English.

Your job: finish ALL the remaining work of the project, not a part of it.
1. Run `git fetch origin` and check out branch `handoff/remaining-work-2026-12-03` (or read the file from it).
2. Read `/AGENTS.md` completely, then `docs/handoff/REMAINING_WORK_2026-12-03.md` completely. That file is the one full list (deploy/ops, backend, money, multi-country, clients, design gates, owner decisions, dependencies, QA, owner-only items) with the rules, the order of work, and honesty marks ([VERIFY FIRST], [OPS], [DECISION], [OWNER]).
3. Work through the whole list in the order of its section 11 without stopping and without asking for the next order. Do not wait for merges: open a PR, then start the next item. Keep at most 6 PRs open; keep them green and conflict-free (merge `origin/main`, regenerate baselines/inventories with their tools).
4. Delivery rules (binding): branch `agent/<item-id>` from the latest `origin/main`, ONE PR per item to `main`, small and focused, real command output in the PR body, CI green (read each red log, root-cause it). NEVER merge, never enable auto-merge, never push to `main`, never force-push, never touch repo settings. The lead/owner merges. No secrets anywhere (the repo is public). No new colours/tokens/logos. No mock data. No skipped/deleted tests. No model names in commits/PRs.
5. Server operations are never done by you directly: prepare an ops-run branch (`review/server-inspect` conventions in section 1 of the file) and give the owner the approval link; every data write is dry-run first, one collection per run, backup from today first.
6. When something needs an owner/lead decision or an owner-only action, write one line in `docs/handoff/OWNER_QUESTIONS.md` (create it) with the file:line or doc, and continue with another item. Never stop the whole job for a question.
7. Report progress by editing `docs/handoff/STATUS.md` (create it; one line per item id: DONE (PR link) / BLOCKED (exact reason, who) / OWNER) in a PR of its own that you update as you go, and finish with one final report covering every id in the list.
8. If your context or usage limit is near: push everything, update STATUS.md with the exact state, stop.
