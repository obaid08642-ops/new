#!/usr/bin/env bash
# Live gate: run the fully-green journeys against a running stack and fail on any failed step.
#   bash tools/live/run_gate.sh            (backend :8002, admin BFF :3001, smtp_sink :2525, fake_moyasar :9100)
# A journey joins this list once it is 100% green; open findings (docs/audit/03_LIVE_JOURNEY_FINDINGS.md)
# keep theirs out until fixed.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$(dirname "$0")"
API="${NABD_BACKEND:-http://127.0.0.1:8002}"
# macOS has no GNU `timeout`; run the step directly when it's missing.
run_step() {
  if command -v timeout >/dev/null 2>&1; then timeout "$@"; else shift; "$@"; fi
}
# Journeys run in the order of gate_order.txt, then every other runnable j_*.py (one with a __main__ guard) joins by its file alone.
# gate_skip.txt lists journeys that are not green yet (they stay out until fixed); TAIL_JOURNEYS run on their own at the end.
# j_log_scan (16.6) reads the backend log of the whole run, so it must come after every other journey.
TAIL_JOURNEYS=(j_admin_clicks j_log_scan)
discover_journeys() {
  local candidates skipped
  candidates=$(grep -lE "^if __name__ == .__main__.:" j_*.py | sed 's/\.py$//' | sort)
  skipped=$({ grep -vE '^[[:space:]]*(#|$)' gate_skip.txt 2>/dev/null; printf '%s\n' "${TAIL_JOURNEYS[@]}"; })
  { grep -vE '^[[:space:]]*(#|$)' gate_order.txt; printf '%s\n' "$candidates"; } \
    | awk 'NF && !seen[$0]++' \
    | grep -xFf <(printf '%s\n' "$candidates") \
    | grep -vxFf <(printf '%s\n' "$skipped")
}
JOURNEYS=()
while IFS= read -r j; do JOURNEYS+=("$j"); done < <(discover_journeys)
# Sharding (live-gate.yml runs GATE_SHARDS jobs, each with its own stack, and GATE_SHARD=1..GATE_SHARDS): every journey runs in exactly one
# shard, balanced by the measured time (gate_shard.py, gate_weights.txt). j_admin_clicks is one of the shared journeys here (it runs at the
# end of its shard); j_log_scan reads the backend log of the whole run, so it runs last in EVERY shard (each shard's log).
if [[ ${1:-} == --list ]]; then printf '%s\n' "${JOURNEYS[@]}" "${TAIL_JOURNEYS[@]}"; exit 0; fi
SHARDS="${GATE_SHARDS:-1}"; SHARD="${GATE_SHARD:-1}"
if [[ $SHARDS -gt 1 ]]; then
  mine=(); while IFS= read -r j; do mine+=("$j"); done < <(printf '%s\n' "${JOURNEYS[@]}" j_admin_clicks | python3 gate_shard.py "$SHARD" "$SHARDS")
  JOURNEYS=(); TAIL_RUN=()
  for j in "${mine[@]}"; do if [[ $j == j_admin_clicks ]]; then TAIL_RUN+=("$j"); else JOURNEYS+=("$j"); fi; done
  TAIL_RUN+=(j_log_scan)
else
  TAIL_RUN=("${TAIL_JOURNEYS[@]}")
