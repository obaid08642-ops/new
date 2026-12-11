/**
 * M-07 (provider-app): the app fetches the server-resolved market at startup
 * (GET /config/market) and the API client sends it as the `x-market` hint on every
 * call — the SA launch view until a fetch applies another, and the SA view intact
 * when the fetch fails (offline, refused or malformed).
 */
import type { AxiosAdapter, AxiosRequestConfig } from 'axios';

jest.mock('../../security/Security', () => ({
  buildHeaders: async () => ({}),
  Tokens: { clear: jest.fn() },
  Vault: { get: async () => null },
  SK: {},
  CryptoUtils: { randomHex: async () => 'abc' },
}));

import client from '../client';
import {
  SA_MARKET_VIEW,
  currencyLabel,
  applyMarketView,
  currentMarketId,
  loadMarketConfig,
  parseMarketView,
} from '../market';

const EG_BODY = {
  market_id: 'EG',
  country: 'EG',
  config_version: 1,
  currency: { code: 'EGP', exponent: 2 },
  timezone: 'Africa/Cairo',
  phone: { default_dial: '+20', national_number_pattern: '^1[0125]\\d{8}$', trunk_prefix: '0', national_length: 10 },
  emergency_numbers: { ambulance: '123', police: '122', fire: '180' },
};

const EG_VIEW = {
  market_id: 'EG', country: 'EG', currency_code: 'EGP', phone_dial: '+20', timezone: 'Africa/Cairo',
  emergency_numbers: { ambulance: '123', police: '122', fire: '180' },
  phone_pattern: '^1[0125]\\d{8}$', trunk_prefix: '0',
};

afterEach(() => {
  applyMarketView(SA_MARKET_VIEW);
});

describe('parseMarketView', () => {
  it('accepts the client-view shape and extracts the consumed fields', () => {
    expect(parseMarketView(EG_BODY)).toEqual(EG_VIEW);
    // an older backend without emergency/phone-pattern fields keeps the launch block, never a half-valid one
    const older = parseMarketView({ ...EG_BODY, emergency_numbers: undefined, phone: { default_dial: '+20' } });
    expect(older?.emergency_numbers.ambulance).toBe('997');
    expect(older?.timezone).toBe('Africa/Cairo');
  });

  it('rejects anything off-shape', () => {
    expect(parseMarketView(null)).toBeNull();
    expect(parseMarketView('SA')).toBeNull();
    expect(parseMarketView({ ...EG_BODY, currency: { code: 'egp' } })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, currency: { code: 'EGPP' } })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, phone: { default_dial: '0020' } })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, phone: {} })).toBeNull();
    expect(parseMarketView({ ...EG_BODY, market_id: '' })).toBeNull();
  });
});

describe('market state + load', () => {
  it('is the launch market before any fetch', () => {
    expect(currentMarketId()).toBe('SA');
  });

  it('applies the server-resolved market once the fetch succeeds', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => EG_BODY }));
    const view = await loadMarketConfig(fetchImpl as never);
    expect(view).toEqual(EG_VIEW);
    expect(currentMarketId()).toBe('EG');
  });

  it('keeps the SA launch view when the fetch fails, is refused or is malformed', async () => {
    const offline = jest.fn(async () => { throw new Error('offline'); });
    await expect(loadMarketConfig(offline as never)).resolves.toEqual(SA_MARKET_VIEW);
    const refused = jest.fn(async () => ({ ok: false, json: async () => ({}) }));
    await loadMarketConfig(refused as never);
    const malformed = jest.fn(async () => ({ ok: true, json: async () => ({ nope: true }) }));
    await loadMarketConfig(malformed as never);
    expect(currentMarketId()).toBe('SA');
  });
});

describe('api client sends the hint', () => {
  const capture = () => {
    const seen: AxiosRequestConfig[] = [];
    const adapter: AxiosAdapter = async (config) => {
      seen.push(config);
      return { data: {}, status: 200, statusText: '200', headers: {}, config } as never;
    };
    client.defaults.adapter = adapter;
    return seen;
  };
  const hintOf = (config: AxiosRequestConfig): unknown => {
    const h = config.headers as unknown as {
      get?: (name: string) => unknown;
      toJSON?: () => Record<string, unknown>;
    } & Record<string, unknown>;
    return h.get?.('x-market') ?? h.toJSON?.()['x-market'] ?? h['x-market'];
  };

  it('sends x-market: SA with the launch defaults', async () => {
    const seen = capture();
    await client.get('/provider/orders');
    expect(seen).toHaveLength(1);
    expect(hintOf(seen[0])).toBe('SA');
  });

  it('sends the applied market after a market fetch', async () => {
    applyMarketView(EG_VIEW);
    const seen = capture();
    await client.get('/provider/orders');
    expect(hintOf(seen[0])).toBe('EG');
  });

  it('never overwrites a caller-set hint', async () => {
    const seen = capture();
    await client.get('/provider/orders', { headers: { 'x-market': 'BH' } });
    expect(hintOf(seen[0])).toBe('BH');
  });
});

describe('currencyLabel follows the market currency', () => {
  it('SAR keeps ر.س/SAR; EGP is ج.م/EGP; unknown codes show as-is', () => {
    expect(currencyLabel(true, 'SAR')).toBe('ر.س');
    expect(currencyLabel(false, 'SAR')).toBe('SAR');
    expect(currencyLabel(true, 'EGP')).toBe('ج.م');
    expect(currencyLabel(false, 'EGP')).toBe('EGP');
    expect(currencyLabel(true, 'KWD')).toBe('KWD');
  });
});
