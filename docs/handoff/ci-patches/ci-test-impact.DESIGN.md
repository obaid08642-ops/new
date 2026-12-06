# B(v) — Test impact analysis: design note

Implements the reviewer's five conditions for test impact analysis, as
relayed by the owner on 2026-12-05 (Arabic originals preserved in
`CI-SPEED-PROPOSAL.md`, outcome section of 2026-12-05 ~13:53 +03). The change
itself is `ci-test-impact.patch` in this folder; it lands **after**
`ci-cache.patch` and `ci-jest-shard.patch`.

## The mechanism

- **Selection (pull requests only).** The `backend-tests` job diffs the PR
  base against its head and hands the changed-file list to
  `backend/scripts/select-suites.mjs`. The selector runs
  `jest --listTests --findRelatedTests <changed backend sources>` and writes
  the resulting suite list to a file. The chunked runner, when
  `JEST_SUITE_LIST` points at a readable file, runs only the listed suites —
  intersected with its own discovered set, so a stale or foreign path can
  never invent a suite. Selection composes with the ×4 sharding: select
  first, then partition across shards.
- **Everything else in the job is untouched.** Contracts build, typecheck and
  build run in full on every PR; selection can only ever skip *tests*.

## Condition by condition

**(1) The full live gate stays merge-blocking for any PR touching backend,
packages, ops, .github, money, permissions, or markets paths.**
The live gate's scope job already forces the full gate for any file outside
its skip list (`docs/`, `provider-app/`, `patient-app/`, `tools/design/`,
`.gitleaksignore`) — every path named in this condition is outside that list,
so the guarantee already held. The patch adds an **explicit** force-full
check for `^(backend/|packages/|ops/|\.github/)` ahead of the skip-list test,
with the money modules (`payments`, `billing`, `payouts`, `moyasar`,
`finance-engine`, `finance-integrity`, `refund-policy`), the permissions
machinery (`backend/src/common` guards/decorators, `modules/auth`) and the
markets module named in its comment. Behaviour today is identical; the point
is that a future skip-list edit can no longer silently weaken the guarantee.
The required check `live` still runs on every PR and still passes only when
every shard passed (or the scope job legitimately skipped them).

**(2) Selection skips tests only; if the selector fails or a shared file
changed, fall back to the full run.**
The selector's contract is *write a list, or write nothing — and nothing
means full*. It writes nothing when: the changed list is empty/unreadable;
any changed file is outside `backend/`; any changed file matches the shared
list (`package.json`/lockfile, `tsconfig*.json`, `jest*.config.js`,
`backend/test/`, `backend/src/common/`, `backend/src/config/`,
`backend/src/constants/`, `app.module.ts`/`main.ts`/`instrument.ts`,
`backend/scripts/`, `packages/`, `.github/`); or the Jest selection errors
or returns empty. The workflow step additionally tolerates a selector crash
(`|| echo ::warning::`) so a selector bug degrades to full runs, never to a
red job or a silently reduced suite. On the runner side, a missing,
unreadable, or empty-after-intersection list file likewise means the full
suite. The shared list exists because `--findRelatedTests` follows the
import graph only — it cannot see dependencies via string module names, DI
tokens, config, fixtures, or DB state (the blind spot measured in the CI
study); the shared-file fallback is what covers that blind spot on the PR
path, and condition 3 covers the rest.

**(3) Full suite after every merge on main and nightly; on red, revert.**
The patch adds `push` to `main` and a nightly `schedule` (`23 1 * * *`) —
plus `workflow_dispatch` — to `patient-production-ci.yml`. The selection
step is `if: github.event_name == 'pull_request'`, so on push/schedule/
manual events no list file can exist and every job, including the Backend
suite, runs in full. **Revert is a process rule, not code:** if a post-merge
or nightly full run goes red, the merge that introduced the red is reverted
(first, before any forward fix on main), and the reverted change re-lands
only as a new PR whose selection — or full run — is green. This note is the
record of that rule; the reviewer owns enforcing it at merge time.

**(4) Required check names do not change, especially live.**
No job that produces a required check is renamed by this patch set. Across
all three patches: `live` stays `live`; `live gate scope` and the shard
names stay; and the Backend required check stays **`Backend build and
tests`** — in the shard patch that name moves from the single job to the
aggregator gate job (green only when build + all shards are green), which
is exactly why the shard patch needed no branch-protection change either.

**(5) Every CI-change PR description carries before/after timing measured on
a real PR.**
`README.md` in this folder is written as the reusable PR body: it carries
the measured baseline (#2875: 33.2 min wall / 172.8 runner-min; Backend
13.4–13.8 min; #2877: 13.7 min with the live gate scope-skipped), the
measured selection evidence (230/927 suites = 24.8% on #2881's files) and
the measured shard ratio (≈3.0×), with the modelled "after" figures clearly
labelled as models. The reviewer replaces the modelled afters with the
applying PR's own CI numbers — that replacement is part of the condition,
and the README says so.

## Known limits (stated, not hidden)

- Selection quality is bounded by the import graph; the mitigations are the
  shared-file fallback (condition 2) and the post-merge + nightly full runs
  (condition 3). A missed suite is therefore caught within a day, not never.
- A PR that deletes a backend source file makes `--findRelatedTests` receive
  a path that no longer exists; Jest errors, and the selector falls back to
  the full suite. Safe, occasionally slower — accepted.
- The nightly/post-merge triggers run the *whole* Patient Production CI
  workflow (all jobs), not only the Backend job — that is the plain reading
  of "the full suite runs after every merge", and the workflow's concurrency
  block already anticipates main/schedule runs (they are never cancelled).
