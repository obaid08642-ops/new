import { IndexNowService } from './indexnow.service';
import { SeoIndexingService } from './seo-indexing.service';

/**
 * S4 guard: IndexNow bulk path. No silent truncation past 10,000 URLs, no
 * silent sweep drop past 2,000 rows/type, honest submitted counts, bounded
 * retry on 429/5xx, coalesced governed events, and market-scoped pings.
 */

function indexNowWith(fetchImpl: jest.Mock) {
  const insertOne = jest.fn().mockResolvedValue({});
  const conn: any = { collection: jest.fn(() => ({ insertOne })) };
  const svc = new IndexNowService(conn);
  (svc as any).sleep = jest.fn().mockResolvedValue(undefined);
  global.fetch = fetchImpl as any;
  return { svc, insertOne };
}

describe('IndexNowService bulk submission (S4)', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('batches past 10,000 URLs instead of truncating, and counts honestly', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 200 });
    const { svc, insertOne } = indexNowWith(fetchImpl);
    const urls = Array.from({ length: 25_001 }, (_, i) => `https://nabd.plus/ar/p/item-${i}`);
    const res = await svc.submitUrls(urls);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const sizes = fetchImpl.mock.calls.map((c) => JSON.parse(c[1].body).urlList.length);
    expect(sizes).toEqual([10_000, 10_000, 5_001]);
    expect(res.success).toBe(true);
    expect(res.urls_submitted).toBe(25_001);
    expect(insertOne).toHaveBeenCalledWith(expect.objectContaining({
      urls_count: 25_001, urls_requested: 25_001, batches: 3,
    }));
  });

  it('retries 429/5xx with backoff, then succeeds', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce({ status: 429 })
      .mockResolvedValueOnce({ status: 503 })
      .mockResolvedValueOnce({ status: 202 });
    const { svc } = indexNowWith(fetchImpl);
    const res = await svc.submitUrls(['https://nabd.plus/ar/p/a']);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect((svc as any).sleep).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ success: true, urls_submitted: 1, statusCode: 202 });
  });

  it('does not retry a non-transient 4xx, and never over-reports', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 400 });
    const { svc } = indexNowWith(fetchImpl);
    const res = await svc.submitUrls(['https://nabd.plus/ar/p/a', 'https://nabd.plus/ar/p/b']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ success: false, urls_submitted: 0, statusCode: 400 });
  });

  it('a failed batch does not hide the accepted ones (partial honesty)', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce({ status: 200 })
      .mockResolvedValue({ status: 500 });
    const { svc } = indexNowWith(fetchImpl);
    const urls = Array.from({ length: 10_001 }, (_, i) => `https://nabd.plus/ar/p/item-${i}`);
    const res = await svc.submitUrls(urls);
    expect(res.success).toBe(false);
    expect(res.urls_submitted).toBe(10_000);
  });

  it('network failure is best-effort: bounded attempts, no throw', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('down'));
    const { svc } = indexNowWith(fetchImpl);
    const res = await svc.submitUrls(['https://nabd.plus/ar/p/a']);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(res).toMatchObject({ success: false, urls_submitted: 0 });
  });
});

