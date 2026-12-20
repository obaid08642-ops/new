/**
 * EG-8 — account market stamped at creation: patient signup, guest creation,
 * guest conversion (preserve), guest merge into a just-created account
 * (guest stamp adopted unless an explicit choice was made), social first
 * sign-in. The MarketContext here is what MarketContextMiddleware resolved;
 * draft-market exclusion is pinned in account-market-stamp.spec.ts.
 */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { MarketContext, runWithMarketContext } from '../markets/market-context';
import { SA_CONFIG_V1 } from '../markets/sa-market.seed';
import { EG_CONFIG_V1 } from '../markets/eg-market.seed';

const SECRET = 'test-secret-for-eg8-market-stamp-only';
// SEC-1: guestDeviceHash refuses to run without JWT_SECRET configured.
process.env.JWT_SECRET ??= SECRET;
const ctx = (id: 'SA' | 'EG', source: MarketContext['source']): MarketContext => ({
  market_id: id, country: id, operator_id: id === 'EG' ? 'op-eg' : 'op-sa-default',
  currency: id === 'EG' ? 'EGP' : 'SAR', timezone: id === 'EG' ? 'Africa/Cairo' : 'Asia/Riyadh',
  config_version: 1, source, config: id === 'EG' ? EG_CONFIG_V1 : SA_CONFIG_V1,
});

function row(doc: any) {
  return { save: jest.fn(async function (this: any) { return this; }), ...doc };
}

function build() {
  const store: any[] = [];
  const matches = (r: any, q: any) => Object.entries(q).every(([k, v]) => r[k] === v);
  const bindings = new Map<string, any>();
  const userModel: any = {
    store,
    findOne: jest.fn(async (q: any) => store.find((u) => matches(u, q)) ?? null),
    create: jest.fn(async (doc: any) => {
      const created = row({ id: `u${store.length + 1}`, token_version: 0, ...doc });
      store.push(created);
      return created;
    }),
    updateOne: jest.fn(async (q: any, update: any) => {
      const target = store.find((u) => matches(u, q));
      if (target && update?.$set) Object.assign(target, update.$set);
      return { modifiedCount: target ? 1 : 0 };
    }),
    deleteOne: jest.fn(async () => ({})),
    db: {
      collection: () => ({
        createIndex: jest.fn(async () => 'idx'),
        findOne: jest.fn(async (q: any) => bindings.get(q.device_hash) ?? null),
        findOneAndUpdate: jest.fn(async (q: any, update: any) => {
          const existing = bindings.get(q.device_hash);
          if (!existing) bindings.set(q.device_hash, { ...update.$setOnInsert });
          return bindings.get(q.device_hash);
        }),
        updateOne: jest.fn(async () => ({ matchedCount: 1 })),
      }),
    },
  };
  const client = { set: jest.fn(async () => 'OK'), del: jest.fn(async () => 1), sadd: jest.fn(async () => 1), expire: jest.fn(async () => 1) };
  const redis: any = {
    getClient: () => client,
    getJson: jest.fn(async () => ({ verified: true })), // OTP ownership marker
    del: jest.fn(async () => 1),
    setJson: jest.fn(async () => 'OK'),
    checkRateLimit: jest.fn(async () => ({ allowed: true })),
  };
  const service = new AuthService(
    userModel,
    { create: jest.fn(async () => ({})), deleteOne: jest.fn(async () => ({})), findOne: jest.fn(async () => null) } as any,
    new JwtService({ secret: SECRET }) as any,
    new EventEmitter2(),
    redis,
  );
  const mergeGuestIntoAccount = jest.fn(async (proof: any, target: string) => ({
    guest_account_id: proof.guestAccountId, target_account_id: target, moves: [],
    cart_lines_kept: 0, duplicates_dropped: 0, audit_row_id: 'a1',
  }));
  const proveGuestToken = jest.fn(async (token: string) => {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return { guestAccountId: String(claims.sub), jti: String(claims.jti ?? '') };
  });
  (service as any).guests = { mergeGuestIntoAccount, proveGuestToken };
  return { service, userModel, store, mergeGuestIntoAccount };
}

