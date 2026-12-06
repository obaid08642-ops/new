# CI patches for the reviewer — Option B(ii), B(iv), B(v)

**Why patches:** the Muse GitHub App will **not** be granted the Workflows
permission (reviewer decision, 2026-12-05). The three remaining Option B
changes are therefore delivered as unified-diff patch files in this folder;
the reviewer applies them in his own PR(s). Prepared against **main
`625d5a32c00e`** (2026-12-05). No GitHub writes were made by the agent for
these changes.

**Application order** (each patch's base includes the previous ones):

1. `ci-cache.patch` — base: current main.
2. `ci-jest-shard.patch` — base: main + `ci-cache.patch`.
3. `ci-test-impact.patch` — base: main + `ci-cache.patch` + `ci-jest-shard.patch`.

Each patch was verified locally by applying the sequence to scratch copies:
all three apply cleanly in order and reproduce the intended files
byte-for-byte.

---

## 1. `ci-cache.patch` — B(ii): cache the MongoMemoryServer binary

One file: `.github/workflows/patient-production-ci.yml` (+14 lines). The
`backend` job gains a job-level `MONGOMS_DOWNLOAD_DIR` and one `actions/cache`
step (the repo's existing v4 pin) for that directory, keyed on
`backend/package-lock.json`. Dependency caching already exists in this
workflow (`setup-node` cache); the one artefact re-downloaded on every job was
the ~82 MB mongod binary mongodb-memory-server fetches at first use.

## 2. `ci-jest-shard.patch` — B(iv): shard the Backend suite ×4

Two files:

- `backend/scripts/run-tests-chunked.mjs` — optional sharding: with
  `JEST_SHARD_COUNT` / `JEST_SHARD_INDEX` set, the runner partitions its
  sorted suite list by interleaving (file *i* → shard *i* mod 4) and runs
  only its partition. Unset env = today's behaviour, byte for byte. Invalid
  env exits 2. Inside a shard nothing changes: chunks of 22, a fresh Jest
  process per chunk, split-on-heap-exhaustion.
- `.github/workflows/patient-production-ci.yml` — the test step moves out of
  the `backend` job (which keeps contracts build + typecheck + build, renamed
  "Backend build") into a `backend-tests` matrix job (4 shards,
  `fail-fast: false`), plus a `backend-tests-gate` job.

**Required-check naming (reviewer instruction, 2026-12-05):** the gate job
carries the name **`Backend build and tests`** — the exact name the single
Backend job produces today (verified in the workflow on main, job `backend`,
and in the check runs of every recent PR). The gate is green only when the
build job AND every shard are green, so the guarantee behind the required
check is unchanged and **no branch-protection edit is needed**. (This
supersedes the earlier staged note that proposed adding a new required check
named "Backend tests (all shards)" — that name now appears only on the
per-shard jobs, which are not required checks.)

The mongod cache step from `ci-cache.patch` moves with the tests into the
matrix job (it is only ever consumed there); if the two patches land in order,
the net workflow effect of the cache inside the old `backend` job is a move,
not a duplicate.

## 3. `ci-test-impact.patch` — B(v): test impact analysis

Four files; design and the condition-by-condition mapping live in
`ci-test-impact.DESIGN.md` in this folder. Summary:

- `backend/scripts/select-suites.mjs` (new) — the selector. On a pull request
  it reads the changed-file list and either writes an impacted-suite list
  (via `jest --listTests --findRelatedTests`) or writes **nothing**. Every
  doubt — selector failure, a shared/common file changed, a change outside
  `backend/`, an empty selection — writes nothing, and nothing means the
  **full suite** runs.
- `backend/scripts/run-tests-chunked.mjs` — when `JEST_SUITE_LIST` points at
  a readable file, the run is limited to the listed suites, intersected with
  the discovered set (a stale path can never invent a suite); missing /
  unreadable / empty-after-intersection ⇒ full suite. Selection composes
  with sharding (select first, then partition).
- `.github/workflows/patient-production-ci.yml` — the `backend-tests` job
  checks out with `fetch-depth: 0`, gains the PR-only selection step, and the
  workflow gains `push` to `main` and a nightly `schedule` trigger: the full
  suite runs after every merge on main and every night (condition 3).
  Selection is pull-request-only; push/schedule/manual runs never select.
- `.github/workflows/live-gate.yml` — the scope job gains an explicit
  force-full check for `backend/`, `packages/`, `ops/`, `.github/` (the money
  / permissions / markets code lives under those paths). Behaviour today is
  unchanged — those paths were already outside the skip list — the check pins
  condition 1 explicitly so a future skip-list edit cannot silently weaken
  it. The required check name `live` is untouched.

---

## Before / after timing (condition 5: measured on real PRs)

Measured baseline (real check runs via the GitHub connector, 2026-12-05;
full table in the CI study, `CI-OPTIONS-MEASURED.md`):

| Measure | Before |
|---|---|
| PR #2875 full suite (34 checks) | **33.2 min wall, 172.8 runner-min** |
| Live gate on #2875 | 5 shards, 23.0–30.3 min each; Σ 125.1 min = 72% of all minutes |
| Backend job ("Backend build and tests") | **13.8 min** (#2875), 13.4 min (#2873), 13.7 min (#2877) |
| PR #2877 (live gate skipped by scope) | 13.7 min wall, 51.8 runner-min — proof impact-scoping already works for the live gate |

Measured selection/sharding evidence (local experiments, 2026-12-05):

- `jest --findRelatedTests` on PR #2881's changed files selected **230 of
  927 suites (24.8%)**, including every directly relevant spec — near the
  worst case, since `market-time.ts` is imported almost everywhere.
- Jest sharding, local experiment (130-suite subset, 4 shards): shard walls
  118s / 213s / 156s / 148s, Σ 635s → **ratio ≈ 3.0×**.

Modelled after (to be replaced by the applying PR's own CI numbers — the
reviewer's condition 5 asks for the before/after pair in each PR description;
the "after" column below is a model, not a measurement):

| Change | Modelled after |
|---|---|
| ci-cache | Backend job loses the per-run ~82 MB mongod download + extract; measure on the applying PR |
| ci-jest-shard | Backend tests wall ≈ 13.7 × (1/3.0) ≈ **~4.6 min** + per-shard setup; total Backend minutes ≈ constant (buys wall-clock, not minutes) |
| ci-test-impact | For an A-45-shaped PR: ~25% of suites selected → Backend ≈ **~6–7 min**; leaf changes select far less; shared-file changes stay full by design |

## Local validation performed for this patch set (2026-12-05)

- Patch integrity: the three patches apply in order to scratch copies of the
  main files and reproduce the intended results byte-for-byte.
- YAML: all four resulting workflow files parse (`yaml.safe_load`); job graph
  of the shard result verified — gate job `name: "Backend build and tests"`,
  `needs: [backend, backend-tests]`.
- Runner/selector: `node --check` passes on the modified runner and the new
  selector. The selector's decision function was exercised on 11 sample
  change sets: leaf/module changes select; `src/common`, `package.json`,
  `app.module.ts`, `.github/`, anything outside `backend/`, and an empty list
  all resolve to the full suite.
- Shard partition arithmetic: interleaving mod 4 over the discovered suite
  list is disjoint and exhaustive (verified arithmetically on the 933
  `*.spec.ts` files of the `c0da1321` tree: 234/233/233/233; the earlier
  staged verification on a main snapshot counted 924 suites → 231×4 — the
  count moves with the tree, the partition property does not).

## Owed to CI (not run locally)

- The full Backend suite under the shard matrix and under a selected suite
  list (the sandbox cannot reproduce CI's runner environment; earlier local
  full-suite attempts on this box were OOM-killed, which is why the chunked
  runner exists).
- The selector's live `jest --findRelatedTests` integration inside the
  workflow (the decision logic is validated; the Jest invocation is the same
  command measured in the study: 230/927 on #2881).
- The repo's `test_workflow_concurrency` unittest against the modified
  workflow (the concurrency block itself is untouched by all three patches).
- After-timings on the applying PRs' own CI runs, per condition 5.
