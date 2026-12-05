/**
 * M-07 (patient-app header half): every API call carries the `x-market` hint naming the
 * market in effect — the SA launch market until a /config/market fetch applies the
 * server-resolved one — and the SA defaults stay intact when the fetch fails (offline).
 * Both API clients are pinned: the fetch client (utils/api) and the axios client
 * (services/HttpClient). The hint is ConfigManager's default country, read at the call
 * site; the state block below asserts the default country the hint reads, and the two
 * client blocks assert the header itself.
 */
import { config } from '../../core/config/ConfigManager';
import {
  SA_MARKET_VIEW,
  applyMarketView,
  loadMarketConfig,
} from '../../core/config/market';
import { HttpClient } from '../../services/HttpClient';
import { apiFetch } from '../../utils/api';

const EG_BODY = {
  market_id: 'EG',
  country: 'EG',
  config_version: 1,
  currency: { code: 'EGP', exponent: 2 },
  timezone: 'Africa/Cairo',
  phone: { default_dial: '+20' },
};

afterEach(() => {
  applyMarketView(SA_MARKET_VIEW);
});

describe('x-market hint state', () => {
  it('is the launch market before any fetch', () => {
    expect(config.defaultCountry).toBe('SA');
  });

  it('follows the server-resolved market once the fetch applies it', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => EG_BODY }));
    await loadMarketConfig(fetchImpl as never);
    expect(config.defaultCountry).toBe('EG');
  });

  it('keeps the SA launch market when the fetch fails (offline)', async () => {
    const offline = jest.fn(async () => { throw new Error('offline'); });
    await loadMarketConfig(offline as never);
    expect(config.defaultCountry).toBe('SA');
    expect(config.defaultCurrency).toBe('SAR');
  });
});

describe('apiFetch sends the hint', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  const stubFetch = () => {
    const seen: Array<{ url: string; headers: Headers }> = [];
    globalThis.fetch = jest.fn(async (url: unknown, init: { headers: Headers }) => {
      seen.push({ url: String(url), headers: init.headers });
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => '{"ok":true}',
        json: async () => ({ ok: true }),
      };
    }) as never;
    return seen;
  };

  it('sends x-market: SA with the launch defaults', async () => {
    const seen = stubFetch();
    await apiFetch('/ping');
    expect(seen).toHaveLength(1);
    expect(seen[0].headers.get('x-market')).toBe('SA');
  });

  it('sends the applied market after a market fetch', async () => {
    applyMarketView({ market_id: 'EG', country: 'EG', currency_code: 'EGP', phone_dial: '+20', timezone: 'Africa/Cairo', emergency_numbers: { ambulance: '123', police: '122', fire: '180' } });
    const seen = stubFetch();
    await apiFetch('/ping');
    expect(seen[0].headers.get('x-market')).toBe('EG');
  });
});

describe('HttpClient sends the hint', () => {
  it('the request interceptor stamps x-market with the market in effect', () => {
    const handler = (HttpClient.interceptors.request as never as {
      handlers: Array<{ fulfilled: (req: unknown) => { timeout: number } }>;
    }).handlers[0].fulfilled;
    const set = jest.fn();
    const request = handler({ url: '/ping', headers: { set } });
    expect(set).toHaveBeenCalledWith('x-market', 'SA');
    expect(request.timeout).toBeGreaterThan(0);
  });
});
