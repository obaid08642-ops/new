import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@simplewebauthn/browser', () => ({
  startAuthentication: vi.fn(async () => ({ id: 'cred' })),
}));

// Fresh module state per test: admin-client caches the step-up email.
async function freshClient() {
  vi.resetModules();
  return import('./admin-client');
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('downloadAdminFile', () => {
  beforeEach(() => {
    document.cookie = 'admin_csrf=test-csrf';
    vi.restoreAllMocks();
  });

  it('returns the blob and the server filename from content-disposition', async () => {
    const { downloadAdminFile } = await freshClient();
    const fetchMock = vi.fn(async () =>
      new Response('a,b\n1,2\n', {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="revenue.csv"' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { blob, filename } = await downloadAdminFile('/api/admin/admin/reports/revenue?format=csv', 'revenue.csv');
    expect(filename).toBe('revenue.csv');
    expect(await blob.text()).toBe('a,b\n1,2\n');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the given name without a disposition header', async () => {
    const { downloadAdminFile } = await freshClient();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 200 })));
    const { filename } = await downloadAdminFile('/api/admin/admin/reports/orders?format=xlsx', 'orders.xlsx');
    expect(filename).toBe('orders.xlsx');
  });

  it('runs the passkey ceremony once on a step-up refusal and retries with the token', async () => {
    const { downloadAdminFile } = await freshClient();
    const calls: { url: string; headers: Record<string, string> }[] = [];
    let exportCalls = 0;
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, headers: Object.fromEntries(headers.entries()) });
      if (url.includes('/reports/revenue') && (init?.method || 'GET') === 'GET') {
        exportCalls += 1;
        if (exportCalls === 1) return jsonResponse({ message: 'step_up_required', error: 'Forbidden' }, 403);
        return new Response('a,b\n', {
          status: 200,
          headers: { 'content-disposition': 'attachment; filename="revenue.csv"' },
        });
      }
      if (url.endsWith('/auth/step-up/options')) return jsonResponse({ challenge: 'c' });
      if (url.endsWith('/admin/session')) return jsonResponse({ user: { email: 'admin@nabd.test' } });
      if (url.endsWith('/auth/step-up/issue')) {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(body.action).toBe('GET:/api/v1/admin/reports/revenue');
        expect(body.identifier).toBe('admin@nabd.test');
        return jsonResponse({ token: 'tok-1' });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { blob, filename } = await downloadAdminFile(
      '/api/admin/admin/reports/revenue?from=2026-11-09&to=2026-12-09&group_by=day&format=csv',
      'revenue.csv',
    );
    expect(filename).toBe('revenue.csv');
    expect(await blob.text()).toBe('a,b\n');
    const retries = calls.filter((c) => c.url.includes('/reports/revenue'));
    expect(retries).toHaveLength(2);
    expect(retries[1].headers['x-step-up-token']).toBe('tok-1');
    expect(retries[0].headers['x-step-up-token']).toBeUndefined();
  });

  it('throws AdminApiError on a non-step-up refusal', async () => {
    const { downloadAdminFile, AdminApiError } = await freshClient();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'permission_denied' }, 403)),
    );
    await expect(downloadAdminFile('/api/admin/admin/reports/revenue?format=csv', 'revenue.csv')).rejects.toBeInstanceOf(
      AdminApiError,
    );
  });

  it('parses filenames from disposition headers', async () => {
    const { filenameFromDisposition } = await freshClient();
    expect(filenameFromDisposition('attachment; filename="revenue.csv"', 'fallback.csv')).toBe('revenue.csv');
    expect(filenameFromDisposition("attachment; filename=revenue.xlsx", 'fallback.xlsx')).toBe('revenue.xlsx');
    expect(filenameFromDisposition(null, 'fallback.csv')).toBe('fallback.csv');
    expect(filenameFromDisposition('attachment', 'fallback.csv')).toBe('fallback.csv');
  });
});
