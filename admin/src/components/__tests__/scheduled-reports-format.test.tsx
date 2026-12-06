// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mutations: Array<{ path: string; method: string; body: any }> = [];
vi.mock('@/lib/admin-client', () => ({
  adminFetch: vi.fn(async () => []),
  adminMutation: vi.fn(async (path: string, method: string, body: any) => { mutations.push({ path, method, body }); return {}; }),
  apiErrorMessage: (_e: unknown, fallback: string) => fallback,
}));
vi.mock('@/components/AdminGuard', () => ({ useCan: () => true }));
vi.mock('next/head', () => ({ default: () => null }));

import ScheduledReportsPage from '@/pages/admin/scheduled-reports';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { mutations.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { await act(async () => { root.render(<ScheduledReportsPage />); }); await flush(); };
const setNative = async (el: HTMLInputElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  await act(async () => { setter.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
};

describe('admin scheduled reports: format choice (FP-A-41)', () => {
  it('offers csv/json/xlsx and persists xlsx on the created record', async () => {
    await open();
    const selects = Array.from(document.querySelectorAll('select'));
    const formatSelect = selects.find((s) => Array.from(s.options).some((o) => o.value === 'xlsx')) as HTMLSelectElement;
    expect(formatSelect).toBeTruthy();
    expect(Array.from(formatSelect.options).map((o) => o.value)).toEqual(['csv', 'json', 'xlsx']);
    await setNative(formatSelect, 'xlsx');
    const recipients = document.querySelector('input[placeholder*="ops@example.com"]') as HTMLInputElement;
    await setNative(recipients, 'ops@example.com');
    const form = document.querySelector('form') as HTMLFormElement;
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    const post = mutations.find((m) => m.method === 'POST');
    expect(post?.path).toBe('/api/admin/admin/scheduled-reports');
    expect(post?.body.format).toBe('xlsx');
    expect(post?.body.recipients).toEqual(['ops@example.com']);
  });
});
