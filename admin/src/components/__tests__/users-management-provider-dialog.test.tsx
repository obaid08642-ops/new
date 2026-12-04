// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: Array<{ path: string; init?: RequestInit }> = [];
const user = { id: 'u1', role: 'doctor', full_name: 'دكتور تجريبي', phone: '0500000000' };
vi.mock('../../utils/api', () => ({
  apiFetch: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path.includes('/reject') || path.includes('/suspend')) return {};
    if (path.includes('/overview')) return { user: { ...user }, provider_status: 'pending' };
    if (path.includes('/providers/by-user/')) return { account: { id: 'a1', status: 'pending' } };
    if (path.includes('/provider-profiles/orphans')) return { items: [] };
    if (path.includes('/users?')) return { data: [user], total: 1 };
    return {};
  }),
}));
vi.mock('@/components/AdminGuard', () => ({ useCan: () => true }));
vi.mock('../../components/ProviderFullDetail', () => ({ default: () => null }));
vi.mock('../../components/GeoPicker', () => ({ GeoPicker: () => null }));

import UsersManagementPage from '@/pages/admin/users-management';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { calls.length = 0; vi.spyOn(window, 'alert').mockImplementation(() => undefined); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const clickByText = async (pred: (t: string) => boolean, scope: ParentNode = document) => {
  const b = Array.from(scope.querySelectorAll('button')).find((x) => pred(x.textContent?.trim() || '')) as HTMLButtonElement;
  await act(async () => { b.click(); }); await flush();
};
const typeReason = async (v: string) => {
  const area = document.querySelector('[role="dialog"] textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(area, v); area.dispatchEvent(new Event('input', { bubbles: true })); });
};
const openFile = async () => {
  await act(async () => { root.render(<UsersManagementPage />); });
  await flush(400); // the users fetch is debounced 300 ms
  await clickByText((t) => t === 'عرض الملف');
  await flush();
};

describe('admin users-management: provider reject/suspend reasons are asked in the confirm dialog, not window.prompt', () => {
  it('rejecting needs a reason of 5+ characters, then posts it as `reason`', async () => {
    const prompt = vi.spyOn(window, 'prompt');
    await openFile();
    await clickByText((t) => t.includes('رفض') && t.includes('×'));
    expect(prompt).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('سبب رفض المزود');
    expect(calls.some((c) => c.path.includes('/reject'))).toBe(false);
    await typeReason('قصير');
    await clickByText((t) => t === 'رفض', dialog);
    expect(calls.some((c) => c.path.includes('/reject'))).toBe(false);
    expect(dialog.textContent).toContain('سبب الرفض 5 أحرف على الأقل.');
    await typeReason('الوثائق غير مكتملة');
    await clickByText((t) => t === 'رفض', dialog);
    const post = calls.find((c) => c.path.includes('/providers/a1/reject'));
    expect(post).toBeTruthy();
    expect(JSON.parse(String(post?.init?.body))).toEqual({ reason: 'الوثائق غير مكتملة' });
  });

  it('suspending opens its own dialog and cancelling posts nothing', async () => {
    const prompt = vi.spyOn(window, 'prompt');
    await openFile();
    await clickByText((t) => t.includes('إيقاف / تعليق'));
    expect(prompt).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('سبب إيقاف المزود');
    await clickByText((t) => t === 'تراجع', dialog);
    expect(calls.some((c) => c.path.includes('/suspend'))).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
