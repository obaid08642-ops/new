#!/bin/bash
# D-1 preflight (read-only): run BEFORE the deploy task 60 and before any
# backfill APPLY. Executes only read-only checks; writes nothing, prints
# no secret value. Every write variable is EMPTY in the repo.
#   Run 1 (everything empty): repo checks only (deploy_preflight without
#     an env file, licence slots report, backfill sequence head).
#   ENV_FILE=<path on server> WORKERS=<n> [ORIGIN_LOCKED=yes]
#     [RELEASE_SHA=<40-hex>]: full preflight against the production env
#     file (values never printed). STRICT=yes makes WARN fail the run.
set -u
ENV_FILE=""
WORKERS=""
ORIGIN_LOCKED=""
RELEASE_SHA=""
STRICT=""
ROOT=${OPS_REPO_ROOT:-.}
say() { echo "status: d1-preflight: $*"; }
echo "## d1-preflight"
cd "$ROOT" || { say "repo root $ROOT not reachable; nothing run"; exit 0; }

args=(--root .)
[ -n "$ENV_FILE" ] && args+=(--env-file "$ENV_FILE")
[ -n "$WORKERS" ] && args+=(--workers "$WORKERS")
[ "$ORIGIN_LOCKED" = yes ] && args+=(--origin-locked)
[ -n "$RELEASE_SHA" ] && args+=(--release-sha "$RELEASE_SHA")
[ "$STRICT" = yes ] && args+=(--strict)

rc=0
python3 tools/ops/deploy_preflight.py "${args[@]}" || rc=$?
say "deploy_preflight exit=$rc"
if [ -f tools/ops/licence_slots.py ]; then
  python3 tools/ops/licence_slots.py --root . >/dev/null && \
    say "licence_slots: all slots keep fail-closed evidence" || \
    say "licence_slots: FAIL — a slot lost fail-closed evidence"
fi
if [ -f tools/ops/phase2_preflight.py ]; then
  python3 tools/ops/phase2_preflight.py --root . >/dev/null 2>&1 && \
    say "phase2_preflight: buildable half present" || \
    say "phase2_preflight: reported gaps (see its own output)"
fi
say "next: backfill dry PLAN (98u/98v empty), then D-1 task 60 outside 03:00-05:00 UTC"
say "done"
