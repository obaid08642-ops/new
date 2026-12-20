import { BadRequestException } from '@nestjs/common';
import { AccountMarketGuard } from './account-market.guard';
import { MarketConfigController } from './market-config.controller';
import { currentMarketContext, runWithMarketContext, MarketContext } from './market-context';
import { SA_CONFIG_V1 } from './sa-market.seed';
import { EG_CONFIG_V1 } from './eg-market.seed';

/**
 * EG-4 negative controls: choice beats account/IP; account beats IP;
 * no-choice + no-account + EG IP -> Egypt; SA user unaffected.
 * The guard runs AFTER JwtAuthGuard in production; here req.user is the already
 * validated payload JwtAuthGuard would have attached.
 */
const SA_CTX: MarketContext = {
  market_id: 'SA', country: 'SA', operator_id: 'op-sa-default', currency: 'SAR',
  timezone: 'Asia/Riyadh', config_version: 1, source: 'default', config: SA_CONFIG_V1,
};
const MARKETS: Record<string, { id: string; country: string; operator_id: string; status: string }> = {
  SA: { id: 'SA', country: 'SA', operator_id: 'op-sa-default', status: 'live' },
  EG: { id: 'EG', country: 'EG', operator_id: 'op-eg', status: 'pilot' },
};

function harness(accountMarket: string | undefined, served = new Set(['SA', 'EG']), providerMarket?: string) {
  const svc = {
    servedMarketIds: jest.fn(async () => served),
    getMarket: jest.fn(async (id: string) => MARKETS[id]),
    getConfig: jest.fn(async (id: string) => ({ market_id: id, version: 1, config: id === 'EG' ? EG_CONFIG_V1 : SA_CONFIG_V1 })),
    listMarkets: jest.fn(async () => Object.values(MARKETS)),
  };
  const findOne = jest.fn(async () => (accountMarket === undefined ? { } : { market_id: accountMarket }));
  const providerFindOne = jest.fn(async () => (providerMarket === undefined ? null : { market_id: providerMarket }));
  const connection = { collection: jest.fn((name: string) => ({ findOne: name === 'provider_accounts' ? providerFindOne : findOne, updateOne: jest.fn(async () => ({})) })) };
  const guard = new AccountMarketGuard(svc as never, connection as never);
  const run = (req: Record<string, unknown>, ctx: MarketContext = { ...SA_CTX }) =>
    runWithMarketContext(ctx, async () => {
      const ok = await guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as never);
      return { ok, ctx: currentMarketContext() };
    });
  return { guard, svc, findOne, providerFindOne, run, connection };
}