fi
# `bash run_gate.sh --print-shard` lists what this shard would run, one per line, and stops (test_gate_shards.py proves the shards cover the gate).
if [[ ${1:-} == --print-shard ]]; then printf '%s\n' "${JOURNEYS[@]}" "${TAIL_RUN[@]}"; exit 0; fi
fail=0
restarts=0
# Setup failures must name the failing leg on the PUBLIC run page: the job log
# needs owner 2FA to read, but check-run annotations are public (the v1 run's
# journey annotations proved the channel). Every fail-fast setup exit below
# annotates with the leg, so the next proof run names its failing leg without
# anyone opening the log. setup_step() prints the step's own last output line
# into the annotation, which carries the exact error.
annotate_setup_fail() {
  [[ -n ${GITHUB_ACTIONS:-} ]] || return 0
  local detail; detail=$(printf '%s' "${2:-}" | tr '\n' ' ' | cut -c1-500)
  echo "::error title=live-gate setup failed::$1: $detail"
}
setup_step() {
  local leg="$1"; shift
  local out rc last
  out=$("$@" 2>&1) && { printf '%s\n' "$out"; return 0; }
  rc=$?
  printf '%s\n' "$out"
  last=$(printf '%s\n' "$out" | grep -v '^$' | tail -1 | cut -c1-400)
  annotate_setup_fail "$leg" "exit $rc: ${last:-no output}"
  return $rc
}
# A backend killed mid-run (host memory pressure) turns into dozens of misleading
# 502/401 step failures. Bring it back, but say so loudly and count it, so the
# instability stays visible in the output instead of being silently healed.
# (Defined here, before the setup seeds: the seeds are the first thing that
# needs a live backend, and on the v2 proof run the gate died in ~2s at setup —
# a backend that died during the build steps used to kill enrolment with a bare
# connection-refused instead of being restarted.)
backend_alive() { [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$API/api/v1/health/liveness" 2>/dev/null)" == "200" ]]; }
ensure_backend() {
  backend_alive && return 0
  echo "!! backend was down — restarting before the next journey"
  bash "$ROOT/tools/live/start-backend.sh" >/tmp/gate-backend.log 2>&1
  for _ in $(seq 1 40); do
    backend_alive && { restarts=$((restarts+1)); return 0; }
    sleep 5
  done
  echo "!! backend did not come back"
  return 1
}
# The journeys log in as admin@nabd.test and nothing else seeds it, so on a fresh
# DB the gate reports ~29 misleading 401/csrf step failures instead of the real
# cause. Upsert it here (idempotent) so a fresh DB is self-sufficient. Setup
# failures EXIT here: a seed that fails and lets the journeys run anyway used
# to masquerade as dozens of journey failures (on the #2946 proof run a failed
# legal seed became 39 journeys failing with policy_not_found).
ensure_backend || { echo "backend NOT RUNNING at setup — stopping the gate"; annotate_setup_fail backend "backend did not answer /api/v1/health/liveness at setup (restart attempted, see /tmp/gate-backend.log)"; exit 1; }
# SEC-2: no fallback live passwords — CI generates ephemeral values per run
# (live-gate.yml); a local run must export the same values the stack was seeded with.
if [[ -z "${LIVE_ADMIN_PASSWORD:-}" || -z "${LIVE_OWNER_PASSWORD:-}" ]]; then
  echo "LIVE_ADMIN_PASSWORD and LIVE_OWNER_PASSWORD must be exported before the gate (SEC-2: no fallback passwords)" >&2
  annotate_setup_fail live-passwords "LIVE_ADMIN_PASSWORD/LIVE_OWNER_PASSWORD not set"
  exit 1
