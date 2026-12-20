/**
 * FP-A-40 (FIX-PROGRAMME E-13, phase 1) — security tunables, read-only.
 *
 * One aggregating read model over the constants that already govern OTP
 * abuse limits, login lockout, step-up, the admin-session idle timeout and
 * the password policy. This module never writes anything and no tunable is
 * duplicated here as a fresh literal: every value is imported from the
 * service that owns it, so the display can never drift from the enforced
 * value. Editable-with-step-up is a later phase and is NOT scoped here.
 */
import {
  MAX_NUMBERS_PER_IP_PER_HOUR,
  MAX_OTP_PER_NUMBER_PER_HOUR,
  OTP_WINDOW_SECONDS,
} from '../../../common/otp-abuse.service';
import {
  FIRST_LOCK_SECONDS,
  GLOBAL_THRESHOLD,
  IP_THRESHOLD,
  MAX_LOCK_SECONDS,
  WINDOW_SECONDS,
} from '../../../common/login-lock.service';
import {
  STEP_UP_CHALLENGE_TTL_SECONDS,
  STEP_UP_TTL,
} from '../../../common/step-up.guard';
import { ADMIN_IDLE_TTL_SECONDS } from '../../auth/admin-session.service';
import {
  MAX_PASSWORD_LENGTH_BYTES,
  MIN_PASSWORD_LENGTH,
  SHARD_CACHE_MS,
  SHARD_FETCH_TIMEOUT_MS,
} from '../../../common/password-security.service';

export type SecurityTunableGroup =
  | 'otp'
  | 'login_lock'
  | 'step_up'
  | 'admin_session'
  | 'password_policy';

export interface SecurityTunable {
  key: string;
  group: SecurityTunableGroup;
  value: number | boolean;
  unit: 'seconds' | 'milliseconds' | 'count' | 'characters' | 'bytes' | 'flag';
  /** Repo-relative file that owns the enforced value. */
  source_file: string;
  /** Constant in `source_file` the value is imported from (null for the one env-derived flag). */
  constant: string | null;
  /** Env key that can change the effective value, when the owner reads one. */
  env_key: string | null;
  /** Value in force when `env_key` is unset — the constant fallback. */
  fallback_value: number | boolean | null;
  effective_source: 'constant' | 'env';
}

export interface SecurityTunablesResponse {
  read_only: true;
  tunables: SecurityTunable[];
}

const OTP_FILE = 'backend/src/common/otp-abuse.service.ts';
const LOGIN_LOCK_FILE = 'backend/src/common/login-lock.service.ts';
const STEP_UP_FILE = 'backend/src/common/step-up.guard.ts';
const ADMIN_SESSION_FILE = 'backend/src/modules/auth/admin-session.service.ts';
const PASSWORD_FILE = 'backend/src/common/password-security.service.ts';

