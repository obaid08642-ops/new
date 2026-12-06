/**
 * FP-A-40 — endpoint spec for GET /admin/security/tunables.
 *
 * For every tunable the endpoint returns, the value must equal the constant
 * in the service that enforces it. Exported constants are imported and
 * compared directly. The single env-derived value
 * (password_policy.breach_lookup_enabled) has no exported constant to
 * import: its semantics are pinned here against
 * backend/src/common/password-security.service.ts `looksCompromised`
 * (the range lookup runs unless PASSWORD_BREACH_LOOKUP is 'off',
 * case-insensitive; unset = on).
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
  lockSeconds,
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
import { buildSecurityTunables } from './security-tunables';

const byKey = (env: NodeJS.ProcessEnv = {}) => {
  const { tunables } = buildSecurityTunables(env);
  return new Map(tunables.map((t) => [t.key, t]));
};

describe('FP-A-40 security tunables (read-only aggregator)', () => {
  it('is explicitly read-only and covers all five source services', () => {
    const res = buildSecurityTunables({});
    expect(res.read_only).toBe(true);
    const files = new Set(res.tunables.map((t) => t.source_file));
    expect(files).toEqual(
      new Set([
        'backend/src/common/otp-abuse.service.ts',
        'backend/src/common/login-lock.service.ts',
        'backend/src/common/step-up.guard.ts',
        'backend/src/modules/auth/admin-session.service.ts',
        'backend/src/common/password-security.service.ts',
      ]),
    );
    expect(new Set(res.tunables.map((t) => t.key)).size).toBe(res.tunables.length);
  });

  it('OTP values equal the otp-abuse constants', () => {
    const m = byKey();
    expect(m.get('otp.max_per_number_per_hour')?.value).toBe(MAX_OTP_PER_NUMBER_PER_HOUR);
    expect(m.get('otp.max_numbers_per_ip_per_hour')?.value).toBe(MAX_NUMBERS_PER_IP_PER_HOUR);
    expect(m.get('otp.window_seconds')?.value).toBe(OTP_WINDOW_SECONDS);
    expect(MAX_OTP_PER_NUMBER_PER_HOUR).toBe(5);
    expect(MAX_NUMBERS_PER_IP_PER_HOUR).toBe(20);
    expect(OTP_WINDOW_SECONDS).toBe(3600);
  });

  it('login-lock values equal the login-lock constants, and the doubling cap still holds', () => {
    const m = byKey();
    expect(m.get('login_lock.window_seconds')?.value).toBe(WINDOW_SECONDS);
    expect(m.get('login_lock.ip_threshold')?.value).toBe(IP_THRESHOLD);
    expect(m.get('login_lock.global_threshold')?.value).toBe(GLOBAL_THRESHOLD);
    expect(m.get('login_lock.first_lock_seconds')?.value).toBe(FIRST_LOCK_SECONDS);
    expect(m.get('login_lock.max_lock_seconds')?.value).toBe(MAX_LOCK_SECONDS);
    expect(lockSeconds(0)).toBe(FIRST_LOCK_SECONDS);
    expect(lockSeconds(100)).toBe(MAX_LOCK_SECONDS);
  });

  it('step-up values equal the step-up constants', () => {
    const m = byKey();
    expect(m.get('step_up.token_ttl_seconds')?.value).toBe(STEP_UP_TTL);
    expect(m.get('step_up.challenge_ttl_seconds')?.value).toBe(STEP_UP_CHALLENGE_TTL_SECONDS);
    expect(STEP_UP_TTL).toBe(120);
    expect(STEP_UP_CHALLENGE_TTL_SECONDS).toBe(300);
  });

  it('admin-session idle TTL equals ADMIN_IDLE_TTL_SECONDS', () => {
    const m = byKey();
    expect(m.get('admin_session.idle_ttl_seconds')?.value).toBe(ADMIN_IDLE_TTL_SECONDS);
    expect(ADMIN_IDLE_TTL_SECONDS).toBe(900);
  });

  it('password-policy values equal the password-security constants', () => {
    const m = byKey();
    expect(m.get('password_policy.min_length')?.value).toBe(MIN_PASSWORD_LENGTH);
    expect(m.get('password_policy.max_length_bytes')?.value).toBe(MAX_PASSWORD_LENGTH_BYTES);
    expect(m.get('password_policy.breach_shard_cache_ms')?.value).toBe(SHARD_CACHE_MS);
    expect(m.get('password_policy.breach_fetch_timeout_ms')?.value).toBe(SHARD_FETCH_TIMEOUT_MS);
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(MAX_PASSWORD_LENGTH_BYTES).toBe(72);
  });

  it('breach_lookup_enabled follows PASSWORD_BREACH_LOOKUP with the constant fallback ON', () => {
    // Pinned literal semantics — source: password-security.service.ts,
    // looksCompromised(): `(process.env.PASSWORD_BREACH_LOOKUP || '').toLowerCase() === 'off'`.
    const unset = byKey({}).get('password_policy.breach_lookup_enabled');
    expect(unset?.value).toBe(true);
    expect(unset?.fallback_value).toBe(true);
    expect(unset?.env_key).toBe('PASSWORD_BREACH_LOOKUP');
    expect(unset?.effective_source).toBe('constant');
    expect(byKey({ PASSWORD_BREACH_LOOKUP: 'off' }).get('password_policy.breach_lookup_enabled')?.value).toBe(false);
    expect(byKey({ PASSWORD_BREACH_LOOKUP: 'OFF' }).get('password_policy.breach_lookup_enabled')?.value).toBe(false);
    expect(byKey({ PASSWORD_BREACH_LOOKUP: 'off' }).get('password_policy.breach_lookup_enabled')?.effective_source).toBe('env');
    expect(byKey({ PASSWORD_BREACH_LOOKUP: 'on' }).get('password_policy.breach_lookup_enabled')?.value).toBe(true);
  });

  it('every constant-backed tunable reports its constant name and fallback', () => {
    for (const t of buildSecurityTunables({}).tunables) {
      if (t.key === 'password_policy.breach_lookup_enabled') continue;
      expect(t.constant).toBeTruthy();
      expect(t.fallback_value).toBe(t.value);
      expect(t.effective_source).toBe('constant');
      expect(t.env_key).toBeNull();
    }
  });
});