describe('AccountMarketGuard (EG-4 account supply)', () => {
  const OLD = process.env.TRUST_CF_IP_COUNTRY;
  beforeAll(() => { process.env.TRUST_CF_IP_COUNTRY = 'yes'; });
  afterAll(() => { if (OLD === undefined) delete process.env.TRUST_CF_IP_COUNTRY; else process.env.TRUST_CF_IP_COUNTRY = OLD; });

  it('account beats IP: EG account on a Saudi IP resolves Egypt, source account', async () => {
    const { run } = harness('EG');
    const { ok, ctx } = await run({ headers: { 'cf-ipcountry': 'SA' }, user: { id: 'u1', role: 'patient' } });
    expect(ok).toBe(true);
    expect(ctx).toMatchObject({ market_id: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', source: 'account' });
  });

  it('choice beats account and IP: explicit X-Market is a no-op for the guard', async () => {
    const { run, findOne } = harness('EG');
    const choiceCtx = { ...SA_CTX, source: 'header' as const };
    const { ctx } = await run(
      { headers: { 'x-market': 'SA', 'cf-ipcountry': 'EG' }, user: { id: 'u1', role: 'patient' } },
      choiceCtx,
    );
    expect(ctx).toBe(choiceCtx);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('no choice + no account market: context untouched (IP/Egypt default already resolved by middleware)', async () => {
    const { run } = harness(undefined);
    const { ctx } = await run({ headers: { 'cf-ipcountry': 'EG' }, user: { id: 'u1', role: 'patient' } });
    expect(ctx).toEqual(SA_CTX);
  });

  it('SA user unaffected: Saudi account keeps the exact middleware context object', async () => {
    const { run } = harness('SA');
    const { ctx } = await run({ headers: { 'cf-ipcountry': 'EG' }, user: { id: 'u1', role: 'patient' } });
    expect(ctx).toEqual(SA_CTX);
    expect(ctx).toMatchObject({ market_id: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh' });
  });

  it('anonymous request: no account read, context untouched', async () => {
    const { run, findOne } = harness('EG');
    const { ok, ctx } = await run({ headers: {} });
    expect(ok).toBe(true);
    expect(ctx).toEqual(SA_CTX);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('unserved account market falls through, never errors', async () => {
    const { run } = harness('KW');
    const { ok, ctx } = await run({ headers: {}, user: { id: 'u1', role: 'patient' } });
    expect(ok).toBe(true);
    expect(ctx).toMatchObject({ market_id: 'EG', source: 'default' }); // KW ignored; no IP -> Egypt default (EG served in this harness)
  });

  it('staff and impersonation are never re-marketed by an account stamp', async () => {
    for (const user of [{ id: 'a1', role: 'admin' }, { id: 'u1', role: 'patient', impersonator: { id: 'a1' } }]) {
      const { run, findOne } = harness('EG');
      const { ctx } = await run({ headers: {}, user });
      expect(ctx).toEqual(SA_CTX);
      expect(findOne).not.toHaveBeenCalled();
    }
  });

  it('database failure fails open to the middleware context and never throws', async () => {
    const svc = { servedMarketIds: jest.fn(async () => { throw new Error('db down'); }), getMarket: jest.fn(), getConfig: jest.fn() };
    const connection = { collection: () => ({ findOne: async () => ({ market_id: 'EG' }) }) };
    const guard = new AccountMarketGuard(svc as never, connection as never);
    const { ok, ctx } = await runWithMarketContext(SA_CTX, async () => ({
      ok: await guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ headers: {}, user: { id: 'u1', role: 'patient' } }) }) } as never),
      ctx: currentMarketContext(),
    }));
    expect(ok).toBe(true);
    expect(ctx).toEqual(SA_CTX);
  });
});

describe('AccountMarketGuard provider binding (EG-8)', () => {
  const OLD = process.env.TRUST_CF_IP_COUNTRY;
  beforeAll(() => { process.env.TRUST_CF_IP_COUNTRY = 'yes'; });
  afterAll(() => { if (OLD === undefined) delete process.env.TRUST_CF_IP_COUNTRY; else process.env.TRUST_CF_IP_COUNTRY = OLD; });

  it('provider-scope token binds to provider_accounts stamp, outranking users stamp and IP', async () => {
    const { run } = harness('SA', new Set(['SA', 'EG']), 'EG');
    const { ctx } = await run({ headers: { 'cf-ipcountry': 'SA' }, user: { id: 'p1', role: 'provider', scope: 'provider' } });
    expect(ctx).toMatchObject({ market_id: 'EG', currency: 'EGP', source: 'account' });
  });

  it('provider-role users token binds to provider_accounts stamp even when users row is unstamped (legacy raw insert)', async () => {
    const { run } = harness(undefined, new Set(['SA', 'EG']), 'EG');
    const { ctx } = await run({ headers: {}, user: { id: 'p1', role: 'doctor' } });
    expect(ctx).toMatchObject({ market_id: 'EG', source: 'account' });
  });

  it('provider without a provider stamp falls back to the users stamp', async () => {
    const { run } = harness('EG', new Set(['SA', 'EG']), undefined);
    const { ctx } = await run({ headers: {}, user: { id: 'p1', role: 'provider', scope: 'provider' } });
    expect(ctx).toMatchObject({ market_id: 'EG', source: 'account' });
  });

  it('SA provider in an EG-default context stays Saudi (bound, exact SA context)', async () => {
    const { run } = harness(undefined, new Set(['SA', 'EG']), 'SA');
    const egDefault = { ...SA_CTX, market_id: 'EG', country: 'EG', currency: 'EGP', timezone: 'Africa/Cairo', config: EG_CONFIG_V1 };
    const { ctx } = await run({ headers: {}, user: { id: 'p1', role: 'provider', scope: 'provider' } }, egDefault);
    expect(ctx).toMatchObject({ market_id: 'SA', currency: 'SAR', timezone: 'Asia/Riyadh', source: 'account' });
  });

  it('explicit choice still wins over the provider binding for reads (no lookup)', async () => {
    const { run, providerFindOne } = harness('SA', new Set(['SA', 'EG']), 'EG');
    const choiceCtx = { ...SA_CTX, source: 'header' as const };
    const { ctx } = await run(
      { headers: { 'x-market': 'SA' }, user: { id: 'p1', role: 'provider', scope: 'provider' } },
      choiceCtx,
    );
    expect(ctx).toBe(choiceCtx);
    expect(providerFindOne).not.toHaveBeenCalled();
  });

  it('patients never pay the provider lookup', async () => {
    const { run, providerFindOne } = harness('EG', new Set(['SA', 'EG']), 'SA');
    const { ctx } = await run({ headers: {}, user: { id: 'u1', role: 'patient' } });
    expect(ctx).toMatchObject({ market_id: 'EG' });
    expect(providerFindOne).not.toHaveBeenCalled();
  });

  it('unserved provider stamp falls through to IP/default, never errors', async () => {
    const { run } = harness(undefined, new Set(['SA']), 'EG'); // EG draft again
    const { ok, ctx } = await run({ headers: {}, user: { id: 'p1', role: 'provider', scope: 'provider' } });
    expect(ok).toBe(true);
    expect(ctx).toEqual(SA_CTX);
  });
});

describe('PUT /config/market/choice (EG-4 account stamp)', () => {
  function ctrl(served = new Set(['SA', 'EG'])) {
    const updateOne = jest.fn(async () => ({}));
    const svc = {
      servedMarketIds: jest.fn(async () => served),
      listMarkets: jest.fn(async () => Object.values(MARKETS)),
      getMarket: jest.fn(async (id: string) => MARKETS[id]),
      getConfig: jest.fn(async () => ({ market_id: 'SA', version: 1, config: SA_CONFIG_V1 })),
    };
    const connection = { collection: jest.fn(() => ({ updateOne })) };
    return { c: new MarketConfigController(svc as never, connection as never), updateOne };
  }

  it('stamps a served market on the account', async () => {
    const { c, updateOne } = ctrl();
    await expect(c.choice('u1', { market_id: 'eg' })).resolves.toEqual({ market_id: 'EG' });
    expect(updateOne).toHaveBeenCalledWith({ id: 'u1' }, { $set: { market_id: 'EG' } });
  });

  it('null clears the stamp (automatic: back to IP/default)', async () => {
    const { c, updateOne } = ctrl();
    await expect(c.choice('u1', { market_id: null })).resolves.toEqual({ market_id: null });
    expect(updateOne).toHaveBeenCalledWith({ id: 'u1' }, { $unset: { market_id: '' } });
  });

  it('refuses an unserved/draft market and malformed values', async () => {
    const { c } = ctrl(new Set(['SA']));
    await expect(c.choice('u1', { market_id: 'EG' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.choice('u1', { market_id: 'EGY' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('GET offers served markets only to the picker and names the resolution source', async () => {
    const { c } = ctrl();
    const r = await runWithMarketContext(SA_CTX, () => c.get());
    expect(r.available_markets).toEqual([
      { market_id: 'SA', country: 'SA' },
      { market_id: 'EG', country: 'EG' },
    ]);
    expect(r.resolution_source).toBe('default');
  });
});
