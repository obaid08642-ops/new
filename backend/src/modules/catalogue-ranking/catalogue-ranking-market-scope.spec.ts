import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { CatalogueRankingService } from './catalogue-ranking.service';
import { DAILY_COLLECTION } from './catalogue-ranking';
import { runWithMarketContext } from '../markets/market-context';

jest.setTimeout(120_000);
const BROWSER = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36';

/**
 * Catalogue concepts are global; what a market offers is the registration layer, and
 * every public list/detail/search read is restricted to the request market's offered
 * ids. The public ranking-events endpoint was the exception: it counted a view/search
 * for ANY known service from ANY market (an Egypt-surface signal for a Saudi-only
 * service inflated its rank), and the daily counters carried no market stamp.
 * Same empty rules as catalogue reads: empty launch set = not configured (legacy
 * counting kept); empty non-launch set = offers nothing (nothing counted).
 * No request context keeps today's behaviour.
 */
describe('catalogue-ranking: client signals are registration-scoped and market-stamped', () => {
  let mongo: MongoMemoryServer;
  let service: CatalogueRankingService;
  const mem = new Map<string, string>();
  const redis: any = { exists: async (k: string) => mem.has(k), set: async (k: string, v: string) => { mem.set(k, v); } };
  const col = (n: string) => mongoose.connection.collection(n);
  const ctx = { ip: '203.0.113.9', userAgent: BROWSER, sessionId: 's1' };
  const inMarket = <T>(market: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id: market } as any, fn);
  const reg = (kind: string, concept_id: string, market_id: string) => ({
    kind, concept_id, market_id, status: 'active', effective_from: new Date('2020-01-01'),
  });

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri(), { dbName: 'cat_rank_ms' });
    service = new CatalogueRankingService(mongoose.connection as never, redis);
  });
  afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
  beforeEach(async () => {
    mem.clear();
    for (const c of ['lab_services', 'nursing_services', DAILY_COLLECTION, 'catalogue_registrations']) await col(c).deleteMany({});
    await col('lab_services').insertMany([{ id: 'lab-sa-only1' }, { id: 'lab-eg-only1' }, { id: 'lab-both-001' }] as never);
    await col('nursing_services').insertMany([{ id: 'nur-sa-only1' }] as never);
    await col('catalogue_registrations').insertMany([
      reg('lab_test', 'lab-sa-only1', 'SA'), reg('lab_test', 'lab-both-001', 'SA'),
      reg('lab_test', 'lab-eg-only1', 'EG'), reg('lab_test', 'lab-both-001', 'EG'),
      reg('nursing_service', 'nur-sa-only1', 'SA'),
    ] as never);
  });

  it('Egypt signal for a Saudi-only service is not counted', async () => {
    expect(await inMarket('EG', () => service.recordClientSignal('lab', 'lab-sa-only1', 'view', ctx)))
      .toEqual({ counted: false, reason: 'unknown_service' });
    expect(await col(DAILY_COLLECTION).countDocuments({})).toBe(0);
  });

  it('Saudi signal for an Egypt-only service is not counted', async () => {
    expect(await inMarket('SA', () => service.recordClientSignal('lab', 'lab-eg-only1', 'view', ctx)))
      .toEqual({ counted: false, reason: 'unknown_service' });
  });

  it('in-market signal counts and the daily counter is market-stamped', async () => {
    expect(await inMarket('EG', () => service.recordClientSignal('lab', 'lab-eg-only1', 'view', ctx)))
      .toEqual({ counted: true });
    const rows = await col(DAILY_COLLECTION).find({}).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].market_id).toBe('EG');
    expect(rows[0].views).toBe(1);
  });

  it('same visitor counts once per market, not once globally', async () => {
    expect(await inMarket('SA', () => service.recordClientSignal('lab', 'lab-both-001', 'view', ctx)))
      .toEqual({ counted: true });
    expect(await inMarket('EG', () => service.recordClientSignal('lab', 'lab-both-001', 'view', ctx)))
      .toEqual({ counted: true });
    expect(await inMarket('EG', () => service.recordClientSignal('lab', 'lab-both-001', 'view', ctx)))
      .toEqual({ counted: false, reason: 'duplicate' });
    const rows = await col(DAILY_COLLECTION).find({}).sort({ market_id: 1 }).toArray();
    expect(rows.map((r: any) => [r.market_id, r.views])).toEqual([['EG', 1], ['SA', 1]]);
  });

  it('empty non-launch registration set offers nothing: nothing counted', async () => {
    await col('catalogue_registrations').deleteMany({ market_id: 'EG' });
    expect(await inMarket('EG', () => service.recordClientSignal('lab', 'lab-both-001', 'view', ctx)))
      .toEqual({ counted: false, reason: 'unknown_service' });
  });

  it('empty launch registration set is not configured: legacy counting kept', async () => {
    await col('catalogue_registrations').deleteMany({ market_id: 'SA' });
    expect(await inMarket('SA', () => service.recordClientSignal('lab', 'lab-sa-only1', 'view', ctx)))
      .toEqual({ counted: true });
  });

  it('no request context keeps today behaviour (counted, unstamped)', async () => {
    expect(await service.recordClientSignal('lab', 'lab-sa-only1', 'view', ctx)).toEqual({ counted: true });
    const rows = await col(DAILY_COLLECTION).find({}).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].market_id).toBeUndefined();
  });

  it('cart adds are gated and stamped the same way, never failing the cart', async () => {
    await inMarket('EG', () => service.recordCartAdd('lab', 'lab-sa-only1'));
    expect(await col(DAILY_COLLECTION).countDocuments({})).toBe(0);
    await inMarket('EG', () => service.recordCartAdd('lab', 'lab-eg-only1'));
    const rows = await col(DAILY_COLLECTION).find({}).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].market_id).toBe('EG');
    expect(rows[0].cart_adds).toBe(1);
  });
});
