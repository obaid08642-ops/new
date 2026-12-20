// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetches: string[] = [];
const mutations: Array<{ path: string; method: string; body: unknown }> = [];
const queue = {
  data: [
    { id: 'rv1', provider_id: 'doc-1', user_name: 'مريض تجريبي', score: 2, comment: 'انتظرت طويلاً', status: 'pending', source: 'review', createdAt: '2026-12-01T09:00:00.000Z' },
    { id: 'rv2', provider_id: 'doc-2', user_name: 'مريضة تجريبية', score: 5, comment: 'خدمة ممتازة', status: 'pending', createdAt: '2026-12-01T10:00:00.000Z' },
  ],
  total: 2,
  page: 1,
};
vi.mock('next/head', () => ({ default: () => null }));
vi.mock('@/lib/admin-client', () => ({
  AdminApiError: class AdminApiError extends Error { constructor(public status: number, public payload: unknown) { super('err'); } },
  adminFetch: vi.fn(async (path: string) => { fetches.push(path); return queue; }),
  adminMutation: vi.fn(async (path: string, method: string, body?: unknown) => { mutations.push({ path, method, body }); return { ok: true }; }),
  apiErrorMessage: (_cause: unknown, fallback: string) => fallback,
}));

import ReviewsModerationPage from '../../pages/admin/reviews-moderation';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { fetches.length = 0; mutations.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const buttonWith = (text: string, scope: ParentNode = document) => Array.from(scope.querySelectorAll('button')).find((x) => x.textContent?.trim() === text) as HTMLButtonElement;
const press = async (b: HTMLButtonElement) => { await act(async () => { b.click(); }); await flush(); };
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const typeReason = async (v: string) => {
  const area = dialog().querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(area, v); area.dispatchEvent(new Event('input', { bubbles: true })); });
};
const open = async () => { await act(async () => { root.render(<ReviewsModerationPage />); }); await flush(); };

describe('admin reviews moderation: the ratings queue has a screen (E-1)', () => {
  it('lists the pending queue from GET /admin/ratings/pending', async () => {
    await open();
    expect(fetches).toEqual(['/api/admin/admin/ratings/pending?page=1&limit=20']);
    expect(host.textContent).toContain('مريض تجريبي');
    expect(host.textContent).toContain('انتظرت طويلاً');
    expect(host.textContent).toContain('2 / 5');
    expect(host.textContent).toContain('مراجعة من التطبيق');
  });

  it('rejecting needs a reason in the dialog, then posts it and drops the row', async () => {
    await open();
    await press(buttonWith('رفض'));
    expect(dialog()).not.toBeNull();
    await press(buttonWith('نعم، ارفض', dialog()));
    expect(mutations).toHaveLength(0);
    expect(dialog().textContent).toContain('اكتب سبب الرفض.');
    await typeReason('لغة غير لائقة');
    await press(buttonWith('نعم، ارفض', dialog()));
    expect(mutations).toEqual([{ path: '/api/admin/admin/ratings/rv1/reject', method: 'POST', body: { reason: 'لغة غير لائقة' } }]);
    expect(dialog()).toBeNull();
    expect(host.textContent).not.toContain('انتظرت طويلاً');
  });

  it('approving posts with no body and drops the row; going back posts nothing', async () => {
    await open();
    await press(buttonWith('رفض'));
    await press(buttonWith('تراجع', dialog()));
    expect(mutations).toHaveLength(0);
    const approveButtons = Array.from(host.querySelectorAll('button')).filter((x) => x.textContent?.trim() === 'اعتماد ونشر');
    await press(approveButtons[1] as HTMLButtonElement);
    await press(buttonWith('نعم، اعتمد', dialog()));
    expect(mutations).toEqual([{ path: '/api/admin/admin/ratings/rv2/approve', method: 'POST', body: undefined }]);
    expect(host.textContent).not.toContain('خدمة ممتازة');
  });
});
