// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetches: string[] = [];
const payload = {
  data: [
    {
      id: 'SA', country: 'السعودية', operator_id: 'op-sa', status: 'live', config_version: 2,
      config: {
        currency: { code: 'SAR', exponent: 2 }, timezone: 'Asia/Riyadh',
        locales: { default: 'ar', enabled: ['ar', 'en'] },
        emergency_numbers: { ambulance: '997' }, branding: { operated_by: null },
      },
    },
    { id: 'EG', country: 'مصر', operator_id: 'op-eg', status: 'draft', config_version: null, config: null },
  ],
};
vi.mock('next/head', () => ({ default: () => null }));
vi.mock('@/lib/admin-client', () => ({
  AdminApiError: class AdminApiError extends Error { constructor(public status: number, public payload: unknown) { super('err'); } },
  adminFetch: vi.fn(async (path: string) => { fetches.push(path); return payload; }),
  adminMutation: vi.fn(async () => ({ ok: true })),
  apiErrorMessage: (_cause: unknown, fallback: string) => fallback,
}));

import MarketsPage from '../../pages/admin/markets';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { fetches.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { await act(async () => { root.render(<MarketsPage />); }); await flush(); };

describe('admin markets console (M-06b): every market has a screen (E-2)', () => {
  it('lists every market from GET /admin/markets with its config in force', async () => {
    await open();
    expect(fetches).toEqual(['/api/admin/admin/markets']);
    expect(host.textContent).toContain('السعودية');
    expect(host.textContent).toContain('SAR');
    expect(host.textContent).toContain('997');
    expect(host.textContent).toContain('v2');
    // The draft is visible too — seeing it before it is served is the page's purpose.
    expect(host.textContent).toContain('مصر');
    expect(host.textContent).toContain('مسودة');
    expect(host.textContent).toContain('لا إعدادات سارية بعد');
  });

  it('states the switcher reach honestly: reports follow it, operational lists do not', async () => {
    await open();
    expect(host.textContent).toContain('طبقة التقارير');
    expect(host.textContent).toContain('قوائم التشغيل');
    expect(host.textContent).toContain('لا تتبع المفتاح بعد');
    // And the page is read-only: no publish/activate affordance anywhere.
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });
});
