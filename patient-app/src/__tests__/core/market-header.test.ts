/**
 * EG-4 (supersedes M-07 always-hint): only an EXPLICIT country choice rides as the
 * `x-market` hint, so choice beats account/IP and with no choice the server resolves
 * account > trusted IP > Egypt default. Hinting the resolved market pinned every
 * device to its first resolution. Both API clients are pinned; the SA defaults stay
 * intact when the market fetch fails (offline).
 */
import { applyRemoteConfig, config } from '../../core/config/ConfigManager';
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
  applyRemoteConfig({ marketChoice: null });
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

  it('sends NO x-market with no explicit choice (server resolves account/IP/default)', async () => {
    const seen = stubFetch();
    await apiFetch('/ping');
    expect(seen).toHaveLength(1);
    expect(seen[0].headers.get('x-market')).toBeNull();
  });

  it('sends no hint for a merely resolved market either (no pinning)', async () => {
    applyMarketView({ market_id: 'EG', country: 'EG', currency_code: 'EGP', phone_dial: '+20', timezone: 'Africa/Cairo', emergency_numbers: { ambulance: '123', police: '122', fire: '180' } });
    const seen = stubFetch();
    await apiFetch('/ping');
    expect(seen[0].headers.get('x-market')).toBeNull();
  });

  it('sends x-market only for the explicit choice', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    const seen = stubFetch();
    await apiFetch('/ping');
    expect(seen[0].headers.get('x-market')).toBe('EG');
  });
});

describe('HttpClient sends the hint', () => {
  it('the request interceptor stamps x-market only for an explicit choice', () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    const handler = (HttpClient.interceptors.request as never as {
      handlers: Array<{ fulfilled: (req: unknown) => { timeout: number } }>;
    }).handlers[0].fulfilled;
    const set = jest.fn();
    const request = handler({ url: '/ping', headers: { set } });
    expect(set).toHaveBeenCalledWith('x-market', 'EG');
    expect(request.timeout).toBeGreaterThan(0);
  });
});
