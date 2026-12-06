// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mutations: Array<{ path: string; method: string; body: unknown }> = [];
const b2bFixture = [{ id: 'b1', pharmacy: 'صيدلية النور', total_items: 12, input_method: 'manual', status: 'pending', submitted: '2026-01-01T00:00:00.000Z', items: [{ name: 'باراسيتامول', qty: 3, unit: 'علبة' }] }];
vi.mock('@/lib/admin-client', () => ({
  adminFetch: vi.fn(async (path: string) => {
    if (path === '/api/admin/b2b/requests') return b2bFixture;
    if (path.includes('/finance/payouts')) return { by_state: [] };
    if (path.includes('/admin/providers?')) return { items: [], total: 0 };
    if (path.includes('change-requests') || path.includes('shortage-reports') || path.includes('image-suggestions')) return { total: 0 };
    return [];
  }),
  adminMutation: vi.fn(async (path: string, method: string, body: unknown) => { mutations.push({ path, method, body }); return {}; }),
  apiErrorMessage: (_e: unknown, fallback: string) => fallback,
}));
vi.mock('@/components/AdminGuard', () => ({ useCan: () => true }));
vi.mock('next/head', () => ({ default: () => null }));
vi.mock('next/link', () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }));

import ApprovalsPage from '@/pages/admin/approvals';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { mutations.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { await act(async () => { root.render(<ApprovalsPage />); }); await flush(); await flush(); };
const buttonWith = (text: string) => Array.from(document.querySelectorAll('button')).find((x) => x.textContent?.trim() === text) as HTMLButtonElement;

describe('admin approvals: B2B supply-request card (FP-A-42)', () => {
  it('lists pending B2B requests and reaches the approve endpoint', async () => {
    await open();
    expect(document.body.textContent).toContain('طلبات توريد الصيدليات (B2B)');
    expect(document.body.textContent).toContain('صيدلية النور');
    await act(async () => { buttonWith('اعتماد').click(); });
    await flush();
    expect(mutations).toEqual([{ path: '/api/admin/b2b/requests/b1/approve', method: 'POST', body: {} }]);
  });

  it('reaches the reject endpoint', async () => {
    await open();
    await act(async () => { buttonWith('رفض').click(); });
    await flush();
    expect(mutations).toEqual([{ path: '/api/admin/b2b/requests/b1/reject', method: 'POST', body: {} }]);
  });
});
