import { SA_CONFIG_V1 } from '../markets/sa-market.seed';
import { BH_CONFIG_V1 } from '../markets/test-markets/bh-internal-test';
import { MarketConfig } from '../markets/market-config.types';
import { validateMarketConfig } from '../markets/market-config.validate';
import { PaymentGateway, selectGateway } from './payment-gateway';
import {
  clearPaymentGatewayCache,
  paymentsConfigFor,
  selectGatewayForMarket,
} from './payment-gateway-registry';
import { MoyasarAdapter, StripeAdapter, TapAdapter } from './payments.module';

/**
 * Blueprint step 8, PR 1: the per-market gateway registry. The golden rule of the whole
 * multi-country programme applies here in its sharpest form: for SA, expressing payments as
 * market config must change NOTHING — same gateway selected across the whole env matrix, and
 * the same bytes sent to Moyasar for a create and a refund.
 */
const FACTORIES = {
  stripe: () => new StripeAdapter(),
  tap: () => new TapAdapter(),
  moyasar: () => new MoyasarAdapter(),
};

const KEY_ENVS: Record<string, Record<string, string>> = {
  'no keys': {},
  'moyasar only': { MOYASAR_API_KEY: 'sk_test_m' },
  'stripe only': { STRIPE_SECRET_KEY: 'sk_test_s' },
  'tap only': { TAP_API_KEY: 'sk_test_t' },
  'stripe + moyasar': { STRIPE_SECRET_KEY: 'sk_test_s', MOYASAR_API_KEY: 'sk_test_m' },
  'tap + moyasar': { TAP_API_KEY: 'sk_test_t', MOYASAR_API_KEY: 'sk_test_m' },
  'all three': { STRIPE_SECRET_KEY: 'sk_test_s', TAP_API_KEY: 'sk_test_t', MOYASAR_API_KEY: 'sk_test_m' },
};
const PROVIDER_ENVS: Record<string, string | undefined> = {
  'PAYMENT_PROVIDER unset': undefined,
  'PAYMENT_PROVIDER=moyasar': 'moyasar',
  'PAYMENT_PROVIDER=stripe': 'stripe',
  'PAYMENT_PROVIDER=tap': 'tap',
  'PAYMENT_PROVIDER=hyperpay': 'hyperpay',
  'PAYMENT_PROVIDER=bogus': 'bogus',
};

function outcome(fn: () => PaymentGateway): string {
  try {
    return `ok:${fn().name}`;
  } catch (e) {
    return `throw:${(e as Error).message}`;
  }
}

describe('step 8 registry: SA golden equivalence with selectGateway', () => {
  const env = { ...process.env };
  beforeEach(() => {
    clearPaymentGatewayCache();
    for (const k of ['PAYMENT_PROVIDER', 'MOYASAR_API_KEY', 'STRIPE_SECRET_KEY', 'TAP_API_KEY', 'HYPERPAY_API_KEY']) delete process.env[k];
  });
  afterEach(() => { process.env = { ...env }; clearPaymentGatewayCache(); });

  for (const [keyName, keys] of Object.entries(KEY_ENVS)) {
    for (const [providerName, provider] of Object.entries(PROVIDER_ENVS)) {
      it(`same selection: ${keyName}, ${providerName}`, () => {
        Object.assign(process.env, keys);
        if (provider !== undefined) process.env.PAYMENT_PROVIDER = provider;
        const legacy = outcome(() => selectGateway(FACTORIES));
        const registry = outcome(() => selectGatewayForMarket('SA', SA_CONFIG_V1, FACTORIES));
        expect(registry).toBe(legacy);
      });
    }
  }
});

