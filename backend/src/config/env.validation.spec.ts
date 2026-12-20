/** H-15: ADMIN_PASSKEY_EMAIL is required in production, and the designated-account helpers fail closed when it is unset. */
import { validateEnvironment } from './env.validation';
import { ownerEmail } from '../common/effective-permissions';

describe('production env validation (H-15)', () => {
  const prod = {
    NODE_ENV: 'production',
    MONGO_URL: 'mongodb://x',
    REDIS_URL: 'redis://x',
    JWT_SECRET: 'j'.repeat(40),
    ALLOWED_ORIGINS: 'https://nabd.plus',
  };

  it('refuses to boot in production without ADMIN_PASSKEY_EMAIL', () => {
    expect(() => validateEnvironment({ ...prod })).toThrow(/ADMIN_PASSKEY_EMAIL/);
  });

  it('accepts a complete production environment', () => {
    expect(() => validateEnvironment({ ...prod, ADMIN_PASSKEY_EMAIL: 'owner@example.test' })).not.toThrow();
  });

  it('refuses mistyped PROCESS_ROLE / SCHEDULER in production (a typo would double-run cron on a second worker)', () => {
    const full = { ...prod, ADMIN_PASSKEY_EMAIL: 'owner@example.test' };
    expect(() => validateEnvironment({ ...full, PROCESS_ROLE: 'wroker' })).toThrow(/PROCESS_ROLE/);
    expect(() => validateEnvironment({ ...full, SCHEDULER: 'of' })).toThrow(/SCHEDULER/);
    expect(() => validateEnvironment({ ...full, PROCESS_ROLE: 'worker', SCHEDULER: 'off' })).not.toThrow();
    expect(() => validateEnvironment({ ...full, PROCESS_ROLE: 'api' })).not.toThrow();
  });

  it('does not require it outside production', () => {
    expect(() => validateEnvironment({ NODE_ENV: 'development' })).not.toThrow();
  });
});

describe('ownerEmail fails closed (H-15)', () => {
  const prev = process.env.ADMIN_PASSKEY_EMAIL;
  afterAll(() => { if (prev === undefined) delete process.env.ADMIN_PASSKEY_EMAIL; else process.env.ADMIN_PASSKEY_EMAIL = prev; });

  it('is empty when ADMIN_PASSKEY_EMAIL is unset — no hard-coded designated account', () => {
    delete process.env.ADMIN_PASSKEY_EMAIL;
    expect(ownerEmail()).toBe('');
  });

  it('normalises the configured address', () => {
    process.env.ADMIN_PASSKEY_EMAIL = '  Owner@Example.Test ';
    expect(ownerEmail()).toBe('owner@example.test');
  });
});
