import mongoose, { Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { RatingsService } from './ratings.module';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);

/**
 * Public provider reviews are market-scoped through the provider's stamp.
 * `ratings` is not market-stamped (not in MARKET_BACKFILL_COLLECTIONS), so
 * GET /ratings/provider/:id carried zero market references: an Egypt-stamped
 * doctor's reviews (rows, total and average) answered on the Saudi surface
 * and a Saudi/unstamped-legacy doctor's on the Egypt surface. The gate reads
 * the stamped `provider_profiles` under the family rules (non-launch exact,
 * launch SA keeps unstamped legacy, another market's provider answers
 * empty). `provider_id` may be a profile id, a user id or an account id, so
 * identity resolves across all three; suppression needs positive
 * identification — a provider with no profile keeps today's answer rather
 * than hiding possibly correct-market reviews on a failed lookup. No
 * request context keeps today's global read.
 */
describe('ratings: public provider reviews market scope', () => {
  let mongo: MongoMemoryServer;
  let conn: Connection;
  let svc: RatingsService;
  const inMarket = <T>(market_id: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id } as any, fn);

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    conn = await mongoose.createConnection(mongo.getUri(), { dbName: 'ratingsms' }).asPromise();
    const db = conn.db!;
    const profile = (doc: Record<string, unknown>) => ({ name: 'x', ...doc });
    await db.collection('provider_profiles').insertMany([
      profile({ id: 'prov-sa', market_id: 'SA' }),
      profile({ id: 'prov-eg', market_id: 'EG' }),
      profile({ id: 'prov-legacy' }),
      // Identity variants: ratings keyed by user id / account id, not profile id.
      profile({ id: 'profile-by-user', user_id: 'prov-user-eg', market_id: 'EG' }),
      profile({ id: 'profile-by-account', account_id: 'prov-account-sa', market_id: 'SA' }),
    ]);
    const rating = (provider_id: string, score: number, status = 'published') => ({
      id: `${provider_id}-${score}-${status}`, user_id: 'u1', user_name: 'Omar Khalid',
      entity_type: 'appointment', entity_id: `e-${provider_id}`, provider_id, score,
      comment: 'good', status, createdAt: new Date('2026-12-01'),
    });
    await db.collection('ratings').insertMany([
      rating('prov-sa', 5), rating('prov-sa', 3),
      rating('prov-eg', 4),
      rating('prov-legacy', 2),
      rating('prov-user-eg', 5),
      rating('prov-account-sa', 1),
      rating('prov-no-profile', 4),
      rating('prov-eg', 1, 'pending'),
    ]);
    svc = new RatingsService(conn as any);
  });

  afterAll(async () => {
    await conn.close();
    await mongo.stop();
  });

  it('EG context: Egypt provider answers; Saudi and unstamped-legacy answer empty (rows, total, avg)', async () => {
    const eg: any = await inMarket('EG', () => svc.forProvider('prov-eg'));
    expect(eg).toMatchObject({ total: 1, count: 1, avg: 4 });
    expect(eg.data).toHaveLength(1);
    for (const id of ['prov-sa', 'prov-legacy']) {
      const out: any = await inMarket('EG', () => svc.forProvider(id));
      expect(out).toEqual({ data: [], total: 0, page: 1, total_pages: 0, avg: 0, count: 0 });
    }
  });

  it('SA context: Saudi + unstamped-legacy answer, Egypt answers empty', async () => {
    const sa: any = await inMarket('SA', () => svc.forProvider('prov-sa'));
    expect(sa).toMatchObject({ total: 2, count: 2, avg: 4 });
    const legacy: any = await inMarket('SA', () => svc.forProvider('prov-legacy'));
    expect(legacy).toMatchObject({ total: 1, count: 1, avg: 2 });
    const eg: any = await inMarket('SA', () => svc.forProvider('prov-eg'));
    expect(eg).toEqual({ data: [], total: 0, page: 1, total_pages: 0, avg: 0, count: 0 });
  });

  it('identity resolves via user_id and account_id, not only profile id', async () => {
    const byUser: any = await inMarket('EG', () => svc.forProvider('prov-user-eg'));
    expect(byUser).toMatchObject({ total: 1, avg: 5 });
    const byUserSa: any = await inMarket('SA', () => svc.forProvider('prov-user-eg'));
    expect(byUserSa.total).toBe(0);
    const byAccount: any = await inMarket('SA', () => svc.forProvider('prov-account-sa'));
    expect(byAccount).toMatchObject({ total: 1, avg: 1 });
    const byAccountEg: any = await inMarket('EG', () => svc.forProvider('prov-account-sa'));
    expect(byAccountEg.total).toBe(0);
  });

  it('provider with no profile keeps today\'s answer in both markets (no hiding on a failed lookup)', async () => {
    for (const market of ['EG', 'SA']) {
      const out: any = await inMarket(market, () => svc.forProvider('prov-no-profile'));
      expect(out).toMatchObject({ total: 1, count: 1, avg: 4 });
    }
  });

  it('no request context keeps the global read', async () => {
    const out: any = await svc.forProvider('prov-eg');
    expect(out).toMatchObject({ total: 1, count: 1, avg: 4 });
  });
});