const guestTokenFor = (sub: string) =>
  new JwtService({ secret: SECRET }).sign({ sub, id: sub, role: 'patient', is_guest: true, jti: 'j1' }, { expiresIn: '1h' });

describe('EG-8 creation market stamp (auth)', () => {
  it('SA signup stamps SA; EG-resolved signup stamps EG', async () => {
    const { service, store } = build();
    await runWithMarketContext(ctx('SA', 'default'), () =>
      service.register({ full_name: 'A', email: 'a@example.test', password: 'long-enough-pass' }));
    expect(store[0]).toMatchObject({ market_id: 'SA', operator_id: 'op-sa-default' });

    const b2 = build();
    await runWithMarketContext(ctx('EG', 'ip'), () =>
      b2.service.register({ full_name: 'B', email: 'b@example.test', password: 'long-enough-pass' }));
    expect(b2.store[0]).toMatchObject({ market_id: 'EG', operator_id: 'op-eg' });
  });

  it('signup without a market context stamps nothing (no invented default)', async () => {
    const { service, store } = build();
    await service.register({ full_name: 'A', email: 'a@example.test', password: 'long-enough-pass' });
    expect(store[0].market_id).toBeUndefined();
  });

  it('guest is born stamped and conversion preserves the stamp against a different context', async () => {
    const { service, store } = build();
    const guest: any = await runWithMarketContext(ctx('EG', 'ip'), () => service.guest(undefined, 'device-eg8-0001'));
    expect(store[0]).toMatchObject({ is_guest: true, market_id: 'EG' });

    await runWithMarketContext(ctx('SA', 'header'), () =>
      service.convertGuest(guest.user.id, { full_name: 'Real', phone: '+201000000000', password: 'long-enough-pass' }));
    expect(store[0]).toMatchObject({ is_guest: false, market_id: 'EG', operator_id: 'op-eg' });
  });

  it('conversion fills the stamp for a guest born before stamping', async () => {
    const { service, store } = build();
    store.push(row({ id: 'g-legacy', is_guest: true, role: 'patient', phone: 'guest-x' }));
    await runWithMarketContext(ctx('SA', 'default'), () =>
      service.convertGuest('g-legacy', { full_name: 'Real', phone: '+966500000001', password: 'long-enough-pass' }));
    expect(store[0]).toMatchObject({ is_guest: false, market_id: 'SA' });
  });

  it('register merging a guest adopts the guest stamp over the IP/default birth stamp', async () => {
    const { service, store } = build();
    store.push(row({ id: 'g1', is_guest: true, role: 'patient', market_id: 'EG', operator_id: 'op-eg' }));
    await runWithMarketContext(ctx('SA', 'ip'), () =>
      service.register({ full_name: 'A', email: 'a@example.test', password: 'long-enough-pass' }, guestTokenFor('g1')));
    const created = store.find((u) => u.email === 'a@example.test');
    expect(created).toMatchObject({ market_id: 'EG', operator_id: 'op-eg' });
  });

  it('explicit choice on signup wins over the guest stamp', async () => {
    const { service, store } = build();
    store.push(row({ id: 'g1', is_guest: true, role: 'patient', market_id: 'EG', operator_id: 'op-eg' }));
    await runWithMarketContext(ctx('SA', 'header'), () =>
      service.register({ full_name: 'A', email: 'a@example.test', password: 'long-enough-pass' }, guestTokenFor('g1')));
    const created = store.find((u) => u.email === 'a@example.test');
    expect(created).toMatchObject({ market_id: 'SA' });
  });

  it('social first sign-in stamps; returning social sign-in does not re-stamp', async () => {
    const { service, store } = build();
    jest.spyOn(service as any, 'verifyGoogleToken').mockResolvedValue({ email: 's@example.test', full_name: 'S' });
    await runWithMarketContext(ctx('EG', 'default'), () => service.socialLogin({ provider: 'google', token: 't' } as never));
    expect(store[0]).toMatchObject({ market_id: 'EG' });

    await runWithMarketContext(ctx('SA', 'header'), () => service.socialLogin({ provider: 'google', token: 't' } as never));
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({ market_id: 'EG' });
  });
});
