// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: Array<{ path: string; init?: RequestInit }> = [];
const item = { id: 's1', status: 'pending', suggested_by_role: 'pharmacy', storage_id: 'st1', note: '', createdAt: '2026-01-01T00:00:00.000Z' };
vi.mock('../../utils/api', () => ({
  apiFetch: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return path.includes('/reject') || path.includes('/approve') ? {} : { data: [item], total: 1 };
  }),
}));
vi.mock('@/components/AdminGuard', () => ({ useCan: () => true }));
vi.mock('../../components/ProviderFullDetail', () => ({ StorageImage: () => null }));

import ImageSuggestionsPage from '@/pages/admin/image-suggestions';

let host: HTMLDivElement; let root: Root;
beforeEach(() => { calls.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const clickRow = async (label: string) => {
  const b = Array.from(host.ownerDocument.querySelectorAll('button')).find((x) => x.textContent?.trim() === label) as HTMLButtonElement;
  await act(async () => { b.click(); }); await flush();
};
const clickDialog = async (label: string) => {
  const dialog = host.ownerDocument.querySelector('[role="dialog"]') as HTMLElement;
  const b = Array.from(dialog.querySelectorAll('button')).find((x) => x.textContent?.trim() === label) as HTMLButtonElement;
  await act(async () => { b.click(); }); await flush();
};
const typeReason = async (v: string) => {
  const area = host.ownerDocument.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(area, v); area.dispatchEvent(new Event('input', { bubbles: true })); });
};

describe('admin image-suggestions: the rejection reason is asked in the confirm dialog, not window.prompt', () => {
  it('rejecting opens the dialog, posts the typed reason, and never calls prompt', async () => {
    const prompt = vi.spyOn(window, 'prompt');
    await act(async () => { root.render(<ImageSuggestionsPage />); }); await flush();
    await clickRow('رفض');
    expect(prompt).not.toHaveBeenCalled();
    expect(host.ownerDocument.querySelector('[role="dialog"]')).not.toBeNull();
    expect(calls.some((c) => c.path.includes('/reject'))).toBe(false);
    await typeReason('الصورة غير واضحة');
    await clickDialog('رفض');
    const post = calls.find((c) => c.path.includes('/image-suggestions/s1/reject'));
    expect(post).toBeTruthy();
    expect(JSON.parse(String(post?.init?.body))).toEqual({ reason: 'الصورة غير واضحة' });
    expect(host.ownerDocument.querySelector('[role="dialog"]')).toBeNull();
  });

  it('cancelling the dialog posts nothing', async () => {
    await act(async () => { root.render(<ImageSuggestionsPage />); }); await flush();
    await clickRow('رفض');
    await clickDialog('تراجع');
    expect(calls.some((c) => c.path.includes('/reject'))).toBe(false);
    expect(host.ownerDocument.querySelector('[role="dialog"]')).toBeNull();
  });

  it('the reason stays optional: confirming with an empty reason posts an empty reason', async () => {
    await act(async () => { root.render(<ImageSuggestionsPage />); }); await flush();
    await clickRow('رفض');
    await clickDialog('رفض');
    const post = calls.find((c) => c.path.includes('/image-suggestions/s1/reject'));
    expect(JSON.parse(String(post?.init?.body))).toEqual({ reason: '' });
  });
});