describe('SeoIndexingService sweep + coalescing (S4)', () => {
  const T0 = new Date('2026-12-10T00:00:00Z');

  function sweepConn(medicines: Array<Record<string, any>>, offeredIds: string[]) {
    const stateDoc: Record<string, any> = { last_run: T0, lease_until: new Date(0), sweep_cursors: {} };
    const state = {
      findOneAndUpdate: jest.fn(async () => ({ ...stateDoc })),
      insertOne: jest.fn(async () => ({})),
      updateOne: jest.fn(async (_f: any, u: any) => { Object.assign(stateDoc, u.$set); return {}; }),
    };
    const page = (rows: Array<Record<string, any>>) => (filter: any) => ({
      sort: () => ({
        limit: (n: number) => ({
          toArray: async () => {
            let out = rows.filter((r) => r.updatedAt > T0);
            const or = filter.$or as Array<Record<string, any>> | undefined;
            if (or) {
              const cursorAt = or[1].updatedAt as Date;
              const cursorId = or[1].id.$gt as string;
              out = out.filter((r) => r.updatedAt > cursorAt || (r.updatedAt.getTime() === cursorAt.getTime() && String(r.id) > cursorId));
            }
            return out
              .sort((a, b) => a.updatedAt - b.updatedAt || String(a.id).localeCompare(String(b.id)))
              .slice(0, n);
          },
        }),
      }),
    });
    const conn: any = {
      collection: jest.fn((name: string) => {
        if (name === 'indexnow_state') return state;
        if (name === 'catalogue_registrations') {
          return {
            find: jest.fn(() => ({ toArray: async () => offeredIds.map((concept_id) => ({ concept_id })) })),
            findOne: jest.fn(async (f: any) => (offeredIds.includes(f.concept_id) ? { _id: 1 } : null)),
          };
        }
        if (name === 'medicines') return { find: page(medicines), findOne: jest.fn(async () => null) };
        return { find: page([]), findOne: jest.fn(async () => null) };
      }),
    };
    return { conn, stateDoc };
  }

  it('drains past 2,000 rows/type by cursor and only then advances last_run', async () => {
    const rows = Array.from({ length: 4_500 }, (_, i) => ({
      id: `m${String(i).padStart(5, '0')}`, slug: `item-${i}`,
      updatedAt: new Date(T0.getTime() + 60_000 + i),
    }));
    const { conn, stateDoc } = sweepConn(rows, rows.map((r) => r.id));
    const submittedUrls: string[] = [];
    const indexNow: any = { submitUrls: jest.fn(async (urls: string[]) => { submittedUrls.push(...urls); return { success: true }; }) };
    const svc = new SeoIndexingService(conn, indexNow);
    const now = new Date(T0.getTime() + 10 * 60_000);
    const out = await svc.sweep(now);
    expect(out.drained).toBe(true);
    // 4,500 medicines × 6 locales, none dropped past the old 2,000 cap.
    expect(new Set(submittedUrls).size).toBe(27_000);
    expect(out.submitted).toBe(27_000);
    expect(stateDoc.last_run).toEqual(now);
    expect(stateDoc.sweep_cursors).toEqual({});
  });

  it('skips concepts not offered in the surface market (no EG ping as SA)', async () => {
    const rows = [
      { id: 'sa-1', slug: 'sa-item', updatedAt: new Date(T0.getTime() + 60_000) },
      { id: 'eg-1', slug: 'eg-item', updatedAt: new Date(T0.getTime() + 61_000) },
    ];
    const { conn } = sweepConn(rows, ['sa-1']);
    const submittedUrls: string[] = [];
    const indexNow: any = { submitUrls: jest.fn(async (urls: string[]) => { submittedUrls.push(...urls); return { success: true }; }) };
    const svc = new SeoIndexingService(conn, indexNow);
    const out = await svc.sweep(new Date(T0.getTime() + 10 * 60_000));
    expect(out.submitted).toBe(6);
    expect(submittedUrls.every((u) => u.includes('sa-item'))).toBe(true);

    const skipped = await svc.notifyEntity('medicine', { id: 'eg-1', slug: 'eg-item' }, 'test');
    expect(skipped).toMatchObject({ submitted: 0, skipped: 'not_offered_in_surface_market' });
  });

  it('coalesces governed events into one submission per window', async () => {
    const { conn } = sweepConn([], ['sa-1', 'sa-2']);
    const indexNow: any = { submitUrls: jest.fn(async () => ({ success: true })) };
    const svc = new SeoIndexingService(conn, indexNow);
    // Leading edge: the first event submits at once (as before S4); the
    // burst behind it coalesces into one batched submission.
    await svc.notifyEntity('medicine', { id: 'sa-1', slug: 'one' }, 'test');
    expect(indexNow.submitUrls).toHaveBeenCalledTimes(1);
    await svc.notifyEntity('medicine', { id: 'sa-2', slug: 'two' }, 'test');
    expect(indexNow.submitUrls).toHaveBeenCalledTimes(1);
    const out = await svc.flushQueue();
    expect(out.submitted).toBe(6);
    expect(indexNow.submitUrls).toHaveBeenCalledTimes(2);
    expect(indexNow.submitUrls.mock.calls[1][0]).toHaveLength(6);
  });
});
