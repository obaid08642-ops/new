import { UsersService } from './users.service';

// OC-C C-10, narrowed by owner decision 2026-12-11: marketing consent is the only
// privacy switch (the other four enforced nothing and were removed); the fake
// patient two_factor switch is gone too. Sessions flag the current one.

function serviceFor(opts: { stored?: any; sessions?: Array<{ jti: string; device: string | null; ttl: number }> }) {
  const service: any = Object.create(UsersService.prototype);
  const store: any = { privacy_settings: opts.stored, security_settings: (opts as any).security };
  service.patientRepository = {
    findOne: jest.fn().mockImplementation(async (_q: any, proj: any) => {
      const key = proj && Object.keys(proj)[0];
      return store[key] === undefined ? null : { [key]: store[key] };
    }),
    updateOne: jest.fn().mockImplementation(async (_q: any, u: any) => { Object.assign(store, u?.$set); return {}; }),
  };
  (service as any).__store = store;
  const redis: any = {};
  for (const s of opts.sessions || []) {
    redis[`refresh:${s.jti}`] = JSON.stringify({ u: 'pat-1', d: s.device });
    redis[`ttl:refresh:${s.jti}`] = s.ttl;
  }
  service.redisService = {
    getClient: jest.fn(() => ({
      smembers: jest.fn().mockResolvedValue((opts.sessions || []).map((s) => s.jti)),
      get: jest.fn().mockImplementation(async (k: string) => redis[k] ?? null),
      ttl: jest.fn().mockImplementation(async (k: string) => redis[`ttl:${k}`] ?? -1),
    })),
  };
  return service as UsersService;
}

describe('OC C-10 privacy and sessions', () => {
  it('serves only the marketing consent, off by default', async () => {
    expect(await serviceFor({}).getPrivacySettings('pat-1')).toEqual({ marketing: false });
    expect(await serviceFor({ stored: { marketing: true } }).getPrivacySettings('pat-1')).toEqual({ marketing: true });
  });

  it('never returns the removed switches, even when a legacy record still holds them', async () => {
    const legacy = { location: true, analytics: true, shareData: true, marketing: true, thirdParty: true };
    expect(await serviceFor({ stored: legacy }).getPrivacySettings('pat-1')).toEqual({ marketing: true });
  });

  it('writing privacy settings drops the legacy keys from the stored record', async () => {
    const svc: any = serviceFor({ stored: { location: true, analytics: true, marketing: false } });
    expect(await svc.updatePrivacySettings('pat-1', { marketing: true })).toEqual({ marketing: true });
    expect(svc.__store.privacy_settings).toEqual({ marketing: true });
  });

  it('security settings are biometric only; a legacy two_factor is never returned and is dropped on write', async () => {
    const svc: any = serviceFor({ security: { biometric: true, two_factor: true } } as any);
    expect(await svc.getSecuritySettings('pat-1')).toEqual({ biometric: true });
    expect(await svc.updateSecuritySettings('pat-1', { biometric: false })).toEqual({ biometric: false });
    expect(svc.__store.security_settings).toEqual({ biometric: false });
    expect(await serviceFor({}).getSecuritySettings('pat-1')).toEqual({ biometric: false });
  });

  it('flags the current session by device', async () => {
    const full = 'device-abc-current-device-id-1234567890';
    const svc: any = serviceFor({ sessions: [{ jti: 'j1', device: full, ttl: 99 }, { jti: 'j2', device: 'other-device', ttl: 99 }] });
    const rows: any[] = await svc.getSessions('pat-1', full.slice(0, 32));
    expect(rows.find((r: any) => r.id === 'j1')?.is_current).toBe(true);
    expect(rows.find((r: any) => r.id === 'j2')?.is_current).toBe(false);
  });

  it('leaves is_current false when the token carries no device', async () => {
    const svc: any = serviceFor({ sessions: [{ jti: 'j1', device: 'device-abc', ttl: 99 }] });
    const rows: any[] = await svc.getSessions('pat-1');
    expect(rows[0]?.is_current).toBe(false);
  });

  // 21.7: the apps list and end sessions through these routes; they carry what a person recognises a device by and end
  // the sign-in through the one place sessions end.
  it('21.7 lists a readable label and a masked address, never the raw user agent or the full address', async () => {
    const svc: any = serviceFor({ sessions: [{ jti: 'j1', device: 'd1', ttl: 99 }] });
    const client = svc.redisService.getClient();
    client.get = jest.fn(async () => JSON.stringify({ u: 'pat-1', d: 'd1', s: 'sid-1', c: 1_800_000_000_000, l: 1_800_000_100_000, ip: '203.0.113.9', ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' }));
    svc.redisService.getClient = jest.fn(() => client);
    const rows: any[] = await svc.getSessions('pat-1');
    expect(rows[0]).toMatchObject({ id: 'j1', session_id: 'sid-1', label: 'Chrome · Windows', platform: 'web', ip: '203.0.*.*' });
    expect(JSON.stringify(rows)).not.toMatch(/Mozilla|203\.0\.113\.9/);
  });

  it('21.7 ending a session goes through the auth service when it is there', async () => {
    const svc: any = serviceFor({});
    svc.auth = { revokeSessionByJti: jest.fn(async () => ({ ok: true })) };
    svc.redisService.getClient = jest.fn(() => ({ sismember: jest.fn(async () => 1), del: jest.fn(), srem: jest.fn() }));
    await expect(svc.revokeSession('pat-1', 'j1')).resolves.toEqual({ ok: true });
    expect(svc.auth.revokeSessionByJti).toHaveBeenCalledWith('pat-1', 'j1');
  });
});