fi
setup_step admin-seed node "$ROOT/tools/live/seed_admin.js" || { echo "admin seed FAILED — stopping the gate at setup"; exit 1; }
# Passkeys for the gate admins (audit5 S1 made @StepUp() fail closed for accounts with none, and an
# enrolled admin's login itself requires the passkey): seed the gate's software-authenticator
# credential straight into the database (seed_passkey_db.js — the row finishEnrollment would write,
# from the key file's own keypair), so the journeys complete real passkey login + step-up
# ceremonies (tools/live/lib.py) against the REAL verification path. v6 replaced the enrolment
# ceremony (enroll_passkeys.js, kept in the tree) as the provisioning route: in CI the ceremony
# enrolled successfully yet the credential it left behind failed login verification on every
# shard, for a runtime-data reason only the backend job log names — the DB seed writes the row
# from the backend's own insert literals, so the stored credential is the key file's credential
# by construction (see seed_passkey_db.js's header). The RP id/origin must match the backend's —
# start-backend.sh exports the same defaults for the stack it starts, and the step shells here
# do not inherit them.
export WEBAUTHN_RP_ID="${WEBAUTHN_RP_ID:-localhost}"
export WEBAUTHN_ORIGIN="${WEBAUTHN_ORIGIN:-http://localhost:3001}"
# The admin web is addressed as `localhost`, never 127.0.0.1: Chrome refuses WebAuthn on an
# IP-literal origin ("This is an invalid domain"), so a browser journey can never complete the
# passkey login against 127.0.0.1 — the API-side assertions are hand-built and never cared.
# start-backend.sh carries the same defaults for the backend's expected RP/origin.
export NABD_ADMIN_WEB="${NABD_ADMIN_WEB:-http://localhost:3001}"
export LIVE_PASSKEY_FILE="${LIVE_PASSKEY_FILE:-/tmp/nabd-live-passkeys.json}"
# 7C-C3 (v4: moved above the setup seeds — these exports used to sit after the
# legal seeds, so the setup scripts never saw them from the shell and ran on
# their own defaults): the backend network gate is active, so every admin call
# must present the same shared secret the backend was started with (see
# start-backend.sh), and the same enrolled device id the Python harness sends.
export ADMIN_GATE_TOKEN="${ADMIN_GATE_TOKEN:-live-gate-token}"
export NABD_ADMIN_GATE_TOKEN="${NABD_ADMIN_GATE_TOKEN:-$ADMIN_GATE_TOKEN}"
export NABD_ADMIN_DEVICE="${NABD_ADMIN_DEVICE:-live-gate-owner-macbook-01}"
setup_step passkey-seed node "$ROOT/tools/live/seed_passkey_db.js" || { echo "passkey DB seed FAILED — stopping the gate at setup: without a seeded passkey credential every @StepUp() journey would 403 and every admin login would demand a passkey the harness does not hold; the seed error above names the leg that failed"; exit 1; }
# The site's policy pages need their published texts before any journey opens them. The texts are
# published straight into the database first (seed_legal_db.js — test data, test database only):
# the API path (seed_legal.py) publishes through a @StepUp() PUT, so it cannot be the thing that
# CREATES the policy the journeys need — on the #2946 proof run its PUTs 403'd, no
# provider_agreement row ever existed, and every provider journey failed at the agreement step.
# seed_legal.py still runs after it as the verifier/fallback (it PUTs, via the step-up ceremony,
# anything still missing). Then the agreement must read back, or the gate stops here.
setup_step legal-db-seed node "$ROOT/tools/live/seed_legal_db.js" || { echo "legal DB seed FAILED — stopping the gate at setup"; exit 1; }
(cd "$ROOT/tools/live" && python3 seed_legal.py) || { echo "legal seed FAILED — stopping the gate at setup"; annotate_setup_fail legal-seed "seed_legal.py failed (API seed via @StepUp() PUTs; its DB fallback runs first — see its output above)"; exit 1; }
if ! curl -s --max-time 10 "$API/api/v1/legal/policy/provider_agreement?lang=ar" | grep -q '"content"'; then echo "provider agreement NOT READABLE after seeding — stopping the gate at setup"; annotate_setup_fail provider-agreement-readback "GET /legal/policy/provider_agreement has no content after both seeds"; exit 1; fi
# j_web_consult_locales needs a published doctor who works in a public facility (test data, test database only).
(cd "$ROOT/backend" && node "$ROOT/tools/live/seed_consult_facility.js") || { echo "consult facility seed FAILED"; fail=1; }
# j_web_map_links needs a public lab and a public doctor on the map; before this seed it found them only when an earlier journey of the same shard had published them.
(cd "$ROOT/backend" && node "$ROOT/tools/live/seed_map_facilities.js") || { echo "map facilities seed FAILED"; fail=1; }
# backend_alive()/ensure_backend() live above the setup seeds (they are also the
# per-journey restart used below).
# one admin 2FA login per gate run (the login endpoint is rate limited per IP)
export LIVE_ADMIN_SESSION="$(mktemp)"; rm -f "$LIVE_ADMIN_SESSION"
# j_throttled_network drives patient-web in a real browser too (3G, 1% loss, offline banner). It reads NABD_PATIENT_WEB
# (default :3000, where nothing runs in the gate), so its browser half always skipped: point it at the site the gate
# serves for the j_web_* journeys (live-gate.yml, start-web.sh PATIENT_WEB_PORT=3100).
export NABD_PATIENT_WEB="${NABD_PATIENT_WEB:-${NABD_WEB_JOURNEYS_URL:-http://127.0.0.1:3100}}"
# In CI, a failed journey also becomes an annotation (name, summary, first failing check), so the checks API shows which
# journey failed without downloading the job log. The log already holds the same lines.
annotate_fail() {
  [[ -n ${GITHUB_ACTIONS:-} ]] || return 0
  local first; first=$(grep -E '^\s+FAIL' <<<"$3" | head -1 | sed -E 's/^\s+//' | cut -c1-200)
  # A crash annotation that only says "Traceback (most recent call last):" names no cause on the
  # public checks page (the log needs owner 2FA): carry the exception line (last traceback line).
  if [[ -z $first ]] && grep -q '^Traceback' <<<"$3"; then
    first=$(grep -A100 '^Traceback' <<<"$3" | grep -vE '^\s*$' | tail -1 | sed -E 's/^\s+//' | cut -c1-200)
  fi
  echo "::error title=live journey failed::$1: ${2:-no summary (crashed)} ${first:+| $first}"
}
[[ $SHARD -eq 1 ]] && { python3 gate_p1.py || fail=1; }
for j in "${JOURNEYS[@]}"; do
  ensure_backend || fail=1
  # j_web_call waits on the real clock for the booking call window; near midnight UTC that window is tomorrow 00:00
  # (up to ~45 min away), so it gets a longer limit than the 20 minutes every other journey has.
  tmo=1200; [[ $j == j_web_call ]] && tmo=3600
  t0=$SECONDS
  out=$(run_step "$tmo" python3 "$j.py" 2>&1)
  line=$(grep -E '^##### ' <<<"$out" | tail -1)
  echo "$j: ${line:-no summary (crashed)}"
  echo "  TIME $((SECONDS - t0))s"
  grep -E '^\s+SLOW ' <<<"$out" | head -5
  # NOTE lines are diagnostics a journey prints on purpose (e.g. a hidden duplicate element); shown even when it passes
  grep -E '^\s+NOTE ' <<<"$out" | head -5
  if [[ -z $line || ! $line =~ ", 0 failed" ]]; then
    fail=1
    grep -E '^\s+FAIL|Traceback|Error' <<<"$out" | head -20
    annotate_fail "$j" "$line" "$out"
  fi