describe('step 8 registry: SA golden request bodies (Moyasar)', () => {
  const env = { ...process.env };
  let fetchSpy: jest.SpyInstance;
  beforeEach(() => {
    clearPaymentGatewayCache();
    process.env.MOYASAR_API_KEY = 'sk_test_m';
    process.env.PAYMENT_PROVIDER = 'moyasar';
    process.env.PAYMENT_RESULT_URL = 'https://result.test/payments/result';
    fetchSpy = jest.spyOn(global, 'fetch' as never).mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ id: 'inv_1', url: 'https://pay.test/x', source: {} }),
      text: async () => '{}',
    } as never);
  });
  afterEach(() => { fetchSpy.mockRestore(); process.env = { ...env }; clearPaymentGatewayCache(); });

  it('create: the registry-resolved SA gateway sends byte-identical JSON to a direct MoyasarAdapter', async () => {
    const req = { amount: 150, currency: 'SAR', description: 'Nabd lab #abcd1234', metadata: { booking_id: 'b1', kind: 'lab' }, return_ref: 'txn_1' };
    await new MoyasarAdapter().createIntent(req);
    const directUrl = fetchSpy.mock.calls[0][0];
    const directBody = (fetchSpy.mock.calls[0][1] as { body: string }).body;
    fetchSpy.mockClear();
    const viaRegistry = selectGatewayForMarket('SA', SA_CONFIG_V1, FACTORIES);
    expect(viaRegistry.name).toBe('moyasar');
    await viaRegistry.createIntent(req);
    expect(fetchSpy.mock.calls[0][0]).toBe(directUrl);
    expect((fetchSpy.mock.calls[0][1] as { body: string }).body).toBe(directBody);
    expect(JSON.parse(directBody)).toEqual({
      amount: 15000,
      currency: 'SAR',
      description: 'Nabd lab #abcd1234',
      callback_url: 'https://result.test/payments/result?ref=txn_1',
      success_url: 'https://result.test/payments/result?ref=txn_1',
      back_url: 'https://result.test/payments/result?ref=txn_1',
    });
  });

  it('refund: the registry-resolved SA gateway sends byte-identical JSON to a direct MoyasarAdapter', async () => {
    await new MoyasarAdapter().refund('pay_1', 12.34);
    const directUrl = fetchSpy.mock.calls[0][0];
    const directBody = (fetchSpy.mock.calls[0][1] as { body: string }).body;
    fetchSpy.mockClear();
    await selectGatewayForMarket('SA', SA_CONFIG_V1, FACTORIES).refund('pay_1', 12.34);
    expect(fetchSpy.mock.calls[0][0]).toBe(directUrl);
    expect((fetchSpy.mock.calls[0][1] as { body: string }).body).toBe(directBody);
    expect(JSON.parse(directBody)).toEqual({ amount: 1234 });
  });
});

describe('step 8 registry: market restriction and config resolution', () => {
  const env = { ...process.env };
  beforeEach(() => {
    clearPaymentGatewayCache();
    for (const k of ['PAYMENT_PROVIDER', 'MOYASAR_API_KEY', 'STRIPE_SECRET_KEY', 'TAP_API_KEY', 'HYPERPAY_API_KEY']) delete process.env[k];
  });
  afterEach(() => { process.env = { ...env }; clearPaymentGatewayCache(); });

  it('an explicit PAYMENT_PROVIDER outside the market list is refused, not honoured', () => {
    process.env.MOYASAR_API_KEY = 'sk_test_m';
    process.env.TAP_API_KEY = 'sk_test_t';
    process.env.PAYMENT_PROVIDER = 'moyasar';
    const tapOnly: MarketConfig = { ...SA_CONFIG_V1, payments: { gateways: ['tap'], methods: [], settlement_currency: 'SAR' } };
    expect(() => selectGatewayForMarket('SA', tapOnly, FACTORIES)).toThrow(/payment_gateway_not_for_market/);
  });

  it('auto-selection follows the market list order, not the deployment order', () => {
    process.env.MOYASAR_API_KEY = 'sk_test_m';
    process.env.TAP_API_KEY = 'sk_test_t';
    const tapFirst: MarketConfig = { ...SA_CONFIG_V1, payments: { gateways: ['tap', 'moyasar'], methods: [], settlement_currency: 'SAR' } };
    expect(selectGatewayForMarket('SA', tapFirst, FACTORIES).name).toBe('tap');
    const moyasarFirst: MarketConfig = { ...SA_CONFIG_V1, payments: { gateways: ['moyasar', 'tap'], methods: [], settlement_currency: 'SAR' } };
    expect(selectGatewayForMarket('SA', moyasarFirst, FACTORIES).name).toBe('moyasar');
  });

  it('nothing configured for the market yields the fail-closed disabled gateway', () => {
    expect(selectGatewayForMarket('SA', SA_CONFIG_V1, FACTORIES).name).toBe('disabled');
  });

  it('paymentsConfigFor: a stored SA row without a payments section is filled from the seed', () => {
    const stored = { ...SA_CONFIG_V1 } as MarketConfig;
    delete stored.payments;
    expect(paymentsConfigFor('SA', stored)).toEqual(SA_CONFIG_V1.payments);
  });

  it('paymentsConfigFor: BH (no payments section) is refused — never defaulted to Saudi gateways', () => {
    expect(() => paymentsConfigFor('BH', BH_CONFIG_V1)).toThrow('market_payments_config_missing:BH');
    expect(() => selectGatewayForMarket('BH', BH_CONFIG_V1, FACTORIES)).toThrow('market_payments_config_missing:BH');
  });

  it('the SA seed payments section validates clean, and a broken one is reported', () => {
    expect(validateMarketConfig(SA_CONFIG_V1)).toEqual([]);
    const broken: MarketConfig = { ...SA_CONFIG_V1, payments: { gateways: [], methods: [{ id: '', kind: 'online' }], settlement_currency: 'US' } };
    const problems = validateMarketConfig(broken);
    expect(problems.some((p) => p.startsWith('payments.gateways'))).toBe(true);
    expect(problems.some((p) => p.startsWith('payments.methods'))).toBe(true);
    expect(problems.some((p) => p.startsWith('payments.settlement_currency'))).toBe(true);
  });
});