export function buildSecurityTunables(
  env: NodeJS.ProcessEnv = process.env,
): SecurityTunablesResponse {
  // password-security.service.ts looksCompromised(): the breached-password
  // range lookup runs unless PASSWORD_BREACH_LOOKUP is exactly 'off'
  // (case-insensitive); unset therefore means ON — that is the fallback.
  const breachLookupOff =
    (env.PASSWORD_BREACH_LOOKUP || '').toLowerCase() === 'off';

  const tunables: SecurityTunable[] = [
    // ── OTP abuse limits (otp-abuse.service.ts) ──────────────────
    {
      key: 'otp.max_per_number_per_hour',
      group: 'otp',
      value: MAX_OTP_PER_NUMBER_PER_HOUR,
      unit: 'count',
      source_file: OTP_FILE,
      constant: 'MAX_OTP_PER_NUMBER_PER_HOUR',
      env_key: null,
      fallback_value: MAX_OTP_PER_NUMBER_PER_HOUR,
      effective_source: 'constant',
    },
    {
      key: 'otp.max_numbers_per_ip_per_hour',
      group: 'otp',
      value: MAX_NUMBERS_PER_IP_PER_HOUR,
      unit: 'count',
      source_file: OTP_FILE,
      constant: 'MAX_NUMBERS_PER_IP_PER_HOUR',
      env_key: null,
      fallback_value: MAX_NUMBERS_PER_IP_PER_HOUR,
      effective_source: 'constant',
    },
    {
      key: 'otp.window_seconds',
      group: 'otp',
      value: OTP_WINDOW_SECONDS,
      unit: 'seconds',
      source_file: OTP_FILE,
      constant: 'OTP_WINDOW_SECONDS',
      env_key: null,
      fallback_value: OTP_WINDOW_SECONDS,
      effective_source: 'constant',
    },
    // ── Login lockout (login-lock.service.ts) ────────────────────
    {
      key: 'login_lock.window_seconds',
      group: 'login_lock',
      value: WINDOW_SECONDS,
      unit: 'seconds',
      source_file: LOGIN_LOCK_FILE,
      constant: 'WINDOW_SECONDS',
      env_key: null,
      fallback_value: WINDOW_SECONDS,
      effective_source: 'constant',
    },
    {
      key: 'login_lock.ip_threshold',
      group: 'login_lock',
      value: IP_THRESHOLD,
      unit: 'count',
      source_file: LOGIN_LOCK_FILE,
      constant: 'IP_THRESHOLD',
      env_key: null,
      fallback_value: IP_THRESHOLD,
      effective_source: 'constant',
    },
    {
      key: 'login_lock.global_threshold',
      group: 'login_lock',
      value: GLOBAL_THRESHOLD,
      unit: 'count',
      source_file: LOGIN_LOCK_FILE,
      constant: 'GLOBAL_THRESHOLD',
      env_key: null,
      fallback_value: GLOBAL_THRESHOLD,
      effective_source: 'constant',
    },
    {
      key: 'login_lock.first_lock_seconds',
      group: 'login_lock',
      value: FIRST_LOCK_SECONDS,
      unit: 'seconds',
      source_file: LOGIN_LOCK_FILE,
      constant: 'FIRST_LOCK_SECONDS',
      env_key: null,
      fallback_value: FIRST_LOCK_SECONDS,
      effective_source: 'constant',
    },
    {
      key: 'login_lock.max_lock_seconds',
      group: 'login_lock',
      value: MAX_LOCK_SECONDS,
      unit: 'seconds',
      source_file: LOGIN_LOCK_FILE,
      constant: 'MAX_LOCK_SECONDS',
      env_key: null,
      fallback_value: MAX_LOCK_SECONDS,
      effective_source: 'constant',
    },
    // ── Step-up (step-up.guard.ts) ───────────────────────────────
    {
      key: 'step_up.token_ttl_seconds',
      group: 'step_up',
      value: STEP_UP_TTL,
      unit: 'seconds',
      source_file: STEP_UP_FILE,
      constant: 'STEP_UP_TTL',
      env_key: null,
      fallback_value: STEP_UP_TTL,
      effective_source: 'constant',
    },
    {
      key: 'step_up.challenge_ttl_seconds',
      group: 'step_up',
      value: STEP_UP_CHALLENGE_TTL_SECONDS,
      unit: 'seconds',
      source_file: STEP_UP_FILE,
      constant: 'STEP_UP_CHALLENGE_TTL_SECONDS',
      env_key: null,
      fallback_value: STEP_UP_CHALLENGE_TTL_SECONDS,
      effective_source: 'constant',
    },
    // ── Admin session (admin-session.service.ts) ─────────────────
    {
      key: 'admin_session.idle_ttl_seconds',
      group: 'admin_session',
      value: ADMIN_IDLE_TTL_SECONDS,
      unit: 'seconds',
      source_file: ADMIN_SESSION_FILE,
      constant: 'ADMIN_IDLE_TTL_SECONDS',
      env_key: null,
      fallback_value: ADMIN_IDLE_TTL_SECONDS,
      effective_source: 'constant',
    },
    // ── Password policy (password-security.service.ts) ───────────
    {
      key: 'password_policy.min_length',
      group: 'password_policy',
      value: MIN_PASSWORD_LENGTH,
      unit: 'characters',
      source_file: PASSWORD_FILE,
      constant: 'MIN_PASSWORD_LENGTH',
      env_key: null,
      fallback_value: MIN_PASSWORD_LENGTH,
      effective_source: 'constant',
    },
    {
      key: 'password_policy.max_length_bytes',
      group: 'password_policy',
      value: MAX_PASSWORD_LENGTH_BYTES,
      unit: 'bytes',
      source_file: PASSWORD_FILE,
      constant: 'MAX_PASSWORD_LENGTH_BYTES',
      env_key: null,
      fallback_value: MAX_PASSWORD_LENGTH_BYTES,
      effective_source: 'constant',
    },
    {
      key: 'password_policy.breach_lookup_enabled',
      group: 'password_policy',
      value: !breachLookupOff,
      unit: 'flag',
      source_file: PASSWORD_FILE,
      constant: null,
      env_key: 'PASSWORD_BREACH_LOOKUP',
      fallback_value: true,
      effective_source: env.PASSWORD_BREACH_LOOKUP === undefined ? 'constant' : 'env',
    },
    {
      key: 'password_policy.breach_shard_cache_ms',
      group: 'password_policy',
      value: SHARD_CACHE_MS,
      unit: 'milliseconds',
      source_file: PASSWORD_FILE,
      constant: 'SHARD_CACHE_MS',
      env_key: null,
      fallback_value: SHARD_CACHE_MS,
      effective_source: 'constant',
    },
    {
      key: 'password_policy.breach_fetch_timeout_ms',
      group: 'password_policy',
      value: SHARD_FETCH_TIMEOUT_MS,
      unit: 'milliseconds',
      source_file: PASSWORD_FILE,
      constant: 'SHARD_FETCH_TIMEOUT_MS',
      env_key: null,
      fallback_value: SHARD_FETCH_TIMEOUT_MS,
      effective_source: 'constant',
    },
  ];

  return { read_only: true, tunables };
}
