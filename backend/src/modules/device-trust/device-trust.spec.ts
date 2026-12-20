import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DeviceTrustService, DeviceTrustController } from './device-trust.module';

/**
 * F-EH-4: the attestation nonce was not bound to its requester (any signed-in
 * user could consume another user's challenge), verify() silently skipped the
 * whole challenge check when Redis was absent, challenge() handed out nonces
 * it never stored, and the iOS branch claimed keys were merely "pending" when
 * assertion validation is not implemented at all.
 */
function build(withRedis = true) {
  const store = new Map<string, string>();
  const client = {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => { store.set(k, v); return 'OK'; },
    del: async (k: string) => { store.delete(k); return 1; },
  };
  const redis: any = { getClient: () => (withRedis ? client : null) };
  const conn: any = { collection: () => ({ insertOne: async () => ({}) }) };
  const svc = new DeviceTrustService(redis, conn);
  return { svc, store };
}

describe('device-trust hardening (F-EH-4)', () => {
  it('another user\'s nonce is refused AND burned', async () => {
    const { svc, store } = build();
    store.set('attest:android:nonce-1', 'user-A');
    await expect(svc.verify('user-B', { platform: 'android', token: 't', nonce: 'nonce-1' }))
      .rejects.toMatchObject({ response: { message: 'challenge_owner_mismatch' } });
    expect(store.has('attest:android:nonce-1')).toBe(false);
    // Burned: even the rightful owner cannot replay it now.
    await expect(svc.verify('user-A', { platform: 'android', token: 't', nonce: 'nonce-1' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('a guest nonce is consumable by an authenticated caller (pre-login flow)', async () => {
    const { svc, store } = build();
    store.set('attest:android:nonce-2', 'guest');
    const verdict = await svc.verify('user-B', { platform: 'android', token: 't', nonce: 'nonce-2' });
    // Play Integrity is unconfigured in this environment: an honest not-configured
    // verdict, but crucially no owner-mismatch refusal.
    expect(verdict.trusted).toBe(false);
    expect(verdict.reason).toBe('play_integrity_not_configured');
  });

  it('the owner can consume their own nonce', async () => {
    const { svc, store } = build();
    store.set('attest:android:nonce-3', 'user-A');
    const verdict = await svc.verify('user-A', { platform: 'android', token: 't', nonce: 'nonce-3' });
    expect(verdict.reason).toBe('play_integrity_not_configured');
  });

  it('fails closed when Redis is absent: verify and challenge both refuse', async () => {
    const { svc } = build(false);
    await expect(svc.verify('user-A', { platform: 'android', token: 't', nonce: 'n' }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.challenge('user-A', 'android')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('iOS with keys configured reports not_implemented, honestly', async () => {
    const saved = { ...process.env };
    process.env.APNS_KEY_ID = 'k'; process.env.APNS_TEAM_ID = 't'; process.env.APNS_AUTH_KEY = 'a';
    try {
      const { svc, store } = build();
      store.set('attest:ios:nonce-4', 'user-A');
      const verdict = await svc.verify('user-A', { platform: 'ios', token: 't', nonce: 'nonce-4' });
      expect(verdict).toEqual({ trusted: false, reason: 'app_attest_not_implemented' });
    } finally {
      process.env = saved;
    }
  });

  it('status never reports iOS trusted', async () => {
    const ctrl = new DeviceTrustController({ isTrusted: async () => true } as any);
    const s = await ctrl.status({ id: 'user-A' });
    expect(s.android_trusted).toBe(true);
    expect(s.ios_trusted).toBe(false);
  });
});
