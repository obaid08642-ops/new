export function validateEnvironment(env: Record<string, unknown>) {
  const nodeEnv = String(env.NODE_ENV || 'development');
  if (nodeEnv !== 'production') return env;

  const required = ['MONGO_URL', 'REDIS_URL', 'JWT_SECRET', 'ALLOWED_ORIGINS', 'ADMIN_PASSKEY_EMAIL'];
  const missing = required.filter((name) => typeof env[name] !== 'string' || !String(env[name]).trim());
  if (missing.length) throw new Error(`FATAL: missing required production environment variables: ${missing.join(', ')}`);
  if (String(env.JWT_SECRET).length < 32) throw new Error('FATAL: JWT_SECRET must be at least 32 characters in production');
  if (String(env.ALLOWED_ORIGINS).split(',').map((value) => value.trim()).includes('*')) {
    throw new Error('FATAL: ALLOWED_ORIGINS must not contain wildcard origin in production');
  }
  // Chaos-drill switches are test tooling, not an operational kill switch (that
  // is the admin feature flags). One stray variable in production would
  // silently disable all LiveKit room control, so refuse to
  // boot with one. See src/common/chaos-switches.ts.
  // A mistyped PROCESS_ROLE falls back to `all` and a mistyped SCHEDULER
  // keeps cron on: on a second worker either typo silently double-runs
  // scheduled jobs. Refuse to boot in production instead (deploy/SCALING.md
  // step 3: exactly one worker keeps SCHEDULER on, extra workers set off).
  const role = String(env.PROCESS_ROLE || '').trim().toLowerCase();
  if (role && !['api', 'worker', 'all'].includes(role)) {
    throw new Error(`FATAL: PROCESS_ROLE must be api, worker or all in production (got "${role}")`);
  }
  const scheduler = String(env.SCHEDULER || '').trim().toLowerCase();
  if (scheduler && !['on', 'off', 'true', 'false', '1', '0', 'yes', 'no'].includes(scheduler)) {
    throw new Error(`FATAL: SCHEDULER must be on or off in production (got "${scheduler}")`);
  }
  const chaos = ['CHAOS_FAIL_LIVEKIT'].filter(
    (name) => typeof env[name] === 'string' && String(env[name]).trim(),
  );
  if (chaos.length) {
    throw new Error(`FATAL: chaos drill switches must not be set in production: ${chaos.join(', ')}`);
  }
  return env;
}

/**
 * deploy.sh fills unset third-party keys with placeholders (e.g. MOYASAR_API_KEY=pending_real_key)
 * and .env.production.example ships `__NAME__` markers. Code checks `if (process.env.X)`, so a
 * placeholder looks configured: payments would call Moyasar with a bogus key instead of answering
 * 503 payment_gateway_not_configured. Treat them as unset.
 */
const SECRET_NAME = /(KEY|SECRET|TOKEN|PASSWORD|DSN)/;
// Licence/legal-value slots are not secret-named, but a placeholder in one is
// just as dangerous: ZATCA_VAT_NUMBER=pending would switch documents to tax
// invoices naming a bogus seller, EG_COMMERCIAL_REGISTRY_NUMBER=pending or
// ETA_CLIENT_ID=pending would read as a registered Egyptian seller / ETA
// e-seal that does not exist, and ADMIN_PASSKEY_EMAIL=pending would pass
// the production boot gate with no designated account. Same rule: unset.
// Full slot registry: tools/ops/licence_slots.py.
const LEGAL_SLOT_NAME = /^(ZATCA_|INVOICE_SUPPORT_|ADMIN_PASSKEY_EMAIL$|APPLE_TEAM_ID$|ANDROID_SHA256_FINGERPRINT$|PAYMOB_|EG_COMMERCIAL_REGISTRY_NUMBER$|ETA_)/;
const PLACEHOLDER_VALUE = /^(pending([_-]?real)?([_-]?key)?|changeme|change[_-]me|placeholder|todo|xxx+|__[A-Z0-9_]+__|your[_-][\w-]*)$/i;
/** True when a configured value is a deploy placeholder, i.e. not a real value at all. */
export function isPlaceholderValue(value: unknown): boolean {
  return PLACEHOLDER_VALUE.test(String(value ?? '').trim());
}
export function stripPlaceholderSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const stripped = Object.keys(env).filter((name) => (SECRET_NAME.test(name) || LEGAL_SLOT_NAME.test(name)) && isPlaceholderValue(env[name]));
  for (const name of stripped) delete env[name];
  return stripped;
}
