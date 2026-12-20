// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adminFetch } from './admin-client';
import { setMarketSelection } from './market-switch';

// M-06b choke-point pins: adminFetch is the ONE place every admin API call passes
// through, so the market header is attached there — a stored selection rides the
// call as x-market; NO selection sends NO header at all (the backend then resolves
// the launch market: the pre-switcher behaviour, byte for byte).
const calls: Array<{ url: string; headers: Headers }> = [];

beforeEach(() => {
  calls.length = 0;
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { headers: Headers }) => {
    calls.push({ url, headers: init.headers });
    return {
      ok: true,
      headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
      json: async () => ({ ok: true }),
      text: async () => '',
    };
  }));
});

describe('adminFetch market header (M-06b)', () => {
  it('sends no x-market header when no market is selected', async () => {
    await adminFetch('/api/admin/admin/session');
    expect(calls).toHaveLength(1);
    expect(calls[0].headers.get('x-market')).toBeNull();
  });

  it('attaches the selected market as x-market on every call', async () => {
    setMarketSelection('BH');
    await adminFetch('/api/admin/admin/reports/revenue');
    expect(calls[0].headers.get('x-market')).toBe('BH');
    setMarketSelection(null);
    await adminFetch('/api/admin/admin/reports/revenue');
    expect(calls[1].headers.get('x-market')).toBeNull();
  });
});