done
# R7-1: admin click tests run in a real browser (bundled Playwright Chromium, or
# CHROMIUM=<path>). A missing browser is a FAIL, never a PASS.
# The journey reads CHROME; forward the documented CHROMIUM override to it.
export CHROME="${CHROME:-${CHROMIUM:-}}"
for j in "${TAIL_RUN[@]}"; do
  ensure_backend || fail=1
  t0=$SECONDS
  out=$(run_step 1800 python3 "$j.py" 2>&1)
  line=$(grep -E '^##### ' <<<"$out" | tail -1)
  echo "$j: ${line:-no summary (crashed)}"
  echo "  TIME $((SECONDS - t0))s"
  grep -E '^\s+SLOW ' <<<"$out" | head -5
  # NOTE lines are diagnostics a journey prints on purpose (e.g. a hidden duplicate element); shown even when it passes
  grep -E '^\s+NOTE ' <<<"$out" | head -5
  if [[ -z $line || ! $line =~ ", 0 failed" ]]; then
    fail=1
    grep -E '^\s+FAIL|Traceback|Error' <<<"$out" | head -20
    annotate_fail "$j" "$line" "$out"
  fi
done
if [[ $restarts -gt 0 ]]; then
  echo "NOTE: backend restarted $restarts time(s) during this run — host memory pressure, not a journey failure"
fi
exit $fail
