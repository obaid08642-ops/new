import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { guestDeviceHash } from '../modules/auth/auth.service';
import { ReferralService } from '../modules/referral/referral.service';
import { CatalogueRankingService } from '../modules/catalogue-ranking/catalogue-ranking.service';

/**
 * SEC-2 (security sweep 2026-12-10, F1+F2 of evidence-injection-secrets-deps):
 * no committed fallback secret may stand in for a missing environment value.
 * The live-tool passwords/gate token and the three JWT_SECRET fallbacks must
 * fail closed; the grep guard keeps the literals from creeping back.
 */
describe('SEC-2 secrets fail closed', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of ['JWT_SECRET', 'REFERRAL_HASH_KEY']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('guestDeviceHash throws without JWT_SECRET and works with it', () => {
    delete process.env.JWT_SECRET;
    expect(() => guestDeviceHash('device-0001')).toThrow('JWT_SECRET is not configured');
    process.env.JWT_SECRET = 'unit-test-secret-value';
    expect(guestDeviceHash('device-0001')).toMatch(/^[0-9a-f]{48}$/);
  });

  it('referral identityHash throws without REFERRAL_HASH_KEY/JWT_SECRET and works with either', () => {
    delete process.env.JWT_SECRET;
    delete process.env.REFERRAL_HASH_KEY;
    expect(() => ReferralService.identityHash('phone', '+966500000001')).toThrow('JWT_SECRET is not configured');
    process.env.REFERRAL_HASH_KEY = 'unit-test-referral-key';
    expect(ReferralService.identityHash('phone', '+966500000001')).toMatch(/^[0-9a-f]{40}$/);
  });

  it('catalogue visitor dedupe throws without JWT_SECRET instead of hashing with a known literal', async () => {
    delete process.env.JWT_SECRET;
    const conn = {
      collection: jest.fn(() => ({
        findOne: jest.fn(async () => ({ _id: 1 })),
        updateOne: jest.fn(async () => ({})),
      })),
    };
    const redis = { exists: jest.fn(async () => false), set: jest.fn(async () => 'OK') };
    const svc = new CatalogueRankingService(conn as any, redis as any);
    await expect(svc.recordClientSignal('lab', 'lab-aaaa-1111', 'view', {
      ip: '203.0.113.9',
      userAgent: 'Mozilla/5.0 (unit test browser)',
    })).rejects.toThrow('JWT_SECRET is not configured');
  });

  describe('grep guard: no literal fallback secrets in the live tools', () => {
    const repoRoot = join(__dirname, '..', '..', '..');
    const literalFallback = /(LIVE_ADMIN_PASSWORD|LIVE_OWNER_PASSWORD|NABD_ADMIN_GATE_TOKEN)[^\n]*(\|\||,)\s*['"][^'"]+['"]/;

    it('seed_admin.js and enroll_passkeys.js carry no fallback password/gate-token literal', () => {
      for (const f of ['tools/live/seed_admin.js', 'tools/live/enroll_passkeys.js']) {
        const src = readFileSync(join(repoRoot, f), 'utf8');
        expect({ file: f, hit: literalFallback.test(src) }).toEqual({ file: f, hit: false });
      }
    });

    it('no tools/live journey or perf fixture carries a fallback live-password literal', () => {
      const files = [
        ...readdirSync(join(repoRoot, 'tools/live')).filter((f) => /\.(py|js)$/.test(f)).map((f) => `tools/live/${f}`),
        'tools/perf/k6/fixtures.py',
      ];
      const offenders = files.filter((f) => literalFallback.test(readFileSync(join(repoRoot, f), 'utf8')));
      expect(offenders).toEqual([]);
    });

    it('the three production JWT_SECRET paths carry no literal fallback', () => {
      const jwtFallback = /JWT_SECRET\s*(\|\||\?\?)\s*['"]/;
      for (const f of [
        'backend/src/modules/auth/auth.service.ts',
        'backend/src/modules/referral/referral.service.ts',
        'backend/src/modules/catalogue-ranking/catalogue-ranking.service.ts',
      ]) {
        const src = readFileSync(join(repoRoot, f), 'utf8');
        expect({ file: f, hit: jwtFallback.test(src) }).toEqual({ file: f, hit: false });
      }
    });
  });
});
