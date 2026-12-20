// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetches: string[] = [];
const directory = {
  data: [{ id: 'prof-1', provider_id: 'acc-1', account_id: 'acc-1', type: 'lab', status: 'active', name_ar: 'مختبر النبض', rating_avg: 4.6, rating_count: 3 }],
  total: 1, page: 1, pages: 1,
};
const detail = {
  profile: { id: 'prof-1', account_id: 'acc-1', name_ar: 'مختبر النبض', type: 'lab', status: 'active' },
  account: { id: 'acc-1' },
  orders_by_kind: [{ kind: 'lab', label_ar: 'حجز مختبر', count: 4, rows: [{ id: 'lb-1', state: 'REPORTED', total: 250 }] }],
  revenue: { by_kind: [{ kind: 'lab', label_ar: 'حجز مختبر', completed_gross: 250, completed_count: 2 }], total_completed_gross: 250, completed_orders: 2 },
  statement: { summary: { earned_cleared: 900, earned_pending: 50, paid_out: 400, debits: 0, locked: 0 }, balance_available: 500, ledger: [] },
  ratings: { average: null, count: null, recent: [] },
  sla: { covered_kinds: ['lab'], by_kind: [{ kind: 'lab', breached: 2 }], breached_total: 2 },
  cancellations: { by_kind: [{ kind: 'lab', label_ar: 'حجز مختبر', cancelled: 1, total: 4, rate_pct: 25 }], total_cancelled: 1, total_orders: 4 },
  payouts: { rows: [], by_state: [{ state: 'PAID', count: 1, amount: 400 }] },
  documents: { rows: [{ id: 'doc-1', doc_type: 'license', review_status: 'approved' }], by_status: [{ status: 'approved', count: 1 }] },
  degraded: { orders_by_kind: false, revenue: false, statement: false, ratings: true, sla: false, cancellations: false, payouts: false, documents: false },
};
vi.mock('next/head', () => ({ default: () => null }));
vi.mock('@/lib/admin-client', () => ({
  AdminApiError: class AdminApiError extends Error { constructor(public status: number, public payload: unknown) { super('err'); } },
  adminFetch: vi.fn(async (path: string) => { fetches.push(path); return path.includes('/360') ? detail : directory; }),
  adminMutation: vi.fn(async () => ({ ok: true })),
  apiErrorMessage: (_cause: unknown, fallback: string) => fallback,
  toQuery: (params: Record<string, unknown>) => { const s = Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&'); return s ? `?${s}` : ''; },
}));

import Provider360Page from '../../pages/admin/provider-360';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { fetches.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { await act(async () => { root.render(<Provider360Page />); }); await flush(); };

describe('admin provider-360 page (FP-A-35 / E-9 part 1)', () => {
  it('lists providers from GET /admin/crm/providers', async () => {
    await open();
    expect(fetches[0]).toContain('/api/admin/admin/crm/providers');
    expect(host.textContent).toContain('مختبر النبض');
  });

  it('opens the 360 and renders every section, flagging the degraded ratings section instead of inventing a score', async () => {
    await open();
    const button = Array.from(host.querySelectorAll('button')).find((x) => x.textContent?.includes('مختبر النبض')) as HTMLButtonElement;
    await act(async () => { button.click(); });
    await flush();
    expect(fetches.some((f) => f.includes('/api/admin/admin/crm/providers/acc-1/360'))).toBe(true);
    expect(host.textContent).toContain('كشف الحساب');
    expect(host.textContent).toContain('اتفاقية مستوى الخدمة والإلغاءات');
    expect(host.textContent).toContain('الدفعات والمستندات');
    expect(host.textContent).toContain('license');
    // degraded.ratings=true in the fixture: the page must say the section is incomplete
    expect(host.textContent).toContain('تعذّر تحميل هذا القسم');
  });
});
